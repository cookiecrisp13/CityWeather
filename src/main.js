import * as THREE from 'three';
import { MapControls } from 'three/addons/controls/MapControls.js';
import { CSS2DRenderer, CSS2DObject } from 'three/addons/renderers/CSS2DRenderer.js';
import { makeTerrainSampler, buildTerrain, buildBuildings, buildRoads, buildAreas, treePositions, tileKeyFn, subsetData, buildFocusTerrain } from './map.js';
import { PhotoTiles } from './tiles.js';
import { LOOKS, paintBuildings, windowTextures, toonGradient, makeMaterials, addSway, addWindowGlow } from './looks.js';
import { Precipitation, Clouds, Lightning } from './effects.js';
import { fetchWeather, preset, advice, compass, toState, LAT, LON } from './weather.js';
import { sunPosition } from './sun.js';
import { RadarBox } from './radar.js';
import { photorealMaterials, cartoonMaterials } from './looks2.js';
import { makePhotorealComposer, makeInkRenderer } from './post.js';
import { Sky } from 'three/addons/objects/Sky.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
const MOCKUPS = ['cartoon']; // preview looks, reachable with ?look=cartoon ('realistic' = the older drawn look)

const params = new URLSearchParams(location.search);
const $ = id => document.getElementById(id);

// ---------- renderer / scene ----------
const canvas = $('scene');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, preserveDrawingBuffer: params.has('shot') });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.setSize(innerWidth, innerHeight);
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFShadowMap;

const scene = new THREE.Scene();
scene.fog = new THREE.FogExp2(0xb0c4d8, 0.0002);
const camera = new THREE.PerspectiveCamera(50, innerWidth / innerHeight, 2, 20000);
// Map-style mouse: left-drag moves the map, right-drag (or Ctrl/Shift + drag) rotates and tilts, wheel zooms.
// Touch: one finger moves, two fingers zoom/rotate.
const controls = new MapControls(camera, canvas);
controls.enableDamping = true;
controls.dampingFactor = 0.08;
controls.screenSpacePanning = false; // drag slides across the ground, not up into the sky
controls.zoomToCursor = true;

// floating place labels
const labelRenderer = new CSS2DRenderer();
labelRenderer.setSize(innerWidth, innerHeight);
labelRenderer.domElement.className = 'labels';
document.body.append(labelRenderer.domElement);
controls.maxPolarAngle = Math.PI * 0.47;
controls.minDistance = 40; controls.maxDistance = 5000;

const hemi = new THREE.HemisphereLight(0xcfe3ff, 0x5b5b4a, 1);
const sun = new THREE.DirectionalLight(0xffffff, 2.5);
sun.castShadow = true;
sun.shadow.mapSize.set(4096, 4096);
Object.assign(sun.shadow.camera, { left: -900, right: 900, top: 900, bottom: -900, near: 10, far: 6000 });
sun.shadow.bias = -0.0004; sun.shadow.normalBias = 0.6;
scene.add(hemi, sun, sun.target);

// sky dome: simple gradient + sun glow, colors set per weather/time
const skyUniforms = { top: { value: new THREE.Color() }, horizon: { value: new THREE.Color() }, sunDir: { value: new THREE.Vector3() }, sunColor: { value: new THREE.Color() }, glow: { value: 1 } };
const sky = new THREE.Mesh(new THREE.SphereGeometry(15000, 32, 16), new THREE.ShaderMaterial({
  uniforms: skyUniforms, side: THREE.BackSide, depthWrite: false, depthTest: false, fog: false,
  vertexShader: 'varying vec3 vDir; void main(){ vDir = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); gl_Position.z = gl_Position.w; }',
  fragmentShader: `uniform vec3 top, horizon, sunDir, sunColor; uniform float glow; varying vec3 vDir;
    void main(){ float h = clamp(vDir.y, 0.0, 1.0); vec3 c = mix(horizon, top, pow(h, 0.55));
      float s = max(dot(normalize(vDir), sunDir), 0.0);
      c += sunColor * (pow(s, 600.0) * 4.0 + pow(s, 12.0) * 0.35) * glow;
      gl_FragColor = vec4(c, 1.0); }`,
}));
sky.renderOrder = -1;
scene.add(sky);

// physically based sky for the photoreal mockup (+ a copy in its own scene to light reflections)
const physSky = new Sky(); physSky.scale.setScalar(14000); physSky.visible = false; scene.add(physSky);
const envSky = new Sky(); envSky.scale.setScalar(1000); const envScene = new THREE.Scene(); envScene.add(envSky);
const pmrem = new THREE.PMREMGenerator(renderer); let envRT = null;
const post = {};

// ---------- state ----------
const state = { noAO: params.has('noao'), look: ['stylized', 'realistic', ...MOCKUPS].includes(params.get('look')) ? params.get('look') : 'photoreal', hour: 0, presetName: params.get('preset') || 'live', weather: null, current: null };
const windUniforms = { uTime: { value: 0 }, uWindVec: { value: new THREE.Vector2() } };
let city, heightAt, data, precip, clouds, lightning, surround, project;
// The whole map, and a light version with only ~1 mile around Thomas Jefferson MS. Each is built the first time it's needed.
const cities = {};
const FOCUS = { view: 'Thomas Jefferson', lat: 38.8700, lon: -77.0963, r: 1609 }; // 1609 m = 1 mile
const matsByLook = {};

// ---------- build the city ----------
async function init() {
  // start in the light 1-mile view when asked for (?view=Thomas Jefferson) or when that's where you left off
  const startFocus = params.has('view') ? params.get('view') === FOCUS.view : !params.has('at') && !params.has('data') && localStorage.getItem('focusTJ') === '1';
  data = await loadData(startFocus ? 'tj' : 'full');

  const tex = windowTextures(), gradient = toonGradient();
  for (const look of ['realistic', 'stylized']) { const M = makeMaterials(look, tex, gradient); M.wallsTall = M.walls; matsByLook[look] = M; }
  matsByLook.photoreal = photorealMaterials();
  matsByLook.cartoon = cartoonMaterials();
  for (const M of Object.values(matsByLook)) { addSway(M.crown, windUniforms); addWindowGlow(M.walls); if (M.wallsTall !== M.walls) addWindowGlow(M.wallsTall); }

  project = (lat, lon) => [(lon - data.origin.lon) * Math.cos(data.origin.lat * Math.PI / 180) * 111320, (lat - data.origin.lat) * 110540];
  const [fx, fy] = project(FOCUS.lat, FOCUS.lon);
  Object.assign(FOCUS, { cx: fx, cy: fy, x: fx, z: -fy });
  setupShared();
  activateCity(startFocus ? 'tj' : 'full', data, false);

  precip = new Precipitation(scene);
  clouds = new Clouds(scene, data.extent);
  lightning = new Lightning(scene);
  await afterCity();
}

// city.json = whole map (county data + aerial tiles; ?data=corridor loads the older OpenStreetMap-only map).
// tj.json = just the 1-mile circle around Thomas Jefferson MS: a much smaller download.
const loadData = async name => (await fetch(`./data/${name === 'tj' ? 'tj' : params.get('data') || 'city'}.json`)).json();

// Build the meshes for the whole map (focus = null) or for the circle around FOCUS, into their own group.
function buildCity(focus, raw) {
  const d = focus ? subsetData(raw, focus.cx, focus.cy, focus.r) : raw;
  const heightAt = makeTerrainSampler(raw);
  const c = { group: new THREE.Group(), focus, heightAt, low: Math.min(...raw.elevation.h) - (raw.elevation.base ?? Math.min(...raw.elevation.h)) };
  scene.add(c.group);
  let terrain = null;
  if (focus) { const t = buildFocusTerrain(heightAt, focus.cx, focus.cy, focus.r, c.low - 3); terrain = t.ground; c.skirt = new THREE.Mesh(t.skirt, skirtMat); c.skirt.receiveShadow = true; c.group.add(c.skirt); }
  else terrain = buildTerrain(d, heightAt);
  const { walls, wallsTall, roofs } = buildBuildings(d, heightAt);
  const roads = buildRoads(d, heightAt);
  const areas = buildAreas(d, heightAt);
  const trees = treePositions(d, heightAt);
  const city = c;
  const add = (key, geo, cast = false, receive = true) => {
    if (!geo) return;
    const m = new THREE.Mesh(geo, matsByLook[state.look][key]);
    m.castShadow = cast; m.receiveShadow = receive; m.userData.key = key;
    c.group.add(m); city[key] = m;
  };
  add('ground', terrain);
  add('green', areas.green);
  add('water', areas.water);
  add('roadMajor', roads.major); add('roadMinor', roads.minor); add('walk', roads.walk);
  add('walls', walls, true); add('wallsTall', wallsTall, true);
  city.roofMeshes = roofs.map(({ key, geo }) => {
    const m = new THREE.Mesh(geo, matsByLook[state.look].roofs); m.castShadow = true; m.receiveShadow = true; m.userData.key = key;
    c.group.add(m); return m;
  });

  // trees as two instanced meshes (trunk + crown)
  const trunkGeo = new THREE.CylinderGeometry(0.25, 0.35, 3, 5).translate(0, 1.5, 0);
  const crownReal = new THREE.IcosahedronGeometry(3.2, 1).scale(1, 1.15, 1).translate(0, 6, 0);
  const crownToon = new THREE.ConeGeometry(3.2, 7, 7).translate(0, 6.2, 0);
  const blob = (r, x, y, z) => new THREE.IcosahedronGeometry(r, 1).translate(x, y, z);
  const crownPhoto = new THREE.IcosahedronGeometry(3.0, 1).scale(1.05, 1.1, 1).translate(0, 6.1, 0); // light enough for 100k trees
  const crownCartoon = new THREE.IcosahedronGeometry(3.6, 3).translate(0, 6.6, 0);
  city.crownGeo = { realistic: crownReal, stylized: crownToon, photoreal: crownPhoto, cartoon: crownCartoon };
  // trees are grouped by photo tile so far-away groups can be skipped
  const keyOf = tileKeyFn(d), groups = new Map();
  for (const t of trees) { const k = keyOf(t[0], -t[2]); (groups.get(k) || groups.set(k, []).get(k)).push(t); }
  const dummy = new THREE.Object3D(), col = new THREE.Color();
  city.treeGroups = [...groups.values()].map(list => {
    const trunk = new THREE.InstancedMesh(trunkGeo, matsByLook[state.look].trunk, list.length);
    const crown = new THREE.InstancedMesh(city.crownGeo[state.look], matsByLook[state.look].crown, list.length);
    let cx = 0, cz = 0;
    list.forEach(([x, y, z, s], i) => {
      dummy.position.set(x, y, z); dummy.scale.setScalar(s); dummy.rotation.y = x * 7.1 + z; dummy.updateMatrix();
      trunk.setMatrixAt(i, dummy.matrix); crown.setMatrixAt(i, dummy.matrix);
      const ever = ((Math.abs(x * 13.7 + z * 7.3) * 1000) | 0) % 100 < 22; // some evergreens
      crown.setColorAt(i, ever ? col.set('#2f4a2a') : col.set('#ffffff'));
      cx += x / list.length; cz += z / list.length;
    });
    crown.castShadow = true; for (const m of [trunk, crown]) { m.receiveShadow = true; m.computeBoundingSphere(); c.group.add(m); }
    return { trunk, crown, cx, cz };
  });
  cityExtras(c, d, heightAt);
  return c;
}

// Show one city, building it first if needed. Remembers whether you were in the 1-mile view.
function activateCity(name, raw, remember = true) {
  if (city && city === cities[name]) return;
  if (!cities[name]) cities[name] = buildCity(name === 'tj' ? FOCUS : null, raw);
  if (city?.tiles) city.tiles.setEnabled(false);
  for (const [k, c] of Object.entries(cities)) c.group.visible = k === name;
  city = cities[name];
  heightAt = city.heightAt;
  if (surround) surround.position.y = city.low - 0.6;
  placeViews();
  const focus = !!city.focus;
  controls.maxDistance = focus ? 3200 : 5000;
  for (const l of placeLabels) l.visible = !focus || l.userData.view === FOCUS.view;
  $('focus-chip').hidden = !focus;
  document.querySelectorAll('#views button').forEach(b => b.classList.toggle('on', focus && b.textContent === FOCUS.view));
  if (remember) localStorage.setItem('focusTJ', focus ? '1' : '');
  if (matsByLook[state.look] && state.current) applyLook(state.look);
}

// Switching area the first time means downloading and building it: show a note while it does.
async function switchCity(name) {
  if (city && city === cities[name]) return;
  if (cities[name]) return activateCity(name);
  $('loading').textContent = name === 'tj' ? 'Loading the Thomas Jefferson area…' : 'Loading the whole map…';
  $('loading').classList.remove('done');
  try {
    const raw = await loadData(name);
    await new Promise(r => setTimeout(r, 30)); // let the note paint before the build blocks
    activateCity(name, raw);
  } finally { $('loading').classList.add('done'); }
}

// camera viewpoints; their heights depend on which area is loaded, so placeViews() runs on every switch
const views = {
  Overview: { at: [38.8885, -77.093], dist: 3300, dir: [-0.25, 0.85, 1] },
  Ballston: { at: [38.8818, -77.1115], dist: 650, dir: [0.6, 0.55, 1] },
  Clarendon: { at: [38.8868, -77.0953], dist: 600, dir: [-0.5, 0.5, 1] },
  Courthouse: { at: [38.8906, -77.0848], dist: 600, dir: [0.4, 0.5, 1] },
  Rosslyn: { at: [38.8960, -77.0720], dist: 750, dir: [-0.9, 0.45, 0.6] },
  'Thomas Jefferson': { at: [38.8700, -77.0963], dist: 520, dir: [0.15, 0.6, 1], label: 'Thomas Jefferson MS' },
  'Street level': { at: [38.8862, -77.0965], dist: 120, dir: [-1, 0.12, 0.25], noLabel: true },
};
function placeViews() {
  for (const [name, v] of Object.entries(views)) {
    const [x, y] = project(...v.at);
    v.target = new THREE.Vector3(x, heightAt(x, y) + (name === 'Street level' ? 15 : 0), -y);
    v.pos = v.target.clone().addScaledVector(new THREE.Vector3(...v.dir).normalize(), v.dist);
    if (v.lbl) v.lbl.position.copy(v.target).add(new THREE.Vector3(0, 35, 0));
  }
}

async function afterCity() {
  for (const [name, v] of Object.entries(views)) {
    const go = () => switchCity(name === FOCUS.view ? 'tj' : 'full').then(() => flyTo(v));
    const b = document.createElement('button'); b.textContent = name; b.onclick = go;
    $('views').append(b);
    if (name !== 'Overview' && !v.noLabel) {
      const el = document.createElement('div'); el.className = 'place'; el.textContent = v.label || name;
      el.onclick = go;
      const lbl = v.lbl = new CSS2DObject(el); lbl.position.copy(v.target).add(new THREE.Vector3(0, 35, 0));
      lbl.userData.view = name; lbl.visible = !city.focus || name === FOCUS.view; placeLabels.push(lbl);
      scene.add(lbl);
    }
  }
  let start = views[params.get('view')] || (city.focus ? views[FOCUS.view] : views.Overview);
  $('focus-whole').onclick = () => switchCity('full').then(() => flyTo(views.Overview));
  if (params.has('at')) { // ?at=lat,lon&dist=meters  (straight-down view, handy for checking alignment)
    const [x, y] = project(...params.get('at').split(',').map(Number)), dist = +params.get('dist') || 150;
    const target = new THREE.Vector3(x, heightAt(x, y), -y);
    start = { target, pos: target.clone().add(new THREE.Vector3(0, dist, 0.01 * dist)) };
  }
  camera.position.copy(start.pos); controls.target.copy(start.target);

  applyLook(state.look);
  setupUI();
  // radar box follows what you're looking at (re-centers once you've moved ~400 m)
  const unproject = (x, y) => [data.origin.lat + y / 110540, data.origin.lon + x / (Math.cos(data.origin.lat * Math.PI / 180) * 111320)];
  const radar = new RadarBox($('radar'), { lat: LAT, lon: LON });
  const followRadar = () => radar.setCenter(...unproject(controls.target.x, -controls.target.z));
  followRadar(); setInterval(followRadar, 1500);
  $('loading').classList.add('done');
  // light the scene with a neutral placeholder until live data arrives
  state.current = toState({ time: params.has('hour') ? new Date(new Date().setHours(+params.get('hour'), 0, 0, 0)) : new Date(), temp: 50, feels: 50, pop: 0, precip: 0, snowfall: 0, code: 1, cloud: 20, vis: 20000, wind: 5, dir: 270, gust: 8 });
  applyWeather(state.current);

  try {
    state.weather = await fetchWeather();
    console.info('weather source', state.weather.source, JSON.stringify(state.weather.now));
  } catch (e) {
    console.warn('weather failed', e);
    $('w-desc').textContent = 'Weather unavailable — showing clear skies';
    state.weather = { now: toState({ time: new Date(), temp: 50, feels: 50, pop: 0, precip: 0, snowfall: 0, code: 0, cloud: 10, vis: 20000, wind: 5, dir: 270, gust: 8 }), hours: [], alerts: [] };
  }
  $('t-slider').max = Math.min(24, state.weather.hours.length);
  updateWeather();
  setInterval(async () => { try { state.weather = await fetchWeather(); updateWeather(); } catch {} }, 10 * 60 * 1000);
}

// Aerial photo streaming (when the map has tiles), winter tree twigs, plain ground past the map edge,
// and the county's street lights.
const placeLabels = [];
const skirtMat = new THREE.MeshStandardMaterial({ color: '#6b5a45', roughness: 1, side: THREE.DoubleSide });
function setupShared() {
  if (data.ortho?.tiles) {
    LOOKS.photoreal = { ...LOOKS.photoreal, ground: '#ffffff' };
    const e = data.extent;
    surround = new THREE.Mesh(new THREE.PlaneGeometry(16000, 16000).rotateX(-Math.PI / 2), new THREE.MeshStandardMaterial({ color: '#5f6650', roughness: 1 }));
    surround.position.set((e.xmin + e.xmax) / 2, -0.6, -(e.ymin + e.ymax) / 2); surround.receiveShadow = true;
    scene.add(surround);
  }
  const twig = document.createElement('canvas'); twig.width = twig.height = 128; const tg = twig.getContext('2d');
  tg.fillStyle = '#000'; tg.fillRect(0, 0, 128, 128); tg.strokeStyle = '#fff';
  for (let i = 0; i < 260; i++) { tg.lineWidth = 0.6 + Math.random() * 1.6; tg.beginPath(); const x = Math.random() * 128, y = Math.random() * 128, a = Math.random() * 6.28, l = 6 + Math.random() * 18; tg.moveTo(x, y); tg.lineTo(x + Math.cos(a) * l, y + Math.sin(a) * l); tg.stroke(); }
  state.twigMap = new THREE.CanvasTexture(twig);
}
function cityExtras(city, d, heightAt) {
  if (d.ortho?.tiles) city.tiles = new PhotoTiles({ renderer, scene: city.group, data: d, heightAt, groundMaterial: matsByLook.photoreal.ground, clip: city.focus });
  if (d.lights?.length) {
    const pts = new Float32Array(d.lights.length * 3);
    d.lights.forEach(([x, y, h], i) => pts.set([x, heightAt(x, y) + h, -y], i * 3));
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(pts, 3));
    const c = document.createElement('canvas'); c.width = c.height = 64; const cx = c.getContext('2d');
    const gr = cx.createRadialGradient(32, 32, 0, 32, 32, 32); gr.addColorStop(0, 'rgba(255,230,180,1)'); gr.addColorStop(0.25, 'rgba(255,200,120,0.6)'); gr.addColorStop(1, 'rgba(255,180,90,0)');
    cx.fillStyle = gr; cx.fillRect(0, 0, 64, 64);
    city.lamps = new THREE.Points(g, new THREE.PointsMaterial({ size: 5, map: new THREE.CanvasTexture(c), transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: true }));
    city.group.add(city.lamps);
  }
}

let fly = null;
function flyTo(v) { fly = { t: 0, fromPos: camera.position.clone(), fromTarget: controls.target.clone(), toPos: v.pos, toTarget: v.target }; }

// Turn the camera so north points up the screen, keeping the same spot, zoom and tilt.
function orientNorth() {
  const off = camera.position.clone().sub(controls.target);
  const flat = Math.hypot(off.x, off.z);
  flyTo({ target: controls.target.clone(), pos: controls.target.clone().add(new THREE.Vector3(0, off.y, flat)) });
}
// Spin the compass needle to match the camera heading.
function updateCompass() {
  const off = camera.position.clone().sub(controls.target);
  const heading = Math.atan2(off.x, off.z); // 0 when looking north
  $('compass-needle').style.transform = `rotate(${heading}rad)`;
}

// ---------- looks ----------
function applyLook(look) {
  state.look = look;
  const M = matsByLook[look];
  for (const key of ['ground', 'green', 'water', 'roadMajor', 'roadMinor', 'walk', 'walls', 'wallsTall']) if (city[key]) city[key].material = M[key];
  paintBuildings(city.walls.geometry, look, false);
  if (city.wallsTall) paintBuildings(city.wallsTall.geometry, look, false);
  const photo = look === 'photoreal' && !!city.tiles;
  for (const m of city.roofMeshes) {
    paintBuildings(m.geometry, look, true);
    if (photo) m.material = m.userData.photoMat || (m.userData.photoMat = city.tiles.roofMaterial(m.userData.key, M.roofs));
    else m.material = M.roofs;
  }
  if (city.tiles) city.tiles.setEnabled(photo);
  if (surround) surround.visible = photo || !!city.focus;
  const photoGround = photo;
  for (const k of ['green', 'roadMajor', 'roadMinor', 'walk', 'water']) if (city[k]) city[k].visible = !photoGround;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  scene.environment = null;
  if (look === 'photoreal' && !post.photoreal) post.photoreal = makePhotorealComposer(renderer, scene, camera);
  if (look === 'cartoon' && !post.cartoon) post.cartoon = makeInkRenderer(renderer, scene, camera);
  for (const g of city.treeGroups) { g.trunk.material = M.trunk; g.crown.material = M.crown; g.crown.geometry = city.crownGeo[look]; }
  if (look === 'stylized' && !city.edges) {
    city.edges = new THREE.LineSegments(new THREE.EdgesGeometry(city.walls.geometry, 35), new THREE.LineBasicMaterial({ color: 0x2b2f3a, transparent: true, opacity: 0.45 }));
    city.group.add(city.edges);
  }
  if (city.edges) city.edges.visible = look === 'stylized';
  renderer.toneMappingExposure = look === 'stylized' ? 1.05 : look === 'photoreal' ? 0.7 : 1;
  sun.shadow.radius = look === 'stylized' ? 1 : 3;
  document.querySelectorAll('#style-seg button').forEach(b => b.classList.toggle('on', b.dataset.style === look));
  if (state.current) applyWeather(state.current);
}

// ---------- weather → scene ----------
function selectedState() {
  const w = state.weather; if (!w) return null;
  let s = state.hour === 0 ? w.now : (w.hours[state.hour - 1] || w.now);
  if (state.presetName === 'night') {
    const t = new Date(); t.setHours(22, 0, 0, 0);
    return { ...preset('clear', s), time: t };
  }
  if (state.presetName !== 'live') s = { ...preset(state.presetName, s), time: s.time };
  if (params.has('hour')) { const t = new Date(s.time); t.setHours(+params.get('hour'), 0, 0, 0); s = { ...s, time: t }; }
  return s;
}

function updateWeather() {
  const s = selectedState(); if (!s) return;
  state.current = s;
  applyWeather(s);
  // readout
  const isNight = sunPosition(s.time, LAT, LON).elevation < -0.05;
  $('w-icon').textContent = isNight && s.code <= 2 ? (s.code === 0 ? '🌙' : '☁️') : s.icon;
  $('w-temp').textContent = Math.round(s.temp) + '°';
  $('w-desc').textContent = s.nws && state.presetName === 'live' ? s.nws : s.desc;
  $('w-feels').textContent = Math.round(s.feels) + '°';
  $('w-pop').textContent = (s.pop ?? 0) + '%';
  $('w-wind').textContent = `${Math.round(s.wind)} mph ${compass(s.dir)}` + (s.gust > s.wind + 5 ? `, gusts ${Math.round(s.gust)}` : '');
  $('w-cloud').textContent = Math.round(s.cloud) + '%';
  $('w-vis').textContent = s.vis == null ? '--' : s.vis >= 16000 ? '10+ mi' : (s.vis / 1609).toFixed(1) + ' mi';
  $('w-advice').textContent = advice(s);
  $('w-alerts').textContent = state.presetName === 'live' ? (state.weather.alerts || []).join(' · ') : '';
  $('t-label').textContent = state.hour === 0 ? 'Now' : `${s.time.toLocaleTimeString([], { weekday: 'short', hour: 'numeric' })} (+${state.hour}h)`;
}

const C = (h) => new THREE.Color(h);
function applyWeather(s) {
  const look = state.look, M = matsByLook[look], L = LOOKS[look];
  const toonish = look === 'stylized' || look === 'cartoon';
  // wind vector in scene units (m/s), blowing FROM dir → toward dir+180
  const ms = s.wind * 0.447, rad = (s.dir + 180) * Math.PI / 180;
  const windVec = new THREE.Vector2(Math.sin(rad) * ms, -Math.cos(rad) * ms);
  windUniforms.uWindVec.value.copy(windVec);
  precip.set(s, windVec);
  clouds.set(s, windVec, toonish ? 'stylized' : 'realistic');

  // sun & time of day
  const sp = sunPosition(s.time, LAT, LON);
  const elev = sp.elevation, day = THREE.MathUtils.smoothstep(elev, -0.1, 0.12);
  const golden = THREE.MathUtils.smoothstep(elev, 0.35, 0.02) * day;
  const sunDir = new THREE.Vector3(Math.sin(sp.azimuth) * Math.cos(elev), Math.sin(elev), -Math.cos(sp.azimuth) * Math.cos(elev));
  state.sunDir = sunDir;
  const overcast = Math.min(1, s.cloud01 * 1.1 + (s.precipType !== 'none' ? 0.3 : 0));

  // sky colors
  const dayTop = C(look === 'cartoon' ? '#2fb4ff' : toonish ? '#56a8ff' : '#3c78c4').lerp(C('#8d969f'), overcast);
  const dayHor = C(look === 'cartoon' ? '#bff0ff' : toonish ? '#cdeaff' : '#b3cde6').lerp(C('#b9bec3'), overcast).lerp(C('#f2a46a'), golden * (1 - overcast) * 0.8);
  const nightTop = C('#04060c'), nightHor = C(toonish ? '#26305a' : '#141c2c');
  skyUniforms.top.value.copy(nightTop).lerp(dayTop, day);
  skyUniforms.horizon.value.copy(nightHor).lerp(dayHor, day);
  skyUniforms.sunDir.value.copy(sunDir);
  skyUniforms.sunColor.value.copy(C('#fff3dd').lerp(C('#ff9a4a'), golden));
  skyUniforms.glow.value = day * (1 - overcast * 0.95);

  // lights
  // sunny = clear sky in daytime: warmer, stronger sunlight for crisp warm light and deeper shadows
  const sunny = day * Math.max(0, 1 - overcast * 1.4);
  sun.intensity = ((toonish ? 2.2 : look === 'photoreal' ? 3.6 : 2.8) * (1 - overcast * 0.8) + sunny * (look === 'photoreal' ? 2.4 : 1.1)) * day;
  sun.color.copy(C('#fff4e5').lerp(C('#ffc98a'), sunny * 0.85).lerp(C('#ffa860'), golden));
  sun.castShadow = sun.intensity > 0.3;
  hemi.intensity = ((look === 'photoreal' ? 0.32 : 0.45) + day * (toonish ? 1.3 : look === 'photoreal' ? 0.35 : 1.0) * (1 - overcast * 0.3) * (s.storm ? 0.45 : 1)) * (1 - sunny * 0.25);
  hemi.color.copy(C('#5a6a9a').lerp(C('#cfe3ff'), day).lerp(C('#d0d4d8'), overcast * day));
  hemi.groundColor.copy(C('#1a1a22').lerp(C('#6b6a58'), day));

  // fog: visibility in meters → exponential density (≈ contrast threshold), plus haze
  const vis = Math.max(250, s.vis ?? 20000);
  scene.fog.density = Math.min(0.0024, 1.2 / vis + (look === 'photoreal' ? 0.00012 : 0.00022) + (s.precipType !== 'none' ? s.intensity * 0.0005 : 0));
  scene.fog.color.copy(skyUniforms.horizon.value);
  if (s.fog) skyUniforms.top.value.lerp(skyUniforms.horizon.value, 0.7);
  if (s.storm) { skyUniforms.horizon.value.lerp(C('#5d646e'), 0.55 * day); skyUniforms.top.value.lerp(C('#3c424b'), 0.6 * day); scene.fog.color.copy(skyUniforms.horizon.value); }

  // night lights
  const night = 1 - day;
  M.walls.emissiveIntensity = night * (toonish ? 0.5 : 1.2);
  M.wallsTall.emissiveIntensity = night * (toonish ? 0.5 : 1.2);
  for (const k of ['roadMajor', 'roadMinor']) { M[k].emissive = C('#ffb347'); M[k].emissiveIntensity = night * 0.05; }

  // wet / snowy surfaces
  const wet = s.precipType === 'rain' ? 0.5 + s.intensity * 0.5 : 0;
  const snow = Math.max(s.snowCover || 0, s.precipType === 'snow' ? 0.35 + s.intensity * 0.4 : 0);
  const white = C('#f4f7fb');
  M.ground.color.copy(C(L.ground)).lerp(white, snow * 0.9);
  M.green.color.copy(C(L.groundGreen)).lerp(white, snow);
  M.roofs.emissive = C('#e8eef5'); M.roofs.emissiveIntensity = snow * (toonish ? 0.5 : 0.6); // snow on roofs
  for (const m of city.roofMeshes) if (m.userData.photoMat) { m.userData.photoMat.emissive = M.roofs.emissive; m.userData.photoMat.emissiveIntensity = M.roofs.emissiveIntensity; }
  for (const k of ['roadMajor', 'roadMinor', 'walk']) {
    M[k].color.copy(C(L[k])).multiplyScalar(1 - wet * 0.35).lerp(white, snow * (k === 'walk' ? 0.7 : 0.25));
    if (look === 'realistic') { M[k].roughness = 0.9 - wet * 0.65; M[k].metalness = wet * 0.15; }
  }
  const month = s.time.getMonth();
  const winter = month <= 2 || month >= 10;
  M.crown.color.copy(C(winter ? L.crownWinter : L.crownSummer)).lerp(white, snow * 0.6);
  if (state.twigMap && look === 'photoreal') {
    const bare = winter; M.crown.alphaMap = bare ? state.twigMap : null; M.crown.alphaTest = bare ? 0.5 : 0; M.crown.side = bare ? THREE.DoubleSide : THREE.FrontSide; M.crown.needsUpdate = true;
  }
  state.storm = s.storm;
  if (city.lamps) { city.lamps.visible = night > 0.3; city.lamps.material.opacity = Math.min(1, night * 1.3); }
  // photoreal: physically based sky + reflections from it when the sky is mostly clear
  const usePhysSky = look === 'photoreal' && overcast < 0.6;
  physSky.visible = false; sky.visible = true; // the gradient sky reads bluer on screen; the physical sky still lights reflections
  if (usePhysSky) {
    for (const k of [physSky, envSky]) {
      const u = k.material.uniforms;
      u.sunPosition.value.copy(sunDir); u.turbidity.value = 2 + overcast * 8; u.rayleigh.value = day > 0.5 ? 2 : 2.5; u.mieCoefficient.value = 0.004; u.mieDirectionalG.value = 0.85;
    }
    if (envRT) envRT.dispose();
    envRT = pmrem.fromScene(envScene, 0.02);
    scene.environment = envRT.texture;
    scene.environmentIntensity = 0.2 + day * 0.5;
  } else scene.environment = null;
}

// ---------- UI ----------
function setupUI() {
  $('style-seg').onclick = e => { const b = e.target.closest('button'); if (b) applyLook(b.dataset.style); };
  $('preset-seg').onclick = e => {
    const b = e.target.closest('button'); if (!b) return;
    state.presetName = b.dataset.preset;
    document.querySelectorAll('#preset-seg button').forEach(x => x.classList.toggle('on', x === b));
    updateWeather();
  };
  document.querySelectorAll('#preset-seg button').forEach(x => x.classList.toggle('on', x.dataset.preset === state.presetName));
  $('north').onclick = orientNorth;
  // minimize: keep just the weather readout; remembered between visits
  const setMin = on => { $('panel').classList.toggle('min', on); $('minimize').textContent = on ? '+' : '–'; $('minimize').title = on ? 'Show controls' : 'Hide controls'; localStorage.setItem('panelMin', on ? '1' : ''); };
  setMin(!!localStorage.getItem('panelMin'));
  $('minimize').onclick = () => setMin(!$('panel').classList.contains('min'));
  $('t-slider').oninput = e => { state.hour = +e.target.value; updateWeather(); };
  addEventListener('resize', () => { camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix(); renderer.setSize(innerWidth, innerHeight); labelRenderer.setSize(innerWidth, innerHeight); for (const p of Object.values(post)) p.setSize(innerWidth, innerHeight); });
}

// ---------- loop ----------
const timer = new THREE.Timer();
function frame(now) {
  timer.update(now);
  const dt = Math.min(0.05, timer.getDelta()), t = timer.getElapsed();
  if (fly) {
    fly.t = Math.min(1, fly.t + dt / 2.2);
    const k = fly.t < 0.5 ? 4 * fly.t ** 3 : 1 - (-2 * fly.t + 2) ** 3 / 2;
    camera.position.lerpVectors(fly.fromPos, fly.toPos, k);
    controls.target.lerpVectors(fly.fromTarget, fly.toTarget, k);
    if (fly.t >= 1) fly = null;
  }
  controls.update();
  if (city?.focus) { // in the 1-mile view, don't let the camera wander off the circle
    const f = city.focus, dx = controls.target.x - f.x, dz = controls.target.z - f.z, dist = Math.hypot(dx, dz), lim = f.r * 0.85;
    if (dist > lim) { const k = (dist - lim) / dist, sx = -dx * k, sz = -dz * k; controls.target.x += sx; controls.target.z += sz; camera.position.x += sx; camera.position.z += sz; }
  }
  if (city) {
    windUniforms.uTime.value = t;
    precip.update(t, controls.target.clone().setY(controls.target.y + 150), state.look === 'stylized' || state.look === 'cartoon' ? 'stylized' : 'realistic');
    clouds.update(dt, camera);
    lightning.update(t, dt, state.storm);
    if (city.tiles) city.tiles.update(controls.target, camera, performance.now());
    // draw trees only within a radius that grows as you zoom out
    if (city.treeGroups.length > 1 && (state.treeCheck = (state.treeCheck || 0) + 1) % 15 === 0) {
      const r = THREE.MathUtils.clamp(camera.position.distanceTo(controls.target) * 1.1, 550, 1400);
      for (const g of city.treeGroups) { const v = Math.hypot(g.cx - controls.target.x, g.cz - controls.target.z) < r; g.trunk.visible = g.crown.visible = v; }
    }
    // keep the shadow box centered on what we're looking at
    if (state.sunDir) {
      sun.position.copy(controls.target).addScaledVector(state.sunDir, 2500);
      sun.target.position.copy(controls.target);
    }
    sky.position.copy(camera.position); physSky.position.copy(camera.position);
  }
  // ambient occlusion is the costliest extra: drop it automatically on slow devices
  if (state.look === 'photoreal' && !state.noAO) {
    state.ft = (state.ft ?? 16) * 0.95 + dt * 1000 * 0.05;
    if (t > 6 && state.ft > 45) { state.noAO = true; console.info('slow device: ambient occlusion off'); }
  }
  if (post[state.look] && !(state.look === 'photoreal' && state.noAO)) post[state.look].render(); else renderer.render(scene, camera);
  labelRenderer.render(scene, camera);
  updateCompass();
  requestAnimationFrame(frame);
}

init().catch(e => { console.error(e); $('loading').textContent = 'Failed to load: ' + e.message; });
frame();
window.__app = { cities, switchCity, state, applyLook, updateWeather, camera, controls, renderer, physSky, post, scene, get city() { return city; } };

// The two visual styles: "realistic" and "stylized" (cartoon / toon-shaded).
import * as THREE from 'three';

const PASTEL_WALLS = ['#f6d5a8', '#f2b5a0', '#a8d5e2', '#c9b6e4', '#f9e79f', '#b8e0b0', '#ffd1dc', '#ffe0b2'];
const PASTEL_TALL = ['#9ec9f0', '#cfe3f7', '#b3e5fc', '#e1e8f0'];
const PASTEL_ROOFS = ['#e46a5a', '#5a7bd8', '#4fb08a', '#f0a04b', '#9b6bd1'];
const REAL_WALLS = ['#a0563f', '#8e4a36', '#b8a58a', '#c9bfae', '#d8d2c4', '#9c8f80', '#b06a50', '#e3dfd6'];
const REAL_TALL = ['#7d8a96', '#8c99a5', '#5f6f7d', '#a9b2ba', '#c2c6c9', '#6a7f8f'];
const REAL_ROOFS = ['#8a8d90', '#77797c', '#9a9894', '#6c6f72', '#a39a8e', '#5f6366'];

export const LOOKS = {
  realistic: {
    ground: '#8b8c80', groundGreen: '#6f8a52', roadMajor: '#3b3e43', roadMinor: '#4b4e53', walk: '#b6aea2', water: '#3d6b88',
    crownSummer: '#3f6b35', crownWinter: '#6e6650', trunk: '#4e3b2b', walls: REAL_WALLS, tall: REAL_TALL, roofs: REAL_ROOFS,
  },
  // mockup: more realistic
  photoreal: {
    ground: '#6c7558', groundGreen: '#557a3c', roadMajor: '#2e3033', roadMinor: '#3b3d40', walk: '#9c968c', water: '#2f5a75',
    crownSummer: '#3a5e2e', crownWinter: '#4f4338', trunk: '#3f3024', walls: ['#9a5a45', '#e8e4da', '#b49c80', '#c8bca8', '#d6cfc0', '#9aa0a3', '#a8644c', '#f0ede6', '#c9c2b4', '#7d8a8f'],
    tall: ['#6f8597', '#7f93a3', '#56697a', '#9aa8b4', '#b8c0c6', '#5d7486'], roofs: ['#6a6b6d', '#5b5c5e', '#7a7874', '#4f5153', '#857e75'],
    gables: ['#4a4644', '#5a4a40', '#3e4247', '#6b5446', '#55504a'],
  },
  // mockup: chunky cartoon town
  cartoon: {
    ground: '#7ed957', groundGreen: '#4cc94a', roadMajor: '#5b5f73', roadMinor: '#6f7389', walk: '#ffe7b0', water: '#2fb6ff',
    crownSummer: '#36c24a', crownWinter: '#ff9f2e', trunk: '#9a5b2e', walls: ['#ff8fb1', '#ffd166', '#7ae0c8', '#b49cff', '#ffb26b', '#8ed1ff', '#f6f0d8', '#c7f27a'],
    tall: ['#9fd6ff', '#c9b8ff', '#ffe08a', '#a8f0d8'], roofs: ['#e8504a', '#7a5af5', '#ff8a2e', '#2bb3a3', '#e04f9b'],
    gables: ['#e8504a', '#c2410c', '#7a5af5', '#2bb3a3', '#d94f8a', '#8b5e3c'],
  },
  stylized: {
    ground: '#b9df8f', groundGreen: '#7cc95c', roadMajor: '#6b7280', roadMinor: '#8a909b', walk: '#f3e9d2', water: '#4fb3e8',
    crownSummer: '#4caf50', crownWinter: '#d9a441', trunk: '#8d6e63', walls: PASTEL_WALLS, tall: PASTEL_TALL, roofs: PASTEL_ROOFS,
  },
};

const pick = (arr, r) => new THREE.Color(arr[Math.min(arr.length - 1, Math.floor(r * arr.length))]);

// Fill the 'color' attribute of a building geometry from its per-building 'tint' attribute.
export function paintBuildings(geo, look, roofs) {
  const L = LOOKS[look], tint = geo.attributes.tint, n = tint.count;
  let col = geo.attributes.color;
  if (!col) { col = new THREE.BufferAttribute(new Float32Array(n * 3), 3); geo.setAttribute('color', col); }
  const c = new THREE.Color();
  for (let i = 0; i < n; i++) {
    const r = tint.getX(i), g = tint.getY(i), tall = tint.getZ(i);
    if (roofs === 'gables') c.copy(pick(L.gables || L.roofs, r));
    else if (roofs) c.copy(pick(L.roofs, look === 'stylized' || look === 'cartoon' ? g : r));
    else c.copy(pick(tall ? L.tall : L.walls, r));
    if (look === 'realistic') c.multiplyScalar(0.88 + g * 0.24);
    if (look === 'photoreal') c.multiplyScalar(0.72 + g * 0.2);
    col.setXYZ(i, c.r, c.g, c.b);
  }
  col.needsUpdate = true;
}

// Window texture: UVs on walls are in meters, so one texture tile = 12 m wide x 13.6 m tall (4 floors).
export function windowTextures() {
  const S = 256, cols = 4, rows = 4;
  const base = document.createElement('canvas'); base.width = base.height = S;
  const lit = document.createElement('canvas'); lit.width = lit.height = S;
  const b = base.getContext('2d'), l = lit.getContext('2d');
  b.fillStyle = '#ffffff'; b.fillRect(0, 0, S, S);
  l.fillStyle = '#000000'; l.fillRect(0, 0, S, S);
  const cw = S / cols, ch = S / rows;
  for (let i = 0; i < cols; i++) for (let j = 0; j < rows; j++) {
    const x = i * cw + cw * 0.18, y = j * ch + ch * 0.25, w = cw * 0.64, h = ch * 0.5;
    b.fillStyle = '#3a4550'; b.fillRect(x, y, w, h);
    b.fillStyle = 'rgba(255,255,255,0.18)'; b.fillRect(x, y, w, h * 0.35);
    if (Math.random() < 0.45) { l.fillStyle = Math.random() < 0.5 ? '#ffd9a0' : '#fff1d6'; l.fillRect(x, y, w, h); }
  }
  const mk = c => { const t = new THREE.CanvasTexture(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(1 / 12, 1 / 13.6); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8; return t; };
  return { map: mk(base), emissive: mk(lit) };
}

export function toonGradient() {
  const data = new Uint8Array([90, 170, 255]);
  const t = new THREE.DataTexture(data, 3, 1, THREE.RedFormat);
  t.minFilter = t.magFilter = THREE.NearestFilter; t.needsUpdate = true;
  return t;
}

// Creates one material per surface for a look.
export function makeMaterials(look, tex, gradient) {
  const L = LOOKS[look];
  if (look === 'realistic') {
    const std = (color, o = {}) => new THREE.MeshStandardMaterial({ color, roughness: 0.9, metalness: 0, ...o });
    return {
      ground: std(L.ground), green: std(L.groundGreen, { polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -2 }),
      roadMajor: std(L.roadMajor, { polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4 }),
      roadMinor: std(L.roadMinor, { polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4 }),
      walk: std(L.walk, { polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -3 }),
      water: std(L.water, { roughness: 0.15, metalness: 0.2, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -2 }),
      walls: std(0xffffff, { vertexColors: true, map: tex.map, emissiveMap: tex.emissive, emissive: 0xffffff, emissiveIntensity: 0, roughness: 0.75 }),
      roofs: std(0xffffff, { vertexColors: true, roughness: 0.85 }),
      crown: std(L.crownSummer, { flatShading: true }), trunk: std(L.trunk),
    };
  }
  const toon = (color, o = {}) => new THREE.MeshToonMaterial({ color, gradientMap: gradient, ...o });
  return {
    ground: toon(L.ground), green: toon(L.groundGreen, { polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -2 }),
    roadMajor: toon(L.roadMajor, { polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4 }),
    roadMinor: toon(L.roadMinor, { polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4 }),
    walk: toon(L.walk, { polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -3 }),
    water: toon(L.water, { polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -2 }),
    walls: toon(0xffffff, { vertexColors: true, emissive: 0xffe9a8, emissiveIntensity: 0 }),
    roofs: toon(0xffffff, { vertexColors: true }),
    crown: toon(L.crownSummer), trunk: toon(L.trunk),
  };
}

// Scales each building's night-time window glow by its 'lit' attribute.
export function addWindowGlow(material) {
  material.onBeforeCompile = shader => {
    shader.vertexShader = 'attribute float lit; varying float vLit;\n' + shader.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\n vLit = lit;');
    shader.fragmentShader = 'varying float vLit;\n' + shader.fragmentShader.replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\n totalEmissiveRadiance *= vLit;');
  };
}

// Adds wind sway to the instanced tree crowns.
export function addSway(material, uniforms) {
  material.onBeforeCompile = shader => {
    shader.uniforms.uTime = uniforms.uTime; shader.uniforms.uWindVec = uniforms.uWindVec;
    shader.vertexShader = 'uniform float uTime; uniform vec2 uWindVec;\n' + shader.vertexShader.replace('#include <begin_vertex>', `#include <begin_vertex>
      #ifdef USE_INSTANCING
        vec2 ph = instanceMatrix[3].xz * 0.05;
        float k = max(0.0, position.y - 2.0) / 8.0;
        float strength = length(uWindVec);
        float wob = sin(uTime * (1.5 + strength * 0.15) + ph.x + ph.y) * (0.15 + strength * 0.03);
        transformed.xz += (uWindVec * 0.04 + normalize(uWindVec + 0.0001) * wob) * k * k;
      #endif`);
  };
  material.needsUpdate = true;
}

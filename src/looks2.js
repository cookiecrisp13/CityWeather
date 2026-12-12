// Materials for the two mockup looks: "photoreal" and "cartoon".
import * as THREE from 'three';
import { LOOKS } from './looks.js';

function canvasTex(w, h, draw, repeat, srgb = true) {
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  draw(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = 8;
  if (repeat) t.repeat.set(...repeat);
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
const noise = (g, w, h, a, n = 6000) => { for (let i = 0; i < n; i++) { g.fillStyle = `rgba(${Math.random() < 0.5 ? '0,0,0' : '255,255,255'},${Math.random() * a})`; g.fillRect(Math.random() * w, Math.random() * h, 1 + Math.random() * 2, 1 + Math.random() * 2); } };

// ---------- photoreal ----------
function photoTextures() {
  // low/mid-rise: masonry with framed windows, 4 floors x 4 bays per tile (12 m x 13.6 m)
  const masonry = canvasTex(512, 512, (g, w, h) => {
    g.fillStyle = '#ffffff'; g.fillRect(0, 0, w, h);
    for (let y = 0; y < h; y += 6) { g.fillStyle = 'rgba(0,0,0,0.06)'; g.fillRect(0, y, w, 1); } // mortar courses
    noise(g, w, h, 0.08, 12000);
    const cw = w / 4, ch = h / 4;
    for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) {
      const x = i * cw + cw * 0.22, y = j * ch + ch * 0.22, ww = cw * 0.56, hh = ch * 0.58;
      g.fillStyle = 'rgba(255,255,255,0.9)'; g.fillRect(x - 3, y - 3, ww + 6, hh + 8); // frame + sill
      const grd = g.createLinearGradient(x, y, x + ww, y + hh); grd.addColorStop(0, '#2c3a46'); grd.addColorStop(1, '#5d7182');
      g.fillStyle = grd; g.fillRect(x, y, ww, hh);
      g.fillStyle = 'rgba(255,255,255,0.85)'; g.fillRect(x + ww / 2 - 1, y, 2, hh); g.fillRect(x, y + hh * 0.45, ww, 2);
    }
  }, [1 / 12, 1 / 13.6]);
  const masonryLit = canvasTex(512, 512, (g, w, h) => {
    g.fillStyle = '#000'; g.fillRect(0, 0, w, h);
    const cw = w / 4, ch = h / 4;
    for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) if (Math.random() < 0.4) {
      g.fillStyle = Math.random() < 0.6 ? '#ffcf8a' : '#fff0d0'; g.fillRect(i * cw + cw * 0.22, j * ch + ch * 0.22, cw * 0.56, ch * 0.58);
    }
  }, [1 / 12, 1 / 13.6]);
  // towers: glass curtain wall with mullions and spandrels, 1 tile = 9 m x 8 m (2 floors)
  const glass = canvasTex(256, 256, (g, w, h) => {
    g.fillStyle = '#9fb3c4'; g.fillRect(0, 0, w, h);
    for (let j = 0; j < 2; j++) { g.fillStyle = '#4b5a66'; g.fillRect(0, j * h / 2 + h * 0.4, w, h * 0.1); }
    g.fillStyle = '#d9e0e6';
    for (let i = 0; i <= 6; i++) g.fillRect(i * w / 6 - 1, 0, 3, h);
    for (let j = 0; j < 2; j++) g.fillRect(0, j * h / 2, w, 3);
  }, [1 / 9, 1 / 8]);
  const glassLit = canvasTex(256, 256, (g, w, h) => {
    g.fillStyle = '#000'; g.fillRect(0, 0, w, h);
    for (let i = 0; i < 6; i++) for (let j = 0; j < 2; j++) if (Math.random() < 0.55) { g.fillStyle = '#fff1d6'; g.fillRect(i * w / 6 + 2, j * h / 2 + 3, w / 6 - 4, h * 0.37); }
  }, [1 / 9, 1 / 8]);
  const ground = canvasTex(512, 512, (g, w, h) => { g.fillStyle = '#ffffff'; g.fillRect(0, 0, w, h); noise(g, w, h, 0.12, 40000); }, null);
  const asphalt = canvasTex(256, 256, (g, w, h) => { g.fillStyle = '#ffffff'; g.fillRect(0, 0, w, h); noise(g, w, h, 0.18, 15000); g.fillStyle = 'rgba(255,255,255,0.9)'; for (let y = 0; y < h; y += 64) g.fillRect(w / 2 - 2, y, 4, 30); }, null);
  const shingles = canvasTex(256, 256, (g, w, h) => { g.fillStyle = '#ffffff'; g.fillRect(0, 0, w, h); for (let y = 0; y < h; y += 16) { g.fillStyle = 'rgba(0,0,0,0.25)'; g.fillRect(0, y, w, 2); for (let x = (y / 16) % 2 * 16; x < w; x += 32) g.fillRect(x, y, 2, 16); } noise(g, w, h, 0.1, 6000); }, null);
  return { masonry, masonryLit, glass, glassLit, ground, asphalt, shingles };
}

export function photorealMaterials() {
  const L = LOOKS.photoreal, T = photoTextures();
  const std = (color, o = {}) => new THREE.MeshStandardMaterial({ color, roughness: 0.9, metalness: 0, ...o });
  const off = (f, u) => ({ polygonOffset: true, polygonOffsetFactor: f, polygonOffsetUnits: u });
  // ground/road textures use world-space UVs computed in the shader-less way: planar map via repeat on generated uvs
  return {
    ground: std(L.ground, { roughness: 1 }),
    green: std(L.groundGreen, { roughness: 1, ...off(-1, -2) }),
    roadMajor: std(L.roadMajor, { map: T.asphalt, roughness: 0.85, ...off(-2, -4) }),
    roadMinor: std(L.roadMinor, { roughness: 0.9, ...off(-2, -4) }),
    walk: std(L.walk, off(-2, -3)),
    water: std(L.water, { roughness: 0.05, metalness: 0.3, ...off(-1, -2) }),
    walls: std(0xffffff, { vertexColors: true, map: T.masonry, emissiveMap: T.masonryLit, emissive: 0xffffff, emissiveIntensity: 0, roughness: 0.8 }),
    wallsTall: std(0xffffff, { vertexColors: true, map: T.glass, emissiveMap: T.glassLit, emissive: 0xffffff, emissiveIntensity: 0, roughness: 0.12, metalness: 0.75, envMapIntensity: 1.3 }),
    roofs: std(0xffffff, { vertexColors: true, roughness: 0.95 }),
    gables: std(0xffffff, { vertexColors: true, roughness: 0.9, side: THREE.DoubleSide }),
    crown: std(L.crownSummer, { roughness: 1 }), trunk: std(L.trunk),
  };
}

// ---------- cartoon ----------
export function cartoonMaterials() {
  const L = LOOKS.cartoon;
  const grad = new THREE.DataTexture(new Uint8Array([120, 255]), 2, 1, THREE.RedFormat); // hard two-tone shading
  grad.minFilter = grad.magFilter = THREE.NearestFilter; grad.needsUpdate = true;
  // big friendly windows with chunky frames, 3 bays x 3 floors per 12 m x 10.2 m
  const win = canvasTex(256, 256, (g, w, h) => {
    g.fillStyle = '#ffffff'; g.fillRect(0, 0, w, h);
    const cw = w / 3, ch = h / 3;
    for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) {
      const x = i * cw + cw * 0.22, y = j * ch + ch * 0.2, ww = cw * 0.56, hh = ch * 0.56;
      g.fillStyle = 'rgba(60,50,80,0.55)'; g.beginPath(); g.roundRect(x - 4, y - 4, ww + 8, hh + 8, 8); g.fill();
      g.fillStyle = '#d8f1ff'; g.beginPath(); g.roundRect(x, y, ww, hh, 6); g.fill();
      g.fillStyle = 'rgba(255,255,255,0.7)'; g.fillRect(x + 5, y + 5, ww * 0.25, hh * 0.5);
    }
  }, [1 / 12, 1 / 10.2]);
  const winLit = canvasTex(256, 256, (g, w, h) => {
    g.fillStyle = '#000'; g.fillRect(0, 0, w, h);
    const cw = w / 3, ch = h / 3;
    for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) if (Math.random() < 0.55) { g.fillStyle = '#ffd24a'; g.beginPath(); g.roundRect(i * cw + cw * 0.22, j * ch + ch * 0.2, cw * 0.56, ch * 0.56, 6); g.fill(); }
  }, [1 / 12, 1 / 10.2]);
  const toon = (color, o = {}) => new THREE.MeshToonMaterial({ color, gradientMap: grad, ...o });
  const off = (f, u) => ({ polygonOffset: true, polygonOffsetFactor: f, polygonOffsetUnits: u });
  return {
    ground: toon(L.ground), green: toon(L.groundGreen, off(-1, -2)),
    roadMajor: toon(L.roadMajor, off(-2, -4)), roadMinor: toon(L.roadMinor, off(-2, -4)), walk: toon(L.walk, off(-2, -3)),
    water: toon(L.water, off(-1, -2)),
    walls: toon(0xffffff, { vertexColors: true, map: win, emissiveMap: winLit, emissive: 0xffffff, emissiveIntensity: 0 }),
    wallsTall: toon(0xffffff, { vertexColors: true, map: win, emissiveMap: winLit, emissive: 0xffffff, emissiveIntensity: 0 }),
    roofs: toon(0xffffff, { vertexColors: true }), gables: toon(0xffffff, { vertexColors: true, side: THREE.DoubleSide }),
    crown: toon(L.crownSummer), trunk: toon(L.trunk),
  };
}

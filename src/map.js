// Builds the static city: terrain, buildings, roads, parks and trees from corridor.json.
// Data coordinates are [east, north] in meters from the area's center.
// Scene coordinates: X = east, Y = up, Z = -north.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

export function makeTerrainSampler(data) {
  const { xmin, ymin, xmax, ymax } = data.extent;
  const { nx, ny, h } = data.elevation;
  const base = Math.min(...h);
  const at = (i, j) => h[Math.min(ny - 1, Math.max(0, j)) * nx + Math.min(nx - 1, Math.max(0, i))] - base;
  return (x, y) => {
    const fx = ((x - xmin) / (xmax - xmin)) * (nx - 1);
    const fy = ((y - ymin) / (ymax - ymin)) * (ny - 1);
    const i = Math.floor(fx), j = Math.floor(fy), tx = fx - i, ty = fy - j;
    const a = at(i, j) * (1 - tx) + at(i + 1, j) * tx;
    const b = at(i, j + 1) * (1 - tx) + at(i + 1, j + 1) * tx;
    return a * (1 - ty) + b * ty;
  };
}

function seeded(seed) {
  let s = seed >>> 0;
  return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
}

// ---------- terrain ----------
export function buildTerrain(data, heightAt) {
  const { xmin, ymin, xmax, ymax } = data.extent;
  const pad = data.ortho ? 0 : 6000; // extend the ground past the data so the horizon isn't a cliff
  const w = xmax - xmin + pad * 2, d = ymax - ymin + pad * 2;
  const geo = new THREE.PlaneGeometry(w, d, data.ortho ? 96 : 160, data.ortho ? 96 : 90);
  geo.rotateX(-Math.PI / 2);
  const pos = geo.attributes.position;
  const cx = (xmin + xmax) / 2, cy = (ymin + ymax) / 2;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i) + cx, y = -pos.getZ(i) + cy;
    const cxl = Math.min(xmax, Math.max(xmin, x)), cyl = Math.min(ymax, Math.max(ymin, y));
    pos.setXYZ(i, x, heightAt(cxl, cyl) - 0.05, -y);
  }
  geo.computeVertexNormals();
  setOrthoUV(geo);
  return geo;
}

// UVs that drape the aerial photo by world position (photo covers data.ortho extent).
// UVs are world meters (east, north); each photo texture's repeat/offset maps meters onto itself.
export function setOrthoUV(geo) {
  const pos = geo.attributes.position, uv = new Float32Array(pos.count * 2);
  for (let i = 0; i < pos.count; i++) { uv[i * 2] = pos.getX(i); uv[i * 2 + 1] = -pos.getZ(i); }
  geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
}

// ---------- buildings ----------
// Returns two geometries: walls (with UVs in meters for a window texture) and roofs.
// Which photo tile a point falls in ('all' when the map has no tiles).
export function tileKeyFn(data) {
  const T = data.ortho?.tiles;
  if (!T?.length) return () => 'all';
  const t0 = T[0], tw = t0.xmax - t0.xmin, th = t0.ymax - t0.ymin, x0 = data.ortho.xmin, y0 = data.ortho.ymin;
  return (x, y) => Math.floor((x - x0) / tw) + '_' + Math.floor((y - y0) / th);
}

export function buildBuildings(data, heightAt) {
  const walls = [], wallsTall = [], roofGroups = new Map(), keyOf = tileKeyFn(data);
  const roofList = k => roofGroups.get(k) || roofGroups.set(k, []).get(k);
  const rnd = seeded(42);
  for (const b of data.buildings) {
    const pts = b.p;
    if (pts.length < 4) continue;
    const shape = new THREE.Shape(pts.map(([x, y]) => new THREE.Vector2(x, y)));
    let base = Infinity;
    for (const [x, y] of pts) base = Math.min(base, heightAt(x, y));
    const sink = b.m > 0 ? 0 : 3; // push walls into sloped ground
    // pitched roofs on houses and other small, boxy buildings
    let gable = null;
    if (b.m === 0 && b.h <= 13 && b.h >= 3 && b.k !== 'roof' && b.k !== 'garage' && b.k !== 'shed' && b.k !== 'commercial') {
      gable = gableFrame(pts, data.measured ? b.h : null);
    }
    const wallTop = gable && data.measured ? b.h - gable.rh : b.h; // measured height = top of the roof
    const depth = Math.max(1, wallTop - b.m) + sink;
    let geo;
    try {
      geo = new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: false });
    } catch { continue; }
    geo.rotateX(-Math.PI / 2);
    geo.translate(0, base + b.m - sink, 0);
    // per-building tint + a "tallness" value used by both looks to pick colors
    const n = geo.attributes.position.count;
    const tint = new Float32Array(n * 3);
    const tall = b.h > 24 ? 1 : 0;
    const r = rnd(), g = rnd();
    // how many windows glow at night: offices/apartments a lot, houses a little
    const lit = tall ? 0.8 + rnd() * 0.4 : b.h > 12 ? 0.5 : rnd() < 0.5 ? 0.25 : 0;
    const litArr = new Float32Array(n).fill(lit);
    for (let i = 0; i < n; i++) { tint[i * 3] = r; tint[i * 3 + 1] = g; tint[i * 3 + 2] = tall; }
    geo.setAttribute('tint', new THREE.BufferAttribute(tint, 3));
    geo.setAttribute('lit', new THREE.BufferAttribute(litArr, 1));
    const [caps, sides] = splitGroups(geo);
    if (sides) (tall ? wallsTall : walls).push(sides);
    const key = keyOf(pts[0][0], pts[0][1]);
    if (caps) { caps.deleteAttribute('lit'); roofList(key).push(caps); } // cap UVs are already world meters
    geo.dispose();
    if (gable) roofList(key).push(gableRoof(gable, base + wallTop, r, g));
  }
  const roofs = [...roofGroups].map(([key, list]) => ({ key, geo: mergeGeometries(list) }));
  return { walls: mergeGeometries(walls), wallsTall: wallsTall.length ? mergeGeometries(wallsTall) : null, roofs };
}

// Smallest rectangle around a footprint (tries each edge direction).
function minRect(pts) {
  let best = null;
  for (let i = 0; i < pts.length - 1; i++) {
    const a = Math.atan2(pts[i + 1][1] - pts[i][1], pts[i + 1][0] - pts[i][0]);
    const c = Math.cos(-a), s = Math.sin(-a);
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
    for (const [x, y] of pts) { const u = x * c - y * s, v = x * s + y * c; x0 = Math.min(x0, u); x1 = Math.max(x1, u); y0 = Math.min(y0, v); y1 = Math.max(y1, v); }
    const area = (x1 - x0) * (y1 - y0);
    if (!best || area < best.area) {
      const cu = (x0 + x1) / 2, cv = (y0 + y1) / 2, ci = Math.cos(a), si = Math.sin(a);
      best = { area, angle: a, len: x1 - x0, wid: y1 - y0, cx: cu * ci - cv * si, cy: cu * si + cv * ci };
    }
  }
  return best;
}
function polyArea(p) { let a = 0; for (let i = 0, j = p.length - 1; i < p.length; j = i++) a += (p[j][0] + p[i][0]) * (p[j][1] - p[i][1]); return Math.abs(a / 2); }

function gableFrame(pts, measuredH) {
  const R = minRect(pts);
  if (!R || R.area < 25 || R.area > 900) return null;
  if (polyArea(pts) / R.area < 0.72) return null; // L-shapes etc. keep flat roofs
  let { len: L, wid: W, angle } = R;
  if (W > L) { [L, W] = [W, L]; angle += Math.PI / 2; }
  let rh = Math.min(5, W * 0.38);
  if (measuredH) rh = Math.min(rh, measuredH * 0.4);
  return { L, W, angle, rh, cx: R.cx, cy: R.cy };
}

function gableRoof(fr, top, r, g) {
  const { L, W, angle, rh } = fr, R = fr;
  const o = 0.4, hl = L / 2 + o, hw = W / 2 + o;
  const ridgeInset = g < 0.4 ? W * 0.35 : 0; // some hipped roofs, most gabled
  const v = [
    // two slopes
    -hl, 0, -hw, hl, 0, -hw, hl - ridgeInset, rh, 0, -hl, 0, -hw, hl - ridgeInset, rh, 0, -hl + ridgeInset, rh, 0,
    -hl, 0, hw, -hl + ridgeInset, rh, 0, hl - ridgeInset, rh, 0, -hl, 0, hw, hl - ridgeInset, rh, 0, hl, 0, hw,
    // ends
    hl, 0, -hw, hl, 0, hw, hl - ridgeInset, rh, 0,
    -hl, 0, hw, -hl, 0, -hw, -hl + ridgeInset, rh, 0,
  ];
  for (let t = 0; t < v.length; t += 9) for (let k = 0; k < 3; k++) [v[t + 3 + k], v[t + 6 + k]] = [v[t + 6 + k], v[t + 3 + k]]; // outward winding
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(v, 3));
  geo.rotateY(angle);
  geo.translate(R.cx, top, -R.cy);
  geo.computeVertexNormals();
  const n = v.length / 3, tint = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) { tint[i * 3] = r; tint[i * 3 + 1] = g; tint[i * 3 + 2] = 0; }
  geo.setAttribute('tint', new THREE.BufferAttribute(tint, 3));
  setOrthoUV(geo);
  return geo;
}

// ExtrudeGeometry is non-indexed with group 0 = caps, group 1 = sides.
function splitGroups(geo) {
  const out = [];
  for (const g of [0, 1]) {
    const ranges = geo.groups.filter(gr => gr.materialIndex === g);
    if (!ranges.length) { out.push(null); continue; }
    const sub = new THREE.BufferGeometry();
    for (const name of Object.keys(geo.attributes)) {
      const a = geo.attributes[name], parts = [];
      for (const r of ranges) parts.push(a.array.slice(r.start * a.itemSize, (r.start + r.count) * a.itemSize));
      const len = parts.reduce((s, p) => s + p.length, 0), arr = new Float32Array(len);
      let o = 0; for (const p of parts) { arr.set(p, o); o += p.length; }
      sub.setAttribute(name, new THREE.BufferAttribute(arr, a.itemSize));
    }
    out.push(sub);
  }
  return out;
}

// ---------- roads ----------
const ROAD_LAYER = { motorway: 0.5, trunk: 0.48, primary: 0.45, secondary: 0.42, tertiary: 0.4, residential: 0.36, unclassified: 0.36, living_street: 0.34, service: 0.32, pedestrian: 0.3, footway: 0.28, path: 0.27, cycleway: 0.28, steps: 0.27 };
const ROAD_KIND = k => (['footway', 'path', 'cycleway', 'steps', 'pedestrian'].includes(k) ? 'walk' : ['motorway', 'trunk', 'primary', 'secondary', 'motorway_link', 'trunk_link', 'primary_link', 'secondary_link'].includes(k) ? 'major' : 'minor');

export function buildRoads(data, heightAt) {
  const groups = { major: [], minor: [], walk: [] };
  for (const r of data.roads) {
    const kind = ROAD_KIND(r.k);
    const lift = ROAD_LAYER[r.k] ?? 0.33;
    const geo = ribbon(r.p, r.w, heightAt, lift);
    if (geo) groups[kind].push(geo);
  }
  const out = {};
  for (const k in groups) out[k] = groups[k].length ? mergeGeometries(groups[k]) : null;
  return out;
}

function ribbon(pts, width, heightAt, lift) {
  // densify long segments so the ribbon follows the terrain
  const p = [];
  for (let i = 0; i < pts.length; i++) {
    if (i > 0) {
      const [x0, y0] = pts[i - 1], [x1, y1] = pts[i];
      const len = Math.hypot(x1 - x0, y1 - y0), steps = Math.floor(len / 40);
      for (let s = 1; s <= steps; s++) p.push([x0 + (x1 - x0) * s / (steps + 1), y0 + (y1 - y0) * s / (steps + 1)]);
    }
    p.push(pts[i]);
  }
  if (p.length < 2) return null;
  const hw = width / 2, pos = [], idx = [], uv = [];
  let dist = 0;
  for (let i = 0; i < p.length; i++) {
    const a = p[Math.max(0, i - 1)], b = p[Math.min(p.length - 1, i + 1)];
    let dx = b[0] - a[0], dy = b[1] - a[1];
    const l = Math.hypot(dx, dy) || 1; dx /= l; dy /= l;
    const nx = -dy, ny = dx;
    if (i > 0) dist += Math.hypot(p[i][0] - p[i - 1][0], p[i][1] - p[i - 1][1]);
    const y = heightAt(p[i][0], p[i][1]) + lift;
    pos.push(p[i][0] + nx * hw, y, -(p[i][1] + ny * hw), p[i][0] - nx * hw, y, -(p[i][1] - ny * hw));
    uv.push(0, dist / width, 1, dist / width);
    if (i > 0) { const k = i * 2; idx.push(k - 2, k - 1, k, k - 1, k + 1, k); }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g.toNonIndexed();
}

// ---------- parks & water ----------
export function buildAreas(data, heightAt) {
  const green = [], water = [];
  for (const a of data.areas) { const g = flatShape(a.p, heightAt, 0.12); if (g) green.push(g); }
  for (const w of data.water) { const g = flatShape(w, heightAt, 0.2); if (g) water.push(g); }
  return { green: green.length ? mergeGeometries(green) : null, water: water.length ? mergeGeometries(water) : null };
}

function flatShape(pts, heightAt, lift) {
  if (pts.length < 4) return null;
  let geo;
  try { geo = new THREE.ShapeGeometry(new THREE.Shape(pts.map(([x, y]) => new THREE.Vector2(x, y)))); } catch { return null; }
  geo.rotateX(-Math.PI / 2);
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) pos.setY(i, heightAt(pos.getX(i), -pos.getZ(i)) + lift);
  geo.deleteAttribute('uv');
  geo.computeVertexNormals();
  return geo.index ? geo.toNonIndexed() : geo;
}

// ---------- trees ----------
// OSM-mapped trees plus trees scattered through parks and woods.
export function treePositions(data, heightAt) {
  const rnd = seeded(7), out = [];
  for (const [x, y, s] of data.trees) out.push([x, heightAt(x, y), -y, s ?? 0.8 + rnd() * 0.5]);
  for (const a of data.areas) {
    if (!['park', 'wood', 'forest', 'garden', 'cemetery', 'recreation_ground', 'scrub'].includes(a.k)) continue;
    let xmin = Infinity, ymin = Infinity, xmax = -Infinity, ymax = -Infinity;
    for (const [x, y] of a.p) { xmin = Math.min(xmin, x); xmax = Math.max(xmax, x); ymin = Math.min(ymin, y); ymax = Math.max(ymax, y); }
    const area = (xmax - xmin) * (ymax - ymin);
    const dens = a.k === 'wood' || a.k === 'forest' ? 1 / 70 : 1 / 260;
    const n = Math.min(600, Math.floor(area * dens));
    for (let i = 0; i < n; i++) {
      const x = xmin + rnd() * (xmax - xmin), y = ymin + rnd() * (ymax - ymin);
      if (inPoly(x, y, a.p)) out.push([x, heightAt(x, y), -y, 0.7 + rnd() * 0.7]);
    }
  }
  return out;
}

function inPoly(x, y, p) {
  let c = false;
  for (let i = 0, j = p.length - 1; i < p.length; j = i++) {
    if ((p[i][1] > y) !== (p[j][1] > y) && x < ((p[j][0] - p[i][0]) * (y - p[i][1])) / (p[j][1] - p[i][1]) + p[i][0]) c = !c;
  }
  return c;
}

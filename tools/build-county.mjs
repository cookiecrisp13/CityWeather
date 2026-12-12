// Builds a small high-detail area from Arlington County open data (see tools/fetch-county.sh).
// usage: node tools/build-county.mjs <name>   → public/data/<name>.json
// Same layout as corridor.json, plus: measured building heights, aerial photo extent, street lights.
import fs from 'node:fs';
import path from 'node:path';
const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const NAME = process.argv[2] || 'tj';
const DIR = path.join(ROOT, 'data/county', NAME);
const read = l => fs.readFileSync(path.join(DIR, l + '.ndjson'), 'utf8').trim().split('\n').filter(Boolean).map(JSON.parse);
const ortho = JSON.parse(fs.readFileSync(path.join(DIR, 'ortho.json'), 'utf8')).extent;
const LAT0 = (ortho.ymin + ortho.ymax) / 2, LON0 = (ortho.xmin + ortho.xmax) / 2;
const MX = Math.cos(LAT0 * Math.PI / 180) * 111320, MY = 110540, FT = 0.3048;
const proj = ([lon, lat]) => [+((lon - LON0) * MX).toFixed(2), +((lat - LAT0) * MY).toFixed(2)];
const [xmin, ymin] = proj([ortho.xmin, ortho.ymin]), [xmax, ymax] = proj([ortho.xmax, ortho.ymax]);
const rings = g => g.type === 'Polygon' ? [g.coordinates[0]] : g.type === 'MultiPolygon' ? g.coordinates.map(p => p[0]) : [];
const inside = ([x, y]) => x >= xmin && x <= xmax && y >= ymin && y <= ymax;

const out = { origin: { lat: LAT0, lon: LON0 }, measured: true, buildings: [], roads: [], areas: [], trees: [], water: [], lights: [],
  extent: { xmin, ymin, xmax, ymax }, ortho: { url: `./data/${NAME}-ortho.jpg`, xmin, ymin, xmax, ymax } };

// buildings: each polygon is one roof section with its own measured height
const ground = []; // [x, y, elevation m] samples for terrain
for (const f of read('od_Building_Height_Polygons')) {
  const p = f.properties, h = (p.Est_Building_Height_ft ?? 0) * FT;
  for (const r of rings(f.geometry)) {
    const pts = r.map(proj);
    if (!pts.some(inside) || h < 1.5) continue;
    out.buildings.push({ p: pts, h: +h.toFixed(2), m: 0, k: (p.TYPE || 'yes').toLowerCase(), g: +((p.Est_Ground_Elevation_ft ?? 0) * FT).toFixed(2) });
    const c = pts.reduce((a, q) => [a[0] + q[0] / pts.length, a[1] + q[1] / pts.length], [0, 0]);
    if (p.Est_Ground_Elevation_ft) ground.push([c[0], c[1], p.Est_Ground_Elevation_ft * FT]);
  }
}
// trees: canopy polygons become trees sized to fill them; park/street trees from the county inventory
let seed = 9; const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296);
function inPoly(x, y, p) { let c = false; for (let i = 0, j = p.length - 1; i < p.length; j = i++) if ((p[i][1] > y) !== (p[j][1] > y) && x < ((p[j][0] - p[i][0]) * (y - p[i][1])) / (p[j][1] - p[i][1]) + p[i][0]) c = !c; return c; }
for (const f of read('od_Tree_Canopy_2023_Polygons')) {
  for (const r of rings(f.geometry)) {
    const pts = r.map(proj); if (!pts.some(inside)) continue;
    const area = f.properties['Shape.STArea()'] * FT * FT; // state plane feet² → m²
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const [x, y] of pts) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
    const n = Math.max(1, Math.round(area / 55));
    const size = Math.min(2.2, Math.max(0.6, Math.sqrt(area / n) / 6.5));
    let placed = 0, tries = 0;
    while (placed < n && tries < n * 20) {
      tries++;
      const x = x0 + rnd() * (x1 - x0), y = y0 + rnd() * (y1 - y0);
      if (inside([x, y]) && inPoly(x, y, pts)) { out.trees.push([+x.toFixed(1), +y.toFixed(1), +(size * (0.8 + rnd() * 0.4)).toFixed(2)]); placed++; }
    }
  }
}
for (const f of read('od_DPR_Tree_Points')) {
  const q = proj(f.geometry.coordinates); if (!inside(q)) continue;
  const dbh = f.properties.DBHIn || 6;
  out.trees.push([q[0], q[1], +Math.min(1.8, 0.35 + dbh / 20).toFixed(2)]);
}
for (const f of read('od_Street_Light_Points')) {
  const q = proj(f.geometry.coordinates); if (!inside(q)) continue;
  out.lights.push([q[0], q[1], parseFloat(f.properties.Height) * FT || 6]);
}
// terrain: smooth grid interpolated from building ground elevations (inverse distance weighting)
const NX = 48, NY = 48, h = [];
for (let j = 0; j < NY; j++) for (let i = 0; i < NX; i++) {
  const x = xmin + (xmax - xmin) * i / (NX - 1), y = ymin + (ymax - ymin) * j / (NY - 1);
  let ws = 0, s = 0;
  for (const [gx, gy, gz] of ground) { const d2 = (gx - x) ** 2 + (gy - y) ** 2 + 400; const w = 1 / (d2 * d2); ws += w; s += w * gz; }
  h.push(+(s / ws).toFixed(2));
}
out.elevation = { nx: NX, ny: NY, h };
fs.writeFileSync(path.join(ROOT, 'public/data', NAME + '.json'), JSON.stringify(out));
console.log(`${NAME}: buildings ${out.buildings.length}, trees ${out.trees.length}, lights ${out.lights.length}, ground samples ${ground.length}, elev ${Math.min(...h).toFixed(1)}–${Math.max(...h).toFixed(1)} m`);

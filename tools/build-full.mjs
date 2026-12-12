// Builds the whole map (public/data/city.json) from:
//  - Arlington County open data (tools/fetch-county.sh full ...): measured buildings, tree canopy, park trees, street lights
//  - OpenStreetMap roads/parks/water from corridor.json (used by the Stylized look)
//  - aerial photo tiles (tools/fetch-ortho-tiles.sh)
import fs from 'node:fs';
import path from 'node:path';
const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const DIR = path.join(ROOT, 'data/county/full');
const B = JSON.parse(fs.readFileSync(path.join(ROOT, 'tools/bbox.json'), 'utf8'));
const osm = JSON.parse(fs.readFileSync(path.join(ROOT, 'public/data/corridor.json'), 'utf8'));
const read = l => fs.readFileSync(path.join(DIR, l + '.ndjson'), 'utf8').trim().split('\n').filter(Boolean).map(JSON.parse);
// same projection as corridor.json so OSM layers line up
const LAT0 = osm.origin.lat, LON0 = osm.origin.lon;
const MX = Math.cos(LAT0 * Math.PI / 180) * 111320, MY = 110540, FT = 0.3048;
const r1 = v => Math.round(v * 10) / 10;
const proj = ([lon, lat]) => [r1((lon - LON0) * MX), r1((lat - LAT0) * MY)];
const [xmin, ymin] = proj([B.w, B.s]), [xmax, ymax] = proj([B.e, B.n]);
const inside = ([x, y]) => x >= xmin && x <= xmax && y >= ymin && y <= ymax;
const rings = g => g.type === 'Polygon' ? [g.coordinates[0]] : g.type === 'MultiPolygon' ? g.coordinates.map(p => p[0]) : [];
const keep = p => p.filter(inside).length > 0;

const out = { origin: osm.origin, measured: true, extent: { xmin, ymin, xmax, ymax },
  roads: osm.roads.filter(r => r.p.some(inside)), areas: osm.areas.filter(a => keep(a.p)), water: osm.water.filter(keep),
  buildings: [], trees: [], lights: [] };

const ground = [];
for (const f of read('od_Building_Height_Polygons')) {
  const p = f.properties, h = (p.Est_Building_Height_ft ?? 0) * FT;
  for (const r of rings(f.geometry)) {
    const pts = r.map(proj);
    if (!keep(pts) || h < 1.5) continue;
    out.buildings.push({ p: pts, h: r1(h), m: 0, k: (p.TYPE || 'yes').toLowerCase() });
    const c = pts.reduce((a, q) => [a[0] + q[0] / pts.length, a[1] + q[1] / pts.length], [0, 0]);
    if (p.Est_Ground_Elevation_ft) ground.push([c[0], c[1], p.Est_Ground_Elevation_ft * FT]);
  }
}
let seed = 9; const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296);
function inPoly(x, y, p) { let c = false; for (let i = 0, j = p.length - 1; i < p.length; j = i++) if ((p[i][1] > y) !== (p[j][1] > y) && x < ((p[j][0] - p[i][0]) * (y - p[i][1])) / (p[j][1] - p[i][1]) + p[i][0]) c = !c; return c; }
for (const f of read('od_Tree_Canopy_2023_Polygons')) {
  for (const r of rings(f.geometry)) {
    const pts = r.map(proj); if (!keep(pts)) continue;
    const area = f.properties['Shape.STArea()'] * FT * FT;
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const [x, y] of pts) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
    const n = Math.max(1, Math.round(area / 85));
    const size = Math.min(2.2, Math.max(0.6, Math.sqrt(area / n) / 7));
    let placed = 0, tries = 0;
    while (placed < n && tries < n * 20) {
      tries++;
      const x = x0 + rnd() * (x1 - x0), y = y0 + rnd() * (y1 - y0);
      if (inside([x, y]) && inPoly(x, y, pts)) { out.trees.push([r1(x), r1(y), Math.round(size * (0.8 + rnd() * 0.4) * 100) / 100]); placed++; }
    }
  }
}
for (const f of read('od_DPR_Tree_Points')) {
  if (!f.geometry) continue;
  const q = proj(f.geometry.coordinates); if (!inside(q)) continue;
  out.trees.push([q[0], q[1], Math.round(Math.min(1.8, 0.35 + (f.properties.DBHIn || 6) / 20) * 100) / 100]);
}
for (const f of read('od_Street_Light_Points')) {
  if (!f.geometry) continue;
  const q = proj(f.geometry.coordinates); if (!inside(q)) continue;
  out.lights.push([q[0], q[1], r1(parseFloat(f.properties.Height) * FT || 6)]);
}
// terrain: grid from building ground elevations (inverse distance weighting over nearby samples)
const NX = 120, NY = 92, h = [], cell = 150, buckets = new Map();
for (const g of ground) { const k = Math.floor(g[0] / cell) + ',' + Math.floor(g[1] / cell); (buckets.get(k) || buckets.set(k, []).get(k)).push(g); }
for (let j = 0; j < NY; j++) for (let i = 0; i < NX; i++) {
  const x = xmin + (xmax - xmin) * i / (NX - 1), y = ymin + (ymax - ymin) * j / (NY - 1);
  let ws = 0, s = 0;
  for (let rad = 2; ws === 0 && rad < 30; rad *= 2) {
    const ci = Math.floor(x / cell), cj = Math.floor(y / cell);
    for (let a = -rad; a <= rad; a++) for (let b = -rad; b <= rad; b++) for (const [gx, gy, gz] of buckets.get((ci + a) + ',' + (cj + b)) || []) {
      const d2 = (gx - x) ** 2 + (gy - y) ** 2 + 400; const w = 1 / (d2 * d2); ws += w; s += w * gz;
    }
  }
  h.push(r1(s / ws));
}
out.elevation = { nx: NX, ny: NY, h };
// aerial photo tiles
const [TX, TY] = fs.readFileSync(path.join(ROOT, 'public/data/ortho/grid.txt'), 'utf8').trim().split(/\s+/).map(Number);
out.ortho = { overview: './data/ortho/overview.jpg', xmin, ymin, xmax, ymax, tiles: [] };
// Tiles are requested on a 0.004° x 0.003° grid at 1536 x 1472 px. The image server keeps pixels square
// in degrees, so it widens each image's latitude span to 0.004 * 1472/1536 around the cell's center:
// use that real extent for the photo, and the grid cell for deciding which tile a building belongs to.
const [gx0, gy0] = proj([B.w, B.s]), [gx1, gy1] = proj([B.w + 0.004, B.s + 0.003]);
out.ortho.gridW = gx1 - gx0; out.ortho.gridH = gy1 - gy0;
const LAT_SPAN = 0.004 * 1472 / 1536;
for (let i = 0; i < TX; i++) for (let j = 0; j < TY; j++) {
  const cLat = B.s + (j + 0.5) * 0.003;
  const [tx0, ty0] = proj([B.w + i * 0.004, cLat - LAT_SPAN / 2]), [tx1, ty1] = proj([B.w + (i + 1) * 0.004, cLat + LAT_SPAN / 2]);
  if (fs.existsSync(path.join(ROOT, `public/data/ortho/t_${i}_${j}.jpg`))) out.ortho.tiles.push({ url: `./data/ortho/t_${i}_${j}.jpg`, xmin: tx0, ymin: ty0, xmax: tx1, ymax: ty1 });
}
fs.writeFileSync(path.join(ROOT, 'public/data/city.json'), JSON.stringify(out));
console.log(`city: buildings ${out.buildings.length}, trees ${out.trees.length}, lights ${out.lights.length}, roads ${out.roads.length}, tiles ${out.ortho.tiles.length}, elev ${Math.min(...h)}–${Math.max(...h)} m, ${(fs.statSync(path.join(ROOT, 'public/data/city.json')).size / 1e6).toFixed(1)} MB`);

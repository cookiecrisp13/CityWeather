// Converts raw OpenStreetMap tiles (data/tiles/*.xml) + an Open-Meteo elevation grid
// into a compact JSON file the browser loads: public/data/corridor.json
import fs from 'node:fs';
import path from 'node:path';
import { XMLParser } from 'fast-xml-parser';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
// AREA=tj: the 1-mile Thomas Jefferson area → data/osm-tj.json (same origin as the main map so they line up)
const SUF = process.env.AREA ? '-' + process.env.AREA : '';
const TILE_DIR = path.join(ROOT, 'data/tiles' + SUF);
const OUT = path.join(ROOT, SUF ? `data/osm${SUF}.json` : 'public/data/corridor.json');
export const BBOX = JSON.parse(fs.readFileSync(path.join(ROOT, `tools/bbox${SUF}.json`), "utf8"));
const MAIN = JSON.parse(fs.readFileSync(path.join(ROOT, "tools/bbox.json"), "utf8"));
const LAT0 = (MAIN.s + MAIN.n) / 2, LON0 = (MAIN.w + MAIN.e) / 2;
const MX = Math.cos(LAT0 * Math.PI / 180) * 111320, MY = 110540;
const proj = (lat, lon) => [+((lon - LON0) * MX).toFixed(1), +((lat - LAT0) * MY).toFixed(1)];

const parser = new XMLParser({ ignoreAttributes: false, attributeNamePrefix: '', isArray: n => ['node', 'way', 'nd', 'tag', 'member', 'relation'].includes(n) });
const nodes = new Map(), ways = new Map(), rels = new Map();
for (const f of fs.readdirSync(TILE_DIR).filter(f => f.endsWith('.xml'))) {
  const osm = parser.parse(fs.readFileSync(path.join(TILE_DIR, f), 'utf8')).osm;
  for (const n of osm.node || []) nodes.set(n.id, n);
  for (const w of osm.way || []) ways.set(w.id, w);
  for (const r of osm.relation || []) rels.set(r.id, r);
}
const tags = o => Object.fromEntries((o.tag || []).map(t => [t.k, t.v]));
const coords = w => w.nd.map(r => nodes.get(r.ref)).filter(Boolean).map(n => proj(+n.lat, +n.lon));
const closed = w => w.nd.length > 3 && w.nd[0].ref === w.nd[w.nd.length - 1].ref;

function height(t) {
  const num = s => parseFloat(String(s).replace(/[^0-9.]/g, ''));
  if (t.height && !isNaN(num(t.height))) return num(t.height);
  if (t['building:levels']) return num(t['building:levels']) * 3.4 + 1;
  const d = { house: 8, detached: 8, residential: 9, garage: 3, shed: 3, apartments: 20, commercial: 14, office: 30, church: 14, school: 10, retail: 6, terrace: 10 };
  return d[t.building] ?? 9;
}
function minHeight(t) {
  const v = t.min_height ? parseFloat(t.min_height) : t['building:min_level'] ? parseFloat(t['building:min_level']) * 3.4 : 0;
  return isNaN(v) ? 0 : v;
}

const out = { origin: { lat: LAT0, lon: LON0 }, bbox: BBOX, buildings: [], roads: [], areas: [], trees: [], water: [] };
const usedWays = new Set();

// multipolygon building relations: take the outer rings
for (const r of rels.values()) {
  const t = tags(r);
  if (!t.building && !t['building:part']) continue;
  for (const m of r.member || []) {
    if (m.type !== 'way' || m.role !== 'outer') continue;
    const w = ways.get(m.ref); if (!w || !closed(w)) continue;
    usedWays.add(w.id);
    out.buildings.push({ p: coords(w), h: height({ ...tags(w), ...t }), m: minHeight(t), k: t.building || 'yes' });
  }
}
const ROAD_W = { motorway: 22, trunk: 18, primary: 16, secondary: 13, tertiary: 11, residential: 8, unclassified: 8, service: 5, living_street: 6, pedestrian: 6, footway: 2.5, path: 2, cycleway: 2.5, steps: 2, motorway_link: 8, trunk_link: 8, primary_link: 8, secondary_link: 7 };
for (const w of ways.values()) {
  if (usedWays.has(w.id)) continue;
  const t = tags(w);
  const p = coords(w); if (p.length < 2) continue;
  if ((t.building || t['building:part']) && closed(w)) {
    if (t.building === 'roof' ) out.buildings.push({ p, h: height(t), m: Math.max(minHeight(t), height(t) - 1.5), k: 'roof' });
    else out.buildings.push({ p, h: height(t), m: minHeight(t), k: t.building || t['building:part'] });
  } else if (t.highway && ROAD_W[t.highway] && t.area !== 'yes') {
    if (t.tunnel === 'yes' || t.indoor === 'yes') continue;
    out.roads.push({ p, w: ROAD_W[t.highway], k: t.highway, n: t.name || undefined, br: t.bridge === 'yes' ? 1 : undefined });
  } else if (closed(w) && (t.natural === 'water' || t.water)) {
    out.water.push(p);
  } else if (closed(w) && (['park', 'pitch', 'garden', 'playground'].includes(t.leisure) || ['grass', 'recreation_ground', 'cemetery', 'forest', 'meadow'].includes(t.landuse) || ['wood', 'scrub', 'grassland'].includes(t.natural))) {
    out.areas.push({ p, k: t.leisure || t.landuse || t.natural });
  }
}
for (const n of nodes.values()) {
  const t = tags(n);
  if (t.natural === 'tree') out.trees.push(proj(+n.lat, +n.lon));
}
// drop shapes entirely outside the bbox (tiles overlap the edges)
const [xmin, ymin] = proj(BBOX.s, BBOX.w), [xmax, ymax] = proj(BBOX.n, BBOX.e);
const inside = ([x, y]) => x >= xmin && x <= xmax && y >= ymin && y <= ymax;
out.buildings = dedupe(out.buildings.filter(b => b.p.some(inside)));
out.roads = out.roads.filter(r => r.p.some(inside));
out.areas = out.areas.filter(a => a.p.some(inside));
out.trees = out.trees.filter(inside);
function dedupe(arr) { const s = new Set(); return arr.filter(b => { const k = JSON.stringify(b.p.slice(0, 3)); if (s.has(k)) return false; s.add(k); return true; }); }

out.extent = { xmin, ymin, xmax, ymax };
// elevation grid fetched by tools/fetch-elevation.mjs
const elevFile = path.join(ROOT, 'data/elevation.json');
if (!SUF && fs.existsSync(elevFile)) out.elevation = JSON.parse(fs.readFileSync(elevFile, 'utf8'));
fs.mkdirSync(path.dirname(OUT), { recursive: true });
fs.writeFileSync(OUT, JSON.stringify(out));
console.log(`buildings ${out.buildings.length}, roads ${out.roads.length}, areas ${out.areas.length}, trees ${out.trees.length}, water ${out.water.length}, ${(fs.statSync(OUT).size / 1e6).toFixed(1)} MB`);

// Samples terrain height (Copernicus DEM via Open-Meteo, no key) on a grid over the corridor.
import fs from 'node:fs';
import path from 'node:path';
const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const B = JSON.parse(fs.readFileSync(path.join(ROOT, "tools/bbox.json"), "utf8"));
const NX = 60, NY = 37;
const pts = [];
for (let j = 0; j < NY; j++) for (let i = 0; i < NX; i++) pts.push([B.s + (B.n - B.s) * j / (NY - 1), B.w + (B.e - B.w) * i / (NX - 1)]);
const h = [];
for (let k = 0; k < pts.length; k += 100) {
  const c = pts.slice(k, k + 100);
  const url = `https://api.open-meteo.com/v1/elevation?latitude=${c.map(p => p[0].toFixed(5)).join(',')}&longitude=${c.map(p => p[1].toFixed(5)).join(',')}`;
  let j;
  for (let tries = 0; tries < 6; tries++) {
    try { j = await (await fetch(url)).json(); } catch (e) { j = { reason: String(e) }; }
    if (j.elevation) break;
    await new Promise(r => setTimeout(r, 20000)); // free tier is rate limited per minute
  }
  if (!j.elevation) throw new Error(JSON.stringify(j));
  await new Promise(r => setTimeout(r, 12000));
  h.push(...j.elevation);
}
fs.writeFileSync(path.join(ROOT, 'data/elevation.json'), JSON.stringify({ nx: NX, ny: NY, h }));
console.log('elevation', Math.min(...h), Math.max(...h));

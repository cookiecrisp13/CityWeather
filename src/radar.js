// Live weather radar box: about 10 miles around the spot you're looking at.
// Free, keyless public data:
//  - Radar: NWS NEXRAD from the Sterling, VA radar (KLWX), super-resolution base reflectivity (N0B),
//    served as map tiles by the Iowa Environmental Mesonet (mesonet.agron.iastate.edu).
//    If a tile from that radar fails, the national NEXRAD mosaic from the same service is used instead.
//  - Base map: OpenStreetMap data, CARTO dark tiles.
// The last hour of scans plays as a loop so you can see which way rain is moving.

const IEM = 'https://mesonet.agron.iastate.edu';
const RADAR = 'LWX', PRODUCT = 'N0B';
const RADIUS_M = 16093; // 10 miles
const TILE = 256;
const FRAMES = 8; // scans in the loop (one every ~6 minutes → about the last 45 minutes)

const lonToX = (lon, z) => (lon + 180) / 360 * TILE * 2 ** z;
const latToY = (lat, z) => { const s = Math.sin(lat * Math.PI / 180); return (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * TILE * 2 ** z; };
const metersPerPx = (lat, z) => 156543.03392 * Math.cos(lat * Math.PI / 180) / 2 ** z;
const stamp = d => d.toISOString().slice(0, 16).replace(/[-:T]/g, ''); // YYYYMMDDHHMM (UTC)
const iso = d => d.toISOString().slice(0, 16) + 'Z';

export class RadarBox {
  constructor(root, { lat, lon }) {
    this.root = root; this.lat = lat; this.lon = lon;
    this.map = root.querySelector('.radar-map');
    this.base = document.createElement('div'); this.base.className = 'radar-layer';
    this.frameEls = [];
    this.overlay = root.querySelector('.radar-overlay');
    this.timeEl = root.querySelector('.radar-time');
    this.playBtn = root.querySelector('.radar-play');
    this.map.prepend(this.base);
    this.frames = [{ id: '0', time: null }]; // '0' = latest scan
    this.idx = 0; this.playing = true;
    this.playBtn.onclick = () => this.setPlaying(!this.playing);
    root.querySelector('.radar-size').onclick = () => { root.classList.toggle('big'); this.render(); };
    root.querySelector('.radar-min').onclick = () => { const on = root.classList.toggle('min'); localStorage.setItem('radarMin', on ? '1' : ''); this.updateButtons(); };
    if (localStorage.getItem('radarMin')) root.classList.add('min');
    this.updateButtons();
    this.refresh();
    setInterval(() => this.refresh(), 5 * 60 * 1000); // new scans every few minutes
    setInterval(() => this.tick(), 700);
  }

  updateButtons() {
    const min = this.root.classList.contains('min');
    this.root.querySelector('.radar-min').textContent = min ? '+' : '–';
    this.root.querySelector('.radar-min').title = min ? 'Show radar' : 'Hide radar';
  }

  setPlaying(on) {
    this.playing = on;
    this.playBtn.textContent = on ? '❚❚' : '▶';
    this.playBtn.title = on ? 'Pause loop' : 'Play loop';
    if (!on) { let i = this.frames.length - 1; while (i > 0 && this.frames[i].bad) i--; this.show(i); } // paused = latest good scan
  }

  // follow the camera, but only redraw once it has moved a little
  setCenter(lat, lon) {
    if (Math.hypot((lat - this.lat) * 111, (lon - this.lon) * 87) < 0.4) return;
    this.lat = lat; this.lon = lon; this.render();
  }

  // ask the Mesonet for the times of recent scans from this radar; fall back to "latest" only
  async refresh() {
    try {
      const end = new Date(), start = new Date(end - 60 * 60 * 1000);
      const url = `${IEM}/json/radar.py?operation=list&radar=${RADAR}&product=${PRODUCT}&start=${iso(start)}&end=${iso(end)}`;
      const r = await fetch(url); if (!r.ok) throw new Error(r.status);
      const scans = (await r.json()).scans || [];
      const times = scans.map(s => new Date(s.ts)).filter(d => !isNaN(d)).sort((a, b) => a - b);
      if (!times.length) throw new Error('no scans');
      // spread the frames over the hour rather than taking every scan
      const step = Math.max(1, Math.round(times.length / FRAMES));
      const pick = []; for (let i = times.length - 1; i >= 0 && pick.length < FRAMES; i -= step) pick.unshift(times[i]);
      this.frames = pick.map(t => ({ id: stamp(t), time: t }));
    } catch (e) {
      console.warn('radar scan list unavailable, showing latest only', e.message);
      this.frames = [{ id: '0', time: null }];
    }
    this.idx = this.frames.length - 1;
    this.render();
  }

  render() {
    // zoom so the 10-mile circle fills ~90% of the box: load the next sharper zoom level and shrink it to fit
    const box = this.map.clientWidth || 260, boxH = this.map.clientHeight || box;
    const zIdeal = Math.log2(metersPerPx(this.lat, 0) / (2 * RADIUS_M / (0.9 * Math.min(box, boxH))));
    const z = Math.min(12, Math.ceil(zIdeal)), scale = 2 ** (zIdeal - z);
    const size = box / scale, h = boxH / scale;
    const cx = lonToX(this.lon, z), cy = latToY(this.lat, z);
    const left = cx - size / 2, top = cy - h / 2;
    const tiles = [];
    for (let ty = Math.floor(top / TILE); ty <= Math.floor((top + h) / TILE); ty++)
      for (let tx = Math.floor(left / TILE); tx <= Math.floor((left + size) / TILE); tx++)
        tiles.push({ tx, ty, x: tx * TILE - left, y: ty * TILE - top });
    const retina = devicePixelRatio > 1 ? '@2x' : '';
    const img = (src, x, y, onFail) => {
      const i = new Image(); i.src = src; i.alt = ''; i.draggable = false; i.decoding = 'async';
      i.style.cssText = `left:${x}px;top:${y}px`;
      i.onerror = () => { i.onerror = null; i.style.visibility = 'hidden'; onFail?.(i); };
      return i;
    };
    this.base.style.transform = `scale(${scale})`;
    this.base.replaceChildren(...tiles.map(t => img(`https://${'abcd'[(t.tx + t.ty) & 3]}.basemaps.cartocdn.com/dark_all/${z}/${t.tx}/${t.ty}${retina}.png`, t.x, t.y)));
    for (const el of this.frameEls) el.remove();
    this.frameEls = this.frames.map(f => {
      const el = document.createElement('div'); el.className = 'radar-layer radar-echo';
      el.style.transform = `scale(${scale})`;
      const mosaic = (t) => `${IEM}/cache/tile.py/1.0.0/nexrad-n0q-900913/${z}/${t.tx}/${t.ty}.png`;
      f.bad = false;
      // latest scan: fall back to the national mosaic; older scans: drop the frame from the loop if it won't load
      const onFail = t => f.id === '0' ? (i => { i.style.visibility = ''; i.src = mosaic(t); }) : () => this.dropFrame(f);
      el.append(...tiles.map(t => img(`${IEM}/cache/tile.py/1.0.0/ridge::${RADAR}-${PRODUCT}-${f.id}/${z}/${t.tx}/${t.ty}.png`, t.x, t.y, onFail(t))));
      this.map.insertBefore(el, this.overlay);
      return el;
    });
    // 10-mile ring + "you are here"
    const r = RADIUS_M / metersPerPx(this.lat, z) * scale, W = box, H = boxH;
    this.overlay.setAttribute('viewBox', `0 0 ${W} ${H}`);
    this.overlay.innerHTML = `<circle cx="${W / 2}" cy="${H / 2}" r="${r}" class="ring"/>` +
      `<text x="${W / 2}" y="${H / 2 - r + 13}" class="ring-label">10 mi</text>` +
      `<circle cx="${W / 2}" cy="${H / 2}" r="4" class="here"/>`;
    this.show(this.idx);
  }

  dropFrame(f) {
    if (f.bad) return;
    f.bad = true;
    if (this.frames.every(x => x.bad)) { this.frames = [{ id: '0', time: null }]; this.idx = 0; this.render(); return; }
    if (this.frames[this.idx] === f) this.tick(true);
  }

  show(i) {
    this.idx = Math.max(0, Math.min(i, this.frames.length - 1));
    this.frameEls.forEach((el, k) => el.classList.toggle('on', k === this.idx));
    const f = this.frames[this.idx], last = this.idx === this.frames.length - 1;
    if (!f.time) { this.timeEl.textContent = 'Latest scan'; return; }
    const ago = Math.round((Date.now() - f.time) / 60000), hm = f.time.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
    this.timeEl.textContent = last ? `Latest: ${hm}` : `${hm} (${ago} min ago)`;
  }

  tick(force = false) {
    if (!force && (!this.playing || this.frames.length < 2 || this.root.classList.contains('min'))) return;
    // linger on the latest scan before looping
    this.hold = this.idx === this.frames.length - 1 ? (this.hold || 0) + 1 : 0;
    if (!force && this.hold && this.hold < 3) return;
    let i = this.idx;
    for (let k = 0; k < this.frames.length; k++) { i = (i + 1) % this.frames.length; if (!this.frames[i].bad) break; }
    this.show(i);
  }
}

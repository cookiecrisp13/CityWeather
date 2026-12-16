// Live weather radar box: about 10 miles around the spot you're looking at.
// Free, keyless public data:
//  - Radar: the NWS NEXRAD national mosaic (base reflectivity, ~0.5 km, every 5 minutes) as map tiles from the
//    Iowa Environmental Mesonet (mesonet.agron.iastate.edu). It also keeps the previous 50 minutes as
//    separate layers (…-m05m … -m45m), which play as a loop so you can see which way rain is moving.
//  - Base map: OpenStreetMap's standard tiles, dimmed with a CSS filter.
// The radar is drawn smoothly (the data is coarser than the screen), and the gray "clear air" returns
// below light rain are removed when the browser is allowed to read the tile pixels.

const IEM = 'https://mesonet.agron.iastate.edu';
const RADIUS_M = 16093; // 10 miles
const TILE = 256;
const RADAR_Z = 8; // the mosaic's own resolution (~0.5 km) ≈ zoom 8; the browser smooths it up from there
const STEPS = [45, 40, 35, 30, 25, 20, 15, 10, 5, 0]; // minutes before the latest scan

const lonToX = (lon, z) => (lon + 180) / 360 * TILE * 2 ** z;
const latToY = (lat, z) => { const s = Math.sin(lat * Math.PI / 180); return (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * TILE * 2 ** z; };
const metersPerPx = (lat, z) => 156543.03392 * Math.cos(lat * Math.PI / 180) / 2 ** z;
const layerName = m => 'nexrad-n0q-900913' + (m ? `-m${String(m).padStart(2, '0')}m` : '');

export class RadarBox {
  constructor(root, { lat, lon }) {
    this.root = root; this.lat = lat; this.lon = lon;
    this.map = root.querySelector('.radar-map');
    this.base = document.createElement('div'); this.base.className = 'radar-layer radar-base';
    this.map.prepend(this.base);
    this.overlay = root.querySelector('.radar-overlay');
    this.timeEl = root.querySelector('.radar-time');
    this.playBtn = root.querySelector('.radar-play');
    this.frames = STEPS.map(m => ({ m, el: null }));
    this.idx = this.frames.length - 1; this.playing = true;
    this.canRead = true; // can we read tile pixels (CORS)? if not, show the tiles as they are
    this.latest = null; // valid time of the newest scan, when the Mesonet tells us
    this.playBtn.onclick = () => this.setPlaying(!this.playing);
    root.querySelector('.radar-size').onclick = () => { root.classList.toggle('big'); this.render(); };
    root.querySelector('.radar-min').onclick = () => { const on = root.classList.toggle('min'); localStorage.setItem('radarMin', on ? '1' : ''); this.updateButtons(); if (!on) this.render(); };
    if (localStorage.getItem('radarMin')) root.classList.add('min');
    this.updateButtons();
    this.refresh();
    setInterval(() => this.refresh(), 5 * 60 * 1000); // the mosaic updates every 5 minutes
    setInterval(() => this.tick(), 600);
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
    if (!on) this.show(this.frames.length - 1); // paused = latest scan
  }

  // follow the camera, but only redraw once it has moved a little
  setCenter(lat, lon) {
    if (Math.hypot((lat - this.lat) * 111, (lon - this.lon) * 87) < 0.4) return;
    this.lat = lat; this.lon = lon; this.render();
  }

  async refresh() {
    this.stamp = Math.floor(Date.now() / 300000); // new URLs every 5 min so the browser doesn't reuse old images
    try { // newest scan time (optional: only used for the clock)
      const j = await (await fetch(`${IEM}/data/gis/images/4326/USCOMP/n0q_0.json?${this.stamp}`)).json();
      const t = new Date(j.meta?.valid); if (!isNaN(t)) this.latest = t;
    } catch { this.latest = null; }
    this.render();
  }

  render() {
    if (this.root.classList.contains('min') || this.stamp == null) return;
    const W = this.map.clientWidth || 260, H = this.map.clientHeight || W;
    const mpp = 2 * RADIUS_M / (0.9 * Math.min(W, H)); // meters per screen pixel: the 10-mile circle fills ~90%
    // base map: the next sharper zoom level, shrunk to fit
    const zIdeal = Math.log2(metersPerPx(this.lat, 0) / mpp), zb = Math.min(15, Math.ceil(zIdeal));
    this.base.replaceChildren(...this.tiles(zb, W, H, mpp).map(t => {
      const i = new Image(); i.alt = ''; i.draggable = false; i.decoding = 'async';
      i.src = `https://tile.openstreetmap.org/${zb}/${t.tx}/${t.ty}.png`;
      Object.assign(i.style, { left: t.x + 'px', top: t.y + 'px', width: t.size + 'px', height: t.size + 'px' });
      return i;
    }));
    // radar frames
    this.gen = (this.gen || 0) + 1;
    for (const f of this.frames) {
      f.el?.remove();
      f.el = this.canRead ? this.drawCanvas(f, W, H, mpp) : this.drawImgs(f, W, H, mpp);
      this.map.insertBefore(f.el, this.overlay);
    }
    // 10-mile ring + "you are here"
    const r = RADIUS_M / mpp;
    this.overlay.setAttribute('viewBox', `0 0 ${W} ${H}`);
    this.overlay.innerHTML = `<circle cx="${W / 2}" cy="${H / 2}" r="${r}" class="ring"/>` +
      `<text x="${W / 2}" y="${H / 2 - r + 13}" class="ring-label">10 mi</text>` +
      `<circle cx="${W / 2}" cy="${H / 2}" r="4" class="here"/>`;
    this.show(this.idx);
  }

  // tiles at zoom z covering a W×H box centered on the view, with their screen position and size
  tiles(z, W, H, mpp) {
    const s = metersPerPx(this.lat, z) / mpp, size = TILE * s; // screen px per tile
    const cx = lonToX(this.lon, z), cy = latToY(this.lat, z);
    const x0 = cx - W / 2 / s, y0 = cy - H / 2 / s, out = [];
    for (let ty = Math.floor(y0 / TILE); ty <= Math.floor((y0 + H / s) / TILE); ty++)
      for (let tx = Math.floor(x0 / TILE); tx <= Math.floor((x0 + W / s) / TILE); tx++)
        out.push({ tx, ty, x: (tx * TILE - x0) * s, y: (ty * TILE - y0) * s, size });
    return out;
  }

  radarUrl(f, t) { return `${IEM}/cache/tile.py/1.0.0/${layerName(f.m)}/${RADAR_Z}/${t.tx}/${t.ty}.png?${this.stamp}`; }

  // smooth radar on a canvas, minus the gray/tan "clear air" speckle below light rain
  drawCanvas(f, W, H, mpp) {
    const dpr = Math.min(2, devicePixelRatio || 1), c = document.createElement('canvas');
    c.className = 'radar-layer radar-echo'; c.width = Math.round(W * dpr); c.height = Math.round(H * dpr);
    const g = c.getContext('2d', { willReadFrequently: true }); g.imageSmoothingEnabled = true; g.imageSmoothingQuality = 'high';
    const tiles = this.tiles(RADAR_Z, W, H, mpp), gen = this.gen;
    let left = tiles.length;
    const done = () => { if (--left === 0) this.clean(g, c); };
    for (const t of tiles) {
      const i = new Image(); i.crossOrigin = 'anonymous';
      i.onload = () => { if (gen !== this.gen) return; g.drawImage(i, t.x * dpr, t.y * dpr, t.size * dpr, t.size * dpr); done(); };
      i.onerror = () => {
        if (gen !== this.gen) return;
        // if the same tile loads without CORS, we just can't read its pixels: switch to plain images
        const probe = new Image();
        probe.onload = () => { if (this.canRead && gen === this.gen) { this.canRead = false; this.render(); } };
        probe.src = this.radarUrl(f, t);
        done();
      };
      i.src = this.radarUrl(f, t);
    }
    return c;
  }

  clean(g, c) {
    try {
      const d = g.getImageData(0, 0, c.width, c.height), p = d.data;
      for (let k = 0; k < p.length; k += 4) {
        if (!p[k + 3]) continue;
        const mx = Math.max(p[k], p[k + 1], p[k + 2]), mn = Math.min(p[k], p[k + 1], p[k + 2]);
        if (mx < 50 || mx - mn < mx * 0.35) p[k + 3] = 0; // grays, tans and near-black = no real precipitation
      }
      g.putImageData(d, 0, 0);
    } catch { /* pixels not readable: leave as drawn */ }
  }

  // fallback when pixels can't be read: the tiles as images, smoothed by the browser
  drawImgs(f, W, H, mpp) {
    const el = document.createElement('div'); el.className = 'radar-layer radar-echo';
    el.append(...this.tiles(RADAR_Z, W, H, mpp).map(t => {
      const i = new Image(); i.alt = ''; i.src = this.radarUrl(f, t);
      i.onerror = () => { i.style.visibility = 'hidden'; };
      Object.assign(i.style, { left: t.x + 'px', top: t.y + 'px', width: t.size + 'px', height: t.size + 'px' });
      return i;
    }));
    return el;
  }

  show(i) {
    this.idx = Math.max(0, Math.min(i, this.frames.length - 1));
    this.frames.forEach((f, k) => f.el?.classList.toggle('on', k === this.idx));
    const f = this.frames[this.idx];
    if (this.latest) {
      const t = new Date(this.latest - f.m * 60000), hm = t.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
      this.timeEl.textContent = f.m ? `${hm} (${f.m} min earlier)` : `Latest: ${hm}`;
    } else this.timeEl.textContent = f.m ? `${f.m} min earlier` : 'Latest scan';
  }

  tick() {
    if (!this.playing || this.root.classList.contains('min')) return;
    // linger on the latest scan before looping
    this.hold = this.idx === this.frames.length - 1 ? (this.hold || 0) + 1 : 0;
    if (this.hold && this.hold < 4) return;
    this.show(this.idx === this.frames.length - 1 ? 0 : this.idx + 1);
  }
}

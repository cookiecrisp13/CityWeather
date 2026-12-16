// Aerial-photo streaming for the Realistic look.
// One low-detail photo covers everything; sharp ~350 m tiles load only near the camera and are
// released when you move away. Roofs and trees are split by tile so they can follow along.
import * as THREE from 'three';

// texture whose repeat/offset maps world-meter UVs onto a rectangle
function metersTexture(tex, r) {
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.repeat.set(1 / (r.xmax - r.xmin), 1 / (r.ymax - r.ymin));
  tex.offset.set(-r.xmin / (r.xmax - r.xmin), -r.ymin / (r.ymax - r.ymin));
  return tex;
}

export class PhotoTiles {
  // clip = { cx, cy, r }: only show the photo inside this circle (focus mode)
  constructor({ renderer, scene, data, heightAt, groundMaterial, clip = null }) {
    this.scene = scene; this.data = data; this.heightAt = heightAt; this.clip = clip; this.groundMaterial = groundMaterial;
    this.loader = new THREE.TextureLoader();
    this.aniso = Math.min(8, renderer.capabilities.getMaxAnisotropy());
    const o = data.ortho;
    this.overview = metersTexture(this.loader.load(o.overview), o);
    this.overview.anisotropy = this.aniso;
    groundMaterial.map = this.overview; groundMaterial.color.set('#ffffff'); groundMaterial.needsUpdate = true;
    this.tiles = new Map();
    const tw = o.gridW, th = o.gridH;
    for (const t of o.tiles) {
      const key = Math.floor(((t.xmin + t.xmax) / 2 - o.xmin) / tw) + '_' + Math.floor(((t.ymin + t.ymax) / 2 - o.ymin) / th);
      const [i, j] = key.split('_').map(Number);
      const cell = { xmin: o.xmin + i * tw, xmax: o.xmin + (i + 1) * tw, ymin: o.ymin + j * th, ymax: o.ymin + (j + 1) * th };
      if (clip && Math.hypot(Math.max(cell.xmin - clip.cx, 0, clip.cx - cell.xmax), Math.max(cell.ymin - clip.cy, 0, clip.cy - cell.ymax)) > clip.r) continue;
      this.tiles.set(key, { ...t, key, cell, cx: (cell.xmin + cell.xmax) / 2, cy: (cell.ymin + cell.ymax) / 2, tex: null, loading: false, roofMats: [], patch: null });
    }
    this.enabled = false; this.loadingCount = 0; this.lastCheck = 0;
  }

  // a roof mesh for tile `key` gets its own material so its photo can switch between overview and sharp
  roofMaterial(key, base) {
    const m = base.clone();
    m.map = this.overview; m.vertexColors = false; m.color.set('#ffffff');
    const t = this.tiles.get(key); if (t) t.roofMats.push(m);
    return m;
  }

  setEnabled(on) {
    this.enabled = on;
    // the base ground material is shared between areas: point it at this area's overview photo
    if (on && this.groundMaterial.map !== this.overview) { this.groundMaterial.map = this.overview; this.groundMaterial.needsUpdate = true; }
    for (const t of this.tiles.values()) if (t.patch) t.patch.visible = on && !!t.tex;
    if (!on) for (const t of this.tiles.values()) this.release(t);
  }

  // ground patch draped on the terrain, drawn just above the base ground
  makePatch(t) {
    // the patch covers the grid cell; the photo (slightly taller than the cell) is placed by its true extent
    const c = t.cell, n = 16, geo = new THREE.PlaneGeometry(c.xmax - c.xmin, c.ymax - c.ymin, n, n).rotateX(-Math.PI / 2);
    const pos = geo.attributes.position, uv = geo.attributes.uv;
    for (let i = 0; i < pos.count; i++) {
      let x = pos.getX(i) + t.cx, y = -pos.getZ(i) + t.cy;
      const c = this.clip, d = c && Math.hypot(x - c.cx, y - c.cy);
      if (c && d > c.r) { x = c.cx + (x - c.cx) * c.r / d; y = c.cy + (y - c.cy) * c.r / d; } // pull the patch edge onto the circle
      pos.setXYZ(i, x, this.heightAt(x, y) + 0.02, -y); uv.setXY(i, x, y);
    }
    geo.computeVertexNormals();
    const mat = new THREE.MeshStandardMaterial({ roughness: 0.95, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 });
    const mesh = new THREE.Mesh(geo, mat); mesh.receiveShadow = true; mesh.visible = false;
    this.scene.add(mesh);
    return mesh;
  }

  load(t) {
    t.loading = true; this.loadingCount++;
    this.loader.load(t.url, tex => {
      t.loading = false; this.loadingCount--;
      if (!t.wanted) { tex.dispose(); return; }
      t.tex = metersTexture(tex, t); t.tex.anisotropy = this.aniso;
      if (!t.patch) t.patch = this.makePatch(t);
      t.patch.material.map = t.tex; t.patch.material.needsUpdate = true; t.patch.visible = this.enabled;
      for (const m of t.roofMats) { m.map = t.tex; m.needsUpdate = true; }
    }, undefined, () => { t.loading = false; this.loadingCount--; });
  }

  release(t) {
    t.wanted = false;
    if (!t.tex) return;
    for (const m of t.roofMats) { m.map = this.overview; m.needsUpdate = true; }
    if (t.patch) t.patch.visible = false;
    t.tex.dispose(); t.tex = null;
  }

  // call every frame; checks a few times a second which tiles should be sharp
  update(target, camera, now) {
    if (!this.enabled || now - this.lastCheck < 250) return;
    this.lastCheck = now;
    const camDist = camera.position.distanceTo(target);
    const radius = THREE.MathUtils.clamp(camDist * 0.9, 450, 1300);
    const want = [];
    for (const t of this.tiles.values()) {
      const d = Math.hypot(t.cx - target.x, t.cy + target.z);
      if (d < radius) want.push([d, t]); else if (d > radius + 400) this.release(t);
    }
    want.sort((a, b) => a[0] - b[0]);
    for (const [, t] of want) {
      t.wanted = true;
      if (!t.tex && !t.loading && this.loadingCount < 4) this.load(t);
    }
  }
}

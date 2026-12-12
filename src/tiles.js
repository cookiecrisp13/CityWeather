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
  constructor({ renderer, scene, data, heightAt, groundMaterial }) {
    this.scene = scene; this.data = data; this.heightAt = heightAt;
    this.loader = new THREE.TextureLoader();
    this.aniso = Math.min(8, renderer.capabilities.getMaxAnisotropy());
    const o = data.ortho;
    this.overview = metersTexture(this.loader.load(o.overview), o);
    this.overview.anisotropy = this.aniso;
    groundMaterial.map = this.overview; groundMaterial.color.set('#ffffff'); groundMaterial.needsUpdate = true;
    this.tiles = new Map();
    const t0 = o.tiles[0], tw = t0.xmax - t0.xmin, th = t0.ymax - t0.ymin;
    for (const t of o.tiles) {
      const key = Math.round((t.xmin - o.xmin) / tw) + '_' + Math.round((t.ymin - o.ymin) / th);
      this.tiles.set(key, { ...t, key, cx: (t.xmin + t.xmax) / 2, cy: (t.ymin + t.ymax) / 2, tex: null, loading: false, roofMats: [], patch: null });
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
    for (const t of this.tiles.values()) if (t.patch) t.patch.visible = on && !!t.tex;
    if (!on) for (const t of this.tiles.values()) this.release(t);
  }

  // ground patch draped on the terrain, drawn just above the base ground
  makePatch(t) {
    const n = 16, geo = new THREE.PlaneGeometry(t.xmax - t.xmin, t.ymax - t.ymin, n, n).rotateX(-Math.PI / 2);
    const pos = geo.attributes.position, uv = geo.attributes.uv;
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i) + t.cx, y = -pos.getZ(i) + t.cy;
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

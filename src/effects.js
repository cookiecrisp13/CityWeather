// Weather effects: rain/snow particles, drifting clouds, lightning. All animate on the GPU.
import * as THREE from 'three';

const BOX = new THREE.Vector3(900, 420, 900); // volume of particles kept around the camera target

// ---------- precipitation ----------
export class Precipitation {
  constructor(scene) {
    const N = 60000;
    // rain: line segments (head + tail per drop)
    const seeds = new Float32Array(N * 3), tail = new Float32Array(N * 2), rseeds = new Float32Array(N * 2 * 3);
    for (let i = 0; i < N; i++) {
      const s = [Math.random(), Math.random(), Math.random()];
      seeds.set(s, i * 3); rseeds.set(s, i * 6); rseeds.set(s, i * 6 + 3);
      tail[i * 2] = 0; tail[i * 2 + 1] = 1;
    }
    this.uniforms = {
      uTime: { value: 0 }, uCenter: { value: new THREE.Vector3() }, uBox: { value: BOX },
      uWind: { value: new THREE.Vector2() }, uSpeed: { value: 9 }, uCount: { value: 0 }, uColor: { value: new THREE.Color(0xaabbcc) },
      uOpacity: { value: 0.5 }, uSize: { value: 3 },
    };
    const common = /* glsl */`
      uniform float uTime, uSpeed, uCount; uniform vec3 uCenter, uBox; uniform vec2 uWind;
      attribute vec3 seed;
      varying float vAlive;
      vec3 dropPos(float t) {
        vec3 vel = vec3(uWind.x, -uSpeed, uWind.y);
        vec3 p = seed * uBox + vel * t;
        p = mod(p - (uCenter - uBox * 0.5), uBox) + (uCenter - uBox * 0.5);
        return p;
      }`;
    const rainGeo = new THREE.BufferGeometry();
    rainGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(N * 2 * 3), 3));
    rainGeo.setAttribute('seed', new THREE.BufferAttribute(rseeds, 3));
    rainGeo.setAttribute('tail', new THREE.BufferAttribute(tail, 1));
    this.rain = new THREE.LineSegments(rainGeo, new THREE.ShaderMaterial({
      uniforms: this.uniforms, transparent: true, depthWrite: false, fog: false,
      vertexShader: common + /* glsl */`
        attribute float tail;
        void main() {
          vAlive = step(seed.x * 1000.0 + seed.z, uCount);
          vec3 vel = vec3(uWind.x, -uSpeed, uWind.y);
          vec3 p = dropPos(uTime) - vel * 0.07 * tail;
          gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
        }`,
      fragmentShader: /* glsl */`
        uniform vec3 uColor; uniform float uOpacity; varying float vAlive;
        void main() { if (vAlive < 0.5) discard; gl_FragColor = vec4(uColor, uOpacity); }`,
    }));
    this.rain.frustumCulled = false;

    const snowGeo = new THREE.BufferGeometry();
    snowGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(N * 3), 3));
    snowGeo.setAttribute('seed', new THREE.BufferAttribute(seeds, 3));
    this.snow = new THREE.Points(snowGeo, new THREE.ShaderMaterial({
      uniforms: this.uniforms, transparent: true, depthWrite: false,
      vertexShader: common + /* glsl */`
        uniform float uSize;
        void main() {
          vAlive = step(seed.x * 1000.0 + seed.z, uCount);
          vec3 p = dropPos(uTime);
          p.x += sin(uTime * 0.9 + seed.y * 40.0) * 1.5; p.z += cos(uTime * 0.7 + seed.x * 40.0) * 1.5;
          vec4 mv = viewMatrix * vec4(p, 1.0);
          gl_Position = projectionMatrix * mv;
          gl_PointSize = uSize * 300.0 / -mv.z;
        }`,
      fragmentShader: /* glsl */`
        uniform float uOpacity; varying float vAlive;
        void main() { if (vAlive < 0.5) discard; float d = length(gl_PointCoord - 0.5); if (d > 0.5) discard;
          gl_FragColor = vec4(1.0, 1.0, 1.0, uOpacity * smoothstep(0.5, 0.15, d)); }`,
    }));
    this.snow.frustumCulled = false;
    scene.add(this.rain, this.snow);
  }

  set(state, windVec) {
    const n = state.intensity;
    this.type = state.precipType;
    this.rain.visible = this.type === 'rain';
    this.snow.visible = this.type === 'snow';
    // seed.x*1000 ranges 0..1000; uCount picks what fraction is visible
    this.uniforms.uCount.value = this.type === 'none' ? 0 : 60 + n * 940;
    this.uniforms.uSpeed.value = this.type === 'snow' ? 1.6 : 9 + n * 3;
    this.uniforms.uWind.value.copy(windVec).multiplyScalar(this.type === 'snow' ? 0.6 : 0.35);
  }

  update(t, center, look) {
    this.uniforms.uTime.value = t;
    this.uniforms.uCenter.value.copy(center);
    this.uniforms.uColor.value.set(look === 'stylized' ? 0x9cc4ff : 0xb4c3d4);
    this.uniforms.uOpacity.value = this.type === 'snow' ? 0.9 : look === 'stylized' ? 0.45 : 0.42;
    this.uniforms.uSize.value = look === 'stylized' ? 8 : 6;
  }
}

// ---------- clouds ----------
function cloudTexture() {
  const c = document.createElement('canvas'); c.width = c.height = 256;
  const g = c.getContext('2d');
  for (let i = 0; i < 26; i++) {
    const x = 60 + Math.random() * 136, y = 80 + Math.random() * 96, r = 30 + Math.random() * 55;
    const grad = g.createRadialGradient(x, y, 0, x, y, r);
    grad.addColorStop(0, 'rgba(255,255,255,0.55)'); grad.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = grad; g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2); g.fill();
  }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
}

export class Clouds {
  constructor(scene, extent) {
    this.max = 260;
    this.extent = extent;
    const geo = new THREE.PlaneGeometry(1, 1);
    this.mat = new THREE.MeshLambertMaterial({ map: cloudTexture(), transparent: true, depthWrite: false, side: THREE.DoubleSide, fog: true });
    this.mesh = new THREE.InstancedMesh(geo, this.mat, this.max);
    this.mesh.frustumCulled = false;
    this.items = [];
    const w = extent.xmax - extent.xmin + 3000, d = extent.ymax - extent.ymin + 3000;
    for (let i = 0; i < this.max; i++) {
      this.items.push({
        x: extent.xmin - 1500 + Math.random() * w, z: -(extent.ymin - 1500 + Math.random() * d),
        y: 420 + Math.random() * 200, s: 260 + Math.random() * 380, r: Math.random() * Math.PI, k: Math.random(),
      });
    }
    this.w = w; this.d = d;
    this.dummy = new THREE.Object3D();
    this.wind = new THREE.Vector2(); this.cover = 0; this.low = 0;
    scene.add(this.mesh);
  }

  set(state, windVec, look) {
    this.cover = state.cloud01;
    this.wind = windVec.clone().multiplyScalar(2.5); // exaggerate so drift is visible
    const dark = state.precipType !== 'none' || state.storm ? 0.45 : 1 - state.cloud01 * 0.35;
    this.mat.color.setScalar(look === 'stylized' ? Math.max(0.75, dark) : dark);
    this.mat.opacity = look === 'stylized' ? 0.95 : 0.85;
    this.low = 0;
  }

  update(dt, camera) {
    const n = Math.round(this.max * Math.pow(this.cover ?? 0, 0.8));
    const e = this.extent, d = this.dummy;
    for (let i = 0; i < this.max; i++) {
      const c = this.items[i];
      c.x += this.wind.x * dt; c.z += this.wind.y * dt;
      if (c.x > e.xmax + 1500) c.x -= this.w; if (c.x < e.xmin - 1500) c.x += this.w;
      if (-c.z > e.ymax + 1500) c.z += this.d; if (-c.z < e.ymin - 1500) c.z -= this.d;
      d.position.set(c.x, c.y - this.low * 250, c.z);
      d.quaternion.copy(camera.quaternion); // billboard
      const s = i < n ? c.s * (1 + (this.cover ?? 0) * 0.6) : 0;
      d.scale.set(s, s * 0.55, 1);
      d.updateMatrix();
      this.mesh.setMatrixAt(i, d.matrix);
    }
    this.mesh.instanceMatrix.needsUpdate = true;
  }
}

// ---------- lightning ----------
export class Lightning {
  constructor(scene) {
    this.light = new THREE.AmbientLight(0xdde6ff, 0);
    scene.add(this.light);
    this.next = 3; this.flash = 0;
  }
  update(t, dt, active) {
    if (!active) { this.light.intensity = 0; return; }
    if (t > this.next) { this.flash = 1; this.next = t + 3 + Math.random() * 8; }
    this.flash = Math.max(0, this.flash - dt * 4);
    const flicker = this.flash > 0 ? this.flash * (0.6 + 0.4 * Math.sin(t * 90)) : 0;
    this.light.intensity = flicker * 6;
  }
}

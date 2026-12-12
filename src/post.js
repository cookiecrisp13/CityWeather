// Post-processing for the mockup looks:
//  - photoreal: ambient occlusion (GTAO) for contact shadows in corners and streets
//  - cartoon: bold ink outlines from depth and color edges
import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { GTAOPass } from 'three/addons/postprocessing/GTAOPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';

export function makePhotorealComposer(renderer, scene, camera) {
  const size = renderer.getSize(new THREE.Vector2());
  const rt = new THREE.WebGLRenderTarget(size.x, size.y, { type: THREE.HalfFloatType, samples: 4 });
  const composer = new EffectComposer(renderer, rt);
  composer.addPass(new RenderPass(scene, camera));
  const ao = new GTAOPass(scene, camera, size.x / 2, size.y / 2); // half resolution keeps it cheap
  ao.updateGtaoMaterial({ radius: 6, distanceExponent: 1.5, thickness: 4, scale: 1.2 });
  ao.blendIntensity = 0.85;
  composer.addPass(ao);
  composer.addPass(new OutputPass());
  return { render: () => composer.render(), setSize: (w, h) => composer.setSize(w, h) };
}

export function makeInkRenderer(renderer, scene, camera) {
  const size = renderer.getSize(new THREE.Vector2()).multiplyScalar(renderer.getPixelRatio());
  const rt = new THREE.WebGLRenderTarget(size.x, size.y, { type: THREE.HalfFloatType, samples: 4, depthTexture: new THREE.DepthTexture(size.x, size.y) });
  const mat = new THREE.ShaderMaterial({
    uniforms: { tColor: { value: rt.texture }, tDepth: { value: rt.depthTexture }, texel: { value: new THREE.Vector2(1 / size.x, 1 / size.y) },
      near: { value: camera.near }, far: { value: camera.far }, thickness: { value: 1.6 }, ink: { value: new THREE.Color('#1e1b2e') } },
    vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }',
    fragmentShader: /* glsl */`
      uniform sampler2D tColor, tDepth; uniform vec2 texel; uniform float near, far, thickness; uniform vec3 ink; varying vec2 vUv;
      float lin(vec2 uv) { float z = texture2D(tDepth, uv).x * 2.0 - 1.0; return (2.0 * near * far) / (far + near - z * (far - near)); }
      float lum(vec2 uv) { return dot(texture2D(tColor, uv).rgb, vec3(0.299, 0.587, 0.114)); }
      void main() {
        vec2 o = texel * thickness;
        float d = lin(vUv);
        float dd = abs(lin(vUv + vec2(o.x, 0.0)) - d) + abs(lin(vUv - vec2(o.x, 0.0)) - d) + abs(lin(vUv + vec2(0.0, o.y)) - d) + abs(lin(vUv - vec2(0.0, o.y)) - d);
        float depthEdge = smoothstep(0.012, 0.03, dd / d);           // silhouettes, relative so it works near and far
        float cl = lum(vUv);
        float lc = abs(lum(vUv + vec2(o.x, 0.0)) - cl) + abs(lum(vUv - vec2(o.x, 0.0)) - cl) + abs(lum(vUv + vec2(0.0, o.y)) - cl) + abs(lum(vUv - vec2(0.0, o.y)) - cl);
        float colorEdge = smoothstep(0.35, 0.6, lc);                  // roof/wall and color boundaries
        float fade = 1.0 - smoothstep(900.0, 2600.0, d);               // thin out lines in the distance
        float e = max(depthEdge, colorEdge * 0.8) * fade;
        vec4 c = texture2D(tColor, vUv);
        gl_FragColor = vec4(mix(c.rgb, ink, e), 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
    depthTest: false, depthWrite: false,
  });
  const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), mat);
  quad.frustumCulled = false;
  const postScene = new THREE.Scene(); postScene.add(quad);
  const postCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  return {
    render() { renderer.setRenderTarget(rt); renderer.render(scene, camera); renderer.setRenderTarget(null); renderer.render(postScene, postCam); },
    setSize(w, h) { const pr = renderer.getPixelRatio(); rt.setSize(w * pr, h * pr); mat.uniforms.texel.value.set(1 / (w * pr), 1 / (h * pr)); },
  };
}

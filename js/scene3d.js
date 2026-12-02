// 3D source: load a model, orbit it, and hand frames to the pixel pipeline.
// Uses a vendored three.js (no CDN, works offline).

import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { OBJLoader } from 'three/addons/loaders/OBJLoader.js';
import { STLLoader } from 'three/addons/loaders/STLLoader.js';

function modelError(message, code, extra) {
  const error = new Error(message);
  error.code = code;
  if (extra) Object.assign(error, extra);
  return error;
}

export const VIEW_PRESETS = {
  'three-quarter': { az: 32, el: 14, dist: 1 },
  front: { az: 0, el: 6, dist: 1 },
  side: { az: 90, el: 6, dist: 1 },
  iso: { az: 45, el: 32, dist: 1 },
  top: { az: 20, el: 72, dist: 1 },
  low: { az: 24, el: -18, dist: 1 },
};

export const LIGHT_PRESETS = {
  studio: {
    env: ['#d8e2ef', '#f3ece2', '#1b1d22'],
    sun: [1, 0.92, 0.82],
    key: [1.35, '#fff6ec'], fill: [0.55, '#bcd0ff'], rim: [0.9, '#ffe6c8'],
  },
  sunset: {
    env: ['#33406e', '#ff9f63', '#171420'],
    sun: [1, 0.6, 0.32],
    key: [2.1, '#ffb075'], fill: [0.35, '#5f6cff'], rim: [1.4, '#ff7a3c'],
  },
  neon: {
    env: ['#121230', '#3a2a63', '#08080f'],
    sun: [0.25, 0.3, 0.7],
    key: [1.5, '#7fd8ff'], fill: [0.5, '#ff64d0'], rim: [1.7, '#ff3fa4'],
  },
  soft: {
    env: ['#eef2f7', '#e6e2de', '#2a2c30'],
    sun: [1, 1, 1],
    key: [0.7, '#ffffff'], fill: [0.6, '#ffffff'], rim: [0.4, '#ffffff'],
  },
  flat: {
    env: ['#c9ccd2', '#c9ccd2', '#c9ccd2'],
    sun: [1, 1, 1],
    key: [0.4, '#ffffff'], fill: [0.4, '#ffffff'], rim: [0, '#ffffff'],
  },
};

function gradientEquirect(top, hor, bot, sun) {
  const w = 64, h = 32;
  const data = new Uint8Array(w * h * 4);
  const cTop = new THREE.Color(top);
  const cHor = new THREE.Color(hor);
  const cBot = new THREE.Color(bot);
  const cSun = new THREE.Color(...sun);
  const tmp = new THREE.Color();
  for (let y = 0; y < h; y++) {
    const v = y / (h - 1); // 0 = top
    for (let x = 0; x < w; x++) {
      const u = x / (w - 1);
      if (v < 0.5) tmp.copy(cTop).lerp(cHor, v / 0.5);
      else tmp.copy(cHor).lerp(cBot, (v - 0.5) / 0.5);
      // a soft sun blob at u=0.32, v=0.38
      const du = Math.min(Math.abs(u - 0.32), 1 - Math.abs(u - 0.32));
      const dv = v - 0.38;
      const d = Math.sqrt((du * 3.2) ** 2 + (dv * 2.2) ** 2);
      const glow = Math.max(0, 1 - d * 2.2) ** 2;
      tmp.lerp(cSun, glow * 0.85);
      const o = (y * w + x) * 4;
      data[o] = Math.round(tmp.r * 255);
      data[o + 1] = Math.round(tmp.g * 255);
      data[o + 2] = Math.round(tmp.b * 255);
      data[o + 3] = 255;
    }
  }
  const tex = new THREE.DataTexture(data, w, h, THREE.RGBAFormat);
  tex.mapping = THREE.EquirectangularReflectionMapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

export class Scene3D {
  constructor(viewElement) {
    // The GL canvas stays off-screen (we read pixels, never display it), but it
    // must live in the document: detached WebGL canvases get throttled and can
    // wedge some compositors.
    const glCanvas = document.createElement('canvas');
    glCanvas.setAttribute('aria-hidden', 'true');
    glCanvas.style.cssText =
      'position:fixed;left:-10000px;top:0;width:1px;height:1px;opacity:0;pointer-events:none';
    document.body.append(glCanvas);

    this.renderer = new THREE.WebGLRenderer({ canvas: glCanvas, antialias: true, alpha: true, preserveDrawingBuffer: true });
    this.renderer.setPixelRatio(1);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.05;

    this.pmrem = new THREE.PMREMGenerator(this.renderer);
    this.pmrem.compileEquirectangularShader();

    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(32, 1, 0.01, 500);
    this.controls = new OrbitControls(this.camera, viewElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.12;
    this.controls.enablePan = true;
    this.controls.rotateSpeed = 0.9;
    this.controls.minDistance = 0.4;
    this.controls.maxDistance = 40;
    this.controls.target.set(0, 0, 0);

    this.model = null;
    this.mixer = null;
    this.clips = [];
    this.activeClip = 0;
    this.lightRig = [];
    this.envTexture = null;
    this.shadowPlane = null;
    this.background = { mode: 'transparent', color: '#20242c' };
    this.lightPreset = 'studio';
    this.renderTarget = null;
    this.pixelBuffer = null;
    this.size = { w: 0, h: 0 };
    // PS1 mode: render small with wobbling vertices and affine textures
    this.psx = { enabled: false, ...PSX_DEFAULTS };
    this.psxUniforms = {
      psxSnap: { value: PSX_DEFAULTS.snap },
      psxAffine: { value: PSX_DEFAULTS.affine },
      psxGrid: { value: new THREE.Vector2(PSX_DEFAULTS.res, PSX_DEFAULTS.res) },
      psxSky: { value: new THREE.Color() },
      psxHorizon: { value: new THREE.Color() },
      psxGround: { value: new THREE.Color() },
      psxFog: { value: PSX_DEFAULTS.fog },
      psxFogRange: { value: new THREE.Vector2(1, 4) },
      psxFogColor: { value: new THREE.Color() },
    };
    this.setSize(512, 512);
    this.setLighting('studio');
    this.buildShadowPlane();
  }

  /* ------------------------------------------------------------- lighting */

  setLighting(name) {
    const preset = LIGHT_PRESETS[name] || LIGHT_PRESETS.studio;
    this.lightPreset = name in LIGHT_PRESETS ? name : 'studio';
    for (const l of this.lightRig) {
      this.scene.remove(l);
      l.dispose?.();
    }
    this.lightRig = [];

    if (this.envTexture) this.envTexture.dispose();
    const tex = gradientEquirect(preset.env[0], preset.env[1], preset.env[2], preset.sun);
    this.envTexture = this.pmrem.fromEquirectangular(tex).texture;
    tex.dispose();
    this.scene.environment = this.envTexture;

    const add = (pos, intensity, color, shadow = false) => {
      const light = new THREE.DirectionalLight(new THREE.Color(color), intensity);
      light.position.set(...pos);
      if (shadow) {
        light.castShadow = true;
        light.shadow.mapSize.set(1024, 1024);
        light.shadow.bias = -0.0015;
        light.shadow.normalBias = 0.02;
        const cam = light.shadow.camera;
        cam.left = -2; cam.right = 2; cam.top = 2; cam.bottom = -2;
        cam.near = 0.1; cam.far = 20;
        cam.updateProjectionMatrix();
      }
      this.scene.add(light);
      this.lightRig.push(light);
      return light;
    };
    this.keyLight = add([3, 5, 4], preset.key[0], preset.key[1], true);
    add([-4, 2.2, 2.5], preset.fill[0], preset.fill[1]);
    add([-1.5, 3.5, -5], preset.rim[0], preset.rim[1]);
    this.applyBackdrop();
  }

  setBackdrop(mode, color) {
    this.background = { mode, color: color || this.background.color };
    this.applyBackdrop();
  }

  applyBackdrop() {
    if (this.background.mode === 'color') {
      this.scene.background = new THREE.Color(this.background.color);
    } else {
      this.scene.background = null;
    }
    this.renderer.setClearAlpha(this.background.mode === 'color' ? 1 : 0);
    // the PS1 sky light and fog colour follow the light preset and backdrop
    this.applyPsx(false);
  }

  setShadow(on) {
    this.shadowsOn = on;
    this.renderer.shadowMap.enabled = on;
    this.keyLight.castShadow = on;
    if (this.shadowPlane) this.shadowPlane.visible = on;
    if (on && this.keyLight.shadow) this.keyLight.shadow.needsUpdate = true;
  }

  buildShadowPlane() {
    const geo = new THREE.PlaneGeometry(40, 40);
    const mat = new THREE.ShadowMaterial({ opacity: 0.34 });
    const plane = new THREE.Mesh(geo, mat);
    plane.rotation.x = -Math.PI / 2;
    plane.receiveShadow = true;
    plane.visible = false;
    this.scene.add(plane);
    this.shadowPlane = plane;
  }

  /* ---------------------------------------------------------------- model */

  async loadFile(file, { isCancelled = null } = {}) {
    const ext = (file.name.split('.').pop() || '').toLowerCase();
    let root;
    let clips = [];
    try {
      if (ext === 'glb' || ext === 'gltf') {
        const buf = await file.arrayBuffer();
        const loader = new GLTFLoader();
        const gltf = await loader.parseAsync(buf, '');
        root = gltf.scene;
        clips = gltf.animations || [];
      } else if (ext === 'obj') {
        const text = await file.text();
        root = new OBJLoader().parse(text);
      } else if (ext === 'stl') {
        const buf = await file.arrayBuffer();
        const geo = new STLLoader().parse(buf);
        geo.computeVertexNormals();
        root = new THREE.Mesh(
          geo,
          new THREE.MeshStandardMaterial({ color: 0xd3d6db, metalness: 0.15, roughness: 0.55 }),
        );
      } else {
        throw modelError(`Unsupported model format: .${ext}`, 'PIXELMILL_MODEL_FORMAT', { ext });
      }
    } catch (error) {
      if (error?.code) throw error;
      throw modelError(`Could not read .${ext} model: ${error?.message || error}`, 'PIXELMILL_MODEL_READ', {
        ext, detail: String(error?.message || error),
      });
    }

    // A newer model choice (or leaving 3D mode) may have landed while parsing.
    if (typeof isCancelled === 'function' && isCancelled()) {
      disposeObject(root);
      return null;
    }

    if (this.model) {
      this.scene.remove(this.model);
      disposeObject(this.model);
    }
    if (this.mixer) { this.mixer.stopAllAction(); this.mixer = null; }

    root.traverse((child) => {
      if (!child.isMesh) return;
      child.castShadow = true;
      child.receiveShadow = true;
      const mats = Array.isArray(child.material) ? child.material : [child.material];
      for (const m of mats) {
        if (!m) continue;
        m.envMapIntensity = 1.0;
        m.needsUpdate = true;
      }
    });

    // Normalise: centre at the origin and fit inside a 2 unit box.
    const box = new THREE.Box3().setFromObject(root);
    const size = new THREE.Vector3();
    const center = new THREE.Vector3();
    box.getSize(size);
    box.getCenter(center);
    const maxDim = Math.max(size.x, size.y, size.z) || 1;
    const k = 2 / maxDim;
    root.scale.setScalar(k);
    root.position.set(-center.x * k, -center.y * k, -center.z * k);

    const group = new THREE.Group();
    group.add(root);
    this.scene.add(group);
    this.model = group;
    this.modelRoot = root;

    const finalBox = new THREE.Box3().setFromObject(group);
    this.modelBox = finalBox;
    if (this.shadowPlane) this.shadowPlane.position.y = finalBox.min.y - 0.001;

    this.clips = clips;
    if (clips.length) {
      this.mixer = new THREE.AnimationMixer(root);
      this.activeClip = 0;
      const action = this.mixer.clipAction(clips[0]);
      action.play();
      this.mixer.setTime(0);
    }
    this.frameModel();
    // a model loaded while PS1 mode is on gets the same treatment at once
    if (this.psx.enabled) this.applyPsx(true);
    return {
      name: file.name,
      meshes: countMeshes(root),
      clips: clips.map((c) => ({ name: c.name || 'clip', duration: c.duration })),
    };
  }

  setClip(index) {
    if (!this.mixer || !this.clips.length) return;
    this.mixer.stopAllAction();
    this.activeClip = Math.max(0, Math.min(this.clips.length - 1, index));
    const action = this.mixer.clipAction(this.clips[this.activeClip]);
    action.reset().play();
    this.mixer.setTime(0);
  }

  setTime(t) {
    if (!this.mixer) return;
    this.mixer.setTime(t);
  }

  clipDuration(index = this.activeClip) {
    return this.clips[index]?.duration || 0;
  }

  /* -------------------------------------------------------------- camera */

  frameModel() {
    if (!this.modelBox) return;
    const size = new THREE.Vector3();
    this.modelBox.getSize(size);
    const radius = size.length() * 0.5;   // bounding sphere: never clips at any angle
    const fov = (this.camera.fov * Math.PI) / 180;
    const aspect = this.camera.aspect || 1;
    const halfV = fov / 2;
    const halfH = Math.atan(Math.tan(halfV) * aspect);
    const dist = radius / Math.sin(Math.min(halfV, halfH));
    this.baseDistance = Math.max(1.1, dist);
    this.setView(32, 14, 1);
  }

  setView(azDeg, elDeg, distMul = 1) {
    const dist = (this.baseDistance || 3) * distMul;
    const az = (azDeg * Math.PI) / 180;
    const el = (elDeg * Math.PI) / 180;
    this.camera.position.set(
      Math.sin(az) * Math.cos(el) * dist,
      Math.sin(el) * dist,
      Math.cos(az) * Math.cos(el) * dist,
    );
    this.controls.target.set(0, 0, 0);
    this.camera.lookAt(0, 0, 0);
    this.controls.update();
  }

  setViewPreset(name) {
    const p = VIEW_PRESETS[name] || VIEW_PRESETS['three-quarter'];
    this.setView(p.az, p.el, p.dist);
  }

  /** Current orbit expressed the same way setView takes it. */
  getView() {
    const p = this.camera.position;
    const dist = p.length() || 1;
    const az = (Math.atan2(p.x, p.z) * 180) / Math.PI;
    const el = (Math.asin(clamp(p.y / dist, -1, 1)) * 180) / Math.PI;
    return { az, el, dist: dist / (this.baseDistance || dist) };
  }

  dolly(factor) {
    const p = this.camera.position;
    const d = p.length() * factor;
    const min = this.controls.minDistance;
    const max = this.controls.maxDistance;
    const clamped = clamp(d, min, max) / p.length();
    p.multiplyScalar(clamped);
    this.camera.lookAt(0, 0, 0);
    this.controls.update();
  }

  /* -------------------------------------------------------------- render */

  setSize(w, h) {
    // the PS1 drew aliased edges: no multisampling in PS1 mode
    const samples = this.psx.enabled ? 0 : 4;
    if (this.size.w === w && this.size.h === h && this.size.samples === samples) return;
    this.size = { w, h, samples };
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    if (this.renderTarget) this.renderTarget.dispose();
    this.renderTarget = new THREE.WebGLRenderTarget(w, h, {
      type: THREE.UnsignedByteType,
      format: THREE.RGBAFormat,
      samples,
    });
    this.pixelBuffer = new Uint8Array(w * h * 4);
    this.applyPsx(false);
  }

  /**
   * The size a capture of `w` × `h` really renders at: in PS1 mode the frame
   * is `psx.res` lines tall (same aspect), like the console's framebuffer.
   */
  renderDims(w, h) {
    if (!this.psx.enabled) return { w, h };
    const lines = Math.min(h, this.psx.res);
    return { w: Math.max(1, Math.round((w * lines) / h)), h: lines };
  }

  /** Render and return an RGBA frame (top-down rows) ready for the pipeline. */
  capture(w = this.size.w, h = this.size.h) {
    ({ w, h } = this.renderDims(w, h));
    this.setSize(w, h);
    this.controls.update();
    this.updatePsxFog();
    const prevTarget = this.renderer.getRenderTarget();
    this.renderer.setRenderTarget(this.renderTarget);
    this.renderer.clear();
    this.renderer.render(this.scene, this.camera);
    this.renderer.readRenderTargetPixels(this.renderTarget, 0, 0, w, h, this.pixelBuffer);
    this.renderer.setRenderTarget(prevTarget);

    const data = new Uint8ClampedArray(w * h * 4);
    const src = this.pixelBuffer;
    for (let y = 0; y < h; y++) {
      const s = (h - 1 - y) * w * 4;
      data.set(src.subarray(s, s + w * 4), y * w * 4);
    }
    // Clear colour with alpha 0 keeps premultiplied-free RGBA; make sure fully
    // transparent pixels carry no colour so the downscale does not fringe.
    for (let i = 0; i < data.length; i += 4) {
      if (data[i + 3] === 0) { data[i] = 0; data[i + 1] = 0; data[i + 2] = 0; }
    }
    return { w, h, data };
  }
}

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

/* ------------------------------------------------------------ PS1 mode */

/**
 * The PS1 GPU had no sub-pixel vertex positions, no perspective correction
 * and no per-pixel lighting, and it sampled textures nearest-neighbour only.
 * PS1 mode swaps each mesh's material for one that does what it did:
 *
 * - vertex snap: clip-space positions round to a `psxGrid` pixel grid, so
 *   vertices jump from pixel to pixel as the model moves (the "wobble");
 * - affine mapping: the texture coordinate is interpolated in screen space
 *   instead of perspective-correct, so textures warp along polygon diagonals;
 * - Gouraud lighting: light is computed once per vertex and interpolated,
 *   from the scene's directional lights plus the light preset's sky colours;
 * - fog per vertex, like the depth cueing PS1 games hid their draw distance
 *   behind;
 * - point sampling with no mipmaps, set on the textures themselves.
 *
 * The original materials are kept and come back when the mode is turned off.
 * Strengths are uniforms (0..1), so sliders never recompile a shader.
 */
export const PSX_DEFAULTS = { snap: 1, affine: 1, fog: 0, res: 240 };

// Diffuse light for a view-space normal, as three.js would compute it per
// pixel: sky light from the preset's gradient plus direct light over PI.
const PSX_LIGHT = `
#include <lights_pars_begin>
uniform vec3 psxSky;
uniform vec3 psxHorizon;
uniform vec3 psxGround;
vec3 psxLight(vec3 n) {
  float up = inverseTransformDirection(n, viewMatrix).y;
  vec3 light = up >= 0.0 ? mix(psxHorizon, psxSky, up) : mix(psxHorizon, psxGround, -up);
  #if NUM_DIR_LIGHTS > 0
    for (int i = 0; i < NUM_DIR_LIGHTS; i++) {
      light += saturate(dot(n, directionalLights[i].direction)) * directionalLights[i].color * RECIPROCAL_PI;
    }
  #endif
  return light;
}
`;

// PSX_FLAT: the mesh has no normals (glTF then means flat shading), so light
// is computed once per face in the fragment shader instead of per vertex.
const PSX_VERTEX = `
#include <common>
#include <batching_pars_vertex>
#include <uv_pars_vertex>
#include <color_pars_vertex>
#include <morphtarget_pars_vertex>
#include <skinning_pars_vertex>
${PSX_LIGHT}
uniform float psxSnap;
uniform vec2 psxGrid;
uniform float psxFog;
uniform vec2 psxFogRange;
varying vec3 vPsxLight;
varying vec3 vPsxView;
varying float vPsxFog;
#ifdef USE_MAP
  varying vec3 vPsxAffineUv;
#endif
void main() {
  #include <uv_vertex>
  #include <color_vertex>
  #include <morphinstance_vertex>
  #include <morphcolor_vertex>
  #include <batching_vertex>
  #include <beginnormal_vertex>
  #include <morphnormal_vertex>
  #include <skinbase_vertex>
  #include <skinnormal_vertex>
  #include <defaultnormal_vertex>
  #include <begin_vertex>
  #include <morphtarget_vertex>
  #include <skinning_vertex>
  #include <project_vertex>

  vPsxView = -mvPosition.xyz;
  #ifdef PSX_FLAT
    vPsxLight = vec3(0.0);
  #else
    // Gouraud: light once per vertex, interpolated across the polygon
    vPsxLight = psxLight(normalize(transformedNormal));
  #endif
  vPsxFog = psxFog * smoothstep(psxFogRange.x, psxFogRange.y, -mvPosition.z);

  if (psxSnap > 0.0) {
    vec2 ndc = gl_Position.xy / gl_Position.w;
    // half the grid: NDC spans 2 units across the screen
    vec2 snapped = floor(ndc * psxGrid * 0.5 + 0.5) / (psxGrid * 0.5);
    gl_Position.xy = mix(ndc, snapped, psxSnap) * gl_Position.w;
  }
  #ifdef USE_MAP
    // uv*w and w are each interpolated perspective-correctly; their ratio is
    // linear in screen space, which is what affine mapping looks like
    vPsxAffineUv = vec3(vMapUv * gl_Position.w, gl_Position.w);
  #endif
}
`;

const PSX_FRAGMENT = `
#include <common>
#include <color_pars_fragment>
#include <uv_pars_fragment>
#include <map_pars_fragment>
uniform vec3 diffuse;
uniform vec3 emissive;
uniform float opacity;
uniform float alphaCut;
uniform float psxAffine;
uniform vec3 psxFogColor;
${PSX_LIGHT}
varying vec3 vPsxLight;
varying vec3 vPsxView;
varying float vPsxFog;
#ifdef USE_MAP
  varying vec3 vPsxAffineUv;
#endif
void main() {
  vec4 diffuseColor = vec4(diffuse, opacity);
  #ifdef USE_MAP
    diffuseColor *= texture2D(map, mix(vMapUv, vPsxAffineUv.xy / vPsxAffineUv.z, psxAffine));
  #endif
  #include <color_fragment>
  if (diffuseColor.a < alphaCut) discard;
  #ifdef PSX_FLAT
    // the face normal, the way three.js finds it for flat shading
    vec3 light = psxLight(normalize(cross(dFdx(vPsxView), dFdy(vPsxView))));
  #else
    vec3 light = vPsxLight;
  #endif
  vec3 outgoing = diffuseColor.rgb * light + emissive;
  gl_FragColor = vec4(mix(outgoing, psxFogColor, vPsxFog), diffuseColor.a);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

/** A PS1 stand-in for one original material, sharing the scene's PS1 uniforms. */
function makePsxMaterial(source, shared, geometry) {
  const map = source.map && source.map.isTexture ? source.map : null;
  const material = new THREE.ShaderMaterial({
    uniforms: THREE.UniformsUtils.merge([THREE.UniformsLib.lights, {
      diffuse: { value: new THREE.Color(1, 1, 1) },
      emissive: { value: new THREE.Color(0, 0, 0) },
      opacity: { value: 1 },
      alphaCut: { value: 0 },
      map: { value: null },
      mapTransform: { value: new THREE.Matrix3() },
    }]),
    vertexShader: PSX_VERTEX,
    fragmentShader: PSX_FRAGMENT,
    lights: true,
    fog: false,
  });
  if (source.flatShading || !geometry?.attributes?.normal) material.defines = { PSX_FLAT: '' };
  // merge() clones; these must stay the scene's objects so one update reaches all
  Object.assign(material.uniforms, shared);
  if (source.color) material.uniforms.diffuse.value.copy(source.color);
  if (source.emissive) material.uniforms.emissive.value.copy(source.emissive).multiplyScalar(source.emissiveIntensity ?? 1);
  material.uniforms.opacity.value = source.opacity ?? 1;
  material.uniforms.alphaCut.value = source.alphaTest || 0;
  if (map) {
    // three.js turns USE_MAP on from `material.map`; the sampler is a uniform
    material.map = map;
    material.uniforms.map.value = map;
    map.updateMatrix();
    material.uniforms.mapTransform.value.copy(map.matrix);
  }
  material.vertexColors = Boolean(source.vertexColors);
  material.transparent = Boolean(source.transparent);
  material.side = source.side ?? THREE.FrontSide;
  material.depthWrite = source.depthWrite ?? true;
  material.name = `${source.name || 'material'} (PS1)`;
  return material;
}

const TEXTURE_SLOTS = ['map', 'emissiveMap', 'normalMap', 'roughnessMap', 'metalnessMap', 'aoMap', 'alphaMap'];

/** Point sampling without mipmaps, the PS1 way; remembers the old filters. */
function setPsxTextures(material, on) {
  for (const slot of TEXTURE_SLOTS) {
    const tex = material[slot];
    if (!tex || !tex.isTexture) continue;
    if (on) {
      if (!tex.userData.psxSaved) {
        tex.userData.psxSaved = { mag: tex.magFilter, min: tex.minFilter, mip: tex.generateMipmaps, aniso: tex.anisotropy };
      }
      tex.magFilter = THREE.NearestFilter;
      tex.minFilter = THREE.NearestFilter;
      tex.generateMipmaps = false;
      tex.anisotropy = 1;
    } else if (tex.userData.psxSaved) {
      const saved = tex.userData.psxSaved;
      tex.magFilter = saved.mag;
      tex.minFilter = saved.min;
      tex.generateMipmaps = saved.mip;
      tex.anisotropy = saved.aniso;
      delete tex.userData.psxSaved;
    }
    tex.needsUpdate = true;
  }
}

Object.assign(Scene3D.prototype, {
  /**
   * PS1 mode. `res` is the vertical resolution of the snap grid and of the
   * render itself (the console drew 240 lines); `snap` and `affine` are 0..1.
   */
  setPsx(options = {}) {
    const next = { ...this.psx, ...options };
    next.res = clamp(Math.round(Number(next.res) || PSX_DEFAULTS.res), 60, 480);
    const unit = (v, fallback) => (Number.isFinite(Number(v)) ? clamp(Number(v), 0, 1) : fallback);
    next.snap = unit(next.snap, PSX_DEFAULTS.snap);
    next.affine = unit(next.affine, PSX_DEFAULTS.affine);
    next.fog = unit(next.fog, PSX_DEFAULTS.fog);
    const toggled = Boolean(next.enabled) !== Boolean(this.psx.enabled);
    this.psx = { ...next, enabled: Boolean(next.enabled) };
    this.applyPsx(toggled);
  },

  applyPsx(swap = true) {
    const on = this.psx.enabled;
    const u = this.psxUniforms;
    u.psxSnap.value = this.psx.snap;
    u.psxAffine.value = this.psx.affine;
    u.psxFog.value = this.psx.fog;
    // the snap grid follows the render's aspect, so pixels stay square
    const aspect = this.size.w / Math.max(1, this.size.h);
    u.psxGrid.value.set(Math.round(this.psx.res * aspect), this.psx.res);
    // sky light from the preset's environment gradient, which the PS1 material
    // cannot sample; fog fades to the backdrop, or to black on a transparent one
    const env = (LIGHT_PRESETS[this.lightPreset] || LIGHT_PRESETS.studio).env;
    u.psxSky.value.set(env[0]);
    u.psxHorizon.value.set(env[1]);
    u.psxGround.value.set(env[2]);
    u.psxFogColor.value.set(this.background.mode === 'color' ? this.background.color : '#000000');
    if (!this.model || !swap) return;
    this.model.traverse((child) => {
      if (!child.isMesh) return;
      if (on && !child.userData.psxOriginal) {
        const original = child.material;
        child.userData.psxOriginal = original;
        const list = Array.isArray(original) ? original : [original];
        for (const m of list) if (m) setPsxTextures(m, true);
        child.material = Array.isArray(original)
          ? original.map((m) => makePsxMaterial(m || {}, u, child.geometry))
          : makePsxMaterial(original || {}, u, child.geometry);
      } else if (!on && child.userData.psxOriginal) {
        const stand = Array.isArray(child.material) ? child.material : [child.material];
        for (const m of stand) m?.dispose();
        child.material = child.userData.psxOriginal;
        delete child.userData.psxOriginal;
        const list = Array.isArray(child.material) ? child.material : [child.material];
        for (const m of list) if (m) setPsxTextures(m, false);
      }
    });
  },

  /** Fog spans the model, near side to far side, at the current distance. */
  updatePsxFog() {
    const dist = this.camera.position.distanceTo(this.controls.target);
    // the model is normalised to a 2-unit box: its bounding sphere is ≤ √3
    this.psxUniforms.psxFogRange.value.set(Math.max(0.01, dist - 0.6), dist + 1.4);
  },
});

function countMeshes(root) {
  let n = 0;
  root.traverse((o) => { if (o.isMesh) n++; });
  return n;
}

function disposeObject(root) {
  root.traverse((o) => {
    if (o.geometry) o.geometry.dispose();
    const list = (m) => (m ? (Array.isArray(m) ? m : [m]) : []);
    // in PS1 mode the originals wait in userData; they go too
    const mats = [...list(o.material), ...list(o.userData?.psxOriginal)];
    for (const m of mats) {
      for (const key of Object.keys(m)) {
        const value = m[key];
        if (value && value.isTexture) value.dispose();
      }
      m.dispose?.();
    }
  });
}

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

/**
 * The light preset's sky as an equirectangular texture: `top` overhead,
 * `hor` at the horizon, `bot` below, and a soft sun above the horizon.
 *
 * Two details matter. A DataTexture is uploaded bottom row first (flipY is
 * off), and equirect v = 1 is straight up, so the first row written is the
 * ground. And the texture is marked sRGB, so the bytes must be sRGB: a
 * THREE.Color holds linear values, which would be decoded a second time.
 */
const SKY_W = 64, SKY_H = 32;

/**
 * The sky's linear colour at equirect (u, v): u across, v down from the top
 * (0 overhead, 1 straight down). Both the environment texture and the PS1
 * sky light sample this, so the two modes are lit by the same sky.
 */
function skySampler(top, hor, bot, sun) {
  const cTop = new THREE.Color(top);
  const cHor = new THREE.Color(hor);
  const cBot = new THREE.Color(bot);
  const cSun = new THREE.Color(...sun);
  return (u, v, out) => {
    if (v < 0.5) out.copy(cTop).lerp(cHor, v / 0.5);
    else out.copy(cHor).lerp(cBot, (v - 0.5) / 0.5);
    // a soft sun blob at u=0.32, a little above the horizon (v=0.38)
    const du = Math.min(Math.abs(u - 0.32), 1 - Math.abs(u - 0.32));
    const dv = v - 0.38;
    const d = Math.sqrt((du * 3.2) ** 2 + (dv * 2.2) ** 2);
    const glow = Math.max(0, 1 - d * 2.2) ** 2;
    return out.lerp(cSun, glow * 0.85);
  };
}

/**
 * The sky as an equirectangular texture. Two details matter. A DataTexture
 * is uploaded bottom row first (flipY is off), and equirect v = 1 is straight
 * up, so the first row written is the ground. And the texture is marked sRGB,
 * so the bytes must be sRGB: a THREE.Color holds linear values, which would
 * be decoded a second time.
 */
function gradientEquirect(sample) {
  const data = new Uint8Array(SKY_W * SKY_H * 4);
  const tmp = new THREE.Color();
  const out = { r: 0, g: 0, b: 0 };
  for (let row = 0; row < SKY_H; row++) {
    const v = 1 - row / (SKY_H - 1); // distance from the top: row 0 is the ground
    for (let x = 0; x < SKY_W; x++) {
      sample(x / (SKY_W - 1), v, tmp).getRGB(out, THREE.SRGBColorSpace);
      const o = (row * SKY_W + x) * 4;
      data[o] = Math.round(clamp(out.r, 0, 1) * 255);
      data[o + 1] = Math.round(clamp(out.g, 0, 1) * 255);
      data[o + 2] = Math.round(clamp(out.b, 0, 1) * 255);
      data[o + 3] = 255;
    }
  }
  const tex = new THREE.DataTexture(data, SKY_W, SKY_H, THREE.RGBAFormat);
  tex.mapping = THREE.EquirectangularReflectionMapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

/**
 * The sky projected onto 9 spherical harmonics (linear light), in the order
 * and normalisation THREE.SphericalHarmonics3 uses, so the shader can call
 * three's own shGetIrradianceAt. Direction for (u, v) follows three's
 * equirect lookup: u = atan(z, x) / 2π + 0.5, v measured from +Y.
 */
function skyHarmonics(sample) {
  const sh = new THREE.SphericalHarmonics3();
  const basis = new Array(9).fill(0);
  const dir = new THREE.Vector3();
  const colour = new THREE.Color();
  const n = 64, m = 32;
  let total = 0;
  for (let j = 0; j < m; j++) {
    const theta = ((j + 0.5) / m) * Math.PI; // from +Y down
    const solid = Math.sin(theta);           // dΩ ∝ sin θ
    for (let i = 0; i < n; i++) {
      const u = (i + 0.5) / n;
      const phi = (u - 0.5) * 2 * Math.PI;
      dir.set(Math.cos(phi) * Math.sin(theta), Math.cos(theta), Math.sin(phi) * Math.sin(theta));
      sample(u, theta / Math.PI, colour);
      THREE.SphericalHarmonics3.getBasisAt(dir, basis);
      for (let k = 0; k < 9; k++) {
        sh.coefficients[k].x += colour.r * basis[k] * solid;
        sh.coefficients[k].y += colour.g * basis[k] * solid;
        sh.coefficients[k].z += colour.b * basis[k] * solid;
      }
      total += solid;
    }
  }
  // the sum of sin θ over the grid stands for 4π steradians
  const norm = (4 * Math.PI) / total;
  for (const c of sh.coefficients) c.multiplyScalar(norm);
  return sh.coefficients;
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
      psxSkySH: { value: Array.from({ length: 9 }, () => new THREE.Vector3()) },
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
    const sample = skySampler(preset.env[0], preset.env[1], preset.env[2], preset.sun);
    this.skySH = skyHarmonics(sample);
    const tex = gradientEquirect(sample);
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
    if (this.outputTarget) this.outputTarget.dispose();
    // three.js renders into a target in linear light and skips tone mapping, so
    // the scene goes into a half-float target and the output pass below does
    // what rendering to the screen would: tone map, encode sRGB, add the backdrop.
    // Rendering to half-float needs an extension, as three.js itself checks
    // (some phones and old GPUs lack it); 8 bits of linear light would band
    // the shadows, so then the target stores sRGB instead.
    const ext = this.renderer.extensions;
    this.floatTarget = ext.has('EXT_color_buffer_half_float') || ext.has('EXT_color_buffer_float');
    this.renderTarget = new THREE.WebGLRenderTarget(w, h, {
      type: this.floatTarget ? THREE.HalfFloatType : THREE.UnsignedByteType,
      colorSpace: this.floatTarget ? THREE.NoColorSpace : THREE.SRGBColorSpace,
      format: THREE.RGBAFormat,
      samples,
    });
    this.outputTarget = new THREE.WebGLRenderTarget(w, h, {
      type: THREE.UnsignedByteType,
      format: THREE.RGBAFormat,
      depthBuffer: false,
    });
    this.pixelBuffer = new Uint8Array(w * h * 4);
    this.applyPsx(false);
  }

  /**
   * The output pass, built once: a full-screen triangle that reads the linear
   * render and writes display-ready sRGB.
   */
  outputPass() {
    if (this.output) return this.output;
    const material = new THREE.ShaderMaterial({
      uniforms: {
        tSource: { value: null },
        backdrop: { value: new THREE.Vector3() },
        solid: { value: 0 },
        aces: { value: 1 },
        exposure: { value: 1 },
      },
      vertexShader: OUTPUT_VERTEX,
      fragmentShader: OUTPUT_FRAGMENT,
      depthTest: false,
      depthWrite: false,
      toneMapped: false,
    });
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3));
    geometry.setAttribute('uv', new THREE.Float32BufferAttribute([0, 0, 2, 0, 0, 2], 2));
    const mesh = new THREE.Mesh(geometry, material);
    mesh.frustumCulled = false;
    const scene = new THREE.Scene();
    scene.add(mesh);
    this.output = { scene, camera: new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1), material };
    return this.output;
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
    const r = this.renderer;
    const prevTarget = r.getRenderTarget();
    const prevClear = r.getClearAlpha();
    // the backdrop is added in the output pass, untouched by tone mapping, as
    // three.js does for a background colour on screen; the scene renders on clear
    const background = this.scene.background;
    this.scene.background = null;
    r.setClearAlpha(0);
    r.setRenderTarget(this.renderTarget);
    r.clear();
    r.render(this.scene, this.camera);
    this.scene.background = background;

    const pass = this.outputPass();
    const u = pass.material.uniforms;
    u.tSource.value = this.renderTarget.texture;
    const solid = this.background.mode === 'color';
    u.solid.value = solid ? 1 : 0;
    // the picked colour as it is written, in sRGB: #808080 must come back 128
    const bg = new THREE.Color(this.background.color).getRGB({ r: 0, g: 0, b: 0 }, THREE.SRGBColorSpace);
    u.backdrop.value.set(bg.r, bg.g, bg.b);
    // PS1 mode keeps the tone curve too: the light presets push a white surface
    // past 1.0, and clipping it would flatten its shading; the PS1 look comes
    // from the geometry and the 15-bit dither, not from blown-out highlights
    u.aces.value = r.toneMapping === THREE.ACESFilmicToneMapping ? 1 : 0;
    u.exposure.value = r.toneMappingExposure;
    r.setRenderTarget(this.outputTarget);
    r.render(pass.scene, pass.camera);
    r.readRenderTargetPixels(this.outputTarget, 0, 0, w, h, this.pixelBuffer);
    r.setRenderTarget(prevTarget);
    r.setClearAlpha(prevClear);

    const data = new Uint8ClampedArray(w * h * 4);
    const src = this.pixelBuffer;
    for (let y = 0; y < h; y++) {
      const s = (h - 1 - y) * w * 4;
      data.set(src.subarray(s, s + w * 4), y * w * 4);
    }
    // fully transparent pixels carry no colour, so the downscale does not fringe
    for (let i = 0; i < data.length; i += 4) {
      if (data[i + 3] === 0) { data[i] = 0; data[i + 1] = 0; data[i + 2] = 0; }
    }
    return { w, h, data };
  }
}

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

/* --------------------------------------------------------- output pass */

const OUTPUT_VERTEX = `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}
`;

// The render is premultiplied (normal blending over a clear of 0): divide the
// colour by alpha, tone map it like three.js would on screen (ACES, copied
// from three's tonemapping_pars_fragment), encode sRGB, then lay it over the
// backdrop. A transparent backdrop keeps straight alpha for the pipeline.
// The curve covers the whole frame, so a material's own `toneMapped: false`
// is not honoured here; none of the bundled loaders sets it (glTF unlit
// materials keep tone mapping on), so loaded models look as they do on screen.
const OUTPUT_FRAGMENT = `
uniform sampler2D tSource;
uniform vec3 backdrop;
uniform float solid;
uniform float aces;
uniform float exposure;
varying vec2 vUv;
vec3 RRTAndODTFit(vec3 v) {
  vec3 a = v * (v + 0.0245786) - 0.000090537;
  vec3 b = v * (0.983729 * v + 0.4329510) + 0.238081;
  return a / b;
}
vec3 acesFilmic(vec3 color) {
  const mat3 ACESInputMat = mat3(
    vec3(0.59719, 0.07600, 0.02840), vec3(0.35458, 0.90834, 0.13383), vec3(0.04823, 0.01566, 0.83777));
  const mat3 ACESOutputMat = mat3(
    vec3(1.60475, -0.10208, -0.00327), vec3(-0.53108, 1.10813, -0.07276), vec3(-0.07367, -0.00605, 1.07602));
  color *= exposure / 0.6;
  color = ACESInputMat * color;
  color = RRTAndODTFit(color);
  color = ACESOutputMat * color;
  return clamp(color, 0.0, 1.0);
}
void main() {
  vec4 src = texture2D(tSource, vUv);
  float a = clamp(src.a, 0.0, 1.0);
  vec3 linear = a > 0.0 ? src.rgb / a : vec3(0.0);
  vec3 mapped = aces > 0.5 ? acesFilmic(linear) : clamp(linear, 0.0, 1.0);
  vec3 display = sRGBTransferOETF(vec4(mapped, 1.0)).rgb;
  gl_FragColor = solid > 0.5 ? vec4(mix(backdrop, display, a), 1.0) : vec4(display, a);
}
`;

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
 * - point sampling with no mipmaps, set on the textures themselves;
 * - small textures: with `tex` set, each colour map is redrawn at most `tex`
 *   texels on its longer side (PS1 games had 1 MB of video memory and used
 *   64 to 256 texel textures), so texels show as blocks up close.
 *
 * The original materials are kept and come back when the mode is turned off.
 * Strengths are uniforms (0..1), so sliders never recompile a shader.
 */
export const PSX_DEFAULTS = { snap: 1, affine: 1, fog: 0, res: 240, tex: 128 };
export const PSX_TEXTURE_SIZES = [0, 32, 64, 128, 256];

// Diffuse light for a view-space normal, as three.js would compute it per
// pixel: the sky's irradiance plus direct light over PI. The sky is the light
// preset's environment as 9 spherical-harmonic coefficients (computed on the
// CPU from the same gradient, see skyHarmonics), which give the cosine-
// weighted average over the hemisphere, as three.js's environment lighting
// does. three.js lights only MeshStandardMaterial from the scene environment,
// so `psxSkyOn` is 0 for the others (OBJ files load as Phong) to match.
const PSX_LIGHT = `
#include <lights_pars_begin>
uniform vec3 psxSkySH[9];
uniform float psxSkyOn;
vec3 psxLight(vec3 n) {
  vec3 worldNormal = inverseTransformDirection(n, viewMatrix);
  vec3 light = psxSkyOn * max(shGetIrradianceAt(worldNormal, psxSkySH), vec3(0.0)) * RECIPROCAL_PI;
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

// small copies of a texture, by size; they live as long as the original
const smallTextures = new WeakMap();

/**
 * `texture` redrawn at most `size` texels on its longer side, point sampled.
 * Returns the texture itself when it is already that small, when `size` is 0
 * or when its image cannot be drawn to a canvas (a raw DataTexture).
 */
function psxTexture(texture, size) {
  const image = texture.image;
  const w = image?.width || 0, h = image?.height || 0;
  if (!size || !w || !h || Math.max(w, h) <= size || typeof document === 'undefined') return texture;
  const drawable = (typeof ImageBitmap !== 'undefined' && image instanceof ImageBitmap)
    || (typeof HTMLImageElement !== 'undefined' && image instanceof HTMLImageElement)
    || (typeof HTMLCanvasElement !== 'undefined' && image instanceof HTMLCanvasElement)
    || (typeof OffscreenCanvas !== 'undefined' && image instanceof OffscreenCanvas);
  if (!drawable) return texture;
  let sizes = smallTextures.get(texture);
  if (!sizes) smallTextures.set(texture, (sizes = new Map()));
  if (sizes.has(size)) return sizes.get(size);
  const k = size / Math.max(w, h);
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(w * k));
  canvas.height = Math.max(1, Math.round(h * k));
  const g = canvas.getContext('2d');
  // whether the browser averages on the way down or drops texels does not
  // matter to the result; what matters is that the colour bleeds of an average
  // would muddy the palette, so take the sharpest pixels
  g.imageSmoothingEnabled = false;
  g.drawImage(image, 0, 0, canvas.width, canvas.height);
  const small = new THREE.CanvasTexture(canvas);
  for (const key of ['colorSpace', 'flipY', 'wrapS', 'wrapT', 'channel', 'premultiplyAlpha']) small[key] = texture[key];
  small.offset.copy(texture.offset);
  small.repeat.copy(texture.repeat);
  small.center.copy(texture.center);
  small.rotation = texture.rotation;
  small.magFilter = THREE.NearestFilter;
  small.minFilter = THREE.NearestFilter;
  small.generateMipmaps = false;
  small.name = `${texture.name || 'texture'} (${canvas.width}x${canvas.height})`;
  sizes.set(size, small);
  return small;
}

/** A PS1 stand-in for one original material, sharing the scene's PS1 uniforms. */
function makePsxMaterial(source, shared, geometry, texSize = 0) {
  const map = source.map && source.map.isTexture ? psxTexture(source.map, texSize) : null;
  const material = new THREE.ShaderMaterial({
    uniforms: THREE.UniformsUtils.merge([THREE.UniformsLib.lights, {
      diffuse: { value: new THREE.Color(1, 1, 1) },
      emissive: { value: new THREE.Color(0, 0, 0) },
      opacity: { value: 1 },
      alphaCut: { value: 0 },
      psxSkyOn: { value: 1 },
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
  material.uniforms.psxSkyOn.value = source.isMeshStandardMaterial && !source.envMap ? (source.envMapIntensity ?? 1) : 0;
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
    next.tex = PSX_TEXTURE_SIZES.includes(Number(next.tex)) ? Number(next.tex) : PSX_DEFAULTS.tex;
    const toggled = Boolean(next.enabled) !== Boolean(this.psx.enabled);
    // a new texture size needs new stand-in materials: swap out, then back in
    if (!toggled && next.enabled && next.tex !== this.psx.tex) {
      this.psx = { ...this.psx, enabled: false };
      this.applyPsx(true);
      next.enabled = true;
      this.psx = { ...next, enabled: true };
      this.applyPsx(true);
      return;
    }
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
    // sky light as the preset's harmonics (set by setLighting); fog fades to the
    // backdrop, or to black on a transparent one
    if (this.skySH) this.skySH.forEach((c, k) => u.psxSkySH.value[k].copy(c));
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
          ? original.map((m) => makePsxMaterial(m || {}, u, child.geometry, this.psx.tex))
          : makePsxMaterial(original || {}, u, child.geometry, this.psx.tex);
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

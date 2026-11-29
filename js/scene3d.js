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
    if (this.size.w === w && this.size.h === h) return;
    this.size = { w, h };
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    if (this.renderTarget) this.renderTarget.dispose();
    this.renderTarget = new THREE.WebGLRenderTarget(w, h, {
      type: THREE.UnsignedByteType,
      format: THREE.RGBAFormat,
      samples: 4,
    });
    this.pixelBuffer = new Uint8Array(w * h * 4);
  }

  /** Render and return an RGBA frame (top-down rows) ready for the pipeline. */
  capture(w = this.size.w, h = this.size.h) {
    this.setSize(w, h);
    this.controls.update();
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

function countMeshes(root) {
  let n = 0;
  root.traverse((o) => { if (o.isMesh) n++; });
  return n;
}

function disposeObject(root) {
  root.traverse((o) => {
    if (o.geometry) o.geometry.dispose();
    const mats = o.material ? (Array.isArray(o.material) ? o.material : [o.material]) : [];
    for (const m of mats) {
      for (const key of Object.keys(m)) {
        const value = m[key];
        if (value && value.isTexture) value.dispose();
      }
      m.dispose?.();
    }
  });
}

import * as THREE from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";

export interface Guitarist3DState {
  now: number;
  beatPhase: number;
  beatPulse: number;
  combo: number;
  playing: boolean;
  paused: boolean;
  starActive: boolean;
  encoreActive: boolean;
  reducedMotion: boolean;
  strumAt: number;
  missAt: number;
  lastLane: number;
}

// Karakter 3D hasil download (Mint "Guitarist Character", CC0 1.0,
// lihat public/models/LICENSES.txt). Model aslinya statis satu mesh
// tanpa rig, jadi di sini di-auto-rig prosedural: tulang pinggul ->
// spine -> kepala dengan bobot halus berdasarkan tinggi vertex.
// Tangan + gitar ikut tulang spine yang sama, jadi tidak melayang
// atau lepas dari badan saat headbang/strum.
export class Guitarist3D {
  ready = false;
  failed = false;
  private renderer: THREE.WebGLRenderer | null = null;
  private scene = new THREE.Scene();
  private camera = new THREE.PerspectiveCamera(32, 0.72, 0.1, 50);
  private root = new THREE.Group();
  private hips: THREE.Bone | null = null;
  private spine: THREE.Bone | null = null;
  private head: THREE.Bone | null = null;
  private glow: THREE.PointLight | null = null;
  private flames: THREE.Sprite[] = [];
  private flameMat: THREE.SpriteMaterial | null = null;

  constructor(private canvas: HTMLCanvasElement) {
    try {
      this.renderer = new THREE.WebGLRenderer({
        canvas,
        alpha: true,
        antialias: true,
        powerPreference: "high-performance",
      });
    } catch {
      this.failed = true;
      canvas.style.display = "none";
      return;
    }
    this.renderer.setClearColor(0x000000, 0);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.12;
    this.camera.position.set(0.22, 0.14, 3.72);
    this.camera.lookAt(0, 0.02, 0);

    const hemi = new THREE.HemisphereLight(0xfff2dd, 0x33231f, 1.55);
    this.scene.add(hemi);
    const key = new THREE.DirectionalLight(0xffe2b0, 2.6);
    key.position.set(2.4, 3.2, 3.5);
    this.scene.add(key);
    const rim = new THREE.DirectionalLight(0xff7a3c, 1.5);
    rim.position.set(-2.6, 1.4, -1.8);
    this.scene.add(rim);
    this.glow = new THREE.PointLight(0xff8c2e, 0, 3.2, 1.6);
    this.glow.position.set(0.22, -0.05, 0.75);
    this.scene.add(this.glow);
    this.scene.add(this.root);
    this.makeFlames();
    this.resize();
    window.addEventListener("resize", () => this.resize());
    void this.load();
  }

  private resize(): void {
    if (!this.renderer) return;
    const w = Math.max(2, this.canvas.clientWidth);
    const h = Math.max(2, this.canvas.clientHeight);
    // Cap 1,5: layer 3D tidak perlu supersample 2x, FPS gameplay lebih penting.
    const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
    this.renderer.setPixelRatio(dpr);
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  private makeFlames(): void {
    const c = document.createElement("canvas");
    c.width = c.height = 128;
    const g = c.getContext("2d")!;
    const grad = g.createRadialGradient(64, 78, 4, 64, 64, 62);
    grad.addColorStop(0, "rgba(255,246,200,0.95)");
    grad.addColorStop(0.35, "rgba(255,170,50,0.75)");
    grad.addColorStop(0.7, "rgba(255,80,20,0.32)");
    grad.addColorStop(1, "rgba(255,60,10,0)");
    g.fillStyle = grad;
    g.beginPath();
    g.moveTo(64, 2);
    g.quadraticCurveTo(104, 58, 92, 96);
    g.quadraticCurveTo(80, 124, 64, 124);
    g.quadraticCurveTo(46, 124, 36, 94);
    g.quadraticCurveTo(24, 56, 64, 2);
    g.fill();
    const tex = new THREE.CanvasTexture(c);
    this.flameMat = new THREE.SpriteMaterial({
      map: tex,
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    for (let i = 0; i < 9; i++) {
      const s = new THREE.Sprite(this.flameMat);
      s.position.set(-0.08 + i * 0.075, -0.24 + Math.sin(i * 1.7) * 0.05, 0.42);
      s.scale.set(0.34, 0.58, 1);
      s.visible = false;
      this.flames.push(s);
      this.root.add(s);
    }
  }

  private async load(): Promise<void> {
    try {
      const gltf = await new GLTFLoader().loadAsync("/models/guitarist-character.glb");
      let mesh: THREE.Mesh | null = null;
      gltf.scene.traverse((o) => {
        if ((o as THREE.Mesh).isMesh && !mesh) mesh = o as THREE.Mesh;
      });
      if (!mesh) throw new Error("GLB tanpa mesh");
      const src = mesh as THREE.Mesh;
      const geo = src.geometry.clone();
      geo.computeBoundingBox();
      const box = geo.boundingBox!;
      const center = new THREE.Vector3();
      const size = new THREE.Vector3();
      box.getCenter(center);
      box.getSize(size);
      geo.translate(-center.x, -center.y, -center.z);
      const scale = 1.92 / Math.max(0.001, size.y);
      geo.scale(scale, scale, scale);

      // Auto-rig: 3 tulang vertikal, bobot smoothstep per tinggi.
      const pos = geo.attributes.position as THREE.BufferAttribute;
      const skinIndex = new Uint16Array(pos.count * 4);
      const skinWeight = new Float32Array(pos.count * 4);
      const smooth = (a: number, b: number, x: number): number => {
        const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
        return t * t * (3 - 2 * t);
      };
      for (let i = 0; i < pos.count; i++) {
        const y = pos.getY(i);
        const spineW = smooth(-0.34, 0.02, y);
        const headW = smooth(0.42, 0.72, y);
        const hipsW = (1 - spineW) * (1 - headW);
        const torsoW = spineW * (1 - headW);
        skinIndex.set([0, 1, 2, 0], i * 4);
        skinWeight.set([hipsW, torsoW, headW, 0], i * 4);
      }
      geo.setAttribute("skinIndex", new THREE.Uint16BufferAttribute(skinIndex, 4));
      geo.setAttribute("skinWeight", new THREE.Float32BufferAttribute(skinWeight, 4));

      const mat = (src.material as THREE.Material).clone();
      const skinned = new THREE.SkinnedMesh(geo, mat);
      skinned.frustumCulled = false;
      this.hips = new THREE.Bone();
      this.hips.position.set(0, -0.28, 0);
      this.spine = new THREE.Bone();
      this.spine.position.set(0, 0.34, 0);
      this.head = new THREE.Bone();
      this.head.position.set(0, 0.52, 0);
      this.hips.add(this.spine);
      this.spine.add(this.head);
      skinned.add(this.hips);
      skinned.bind(new THREE.Skeleton([this.hips, this.spine, this.head]));
      // Pose panggung: badan miring tipis ke highway, gitar merah
      // menghadap penonton. Model menghadap +Z dari file aslinya.
      this.root.add(skinned);
      this.root.rotation.y = -0.32;
      this.root.position.set(0.02, -0.04, 0);
      this.ready = true;
      this.canvas.classList.add("ready");
    } catch {
      this.failed = true;
      this.canvas.style.display = "none";
    }
  }

  render(s: Guitarist3DState): void {
    if (!this.renderer || !this.ready) return;
    const energy = s.reducedMotion ? 0
      : s.combo >= 40 ? 1 : s.combo >= 25 ? 0.8 : s.combo >= 10 ? 0.55 : s.playing ? 0.35 : 0.2;
    const missAge = s.now - s.missAt;
    const slump = missAge < 750 && !s.reducedMotion ? Math.sin(Math.PI * missAge / 750) : 0;
    const strumAge = s.now - s.strumAt;
    const strum = strumAge < 520 && !s.reducedMotion
      ? Math.exp(-strumAge / 165) * Math.sin(strumAge / 36) : 0;
    const beat = s.beatPhase;
    const bob = s.reducedMotion || s.paused ? 0
      : Math.abs(Math.sin(beat * Math.PI)) * (0.012 + energy * 0.035);
    this.root.position.y = -0.04 + bob - slump * 0.05;
    this.root.position.x = 0.02 + (s.reducedMotion ? 0 : Math.sin(beat * Math.PI) * 0.012 * (0.4 + energy));
    this.root.rotation.y = -0.32 + (s.lastLane - 2) * 0.018
      + (s.reducedMotion ? 0 : Math.sin(beat * Math.PI * 2) * 0.02 * (0.4 + energy));
    this.root.rotation.z = slump * 0.07 + strum * 0.018;
    if (this.spine) {
      this.spine.rotation.x = (s.reducedMotion || s.paused ? 0
        : Math.pow(Math.abs(Math.sin(beat * Math.PI)), 1.4) * (0.035 + energy * 0.11))
        + slump * 0.16 + strum * 0.045;
      this.spine.rotation.z = (s.reducedMotion ? 0 : Math.sin(beat * Math.PI * 2) * 0.025 * (0.4 + energy)) + strum * 0.03;
      this.spine.rotation.y = strum * 0.05;
    }
    if (this.head) {
      this.head.rotation.x = (s.reducedMotion || s.paused ? 0
        : Math.pow(Math.abs(Math.sin(beat * Math.PI)), 1.3) * (0.06 + energy * 0.24))
        + slump * 0.3;
      this.head.rotation.z = s.reducedMotion ? 0 : Math.sin(beat * Math.PI * 2) * 0.045 * (0.4 + energy);
    }
    const fire = s.playing && !s.paused && !s.reducedMotion && (s.combo >= 30 || s.starActive);
    if (this.flameMat) this.flameMat.opacity += ((fire ? 0.85 : 0) - this.flameMat.opacity) * 0.12;
    this.flames.forEach((f, i) => {
      f.visible = (this.flameMat?.opacity ?? 0) > 0.03;
      const flick = 0.85 + 0.3 * Math.sin(s.now / 85 + i * 1.9);
      f.scale.set(0.3 * flick, (0.5 + energy * 0.35) * flick, 1);
      f.position.y = -0.24 + Math.sin(i * 1.7) * 0.05 + Math.sin(s.now / 130 + i) * 0.025;
    });
    if (this.glow) {
      const target = s.starActive ? 14 : fire ? 9 : s.encoreActive ? 5 : 1.6 + s.beatPulse * 1.4;
      this.glow.intensity += (target - this.glow.intensity) * 0.1;
      this.glow.color.set(s.starActive ? 0x57c8ff : 0xff8c2e);
    }
    this.renderer.render(this.scene, this.camera);
  }
}

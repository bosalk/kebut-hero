import * as THREE from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { MeshoptDecoder } from "three/examples/jsm/libs/meshopt_decoder.module.js";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";
import { makeInstruments } from "./instruments";
import { Performer } from "./bandLife";
import { clone as cloneSkeleton } from "three/examples/jsm/utils/SkeletonUtils.js";

export interface Band3DState {
  now: number;
  bpm: number | null;
  beatPhase: number;
  combo: number;
  missAt: number;
  playing: boolean;
  paused: boolean;
  visible: boolean;
  reducedMotion: boolean;
  fxLight: boolean;
}

interface Member {
  mixer: THREE.AnimationMixer;
  action: THREE.AnimationAction;
  life: Performer;
}

// Band Mixamo di panggung belakang highway + penonton asli di depan.
// Aset FBX diupload pengguna, dikonversi ke GLB + simplify/meshopt:
// band Singing/Guitar Playing/Playing Drums/Piano Playing/Hip Hop
// Dancing (~180-340 KB), penonton Standing Clap/Clapping/Rallying/
// Cheering/Cheering 2 (~135-176 KB). Guitar_Playing_2_people isinya
// satu karakter juga, jadi tidak dipakai.
// Formasi: drummer kiri-belakang di podium, gitaris kiri, vokalis
// tengah-belakang, pianis kanan, penari kanan-depan. Penonton 18 klon
// campuran 5 animasi, fase diacak, material siluet gelap, di klaster
// kiri/kanan bawah + tengah depan sangat rendah supaya highway dan
// receptor tidak tertutup.
const MEMBERS = [
  { file: "playing-drums.glb", x: -2.75, y: 0.42, z: -1.15, scale: 0.92, rotY: 0.22, tint: 0x9fd8b4, prop: "drums" },
  { file: "guitar-playing.glb", x: -1.62, y: 0, z: -0.35, scale: 1, rotY: 0.14, tint: 0xffd9a0, prop: "guitar" },
  { file: "singing.glb", x: 0, y: 0.18, z: -0.95, scale: 1.04, rotY: 0, tint: 0xffe3e3, prop: "mic" },
  { file: "piano-playing.glb", x: 1.62, y: 0, z: -0.35, scale: 1, rotY: -0.14, tint: 0xd9c8ff, prop: "piano" },
  { file: "hip-hop-dancing.glb", x: 2.75, y: 0, z: 0.15, scale: 1, rotY: -0.22, tint: 0xffffff, prop: "none" },
] as const;

// Urutan sama dengan MEMBERS: drummer, gitaris, vokalis, pianis, penari.
type Look = { skin: number; shirt: number; pants: number; shoes: number; hair: number; style: "mohawk" | "long" | "spiky" | "afro" | "cap" };
const LOOKS: Look[] = [
  { skin: 0xc98d62, shirt: 0x1fa36b, pants: 0x22242c, shoes: 0xeeeeee, hair: 0xd8342c, style: "mohawk" },
  { skin: 0xe0ac82, shirt: 0x17171d, pants: 0x2d4a7c, shoes: 0x8a1f1f, hair: 0x2a1a12, style: "long" },
  { skin: 0xf0c29c, shirt: 0xc81e3a, pants: 0x14141a, shoes: 0x14141a, hair: 0xf2c14e, style: "spiky" },
  { skin: 0x8a5a3c, shirt: 0x7b3fc4, pants: 0x3a3a44, shoes: 0xdddddd, hair: 0x100c0a, style: "afro" },
  { skin: 0xd9a074, shirt: 0xf28a1c, pants: 0x0f7c78, shoes: 0xffffff, hair: 0xe8467c, style: "cap" },
];

// [posisi kamera x,y,z, titik pandang x,y,z]. Subjek close-up sengaja di
// samping titik pandang supaya tidak ketutup highway.
const SHOTS: Array<[number, number, number, number, number, number]> = [
  [0, 1.7, 9.6, 0, 0, 0],            // lebar
  [-3.1, 0.35, 2.7, -0.5, 0.75, -0.3], // gitaris, dari bawah
  [-0.2, 1.5, 2.3, -1.6, 0.6, -1.0],   // drummer, dari samping
  [-5.2, 2.6, 5.8, 0, 0, 0],           // venue dari kiri atas
  [1.9, 0.8, 2.5, 0.9, 0.75, -0.8],    // vokalis
  [0, 1.7, 9.6, 0, 0, 0],
  [0.1, 1.5, 2.8, 0.5, 0.55, -0.3],    // keyboard
  [4.4, 0.6, 3.1, 1.4, 0.65, 0],       // penari
  [5.2, 2.6, 5.8, 0, 0, 0],            // venue dari kanan atas
];

const CROWD_FILES = ["standing-clap.glb", "clapping.glb", "rallying.glb", "cheering.glb", "cheering-2.glb"];

export class Band3D {
  ready = false;
  failed = false;
  loadedCount = 0;
  crowdCount = 0;
  private renderer: THREE.WebGLRenderer | null = null;
  private scene = new THREE.Scene();
  private camera = new THREE.PerspectiveCamera(32, 1.78, 0.1, 60);
  private members: Member[] = [];
  private bandGroup = new THREE.Group();
  private gear!: ReturnType<typeof makeInstruments>;
  private crowd: Array<{
    wrap: THREE.Group; mixer: THREE.AnimationMixer; action: THREE.AnimationAction;
    baseY: number; ph: number; speed: number;
  }> = [];
  private lamps: Array<{ cone: THREE.Mesh; bulb: THREE.Mesh; phase: number }> = [];
  private fog: THREE.Sprite[] = [];
  private lastNow = 0;
  private beats = 0;
  private lastPhase = 0;
  private cut = 0;
  private shotAge = 0;
  private timeScale = 1;
  private energy = 0.4;

  constructor(private canvas: HTMLCanvasElement) {
    try {
      this.renderer = new THREE.WebGLRenderer({
        canvas, alpha: true, antialias: true, powerPreference: "high-performance",
      });
    } catch {
      this.failed = true;
      canvas.style.display = "none";
      return;
    }
    this.renderer.setClearColor(0x000000, 0);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.18;
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    this.gear = makeInstruments(pmrem.fromScene(new RoomEnvironment(), 0.04).texture);
    pmrem.dispose();
    this.camera.position.set(0, 0.35, 9.6);
    this.camera.lookAt(0, 0.1, 0);
    // Band + studio digeser naik: menempati area atas layar, highway
    // dan receptor di bawah tetap bebas.
    this.bandGroup.position.y = 0.82;
    this.bandGroup.scale.setScalar(0.88);
    this.scene.add(this.bandGroup);

    const hemi = new THREE.HemisphereLight(0xfff2dd, 0x2a1f2e, 1.5);
    this.scene.add(hemi);
    const key = new THREE.DirectionalLight(0xffe2b0, 2.6);
    key.position.set(2.4, 3.6, 4);
    this.scene.add(key);
    const rim = new THREE.DirectionalLight(0xff7a3c, 1.5);
    rim.position.set(-3, 1.8, -2);
    this.scene.add(rim);
    this.makeStageSet();
    this.resize();
    window.addEventListener("resize", () => this.resize());
    void this.load();
  }


  // Set studio konser dari geometri three.js sendiri (tanpa aset luar):
  // backdrop gradasi + logo, lantai panggung, truss + 8 lampu warna
  // bergerak mengikuti tempo, speaker stack kiri/kanan, kabut tipis.
  private makeStageSet(): void {
    const dark = new THREE.MeshStandardMaterial({ color: 0x171126, roughness: 0.7, metalness: 0.25 });
    const metal = new THREE.MeshStandardMaterial({ color: 0x3a3f4a, roughness: 0.4, metalness: 0.8 });
    // Backdrop dengan tekstur canvas: gradasi ungu gelap + cincin lampu + logo.
    const c = document.createElement("canvas");
    c.width = 1024; c.height = 512;
    const g = c.getContext("2d")!;
    const grad = g.createLinearGradient(0, 0, 0, 512);
    grad.addColorStop(0, "#241239"); grad.addColorStop(0.6, "#160b28"); grad.addColorStop(1, "#0b0616");
    g.fillStyle = grad; g.fillRect(0, 0, 1024, 512);
    for (let i = 0; i < 26; i++) {
      g.beginPath();
      g.arc(512, 300, 60 + i * 16, 0, Math.PI * 2);
      g.strokeStyle = `rgba(255,${140 + (i % 5) * 20},60,${0.10 - i * 0.003})`;
      g.lineWidth = 5; g.stroke();
    }
    g.font = "900 92px system-ui, sans-serif";
    g.textAlign = "center";
    g.fillStyle = "rgba(255,190,90,0.85)";
    g.fillText("KEBUT HERO", 512, 128);
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    const backdrop = new THREE.Mesh(
      new THREE.PlaneGeometry(11.5, 3.7),
      new THREE.MeshBasicMaterial({ map: tex, transparent: true, opacity: 0.92 }),
    );
    backdrop.position.set(0, 0.45, -2.6);
    this.bandGroup.add(backdrop);
    // Lantai panggung: papan kayu di atas, muka depan tebal.
    const wc = document.createElement("canvas");
    wc.width = wc.height = 512;
    const w = wc.getContext("2d")!;
    for (let i = 0; i < 16; i++) {
      w.fillStyle = ["#4a3326", "#3d2a20", "#553a29"][i % 3]!;
      w.fillRect(i * 32, 0, 32, 512);
      w.fillStyle = "#1c120d";
      w.fillRect(i * 32, 0, 2, 512);
      w.fillRect(i * 32, (i * 137) % 512, 32, 2);
    }
    const wood = new THREE.CanvasTexture(wc);
    wood.colorSpace = THREE.SRGBColorSpace;
    const top = new THREE.MeshStandardMaterial({ map: wood, roughness: 0.55 });
    const sc = document.createElement("canvas");
    sc.width = 512; sc.height = 4;
    const s2 = sc.getContext("2d")!;
    for (let x = 0; x < 512; x++) {
      const v = 14 + Math.round(22 * Math.pow(Math.abs(Math.sin(x / 512 * Math.PI * 36)), 2));
      s2.fillStyle = `rgb(${v + 6},${v - 4},${v + 14})`;
      s2.fillRect(x, 0, 1, 4);
    }
    const cloth = new THREE.CanvasTexture(sc);
    cloth.colorSpace = THREE.SRGBColorSpace;
    const skirt = new THREE.MeshBasicMaterial({ map: cloth });
    const platform = new THREE.Mesh(new THREE.BoxGeometry(12, 1.35, 3.3), [dark, dark, top, dark, skirt, dark]);
    platform.position.set(0, -1.635, -0.95);
    const hall = new THREE.Mesh(new THREE.BoxGeometry(17, 9, 17),
      new THREE.MeshBasicMaterial({ color: 0x140c24, side: THREE.BackSide }));
    hall.position.set(0, -1.2 + 4.5, 5);
    const ground = new THREE.Mesh(new THREE.PlaneGeometry(17, 17),
      new THREE.MeshStandardMaterial({ color: 0x1b1426, roughness: 0.9 }));
    ground.rotation.x = -Math.PI / 2;
    ground.position.set(0, -1.195, 5);
    this.scene.add(hall, ground);
    [-7, -4.6, 4.6, 7].forEach((x, i) => {
      const neon = new THREE.Mesh(new THREE.PlaneGeometry(0.12, 3.4),
        new THREE.MeshBasicMaterial({ color: i % 2 ? 0x37c8ff : 0xff4fa0 }));
      neon.position.set(x, 1, -3.4);
      this.scene.add(neon);
    });
    this.bandGroup.add(platform);
    const lip = new THREE.Mesh(new THREE.BoxGeometry(12, 0.05, 0.06),
      new THREE.MeshBasicMaterial({ color: 0xffb340 }));
    lip.position.set(0, -0.96, 0.71);
    this.bandGroup.add(lip);
    const shadow = new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.55, depthWrite: false });
    for (const m of MEMBERS) {
      const feet = m.y - 0.95 * m.scale;
      const h = feet + 0.96;
      if (h > 0.05) {
        const riser = new THREE.Mesh(new THREE.BoxGeometry(1.45, h, 1.1), [dark, dark, top, dark, dark, dark]);
        riser.position.set(m.x, -0.96 + h / 2, m.z + 0.15);
        this.bandGroup.add(riser);
      }
      const blob = new THREE.Mesh(new THREE.CircleGeometry(0.48, 32), shadow);
      blob.rotation.x = -Math.PI / 2;
      blob.scale.y = 0.6;
      blob.position.set(m.x, Math.max(feet, -0.96) + 0.006, m.z + 0.1);
      this.bandGroup.add(blob);
      const pool = new THREE.Mesh(new THREE.RingGeometry(0.46, 0.72, 40),
        new THREE.MeshBasicMaterial({ color: m.tint, transparent: true, opacity: 0.22, blending: THREE.AdditiveBlending, depthWrite: false }));
      pool.rotation.copy(blob.rotation);
      pool.scale.copy(blob.scale);
      pool.position.copy(blob.position);
      this.bandGroup.add(pool);
    }
    // Truss: dua batang horizontal + tiang sisi + palang silang.
    const truss = new THREE.Group();
    for (const y of [1.98, 1.76]) {
      const bar = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.035, 8.8, 8), metal);
      bar.rotation.z = Math.PI / 2;
      bar.position.set(0, y, -1.5);
      truss.add(bar);
    }
    for (let i = 0; i <= 10; i++) {
      const x = -4.4 + i * 0.88;
      const rung = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.02, 0.34, 6), metal);
      rung.position.set(x, 1.87, -1.5);
      rung.rotation.z = i % 2 ? 0.6 : -0.6;
      truss.add(rung);
    }
    for (const dir of [-1, 1]) {
      const post = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.045, 3.2, 8), metal);
      post.position.set(dir * 4.4, 0.35, -1.5);
      truss.add(post);
    }
    this.bandGroup.add(truss);
    // Lampu: kotak + bola menyala + kerucut cahaya transparan.
    const lampColors = [0xffb340, 0xff5e3a, 0xff8ce8, 0x37e08b, 0xffd76a, 0xff4757, 0x57c8ff, 0xffb340];
    for (let i = 0; i < 8; i++) {
      const x = -3.85 + i * 1.1;
      const boxLamp = new THREE.Mesh(new THREE.BoxGeometry(0.20, 0.24, 0.24), dark);
      boxLamp.position.set(x, 1.62, -1.5);
      this.bandGroup.add(boxLamp);
      const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.075, 12, 10),
        new THREE.MeshBasicMaterial({ color: lampColors[i] }));
      bulb.position.set(x, 1.54, -1.42);
      this.bandGroup.add(bulb);
      const cone = new THREE.Mesh(
        new THREE.ConeGeometry(0.85, 3.1, 20, 1, true),
        new THREE.MeshBasicMaterial({
          color: lampColors[i], transparent: true, opacity: 0.10,
          blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide,
        }),
      );
      cone.position.set(x, 0.05, -1.25);
      this.bandGroup.add(cone);
      this.lamps.push({ cone, bulb, phase: i / 8 });
    }
    // Speaker: menara simetris menapak di lantai + monitor di bibir panggung.
    const cabMat = new THREE.MeshStandardMaterial({ color: 0x15121c, roughness: 0.8 });
    const driver = new THREE.MeshStandardMaterial({ color: 0x2f2a3a, roughness: 0.6 });
    const cabinet = (x: number, y: number, z: number, w: number, h: number, n: number): THREE.Group => {
      const g = new THREE.Group();
      g.add(new THREE.Mesh(new THREE.BoxGeometry(w, h, 0.55), cabMat));
      for (let i = 0; i < n; i++) {
        const r = Math.min(h * 0.38, (w / n) * 0.38);
        const dx = (i - (n - 1) / 2) * (w / n);
        const face = new THREE.Mesh(new THREE.CircleGeometry(r, 24), driver);
        face.position.set(dx, 0, 0.28);
        const ring = new THREE.Mesh(new THREE.TorusGeometry(r, 0.018, 6, 24), metal);
        ring.position.copy(face.position);
        g.add(face, ring);
      }
      g.position.set(x, y, z);
      this.bandGroup.add(g);
      return g;
    };
    for (const dir of [-1, 1]) {
      const x = dir * 4.15;
      cabinet(x, -0.57, -0.7, 1.2, 0.78, 2);
      cabinet(x, 0.13, -0.7, 1.0, 0.6, 2);
      cabinet(x, 0.74, -0.7, 0.9, 0.6, 2);
      cabinet(x, 1.3, -0.7, 0.8, 0.5, 2);
      cabinet(dir * 1.0, -0.84, 0.45, 0.55, 0.24, 1).rotation.x = -0.45;
    }
    // Kabut tipis: sprite lembut melayang di lantai panggung.
    const fc = document.createElement("canvas");
    fc.width = fc.height = 128;
    const fg = fc.getContext("2d")!;
    const fgrad = fg.createRadialGradient(64, 64, 4, 64, 64, 62);
    fgrad.addColorStop(0, "rgba(220,210,255,0.55)");
    fgrad.addColorStop(1, "rgba(220,210,255,0)");
    fg.fillStyle = fgrad; fg.fillRect(0, 0, 128, 128);
    const ftex = new THREE.CanvasTexture(fc);
    for (let i = 0; i < 6; i++) {
      const sp = new THREE.Sprite(new THREE.SpriteMaterial({
        map: ftex, transparent: true, opacity: 0.16, depthWrite: false,
      }));
      sp.position.set(-3.4 + i * 1.35, -0.82 + (i % 2) * 0.14, -0.2 + (i % 3) * 0.3);
      sp.scale.set(2.4, 0.85, 1);
      this.bandGroup.add(sp);
      this.fog.push(sp);
    }
  }

  private direct(s: Band3DState, dt: number): void {
    const phase = ((s.beatPhase % 1) + 1) % 1;
    if (!s.playing && !s.paused) { this.beats = 0; this.cut = 0; this.shotAge = 0; }
    else if (s.playing && !s.paused) {
      this.shotAge += dt;
      if (phase < this.lastPhase - 0.5 && ++this.beats % 8 === 0) { this.cut++; this.shotAge = 0; }
    }
    this.lastPhase = phase;
    const [px, py, pz, lx, ly, lz] = SHOTS[this.cut % SHOTS.length]!;
    // Dorongan maju sangat pelan selama satu sorotan, tidak pernah meluncur antar sorotan.
    const k = Math.min(this.shotAge, 6) * 0.008;
    this.camera.position.set(px + (lx - px) * k, py + (ly - py) * k, pz + (lz - pz) * k);
    this.camera.lookAt(lx, ly, lz);
  }

  private resize(): void {
    if (!this.renderer) return;
    const w = Math.max(2, this.canvas.clientWidth);
    const h = Math.max(2, this.canvas.clientHeight);
    const dpr = Math.min(window.devicePixelRatio || 1, 1.6);
    this.renderer.setPixelRatio(dpr);
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.fov = this.camera.aspect < 1.4 ? 50 : 38;
    this.camera.updateProjectionMatrix();
  }

  private normalize(model: THREE.Object3D, scale: number): void {
    const box = new THREE.Box3().setFromObject(model);
    const size = box.getSize(new THREE.Vector3());
    const center = box.getCenter(new THREE.Vector3());
    const s = (1.8 / Math.max(0.001, size.y)) * scale;
    model.scale.setScalar(s);
    model.position.set(-center.x * s, -box.min.y * s - 0.95 * scale, -center.z * s);
  }

  private async load(): Promise<void> {
    const loader = new GLTFLoader();
    loader.setMeshoptDecoder(MeshoptDecoder);
    await Promise.all(MEMBERS.map(async (cfg, idx) => {
      try {
        const gltf = await loader.loadAsync(`/models/${cfg.file}`);
        const model = gltf.scene;
        this.normalize(model, cfg.scale);
        model.traverse((o) => {
          const mesh = o as THREE.Mesh;
          if (mesh.isMesh) {
            mesh.frustumCulled = false;
          }
        });
        const wrap = new THREE.Group();
        wrap.add(model);
        wrap.position.set(cfg.x, cfg.y, cfg.z);
        wrap.rotation.y = cfg.rotY;
        this.addProp(wrap, cfg.prop, cfg.scale);
        this.bandGroup.add(wrap);
        const clip = gltf.animations.find((a) => a.duration > 0.1) ?? gltf.animations[0];
        if (!clip) throw new Error("tanpa animasi");
        const life = new Performer(wrap, model, cfg.prop, idx, LOOKS[idx]!);
        const mixer = new THREE.AnimationMixer(model);
        const action = mixer.clipAction(clip);
        action.setLoop(THREE.LoopRepeat, Infinity);
        action.time = clip.duration * ((idx * 0.37) % 1);
        action.play();
        this.members.push({ mixer, action, life });
        this.loadedCount++;
      } catch {
        // Satu anggota gagal tidak menjatuhkan band lain.
      }
    }));
    await this.loadCrowd(loader);
    this.ready = this.members.length > 0;
    this.failed = !this.ready;
    if (this.ready) this.canvas.classList.add("ready");
    else this.canvas.style.display = "none";
  }

  private async loadCrowd(loader: GLTFLoader): Promise<void> {
    // Tiga baris di kiri/kanan papan; baris depan menutupi kaki baris belakang.
    const spots: Array<{ x: number; y: number; z: number; s: number; row: number }> = [];
    const rows = [
      { n: 7, from: 1.1, step: 0.52, z: 1.0, s: 0.6 },
      { n: 6, from: 1.5, step: 0.52, z: 1.8, s: 0.65 },
      { n: 5, from: 1.8, step: 0.52, z: 2.6, s: 0.72 },
    ];
    rows.forEach((r, row) => {
      for (const dir of [-1, 1]) {
        for (let i = 0; i < r.n; i++) {
          spots.push({ x: dir * (r.from + i * r.step), y: -1.2 + 0.95 * r.s, z: r.z + ((i * 7) % 3) * 0.2, s: r.s, row });
        }
      }
    });
    const sources = await Promise.all(CROWD_FILES.map(async (f) => {
      try { return await loader.loadAsync(`/models/${f}`); } catch { return null; }
    }));
    const valid = sources.filter((g): g is NonNullable<typeof g> => !!g);
    if (!valid.length) return;
    const silhouettes = [0x49346e, 0x302250, 0x1a1130].map((color) => new THREE.MeshBasicMaterial({ color }));
    spots.forEach((spot, i) => {
      const src = valid[i % valid.length]!;
      const clip = src.animations.find((a) => a.duration > 0.1) ?? src.animations[0];
      if (!clip) return;
      const model = cloneSkeleton(src.scene);
      this.normalize(model, spot.s);
      model.traverse((o) => {
        const mesh = o as THREE.Mesh;
        if (mesh.isMesh) { mesh.frustumCulled = false; mesh.material = silhouettes[spot.row]!; }
      });
      const wrap = new THREE.Group();
      wrap.add(model);
      wrap.position.set(spot.x, spot.y, spot.z);
      wrap.rotation.y = Math.sin(i * 12.9898) * 0.35;
      this.scene.add(wrap);
      const mixer = new THREE.AnimationMixer(model);
      const action = mixer.clipAction(clip);
      action.setLoop(THREE.LoopRepeat, Infinity);
      action.time = clip.duration * ((i * 0.61803) % 1);
      action.play();
      this.crowd.push({
        wrap, mixer, action, baseY: spot.y,
        ph: (i * 0.61803) % 1, speed: 0.85 + ((i * 37) % 10) / 28,
      });
      this.crowdCount++;
    });
  }

  private addProp(wrap: THREE.Group, prop: string, scale: number): void {
    const dark = new THREE.MeshStandardMaterial({ color: 0x1c1626, roughness: 0.5, metalness: 0.3 });
    const y0 = -0.95 * scale;
    if (prop === "guitar") {
      wrap.add(this.gear.guitar());
    } else if (prop === "drums") {
      wrap.add(this.gear.kit(y0));
    } else if (prop === "piano") {
      const p = new THREE.Group();
      const bodyP = new THREE.Mesh(new THREE.BoxGeometry(1.15, 0.14, 0.42), dark);
      bodyP.position.set(0, y0 + 0.78, 0.42);
      const keys = new THREE.Mesh(new THREE.BoxGeometry(1.05, 0.03, 0.20),
        new THREE.MeshStandardMaterial({ color: 0xf2ead8, roughness: 0.6 }));
      keys.position.set(0, y0 + 0.86, 0.50);
      p.add(bodyP, keys);
      for (const dx of [-0.5, 0.5]) {
        const leg = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.72, 0.05), dark);
        leg.position.set(dx, y0 + 0.36, 0.42);
        p.add(leg);
      }
      wrap.add(p);
    } else if (prop === "mic") {
      const m = new THREE.Group();
      const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.016, 0.016, 1.42, 6), dark);
      pole.position.set(0.22, y0 + 0.71, 0.34);
      pole.rotation.z = 0.10;
      const mic = new THREE.Mesh(new THREE.SphereGeometry(0.055, 12, 10), dark);
      mic.position.set(0.15, y0 + 1.44, 0.34);
      const base = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.18, 0.03, 16), dark);
      base.position.set(0.29, y0 + 0.015, 0.34);
      m.add(pole, mic, base);
      wrap.add(m);
    }
  }

  render(s: Band3DState): void {
    if (!this.renderer) return;
    const show = s.visible && this.ready;
    this.canvas.classList.toggle("show", show);
    if (!show) { this.lastNow = s.now; return; }
    const dt = Math.min(0.1, Math.max(0, (s.now - this.lastNow) / 1000));
    this.lastNow = s.now;
    const missAge = s.now - s.missAt;
    const targetEnergy =
      missAge < 1600 ? 0.12
      : s.combo >= 25 ? 1 : s.combo >= 10 ? 0.7 : s.playing ? 0.45 : 0.3;
    this.energy += (targetEnergy - this.energy) * Math.min(1, dt * 2.5);
    const target = s.paused ? 0
      : s.bpm && s.bpm > 0 ? Math.min(1.5, Math.max(0.6, s.bpm / 115)) : 1;
    this.timeScale += (target - this.timeScale) * Math.min(1, dt * 3);
    for (const m of this.members) {
      m.action.timeScale = this.timeScale;
      m.life.restore();
      if (dt > 0) m.mixer.update(dt);
      m.life.update(s.now, s.beatPhase, this.energy, s.paused || s.reducedMotion);
    }
    const e = this.energy;
    for (const c of this.crowd) {
      c.action.timeScale = s.paused ? 0
        : this.timeScale * c.speed * (0.3 + 0.9 * e);
      if (dt > 0) c.mixer.update(dt);
      c.wrap.position.y = c.baseY + Math.abs(Math.sin((s.beatPhase + c.ph) * Math.PI)) * 0.07 * e;
    }
    // Lampu truss berayun + berdenyut mengikuti beat; mode Ringan
    // kerucut cahaya dimatikan separuh dan kabut disembunyikan.
    for (let i = 0; i < this.lamps.length; i++) {
      const lamp = this.lamps[i]!;
      const sway = Math.sin((s.beatPhase * 0.5 + lamp.phase) * Math.PI * 2);
      lamp.cone.rotation.z = sway * 0.38;
      lamp.cone.position.x = -3.85 + i * 1.1 + sway * 0.55;
      const pulse = 0.65 + 0.35 * Math.pow(1 - ((s.beatPhase + lamp.phase) % 1), 2);
      (lamp.cone.material as THREE.MeshBasicMaterial).opacity =
        (s.fxLight && i % 2 === 1) ? 0 : 0.10 * pulse * (0.5 + this.energy * 0.7);
      lamp.bulb.scale.setScalar(0.85 + 0.3 * pulse * this.energy);
    }
    for (let i = 0; i < this.fog.length; i++) {
      const sp = this.fog[i]!;
      sp.visible = !s.fxLight;
      if (!s.fxLight) sp.position.x += Math.sin(s.now / 4200 + i * 1.7) * dt * 0.14;
    }
    this.direct(s, dt);
    this.renderer.render(this.scene, this.camera);
  }
}

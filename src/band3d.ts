import { mural, grille, ampFace, infrastructure, flare, shadowMap } from "./venue";
import { styleArtist } from "./tour";
import { wardrobe } from "./wardrobe";
import * as THREE from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { MeshoptDecoder } from "three/examples/jsm/libs/meshopt_decoder.module.js";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";
import { makeInstruments } from "./instruments";
import { Performer } from "./bandLife";
import { Audience, type PerformerMesh } from "./audience";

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
  phase: number;
}

// Five pre-skinned tour assets. The stage center stays clear for the highway.
const MEMBERS = [
  {
    file: "tour-drummer.glb",
    x: -2.75,
    y: 0.42,
    z: -1.15,
    scale: 0.92,
    rotY: 0.22,
    tint: 0x9fd8b4,
    prop: "drums",
  },
  { file: "tour-lead.glb", x: -1.47, y: 0, z: -0.35, scale: 1, rotY: 0.47, tint: 0xffd9a0, prop: "guitar" },
  { file: "tour-singer.glb", x: 0, y: 0.18, z: -0.95, scale: 1.04, rotY: 0, tint: 0xffe3e3, prop: "mic" },
  { file: "tour-keys.glb", x: 1.62, y: 0, z: -0.35, scale: 1, rotY: -0.14, tint: 0xd9c8ff, prop: "piano" },
  { file: "tour-bass.glb", x: 2.97, y: 0, z: 0.15, scale: 1, rotY: -0.12, tint: 0xffffff, prop: "guitar" },
] as const;

// [posisi kamera x,y,z, titik pandang x,y,z]. Subjek close-up sengaja di
// samping titik pandang supaya tidak ketutup highway.
const SHOTS: Array<[number, number, number, number, number, number]> = [
  [0, 1.26, 8.22, 0, 0.11, 0], // lebar
  [-1.98, 0.48, 2.82, -0.44, 0.72, -0.3], // gitaris, dari bawah
  [-0.2, 1.5, 2.3, -1.6, 0.6, -1.0], // drummer, dari samping
  [-5.2, 2.6, 5.8, 0, 0, 0], // venue dari kiri atas
  [1.9, 0.8, 2.5, 0.9, 0.75, -0.8], // vokalis
  [0, 1.26, 8.22, 0, 0.11, 0],
  [0.1, 1.5, 2.8, 0.5, 0.55, -0.3], // keyboard
  [1.0, 0.53, 3.25, 2.02, 0.78, -0.03], // bassis
  [5.2, 2.6, 5.8, 0, 0, 0], // venue dari kanan atas
];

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
  private audience = new Audience();
  private lamps: Array<{ cone: THREE.Mesh; bulb: THREE.Mesh; phase: number }> = [];
  private fog: THREE.Sprite[] = [];
  private showTime = 0;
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

    const hemi = new THREE.HemisphereLight(0xded9ff, 0x442455, 1.02);
    this.scene.add(hemi);
    const key = new THREE.DirectionalLight(0xffd1ac, 2.1);
    key.position.set(2.4, 3.6, 4);
    this.scene.add(key);
    const rim = new THREE.DirectionalLight(0x429aff, 4.7);
    rim.position.set(-3, 1.8, -2);
    this.scene.add(rim);
    const edge = new THREE.DirectionalLight(0xff304d, 4.5);
    edge.position.set(3, 2, -3);
    this.scene.add(edge);
    for (const side of [-1, 1]) {
      const spot = new THREE.SpotLight(side < 0 ? 0xff5336 : 0x814cff, 7, 6, 0.57, 0.81, 1.6);
      spot.position.set(side * 2.75, 2.4, 1.03);
      spot.target.position.set(side * 1.93, -0.58, -0.32);
      this.bandGroup.add(spot, spot.target);
    }
    this.makeStageSet();
    this.resize();
    window.addEventListener("resize", () => this.resize());
    void this.load();
  }

  // Set studio konser dari geometri three.js sendiri (tanpa aset luar):
  // backdrop gradasi + logo, lantai panggung, truss + 8 lampu warna
  // bergerak mengikuti tempo, speaker stack kiri/kanan, kabut tipis.
  private makeStageSet(): void {
    const dark = new THREE.MeshStandardMaterial({ color: 0x15111c, roughness: 0.7, metalness: 0.25 });
    const metal = new THREE.MeshStandardMaterial({ color: 0x9b96ab, roughness: 0.4, metalness: 0.8 });
    infrastructure(this.bandGroup, metal);
    const tex = mural();
    const backdrop = new THREE.Mesh(
      new THREE.PlaneGeometry(12, 4.18),
      new THREE.MeshBasicMaterial({ map: tex, transparent: true, opacity: 0.92 }),
    );
    backdrop.position.set(0, 0.26, -2.6);
    this.bandGroup.add(backdrop);
    // Lantai panggung: papan kayu di atas, muka depan tebal.
    const wc = document.createElement("canvas");
    wc.width = wc.height = 512;
    const w = wc.getContext("2d")!;
    for (let i = 0; i < 16; i++) {
      w.fillStyle = ["#1f1d2c", "#1a1924", "#24202a"][i % 3]!;
      w.fillRect(i * 32, 0, 32, 512);
      w.fillStyle = "#0a0912";
      w.fillRect(i * 32, 0, 2, 512);
      w.fillRect(i * 32, (i * 137) % 512, 32, 2);
    }
    w.fillStyle = "#b1bfe51c";
    for (let i = 0; i < 7000; i++) w.fillRect((i * 71.22) % 512, (i * 4.3337) % 512, 0.45, 2 + (i % 9));
    const wood = new THREE.CanvasTexture(wc);
    wood.colorSpace = THREE.SRGBColorSpace;
    const top = new THREE.MeshStandardMaterial({
      map: wood,
      bumpMap: wood,
      bumpScale: 0.014,
      roughness: 0.39,
      metalness: 0.23,
    });
    const sc = document.createElement("canvas");
    sc.width = 512;
    sc.height = 4;
    const s2 = sc.getContext("2d")!;
    for (let x = 0; x < 512; x++) {
      const v = 14 + Math.round(22 * Math.pow(Math.abs(Math.sin((x / 512) * Math.PI * 36)), 2));
      s2.fillStyle = `rgb(${v + 6},${v - 4},${v + 14})`;
      s2.fillRect(x, 0, 1, 4);
    }
    const cloth = new THREE.CanvasTexture(sc);
    cloth.colorSpace = THREE.SRGBColorSpace;
    const skirt = new THREE.MeshBasicMaterial({ map: cloth });
    const platform = new THREE.Mesh(new THREE.BoxGeometry(12, 1.35, 3.3), [
      dark,
      dark,
      top,
      dark,
      skirt,
      dark,
    ]);
    platform.position.set(0, -1.635, -0.95);
    const hall = new THREE.Mesh(
      new THREE.BoxGeometry(17, 9, 17),
      new THREE.MeshBasicMaterial({ color: 0x140c24, side: THREE.BackSide }),
    );
    hall.position.set(0, -1.2 + 4.5, 5);
    const ground = new THREE.Mesh(
      new THREE.PlaneGeometry(17, 17),
      new THREE.MeshStandardMaterial({ color: 0x1b1426, roughness: 0.9 }),
    );
    ground.rotation.x = -Math.PI / 2;
    ground.position.set(0, -1.195, 5);
    this.scene.add(hall, ground);
    [-7, -4.6, 4.6, 7].forEach((x, i) => {
      const neon = new THREE.Mesh(
        new THREE.PlaneGeometry(0.12, 3.4),
        new THREE.MeshBasicMaterial({ color: i % 2 ? 0x37c8ff : 0xff4fa0 }),
      );
      neon.position.set(x, 1, -3.4);
      this.scene.add(neon);
    });
    this.bandGroup.add(platform);
    const lip = new THREE.Mesh(
      new THREE.BoxGeometry(12, 0.05, 0.06),
      new THREE.MeshBasicMaterial({ color: 0x873054 }),
    );
    lip.position.set(0, -0.96, 0.71);
    this.bandGroup.add(lip);
    const shadow = new THREE.MeshBasicMaterial({
      map: shadowMap,
      color: 0x000000,
      transparent: true,
      opacity: 0.94,
      depthWrite: false,
    });
    for (const m of MEMBERS) {
      const feet = m.y - 0.95 * m.scale;
      const h = feet + 0.96;
      if (h > 0.05) {
        const riser = new THREE.Mesh(new THREE.BoxGeometry(1.45, h, 1.1), [
          dark,
          dark,
          top,
          dark,
          dark,
          dark,
        ]);
        riser.position.set(m.x, -0.96 + h / 2, m.z + 0.15);
        this.bandGroup.add(riser);
        const shade = new THREE.Mesh(new THREE.PlaneGeometry(2.55, 1.95), shadow);
        shade.rotation.x = -Math.PI / 2;
        shade.position.set(m.x, -0.948, m.z + 0.15);
        this.bandGroup.add(shade);
      }
      const blob = new THREE.Mesh(new THREE.CircleGeometry(0.71, 32), shadow);
      blob.rotation.x = -Math.PI / 2;
      blob.scale.y = 0.6;
      blob.position.set(m.x, Math.max(feet, -0.96) + 0.006, m.z + 0.1);
      this.bandGroup.add(blob);
      const pool = new THREE.Mesh(
        new THREE.CircleGeometry(0.91, 40),
        new THREE.MeshBasicMaterial({
          map: shadowMap,
          color: m.tint,
          transparent: true,
          opacity: 0.22,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
        }),
      );
      pool.rotation.copy(blob.rotation);
      pool.scale.copy(blob.scale);
      pool.position.copy(blob.position);
      pool.position.y -= 0.001;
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
    const lampColors = [0xff3254, 0xff611c, 0x573bff, 0xff2441, 0xff911e, 0x8142ff, 0x26beff, 0xff253e];
    for (let i = 0; i < 8; i++) {
      const x = -3.85 + i * 1.1;
      const boxLamp = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.24, 0.24), dark);
      boxLamp.position.set(x, 1.62, -1.5);
      this.bandGroup.add(boxLamp);
      const bulb = new THREE.Mesh(
        new THREE.SphereGeometry(0.075, 12, 10),
        new THREE.MeshBasicMaterial({ color: lampColors[i] }),
      );
      bulb.position.set(x, 1.54, -1.42);
      this.bandGroup.add(bulb);
      flare(bulb, lampColors[i]!, 1.26, 1.26, 1).position.z = 0.09;
      flare(bulb, 0xfff4d6, 0.23, 0.23, 1).position.z = 0.095;
      const cone = new THREE.Mesh(
        new THREE.ConeGeometry(0.61, 3.1, 20, 1, true),
        new THREE.MeshBasicMaterial({
          color: lampColors[i],
          transparent: true,
          opacity: 0.1,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
          side: THREE.DoubleSide,
        }),
      );
      cone.position.set(x, 0.05, -1.25);
      this.bandGroup.add(cone);
      this.lamps.push({ cone, bulb, phase: i / 8 });
    }

    const cabMat = new THREE.MeshStandardMaterial({ color: 0x14101a, roughness: 0.76 });
    const clothFront = new THREE.MeshStandardMaterial({ map: grille, roughness: 0.82 });
    const knobs = new THREE.MeshStandardMaterial({ map: ampFace });
    const cabinet = (x: number, y: number, z: number, w: number, h: number, angle: number, amp = false) => {
      const box = new THREE.Mesh(new THREE.BoxGeometry(w, h, 0.45), [
        cabMat,
        cabMat,
        cabMat,
        cabMat,
        amp ? knobs : clothFront,
        cabMat,
      ]);
      box.position.set(x, y, z);
      box.rotation.y = angle;
      this.bandGroup.add(box);
      return box;
    };
    for (const d of [-1, 1]) {
      for (let i = 0; i < (d === 1 ? 3 : 4); i++)
        cabinet(d * 4.41, -0.64 + i * 0.64, -0.66, 1.26, 0.64, -d * 0.34);
      cabinet(d * 4.41, d === 1 ? 1.12 : 1.76, -0.66, 1.18, 0.32, -d * 0.34, true);
      cabinet(d * 1.21, -0.81, 0.42, 0.67, 0.31, -d * 0.2).rotation.x = -0.42;
      const x = d === 1 ? 2.36 : -1.8;
      cabinet(x, -0.67, -1.68, 1.12, 0.58, -d * 0.23);
      cabinet(x, -0.23, -1.68, 1.04, 0.29, -d * 0.23, true);
    }
    // Kabut tipis: sprite lembut melayang di lantai panggung.
    const fc = document.createElement("canvas");
    fc.width = fc.height = 128;
    const fg = fc.getContext("2d")!;
    const fgrad = fg.createRadialGradient(64, 64, 4, 64, 64, 62);
    fgrad.addColorStop(0, "rgba(220,210,255,0.55)");
    fgrad.addColorStop(1, "rgba(220,210,255,0)");
    fg.fillStyle = fgrad;
    fg.fillRect(0, 0, 128, 128);
    const ftex = new THREE.CanvasTexture(fc);
    for (let i = 0; i < 6; i++) {
      const sp = new THREE.Sprite(
        new THREE.SpriteMaterial({
          map: ftex,
          transparent: true,
          opacity: 0.32,
          depthWrite: false,
        }),
      );
      sp.position.set(-3.4 + i * 1.35, -0.82 + (i % 2) * 0.14, -0.2 + (i % 3) * 0.3);
      sp.scale.set(2.4, 0.85, 1);
      this.bandGroup.add(sp);
      this.fog.push(sp);
    }
  }

  private direct(s: Band3DState, dt: number): void {
    const phase = ((s.beatPhase % 1) + 1) % 1;
    if (!s.playing && !s.paused) {
      this.beats = 0;
      this.cut = 0;
      this.shotAge = 0;
    } else if (s.playing && !s.paused) {
      this.shotAge += dt;
      if (phase < this.lastPhase - 0.5 && ++this.beats % 8 === 0) {
        this.cut++;
        this.shotAge = 0;
      }
    }
    this.lastPhase = phase;
    const [px, py, pz, lx, ly, lz] = SHOTS[s.reducedMotion ? 0 : this.cut % SHOTS.length]!;
    // Dorongan maju sangat pelan selama satu sorotan, tidak pernah meluncur antar sorotan.
    const k = s.reducedMotion ? 0 : Math.min(this.shotAge, 6) * 0.008;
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

  private async load(): Promise<void> {
    const performers = new Map<number, PerformerMesh>();
    const loader = new GLTFLoader();
    loader.setMeshoptDecoder(MeshoptDecoder);
    await Promise.all(
      MEMBERS.map(async (cfg, idx) => {
        try {
          const gltf = await loader.loadAsync(`/models/${cfg.file}`);
          const model = gltf.scene;
          const artist = model.getObjectByName("Performer") as THREE.SkinnedMesh<
            THREE.BufferGeometry,
            THREE.MeshStandardMaterial
          >;
          const [scale, x, y, z] = artist.userData.placement;
          model.position.set(x, y, z);
          model.scale.setScalar(scale);

          model.traverse((o) => {
            const mesh = o as THREE.Mesh;
            if (mesh.isMesh) {
              mesh.frustumCulled = false;
            }
          });
          const wrap = new THREE.Group();
          wrap.add(model);
          styleArtist(artist, idx);
          performers.set(idx, artist);
          wardrobe(artist, idx);
          wrap.position.set(cfg.x, cfg.y, cfg.z);
          wrap.rotation.y = cfg.rotY;
          this.addProp(wrap, cfg.prop, cfg.scale, idx === 4);
          this.bandGroup.add(wrap);
          const clip = gltf.animations.find((a) => a.duration > 0.1) ?? gltf.animations[0];
          if (!clip) throw new Error("tanpa animasi");
          const life = new Performer(wrap, model, cfg.prop, idx);
          const mixer = new THREE.AnimationMixer(model);
          const action = mixer.clipAction(clip);
          action.setLoop(THREE.LoopRepeat, Infinity);
          action.time = clip.duration * ((idx * 0.37) % 1);
          action.play();
          this.members.push({ mixer, action, life, phase: idx });
          this.loadedCount++;
        } catch (error) {
          console.warn(cfg.file, error);
          // Satu anggota gagal tidak menjatuhkan band lain.
        }
      }),
    );
    await this.audience
      .load(
        this.scene,
        loader,
        performers,
        this.lamps.map((l) => l.bulb),
      )
      .catch((err) => console.error("Crowd load", err));
    this.crowdCount = this.audience.count;
    this.ready = this.members.length > 0;
    this.failed = !this.ready;
    if (this.ready) this.canvas.classList.add("ready");
    else this.canvas.style.display = "none";
  }

  private addProp(wrap: THREE.Group, prop: string, scale: number, bass: boolean): void {
    const dark = new THREE.MeshStandardMaterial({ color: 0x1c1626, roughness: 0.5, metalness: 0.3 });
    const y0 = -0.95 * scale;
    if (prop === "guitar") {
      wrap.add(this.gear.guitar(bass));
    } else if (prop === "drums") {
      wrap.add(this.gear.kit(y0));
    } else if (prop === "piano") {
      const p = new THREE.Group();
      const bodyP = new THREE.Mesh(new THREE.BoxGeometry(1.15, 0.14, 0.42), dark);
      bodyP.position.set(0, y0 + 0.78, 0.42);
      const keys = new THREE.Mesh(
        new THREE.BoxGeometry(1.05, 0.03, 0.2),
        new THREE.MeshStandardMaterial({ color: 0xf2ead8, roughness: 0.6 }),
      );
      keys.position.set(0, y0 + 0.86, 0.5);
      p.add(bodyP, keys);
      const blacks = new THREE.InstancedMesh(new THREE.BoxGeometry(0.022, 0.026, 0.124), dark, 25);
      let n = 0;
      for (let i = 1; i < 35; i++) {
        if (i % 7 === 0 || i % 7 === 3) continue;
        blacks.setMatrixAt(n++, new THREE.Matrix4().makeTranslation(-0.525 + i * 0.03, y0 + 0.886, 0.471));
      }
      p.add(blacks);
      const controls = new THREE.InstancedMesh(
        new THREE.BoxGeometry(0.018, 0.013, 0.009),
        new THREE.MeshBasicMaterial({ color: 0x28d5fc }),
        12,
      );
      for (let i = 0; i < 12; i++)
        controls.setMatrixAt(i, new THREE.Matrix4().makeTranslation(-0.52 + i * 0.033, y0 + 0.79, 0.634));
      p.add(controls);
      const seat = new THREE.Mesh(new THREE.BoxGeometry(0.49, 0.09, 0.33), dark);
      seat.position.set(0, y0 + 0.48, -0.05);
      p.add(seat);
      const seatBase = new THREE.Mesh(new THREE.CylinderGeometry(0.043, 0.088, 0.465, 10), dark);
      seatBase.position.set(0, y0 + 0.225, -0.05);
      p.add(seatBase);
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
      pole.rotation.z = 0.1;
      const base = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.18, 0.03, 16), dark);
      base.position.set(0.29, y0 + 0.015, 0.34);
      m.add(pole, base);
      m.position.x = 0.36;
      wrap.add(m);
    }
  }

  render(s: Band3DState): void {
    if (!this.renderer) return;
    const show = s.visible && this.ready;
    this.canvas.classList.toggle("show", show);
    if (!show) {
      this.lastNow = s.now;
      return;
    }
    const dt = Math.min(0.1, Math.max(0, (s.now - this.lastNow) / 1000));
    this.lastNow = s.now;
    if (!s.paused) this.showTime += dt;
    const missAge = s.now - s.missAt;
    const targetEnergy =
      missAge < 1600 ? 0.12 : s.combo >= 25 ? 1 : s.combo >= 10 ? 0.7 : s.playing ? 0.45 : 0.3;
    this.energy += (targetEnergy - this.energy) * Math.min(1, dt * 2.5);
    const target = s.bpm && s.bpm > 0 ? Math.min(1.5, Math.max(0.6, s.bpm / 115)) : 1;
    this.timeScale += (target - this.timeScale) * Math.min(1, dt * 3);
    for (const m of this.members) {
      m.action.timeScale =
        this.timeScale * (s.playing ? 1 : 0.49) * (1 + 0.042 * Math.sin(this.showTime * 0.94 + m.phase));
      if (s.paused) continue;
      m.life.restore();
      if (dt > 0) m.mixer.update(dt);
      m.life.update(this.showTime * 1000, s.beatPhase, this.energy, s.reducedMotion, s.playing);
    }
    // Lampu truss berayun + berdenyut mengikuti beat; mode Ringan
    // kerucut cahaya dimatikan separuh dan kabut disembunyikan.
    for (let i = 0; i < this.lamps.length; i++) {
      const lamp = this.lamps[i]!;
      const sway = Math.sin((s.reducedMotion ? 0 : this.showTime * 0.19 + lamp.phase) * Math.PI * 2);
      lamp.cone.rotation.z = sway * 0.38;
      lamp.cone.position.x = -3.85 + i * 1.1 + sway * 0.55;
      const pulse = 0.65 + 0.35 * Math.pow(1 - ((s.beatPhase + lamp.phase) % 1), 2);
      (lamp.cone.material as THREE.MeshBasicMaterial).opacity =
        s.fxLight && i % 2 === 1 ? 0 : 0.18 * pulse * (0.5 + this.energy * 0.7);
      lamp.bulb.scale.setScalar(0.85 + 0.3 * pulse * this.energy);
    }
    for (let i = 0; i < this.fog.length; i++) {
      const sp = this.fog[i]!;
      sp.visible = !s.fxLight;
      if (!s.fxLight && !s.paused && !s.reducedMotion)
        sp.position.x += Math.sin(s.now / 4200 + i * 1.7) * dt * 0.14;
    }
    this.direct(s, dt);
    this.audience.update(this.camera, s, dt, this.timeScale, this.energy);
    this.renderer.render(this.scene, this.camera);
  }
}

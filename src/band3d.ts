import type { GuitarCue } from "./guitarHands";
import { buildHall } from "./hall";
import { backline } from "./backline";
import { infrastructure, flare, shadowMap } from "./venue";
import { styleArtist } from "./tour";
import { castLoader } from "./cast";
import * as THREE from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { MeshoptDecoder } from "three/examples/jsm/libs/meshopt_decoder.module.js";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";
import { makeInstruments } from "./instruments";
import { Performer } from "./bandLife";
import { Audience, type PerformerMesh } from "./audience";

export interface Band3DState {
  now: number;
  performanceTime: number;
  bpm: number | null;
  beatPhase: number;
  combo: number;
  missAt: number;
  playing: boolean;
  paused: boolean;
  visible: boolean;
  reducedMotion: boolean;
  fxLight: boolean;
  demo?: boolean;
  intensity?: number;
  guitarCue?: GuitarCue;
  star?: boolean;
  solo?: boolean;
  bassCue?: GuitarCue;
}

interface Member {
  mixer: THREE.AnimationMixer;
  action: THREE.AnimationAction;
  overlap: THREE.AnimationAction;
  life: Performer;
  phase: number;
}

// Legacy mesh metadata supplies audience variants and stage scale.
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
// Gaya GH3: gitaris jadi pusat, sesekali close-up personel lain. Subjek digeser
// dari titik pandang supaya tidak ketutup highway.
const SHOTS: Array<[number, number, number, number, number, number]> = [
  [0, 1.26, 8.22, 0, 0.11, 0], // 0 seluruh panggung
  [-1.5, 0.7, 3.2, -0.75, 0.25, -0.35], // 1 gitaris dekat
  [-2.2, 1.1, 4.2, -0.7, 0.2, -0.4], // 2 gitaris sedang
  [0.5, 0.8, 3.0, 0.2, 0.45, -0.95], // 3 vokalis
  [-2.0, 0.0, 2.9, -0.8, 0.4, -0.35], // 4 gitaris dari bawah
  [2.4, 0.8, 3.6, 2.1, 0.25, 0.15], // 5 bass
  [-2.4, 1.5, 3.4, -2.0, 0.6, -1.15], // 6 drum
];
const ORDER = [0, 1, 2, 3, 4, 0, 1, 5, 2, 6];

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
  private edgeLight = new THREE.DirectionalLight(0xff9759, 2.8);
  private lamps: Array<{ bulb: THREE.Mesh; phase: number }> = [];
  private fog: THREE.Sprite[] = [];
  private showTime = 0;
  private shadowTime = -1;
  private lastNow = 0;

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

    const hemi = new THREE.HemisphereLight(0xebd9cf, 0x211c28, 0.67);
    this.scene.add(hemi);
    const key = new THREE.DirectionalLight(0xffdbbb, 1.72);
    key.position.set(2.4, 3.6, 4);
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.autoUpdate = false;
    this.renderer.shadowMap.needsUpdate = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    key.castShadow = true;
    key.shadow.mapSize.set(1024, 1024);
    Object.assign(key.shadow.camera, { left: -4.4, right: 4.4, bottom: -2.2, top: 2.8, near: 0.3, far: 12 });
    key.shadow.camera.updateProjectionMatrix();
    key.shadow.normalBias = 0.009;
    key.shadow.bias = -0.00035;
    this.scene.fog = new THREE.FogExp2(0x171521, 0.037);
    this.scene.add(key);
    const rim = new THREE.DirectionalLight(0x80b7ea, 3.5);
    rim.position.set(-3, 1.8, -2);
    this.scene.add(rim);
    const edge = this.edgeLight;
    edge.position.set(3, 2, -3);
    this.scene.add(edge);
    for (const side of [-1, 1]) {
      const spot = new THREE.SpotLight(side < 0 ? 0xffae70 : 0x82baff, 10, 6, 0.57, 0.81, 1.6);
      spot.position.set(side * 2.75, 2.4, 1.03);
      spot.target.position.set(side * 1.93, -0.58, -0.32);
      this.bandGroup.add(spot, spot.target);
    }

    this.resize();
    window.addEventListener("resize", () => this.resize());
    void this.load();
  }

  // Assemble the venue around the playable stage.
  private makeStageSet(): void {
    const dark = new THREE.MeshStandardMaterial({ color: 0x15111c, roughness: 0.7, metalness: 0.25 });
    const metal = new THREE.MeshStandardMaterial({ color: 0x9b96ab, roughness: 0.4, metalness: 0.8 });
    buildHall(this.bandGroup);
    infrastructure(this.bandGroup, metal);
    backline(this.bandGroup);
    // Lantai panggung: papan kayu di atas, muka depan tebal.
    const wc = document.createElement("canvas");
    wc.width = wc.height = 512;
    const w = wc.getContext("2d")!;
    for (let i = 0; i < 16; i++) {
      w.fillStyle = ["#40352f", "#352c28", "#39312e"][i % 3]!;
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
      roughness: 0.63,
      metalness: 0.07,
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
      new THREE.MeshBasicMaterial({ color: 0x0b0c10, side: THREE.BackSide }),
    );
    hall.position.set(0, -1.2 + 4.5, 5);
    const ground = new THREE.Mesh(
      new THREE.PlaneGeometry(17, 17),
      new THREE.MeshStandardMaterial({ color: 0x181719, roughness: 0.9 }),
    );
    ground.rotation.x = -Math.PI / 2;
    ground.position.set(0, -1.195, 5);
    this.scene.add(hall, ground);
    platform.receiveShadow = true;
    this.bandGroup.add(platform);
    const lip = new THREE.Mesh(
      new THREE.BoxGeometry(12, 0.05, 0.06),
      new THREE.MeshBasicMaterial({ color: 0x332c36 }),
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
    // Rear truss fixtures.
    const lampColors = [0x94caff, 0xffba78, 0xff9f60, 0xabcfff, 0xabcfff, 0xff9f60, 0xffba78, 0x94caff];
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
      flare(bulb, lampColors[i]!, 0.82, 0.82, 0.69).position.z = 0.09;
      flare(bulb, 0xfff4d6, 0.23, 0.23, 1).position.z = 0.095;
      this.lamps.push({ bulb, phase: i / 8 });
    }

    for (const d of [-1, 1]) {
      for (const x of [2.28, 3.77, 4.53]) {
        const amp = this.gear.model("guitar-amplifier", 0.394, d * x, -0.621, x < 3 ? -1.72 : -0.834);
        amp.rotation.y = -d * 0.21;
        this.bandGroup.add(amp);
        if (x === 3.77) {
          const stack = amp.clone();
          stack.position.y += 0.628;
          this.bandGroup.add(stack);
        }
      }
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
          opacity: 0.23,
          depthWrite: false,
        }),
      );
      sp.position.set(-3.4 + i * 1.35, -0.82 + (i % 2) * 0.14, -0.2 + (i % 3) * 0.3);
      sp.scale.set(2.4, 0.85, 1);
      this.bandGroup.add(sp);
      this.fog.push(sp);
    }
  }


  private starColor?: THREE.Color;

  private direct(s: Band3DState, dt: number): void {
    if (!s.playing && !s.paused) {
      this.cut = 0;
      this.shotAge = 0;
    } else if (s.playing && !s.paused) {
      this.shotAge += dt;
      const shot = Math.floor(Math.max(0, s.beatPhase - (s.demo ? 4 : 0)) / 16);
      if (this.cut !== shot) {
        this.cut = shot;
        this.shotAge = 0;
      }
    }
    let shotIndex = s.reducedMotion ? 0 : ORDER[this.cut % ORDER.length]!;
    // Saat solo, kamera tinggal di gitaris.
    if (s.solo && !s.reducedMotion) shotIndex = this.cut % 2 ? 4 : 1;
    const [px, py, pz, lx, ly, lz] = SHOTS[shotIndex]!;
    if (this.camera.view?.enabled) this.camera.clearViewOffset();
    const k = s.reducedMotion ? 0 : Math.min(this.shotAge, 6) * 0.008;
    this.camera.position.set(px + (lx - px) * k, py + (ly - py) * k, pz + (lz - pz) * k);
    // Intro: kamera derek turun dari atas penonton selama 8 beat pertama.
    if (s.playing && !s.reducedMotion && s.beatPhase < 8) {
      const intro = 1 - THREE.MathUtils.smootherstep(s.beatPhase, 0, 8);
      this.camera.position.y += 1.7 * intro;
      this.camera.position.z += 2.6 * intro;
    }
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
    try {
      await this.gear.load(loader);
    } catch (error) {
      console.error("Stage assets", error);
      this.failed = true;
      return;
    }
    this.makeStageSet();
    const dress = castLoader(loader);
    await Promise.all(
      MEMBERS.map(async (cfg, idx) => {
        try {
          const motion = ["playing-drums", "guitar-playing", "singing", "piano-playing", "guitar-playing"][
            idx
          ];
          const [fans, gltf] = await Promise.all([
            loader.loadAsync("/models/" + cfg.file),
            loader.loadAsync("/models/" + motion + ".glb"),
          ]);
          const crowdSource = fans.scene.getObjectByName("Performer") as PerformerMesh;
          styleArtist(crowdSource, idx);
          performers.set(idx, crowdSource);
          const model = gltf.scene;
          const [scale, x, y, z] = crowdSource.userData.placement;
          model.position.set(x - (idx === 2 ? 0.53 : 0), y, z);
          model.scale.setScalar(scale);
          await dress(model, idx);
          model.traverse((o) => {
            if (o instanceof THREE.Mesh && o.visible) o.castShadow = true;
          });
          const wrap = new THREE.Group();
          wrap.add(model);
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
          const overlap = mixer.clipAction(
            new THREE.AnimationClip(clip.name + "-lead", clip.duration, clip.tracks),
          );
          overlap.setEffectiveWeight(0).play();
          this.members.push({ mixer, action, overlap, life, phase: idx });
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
    // Compile before the first audio event, while the player is choosing a song.
    if (this.renderer && this.members.length) {
      try {
        await this.renderer.compileAsync(this.scene, this.camera);
        if (!this.ready) this.renderer.render(this.scene, this.camera);
      } catch (error) {
        console.warn("Band shader warmup", error);
      }
    }
    this.ready = this.members.length > 0;
    this.failed = !this.ready;
    if (this.ready) this.canvas.classList.add("ready");
    else this.canvas.style.display = "none";
  }

  private addProp(wrap: THREE.Group, prop: string, scale: number, bass: boolean): void {
    const y0 = -0.95 * scale;
    if (prop === "guitar") {
      wrap.add(this.gear.guitar(bass));
    } else if (prop === "drums") {
      wrap.add(this.gear.kit(y0));
    } else if (prop === "piano") {
      wrap.add(this.gear.piano(y0));
    } else if (prop === "mic") {
      const stand = this.gear.model("microphone-stand", 0.705, 0.94, y0 + 0.676, -0.48);
      const mic = this.gear.model("handheld-stage-microphone", 0.132, 0, 0, 0);
      stand.rotation.y = Math.PI * 0.76;
      mic.name = "handMic";
      wrap.add(stand, mic);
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
    this.energy += ((s.intensity ?? targetEnergy) - this.energy) * Math.min(1, dt * 2.5);
    const target = s.bpm && s.bpm > 0 ? Math.min(1.5, Math.max(0.6, s.bpm / 115)) : 1;
    this.timeScale += (target - this.timeScale) * Math.min(1, dt * 3);
    for (const m of this.members) {
      if (s.paused) continue;
      m.life.restore();
      // Body motion runs in seconds. Only the instrument contacts follow subdivisions.
      const duration = m.action.getClip().duration;
      const fade = Math.min(duration * 0.14, m.phase === 2 ? 0.66 : 0.42);
      const period = duration - fade;
      const speed = [0.88, 0.86, 0.92, 0.93, 0.71][m.phase]!;
      const clock = s.playing ? s.performanceTime : this.showTime * 0.52;
      const t = (((clock * speed + period * m.phase * 0.17) % period) + period) % period;
      const weight = 1 - THREE.MathUtils.smootherstep(t, 0, fade);
      m.action.time = t;
      m.overlap.time = period + Math.min(t, fade);
      m.action.setEffectiveWeight(1 - weight);
      m.overlap.setEffectiveWeight(weight);
      m.mixer.update(0);
      // GH3: saat Star Power tetap main; yang berubah efek panggungnya.
      m.life.star = false;
      m.life.solo = !!s.solo;
      m.life.update(
        this.showTime * 1000,
        s.beatPhase,
        this.energy,
        s.reducedMotion,
        s.playing,
        s.demo,
        m.phase === 4 ? s.bassCue : s.guitarCue,
        dt,
      );
    }
    this.edgeLight.intensity = s.reducedMotion
      ? 2.7
      : 1.9 + this.energy * 1.6 + 0.45 * Math.pow(1 - THREE.MathUtils.euclideanModulo(s.beatPhase, 1), 2);
    this.starColor ??= this.edgeLight.color.clone();
    this.edgeLight.color.lerp(s.star ? new THREE.Color(0x35b8ff) : this.starColor, Math.min(1, dt * 5));
    if (s.star) this.edgeLight.intensity *= 2.2;
    for (const lamp of this.lamps) {
      const pulse = s.reducedMotion
        ? 0
        : 0.5 + 0.5 * Math.cos((s.beatPhase * 0.5 + lamp.phase) * Math.PI * 2);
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
    if (s.now - this.shadowTime > 40 || this.shadowTime < 0) {
      this.renderer.shadowMap.needsUpdate = true;
      this.shadowTime = s.now;
    }
    this.renderer.render(this.scene, this.camera);
  }
}



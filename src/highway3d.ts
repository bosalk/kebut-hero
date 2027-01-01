import { LaneFx } from "./laneFx";
import * as THREE from "three";

// Highway WebGL 3D (Three.js) — HANYA visual. Modul ini membaca state
// yang sudah dihitung main.ts (posisi note p, fret, lane) dan tidak
// pernah mengubah chart, timing, scoring, offset, atau mapping.
// Proyeksi ortografik dengan satuan CSS pixel dipakai supaya bounds
// layar bisa dikunci persis (atas 12% viewport, bawah maks 52%,
// margin HUD >= 80px); kedalaman datang dari mesh beneran: papan
// trapezoid berlapis, rails silinder metalik, note puck silinder
// tebal, receptor torus + cakram timbul.

export interface HighwayGeom {
  topY: number;
  hitY: number;
  topW: number;
  botW: number;
  cx: number;
}

export interface HighwayNoteView {
  lane: number;
  p: number; // 0 jauh, 1 receptor, >1 lewat
  pEnd: number; // ujung ekor hold
  hold: number;
  hit: boolean;
  missed: boolean;
  holding: boolean;
  holdDone: boolean;
  star: boolean;
  solo: boolean;
  color: string;
}

export interface HighwayState {
  width: number;
  height: number;
  dpr: number;
  now: number;
  playing: boolean;
  beatPulse: number;
  starActive: boolean;
  combo: number;
  reducedMotion: boolean;
  scrollP: number; // fase gerak stud rel (t/approach)
  laneDown: boolean[];
  laneHitAt: number[];
  notes: HighwayNoteView[];
  frets: Array<{ p: number; measure: boolean }>;
  geom: HighwayGeom;
}

const LANES = 5;
const LANE_COLORS = ["#37e08b", "#ff4757", "#ffd32a", "#3aa0ff", "#ff8c2e"];
const LANE_KEYS = ["A", "S", "D", "F", "G"];
const MAX_NOTES = 96;
const MAX_FRETS = 48;

function persp(p: number): number {
  return p <= 1 ? Math.pow(Math.max(0, p), 2.2) : 1 + (p - 1) * 2.2;
}

interface NoteMesh {
  group: THREE.Group;
  body: THREE.Mesh<THREE.CylinderGeometry, THREE.MeshStandardMaterial>;
  cap: THREE.Mesh<THREE.CylinderGeometry, THREE.MeshStandardMaterial>;
  ring: THREE.Mesh<THREE.TorusGeometry, THREE.MeshStandardMaterial>;
  star: THREE.Mesh<THREE.ShapeGeometry, THREE.MeshBasicMaterial>;
  tail: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial>;
  tailCore: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial>;
}

interface ReceptorMesh {
  group: THREE.Group;
  letter: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial>;
  disc: THREE.Mesh<THREE.CylinderGeometry, THREE.MeshStandardMaterial>;
  ring: THREE.Mesh<THREE.TorusGeometry, THREE.MeshStandardMaterial>;
  glow: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial>;
}

function letterTexture(letter: string): THREE.CanvasTexture {
  const c = document.createElement("canvas");
  c.width = c.height = 128;
  const g = c.getContext("2d")!;
  g.font = "900 72px Inter, system-ui, sans-serif";
  g.textAlign = "center";
  g.textBaseline = "middle";
  g.shadowColor = "rgba(0,0,0,0.85)";
  g.shadowBlur = 6;
  g.shadowOffsetY = 3;
  g.fillStyle = "#ffffff";
  g.fillText(letter, 64, 68);
  const tex = new THREE.CanvasTexture(c);
  tex.anisotropy = 8;
  return tex;
}

function glowTexture(): THREE.CanvasTexture {
  const c = document.createElement("canvas");
  c.width = c.height = 128;
  const g = c.getContext("2d")!;
  const grad = g.createRadialGradient(64, 64, 2, 64, 64, 64);
  grad.addColorStop(0, "rgba(255,255,255,0.95)");
  grad.addColorStop(0.35, "rgba(255,255,255,0.45)");
  grad.addColorStop(1, "rgba(255,255,255,0)");
  g.fillStyle = grad;
  g.fillRect(0, 0, 128, 128);
  return new THREE.CanvasTexture(c);
}

function starGeometry(): THREE.ShapeGeometry {
  const shape = new THREE.Shape();
  for (let i = 0; i < 10; i++) {
    const ang = -Math.PI / 2 + (i * Math.PI) / 5;
    const rad = i % 2 === 0 ? 1 : 0.45;
    const x = Math.cos(ang) * rad;
    const y = Math.sin(ang) * rad;
    if (i === 0) shape.moveTo(x, y);
    else shape.lineTo(x, y);
  }
  shape.closePath();
  return new THREE.ShapeGeometry(shape);
}

// Pita (ribbon) mengikuti tepi papan dari p0..p1 pada fraksi x
// tertentu; alpha memudar di 20% ujung atas lewat vertex color.
function ribbonGeometry(
  bounds: (p: number) => { left: number; width: number; y: number },
  frac: number,
  halfWidthPx: (p: number) => number,
  toWorld: (x: number, y: number) => THREE.Vector3,
  segments = 28,
): THREE.BufferGeometry {
  const pos: number[] = [];
  const col: number[] = [];
  const idx: number[] = [];
  for (let i = 0; i <= segments; i++) {
    const p = (i / segments) * 1.04;
    const b = bounds(p);
    const cx = b.left + b.width * frac;
    const hw = halfWidthPx(p);
    const fade = Math.min(1, p / 0.24);
    for (const sx of [cx - hw, cx + hw]) {
      const v = toWorld(sx, b.y);
      pos.push(v.x, v.y, v.z);
      col.push(1, 1, 1, fade);
    }
    if (i < segments) {
      const a = i * 2;
      idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute("color", new THREE.Float32BufferAttribute(col, 4));
  geo.setIndex(idx);
  return geo;
}

export class Highway3D {
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera: THREE.OrthographicCamera;
  private boardGroup = new THREE.Group();
  private boardKey = "";
  private notes: NoteMesh[] = [];
  private receptors: ReceptorMesh[] = [];
  private laneFx: LaneFx[] = [];
  private frets: Array<THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial>> = [];
  private studs: Array<THREE.Mesh<THREE.SphereGeometry, THREE.MeshBasicMaterial>> = [];
  private railGlowMats: THREE.MeshBasicMaterial[] = [];
  private W = 0;
  private H = 0;
  private pixelRatio = 0;
  readonly failed: boolean;

  constructor(canvas: HTMLCanvasElement) {
    let renderer: THREE.WebGLRenderer | null = null;
    try {
      renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true, powerPreference: "high-performance" });
    } catch {
      renderer = null;
    }
    this.failed = renderer === null;
    // Renderer dummy tidak pernah dipakai kalau failed (render() return).
    this.renderer = renderer as THREE.WebGLRenderer;
    this.camera = new THREE.OrthographicCamera(-1, 1, 1, -1, -600, 1200);
    this.camera.position.set(0, 0, 500);
    if (this.failed) return;
    this.renderer.setClearColor(0x000000, 0);
    this.scene.add(new THREE.AmbientLight(0xffffff, 0.85));
    const key = new THREE.DirectionalLight(0xfff2dd, 1.6);
    key.position.set(-220, 380, 520);
    this.scene.add(key);
    const rim = new THREE.PointLight(0x8ce0ff, 900, 1600, 1.6);
    rim.position.set(0, 160, 340);
    this.scene.add(rim);
    this.scene.add(this.boardGroup);
    this.buildPools();
  }

  private buildPools(): void {
    const glowTex = glowTexture();
    // Note puck: silinder tebal (sumbu Z), tutup putih kecil, ring luar.
    const bodyGeo = new THREE.CylinderGeometry(1, 1, 1, 64);
    bodyGeo.rotateX(Math.PI / 2);
    const capGeo = new THREE.CylinderGeometry(0.48, 0.48, 1, 48);
    capGeo.rotateX(Math.PI / 2);
    const ringGeo = new THREE.TorusGeometry(0.86, 0.14, 16, 64);
    const starGeo = starGeometry();
    const tailGeo = new THREE.PlaneGeometry(1, 1);
    for (let i = 0; i < MAX_NOTES; i++) {
      const group = new THREE.Group();
      const body = new THREE.Mesh(bodyGeo, new THREE.MeshStandardMaterial({
        color: 0xffffff, roughness: 0.32, metalness: 0.08, transparent: true,
      }));
      const cap = new THREE.Mesh(capGeo, new THREE.MeshStandardMaterial({
        color: 0xffffff, roughness: 0.22, metalness: 0.02, transparent: true,
        emissive: 0xffffff, emissiveIntensity: 0.35,
      }));
      const ring = new THREE.Mesh(ringGeo, new THREE.MeshStandardMaterial({
        color: 0xffffff, roughness: 0.28, metalness: 0.15, transparent: true,
        emissive: 0xffffff, emissiveIntensity: 0.25,
      }));
      const star = new THREE.Mesh(starGeo, new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true }));
      const tail = new THREE.Mesh(tailGeo, new THREE.MeshBasicMaterial({
        color: 0xffffff, transparent: true, opacity: 0.5, depthWrite: false,
      }));
      const tailCore = new THREE.Mesh(tailGeo, new THREE.MeshBasicMaterial({
        color: 0xffc46b, transparent: true, opacity: 0.65, depthWrite: false,
      }));
      tail.renderOrder = 3;
      tailCore.renderOrder = 3;
      group.add(body, cap, ring, star);
      group.visible = false;
      tail.visible = false;
      tailCore.visible = false;
      this.scene.add(tail, tailCore, group);
      this.notes.push({ group, body, cap, ring, star, tail, tailCore });
    }
    // Receptor: cakram timbul + torus menyala + huruf + glow.
    const discGeo = new THREE.CylinderGeometry(1, 1, 1, 64);
    discGeo.rotateX(Math.PI / 2);
    const recRingGeo = new THREE.TorusGeometry(0.92, 0.11, 18, 64);
    for (let lane = 0; lane < LANES; lane++) {
      const group = new THREE.Group();
      const color = new THREE.Color(LANE_COLORS[lane]);
      const disc = new THREE.Mesh(discGeo, new THREE.MeshStandardMaterial({
        color: 0x14141c, roughness: 0.35, metalness: 0.25,
        emissive: color, emissiveIntensity: 0.08,
      }));
      const ring = new THREE.Mesh(recRingGeo, new THREE.MeshStandardMaterial({
        color, roughness: 0.25, metalness: 0.2,
        emissive: color, emissiveIntensity: 0.85,
      }));
      const letter = new THREE.Mesh(
        new THREE.PlaneGeometry(1, 1),
        new THREE.MeshBasicMaterial({ map: letterTexture(LANE_KEYS[lane]!), transparent: true, depthWrite: false }),
      );
      letter.position.z = 16;
      letter.renderOrder = 8;
      const glow = new THREE.Mesh(
        new THREE.PlaneGeometry(1, 1),
        new THREE.MeshBasicMaterial({
          map: glowTex, color, transparent: true, opacity: 0,
          blending: THREE.AdditiveBlending, depthWrite: false,
        }),
      );
      glow.position.z = -6;
      glow.renderOrder = 4;
      group.add(glow, disc, ring, letter);
      group.renderOrder = 6;
      this.scene.add(group);
      this.receptors.push({ group, letter, disc, ring, glow });
      this.laneFx.push(new LaneFx(this.scene, LANE_COLORS[lane]!));
    }
    const fretGeo = new THREE.PlaneGeometry(1, 1);
    for (let i = 0; i < MAX_FRETS; i++) {
      const fret = new THREE.Mesh(fretGeo, new THREE.MeshBasicMaterial({
        color: 0xfff4de, transparent: true, opacity: 0, depthWrite: false,
      }));
      fret.renderOrder = 2;
      fret.visible = false;
      this.scene.add(fret);
      this.frets.push(fret);
    }
    const studGeo = new THREE.SphereGeometry(1, 12, 10);
    for (let i = 0; i < 18; i++) {
      const stud = new THREE.Mesh(studGeo, new THREE.MeshBasicMaterial({ color: 0xffb750, transparent: true }));
      stud.renderOrder = 3;
      this.scene.add(stud);
      this.studs.push(stud);
    }
  }

  private boundsOf(geom: HighwayGeom, p: number): { left: number; right: number; width: number; y: number } {
    const e = persp(p);
    const width = geom.topW + (geom.botW - geom.topW) * e;
    return {
      left: geom.cx - width / 2,
      right: geom.cx + width / 2,
      width,
      y: geom.topY + (geom.hitY - geom.topY) * e,
    };
  }

  private laneCenter(geom: HighwayGeom, lane: number, p: number): { x: number; y: number; laneW: number } {
    const b = this.boundsOf(geom, p);
    const laneW = b.width / LANES;
    return { x: b.left + laneW * (lane + 0.5), y: b.y, laneW };
  }

  private toWorld(x: number, y: number, z = 0): THREE.Vector3 {
    return new THREE.Vector3(x - this.W / 2, this.H / 2 - y, z);
  }

  private rebuildBoard(geom: HighwayGeom): void {
    const key = [this.W, this.H, geom.topY, geom.hitY, geom.topW, geom.botW, geom.cx]
      .map((v) => Math.round(v * 2)).join(":");
    if (key === this.boardKey) return;
    this.boardKey = key;
    for (const child of [...this.boardGroup.children]) {
      this.boardGroup.remove(child);
      const mesh = child as THREE.Mesh;
      mesh.geometry?.dispose();
      const mat = mesh.material as THREE.Material | THREE.Material[] | undefined;
      if (Array.isArray(mat)) mat.forEach((m) => m.dispose());
      else mat?.dispose();
    }
    this.railGlowMats = [];
    const bounds = (p: number) => this.boundsOf(geom, p);
    // Papan diteruskan sampai lewat tepi bawah layar, tanpa celah.
    let pMax = 1.04;
    while (pMax < 2 && bounds(pMax).y < this.H + 24) pMax += 0.02;
    const toWorld = (x: number, y: number) => this.toWorld(x, y, 0);

    // Permukaan papan: trapezoid bersegmen, shader fade 20% ujung atas.
    const segments = 36;
    const pos: number[] = [];
    const aP: number[] = [];
    const aX: number[] = [];
    const idx: number[] = [];
    for (let i = 0; i <= segments; i++) {
      const p = (i / segments) * pMax;
      const b = bounds(p);
      for (const [sx, fx] of [[b.left, 0], [b.right, 1]] as const) {
        const v = this.toWorld(sx, b.y, -4);
        pos.push(v.x, v.y, v.z);
        aP.push(p);
        aX.push(fx);
      }
      if (i < segments) {
        const a = i * 2;
        idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
      }
    }
    const boardGeo = new THREE.BufferGeometry();
    boardGeo.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
    boardGeo.setAttribute("aP", new THREE.Float32BufferAttribute(aP, 1));
    boardGeo.setAttribute("aX", new THREE.Float32BufferAttribute(aX, 1));
    boardGeo.setIndex(idx);
    const boardMat = new THREE.ShaderMaterial({
      transparent: true,
      side: THREE.DoubleSide,
      depthWrite: false,
      vertexShader: `
        attribute float aP;
        attribute float aX;
        varying float vP;
        varying float vX;
        varying vec2 vUv;
        void main() {
          vP = aP;
          vX = aX;
          vUv = position.xy;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }`,
      fragmentShader: `
        varying float vP;
        varying float vX;
        varying vec2 vUv;
        float hash(vec2 q) {
          return fract(sin(dot(q, vec2(127.1, 311.7))) * 43758.5453);
        }
        void main() {
          float fade = smoothstep(0.0, 0.24, vP);
          vec3 far = vec3(0.035, 0.04, 0.055);
          vec3 near = vec3(0.085, 0.09, 0.115);
          vec3 col = mix(far, near, clamp(vP, 0.0, 1.0));
          // Tekstur matte halus: grain rapat + serat memanjang sangat tipis,
          // bukan bidang warna. Skala mengikuti piksel layar papan.
          float grain = hash(floor(vUv / 2.0)) * 0.035;
          float fibre = sin(vX * 340.0 + sin(vP * 140.0 + vX * 20.0) * 2.2) * 0.014;
          float plank = smoothstep(0.48, 0.5, abs(fract(vX * 5.0) - 0.5)) * 0.018;
          float sheen = exp(-pow(vUv.x / 230.0, 2.0)) * 0.028;
          float edgeShade = smoothstep(0.0, 0.08, vX) * smoothstep(1.0, 0.92, vX);
          col = col * (0.72 + 0.28 * edgeShade) + grain + fibre + plank + sheen;
          gl_FragColor = vec4(col, 0.9 * fade);
        }`,
    });
    const board = new THREE.Mesh(boardGeo, boardMat);
    board.renderOrder = 0;
    this.boardGroup.add(board);

    // Tanpa blok warna selebar kolom: indikator lane hanya senar
    // vertikal tipis 2,5px di tengah tiap jalur + glow tipis.
    for (let lane = 0; lane < LANES; lane++) {
      const laneColor = new THREE.Color(LANE_COLORS[lane]);
      const stringGlow = new THREE.Mesh(
        ribbonGeometry(bounds, (lane + 0.5) / LANES, () => 3.2, toWorld),
        new THREE.MeshBasicMaterial({
          color: laneColor, transparent: true, opacity: 0.16, vertexColors: true,
          depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending,
        }),
      );
      stringGlow.position.z = -1;
      stringGlow.renderOrder = 1;
      this.boardGroup.add(stringGlow);
      const stringLine = new THREE.Mesh(
        ribbonGeometry(bounds, (lane + 0.5) / LANES, () => 1.25, toWorld),
        new THREE.MeshBasicMaterial({
          color: laneColor, transparent: true, opacity: 0.92, vertexColors: true, depthWrite: false, side: THREE.DoubleSide,
        }),
      );
      stringLine.position.z = 0;
      stringLine.renderOrder = 2;
      this.boardGroup.add(stringLine);
    }
    for (let lane = 1; lane < LANES; lane++) {
      const divider = new THREE.Mesh(
        ribbonGeometry(bounds, lane / LANES, () => 1.1, toWorld),
        new THREE.MeshBasicMaterial({
          color: 0xfff6e6, transparent: true, opacity: 0.22, vertexColors: true, depthWrite: false, side: THREE.DoubleSide,
        }),
      );
      divider.position.z = -1;
      divider.renderOrder = 1;
      this.boardGroup.add(divider);
    }

    // Side rails: silinder metalik putih glowing di kedua tepi.
    for (const side of [-1, 1]) {
      const top = bounds(0);
      const bot = bounds(pMax);
      const a = this.toWorld(side < 0 ? top.left : top.right, top.y, 2);
      const b = this.toWorld(side < 0 ? bot.left : bot.right, bot.y, 2);
      const len = a.distanceTo(b);
      const mid = a.clone().add(b).multiplyScalar(0.5);
      const dir = b.clone().sub(a).normalize();
      const quat = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir);
      const rail = new THREE.Mesh(
        new THREE.CylinderGeometry(4.6, 5.8, len, 22),
        new THREE.MeshStandardMaterial({
          color: 0xc9d2e0, metalness: 0.96, roughness: 0.16,
          emissive: 0xffffff, emissiveIntensity: 0.1,
        }),
      );
      rail.position.copy(mid);
      rail.quaternion.copy(quat);
      rail.renderOrder = 3;
      this.boardGroup.add(rail);
      const railHighlight = new THREE.Mesh(
        new THREE.CylinderGeometry(1.1, 1.4, len, 10),
        new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.75, depthWrite: false }),
      );
      railHighlight.position.copy(mid).add(new THREE.Vector3(-side * 2.2, 0, 4.2));
      railHighlight.quaternion.copy(quat);
      railHighlight.renderOrder = 4;
      this.boardGroup.add(railHighlight);
      const glowMat = new THREE.MeshBasicMaterial({
        color: 0xffb750, transparent: true, opacity: 0.16,
        blending: THREE.AdditiveBlending, depthWrite: false,
      });
      const glow = new THREE.Mesh(new THREE.CylinderGeometry(8.5, 10, len, 16), glowMat);
      glow.position.copy(mid);
      glow.quaternion.copy(quat);
      glow.renderOrder = 2;
      this.boardGroup.add(glow);
      this.railGlowMats.push(glowMat);
    }
  }

  render(state: HighwayState): void {
    if (this.failed) return;
    const { width: W, height: H, geom } = state;
    const pixelRatio = Math.min(state.dpr, 2);
    if (W !== this.W || H !== this.H || pixelRatio !== this.pixelRatio) {
      this.W = W;
      this.H = H;
      this.pixelRatio = pixelRatio;
      this.renderer.setPixelRatio(pixelRatio);
      this.renderer.setSize(W, H, false);
      this.camera.left = -W / 2;
      this.camera.right = W / 2;
      this.camera.top = H / 2;
      this.camera.bottom = -H / 2;
      this.camera.updateProjectionMatrix();
      this.boardKey = "";
    }
    this.rebuildBoard(geom);
    for (const mat of this.railGlowMats) {
      mat.color.set(state.starActive ? 0x57c8ff : 0xffb750);
      mat.opacity = 0.12 + Math.min(state.combo, 50) / 50 * 0.16 + state.beatPulse * 0.05;
    }

    // Fret horizontal tegas mengikuti beat (posisi dari main.ts).
    this.frets.forEach((fret, i) => {
      const f = state.frets[i];
      if (!f || f.p < 0.005 || f.p > 1.05) {
        fret.visible = false;
        return;
      }
      const b = this.boundsOf(geom, f.p);
      const fade = Math.min(1, f.p / 0.16) * (f.p > 1 ? Math.max(0, 1 - (f.p - 1) / 0.06) : 1);
      fret.visible = fade > 0.01;
      const v = this.toWorld(geom.cx, b.y, 0);
      fret.position.copy(v);
      fret.scale.set(b.width, (f.measure ? 3.8 : 1.15) * (0.55 + f.p * 0.75), 1);
      fret.material.color.set(state.starActive ? 0xa0e1ff : 0xfff4de);
      fret.material.opacity = (f.measure ? 0.78 : 0.16) * fade;
    });

    // Stud rel bergerak secepat note.
    this.studs.forEach((stud, i) => {
      const side = i < 9 ? -1 : 1;
      const k = i % 9;
      const p = state.reducedMotion || !state.playing
        ? 0.08 + k * 0.115
        : (((k / 9 + state.scrollP) % 1) + 1) % 1 * 1.1 - 0.05;
      if (p < 0.02 || p > 1.04) {
        stud.visible = false;
        return;
      }
      const b = this.boundsOf(geom, p);
      stud.visible = true;
      stud.position.copy(this.toWorld((side < 0 ? b.left : b.right) + side * 5, b.y, 8));
      const r = 1.8 + p * 2.6;
      stud.scale.setScalar(r);
      stud.material.color.set(state.starActive ? 0x8cdcff : 0xffb750);
      stud.material.opacity = 0.45 + state.beatPulse * 0.3;
    });

    // Note puck 3D + ekor hold.
    this.notes.forEach((mesh, i) => {
      const n = state.notes[i];
      if (!n) {
        mesh.group.visible = false;
        mesh.tail.visible = false;
        mesh.tailCore.visible = false;
        return;
      }
      const c = this.laneCenter(geom, n.lane, n.p);
      const rx = Math.max(2, Math.min(c.laneW * 0.44, 68));
      const ry = Math.max(1.8, rx * 0.9);
      const thick = Math.max(6, rx * 0.42);
      const fade = n.holding ? 1 : n.p > 1 ? Math.max(0, 1 - (n.p - 1) / 0.07) : 1;
      const alpha = fade * (n.missed ? 0.38 : 1);
      const color = new THREE.Color(n.missed ? "#3a3a44" : n.color);
      const headVisible = alpha > 0.01 && !((n.hit && n.hold === 0) || (n.hit && n.holdDone) || (n.holding && n.p > 1.03));
      mesh.group.visible = headVisible;
      if (headVisible) {
        mesh.group.position.copy(this.toWorld(c.x, c.y, 14));
        mesh.body.scale.set(rx, ry, thick);
        mesh.body.material.color.copy(color);
        mesh.body.material.emissive.copy(color);
        mesh.body.material.emissiveIntensity = n.holding ? 0.55 : 0.22;
        mesh.body.material.opacity = alpha;
        mesh.cap.scale.set(rx, ry, thick * 0.55);
        mesh.cap.position.z = thick * 0.42;
        mesh.cap.material.opacity = alpha;
        mesh.cap.visible = !n.star;
        mesh.ring.scale.set(rx, ry, 1);
        mesh.ring.position.z = thick * 0.52;
        mesh.ring.material.color.copy(n.solo && !n.missed ? new THREE.Color("#ffd76a") : color);
        mesh.ring.material.emissive.copy(mesh.ring.material.color);
        mesh.ring.material.opacity = alpha;
        mesh.star.visible = n.star && !n.missed;
        mesh.star.scale.set(rx * 0.55, ry * 0.55, 1);
        mesh.star.position.z = thick * 0.62;
        mesh.star.material.opacity = alpha;
      }
      const showTail = n.hold > 0 && !n.holdDone && !n.missed && alpha > 0.01;
      mesh.tail.visible = showTail;
      mesh.tailCore.visible = showTail;
      if (showTail) {
        const headP = n.holding ? 1 : n.p;
        const head = this.laneCenter(geom, n.lane, headP);
        const end = this.laneCenter(geom, n.lane, Math.max(0, n.pEnd));
        const a = this.toWorld(head.x, head.y, 8);
        const b = this.toWorld(end.x, end.y, 8);
        const len = Math.max(1, a.distanceTo(b));
        const angle = Math.atan2(b.y - a.y, b.x - a.x);
        const active = n.holding && state.laneDown[n.lane] && state.playing;
        for (const [tailMesh, wMul, opacity] of [
          [mesh.tail, active ? 0.62 : 0.5, active ? 0.85 : 0.5],
          [mesh.tailCore, active ? 0.3 : 0.2, active ? 0.95 : 0.55],
        ] as const) {
          tailMesh.position.copy(a.clone().add(b).multiplyScalar(0.5));
          tailMesh.rotation.z = angle;
          tailMesh.scale.set(len, rx * wMul, 1);
          tailMesh.material.opacity = opacity * fade;
        }
        mesh.tail.material.color.copy(active && !state.starActive ? new THREE.Color("#ff7a18") : color);
        mesh.tailCore.material.color.set(state.starActive ? "#bfe9ff" : "#ffc46b");
      }
    });

    // Receptor timbul menyala, huruf di tengah.
    this.receptors.forEach((rec, lane) => {
      const c = this.laneCenter(geom, lane, 1);
      const rx = Math.max(12, Math.min(c.laneW * 0.44, 68));
      const ry = rx * 0.9;
      const hitAge = state.now - (state.laneHitAt[lane] ?? -1e9);
      const punch = hitAge < 520 ? Math.exp(-hitAge / 120) * Math.cos(hitAge / 52) : 0;
      const glowK = hitAge < 700 ? 1 - hitAge / 700 : 0;
      const down = state.laneDown[lane] ?? false;
      rec.group.position.copy(this.toWorld(c.x, c.y, 12));
      rec.group.scale.set(1 + 0.08 * punch, 1 + 0.08 * punch, 1);
      rec.disc.scale.set(rx, ry, Math.max(8, rx * 0.42));
      rec.disc.material.emissiveIntensity = down || glowK > 0.12 ? 0.95 : 0.1;
      rec.letter.scale.set(rx * 0.9, rx * 0.9, 1);
      rec.ring.scale.set(rx, ry, 1);
      rec.ring.position.z = Math.max(8, rx * 0.42) * 0.55;
      rec.ring.material.emissiveIntensity = 0.75 + glowK * 1.5 + (down ? 0.5 : 0);
      rec.glow.scale.set(rx * (3.1 + glowK * 1.4), ry * (3.1 + glowK * 1.4), 1);
      rec.glow.material.opacity = glowK * 0.8;
      const fx = this.laneFx[lane]!;
      fx.update(rec.group.position, rx, state.now, hitAge, down, state.reducedMotion);
      // Tombol amblas dan agak gepeng saat ditekan.
      rec.group.position.y -= fx.press * ry * 0.16;
      rec.group.scale.y *= 1 - fx.press * 0.14;
      rec.group.scale.x *= 1 + fx.press * 0.05;
    });

    this.renderer.render(this.scene, this.camera);
  }
}

// Bikin personel band "hidup": cel shading + outline, muka yang berkedip,
// angguk ikut beat, gitar dan stik drum yang nempel ke tangan.
import * as THREE from "three";

const ramp = new THREE.DataTexture(new Uint8Array([90, 170, 255]), 3, 1, THREE.RedFormat);
ramp.needsUpdate = true;

export const toon = (p: THREE.MeshToonMaterialParameters) => new THREE.MeshToonMaterial({ ...p, gradientMap: ramp });

const ink = new THREE.MeshBasicMaterial({ color: 0x0c0714, side: THREE.BackSide });
// Digeser di ruang layar supaya tebalnya tidak tergantung skala/quantization mesh.
ink.onBeforeCompile = (s) => {
  s.vertexShader = s.vertexShader.replace("#include <project_vertex>", `#include <project_vertex>
    vec2 n2 = (projectionMatrix * vec4(normalMatrix * normal, 0.0)).xy;
    gl_Position.xy += n2 / max(length(n2), 1e-4) * 0.0035 * gl_Position.w;`);
};

type Look = { skin: number; shirt: number; pants: number; shoes: number; hair: number; style: string };

function part(geo: THREE.BufferGeometry, mat: THREE.Material): THREE.Mesh {
  const m = new THREE.Mesh(geo, mat);
  m.add(new THREE.Mesh(geo, ink));
  return m;
}
const ball = (r: number, mat: THREE.Material) => part(new THREE.SphereGeometry(r, 24, 18), mat);

function faceTexture(skin: number, mouth: number, blink: boolean): THREE.CanvasTexture {
  const c = document.createElement("canvas");
  c.width = 512; c.height = 256;
  const g = c.getContext("2d")!;
  g.fillStyle = "#" + skin.toString(16).padStart(6, "0");
  g.fillRect(0, 0, 512, 256);
  const oval = (x: number, y: number, rx: number, ry: number, color: string) => {
    g.fillStyle = color; g.beginPath(); g.ellipse(x, y, rx, ry, 0, 0, Math.PI * 2); g.fill();
  };
  g.strokeStyle = "#1a0d10"; g.lineWidth = 6; g.lineCap = "round";
  for (const d of [-1, 1]) {
    const x = 128 + d * 27; // u = 0.25 pada SphereGeometry = arah depan (+z)
    if (blink) { g.beginPath(); g.moveTo(x - 13, 132); g.lineTo(x + 13, 132); g.stroke(); }
    else { oval(x, 132, 14, 18, "#fff"); oval(x, 135, 8, 11, "#1a0d10"); oval(x + 3, 130, 3, 3, "#fff"); }
    g.beginPath(); g.moveTo(x - d * 14, 110); g.lineTo(x + d * 15, 102); g.stroke();
    oval(128 + d * 44, 160, 11, 7, "rgba(220,70,70,0.35)");
  }
  if (mouth > 0) { oval(128, 173, 15, 6 + mouth * 14, "#4a1018"); oval(128, 177 + mouth * 9, 8, 4, "#e8606a"); }
  else { g.beginPath(); g.arc(128, 160, 20, 0.2 * Math.PI, 0.8 * Math.PI); g.stroke(); }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

function makeHead(look: Look): { head: THREE.Group; skull: THREE.MeshToonMaterial } {
  const head = new THREE.Group();
  const skull = toon({ color: 0xffffff });
  head.add(ball(0.2, skull));
  const mat = toon({ color: look.hair });
  const add = (geo: THREE.BufferGeometry, x: number, y: number, z: number) => {
    const m = part(geo, mat); m.position.set(x, y, z); head.add(m); return m;
  };
  if (look.style === "afro") add(new THREE.SphereGeometry(0.25, 24, 18), 0, 0.09, -0.08);
  else add(new THREE.SphereGeometry(0.212, 24, 12, 0, Math.PI * 2, 0, Math.PI * 0.36), 0, 0.005, -0.012).rotation.x = -0.25;
  if (look.style === "long") add(new THREE.CapsuleGeometry(0.15, 0.2, 6, 16), 0, -0.08, -0.11).scale.z = 0.6;
  if (look.style === "cap") add(new THREE.BoxGeometry(0.22, 0.03, 0.15), 0, 0.13, 0.2);
  if (look.style === "mohawk" || look.style === "spiky") {
    for (let i = -2; i <= 2; i++) {
      const spiky = look.style === "spiky";
      add(new THREE.ConeGeometry(0.055, 0.17, 10), spiky ? i * 0.065 : 0, 0.23 - Math.abs(i) * 0.02,
        spiky ? 0 : i * 0.065).rotation.set(spiky ? 0 : i * 0.3, 0, spiky ? -i * 0.3 : 0);
    }
  }
  return { head, skull };
}

export class Performer {
  private bones: Array<{ bone: THREE.Object3D; base: THREE.Quaternion; amp: number }> = [];
  private limbs: Array<{ mesh: THREE.Mesh; a: THREE.Object3D; b: THREE.Object3D }> = [];
  private joints: Array<{ mesh: THREE.Mesh; at: THREE.Object3D }> = [];
  private headBone: THREE.Object3D | undefined;
  private head: THREE.Group;
  private skull: THREE.MeshToonMaterial;
  private faces: THREE.CanvasTexture[];
  private rest = new THREE.Quaternion();
  private guitar: THREE.Object3D | undefined;
  private sticks: Array<{ stick: THREE.Mesh; hand: THREE.Object3D; arm: THREE.Object3D }> = [];
  private hands: THREE.Object3D[] = [];
  private q = new THREE.Quaternion();

  constructor(private wrap: THREE.Group, model: THREE.Object3D, private role: string, private seed: number, look: Look) {
    const find = (re: RegExp) => {
      let hit: THREE.Object3D | undefined;
      model.traverse((o) => { if (!hit && (o as THREE.Bone).isBone && re.test(o.name)) hit = o; });
      return hit;
    };
    wrap.updateWorldMatrix(true, true);
    const head = find(/Head$/);
    // Model bertekstur (mis. karakter Mixamo "with skin") dipakai apa adanya.
    let real = false;
    model.traverse((o) => {
      const m = (o as THREE.Mesh).material as THREE.MeshStandardMaterial | undefined;
      if (m?.map) real = true;
    });
    if (!real) model.traverse((o) => { if ((o as THREE.Mesh).isMesh) o.visible = false; });
    this.headBone = head;
    if (head) this.rest.copy(this.relative(head)).invert();
    ({ head: this.head, skull: this.skull } = makeHead(look));
    if (!real) wrap.add(this.head);
    // mulut 0 = senyum, lalu dua bukaan; indeks terakhir = merem
    this.faces = [faceTexture(look.skin, 0, false), faceTexture(look.skin, 0.3, false),
      faceTexture(look.skin, 1, false), faceTexture(look.skin, 0, true)];
    const skin = toon({ color: look.skin }), shirt = toon({ color: look.shirt });
    const pants = toon({ color: look.pants }), shoes = toon({ color: look.shoes });
    const limb = (from: string, to: string, ra: number, rb: number, mat: THREE.Material) => {
      if (real) return;
      const a = find(new RegExp(from + "$")), b = find(new RegExp(to + "$"));
      if (!a || !b) return;
      const mesh = part(new THREE.CylinderGeometry(rb, ra, 1, 18, 1, true), mat);
      wrap.add(mesh);
      this.limbs.push({ mesh, a, b });
      for (const [at, r] of [[a, ra], [b, rb]] as const) {
        const j = ball(r, mat); wrap.add(j); this.joints.push({ mesh: j, at });
      }
    };
    limb("Hips", "Spine2", 0.14, 0.17, shirt);
    limb("Neck", "Head", 0.05, 0.05, skin);
    for (const d of ["Left", "Right"]) {
      limb("Spine2", d + "Arm", 0.12, 0.085, shirt);
      limb(d + "Arm", d + "ForeArm", 0.085, 0.065, shirt);
      limb(d + "ForeArm", d + "Hand", 0.062, 0.048, skin);
      limb("Hips", d + "UpLeg", 0.13, 0.1, pants);
      limb(d + "UpLeg", d + "Leg", 0.1, 0.08, pants);
      limb(d + "Leg", d + "Foot", 0.08, 0.065, pants);
      limb(d + "Foot", d + "ToeBase", 0.085, 0.075, shoes);
      const hand = find(new RegExp(d + "Hand$"));
      if (hand && !real) { const m = ball(0.072, skin); wrap.add(m); this.joints.push({ mesh: m, at: hand }); }
    }
    const bang = role === "guitar" || role === "drums" ? 0.22 : 0.13;
    for (const [bone, amp] of [[head, bang], [find(/Spine1$/), 0.1], [find(/Spine$/), 0.06]] as const) {
      if (bone) this.bones.push({ bone, base: bone.quaternion.clone(), amp });
    }
    const right = find(/RightHand$/), left = find(/LeftHand$/);
    if (right && left) this.hands = [right, left];
    if (role === "guitar") this.guitar = wrap.getObjectByName("guitar");
    if (role === "drums") {
      const wood = toon({ color: 0xf1d9a7 });
      for (const side of ["Right", "Left"]) {
        const hand = find(new RegExp(`${side}Hand$`)), arm = find(new RegExp(`${side}ForeArm$`));
        if (!hand || !arm) continue;
        const stick = new THREE.Mesh(new THREE.CylinderGeometry(0.009, 0.014, 0.34, 8), wood);
        wrap.add(stick);
        this.sticks.push({ stick, hand, arm });
      }
    }
  }

  private relative(o: THREE.Object3D): THREE.Quaternion {
    return this.wrap.getWorldQuaternion(new THREE.Quaternion()).invert()
      .multiply(o.getWorldQuaternion(new THREE.Quaternion()));
  }

  // Dipanggil sebelum mixer.update: buang offset frame lalu.
  restore(): void {
    for (const b of this.bones) b.bone.quaternion.copy(b.base);
  }

  // Dipanggil sesudah mixer.update.
  update(now: number, phase: number, energy: number, still: boolean): void {
    // Cosinus, bukan lompatan tiap beat, supaya geraknya mulus.
    const hit = still ? 0 : 0.5 + 0.5 * Math.cos(phase * Math.PI * 2);
    const sway = still ? 0 : Math.sin(now / 620 + this.seed * 2);
    for (const b of this.bones) {
      b.base.copy(b.bone.quaternion);
      this.q.setFromEuler(new THREE.Euler(hit * b.amp * energy, sway * 0.09, sway * b.amp * 0.6));
      b.bone.quaternion.multiply(this.q);
    }
    this.wrap.updateWorldMatrix(true, true);
    const local = (o: THREE.Object3D) => this.wrap.worldToLocal(o.getWorldPosition(new THREE.Vector3()));
    for (const j of this.joints) j.mesh.position.copy(local(j.at));
    for (const l of this.limbs) {
      const a = local(l.a), d = local(l.b).sub(a), len = d.length();
      l.mesh.position.copy(a).addScaledVector(d, 0.5);
      l.mesh.scale.y = len;
      l.mesh.quaternion.setFromUnitVectors(Y, d.normalize());
    }
    if (this.headBone) {
      this.head.quaternion.copy(this.relative(this.headBone)).multiply(this.rest);
      this.head.position.copy(local(this.headBone))
        .add(new THREE.Vector3(0, 0.14, 0.01).applyQuaternion(this.head.quaternion));
    }
    const blink = (now / 1000 + this.seed * 1.3) % 3.4 < 0.13;
    const sing = this.role === "mic" && !still && Math.sin(now / 130) * Math.sin(now / 370) > 0;
    const face = this.faces[blink ? 3 : sing ? 2 : this.role === "mic" ? 1 : 0]!;
    if (this.skull.map !== face) {
      const first = !this.skull.map;
      this.skull.map = face;
      if (first) this.skull.needsUpdate = true;
    }
    if (this.guitar && this.hands.length === 2) {
      const r = local(this.hands[0]!), x = local(this.hands[1]!).sub(r).normalize();
      const z = new THREE.Vector3(0, 0, 1).addScaledVector(x, -x.z).normalize();
      const y = new THREE.Vector3().crossVectors(z, x);
      this.guitar.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(x, y, z));
      this.guitar.position.copy(r).addScaledVector(x, 0.04).addScaledVector(z, -0.02);
    }
    for (const s of this.sticks) {
      const p = local(s.hand), dir = p.clone().sub(local(s.arm)).normalize();
      s.stick.position.copy(p).addScaledVector(dir, 0.15);
      s.stick.quaternion.setFromUnitVectors(Y, dir);
    }
  }
}

const Y = new THREE.Vector3(0, 1, 0);

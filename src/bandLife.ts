import * as THREE from "three";
export class Performer {
  private bones: Array<{ bone: THREE.Object3D; base: THREE.Quaternion; amp: number }> = [];
  private strap?: Strap;
  private mic?: THREE.Object3D;
  private mouth?: THREE.Object3D;
  private voice?: { value: number };
  private locks?: THREE.Object3D;
  private locksBase = new THREE.Quaternion();
  private guitar: THREE.Object3D | undefined;
  private sticks: Array<{ stick: THREE.Mesh; hand: THREE.Object3D; arm: THREE.Object3D }> = [];
  private hands: THREE.Object3D[] = [];
  private q = new THREE.Quaternion();

  constructor(
    private wrap: THREE.Group,
    model: THREE.Object3D,
    role: string,
    private seed: number,
  ) {
    const find = (re: RegExp) => {
      let hit: THREE.Object3D | undefined;
      model.traverse((o) => {
        if (!hit && (o as THREE.Bone).isBone && re.test(o.name)) hit = o;
      });
      return hit;
    };
    wrap.updateWorldMatrix(true, true);
    const head = find(/Head$/);
    this.mouth = wrap.getObjectByName("mouthTarget");
    this.voice = model.getObjectByName("Performer")?.userData.voice;
    this.mic = wrap.getObjectByName("handMic");
    this.locks = wrap.getObjectByName("locks");
    if (this.locks) this.locksBase.copy(this.locks.quaternion);
    const bang = role === "guitar" || role === "drums" ? 0.22 : 0.13;
    for (const [bone, amp] of [
      [head, bang],
      [find(/Spine1$/), 0.1],
      [find(/Spine$/), 0.06],
    ] as const) {
      if (bone) this.bones.push({ bone, base: bone.quaternion.clone(), amp });
    }
    const right = find(/RightHand$/),
      left = find(/LeftHand$/);
    if (right && left) {
      this.hands = [right, left];
      for (const hand of this.hands)
        for (const bone of [hand, hand.parent!, hand.parent!.parent!])
          this.bones.push({ bone, base: bone.quaternion.clone(), amp: 0 });
    }
    if (role === "guitar") this.guitar = wrap.getObjectByName("guitar");
    const shoulder = find(/LeftArm$/);
    if (this.guitar && shoulder) this.strap = new Strap(wrap, shoulder, this.guitar);
    if (role === "drums") {
      const wood = new THREE.MeshStandardMaterial({ color: 0xf1d9a7 });
      for (const side of ["Right", "Left"]) {
        const hand = find(new RegExp(`${side}Hand$`)),
          arm = find(new RegExp(`${side}ForeArm$`));
        if (!hand || !arm) continue;
        const stick = new THREE.Mesh(new THREE.CylinderGeometry(0.009, 0.014, 0.34, 8), wood);
        wrap.add(stick);
        this.sticks.push({ stick, hand, arm });
      }
    }
  }

  // Dipanggil sebelum mixer.update: buang offset frame lalu.
  restore(): void {
    for (const b of this.bones) b.bone.quaternion.copy(b.base);
  }

  // Dipanggil sesudah mixer.update.
  update(now: number, phase: number, energy: number, still: boolean, playing: boolean): void {
    // Cosinus, bukan lompatan tiap beat, supaya geraknya mulus.
    const hit = still ? 0 : 0.5 + 0.5 * Math.cos(phase * Math.PI * 2);
    const phrase = 0.5 + 0.5 * Math.sin(now / 1750 + this.seed);
    const sway = still ? 0 : Math.sin(now / (playing ? 620 : 1160) + this.seed * 2);
    const nod = playing
      ? (hit * 1.35 - 0.28) * energy * (0.7 + phrase * 0.7)
      : 0.14 * Math.sin(now / 780 + this.seed);
    for (const b of this.bones) {
      b.base.copy(b.bone.quaternion);
      if (!b.amp) continue;
      this.q.setFromEuler(new THREE.Euler(nod * b.amp, sway * (playing ? 0.09 : 0.13), sway * b.amp * 0.6));
      b.bone.quaternion.multiply(this.q);
    }
    this.wrap.updateWorldMatrix(true, true);
    const local = (o: THREE.Object3D) => this.wrap.worldToLocal(o.getWorldPosition(new THREE.Vector3()));
    const tau = Math.PI * 2;
    const roll = still ? 0 : playing ? Math.sin(phase * tau) : 0.22 * Math.sin(now / 880);
    const lift = still ? 0 : Math.sin(now * 0.0023 + this.seed);
    if (this.locks)
      this.locks.quaternion.copy(this.locksBase).multiply(this.q.setFromAxisAngle(Y, 0.078 * roll * energy));
    // Small arm corrections in world space. Restore the mocap pose before the next frame.
    const reach = (hand: THREE.Object3D, target: THREE.Vector3) => {
      const goal = this.wrap.localToWorld(target.clone());
      for (let pass = 0; pass < 3; pass++)
        for (const joint of [hand.parent!, hand.parent!.parent!]) {
          const origin = joint.getWorldPosition(new THREE.Vector3());
          const from = hand.getWorldPosition(new THREE.Vector3()).sub(origin).normalize();
          const to = goal.clone().sub(origin).normalize();
          const rot = joint.getWorldQuaternion(new THREE.Quaternion());
          const delta = this.q.setFromUnitVectors(from, to);
          joint.quaternion.multiply(rot.clone().invert().multiply(delta).multiply(rot));
          joint.updateWorldMatrix(true, false);
        }
    };
    for (const [i, h] of this.hands.entries()) {
      const pos = local(h);
      if (this.seed === 3) {
        pos.x = THREE.MathUtils.clamp(pos.x + 0.034 * lift, -0.43, 0.43);
        pos.y = -0.082 + 0.021 * (i ? roll : -roll);
        pos.z = 0.355 + 0.014 * lift;
        reach(h, pos);
      } else if (this.guitar) {
        const bass = this.seed === 4;
        if (i === 0) {
          pos.y += (bass ? 0.009 : 0.034) * roll;
          h.rotateX((bass ? 0.13 : 0.23) * roll);
        } else {
          pos.addScaledVector(pos.clone().sub(local(this.hands[0]!)).normalize(), 0.067 * lift);
        }
        reach(h, pos);
      }
    }
    if (this.mic && this.mouth && this.hands.length) {
      const h = this.hands[0]!;
      const face = local(this.mouth);
      if (this.voice)
        this.voice.value =
          still || !playing ? 0 : 0.16 + 0.84 * Math.abs(Math.sin(now * 0.011) * Math.cos(now * 0.005));
      reach(h, face.clone().add(new THREE.Vector3(-0.069, -0.124, 0.078)));
      const wrist = local(h),
        dir = face.clone().sub(wrist).normalize();
      this.mic.position.copy(wrist).addScaledVector(dir, 0.036);
      this.mic.quaternion.setFromUnitVectors(Y, dir);
    }
    if (this.guitar && this.hands.length === 2) {
      const r = local(this.hands[0]!),
        x = local(this.hands[1]!).sub(r).normalize();
      const z = new THREE.Vector3(0, 0, 1).addScaledVector(x, -x.z).normalize();
      const y = new THREE.Vector3().crossVectors(z, x);
      this.guitar.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(x, y, z));
      this.guitar.position.copy(r).addScaledVector(x, 0.04).addScaledVector(z, -0.038);
      this.strap?.update(this.wrap);
    }
    for (const [i, s] of this.sticks.entries()) {
      const p = local(s.hand),
        dir = p.clone().sub(local(s.arm)).normalize();
      const accent = still || !playing ? 0 : Math.pow(0.5 + 0.5 * Math.cos(tau * phase + i * Math.PI), 3);
      const target = new THREE.Vector3(i ? 0.2 : -0.2, -0.012, 0.45);
      target.y += 0.31 * (1 - accent);
      const goal = target.clone().add(new THREE.Vector3(i ? 0.056 : -0.056, 0.096, -0.277));
      reach(s.hand, p.lerp(goal, 0.79 * accent));
      p.copy(local(s.hand));
      dir.lerp(target.sub(p).normalize(), 0.92).normalize();
      s.stick.position.copy(p).addScaledVector(dir, 0.15);
      s.stick.quaternion.setFromUnitVectors(Y, dir);
    }
  }
}

const Y = new THREE.Vector3(0, 1, 0);
// A flexible strap runs over the shoulder to both strap buttons.
class Strap {
  private strip = new THREE.PlaneGeometry(1, 1, 1, 24);
  constructor(
    parent: THREE.Group,
    private shoulder: THREE.Object3D,
    private guitar: THREE.Object3D,
  ) {
    const mesh = new THREE.Mesh(
      this.strip,
      new THREE.MeshStandardMaterial({ color: 0x211621, side: THREE.DoubleSide, roughness: 0.48 }),
    );
    mesh.frustumCulled = false;
    parent.add(mesh);
  }
  update(wrap: THREE.Group) {
    const joint = wrap.worldToLocal(this.shoulder.getWorldPosition(new THREE.Vector3()));
    this.guitar.updateMatrix();
    const V = THREE.Vector3;
    const curve = new THREE.CatmullRomCurve3([
      new V(0.12, 0.075, 0.01).applyMatrix4(this.guitar.matrix),
      joint.clone().add(new V(-0.014, 0.03, 0.138)),
      joint.clone().add(new V(-0.017, 0.112, 0.013)),
      joint.clone().add(new V(-0.076, 0.02, -0.141)),
      joint.clone().add(new V(-0.355, -0.24, -0.11)),
      new V(-0.196, 0.074, 0.015).applyMatrix4(this.guitar.matrix),
    ]);
    const attr = this.strip.getAttribute("position");
    const v = new V();
    for (let i = 0; i <= 24; i++) {
      curve.getPoint(i / 24, v);
      attr.setXYZ(i * 2, v.x - 0.028, v.y, v.z);
      attr.setXYZ(i * 2 + 1, v.x + 0.028, v.y, v.z);
    }
    attr.needsUpdate = true;
    this.strip.computeVertexNormals();
  }
}

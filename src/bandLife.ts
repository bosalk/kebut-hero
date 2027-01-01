import { calibrate, solveArm, GuitarHands, type GuitarCue } from "./guitarHands";
import * as THREE from "three";
export class Performer {
  private bones: Array<{ bone: THREE.Object3D; base: THREE.Quaternion; amp: number }> = [];
  private strap?: Strap;
  private grips: ReturnType<typeof calibrate>[] = [];
  private mic?: THREE.Object3D;
  private mouth?: THREE.Object3D;
  private face?: number[];
  private voice?: { value: number };
  private locks?: THREE.Object3D;
  private locksBase = new THREE.Quaternion();
  private legs: THREE.Object3D[] = [];
  private hipBase?: THREE.Vector3;
  private hips?: THREE.Object3D;
  private targets: Array<THREE.Vector3 | undefined> = [];
  private vibration?: { value: THREE.Vector3 };
  private guitarHands?: GuitarHands;
  private guitar: THREE.Object3D | undefined;
  private sticks: Array<{
    grasp: ReturnType<typeof calibrate>;
    stick: THREE.Mesh;
    hand: THREE.Object3D;
    arm: THREE.Object3D;
  }> = [];
  private collisionSamples = new Map<THREE.SkinnedMesh, number[]>();
  private keys: THREE.Mesh[] = [];
  private hands: THREE.Object3D[] = [];
  private q = new THREE.Quaternion();
  private home: THREE.Vector3;
  private yaw: number;
  // Bobot transisi antar suasana, dihaluskan supaya tidak pernah meloncat.
  private wLive = 0;
  // Diisi panggung tiap frame. Aksi besar hanya muncul di momen ini, seperti Guitar Hero.
  star = false;
  solo = false;
  private wStar = 0;
  private wSolo = 0;
  private wSlump = 0;
  // Pegas: kepala dan badan punya bobot, ada ayunan susulan.
  private nod = 0;
  private nodSpeed = 0;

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
    this.home = wrap.position.clone();
    this.yaw = wrap.rotation.y;
    wrap.updateWorldMatrix(true, true);
    const head = find(/Head$/);
    this.hips = find(/Hips$/);
    if (role === "guitar" || role === "mic") {
      for (const foot of [find(/LeftFoot$/), find(/RightFoot$/)])
        if (foot) {
          this.legs.push(foot);
          for (const bone of [foot, foot.parent!, foot.parent!.parent!])
            this.bones.push({ bone, base: bone.quaternion.clone(), amp: 0 });
        }
    }
    this.targets = Array.from({ length: 7 }, (_, i) => {
      const p = wrap.getObjectByName("drumTarget" + i);
      return p ? wrap.worldToLocal(p.getWorldPosition(new THREE.Vector3())) : undefined;
    });
    this.vibration = wrap.getObjectByName("drum-kit")?.userData.vibration;
    this.mouth = wrap.getObjectByName("mouthTarget");
    this.face = (model.getObjectByName("Portrait") as THREE.Mesh | undefined)?.morphTargetInfluences;
    this.voice = model.getObjectByName("Performer")?.userData.voice;
    this.keys = wrap.getObjectByName("keybed")?.userData.keys ?? [];
    if (this.keys.length) {
      for (const side of ["Left", "Right"]) {
        const hand = wrap.getObjectByName(side + "HandSurface");
        if (hand instanceof THREE.Mesh && hand.material instanceof THREE.MeshStandardMaterial) {
          const skin = hand.material.clone();
          skin.color.multiply(new THREE.Color(0xcc976f));
          skin.roughness = 0.84;
          skin.metalness = 0;
          hand.material = skin;
        }
      }
    }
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
    const mesh = model.getObjectByName("Performer");
    if (this.guitar && right && left && mesh instanceof THREE.SkinnedMesh)
      this.guitarHands = new GuitarHands(this.guitar, mesh, right, left, this.seed === 4);
    const shoulder = find(/LeftArm$/);
    if (this.guitar && shoulder) this.strap = new Strap(wrap, shoulder, this.guitar);
    if (mesh instanceof THREE.SkinnedMesh && (this.keys.length || this.mic))
      this.grips = this.hands.map((h, i) => calibrate(mesh, h, i ? 1 : -1));
    if (role === "drums") {
      const wood = new THREE.MeshStandardMaterial({ color: 0xf1d9a7 });
      for (const side of ["Right", "Left"]) {
        const hand = find(new RegExp(`${side}Hand$`)),
          arm = find(new RegExp(`${side}ForeArm$`));
        if (!hand || !arm) continue;
        const stick = new THREE.Mesh(new THREE.CylinderGeometry(0.0055, 0.008, 0.39, 8), wood);
        wrap.add(stick);
        this.sticks.push({
          stick,
          hand,
          arm,
          grasp: calibrate(mesh as THREE.SkinnedMesh, hand, side === "Left" ? 1 : -1),
        });
      }
    }
  }

  // Dipanggil sebelum mixer.update: buang offset frame lalu.
  restore(): void {
    this.wrap.position.copy(this.home);
    this.wrap.rotation.y = this.yaw;
    if (this.hipBase) this.hips!.position.copy(this.hipBase);
    for (const b of this.bones) b.bone.quaternion.copy(b.base);
  }

  // Dipanggil sesudah mixer.update.
  update(
    now: number,
    phase: number,
    energy: number,
    still: boolean,
    playing: boolean,
    demo = false,
    cue?: GuitarCue,
    dt = 1 / 60,
  ): void {
    // Cosinus, bukan lompatan tiap beat, supaya geraknya mulus.
    const hit = still ? 0 : 0.5 + 0.5 * Math.cos(phase * Math.PI * 2);
    const phrase = 0.5 + 0.5 * Math.sin(phase * 0.37 + this.seed);

    const live = playing && !still;
    const bass = this.seed === 4,
      keys = this.keys.length > 0,
      drummer = this.sticks.length > 0;
    // Track the downbeat with the lower body, then let the chest and head follow.
    const ease = (from: number, to: number, rate: number) => from + (to - from) * (1 - Math.exp(-rate * dt));
    this.wLive = still ? 0 : ease(this.wLive, playing ? 1 : 0, 2.5);
    // Miss membuat energy anjlok: masuk lesu cepat, bangkit pelan.
    const low = live && energy < 0.3 ? 1 : 0;
    this.wSlump = ease(this.wSlump, low, low ? 5 : 1.6);
    const drive = live ? this.wLive * Math.max(energy, 0.8) * THREE.MathUtils.smoothstep(phase, 0, 3) * (0.66 + 0.34 * phrase) : 0;
    const cycle = drummer ? 2 : bass ? 4 : keys ? 4 : this.mic ? 8 : 2;
    const offset = [0.15, 0.01, 0.4, 0.24, 0.36][this.seed]!;
    const wave = (delay: number) => Math.cos(((phase - delay - offset) * 2 * Math.PI) / cycle);
    const accent = (delay: number) => Math.pow(0.5 + 0.5 * wave(delay), 2);
    const travel = Math.sin(
      (phase * Math.PI) / (bass ? 4 : 6) + this.seed * 1.8 + 0.31 * Math.sin(phase * 0.28),
    );
    const sway = still ? 0 : live ? travel : Math.sin(now / 1160 + this.seed * 2);
    const pulse = wave(0.18);
    // A negative value lifts the neck. Let the hips lead the hands and head.
    const riff = (delay: number) => {
      if (!this.guitar || bass || !live) return 0;
      const t = phase - delay;
      if (!demo) return drive * (cue?.gesture ?? 0);
      if (t <= 0) return 0;
      let previous = poses[0]!;
      for (const next of poses) {
        if (next[0] > t) {
          return drive * THREE.MathUtils.lerp(previous[1], next[1],
            THREE.MathUtils.smootherstep(t, previous[0], next[0]));
        }
        previous = next;
      }
      return 0;
    };
    const load = riff(-0.25), swing = riff(0.22);
    // Lapisan rock: hentakan tajam per beat, rebah ke belakang, putar badan, lompat.
    const rock = this.wLive * (0.7 + 0.3 * energy) * (1 - 0.75 * this.wSlump);
    const wrapBeat = (n: number) => THREE.MathUtils.euclideanModulo(phase, n);
    const bang = (delay: number) => {
      const f = THREE.MathUtils.euclideanModulo(phase - delay, 1);
      return f < 0.22
        ? THREE.MathUtils.smoothstep(f, 0, 0.22)
        : 1 - THREE.MathUtils.smoothstep(f, 0.22, 1);
    };
    const strings = !!this.guitar, singer = !!this.mic;
    this.wStar = ease(this.wStar, live && this.star ? 1 : 0, 3);
    this.wSolo = ease(this.wSolo, live && this.solo ? 1 : 0, 2);
    for (let left = Math.min(dt, 0.1); left > 0; left -= 1 / 120) {
      const h = Math.min(left, 1 / 120);
      this.nodSpeed += (320 * (rock * (bang(0.05) - 0.3) - this.nod) - 28 * this.nodSpeed) * h;
      this.nod += this.nodSpeed * h;
    }
    // Gitar dan bass gantian rebah ke belakang.
    const leanBack = strings && !bass ? rock * this.wSolo : 0; // angkat gitar saat solo
    const hopCycle = 8;
    const toHop = wrapBeat(hopCycle) - (hopCycle - 1);
    const air = (strings || singer) && toHop > 0 ? this.wStar * Math.sin(Math.PI * toHop) : 0;
    const crouch = (strings || singer)
      ? this.wStar * Math.sin(Math.PI * THREE.MathUtils.clamp((toHop + 0.7) / 0.7, 0, 1)) : 0;
    this.wrap.position.y += 0.24 * air;
    if (strings || singer)
      this.wrap.rotation.y += this.wStar * (singer ? 0.3 : 0.38) * Math.sin((phase * Math.PI) / 8 + this.seed);
    for (const b of this.bones) b.base.copy(b.bone.quaternion);
    if (this.hips && this.legs.length) {
      const hips = this.hips;
      this.hipBase = hips.position.clone();
      if (drive > 0) {
        this.wrap.updateWorldMatrix(true, true);
        const goals = this.legs.map((foot) => {
          const ankle = foot.getWorldPosition(new THREE.Vector3());
          ankle.y += 0.16 * air; // lutut ditekuk saat melayang
          const rotation = foot.getWorldQuaternion(new THREE.Quaternion());
          const knee = foot.parent!.getWorldPosition(new THREE.Vector3());
          const thigh = foot.parent!.parent!.getWorldPosition(new THREE.Vector3());
          const pole = knee
            .sub(thigh)
            .normalize()
            .add(new THREE.Vector3(0, 0, 1.8).transformDirection(this.wrap.matrixWorld));
          return { ankle, rotation, pole, foot };
        });
        const depth = (this.mic ? 0.045 : bass ? 0.085 : 0.065) * accent(-0.12);
        const shift = new THREE.Vector3(
          (this.mic ? 0.036 : bass ? 0.085 : 0.065) * travel,
          -0.023 - depth,
          0.028 * accent(0.08),
        ).multiplyScalar(drive);
        shift.x -= load * 0.096;
        shift.y -= Math.max(load,0) * 0.103;
        shift.z += 0.039 * load;
        shift.y -= rock * (singer ? 0.04 : 0.07) * bang(0) + 0.11 * crouch;
        hips.position.copy(
          hips.parent!.worldToLocal(
            this.wrap
              .localToWorld(shift)
              .sub(this.wrap.getWorldPosition(new THREE.Vector3()))
              .add(hips.getWorldPosition(new THREE.Vector3())),
          ),
        );
        hips.updateWorldMatrix(true, true);
        for (const { ankle, rotation, pole, foot } of goals) {
          const knee = foot.parent!;
          solveArm({ shoulder: knee.parent!, elbow: knee, wrist: foot }, ankle, pole);
          foot.quaternion.copy(knee.getWorldQuaternion(new THREE.Quaternion()).invert().multiply(rotation));
        }
      }
    }
    for (const b of this.bones) {
      if (!b.amp) continue;
      const head = b.amp > 0.12;
      const delay = head ? 0.24 : b.amp === 0.1 ? 0.1 : 0;
      const lean = drive * (accent(delay) - 0.28);
      const bend = drummer ? 0.96 : keys ? 1.24 : this.mic ? 0.76 : bass ? 1.16 : 1.44;
      // Lead the next chord with the eyes, then carry the shoulders across the bench.
      const anticipation = phase + (head ? 0.46 : 0.14);
      const bar = ((anticipation % 8) + 8) % 8;
      const reach = keys ? drive * (THREE.MathUtils.smootherstep(bar, 1, 3.8)
        - THREE.MathUtils.smootherstep(bar, 5, 7.9) - 0.5) : 0;
      const backbeat = drummer ? drive * Math.cos(Math.PI * (phase - 1 - delay)) : 0;
      const pitch = (drummer ? -0.78 : keys ? -0.44 : 0)
        + lean * bend * (head ? 1.25 : 0.84) + 0.48 * reach + 0.22 * backbeat;
      this.q.setFromEuler(
        new THREE.Euler(
          b.amp * (pitch + riff(delay) * (head ? 1.38 : 1.66)),
          sway * (head ? 0.135 : 0.054) + drive * 0.045 * wave(delay + 0.42)
            + (head ? 0.23 : 0.13) * reach + (head ? -0.04 : 0.055) * backbeat + riff(delay) * (head ? -0.09 : 0.117),
          b.amp *
            (sway * 0.39 - reach + drive * (keys ? 1.1 : 0.52) * Math.sin((phase * Math.PI) / 4 - delay + this.seed)),
        ),
      );
      b.bone.quaternion.multiply(this.q);
      // Kepala paling keras, dada menyusul sedikit di belakang.
      const chest = b.amp === 0.1;
      const amount = head ? (drummer || strings ? 0.32 : 0.2) : chest ? 0.17 : 0.1;
      this.q.setFromEuler(new THREE.Euler(
        this.nod * amount * (1 - leanBack) - leanBack * (head ? 0.28 : 0.2) + this.wSlump * (head ? 0.32 : 0.12),
        head ? 0 : rock * 0.12 * Math.sin((phase * Math.PI) / 2),
        head ? rock * 0.09 * Math.sin(phase * Math.PI) : 0,
      ));
      b.bone.quaternion.multiply(this.q);
    }
    this.wrap.updateWorldMatrix(true, true);
    const local = (o: THREE.Object3D) => this.wrap.worldToLocal(o.getWorldPosition(new THREE.Vector3()));
    const tau = Math.PI * 2;
    const roll = still ? 0 : playing ? Math.sin(phase * tau) : 0.22 * Math.sin(now / 880);
    const lift = still ? 0 : Math.sin((playing ? phase * 0.74 : now * 0.0023) + this.seed);
    if (this.locks)
      this.locks.quaternion.copy(this.locksBase).multiply(this.q.setFromAxisAngle(Y, 0.078 * roll * energy));
    if (this.keys.length) {
      for (const key of this.keys) key.rotation.x = 0;
      for (const [i, h] of this.hands.entries()) {
        const surface = this.wrap.getObjectByName(
          (i ? "Left" : "Right") + "HandSurface",
        ) as THREE.SkinnedMesh;

        const hand = this.grips[i]!;
        const pulse = playing && !still ? phase * (i ? 2 : 1) : 0;
        const step = Math.floor(pulse),
          u = pulse - step;
        const sequence = i ? [0, 2, 4, 2, 1, 3, 5, 4, 2, 0, 3, 1] : [0, 0, -3, -1, 2, 2, -1, -3];
        const at = (n: number) =>
          this.keys[(i ? 22 : 10) + sequence[((n % sequence.length) + sequence.length) % sequence.length]!]!;
        const key = at(step);
        const fingerAt = (n: number) => [1, 2, 3, 2, 1, 2, 3, 2][((n % 8) + 8) % 8]!;
        const activeDigit = fingerAt(step),
          nextDigit = fingerAt(step + 1);
        const travel = THREE.MathUtils.smootherstep(u, 0.35, 0.88);
        const press = playing && !still ? 1 - THREE.MathUtils.smoothstep(u, 0.09, 0.42) : 0;
        hand.curl(0.5, [0.66 + 0.21 * press, 0.78, 0.81, 0.88]);
        key.rotation.x = -0.13 * press;
        const pos = local(key).lerp(local(at(step + 1)), THREE.MathUtils.smootherstep(u, 0.35, 0.88));
        pos.z -= 0.032;
        pos.y += 0.011 - 0.0054 * press + 0.012 * Math.sin(Math.PI * THREE.MathUtils.smoothstep(u, 0.12, 1));

        const elbow = h.parent!,
          shoulder = elbow.parent!;
        const orient = this.wrap.getWorldQuaternion(new THREE.Quaternion());
        const lateral = (pos.x - local(key).x) * (1 - travel);
        const forward = new THREE.Vector3(
          (i ? -0.15 : 0.15) + 3.2 * lateral,
          -0.26 - 0.11 * Math.sin(Math.PI * travel) + 0.045 * press,
          1,
        ).normalize();
        const across = new THREE.Vector3().crossVectors(forward, Y).normalize();
        const aim = orient
          .clone()
          .multiply(
            new THREE.Quaternion().setFromRotationMatrix(
              new THREE.Matrix4().makeBasis(
                forward,
                new THREE.Vector3().crossVectors(across, forward),
                across,
              ),
            ),
          )
          .multiply(hand.restFrame.clone().invert());
        h.updateWorldMatrix(true, true);
        surface.updateWorldMatrix(true, false);
        const padAt = (d: number) =>
          h.worldToLocal(
            surface.localToWorld(surface.getVertexPosition(surface.userData.tips[d], new THREE.Vector3())),
          );
        const tip = padAt(activeDigit).lerp(padAt(nextDigit), travel);
        const goal = this.wrap
          .localToWorld(pos)
          .sub(tip.multiply(h.getWorldScale(new THREE.Vector3())).applyQuaternion(aim));
        solveArm(
          { wrist: h, elbow, shoulder },
          goal,
          new THREE.Vector3(i ? 0.52 : -0.52, -0.97, -0.22).applyQuaternion(orient),
        );
        h.quaternion.copy(elbow.getWorldQuaternion(new THREE.Quaternion()).invert().multiply(aim));
        h.updateWorldMatrix(true, true);
        // Keep the idle fingers above the adjacent key tops.
        const aimPoint = local(key).lerp(local(at(step + 1)), THREE.MathUtils.smootherstep(u, 0.35, 0.88));
        for (const digit of [1, 2, 3, 4]) {
          if ((digit === activeDigit && travel === 0) || (digit === nextDigit && travel === 1)) continue;
          const gap = digit - THREE.MathUtils.lerp(activeDigit, nextDigit, travel);
          const place = aimPoint
            .clone()
            .add(new THREE.Vector3((i ? 1 : -1) * gap * 0.024, 0.018 + 0.003 * Math.abs(gap), -0.036));
          hand.guideDigit(this.wrap.localToWorld(place), digit);
        }
      }
    }
    if (this.mic && this.mouth && this.hands.length) {
      const h = this.hands[0]!;
      const free = this.grips[1]!;
      const relaxed = 0.45 + 0.26 * Math.sin(phase * 0.64 + 0.7);
      free.curl(relaxed, [relaxed * 0.63, relaxed * 0.81, relaxed, relaxed * 1.09]);
      // Keep the gesture but soften deep wrist folds as the arm reaches out.
      const armAxis = free.wrist
        .getWorldPosition(new THREE.Vector3())
        .sub(free.elbow.getWorldPosition(new THREE.Vector3()))
        .normalize();
      const wristRotation = free.wrist.getWorldQuaternion(new THREE.Quaternion());
      const handAxis = new THREE.Vector3(1, 0, 0)
        .applyQuaternion(free.restFrame)
        .applyQuaternion(wristRotation);
      const bend = handAxis.angleTo(armAxis);
      if (bend > 0.37) {
        const relax = new THREE.Quaternion().setFromUnitVectors(handAxis, armAxis);
        relax.rotateTowards(new THREE.Quaternion(), 0.37 + 0.14 * (bend - 0.37));
        free.wrist.quaternion.copy(
          free.elbow
            .getWorldQuaternion(new THREE.Quaternion())
            .invert()
            .multiply(relax)
            .multiply(wristRotation),
        );
      }
      const face = local(this.mouth);
      if (this.voice)
        this.voice.value =
          still || !playing ? 0 : 0.16 + 0.84 * Math.abs(Math.sin(now * 0.011) * Math.cos(now * 0.005));
      const hand = this.grips[0]!;
      const forward = new THREE.Vector3(0, 0, 1)
        .transformDirection(this.mouth.matrixWorld)
        .applyQuaternion(this.wrap.getWorldQuaternion(new THREE.Quaternion()).invert());
      const emphasis = live ? Math.sin(phase * 0.77) * phrase : 0;
      const dir = forward
        .clone()
        .multiplyScalar(-0.91)
        .add(new THREE.Vector3(0.26 + emphasis * .11, 0.5 + emphasis * .14, 0.01))
        .normalize();
      const grip = face.addScaledVector(forward, 0.043).addScaledVector(dir, -0.155);
      const palm = new THREE.Vector3(0.42, 1, 0.36);
      palm.addScaledVector(dir, -dir.dot(palm)).normalize();
      const normal = new THREE.Vector3().crossVectors(palm, dir).normalize();
      const goal = grip.clone().addScaledVector(palm, -0.085).addScaledVector(normal, 0.025);
      const basis = this.wrap.getWorldQuaternion(new THREE.Quaternion());
      solveArm(hand, this.wrap.localToWorld(goal), new THREE.Vector3(-0.72, -1, 0.18).applyQuaternion(basis));
      const aim = basis
        .multiply(
          new THREE.Quaternion().setFromRotationMatrix(
            new THREE.Matrix4().makeBasis(palm, normal, dir.clone().negate()),
          ),
        )
        .multiply(hand.restFrame.clone().invert());
      h.quaternion.copy(hand.elbow.getWorldQuaternion(new THREE.Quaternion()).invert().multiply(aim));
      hand.curl(1.7, [1.62, 1.71, 1.78, 1.87]);
      h.updateWorldMatrix(true, true);
      hand.guideDigit(
        this.wrap.localToWorld(grip.clone().addScaledVector(dir, 0.037).addScaledVector(normal, 0.012)),
      );
      for (let digit = 1; digit <= 4; digit++) {
        const pad = grip
          .clone()
          .addScaledVector(dir, (2.5 - digit) * 0.021)
          .addScaledVector(normal, -0.017)
          .addScaledVector(palm, -0.005);
        hand.guideDigit(this.wrap.localToWorld(pad), digit);
      }
      this.mic.position.copy(grip).addScaledVector(dir, 0.038);
      this.mic.quaternion.setFromUnitVectors(Y, dir);
    }
    if (this.guitar && this.hips && this.hands.length === 2) {
      const hip = local(this.hips);
      const rightShoulder = local(this.hands[0]!.parent!.parent!);
      const leftShoulder = local(this.hands[1]!.parent!.parent!);
      const across = leftShoulder.sub(rightShoulder);
      const yaw = THREE.MathUtils.clamp(Math.atan2(-across.z, across.x) * 0.7, -0.55, 0.55);
      this.guitar.rotation.set(
        0.073 + swing * 0.102,
        yaw + 0.025 * lift,
        (this.seed === 4 ? 0.52 : 0.54) + 0.055 * lift + drive * (0.082 * travel - 0.07 * pulse) - 0.245 * swing + 0.35 * leanBack,
      );
      this.guitar.position.set(
        hip.x - (this.seed === 4 ? 0.143 : 0.13) + 0.17 * Math.sin(yaw),
        hip.y + (this.seed === 4 ? 0.046 : 0.061) + drive * 0.022 * wave(0.35) - swing * 0.037,
        hip.z + 0.18 + 0.14 * Math.sin(yaw),
      );
      const jacket = this.wrap.getObjectByName("Jacket") as THREE.SkinnedMesh;
      const torso = this.wrap.getObjectByName("Performer") as THREE.SkinnedMesh;
      this.guitar.updateWorldMatrix(true, false);
      // Leave space for the back of the body, including its lower horn, in guitar coordinates.
      const toInstrument = this.guitar.matrixWorld.clone().invert();
      const p = new THREE.Vector3();
      let clearance = 0;
      for (const mesh of [jacket, torso]) {
        const matrix = toInstrument.clone().multiply(mesh.matrixWorld);
        let samples = this.collisionSamples.get(mesh);
        if (!samples) {
          const rest = mesh.geometry.getAttribute("position");
          samples = [];
          for (let k = 0; k < rest.count; k += mesh === jacket ? 5 : 7) {
            if (
              Math.abs(rest.getX(k)) > 0.235 ||
              rest.getY(k) > 0.52 ||
              rest.getY(k) < -0.16 ||
              rest.getZ(k) < 0.025
            )
              continue;
            samples.push(k);
          }
          this.collisionSamples.set(mesh, samples);
        }
        for (const k of samples) {
          mesh.getVertexPosition(k, p).applyMatrix4(matrix);
          if (p.x > -0.267 && p.x < 0.246 && Math.abs(p.y) < 0.194)
            clearance = Math.max(clearance, p.z + 0.064);
        }
      }
      this.guitar.position.z += clearance / Math.cos(this.guitar.rotation.y);
      this.guitar.updateWorldMatrix(true, false);
      this.guitarHands?.update(phase, cue, still, playing, dt);
      this.strap?.update(this.wrap);
    }
    if (this.face) {
      const accent = Math.pow(hit, 3) * energy;
      this.face[0] = still
        ? 0
        : this.mic
          ? (0.18 + 0.64 * Math.abs(Math.sin(phase * 3.3) + 0.22 * Math.sin(phase * 7.9))) *
            THREE.MathUtils.smoothstep(phrase, 0.08, 0.31)
          : 0.15 * accent;
      this.face[1] = still ? 0 : phrase * 0.6 + accent * 0.4;
    }
    const active = playing && !still && (!demo || (phase >= 4 && phase < 148.3));

    const part = ((phase % 1) + 1) % 1;

    const targets = [
      [-0.51, -0.012, 0.12],
      [-0.342, -0.123, 0.494],
      [-0.161, 0.039, 0.399],
      [0.137, 0.039, 0.397],
      [0.408, -0.074, 0.517],
      [-0.463, 0.108, 0.385],
      [0.445, 0.174, 0.467],
    ] as const;
    let crash = 0,
      ride = 0;
    for (const [i, stick] of this.sticks.entries()) {
      const cycle = i === 1 ? phase * 2 : demo && phase > 147.5 ? phase - 148 : (phase - 1) / 2;
      const q = ((cycle % 1) + 1) % 1;
      const after = q < 0.5 ? q : q - 1;
      const contact =
        active && !(demo && i && phase > 147.75)
          ? 1 - THREE.MathUtils.smoothstep(Math.abs(after), 0.016, after < 0 ? 0.31 : 0.22)
          : 0;
      const stroke = (n: number) => {
        if (demo) return i ? 0 : 1;
        const t = i ? n / 2 : 2 * n + 1;
        if (t % 16 >= 14) return i ? (t >= 0 && Math.floor(t) % 2 ? 4 : 3) : 2;
        return i ? (t % 8 >= 5 ? 6 : 0) : t % 8 === 1 ? 5 : 1;
      };
      const prev = stroke(Math.floor(cycle)),
        next = stroke(Math.floor(cycle) + 1);
      const hit = q < 0.5 ? prev : next;
      const mix = THREE.MathUtils.smoothstep(q, 0.08, 0.92);
      const surface = (n: number) => this.targets[n] ?? new THREE.Vector3(...targets[n]!);
      const target = surface(prev).clone().lerp(surface(next), mix);
      if (prev !== next) target.y += 0.095 * Math.sin(Math.PI * mix);
      // A brief rebound settles before the next backswing. Keep the tip on the surface at impact.
      const rebound = Math.sin(Math.PI * THREE.MathUtils.smoothstep(q, 0, .57));
      const windup = Math.sin(Math.PI * THREE.MathUtils.smoothstep(q, .46, 1));
      const arc = active ? .48 + .29 * rebound + .63 * windup : 1;
      const liftHeight = hit === 0 ? .06 + .024 * phrase + .016 * Math.cos(Math.PI * cycle)
        : .126 + .046 * phrase + .018 * i;
      target.y += liftHeight * arc * (1 - contact);

      // The grip is forward of the wrist. Keep the full stick length fixed through the rebound.
      const wrist = stick.hand,
        elbow = stick.arm,
        shoulder = elbow.parent!;
      const root = local(shoulder);
      const upper = root.distanceTo(local(elbow)),
        lower = local(elbow).distanceTo(local(wrist));
      const sign = i ? 1 : -1;
      const dir = target.clone().sub(root);
      const distance = dir.length();
      dir.normalize();
      const directionFor = (part: number) =>
        new THREE.Vector3(
          sign * (part === 0 ? 0.91 : part >= 5 ? 0.62 : 0.24),
          part === 0 ? -0.12 : -0.39,
          part === 0 ? 0.28 : 1,
        ).normalize();
      const desired = directionFor(prev).lerp(directionFor(next), mix).normalize();
      // On fills the wrist stays low while the tip leads the rebound.
      if (demo) {
        // Lead with the tip. Do not raise the entire forearm for every eighth note.
        desired.y += (i ? 0.17 : 0.34) * arc * (1 - contact);
        desired.normalize();
      } else if ((prev !== 1 || next !== 1) && (prev !== 0 || next !== 0)) {
        desired.y += (1 - contact) * (0.47 + 0.21 * Math.sin(Math.PI * mix));
        desired.normalize();
      }
      const side = desired.clone();
      side.addScaledVector(dir, -side.dot(dir)).normalize();
      const palm = 0.086,
        shaft = 0.28,
        span = palm + shaft;
      const limit = upper + lower - 0.008;
      const cos = THREE.MathUtils.clamp(
        (distance ** 2 + span ** 2 - limit ** 2) / (2 * distance * span),
        -1,
        1,
      );
      const angle = Math.min(dir.angleTo(desired), Math.acos(cos));
      dir.multiplyScalar(Math.cos(angle)).addScaledVector(side, Math.sin(angle));
      const grip = target.clone().addScaledVector(dir, -shaft);
      const dorsal = new THREE.Vector3(sign * 0.31, 1, 0.12);
      dorsal.addScaledVector(dir, -dir.dot(dorsal)).normalize();
      const palmAxis = new THREE.Vector3().crossVectors(dorsal, dir).multiplyScalar(-sign);
      palmAxis.multiplyScalar(0.86).addScaledVector(dir, 0.51).normalize();
      const goal = grip.clone().addScaledVector(palmAxis, -palm).addScaledVector(dorsal, 0.032);
      for (let pass = 0; pass < 8 && goal.distanceTo(root) > limit; pass++) {
        dir.lerp(target.clone().sub(root).normalize(), 0.3).normalize();
        dorsal
          .set(sign * 0.31, 1, 0.12)
          .addScaledVector(dir, -dorsal.dot(dir))
          .normalize();
        palmAxis
          .crossVectors(dorsal, dir)
          .multiplyScalar(-sign * 0.86)
          .addScaledVector(dir, 0.51)
          .normalize();
        grip.copy(target).addScaledVector(dir, -shaft);
        goal.copy(grip).addScaledVector(palmAxis, -palm).addScaledVector(dorsal, 0.032);
      }
      const basis = this.wrap.getWorldQuaternion(new THREE.Quaternion());
      solveArm(
        { wrist, elbow, shoulder },
        this.wrap.localToWorld(goal),
        new THREE.Vector3(sign * 0.46, -1, -0.58).applyQuaternion(basis),
      );
      const grasp = stick.grasp;
      grasp.curl(1.85, [1.85, 1.95, 1.94 - .09 * rebound, 1.98 - .14 * rebound]);
      const aim = basis
        .clone()
        .multiply(
          new THREE.Quaternion().setFromRotationMatrix(
            new THREE.Matrix4().makeBasis(
              palmAxis,
              dorsal,
              new THREE.Vector3().crossVectors(palmAxis, dorsal),
            ),
          ),
        )
        .multiply(grasp.restFrame.clone().invert());
      wrist.quaternion.copy(elbow.getWorldQuaternion(new THREE.Quaternion()).invert().multiply(aim));
      wrist.updateWorldMatrix(true, true);
      grasp.guideDigit(
        this.wrap.localToWorld(grip.clone().addScaledVector(dir, 0.026).addScaledVector(dorsal, -0.006)),
      );
      // Wrap the distal pads under the shaft, preserving the curve of the last joint.
      for (let digit = 1; digit <= 4; digit++) {
        const pad = grip
          .clone()
          .addScaledVector(dir, (2.5 - digit) * 0.02)
          .addScaledVector(dorsal, -0.012)
          .addScaledVector(palmAxis, -0.009);
        grasp.guideDigit(this.wrap.localToWorld(pad), digit);
      }
      stick.stick.position.copy(grip).addScaledVector(dir, shaft - 0.195);
      stick.stick.quaternion.setFromUnitVectors(Y, dir);
      stick.stick.userData.separation = stick.stick.position
        .clone()
        .addScaledVector(dir, 0.195)
        .distanceTo(target);
      if (hit === 5 && after >= 0) crash = Math.exp(-12 * after) * Math.sin(after * 66) * 0.13;
      if (hit === 6 && after >= 0) ride = Math.exp(-12 * after) * Math.sin(after * 66) * 0.13;
    }
    const decay = part % 0.5;
    this.vibration?.value.set(crash, ride, active ? 0.052 * Math.exp(-12 * decay) * Math.sin(64 * decay) : 0);
    for (let i = 0; i < 2; i++) {
      const pedal = this.wrap.getObjectByName("pedal" + i);
      if (pedal) pedal.rotation.x = active ? -0.22 * Math.exp(-part * (i ? 17 : 10)) : 0;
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
      new V(-0.182, 0.064, -0.028).applyMatrix4(this.guitar.matrix),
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

// Demo choreography in audio beats, including the count-in and final cutoff.
const poses: readonly [number,number][] = [
  [0,0],[3,-.35],[5,1],[7,.64],[10,-.54],[14,.13],[18,.48],[20,-.72],
  [23,.85],[27,.08],[31,.24],[35,-.8],[37,.65],[40,.87],[44,-.25],
  [48,.15],[50,-.7],[53,.36],[58,.65],[60,.06],[64,.02],[66,.74],
  [69,-.63],[72,-.45],[74,.17],[79,.32],[82,-.72],[85,.95],[87,.28],
  [90,.55],[94,-.9],[98,-.48],[101,.71],[106,.15],[109,-.56],[113,.45],
  [116,.18],[119,.84],[122,-.52],[126,.05],[130,-.3],[133,.88],[136,-.52],
  [138,.46],[141,-.76],[144,.38],[147,-.91],[148.6,1],[151,0]
];

import * as T from "three";

export interface GuitarCue {
  gesture?: number;
  lane: number;
  stroke: number;
  alternate: boolean;
}

interface Hand {
  guideDigit: (goal: T.Vector3, digit?: number) => void;
  curl: (amount: number, shape?: number[]) => void;
  surface: T.SkinnedMesh;
  wrist: T.Object3D;
  elbow: T.Object3D;
  shoulder: T.Object3D;
  tip: { offset: T.Vector3; vertex: number };
  alternateTip: { offset: T.Vector3; vertex: number };
  restFrame: T.Quaternion;
}

const up = new T.Vector3(0, 1, 0);
const front = new T.Vector3(0, 0, 1);

function frame(fingers: T.Vector3, normal: T.Vector3) {
  const x = fingers.clone().normalize();
  const z = new T.Vector3().crossVectors(x, normal).normalize();
  const y = new T.Vector3().crossVectors(z, x);
  return new T.Quaternion().setFromRotationMatrix(new T.Matrix4().makeBasis(x, y, z));
}

export function calibrate(mesh: T.SkinnedMesh, wrist: T.Object3D, side: number): Hand {
  const index = mesh.skeleton.bones.indexOf(wrist as T.Bone);
  const inverse = mesh.skeleton.boneInverses[index]!;

  const surface = mesh.parent!.getObjectByName(
    (side < 0 ? "Right" : "Left") + "HandSurface",
  ) as T.SkinnedMesh;
  const contact = (digit: number) => ({
    offset: new T.Vector3(),
    vertex: surface.userData.tips[digit] as number,
  });

  const joints = mesh.skeleton.bones.flatMap((bone, i) => {
    const match = bone.name.match(/Hand(Index|Middle|Ring|Pinky|Thumb)([123])$/);
    if (!match || !bone.name.includes(side > 0 ? "Left" : "Right")) return [];
    const parentId = mesh.skeleton.bones.indexOf(bone.parent as T.Bone);
    const inv = mesh.skeleton.boneInverses[i]!;
    const bind = new T.Quaternion().setFromRotationMatrix(
      mesh.skeleton.boneInverses[parentId]!.clone().multiply(inv.clone().invert()),
    );
    const axis = new T.Vector3(0, 0, -side).transformDirection(inv);
    const angle = [0.22, 0.79, 0.48][Number(match[2]) - 1]!;
    return [{ bone, axis, bind, angle, digit: match[1] }];
  });
  const rotation = new T.Quaternion();
  const curl = (amount: number, shape?: number[]) => {
    for (const { bone, axis, bind, angle, digit } of joints) {
      const id = ["Index", "Middle", "Ring", "Pinky"].indexOf(digit!);
      if (id < 0) {
        bone.quaternion.copy(bind);
        continue;
      }
      const factor = shape?.[id] ?? (id === 0 ? amount : id === 1 && amount < 0.8 ? 0.93 - amount : 1.36);
      bone.quaternion.copy(bind).multiply(rotation.setFromAxisAngle(axis, angle * factor));
    }
  };
  return {
    guideDigit(goal, digit = 0) {
      const label = ["Thumb", "Index", "Middle", "Ring", "Pinky"][digit]!;
      const chain = (digit ? [2, 1] : [3, 2, 1]).map((n) => wrist.getObjectByName(wrist.name + label + n)!);
      const identity = new T.Quaternion(),
        basis = new T.Matrix4();
      surface.updateWorldMatrix(true, false);
      const end = new T.Vector3(),
        origin = new T.Vector3(),
        world = new T.Quaternion();
      for (let pass = 0; pass < (digit ? 8 : 16); pass++)
        for (const bone of chain) {
          origin.setFromMatrixPosition(bone.matrixWorld);
          surface.getVertexPosition(surface.userData.tips[digit], end).applyMatrix4(surface.matrixWorld);
          if (end.distanceToSquared(goal) < 0.000001) return;
          rotation.setFromUnitVectors(end.sub(origin).normalize(), goal.clone().sub(origin).normalize());
          rotation.rotateTowards(
            new T.Quaternion(),
            Math.max(0, rotation.angleTo(identity) - (digit && bone === chain[0] ? 0.09 : 0.18)),
          );
          world.setFromRotationMatrix(basis.extractRotation(bone.matrixWorld));
          bone.quaternion.multiply(world.clone().invert().multiply(rotation).multiply(world));
          bone.updateWorldMatrix(false, true);
        }
    },
    curl,
    surface,
    wrist,
    elbow: wrist.parent!,
    shoulder: wrist.parent!.parent!,
    tip: contact(1),
    alternateTip: contact(2),
    restFrame: frame(
      new T.Vector3(side, 0, 0).transformDirection(inverse),
      up.clone().transformDirection(inverse),
    ),
  };
}

function swing(joint: T.Object3D, child: T.Object3D, target: T.Vector3) {
  const point = joint.getWorldPosition(new T.Vector3());
  const from = child.getWorldPosition(new T.Vector3()).sub(point).normalize();
  const to = target.clone().sub(point).normalize();
  const rotation = joint.getWorldQuaternion(new T.Quaternion());
  const delta = new T.Quaternion().setFromUnitVectors(from, to);
  joint.quaternion.multiply(rotation.clone().invert().multiply(delta).multiply(rotation));
  joint.updateWorldMatrix(true, true);
}

export function solveArm(
  hand: Pick<Hand, "shoulder" | "elbow" | "wrist">,
  target: T.Vector3,
  pole: T.Vector3,
  instrument?: T.Object3D,
) {
  const a = hand.shoulder.getWorldPosition(new T.Vector3());
  const b = hand.elbow.getWorldPosition(new T.Vector3());
  const c = hand.wrist.getWorldPosition(new T.Vector3());
  const upper = a.distanceTo(b),
    lower = b.distanceTo(c);
  const line = target.clone().sub(a);
  const distance = T.MathUtils.clamp(line.length(), Math.abs(upper - lower) + 0.0001, upper + lower - 0.0001);
  line.normalize();
  const bend = pole.clone().addScaledVector(line, -pole.dot(line)).normalize();
  const along = (upper * upper - lower * lower + distance * distance) / (2 * distance);
  const radius = Math.sqrt(Math.max(0, upper * upper - along * along));
  if (instrument && radius > 1e-5) {
    // Route the forearm over the upper bout while the wrist stays on its target.
    const upAxis = up.clone().applyQuaternion(instrument.getWorldQuaternion(new T.Quaternion()));
    const center = a.clone().addScaledVector(line, along);
    const origin = instrument.getWorldPosition(new T.Vector3());
    const wristHeight = target.clone().sub(origin).dot(upAxis);
    const centerHeight = center.sub(origin).dot(upAxis);
    const projected = upAxis.clone().addScaledVector(line, -upAxis.dot(line));
    const capacity = radius * projected.length();
    if (capacity > 1e-5) {
      projected.normalize();
      const height = 0.188 * instrument.getWorldScale(new T.Vector3()).y;
      const minimum = T.MathUtils.clamp(
        ((height - 0.63 * wristHeight) / 0.37 - centerHeight) / capacity,
        -1,
        0.88,
      );
      const current = bend.dot(projected);
      if (current < minimum) {
        bend
          .addScaledVector(projected, -current)
          .normalize()
          .multiplyScalar(Math.sqrt(1 - minimum * minimum))
          .addScaledVector(projected, minimum);
      }
    }
  }
  const elbow = a.clone().addScaledVector(line, along).addScaledVector(bend, radius);
  swing(hand.shoulder, hand.elbow, elbow);
  swing(hand.elbow, hand.wrist, a.addScaledVector(line, distance));
}

export class GuitarHands {
  private pick?: T.Mesh;
  private shape = [1, 1, 1, 1];
  private picking: Hand;
  private fretting: Hand;
  readonly errors = new T.Vector2();

  private fingering = 0;
  private fretPosition = 0.37;
  private accumulated = 0;
  constructor(
    private guitar: T.Object3D,
    mesh: T.SkinnedMesh,
    right: T.Object3D,
    left: T.Object3D,
    private bass: boolean,
  ) {
    if (!bass) {
      const outline = new T.Shape();
      outline.moveTo(0, 0);
      outline.bezierCurveTo(-0.004, 0.003, -0.016, 0.023, -0.006, 0.025);
      outline.bezierCurveTo(0.014, 0.029, 0.014, 0.019, 0, 0);
      this.pick = new T.Mesh(
        new T.ExtrudeGeometry(outline, { depth: 0.001, bevelEnabled: false }),
        new T.MeshStandardMaterial({ color: 0xffaa28, roughness: 0.46, side: T.DoubleSide }),
      );
      guitar.add(this.pick);
    }
    this.picking = calibrate(mesh, right, -1);
    this.fretting = calibrate(mesh, left, 1);
  }

  update(phase: number, cue: GuitarCue | undefined, still: boolean, playing: boolean, dt: number) {
    const stringZ = (this.bass ? 0.616 : 0.538) * 0.066;
    const layer = cue?.lane ?? 2 + 2 * Math.sin(phase * 0.31);
    const previousFret = this.fretPosition;
    const fret = T.MathUtils.clamp(this.bass ? 9-layer*1.55 : Math.round(9 - layer * 1.55), 2, 11);
    const k = this.bass ? 0.616 : 0.538;
    this.fretPosition = T.MathUtils.lerp(
      this.fretPosition,
      (1.24 - 1.46 * (1 - Math.pow(2, -fret / 12))) * k + 0.005,
      1 - Math.exp(-dt * 23),
    );
    this.accumulated =
      still || !playing ? 0 : (cue?.stroke ?? Math.sin(phase * Math.PI * (this.bass ? 2 : 4)));
    const stroke = T.MathUtils.clamp(this.accumulated, -1, 1);
    this.fingering = T.MathUtils.lerp(this.fingering, layer / 4, 1 - Math.exp(-dt * 21));
    const position = this.fingering;
    const shift = (this.fretPosition - 0.36) / 0.2;
    // Release, travel, then settle on the next attack. Each finger has its own timing.
    const beat = playing && !still ? phase : 0;
    const subdivision = this.bass ? beat : beat * 2;
    const beatFraction = subdivision - Math.floor(subdivision);
    const lift = (delay: number) =>
      Math.sin(Math.PI * T.MathUtils.smoothstep(beatFraction, 0.36 + delay, 0.98 + delay)) ** 2;
    const release = lift(0);
    const accent = 0.5 + 0.5 * Math.sin(beat * Math.PI * 0.5);
    this.shape = this.bass
      ? [
          1.49 - 0.15 * release,
          1.41 + 0.21 * accent - 0.14 * lift(-0.07),
          1.53 - 0.16 * accent - 0.13 * lift(-0.12),
          1.32 + 0.23 * accent - 0.15 * lift(-0.03),
        ]
      : [
          1.26 - 0.12 * release,
          1.15 + 0.18 * accent - 0.14 * lift(-0.1),
          1.29 - 0.36 * lift(-0.065),
          1.19 + 0.19 * accent - 0.19 * lift(-0.15),
        ];
    // Roll around the fretted note during a slide, then settle behind the neck.
    const slide = Math.tanh((this.fretPosition-previousFret)/Math.max(.001,dt));
    // Let the elbow rotate under a raised neck rather than bending only the wrist.
    const neckLift = T.MathUtils.clamp(this.guitar.rotation.z - 0.5, -0.35, 0.35);
    const roll = (this.bass ? .26*(position-.5)+.14*slide+.08*release
      : .16*(position-.5)+.085*slide+.04*release) - .27*neckLift;
    const strum = this.accumulated * (this.bass ? 0.008 : 0.037 + 0.011 * accent);
    const bass = this.bass;
    // Use one relaxed two-finger reference for the palm, independent of the playing digit.
    const pinch = new T.Vector3(bass ? -0.022 : 0.014, bass ? 0.001 : strum, stringZ + (bass ? .009 : .003));
    if (this.pick) {
      this.pick.position.copy(pinch);
      this.pick.rotation.set(0.84 + strum * 3, 0, 0.46);
      pinch.add(new T.Vector3(0, 0.021, 0).applyQuaternion(this.pick.quaternion));
    }
    for (let pass = 0; pass < 5; pass++) {
      const pickError = this.contact(
        this.picking,
        pinch.clone(),
        bass ? new T.Vector3(0.29,-0.94,-0.38) : new T.Vector3(0.6 + stroke * 0.16, -0.81 + stroke * 0.12, -0.45),
        bass ? new T.Vector3(-1.65, -0.65, 1.56) : new T.Vector3(-1.63, -0.72 + .17 * stroke, 1.49 - .18 * neckLift),
        !!cue?.alternate && bass,
        false,
      );
      const fretError = this.contact(
        this.fretting,
        new T.Vector3(
          this.fretPosition,
          (this.bass ? 0.0165 : 0.0175) - position * (this.bass ? 0.022 : 0.021),
          stringZ - 0.012 * (this.fretPosition - 0.512 * k) + 0.001,
        ),
        new T.Vector3(
          -0.29 - 0.42 * position + 0.1 * shift + 0.08 * release + roll,
          0.72,
          (bass ? 0.43 : 0.64) - roll*.75 - 0.08 * shift + 0.08 * accent,
        ),
        new T.Vector3((bass ? 0.19 : 0.38) + roll * 1.55 + 0.24 * shift + 0.12 * release, -1 - neckLift*.55, -0.62 + neckLift*.48),
        false,
        true,
      );
      if (pass === 4 || Math.max(this.errors.x, this.errors.y) < 0.001) break;
      const correction = this.errors.x > this.errors.y ? pickError : fretError;
      if (correction.z < 0) {
        const inPlane = Math.hypot(correction.x, correction.y);
        correction.multiplyScalar(Math.min(2.4, correction.length() / Math.max(0.0001, inPlane)));
        correction.z = 0;
      }
      this.guitar.position.add(correction);
      this.guitar.updateWorldMatrix(true, true);
    }
    // Seat the fingertips independently. Blend fingerings with lane changes while the hand travels.
    const span = (this.fretPosition + 0.22 * k) * (1 - Math.pow(2, -2 / 12));
    const fretPad = (digit: number, distance: number, lane: number, lift: number) => {
      const x = this.fretPosition - distance;
      const z = stringZ - 0.012 * (x - 0.512 * k);
      this.fretting.guideDigit(this.guitar.localToWorld(new T.Vector3(x, lane, z + 0.004 + lift)), digit);
    };
    if (bass) {
      fretPad(2, span * (0.24 + 0.14 * position), 0.0055, 0.015 * (1 - position) + 0.009 * release);
      fretPad(3, span * (0.54 + 0.16 * position), -0.0055, 0.015 * position + 0.007 * accent);
      fretPad(4, span * 0.75, -0.0105, 0.009 + 0.01 * lift(-0.1));
    } else {
      fretPad(
        2,
        span * (0.29 + 0.19 * position),
        0.0105 - position * 0.014,
        0.018 * (1 - position) + 0.007 * lift(-0.08),
      );
      fretPad(
        3,
        span * (0.78 - 0.19 * position),
        0.0105 - position * 0.021,
        0.018 * position + 0.006 * release,
      );
      fretPad(4, span * (0.89 - 0.2 * position), -0.0105, 0.012 * position + 0.009 * lift(-0.12));
    }
    this.fretting.guideDigit(
      this.guitar.localToWorld(
        new T.Vector3(this.fretPosition + (bass ? -0.008 + roll*.052 : 0.009 + roll*.045), bass ? 0.009-roll*.035 : 0.019-roll*.029, -0.016),
      ),
    );
    if (bass) {
      // Play through the string, release, and return around it instead of dragging back.
      const u = beatFraction;
      const follow = T.MathUtils.smootherstep(u, 0, .22);
      const recover = T.MathUtils.smootherstep(u, .24, .86);
      const prepare = T.MathUtils.smootherstep(u, .55, 1);
      for (const digit of [1, 2]) {
        const active = digit === (cue?.alternate ? 2 : 1);
        const restY = -.008;
        const y = active ? .015*follow*(1-recover) + restY*recover : restY*(1-prepare);
        const clearance = active ? .011*T.MathUtils.smootherstep(u, .07, .32) : .011*(1-prepare);
        const pad = new T.Vector3(digit === 1 ? -.011 : -.033, y, stringZ+.003+clearance);
        this.picking.guideDigit(this.guitar.localToWorld(pad), digit);
      }
    }
    this.picking.guideDigit(
      this.guitar.localToWorld(
        bass ? new T.Vector3(-0.004, 0.038, stringZ + 0.003) : pinch.add(new T.Vector3(0.004, 0.002, -0.003)),
      ),
    );
    this.rockArm(phase, still, playing, dt);
  }

  private strumWeight = 0;

  // Genjrengan dari lengan, ditumpuk sesudah posisi gitar selesai dihitung supaya gitar tidak ikut terseret.
  private rockArm(phase: number, still: boolean, playing: boolean, dt: number) {
    this.strumWeight = still ? 0 : this.strumWeight + ((playing ? 1 : 0) - this.strumWeight) * (1 - Math.exp(-dt * 5));
    const w = this.strumWeight;
    if (w < 0.001) return;
    if (this.bass) return; // jari bass sudah punya gerak sendiri
    // Satu genjrengan per beat; ayunan besar hanya sesekali, dari bahu dan siku.
    const down = Math.sin(phase * Math.PI * 2);
    const offset = new T.Vector3(0, 0.045 * down * w, 0);
    const { shoulder, elbow, wrist } = this.picking;
    wrist.updateWorldMatrix(true, true);
    const goal = this.guitar.localToWorld(
      this.guitar.worldToLocal(wrist.getWorldPosition(new T.Vector3())).add(offset),
    );
    const pole = elbow.getWorldPosition(new T.Vector3()).sub(shoulder.getWorldPosition(new T.Vector3()));
    // Rotasi lokal pergelangan dibiarkan, supaya kulitnya tidak terpelintir jadi gepeng.
    solveArm(this.picking, goal, pole);
    this.pick?.position.add(offset);
  }

  private contact(
    hand: Hand,
    point: T.Vector3,
    fingers: T.Vector3,
    pole: T.Vector3,
    alternate: boolean,
    left: boolean,
  ) {
    hand.curl(
      this.bass ? 0.46 + 0.24 * this.accumulated * (alternate ? -1 : 1) : 1.29,
      left
        ? this.shape
        : this.bass
          ? [0.95, 1.04, 1.62, 1.77]
          : [1.31, 1.48 + 0.12 * this.accumulated, 1.61 + 0.09 * this.accumulated, 1.68 + 0.07 * this.accumulated],
    );
    const guitarOrientation = this.guitar.getWorldQuaternion(new T.Quaternion());
    const orientation = guitarOrientation
      .clone()
      .multiply(frame(fingers, left ? new T.Vector3(-0.33, 0, 1) : front))
      .multiply(hand.restFrame.clone().invert());
    const tip = hand.tip;
    hand.wrist.updateWorldMatrix(true, true);
    hand.surface.updateWorldMatrix(true, false);
    tip.offset.copy(
      hand.wrist.worldToLocal(
        hand.surface.localToWorld(hand.surface.getVertexPosition(tip.vertex, new T.Vector3())),
      ),
    );
    if (this.bass && !left) {
      const second = hand.wrist.worldToLocal(
        hand.surface.localToWorld(hand.surface.getVertexPosition(hand.alternateTip.vertex, new T.Vector3())),
      );
      tip.offset.lerp(second, 0.5);
    }
    const scale = hand.wrist.getWorldScale(new T.Vector3());
    const target = this.guitar.localToWorld(point);
    const localOffset = tip.offset.clone().multiply(scale);
    const axis = new T.Vector3(1, 0, 0).applyQuaternion(hand.restFrame);
    const bendPole = pole.applyQuaternion(guitarOrientation);
    const maxBend = left ? (this.bass ? 0.46 : 0.59) + 0.085 * T.MathUtils.clamp((this.shape[3]! - 0.95) * 3, -1, 1) : 0.56;
    // Solve the forearm and metacarpal together, keeping the finger on its contact.
    for (let n = 0; n < 4; n++) {
      const wristGoal = target.clone().sub(localOffset.clone().applyQuaternion(orientation));
      const desiredElbow = wristGoal
        .clone()
        .sub(hand.shoulder.getWorldPosition(new T.Vector3()))
        .addScaledVector(axis.clone().applyQuaternion(orientation), -0.26);
      const guide = left
        ? desiredElbow.normalize().multiplyScalar(1.8).addScaledVector(bendPole, 0.12)
        : bendPole;
      solveArm(hand, wristGoal, guide, left ? undefined : this.guitar);
      if (n === 3) break;
      const forearm = hand.wrist
        .getWorldPosition(new T.Vector3())
        .sub(hand.elbow.getWorldPosition(new T.Vector3()))
        .normalize();
      const palm = axis.clone().applyQuaternion(orientation);
      const angle = palm.angleTo(forearm);
      if (angle <= maxBend) break;
      const turn = new T.Quaternion().setFromUnitVectors(palm, forearm);
      turn.rotateTowards(
        new T.Quaternion(),
        maxBend + (left ? 0.19 : this.bass ? 0.84 : 0.42) * (angle - maxBend),
      );
      orientation.premultiply(turn);
    }
    hand.wrist.quaternion.copy(
      hand.elbow.getWorldQuaternion(new T.Quaternion()).invert().multiply(orientation),
    );
    hand.wrist.updateWorldMatrix(true, true);
    const vertex = hand.surface.getVertexPosition(tip.vertex, new T.Vector3());
    hand.surface.localToWorld(vertex);
    if (this.bass && !left)
      vertex.lerp(
        hand.surface.localToWorld(hand.surface.getVertexPosition(hand.alternateTip.vertex, new T.Vector3())),
        0.5,
      );
    const error = vertex.distanceTo(target);
    if (left) this.errors.y = error;
    else this.errors.x = error;
    const parent = this.guitar.parent!;
    return parent.worldToLocal(vertex).sub(parent.worldToLocal(target));
  }
}


import * as T from "three";
import type { PerformerMesh } from "./audience";

export function bindHands(body: PerformerMesh, source: T.Mesh<T.BufferGeometry, T.MeshStandardMaterial>) {
  const bones = body.skeleton.bones;
  const material = source.material;
  material.color.setRGB(1.25, 1.72, 2.02);
  const ids = new Map(bones.map((bone, i) => [bone.name.replace("mixamorig", ""), i]));
  for (const sign of [-1, 1]) {
    const name = (sign < 0 ? "Right" : "Left") + "Hand";
    const g = source.geometry.clone(),
      p = g.getAttribute("position");
    const index: number[] = [],
      weight: number[] = [];
    const tips: number[] = [];
    const furthest = [-1, -1, -1, -1, -1];
    const digits = ["Thumb", "Index", "Middle", "Ring", "Pinky"];
    for (let k = 0; k < p.count; k++) {
      const x = p.getX(k),
        y = p.getY(k),
        z = p.getZ(k);
      const digit =
        x > 0.21 + Math.max(0, y - 0.2) * 0.11 ? 0 : x > 0.006 ? 1 : x > -0.165 ? 2 : x > -0.322 ? 3 : 4;
      const thumb = digit === 0;
      const start = [-0.09, 0.272, 0.28, 0.25, 0.21][digit]!;
      const end = [0.49, 0.91, 0.955, 0.87, 0.68][digit]!;
      const f = (y - start) / (end - start);
      const length = thumb ? 0.816 + 0.09 * f : 0.789 + (y + 0.342) * 0.163;
      const depth = (x + 0.069) * 0.142 - 0.074;
      const bend = thumb ? T.MathUtils.smoothstep(f, 0, 1) : 0;
      const X = thumb
        ? T.MathUtils.lerp(0.789 + (y + 0.342) * 0.163, length, T.MathUtils.smoothstep(f, 0, 0.4))
        : length;
      p.setXYZ(k, sign * X, 0.593 - 0.145 * z - 0.048 * bend, depth);
      if (f > furthest[digit]!) {
        tips[digit] = k;
        furthest[digit] = f;
      }
      const base = ids.get(name)!;
      const a = ids.get(name + digits[digit] + "1")!;
      const joint = f < 0.24 ? 0 : f < 0.58 ? 1 : 2;
      const pivot = [0, 0.397, 0.728][joint]!;
      const t = T.MathUtils.smoothstep(f, pivot - 0.125, pivot + 0.125);
      index.push(joint === 0 ? base : a + joint - 1, a + joint, 0, 0);
      weight.push(1 - t, t, 0, 0);
    }
    const elements = g.index!,
      kept: number[] = [];
    for (let i = 0; i < elements.count; i += 3) {
      const a = elements.getX(i),
        b = elements.getX(i + 1),
        c = elements.getX(i + 2);
      if (Math.min(...[a, b, c].map((j) => Math.abs(p.getX(j)))) < 0.777) continue;
      kept.push(a, sign < 0 ? b : c, sign < 0 ? c : b);
    }
    g.setIndex(kept);
    g.setAttribute("skinIndex", new T.Uint16BufferAttribute(index, 4));
    g.setAttribute("skinWeight", new T.Float32BufferAttribute(weight, 4));
    g.computeVertexNormals();
    const hand = new T.SkinnedMesh(g, material);
    hand.name = name + "Surface";
    hand.userData.tips = tips;
    hand.bind(body.skeleton, body.bindMatrix);
    hand.frustumCulled = false;
    body.parent!.add(hand);

    const leather = new T.MeshStandardMaterial({ color: 0x251c1b, roughness: 0.63, side: T.DoubleSide });
    const seam = new T.LatheGeometry(
      [
        [-0.037, 0.032],
        [-0.034, 0.041],
        [-0.03, 0.042],
        [-0.026, 0.041],
        [0.008, 0.045],
        [0.014, 0.046],
        [0.019, 0.047],
        [0.024, 0.044],
        [0.029, 0.028],
      ].map(([d, r]) => new T.Vector2(r!, d!)),
      32,
    );
    seam.rotateZ(-Math.PI / 2);
    // Keep each leather cross section round through forearm twist.
    const points = seam.getAttribute("position");
    const rest = points.clone();
    const forearm = ids.get(name.replace("Hand", "ForeArm"))!;
    const wrist = ids.get(name)!;
    const cuff = new T.Mesh(seam, leather);
    cuff.frustumCulled = false;
    const relative = new T.Matrix4(),
      turn = new T.Quaternion(),
      tangent = new T.Quaternion();
    const offset = new T.Vector3(),
      scale = new T.Vector3(),
      v = new T.Vector3();
    const fore = new T.Matrix4(),
      palm = new T.Matrix4();
    const center = new T.Vector3(),
      end = new T.Vector3();
    const previous = new T.Matrix4(),
      lastFore = new T.Matrix4();
    cuff.updateMatrixWorld = (force) => {
      T.Mesh.prototype.updateMatrixWorld.call(cuff, force);
      const pose = (id: number, m: T.Matrix4) =>
        m
          .copy(cuff.matrixWorld)
          .invert()
          .multiply(bones[id]!.matrixWorld)
          .multiply(body.skeleton.boneInverses[id]!)
          .multiply(body.bindMatrix);
      pose(forearm, fore);
      pose(wrist, palm);
      relative.copy(fore).invert().multiply(palm).decompose(offset, turn, scale);
      if (previous.equals(relative) && lastFore.equals(fore)) return;
      lastFore.copy(fore);
      previous.copy(relative);
      for (let n = 0; n < points.count; n++) {
        const d = rest.getX(n),
          t = T.MathUtils.smoothstep(d, -0.03, 0.032);
        center.set(sign * (0.77 + d), 0.593, -0.074);
        end.copy(center).applyMatrix4(relative);
        center.lerp(end, t);
        tangent.identity().slerp(turn, t);
        v.set(0, rest.getY(n), rest.getZ(n)).applyQuaternion(tangent).add(center).applyMatrix4(fore);
        points.setXYZ(n, v.x, v.y, v.z);
      }
      points.needsUpdate = true;
      seam.computeVertexNormals();
    };
    body.parent!.add(cuff);
  }
}

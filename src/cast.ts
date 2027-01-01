import { bindHands } from "./digits";
import { tailor } from "./tailor";
import * as T from "three";
import type { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import type { PerformerMesh } from "./audience";

const cast = [
  ["biker-in-leather-vest", -0.064, -0.074, 1.07, 0x782b21],
  ["woman-in-leather-jacket", 0.034, -0.036, 0.83, 0x294660],
  ["young-man-in-leather-jacket", 0.004, 0.006, 0.99, 0x703329],
  ["woman-in-streetwear", -0.022, 0.04, 0.86, 0x532938],
  ["man-with-long-hair", 0, -0.005, 0.96, 0x414532],
] as const;

function crop(g: T.BufferGeometry, keep: (x: number, y: number, z: number) => boolean) {
  const p = g.getAttribute("position"),
    index = g.index!,
    kept: number[] = [];
  const ok = (k: number) => keep(p.getX(k), p.getY(k), p.getZ(k));
  for (let i = 0; i < index.count; i += 3) {
    const a = index.getX(i),
      b = index.getX(i + 1),
      c = index.getX(i + 2);
    if (ok(a) && ok(b) && ok(c)) kept.push(a, b, c);
  }
  g.setIndex(kept);
}
function source(root: T.Object3D) {
  const m = root.getObjectByProperty("isMesh", true) as T.Mesh<T.BufferGeometry, T.MeshStandardMaterial>;
  const mat = m.material.clone();
  mat.roughness = 0.84;
  mat.metalness = 0;
  mat.normalScale.setScalar(0.55);
  return new T.Mesh(m.geometry.clone(), mat);
}
export function castLoader(loader: GLTFLoader) {
  const hand = loader.loadAsync("/cast/hand.glb");
  const body = loader.loadAsync("/cast/a-pose-male-character.glb");
  return async (model: T.Group, idx: number) => {
    const [name, cx, cz, width, tint] = cast[idx]!;
    const [base, portrait] = await Promise.all([body, loader.loadAsync("/cast/" + name + ".glb")]);
    const rig = model.getObjectByName("Beta_Surface") as T.SkinnedMesh;
    const skeleton = rig.skeleton;
    const ids = new Map(skeleton.bones.map((b, i) => [b.name.replace("mixamorig", ""), i]));
    const torso = source(base.scene),
      g = torso.geometry,
      p = g.getAttribute("position");
    crop(g, (_, y) => y < 0.655);
    const joints: number[] = [],
      weights: number[] = [],
      colors: number[] = [];
    const smooth = T.MathUtils.smoothstep;
    for (let k = 0; k < p.count; k++) {
      let x = Math.abs(p.getX(k)),
        y = p.getY(k),
        z = p.getZ(k);
      const sign = Math.sign(p.getX(k)),
        side = sign < 0 ? "Right" : "Left";
      const fabric = y > 0.034 && y < 0.643 && (x < 0.216 || y > 0.385);
      const col = new T.Color();
      if (y < 0.04 && x < 0.27) col.setRGB(0.024, 0.026, 0.036);
      if (fabric) col.setHex(tint).multiplyScalar(4.6);
      if (idx === 0 && x > 0.25 && y < 0.405 && y > 0.134) {
        const path = 1.7 * x + y + 0.12 * Math.sin(54 * y + 32 * z);
        if (Math.sin(58 * path) > -0.1 || Math.abs(y - 0.168) < 0.014) col.setRGB(0.063, 0.075, 0.072);
      }
      if (idx === 3 && x > 0.26 && y < 0.446 && y > 0.063) {
        const check = (Math.floor(y * 52) + Math.floor(z * 48)) % 2 === 0;
        col.setRGB(check ? 0.032 : 0.079, 0.037, 0.072);
      }
      if (idx === 4 && x > 0.28 && Math.abs(y - 0.215) < 0.044) col.setRGB(0.046, 0.037, 0.038);
      if (y > 0.59 && z < -0.045) col.setRGB(0.06, 0.05, 0.05);
      colors.push(col.r, col.g, col.b);
      const arm =
        smooth(
          x,
          0.16 + Math.min(0.079, Math.max(0, 0.37 - y) * 0.48),
          0.251 + Math.min(0.05, Math.max(0, 0.37 - y) * 0.45),
        ) *
        smooth(y, -0.28, -0.2) *
        (1 - smooth(y, 0.51, 0.66));
      const u = x - 0.196,
        v = 0.51 - y;
      const along = 0.41 * u + 0.912 * v,
        across = 0.912 * u - 0.41 * v;
      const fitted =
        x * width * (1 - (idx === 1 || idx === 3 ? 0.09 : 0) * Math.exp(-((y - 0.18) ** 2) / 0.016));
      x = T.MathUtils.lerp(fitted, 0.19 + 1.1 * along, arm);
      z = T.MathUtils.lerp(z * width + 0.025, z - 0.05 * smooth(along, 0.36, 0.63), arm);
      y = T.MathUtils.lerp(
        y * 1.076 + 0.02,
        0.593 + across - 0.025 * smooth(along, 0.34, 0.52) + 0.054 * smooth(along, 0.52, 0.68),
        arm,
      );
      const elbowFit = Math.exp(-(((x - 0.475) / 0.112) ** 2));
      y = T.MathUtils.lerp(y, 0.593 + (y - 0.593) * 1.12, elbowFit);
      z = T.MathUtils.lerp(z, -0.074 + (z + 0.074) * 1.16, elbowFit);
      const wristFit = smooth(x, 0.635, 0.78);
      y = T.MathUtils.lerp(y, 0.593 + (y - 0.593) * 0.76, wristFit);
      z = T.MathUtils.lerp(z, -0.074 + (z + 0.074) * 0.79, wristFit);
      let a = "Hips",
        b = "Spine",
        t = smooth(y, 0.1, 0.3);
      if (arm > 0.25 && x > 0.16) {
        if (x < 0.32) {
          a = "Spine2";
          b = side + "Arm";
          t = smooth(x, 0.15, 0.26);
        } else if (x < 0.65) {
          a = side + "Arm";
          b = side + "ForeArm";
          t = smooth(x, 0.405, 0.535);
        } else {
          a = side + "ForeArm";
          b = side + "Hand";
          t = smooth(x, 0.72, 0.808);
        }
      } else if (y > 0.57) {
        a = "Spine2";
        b = "Head";
        t = smooth(y, 0.59, 0.742);
      } else if (y > 0.3) {
        a = "Spine";
        b = "Spine2";
        t = smooth(y, 0.3, 0.49);
      } else if (y < 0.1) {
        if (y > -0.21) {
          b = side + "UpLeg";
          t = (1 - smooth(y, -0.095, 0.1)) * smooth(x, 0.002, 0.075);
        } else if (y > -0.7) {
          a = side + "UpLeg";
          b = side + "Leg";
          t = 1 - smooth(y, -0.505, -0.33);
        } else {
          a = side + "Leg";
          b = side + "Foot";
          t = 1 - smooth(y, -0.93, -0.825);
        }
      }
      p.setXYZ(k, sign * x, y, z);
      joints.push(ids.get(a)!, ids.get(b)!, 0, 0);
      weights.push(1 - t, t, 0, 0);
    }
    crop(g, (x) => Math.abs(x) < 0.795);
    g.setAttribute("skinIndex", new T.Uint16BufferAttribute(joints, 4));
    g.setAttribute("skinWeight", new T.Float32BufferAttribute(weights, 4));
    g.setAttribute("color", new T.Float32BufferAttribute(colors, 3));
    g.computeVertexNormals();
    torso.material.vertexColors = true;
    const artist: PerformerMesh = new T.SkinnedMesh(g, torso.material);
    artist.name = "Performer";
    artist.bind(skeleton, rig.bindMatrix);
    artist.frustumCulled = false;
    rig.visible = false;
    const helper = model.getObjectByName("Beta_Joints");
    if (helper) helper.visible = false;
    model.add(artist);
    bindHands(artist, source((await hand).scene));
    tailor(artist, idx, width);
    const head = source(portrait.scene);
    crop(head.geometry, (x, y) => y > 0.624 && Math.abs(x - cx) < 0.085 + smooth(y, 0.645, 0.697) * 0.069);
    head.geometry.translate(-cx, 0.014, -cz + 0.015);
    const shade = [];
    const original = head.geometry.getAttribute("position");
    for (let k = 0; k < original.count; k++) {
      const y = original.getY(k),
        z = original.getZ(k);
      const v = 0.05 + 0.95 * smooth(y, 0.665, z < 0 ? 0.728 : 0.69);
      shade.push(v, v, v);
    }
    head.geometry.setAttribute("color", new T.Float32BufferAttribute(shade, 3));
    head.material.vertexColors = true;
    const neck = head.geometry.getAttribute("position");
    for (let k = 0; k < neck.count; k++) {
      const taper = 0.68 + 0.32 * smooth(neck.getY(k), 0.644, 0.715);
      neck.setXYZ(k, neck.getX(k) * taper, neck.getY(k), neck.getZ(k) * taper);
    }
    const anchor = new T.Group(),
      id = ids.get("Head")!;
    anchor.applyMatrix4(skeleton.boneInverses[id]!);
    skeleton.bones[id]!.add(anchor);

    // Relative facial targets follow the portrait rather than the body pose.
    const fp = head.geometry.getAttribute("position");
    const jaw = [],
      brow = [];
    for (let i = 0; i < fp.count; i++) {
      const x = fp.getX(i),
        y = fp.getY(i),
        z = fp.getZ(i);
      const face = smooth(z, 0.065, 0.113) * (1 - smooth(Math.abs(x), 0.039, 0.081));
      const lower = face * smooth(y, 0.675, 0.712) * (1 - smooth(y, 0.741, 0.769));
      jaw.push(x * lower * 0.054, -0.023 * lower, -0.006 * lower);
      const ridge = face * Math.exp(-(((y - 0.853) / 0.019) ** 2));
      brow.push(0, ridge * (x < 0 ? 0.006 : 0.003), 0.001 * ridge);
    }
    head.geometry.morphTargetsRelative = true;
    head.geometry.morphAttributes.position = [
      new T.Float32BufferAttribute(jaw, 3),
      new T.Float32BufferAttribute(brow, 3),
    ];
    head.updateMorphTargets();
    head.name = "Portrait";
    head.frustumCulled = false;
    anchor.add(head);
    const mouth = new T.Group();
    mouth.name = "mouthTarget";
    mouth.position.set(0, 0.758, 0.124);
    anchor.add(mouth);
    return artist;
  };
}

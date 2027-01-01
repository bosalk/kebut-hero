import * as T from "three";
import type { PerformerMesh } from "./audience";

// Garment panels follow the same bind-space landmarks as the shoulders and pelvis.
export function tailor(body: PerformerMesh, role: number, width: number) {
  const c = document.createElement("canvas");
  c.width = 1024;
  c.height = 768;
  const ctx = c.getContext("2d")!;
  const accents = ["#bc4934", "#cf803d", "#e1bf83", "#d17995", "#b8ab74"];
  const accent = accents[role]!;
  ctx.fillStyle = ["#211d1e", "#223549", "#481c22", "#341f31", "#303328"][role]!;
  ctx.fillRect(0, 0, 1024, 768);
  let seed = 91;
  function rand() {
    return (seed = (seed * 16807) % 2147483647) / 2147483647;
  }
  for (let i = 0; i < 52000; i++) {
    ctx.fillStyle = rand() > 0.5 ? "#ffffff10" : "#0000002b";
    ctx.fillRect(rand() * 1024, rand() * 768, 1 + rand() * 4, 1.5);
  }
  const line = (x: number, y: number, u: number, v: number, color: string, w: number) => {
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(u, v);
    ctx.strokeStyle = color;
    ctx.lineWidth = w;
    ctx.stroke();
  };
  for (const side of [-1, 1]) {
    const x = 512 + side * 108;
    line(x, 0, x + side * 32, 768, "#0007", 7);
    line(x + side * 6, 0, x + side * 38, 768, accent, 1);
    line(512 + side * 31, 283, x, 258, "#100f14", 12);
    line(512 + side * 31, 278, x, 253, accent, 3);
    for (let j = 0; j < 6; j++) {
      ctx.fillStyle = "#bbae9b";
      ctx.beginPath();
      ctx.arc(x + side * j * 10, 94 + j * 5, 3, 0, Math.PI * 2);
      ctx.fill();
    }
    if (role === 1 || role === 2) {
      ctx.beginPath();
      ctx.moveTo(512 + side * 63, 0);
      ctx.lineTo(x, 135);
      ctx.lineTo(512 + side * 72, 139);
      ctx.lineTo(x, 159);
      ctx.lineTo(512, 420);
      ctx.fillStyle = "#151419";
      ctx.fill();
      ctx.strokeStyle = "#ad967c";
      ctx.lineWidth = 2;
      ctx.stroke();
    }
  }
  line(512, 0, 512, 768, "#0d0b0d", 14);
  for (let y = 310; y < 752; y += 6) line(508, y, 516, y + 1, "#ac9c87", 3);
  for (let y = 678; y < 750; y += 52) line(0, y, 1024, y, "#08080c", 6);
  const map = new T.CanvasTexture(c);
  map.colorSpace = T.SRGBColorSpace;
  map.anisotropy = 4;
  const pos: number[] = [],
    uv: number[] = [],
    indices: number[] = [],
    weights: number[] = [],
    bones: number[] = [];
  const rings = 42,
    segments = 80;
  for (let j = 0; j <= rings; j++)
    for (let k = 0; k <= segments; k++) {
      const t = j / rings,
        u = k / segments,
        a = (u - 0.5) * 2 * Math.PI;
      const shoulder = T.MathUtils.smoothstep(t, 0.74, 0.925);
      const neck = T.MathUtils.smoothstep(t, 0.9, 1);
      const fold = 0.004 * Math.sin(45 * t + Math.sin(4 * a) * 3) + 0.003 * Math.cos(73 * t + 7 * a);
      const radius = width * (0.218 - 0.013 * Math.sin(t * 5) + fold);
      const opening =
        (role === 2 ? 0.45 : role === 4 ? 0.38 : role === 0 ? 0.32 : 0.18) * Math.max(0, Math.cos(a)) ** 14;
      const y = [0.06, 0.12, -0.048, 0.095, 0.04][role]! * (1 - t) + t * 0.683 - opening * t ** 3;
      const x = (radius - 0.038 * shoulder - 0.09 * neck) * Math.sin(a);
      const z = (width * (0.198 - 0.022 * t) + fold - 0.071 * neck) * Math.cos(a) + 0.005;
      pos.push(x, y, z);
      uv.push(u, t);
      const b = y < 0.325 ? 0 : 1,
        w = T.MathUtils.smoothstep(y, b === 0 ? 0.1 : 0.325, b === 0 ? 0.325 : 0.48);
      bones.push(b, b === 0 ? 1 : 3, 0, 0);
      weights.push(1 - w, w, 0, 0);
      const i = j * (segments + 1) + k;
      if (j && k) indices.push(i - segments - 2, i - segments - 1, i, i - segments - 2, i, i - 1);
    }
  const geo = new T.BufferGeometry();
  geo.setAttribute("position", new T.Float32BufferAttribute(pos, 3));
  geo.setAttribute("uv", new T.Float32BufferAttribute(uv, 2));
  geo.setAttribute("skinIndex", new T.Uint16BufferAttribute(bones, 4));
  geo.setAttribute("skinWeight", new T.Float32BufferAttribute(weights, 4));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  const vest = new T.SkinnedMesh(
    geo,
    new T.MeshStandardMaterial({ map, roughness: role === 2 ? 0.54 : 0.79, side: T.DoubleSide }),
  );
  vest.name = "Jacket";
  vest.frustumCulled = false;
  vest.bind(body.skeleton, body.bindMatrix);
  body.parent!.add(vest);
  const collar = new T.Group();
  collar.applyMatrix4(body.skeleton.boneInverses[4]!);
  body.skeleton.bones[4]!.add(collar);
  const textile = new T.MeshStandardMaterial({ color: role === 1 ? 0x181415 : 0x111114, roughness: 0.81 });
  const trim = new T.Mesh(new T.TorusGeometry(0.098, 0.019, 10, 40), textile);
  trim.rotation.x = 1.71;
  trim.position.set(0, 0.666, 0.006);
  trim.scale.x = width;
  collar.add(trim);
  if (role === 1 || role === 2 || role === 4) {
    const silver = new T.MeshStandardMaterial({
      color: role === 2 ? 0xd8a665 : 0xb8b5ac,
      metalness: 0.55,
      roughness: 0.36,
    });
    const path = [];
    for (let i = 0; i <= 32; i++) {
      const k = i / 16 - 1;
      path.push(
        new T.Vector3(k * 0.112 * width, 0.47 + 0.19 * Math.abs(k) ** 1.8, 0.19 * width - 0.161 * k * k),
      );
    }
    const chain = new T.Mesh(new T.TubeGeometry(new T.CatmullRomCurve3(path), 36, 0.003, 5), silver);
    const plate = new T.Mesh(new T.OctahedronGeometry(0.017), silver);
    plate.scale.set(0.76, 1.6, 0.27);
    plate.position.set(0, 0.451, 0.19 * width);
    const chest = new T.Group();
    chest.applyMatrix4(body.skeleton.boneInverses[3]!);
    body.skeleton.bones[3]!.add(chest);
    chest.add(chain, plate);
  }
}

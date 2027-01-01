import * as T from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { grille } from "./venue";

// Recessed industrial bays behind the backline. Merge static ironwork by finish.
export function backline(stage: T.Group) {
  const trim: T.BufferGeometry[] = [],
    frame: T.BufferGeometry[] = [],
    faces: T.BufferGeometry[] = [];
  const box = (x: number, y: number, z: number, w: number, h: number, d: number) =>
    new T.BoxGeometry(w, h, d).translate(x, y, z);
  const canvas = document.createElement("canvas");
  canvas.width = 1024;
  canvas.height = 512;
  const ctx = canvas.getContext("2d")!;
  ctx.fillStyle = "#171719";
  ctx.fillRect(0, 0, 1024, 512);
  let state = 637;
  const random = () => (state = (state * 16807) % 2147483647) / 2147483647;
  for (let i = 0; i < 16; i++)
    for (let j = -1; j < 13; j++) {
      const l = 12 + random() * 7;
      ctx.fillStyle = "hsl(18,15%," + l + "%)";
      ctx.fillRect(86 * j + 43 * (i % 2), i * 32, 84, 30);
    }
  for (let i = 0; i < 65000; i++) {
    ctx.fillStyle = random() < 0.5 ? "#0003" : "#fff1";
    ctx.fillRect(random() * 1024, random() * 512, 2, 2);
  }
  const brick = new T.CanvasTexture(canvas);
  brick.colorSpace = T.SRGBColorSpace;
  brick.wrapS = brick.wrapT = T.RepeatWrapping;
  brick.repeat.set(6, 4);
  const wall = new T.Mesh(
    box(0, 1, -3.77, 14, 6, 0.18),
    new T.MeshStandardMaterial({ map: brick, bumpMap: brick, bumpScale: 0.028, roughness: 0.93 }),
  );
  stage.add(wall);
  for (let i = -3; i <= 3; i++) {
    const x = i * 1.82;
    for (const side of [-1, 1]) {
      frame.push(box(x + side * 0.85, 0.94, -3.33, 0.14, 4.1, 0.31));
      trim.push(box(x + side * 0.85, 0.94, -3.16, 0.18, 4.1, 0.022));
      for (let j = 0; j < 12; j++)
        trim.push(
          new T.CylinderGeometry(0.016, 0.016, 0.04, 6)
            .rotateX(Math.PI / 2)
            .translate(x + side * 0.85, -0.72 + j * 0.31, -3.13),
        );
    }
    for (let j = 0; j < 3; j++)
      trim.push(
        new T.TorusGeometry(0.78 - j * 0.067, 0.019, 6, 40, Math.PI).translate(x, 1.05, -3.24 + j * 0.026),
      );
    for (let j = -4; j <= 4; j++) {
      const h = 1.97 + Math.sqrt(0.64 - (j * 0.154) ** 2);
      frame.push(box(x + j * 0.154, h / 2 - 0.98, -3.38, 0.025, h, 0.046));
    }
    frame.push(box(x, 1.04, -3.33, 1.63, 0.044, 0.05));
  }
  for (const d of [-1, 1]) {
    for (let i = 0; i < 4; i++) {
      const x = d * (3.34 + i * 0.44);
      frame.push(box(x, -0.61, -1.98, 0.41, 0.69, 0.52));
      faces.push(box(x, -0.61, -1.71, 0.372, 0.644, 0.014));
      for (const y of [-0.93, -0.29]) trim.push(box(x, y, -1.7, 0.41, 0.016, 0.018));
    }
    const sideWall = new T.Mesh(box(d * 7.18, 1, 0.5, 0.06, 7, 10), wall.material);
    stage.add(sideWall);
    for (let i = 0; i < 8; i++) {
      const z = -3.2 + i * 1.24;
      trim.push(box(d * 7.11, 1, z, 0.13, 6, 0.11));
      const panel = new T.Mesh(
        new T.PlaneGeometry(0.85, 1.86),
        new T.MeshBasicMaterial({ color: i % 3 ? 0x201e24 : 0x392729 }),
      );
      panel.rotation.y = (-d * Math.PI) / 2;
      panel.position.set(7.08 * d, 0.4, z + 0.6);
      stage.add(panel);
      for (let n = 0; n < 4; n++) frame.push(box(7.04 * d, -0.36 + n * 0.49, z + 0.6, 0.1, 0.05, 0.9));
    }
    const wedge = new T.Shape();
    wedge.moveTo(-0.22, 0);
    wedge.lineTo(-0.22, 0.09);
    wedge.lineTo(0.1, 0.32);
    wedge.lineTo(0.21, 0.32);
    wedge.lineTo(0.21, 0);
    wedge.closePath();
    const profile = new T.ExtrudeGeometry(wedge, {
      depth: 0.63,
      bevelSize: 0.009,
      bevelThickness: 0.009,
      bevelSegments: 2,
    })
      .translate(0, 0, -0.315)
      .rotateY(-Math.PI / 2);
    frame.push(profile.translate(d * 1.17, -0.947, 0.44));
    faces.push(new T.BoxGeometry(0.59, 0.014, 0.37).rotateX(-0.623).translate(d * 1.17, -0.733, 0.38));
    for (const x of [-0.27, 0.27]) trim.push(box(d * 1.17 + x, -0.79, 0.658, 0.019, 0.25, 0.016));
  }
  for (const [group, mat] of [
    [frame, new T.MeshStandardMaterial({ color: 0x131216, roughness: 0.82 })],
    [trim, new T.MeshStandardMaterial({ color: 0x514d49, roughness: 0.48, metalness: 0.55 })],
    [faces, new T.MeshStandardMaterial({ map: grille, roughness: 0.87 })],
  ] as const) {
    const m = new T.Mesh(mergeGeometries(group.map((g) => (g.index ? g.toNonIndexed() : g))), mat);
    m.receiveShadow = true;
    stage.add(m);
  }
}

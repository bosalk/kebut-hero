import * as T from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";

function texture(w: number, h: number, draw: (g: CanvasRenderingContext2D) => void) {
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  draw(c.getContext("2d")!);
  const t = new T.CanvasTexture(c);
  t.colorSpace = T.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}
const soft = texture(128, 128, (g) => {
  const r = g.createRadialGradient(64, 64, 0, 64, 64, 64);
  for (const [t, a] of [
    [0, 1],
    [0.09, 0.84],
    [0.27, 0.39],
    [0.53, 0.13],
    [1, 0],
  ] as const)
    r.addColorStop(t, "rgba(255,255,255," + a + ")");
  g.fillStyle = r;
  g.fillRect(0, 0, 128, 128);
});
export const shadowMap = texture(128, 128, (g) => {
  const r = g.createRadialGradient(64, 64, 0, 64, 64, 64);
  r.addColorStop(0, "#fff");
  r.addColorStop(0.52, "#ffffffab");
  r.addColorStop(1, "#ffffff00");
  g.fillStyle = r;
  g.fillRect(0, 0, 128, 128);
});
export function flare(parent: T.Object3D, color: number, w: number, h: number, strength: number) {
  const sp = new T.Sprite(
    new T.SpriteMaterial({
      map: soft,
      color,
      transparent: true,
      opacity: strength,
      depthWrite: false,
      blending: T.AdditiveBlending,
    }),
  );
  sp.scale.set(w, h, 1);
  parent.add(sp);
  return sp;
}

export function mural() {
  return texture(3072, 1024, (g) => {
    g.scale(2, 2);
    g.translate(768, 265);
    const wash = g.createRadialGradient(0, 20, 30, 0, 10, 675);
    wash.addColorStop(0, "#86162d");
    wash.addColorStop(0.44, "#410e38");
    wash.addColorStop(0.79, "#150c23");
    wash.addColorStop(1, "#070510");
    g.fillStyle = wash;
    g.fillRect(-768, -265, 1536, 512);
    for (let i = 0; i < 72; i++) {
      g.rotate(Math.PI / 36);
      g.fillStyle = i % 3 ? "#15091e60" : "#ff552814";
      g.beginPath();
      g.moveTo(0, 0);
      g.lineTo(850, 0);
      g.lineTo(850, 37);
      g.fill();
    }
    for (const sign of [-1, 1]) {
      g.save();
      g.scale(sign, 1);
      for (let i = 0; i < 7; i++) {
        g.fillStyle = i % 2 ? "#902334" : "#bc3435";
        const y = -88 + i * 31;
        g.beginPath();
        g.moveTo(36, y + 40);
        g.lineTo(539 - i * 53, y - 82 + i * 12);
        g.lineTo(471 - i * 48, y - 31 + i * 10);
        g.lineTo(45, y + 59);
        g.fill();
      }
      g.restore();
    }
    g.fillStyle = "#0c0818";
    g.beginPath();
    g.arc(0, 35, 152, 0, Math.PI * 2);
    g.fill();
    g.strokeStyle = "#f8883a";
    g.lineWidth = 4;
    g.stroke();
    g.fillStyle = "#d74531";
    g.fill(new Path2D("M15 -90 L-83 62 H-8 L-50 173 L92 9 H25 L89 -90Z"));
    g.save();
    g.transform(1, -0.038, -0.19, 1, 0, 0);
    g.font = "1000 83px Impact, Arial Black, sans-serif";
    g.textAlign = "center";
    g.lineJoin = "round";
    const gold = g.createLinearGradient(0, -162, 0, -90);
    gold.addColorStop(0, "#fff9d9");
    gold.addColorStop(0.59, "#ffd894");
    gold.addColorStop(0.61, "#ed7938");
    gold.addColorStop(1, "#ffce65");
    g.strokeStyle = "#ed4830";
    g.lineWidth = 20;
    g.strokeText("KEBUT HERO", 0, -96);
    g.strokeStyle = "#0c0613";
    g.lineWidth = 15;
    g.strokeText("KEBUT HERO", 0, -96);
    g.fillStyle = gold;
    g.fillText("KEBUT HERO", 0, -96);
    g.restore();
    for (let i = 0; i < 17000; i++) {
      g.fillStyle = i % 2 ? "#15061266" : "#fff4df19";
      g.fillRect(((i * 773.73) % 1536) - 768, ((i * 31.119) % 512) - 265, 1 + (i % 6), 1);
    }
    g.fillStyle = "#0604146a";
    for (let i = -265; i < 248; i += 3) g.fillRect(-768, i, 1536, 0.9);
  });
}
export const grille = texture(512, 256, (g) => {
  g.fillStyle = "#0e0b14";
  g.fillRect(0, 0, 512, 256);
  for (const x of [130, 382]) {
    const r = g.createRadialGradient(x, 131, 0, x, 131, 100);
    ["#716879", "#272434", "#100f16", "#4c4851", "#19141b", "#090711", "#72656d", "#110e15"].forEach((c, i) =>
      r.addColorStop([0, 0.28, 0.31, 0.69, 0.8, 0.91, 0.93, 1][i]!, c),
    );
    g.fillStyle = r;
    g.fillRect(x - 109, 22, 218, 218);
  }
  g.fillStyle = "#04030ac2";
  for (let i = 0; i < 512; i += 6) for (let j = 0; j < 256; j += 5) g.fillRect(i + (j % 2) * 3, j, 4, 3);
  g.strokeStyle = "#655d65";
  g.lineWidth = 4;
  g.strokeRect(6, 6, 500, 244);
  for (const x of [14, 498])
    for (const y of [14, 242]) {
      g.fillStyle = "#bbaaae";
      g.fillRect(x - 4, y - 4, 8, 8);
    }
  g.fillStyle = "#101018";
  g.fillRect(201, 22, 110, 28);
  g.fillStyle = "#e2cdad";
  g.font = "italic bold 21px Georgia";
  g.textAlign = "center";
  g.fillText("Overdrive", 256, 43);
});
export const ampFace = texture(512, 140, (g) => {
  g.fillStyle = "#15111b";
  g.fillRect(0, 0, 512, 140);
  g.fillStyle = "#be925a";
  g.fillRect(12, 77, 488, 47);
  g.font = "bold italic 45px Georgia";
  g.textAlign = "center";
  g.fillStyle = "#fff3ce";
  g.fillText("Overdrive", 256, 56);
  for (let i = 0; i < 13; i++) {
    g.fillStyle = i === 0 ? "#ff1c0f" : "#171322";
    g.beginPath();
    g.arc(39 + i * 36, 99, 11, 0, 6.29);
    g.fill();
    g.fillStyle = "#fff";
    g.fillRect(38 + i * 36, 89, 2, 8);
  }
});
export function infrastructure(stage: T.Group, metal: T.Material) {
  const tubes: T.BufferGeometry[] = [],
    rubber: T.BufferGeometry[] = [];
  function line(x: number, y: number, z: number, X: number, Y: number, Z: number, r = 0.014) {
    const a = new T.Vector3(x, y, z),
      b = new T.Vector3(X, Y, Z),
      dir = b.clone().sub(a);
    const tube = new T.CylinderGeometry(r, r, dir.length(), 7);
    tube.applyQuaternion(new T.Quaternion().setFromUnitVectors(new T.Vector3(0, 1, 0), dir.normalize()));
    tube.translate(...a.lerp(b, 0.5).toArray());
    tubes.push(tube);
  }
  for (const sign of [-1, 1]) {
    for (const x of [3.49, 3.78, 4.97, 5.31]) {
      line(sign * x, -0.96, -1.99, sign * x, 2.62, -1.99, 0.034);
      if (x === 3.49 || x === 4.97)
        for (let i = 0; i < 10; i++) {
          const w = x === 3.49 ? 0.29 : 0.34;
          line(sign * x, -0.96 + i * 0.36, -1.99, sign * (x + w), -0.6 + i * 0.36, -1.99);
          line(sign * (x + w), -0.96 + i * 0.36, -1.99, sign * x, -0.6 + i * 0.36, -1.99);
        }
    }
    for (let i = 0; i < 19; i++) line(sign * 0.24 * i, 1.76, -1.5, sign * 0.24 * (i + 1), 1.98, -1.5);
    for (let i = 0; i < 3; i++) {
      const pts = Array.from(
        { length: 23 },
        (_, k) =>
          new T.Vector3(
            sign * (0.68 + k * 0.16 + 0.12 * Math.sin(k + i)),
            -0.944,
            0.49 - i * 0.13 + 0.09 * Math.sin(k * 0.63) - 0.002 * k * k,
          ),
      );
      rubber.push(new T.TubeGeometry(new T.CatmullRomCurve3(pts), 50, 0.009, 6, false));
    }
    for (let i = 0; i < 5; i++) {
      const x = sign * (0.67 + i * 0.6),
        color = [0xff3020, 0xac32ff, 0x218aff, 0xfa3222, 0xff7a10][i]!;
      const fixture = new T.Group();
      stage.add(fixture);
      fixture.position.set(x, -0.61, -2.11);
      flare(fixture, color, 1.85, 2.45, 0.88);
      flare(fixture, color, 0.97, 0.16, 1);
      const beam = new T.Mesh(
        new T.PlaneGeometry(0.99, 3.4),
        new T.MeshBasicMaterial({
          map: soft,
          color,
          depthWrite: false,
          transparent: true,
          opacity: 0.67,
          blending: T.AdditiveBlending,
        }),
      );
      beam.position.set(-sign * 0.33, 0.8, 0);
      beam.rotation.z = sign * 0.34;
      fixture.add(beam);
    }
    for (let i = 0; i < 5; i++) {
      const light = new T.Group();
      stage.add(light);
      light.position.set(sign * 3.68, 0.08 + i * 0.32, -1.65);
      flare(light, i % 2 ? 0xff5318 : 0xffb13e, 0.72, 0.72, 0.77);
      flare(light, 0xffefbf, 0.16, 0.16, 1);
    }
  }
  stage.add(
    new T.Mesh(mergeGeometries(tubes), metal),
    new T.Mesh(mergeGeometries(rubber), new T.MeshStandardMaterial({ color: 0x09070d })),
  );
}

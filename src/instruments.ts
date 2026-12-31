import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
// Gitar gaya SG dan drum kit dengan bahan mengilap (pantulan dari env map).
import * as THREE from "three";

export function makeInstruments(env: THREE.Texture) {
  const mat = (color: number, roughness: number, metalness: number) =>
    new THREE.MeshStandardMaterial({ color, roughness, metalness, envMap: env, envMapIntensity: 0.51 });
  const lacquer = mat(0xa8101c, 0.12, 0.35),
    chrome = mat(0xdfe3ea, 0.18, 1);
  const brass = mat(0xd9ac48, 0.28, 1),
    black = mat(0x121016, 0.35, 0.2);
  const wood = mat(0x4a2414, 0.4, 0.1),
    skin = mat(0x70697b, 0.65, 0);
  const add = (
    to: THREE.Group,
    geo: THREE.BufferGeometry,
    m: THREE.Material,
    x: number,
    y: number,
    z: number,
  ) => {
    const mesh = new THREE.Mesh(geo, m);
    mesh.position.set(x, y, z);
    to.add(mesh);
    return mesh;
  };
  const box = (w: number, h: number, d: number) => new THREE.BoxGeometry(w, h, d);
  const cyl = (r: number, h: number, seg = 32) => new THREE.CylinderGeometry(r, r, h, seg);

  function guitar(bass = false): THREE.Group {
    const g = new THREE.Group();
    const s = new THREE.Shape();
    if (!bass) {
      s.moveTo(-0.32, -0.16);
      s.lineTo(-0.165, 0.014);
      s.lineTo(-0.29, 0.2);
      s.lineTo(-0.035, 0.111);
      s.lineTo(0.195, 0.198);
      s.lineTo(0.119, 0.02);
      s.lineTo(0.23, -0.143);
      s.lineTo(-0.022, -0.09);
      s.closePath();
    } else {
      s.moveTo(-0.26, 0);
      s.bezierCurveTo(-0.27, 0.19, -0.11, 0.2, -0.05, 0.1);
      s.bezierCurveTo(0, 0.07, 0.06, 0.12, 0.17, 0.19); // tanduk atas
      s.quadraticCurveTo(0.11, 0.09, 0.11, 0.035);
      s.lineTo(0.11, -0.035);
      s.quadraticCurveTo(0.11, -0.09, 0.16, -0.17); // tanduk bawah
      s.bezierCurveTo(0.05, -0.11, 0, -0.07, -0.05, -0.1);
      s.bezierCurveTo(-0.11, -0.2, -0.27, -0.19, -0.26, 0);
    }
    add(
      g,
      new THREE.ExtrudeGeometry(s, {
        depth: 0.04,
        bevelSize: 0.014,
        bevelThickness: 0.014,
        bevelSegments: 4,
        curveSegments: 24,
      }),
      bass ? mat(0x0660ad, 0.31, 0.4) : mat(0xce162a, 0.29, 0.42),
      0,
      0,
      0,
    );
    add(g, box(0.2, 0.085, 0.008), black, -0.04, -0.035, 0.058);
    for (const x of [-0.1, 0.03]) add(g, box(0.045, 0.1, 0.02), chrome, x, 0, 0.064);
    add(g, box(0.02, 0.09, 0.022), chrome, -0.17, 0, 0.062);
    for (const x of [-0.17, -0.12, -0.07])
      add(g, cyl(0.017, 0.025, 16), brass, x, -0.11, 0.062).rotation.x = Math.PI / 2;
    add(g, box(0.54, 0.052, 0.032), wood, 0.36, 0, 0.045);
    for (let i = 0; i < 12; i++) add(g, box(0.006, 0.052, 0.006), chrome, 0.14 + i * 0.039, 0, 0.063);
    add(g, box(0.13, 0.085, 0.028), black, 0.69, 0.012, 0.045);
    const strings = bass ? 4 : 6;
    if (bass) g.scale.x = 1.12;
    for (let i = 0; i < strings; i++) {
      add(
        g,
        box(0.82, 0.0022, 0.0022),
        chrome,
        0.23,
        (i - (strings - 1) / 2) * (bass ? 0.012 : 0.008),
        0.077,
      );
      add(
        g,
        cyl(0.009, 0.03, 8),
        chrome,
        0.655 + (i % (strings / 2)) * 0.035,
        i < strings / 2 ? 0.065 : -0.04,
        0.045,
      );
    }
    g.name = "guitar";
    return batch(g);
  }

  function drum(r: number, h: number): THREE.Group {
    const d = new THREE.Group();
    add(d, cyl(r, h, 40), lacquer, 0, 0, 0);
    for (const y of [-h / 2, h / 2]) {
      add(d, new THREE.TorusGeometry(r, 0.014, 10, 48), chrome, 0, y, 0).rotation.x = Math.PI / 2;
      add(d, cyl(r * 0.95, 0.006, 40), skin, 0, y * 1.03, 0);
    }
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2;
      add(d, box(0.022, h * 0.7, 0.022), chrome, Math.sin(a) * (r + 0.008), 0, Math.cos(a) * (r + 0.008));
    }
    return d;
  }

  function kit(y0: number): THREE.Group {
    const k = new THREE.Group();
    const place = (d: THREE.Group, x: number, y: number, z: number, tilt: number) => {
      d.position.set(x, y0 + y, z);
      d.rotation.x = tilt;
      k.add(d);
    };
    place(drum(0.34, 0.3), 0, 0.34, 0.48, Math.PI / 2); // kick
    place(drum(0.15, 0.17), -0.2, 0.78, 0.45, 0.4);
    place(drum(0.15, 0.17), 0.2, 0.78, 0.45, 0.4);
    place(drum(0.18, 0.11), -0.52, 0.6, 0.5, 0.15); // snare
    place(drum(0.2, 0.26), 0.53, 0.48, 0.5, 0.1); // floor tom
    for (const [x, y, r] of [
      [-0.68, 1.08, 0.27],
      [0.7, 1.12, 0.3],
      [-0.82, 0.78, 0.18],
    ] as const) {
      const cym = new THREE.Group();
      add(cym, new THREE.ConeGeometry(r, 0.045, 48, 1, true), brass, 0, 0, 0);
      add(cym, new THREE.SphereGeometry(0.045, 16, 8), brass, 0, 0.022, 0).scale.y = 0.6;
      cym.position.set(x, y0 + y, 0.32);
      cym.rotation.set(0.2, 0, x > 0 ? -0.18 : 0.18);
      k.add(cym);
      add(k, cyl(0.012, y, 8), chrome, x, y0 + y / 2, 0.32);
    }
    const kick = document.createElement("canvas");
    kick.width = kick.height = 512;
    const ctx = kick.getContext("2d")!;
    ctx.fillStyle = "#110f19";
    ctx.fillRect(0, 0, 512, 512);
    ctx.strokeStyle = "#ab9079";
    ctx.lineWidth = 6;
    ctx.beginPath();
    ctx.arc(256, 256, 240, 0, Math.PI * 2);
    ctx.stroke();
    ctx.fillStyle = "#ed5128";
    ctx.fill(new Path2D("M260 43 L123 283 H230 L171 457 L398 201 H287 L361 43Z"));
    ctx.font = "italic 1000 139px Arial Black, sans-serif";
    ctx.textAlign = "center";
    ctx.fillStyle = "#fff4d1";
    ctx.fillText("KH", 253, 304);
    const logo = new THREE.CanvasTexture(kick);
    logo.colorSpace = THREE.SRGBColorSpace;
    add(
      k,
      new THREE.CircleGeometry(0.324, 48),
      new THREE.MeshStandardMaterial({ map: logo }),
      0,
      y0 + 0.34,
      0.644,
    );
    add(k, box(0.102, 0.025, 0.24), black, 0, y0 + 0.02, 0.218);
    add(k, cyl(0.011, 0.22, 8), chrome, 0, y0 + 0.126, 0.282);
    add(k, cyl(0.04, 0.06, 10), skin, 0, y0 + 0.24, 0.292).rotation.x = Math.PI / 2;
    for (const x of [-0.68, 0.7, -0.82, -0.52, 0.53]) {
      const z = Math.abs(x) < 0.55 ? 0.5 : 0.32;
      if (z === 0.5) add(k, cyl(0.014, 0.49, 8), chrome, x, y0 + 0.245, z);
      for (let i = 0; i < 3; i++) {
        const a = (i * 2 * Math.PI) / 3;
        const leg = add(
          k,
          cyl(0.009, 0.24, 6),
          chrome,
          x + 0.08 * Math.sin(a),
          y0 + 0.08,
          z + 0.08 * Math.cos(a),
        );
        leg.quaternion.setFromUnitVectors(
          new THREE.Vector3(0, 1, 0),
          new THREE.Vector3(Math.sin(a), -1, Math.cos(a)).normalize(),
        );
      }
    }
    brass.side = THREE.DoubleSide;
    return batch(k);
  }

  return { guitar, kit };
}

// Bake the fixed parts of each instrument once; keep the parent free to move.
function batch(root: THREE.Group) {
  const bins = new Map<THREE.Material, THREE.BufferGeometry[]>();
  root.updateMatrixWorld(true);
  root.traverse((o) => {
    if (!(o instanceof THREE.Mesh)) return;
    const geo = o.geometry.index ? o.geometry.toNonIndexed() : o.geometry.clone();
    geo.applyMatrix4(o.matrixWorld);
    if (!bins.has(o.material)) bins.set(o.material, []);
    bins.get(o.material)!.push(geo);
  });
  root.clear();
  for (const [mat, parts] of bins) root.add(new THREE.Mesh(mergeGeometries(parts), mat));
  return root;
}

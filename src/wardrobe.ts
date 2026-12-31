import * as T from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";

export function wardrobe(mesh: T.SkinnedMesh, idx: number) {
  const attach = (bone: string) => {
    const i = mesh.skeleton.bones.findIndex((b) => b.name === "mixamorig" + bone);
    const holder = new T.Group();
    holder.applyMatrix4(mesh.skeleton.boneInverses[i]!);
    mesh.skeleton.bones[i]!.add(holder);
    return holder;
  };
  const chest = attach("Spine2"),
    head = attach("Head");
  const silver = new T.MeshStandardMaterial({ color: 0xe0dce9, metalness: 0.55, roughness: 0.28 });
  const leather = new T.MeshStandardMaterial({ color: 0x17131e, roughness: 0.46, side: T.DoubleSide });
  const parts: T.BufferGeometry[] = [];

  if (idx === 2 || idx === 3 || idx === 4) {
    for (let i = -15; i <= 15; i++) {
      const t = i / 15;
      const link = new T.TorusGeometry(0.012, 0.0038, 5, 10);
      link.rotateX(i % 2 ? 0.92 : 0).rotateZ(t * 0.72);
      link.translate(0.127 * t, 0.415 + 0.244 * Math.pow(Math.abs(t), 1.35), 0.154 - 0.142 * t * t);
      parts.push(link);
    }
    const pendant = new T.TorusGeometry(0.032, 0.008, 6, idx === 3 ? 4 : 8);
    pendant.translate(0, 0.381, 0.157);
    parts.push(pendant);
  }
  if (idx === 1 || idx === 4) {
    for (const sign of [-1, 1]) {
      const lapel = new T.Shape();
      lapel.moveTo(0.092, 0.64);
      lapel.lineTo(0.173, 0.63);
      lapel.lineTo(0.142, 0.545);
      lapel.lineTo(0.174, 0.522);
      lapel.lineTo(0.07, 0.287);
      lapel.lineTo(0.057, 0.446);
      const panel = new T.ExtrudeGeometry(lapel, {
        depth: 0.009,
        bevelThickness: 0.004,
        bevelSize: 0.005,
        bevelSegments: 2,
      });
      const pos = panel.getAttribute("position");
      for (let i = 0; i < pos.count; i++) {
        let x = pos.getX(i),
          y = pos.getY(i);
        pos.setXYZ(i, x * sign, y, pos.getZ(i) + 0.163 - 0.53 * x - 0.88 * Math.max(0, y - 0.51));
      }
      panel.computeVertexNormals();
      chest.add(new T.Mesh(panel, leather));
      for (let i = 0; i < 4; i++) {
        const stud = new T.OctahedronGeometry(0.012);
        stud.translate(sign * (0.093 + i * 0.014), 0.395 + 0.04 * i, 0.134 - 0.009 * i);
        parts.push(stud);
      }
    }
  }
  if (parts.length) {
    const list = parts.map((g) => {
      const copy = g.index ? g.toNonIndexed() : g;
      copy.deleteAttribute("uv");
      return copy;
    });
    chest.add(new T.Mesh(mergeGeometries(list), silver));
  }
  if (idx === 3) {
    const rims: T.BufferGeometry[] = [];
    for (const sign of [-1, 1]) {
      const frame = new T.TorusGeometry(0.052, 0.006, 7, 28);
      frame
        .scale(1, 0.79, 1)
        .rotateY(0.35 * sign)
        .translate(sign * 0.064, 0.933, 0.164);
      rims.push(frame);
    }
    const bar = new T.CylinderGeometry(0.004, 0.004, 0.039, 8);
    bar.rotateZ(Math.PI / 2).translate(0, 0.936, 0.182);
    rims.push(bar);
    head.add(new T.Mesh(mergeGeometries(rims), silver));
  }
  if (idx === 1 || idx === 3) {
    for (const sign of [-1, 1]) {
      const hoop = new T.Mesh(new T.TorusGeometry(0.043, 0.006, 7, 20), silver);
      hoop.position.set(sign * 0.145, 0.837, 0.016);
      head.add(hoop);
    }
  }
  if (idx === 2) {
    const mouth = new T.Group();
    mouth.name = "mouthTarget";
    mouth.position.set(0, 0.79, 0.195);
    head.add(mouth);
    const mic = new T.Group();
    mic.name = "handMic";
    const shell = new T.Mesh(new T.CylinderGeometry(0.023, 0.016, 0.216, 16), leather);
    const cap = new T.Mesh(new T.SphereGeometry(0.043, 16, 12), silver);
    cap.position.y = 0.122;
    const ring = new T.Mesh(new T.TorusGeometry(0.042, 0.004, 6, 20), leather);
    ring.rotation.x = Math.PI / 2;
    ring.position.y = 0.122;
    mic.add(shell, cap, ring);
    mesh.parent!.parent!.add(mic);
  }
}

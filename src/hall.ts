import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import * as T from "three";
import { RoundedBoxGeometry } from "three/examples/jsm/geometries/RoundedBoxGeometry.js";
import { flare } from "./venue";
import { lead } from "./instruments";

export function buildHall(stage: T.Group) {
  const shell = new T.MeshStandardMaterial({ color: 0x19191c, roughness: 0.93 });
  const black = new T.MeshStandardMaterial({ color: 0x111014, roughness: 0.81 });
  const edge = new T.MeshStandardMaterial({ color: 0x56515a, roughness: 0.48, metalness: 0.69 });
  const box = (w: number, h: number, d: number, x: number, y: number, z: number, mat = shell) => {
    const m = new T.Mesh(new T.BoxGeometry(w, h, d), mat);
    m.position.set(x, y, z);
    stage.add(m);
    return m;
  };
  box(15, 8, 0.25, 0, 2.8, -4.6);
  box(15, 0.25, 12, 0, 4.3, 1);
  for (const sign of [-1, 1]) {
    box(0.22, 8, 11, sign * 7.34, 2.8, 0.5);
    box(2.43, 0.23, 8, sign * 6.27, 2.09, 0.4);
    box(0.13, 0.53, 8, sign * 5.14, 2.31, 0.4, black);
    for (let i = 0; i < 23; i++) box(0.041, 0.55, 0.04, sign * 5.11, 2.38, -3.5 + i * 0.35, edge);
    for (let i = 0; i < 7; i++) box(0.25, 5.2, 0.17, sign * (2.98 + i * 0.64), 1.22, -3.62, black);
    for (let i = 0; i < 7; i++)
      box(0.93, 0.1 + i * 0.135, 0.221, sign * 5.36, -2.18 + (0.1 + i * 0.135) / 2, 1.95 - i * 0.228, edge);
    for (const [i, z] of [-1.51, -2.11].entries()) {
      const caseGroup = new T.Group();
      caseGroup.position.set(sign * (4.72 + i * 0.61), -0.63, z);
      stage.add(caseGroup);
      const flight = new T.Mesh(new RoundedBoxGeometry(0.88, 0.58, 0.59, 2, 0.026), black);
      caseGroup.add(flight);
      for (const x of [-0.44, 0.44])
        for (const y of [-0.29, 0.29]) {
          const corner = new T.Mesh(new RoundedBoxGeometry(0.052, 0.073, 0.63, 2, 0.012), edge);
          corner.position.set(x, y, 0);
          caseGroup.add(corner);
        }
      for (const x of [-0.24, 0.24]) {
        const latch = new T.Mesh(new RoundedBoxGeometry(0.083, 0.128, 0.027, 2, 0.007), edge);
        latch.position.set(x, 0.037, 0.3);
        caseGroup.add(latch);
      }
    }
    for (let i = 0; i < 5; i++) {
      const cab = new T.Mesh(new RoundedBoxGeometry(0.52, 0.274, 0.41, 2, 0.036), black);
      cab.position.set(sign * 4.9, 2.35 - i * 0.239, -0.65 + i * 0.06);
      cab.rotation.x = -0.07 - i * 0.092;
      stage.add(cab);
      const grill = new T.Mesh(new T.BoxGeometry(0.46, 0.18, 0.028), edge);
      grill.position.z = 0.21;
      cab.add(grill);
      for (let k = 0; k < 5; k++) {
        const slat = new T.Mesh(new T.BoxGeometry(0.46, 0.011, 0.01), black);
        slat.position.set(0, -0.07 + 0.035 * k, 0.23);
        cab.add(slat);
      }
    }
    for (const z of [-2.95, -0.71]) {
      const bar = lead(
        [
          [sign * 5.91, 3.88, z],
          [sign * 4.9, 3.17, z],
          [sign * 0.1, 3.17, z],
        ],
        0.038,
        edge,
      );
      stage.add(bar);
      for (let i = 0; i < 9; i++) {
        const x = sign * (0.22 + i * 0.54);
        stage.add(
          lead(
            [
              [x, 2.94, z],
              [x + 0.26, 3.19, z],
              [x + 0.51, 2.94, z],
            ],
            0.025,
            edge,
          ),
        );
      }
    }
    for (let i = 0; i < 6; i++) {
      const marker = new T.Group();
      marker.position.set(sign * 5.4, 2.24, -2.7 + i * 1.3);
      stage.add(marker);
      flare(marker, 0xc98344, 0.2, 0.18, 0.42);
    }
  }
  for (let i = -12; i <= 12; i++) {
    const x = i * 0.46;
    if (i % 2 === 0) box(0.025, 0.92, 0.025, x, -1.735, 0.98, edge);
    box(0.411, 0.31, 0.025, x, -1.88, 0.974, black);
  }
  box(11.1, 0.045, 0.043, 0, -1.275, 0.98, edge);

  // Batch only static opaque parts with identical material, leaving light sprites animated.
  stage.updateWorldMatrix(true, true);
  const inverse = stage.matrixWorld.clone().invert();
  for (const material of [shell, black, edge]) {
    const meshes: T.Mesh[] = [];
    stage.traverse((o) => {
      if (o instanceof T.Mesh && o.material === material) meshes.push(o);
    });
    if (meshes.length < 2) continue;
    const parts = meshes.map((m) => {
      const g = m.geometry.index ? m.geometry.toNonIndexed() : m.geometry.clone();
      return g.applyMatrix4(inverse.clone().multiply(m.matrixWorld));
    });
    const merged = mergeGeometries(parts);
    if (merged) {
      for (const m of meshes) m.removeFromParent();
      stage.add(new T.Mesh(merged, material));
    }
    for (const g of parts) g.dispose();
  }
}

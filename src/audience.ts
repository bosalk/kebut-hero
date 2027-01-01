import * as T from "three";
import type { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { MeshoptSimplifier } from "three/examples/jsm/libs/meshopt_simplifier.module.js";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import type { Band3DState } from "./band3d";
import { fanMaterial } from "./fanMaterial";

export type PerformerMesh = T.SkinnedMesh<T.BufferGeometry, T.MeshStandardMaterial>;
const frames = 48;

// Align the wrist with its forearm, even when the recording used a
// different finger rest pose. Targets are in the captured stage space.
function aim(joint: T.Object3D, from: T.Vector3, to: T.Vector3, weight: number) {
  const rotation = joint.getWorldQuaternion(new T.Quaternion());
  const delta = new T.Quaternion().setFromUnitVectors(from.normalize(), to.normalize());
  const q = rotation.clone().invert().multiply(delta).multiply(rotation);
  joint.quaternion.multiply(new T.Quaternion().slerp(q, weight));
  joint.updateWorldMatrix(true, true);
}
function gesture(bones: T.Object3D[], rig: T.Skeleton, motion: number, angle: number) {
  const V = T.Vector3;
  const at = (bone: T.Object3D) => bone.getWorldPosition(new V());
  for (const sign of [-1, 1]) {
    const prefix = sign === 1 ? "mixamorigLeft" : "mixamorigRight";
    const joint = (suffix: string) => bones.findIndex((b) => b.name === prefix + suffix);
    const arm = bones[joint("Arm")]!,
      fore = bones[joint("ForeArm")]!;
    const j = joint("Hand"),
      hand = bones[j]!;
    if (motion === 4 || motion === 6) {
      const high = sign === (motion === 4 ? -1 : 1);
      const swing = motion === 4 ? 0.62 + 0.35 * Math.sin(angle * 2) : 0.89 + 0.08 * Math.cos(angle);
      const upper = high ? new V(sign * 0.31, swing - 0.32, 0.34) : new V(sign * 0.34, -0.96, 0.17);
      aim(arm, at(fore).sub(at(arm)), upper, 0.93);
      const lower = high
        ? new V(-sign * 0.15, 1, 0.08 + 0.26 * Math.cos(angle))
        : new V(-sign * 0.35, 0.16, 0.66);
      aim(fore, at(hand).sub(at(fore)), lower, 0.97);
    }
    const axis = new V(sign, 0, 0)
      .transformDirection(rig.boneInverses[j]!)
      .transformDirection(hand.matrixWorld);
    aim(hand, axis, at(hand).sub(at(fore)), motion === 1 || motion === 3 ? 0.61 : 0.99);
  }
}

const floor = -1.195;
const motions = ["cheering", "clapping", "cheering-2", "standing-clap"];
// Derive seamless pose cycles from the original crowd clips. Keep only the
// standing portion of standing-clap, and remove the captured floor travel.
async function atlas(loader: GLTFLoader, body: PerformerMesh) {
  const sources = await Promise.all(motions.map((n) => loader.loadAsync("/models/" + n + ".glb")));
  const width = body.skeleton.bones.length * 4;
  const data = new Float32Array(width * 4 * frames * 7);
  const mat = new T.Matrix4();
  for (let motion = 0; motion < 7; motion++) {
    const gltf = sources[[0, 1, 2, 3, 0, 2, 0][motion]!]!;
    const clip = gltf.animations[0]!;
    const mixer = new T.AnimationMixer(gltf.scene);
    mixer.clipAction(clip).play();
    const bones = body.skeleton.bones.map((b) => gltf.scene.getObjectByName(b.name)!);
    const hips = bones[0]!,
      head = bones[5]!;
    const spine = gltf.scene.getObjectByName("mixamorigSpine2")!;
    const elbow = gltf.scene.getObjectByName("mixamorigRightForeArm")!;
    const arm = gltf.scene.getObjectByName("mixamorigRightArm")!;
    const start = motion === 3 ? 0.36 : 0,
      end = motion === 3 ? 0.78 : 0.98;
    for (let i = 0; i < frames; i++) {
      const angle = (i / frames) * 2 * Math.PI;
      const t = start + (end - start) * (0.5 - 0.5 * Math.cos(angle));
      mixer.setTime(t * clip.duration);
      hips.position.z = motion === 0 || motion === 4 || motion === 6 ? 6 : -3;
      hips.position.x *= 0.48;
      spine.rotateZ(0.067 * Math.sin(angle));
      if (motion === 2 || motion === 5) {
        head.rotateX(0.43 * Math.sin(angle * 2 - 0.6) + 0.19);
        spine.rotateX(0.16 * Math.sin(angle * 2) + 0.09);
      }
      if (motion === 4 || motion === 6) {
        arm.rotateZ(0.31 * Math.sin(angle * 2));
        elbow.rotateX(0.26 * Math.sin(angle * 2 + 0.3));
      }
      gltf.scene.updateMatrixWorld(true);
      gesture(bones, body.skeleton, motion, angle);
      const base =
        Math.min(
          ...["RightFoot", "LeftFoot"].map(
            (n) => gltf.scene.getObjectByName("mixamorig" + n)!.matrixWorld.elements[13]!,
          ),
        ) - 9.1;
      for (let k = 0; k < bones.length; k++) {
        mat.multiplyMatrices(bones[k]!.matrixWorld, body.skeleton.boneInverses[k]!);
        mat.elements[13]! -= base;
        mat.toArray(data, ((motion * frames + i) * width + k * 4) * 4);
      }
    }
    mixer.stopAllAction();
  }
  const tex = new T.DataTexture(data, width, frames * 7, T.RGBAFormat, T.FloatType);
  tex.needsUpdate = true;
  return tex;
}

// Retain the UV seams and skin weights of the GLB. The two strongest
// influences already sum to one in these tour assets.
function reduce(source: T.BufferGeometry, triangles: number, hairBone = -1) {
  const p = source.getAttribute("position"),
    uv = source.getAttribute("uv");
  const index = new Uint32Array(source.index!.array);
  const [indices] = MeshoptSimplifier.simplify(index, new Float32Array(p.array), 3, triangles * 3, 0.08);
  const positions: number[] = [],
    normals: number[] = [],
    tex: number[] = [],
    skin: number[] = [];
  const map = new Map<number, number>();
  const normal = source.getAttribute("normal"),
    j = source.getAttribute("skinIndex"),
    w = source.getAttribute("skinWeight");
  const out = new T.BufferGeometry();
  const remap = Array.from(indices, (k) => {
    const prev = map.get(k);
    if (prev !== undefined) return prev;
    const id = map.size;
    map.set(k, id);
    positions.push(p.getX(k), p.getY(k), p.getZ(k));
    normals.push(normal.getX(k), normal.getY(k), normal.getZ(k));
    if (hairBone >= 0) {
      tex.push(0, 0);
      skin.push(hairBone, hairBone, 0, 1);
    } else {
      tex.push(uv.getX(k), uv.getY(k));
      skin.push(j.getX(k), j.getY(k), w.getY(k), 0);
    }
    return id;
  });
  out.setIndex(remap);
  for (const [name, a, n] of [
    ["position", positions, 3],
    ["normal", normals, 3],
    ["uv", tex, 2],
    ["rig", skin, 4],
  ] as const)
    out.setAttribute(name, new T.Float32BufferAttribute(a, n));
  return out;
}

interface Fan {
  center: T.Vector3;
  matrix: T.Matrix4;
  motion: number;
  speed: number;
  phase: number;
  power: number;
  style: number;
  tint: number;
  hair: number;
  skin: number;
}
interface Batch {
  near: boolean;
  fans: Fan[];
  mesh: T.InstancedMesh;
  look: T.InstancedBufferAttribute;
  pose: T.InstancedBufferAttribute;
}
export class Audience {
  private groups: Batch[] = [];
  private frustum = new T.Frustum();
  private vp = new T.Matrix4();
  private bound = new T.Sphere(new T.Vector3(), 0.88);
  private elapsed = 0;
  private beat = 0;
  private power = 0;
  count = 0;
  async load(scene: T.Scene, loader: GLTFLoader, performers: Map<number, PerformerMesh>, lamps: T.Mesh[]) {
    const list = [...performers.keys()].filter((i) => i !== 1).sort();
    if (!list.length) return;
    const first = performers.get(list[0]!)!;
    const [poses] = await Promise.all([atlas(loader, first), MeshoptSimplifier.ready]);
    let seed = 89423;
    const random = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296;
    const groups: Fan[][] = Array.from({ length: 8 }, () => []);
    const tmp = new T.Object3D();
    for (let r = 0; r < 16; r++) {
      const depth = 1.04 + r * 0.361;
      const span = Math.min(5.34, 6.65 - depth * 0.54);
      for (let x = -span + random() * 0.36; x < span; x += 0.398 + random() * 0.045) {
        const z = depth + (random() - 0.5) * 0.096;
        const size = 0.00545 + random() * 0.0011;
        const style = Math.floor(random() * 8);
        let motion = [0, 1, 2, 3, 4, 5, 6, 1, 2, 1, 3, 4, 5, 6][Math.floor(random() * 14)]!;
        if (motion === 6 && ![1, 4, 7].includes(style)) motion = 4;
        if (style === 3 && motion === 4) motion = 5;
        tmp.position.set(x, floor, z);
        tmp.rotation.y = Math.PI + Math.atan2(x, z + 5) * 0.76 + (random() - 0.5) * 0.38;
        tmp.scale.set(size * (0.9 + random() * 0.15), size, size);
        tmp.updateMatrix();
        groups[style]!.push({
          center: new T.Vector3(x, floor + 0.76, z),
          matrix: tmp.matrix.clone(),
          motion,
          speed: (0.36 + random() * 0.23) * (motion === 1 ? 1.48 : 1),
          phase: random(),
          power: 0.45 + 0.55 * random(),
          style: random(),
          tint: random(),
          hair: random(),
          skin: random(),
        });
        this.count++;
      }
    }
    const materialCache = new Map<number, T.MeshStandardMaterial>();
    const bodies = new Map<number, T.BufferGeometry>();
    for (let i = 0; i < groups.length; i++) {
      const id = [0, 3, 4, 2, 3, 4, 0, 3][i]!;
      const source = performers.get(id) ?? first;
      let mat = materialCache.get(id);
      if (!mat) {
        mat = fanMaterial(source.material, poses, id, lamps);
        materialCache.set(id, mat);
      }
      for (const near of [true, false]) {
        const key = id + (near ? 10 : 0);
        let body = bodies.get(key);
        if (!body) {
          body = reduce(source.geometry, near ? 3050 : 1550);
          bodies.set(key, body);
        }
        const hairId = [0, 3, 4, 2, 1, 0, -1, 4][i]!;
        const hair = performers.get(hairId)?.parent?.getObjectByName("locks")?.children[0] as
          T.Mesh | undefined;
        const geometry = hair
          ? mergeGeometries([body, reduce(hair.geometry, near ? 1010 : 520, 5)])
          : body.clone();
        const fans = groups[i]!;
        const look = new T.InstancedBufferAttribute(new Float32Array(fans.length * 4), 4).setUsage(
          T.DynamicDrawUsage,
        );
        const pose = new T.InstancedBufferAttribute(new Float32Array(fans.length * 4), 4).setUsage(
          T.DynamicDrawUsage,
        );
        geometry.setAttribute("look", look);
        geometry.setAttribute("pose", pose);
        const mesh = new T.InstancedMesh(geometry, mat, fans.length);
        mesh.instanceMatrix.setUsage(T.DynamicDrawUsage);
        mesh.frustumCulled = false;
        mesh.name = "Front pit " + i;
        scene.add(mesh);
        this.groups.push({ near, fans, mesh, look, pose });
      }
    }
  }
  update(camera: T.Camera, s: Band3DState, dt: number, speed: number, energy: number) {
    if (!s.paused) {
      this.elapsed += dt * speed * (s.reducedMotion ? 0.2 : 0.3 + energy * 0.1);
      this.beat = s.beatPhase;
      this.power = energy;
    }
    camera.updateMatrixWorld();
    this.frustum.setFromProjectionMatrix(
      this.vp.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse),
    );
    for (const { near, mesh, pose, look, fans } of this.groups) {
      let count = 0;
      for (const f of fans) {
        const distance = camera.position.distanceToSquared(f.center);
        const useNear = distance < (s.fxLight ? 9 : 18);
        if (near !== useNear) continue;
        this.bound.center.copy(f.center);
        if (!this.frustum.intersectsSphere(this.bound) || distance < 2.6) continue;
        const cycle = this.elapsed * f.speed + f.phase;
        const beat = (((this.beat + f.phase * 0.46) % 1) + 1) % 1;
        const jump =
          !s.reducedMotion && this.power > 0.9 && (f.motion === 6 || f.motion === 4)
            ? Math.max(0, Math.sin(beat * Math.PI * 2)) *
              0.035 *
              f.power *
              this.power *
              T.MathUtils.smoothstep(Math.sin(cycle * 6.283), -0.34, 0.62)
            : 0;
        mesh.setMatrixAt(count, f.matrix);
        look.setXYZW(count, f.style, f.tint, f.hair, f.skin);
        pose.setXYZW(
          count,
          f.motion,
          (cycle % 1) * frames,
          jump,
          s.reducedMotion ? 0 : 0.35 * f.power * Math.sin(cycle * Math.PI * 2),
        );
        count++;
      }
      mesh.count = count;
      if (count) {
        mesh.instanceMatrix.needsUpdate = look.needsUpdate = pose.needsUpdate = true;
      }
    }
  }
}

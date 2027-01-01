import * as T from "three";
import type { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";

type Model = T.Mesh<T.BufferGeometry, T.MeshStandardMaterial>;
const V = T.Vector3;
const metal = new T.MeshStandardMaterial({ color: 0x85818a, metalness: 0.79, roughness: 0.3 });
const rubber = new T.MeshStandardMaterial({ color: 0x100f14, roughness: 0.87 });
export function lead(points: number[][], radius = 0.008, material = rubber) {
  const curve = new T.CatmullRomCurve3(points.map((p) => new V(...p)));
  return new T.Mesh(new T.TubeGeometry(curve, points.length * 7, radius, 6, false), material);
}
function rods(group: T.Group, parts: T.BufferGeometry[], material: T.Material) {
  group.add(new T.Mesh(mergeGeometries(parts), material));
}
export function makeInstruments(env: T.Texture) {
  const models = new Map<string, Model>();
  async function load(loader: GLTFLoader) {
    await Promise.all(
      [
        "electric-guitar",
        "bass-guitar",
        "drum-kit",

        "synthesizer-keyboard",
        "guitar-amplifier",
        "microphone-stand",
        "handheld-stage-microphone",
      ].map(async (name) => {
        const glb = await loader.loadAsync("/gear/" + name + ".glb");
        const m = glb.scene.getObjectByName("Mesh") as Model;
        if (name === "guitar-amplifier") m.material.color.set(0x706c66);
        m.material.envMap = env;
        m.material.envMapIntensity = 0.34;
        m.material.normalScale.setScalar(0.75);
        if (m.material.metalnessMap) {
          m.material.aoMap = m.material.metalnessMap;
          m.material.aoMapIntensity = 0.62;
        }
        m.castShadow = m.receiveShadow = true;
        models.set(name, m);
      }),
    );
  }
  function model(name: string, scale: number, x: number, y: number, z: number) {
    const mesh = models.get(name)!.clone();
    mesh.name = name;
    mesh.position.set(x, y, z);
    mesh.scale.setScalar(scale);
    return mesh;
  }
  function guitar(bass: boolean) {
    const g = new T.Group();
    g.name = "guitar";
    const k = bass ? 0.616 : 0.538;
    const body = model(bass ? "bass-guitar" : "electric-guitar", k, 0.52 * k, 0, 0);
    body.rotation.z = -Math.PI / 2;
    if (bass)
      body.material.onBeforeCompile = (s) => {
        s.fragmentShader = s.fragmentShader.replace(
          "#include <map_fragment>",
          `
 #include <map_fragment>
 float stain=smoothstep(.015,.11,diffuseColor.r-diffuseColor.b);
 diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.017,.18,.43)*(.21+diffuseColor.r),stain);
 `,
        );
      };
    g.add(body);
    const hardware: T.BufferGeometry[] = [];
    for (let i = 0; i < (bass ? 4 : 6); i++) {
      const offset = (i - (bass ? 1.5 : 2.5)) * (bass ? 0.011 : 0.007);
      const string = new T.CylinderGeometry(bass ? 0.00114 : 0.00078, bass ? 0.00114 : 0.00078, 1.45 * k, 5);
      string
        .rotateZ(Math.PI / 2)
        .rotateY(0.012)
        .translate(0.512 * k, offset, 0.066 * k);
      hardware.push(string);
    }
    for (let i = 1; i <= 22; i++) {
      const fret = new T.CylinderGeometry(0.0015, 0.0015, 0.092 * k, 6);
      fret.translate((1.24 - 1.46 * (1 - Math.pow(2, -i / 12))) * k, 0, 0.048 * k);
      hardware.push(fret);
    }
    rods(g, hardware, metal);
    return g;
  }
  function kit(y0: number) {
    const g = new T.Group();
    const shells = model("drum-kit", 0.806, 0, y0 + 0.548, 0.416);
    // Open a stick path to the floor tom. Transform the ride before raycasting.
    shells.geometry = shells.geometry.clone();
    const vertices = shells.geometry.getAttribute("position");
    for (let i = 0; i < vertices.count; i++) {
      const y = vertices.getY(i),
        x = vertices.getX(i);
      if (x < 0.11 || y < 0.5) continue;
      const w = T.MathUtils.smoothstep(y, 0.5, 0.536);
      vertices.setXYZ(i, x + 0.354 * w, y + 0.047 * w, vertices.getZ(i));
    }
    shells.geometry.computeBoundingSphere();
    shells.geometry.computeVertexNormals();
    const vibration = { value: new T.Vector3() };
    shells.userData.vibration = vibration;
    shells.material.onBeforeCompile = (s) => {
      s.uniforms.vibration = vibration;
      s.vertexShader =
        "uniform vec3 vibration;\n" +
        s.vertexShader.replace(
          "#include <begin_vertex>",
          `
 #include <begin_vertex>
 float hatMask=smoothstep(.44,.48,position.x)*smoothstep(.26,.30,position.y)*(1.-smoothstep(.37,.41,position.y));
 transformed.y+=hatMask*(position.z-.06)*vibration.z;
 float w=smoothstep(.47,.53,position.y)*smoothstep(.27,.33,abs(position.x));
 transformed.y+=w*(abs(position.x)-(position.x<0.?.615:.969))*(position.x<0.?vibration.x:vibration.y);
 `,
        );
      s.fragmentShader = s.fragmentShader.replace(
        "#include <map_fragment>",
        `
 #include <map_fragment>
 float paint=smoothstep(.018,.08,diffuseColor.b-diffuseColor.r);
 diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.27,.027,.014)*(.45+diffuseColor.b),paint);
 `,
      );
    };
    g.add(shells);
    // Link the offset hi-hat stand to the footboard.
    g.add(
      lead(
        [
          [0.435, y0 + 0.032, 0.347],
          [0.49, y0 + 0.044, 0.35],
          [0.54, y0 + 0.035, 0.41],
          [0.58, y0 + 0.055, 0.46],
        ],
        0.008,
        metal,
      ),
    );
    for (const [i, x] of [0.435, 0.022].entries()) {
      const pedal = new T.Group();
      pedal.name = "pedal" + i;
      pedal.position.set(x, y0 + 0.024, i ? 0.29 : 0.14);
      const plate = new T.Mesh(
        new T.ExtrudeGeometry(
          new T.Shape([
            new T.Vector2(-0.031, 0),
            new T.Vector2(0.031, 0),
            new T.Vector2(0.049, 0.18),
            new T.Vector2(0, 0.22),
            new T.Vector2(-0.049, 0.18),
          ]),
          { depth: 0.01, bevelSize: 0.003, bevelThickness: 0.003 },
        ),
        metal,
      );
      plate.rotation.x = Math.PI / 2;
      pedal.add(plate);
      if (i) {
        pedal.add(
          lead(
            [
              [0, 0, 0.143],
              [0, 0.125, 0.14],
              [0, 0.245, 0.174],
            ],
            0.006,
            metal,
          ),
        );
        const beater = new T.Mesh(new T.CapsuleGeometry(0.026, 0.02, 5, 12), rubber);
        beater.rotation.x = Math.PI / 2;
        beater.position.set(0, 0.25, 0.184);
        pedal.add(beater);
      }
      g.add(pedal);
    }
    g.updateMatrixWorld(true);
    const ray = new T.Raycaster();
    const surfaces = [
      [0.634, 0.317],
      [-0.35, 0.49],
      [-0.157, 0.43],
      [0.15, 0.43],
      [0.333, 0.362],
      [-0.476, 0.427],
      [0.674, 0.437],
    ];
    for (const [i, [x, z]] of surfaces.entries()) {
      // The ride overlaps the hi-hat in plan view. Start below it for the lower strike.
      ray.set(new V(x, i === 0 ? 0.04 : 1.5, z), new V(0, -1, 0));
      const surface = ray.intersectObject(shells, false)[0];
      if (!surface) continue;
      const marker = new T.Object3D();
      marker.name = "drumTarget" + i;
      marker.position.copy(surface.point);
      marker.position.y += 0.001;
      g.add(marker);
    }
    const seat = new T.Mesh(new T.CylinderGeometry(0.179, 0.183, 0.076, 36), rubber);
    seat.position.set(0.115, y0 + 0.465, -0.012);
    g.add(
      seat,
      lead(
        [
          [0.115, y0, -0.012],
          [0.115, y0 + 0.44, -0.012],
        ],
        0.032,
        metal,
      ),
    );
    return g;
  }
  function piano(y: number) {
    const g = new T.Group(),
      synth = model("synthesizer-keyboard", 0.65, 0, y + 0.837, 0.414);
    synth.rotation.y = Math.PI;
    synth.scale.y = 0.49;
    g.add(synth);
    const ivory = new T.MeshStandardMaterial({ color: 0xd8d4ca, roughness: 0.55 });
    const sharp = new T.MeshStandardMaterial({ color: 0x17171c, roughness: 0.65 });
    const white = new T.BoxGeometry(0.029, 0.011, 0.151);
    const black = new T.BoxGeometry(0.017, 0.014, 0.09);
    const keys: T.Mesh[] = [];
    const sharps = new T.InstancedMesh(black, sharp, 25);
    let sharpIndex = 0;
    g.add(sharps);
    for (let i = 0; i < 35; i++) {
      const x = (i - 17) * 0.0305;
      const key = new T.Mesh(white, ivory);
      key.position.set(x, y + 0.824, 0.31);
      keys.push(key);
      g.add(key);
      if (![2, 6].includes(i % 7)) {
        sharps.setMatrixAt(sharpIndex++, new T.Matrix4().makeTranslation(x + 0.01525, y + 0.836, 0.34));
      }
    }
    g.name = "keybed";
    g.userData.keys = keys;
    for (const d of [-1, 1]) {
      const leg = lead(
        [
          [-0.42 * d, y + 0.02, 0.4],
          [0, y + 0.393, 0.4],
          [0.42 * d, y + 0.755, 0.4],
        ],
        0.023,
        metal,
      );
      g.add(leg);
      for (const h of [0.025, 0.752])
        g.add(
          lead(
            [
              [0.419 * d, y + h, 0.236],
              [0.419 * d, y + h, 0.594],
            ],
            0.021,
            rubber,
          ),
        );
    }
    g.add(
      lead([
        [0.532, y + 0.846, 0.612],
        [0.68, y + 0.65, 0.533],
        [0.67, y + 0.02, 0.396],
        [0.82, y + 0.009, 0.13],
        [0.65, y + 0.01, -0.66],
      ]),
    );
    const bench = new T.Mesh(new T.CapsuleGeometry(0.125, 0.29, 5, 18), rubber);
    bench.rotation.z = Math.PI / 2;
    bench.scale.x = 0.34;
    bench.position.set(0, y + 0.462, -0.058);
    g.add(bench);
    for (const sign of [-1, 1])
      g.add(
        lead(
          [
            [sign * 0.21, y, 0],
            [0, y + 0.2, 0],
            [-sign * 0.21, y + 0.431, 0],
          ],
          0.019,
          metal,
        ),
      );
    return g;
  }
  return { load, guitar, kit, piano, model };
}

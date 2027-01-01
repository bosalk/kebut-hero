import * as THREE from "three";

// Sculpt tapered locks in the same rest space as the head.
function hair(rig: THREE.SkinnedMesh, idx: number) {
  const head = rig.skeleton.bones.findIndex((b) => b.name === "mixamorigHead");
  const group = new THREE.Group();
  group.name = "locks";
  group.applyMatrix4(rig.skeleton.boneInverses[head]!);
  rig.skeleton.bones[head]!.add(group);
  const verts: number[] = [],
    colors: number[] = [],
    faces: number[] = [];
  const base = new THREE.Color([0x3c231b, 0x85262a, 0x57662e, 0x43304a, 0x292027][idx]!);
  const V = THREE.Vector3;
  function lock(
    start: THREE.Vector3,
    bend: THREE.Vector3,
    end: THREE.Vector3,
    r: number,
    brightness: number,
  ) {
    const curve = new THREE.QuadraticBezierCurve3(start, bend, end);
    let axis = new V(0, 0, 1);
    for (let j = 0; j <= 8; j++) {
      const t = j / 8,
        dir = curve.getTangent(t),
        center = curve.getPoint(t);
      const u = new V().crossVectors(dir, axis).normalize();
      axis = new V().crossVectors(u, dir).normalize();
      const width = r * (0.01 + Math.pow(1 - t, 0.66) * (0.8 + 0.55 * Math.sin(t * Math.PI)));
      for (let k = 0; k < 9; k++) {
        const a = (k * Math.PI * 2) / 9,
          n = verts.length / 3,
          next = n - k + ((k + 1) % 9);
        verts.push(
          ...center
            .clone()
            .addScaledVector(u, width * Math.cos(a))
            .addScaledVector(axis, width * 0.78 * Math.sin(a))
            .toArray(),
        );
        colors.push(
          ...base
            .clone()
            .multiplyScalar(brightness * (0.4 + 0.5 * t + 0.23 * Math.sin(a * 3)))
            .toArray(),
        );
        if (j) faces.push(n - 9, n, next, next, next - 9, n - 9);
      }
    }
  }
  if (idx === 2) {
    for (let i = -4; i <= 4; i++)
      lock(
        new V(0, 1, 0.05 + i * 0.028),
        new V(0.02, 1.19, 0.05 + i * 0.036),
        new V(-0.03, 1.23 - 0.006 * i * i, 0.045 + i * 0.052),
        0.048,
        1,
      );
  } else {
    const short = idx === 0,
      red = idx === 1;
    for (let i = 0; i < 34; i++) {
      const a = (i + 0.3) * 2.4,
        x = Math.sin(a),
        z = Math.cos(a),
        front = z > 0.58;
      const length = front ? 0.125 : short ? 0.15 : red ? 0.32 : idx === 3 ? 0.46 : 0.38;
      const tip = short
        ? 1.2 - 0.142 * z + 0.077 * Math.sin(i * 17)
        : 0.99 - length * (0.72 + 0.28 * Math.sin(i * 37));
      lock(
        new V(x * 0.049, 1.083, z * 0.055 - 0.012),
        new V(x * 0.196, 1.148, z * 0.176 - 0.018),
        new V(
          x * (short ? 0.21 : 0.177) + 0.052,
          front && !short ? 1.013 + 0.046 * x + 0.048 * Math.cos(i * 15) : tip,
          z * 0.194 - 0.017,
        ),
        0.049,
        0.62 + (i % 5) * 0.18,
      );
    }
    for (let k = 0; k < 14; k++) {
      const a = k * 2.4;
      lock(
        new V(0, 1.108, -0.016),
        new V(Math.cos(a) * 0.065, 1.206, Math.sin(a) * 0.069),
        new V(0.019 + Math.cos(a) * 0.126, 1.072, Math.sin(a) * 0.126 - 0.05),
        0.058,
        0.83,
      );
    }
    if (red)
      for (const s of [-1, 1])
        for (let i = 0; i < 11; i++) {
          const a = i * 2.4;
          lock(
            new V(s * 0.105, 1, -0.065),
            new V(s * (0.25 + 0.05 * Math.cos(a)), 1.19, -0.12 + 0.08 * Math.sin(a)),
            new V(s * (0.28 + 0.065 * Math.cos(a)), 0.83 + 0.105 * Math.sin(a), -0.2 + 0.11 * Math.sin(a)),
            0.048,
            0.7 + i * 0.055,
          );
        }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.Float32BufferAttribute(verts, 3));
  geo.setAttribute("color", new THREE.Float32BufferAttribute(colors, 3));
  geo.setIndex(faces);
  geo.computeVertexNormals();
  group.add(
    new THREE.Mesh(
      geo,
      new THREE.MeshStandardMaterial({
        vertexColors: true,
        side: THREE.DoubleSide,
        roughness: 0.82,
      }),
    ),
  );
}

export function styleArtist(
  artist: THREE.SkinnedMesh<THREE.BufferGeometry, THREE.MeshStandardMaterial>,
  idx: number,
) {
  hair(artist, idx);
  const mat = artist.material;
  mat.color.set(0xffffff);
  mat.roughness = 0.88;
  mat.metalness = 0.17;
  mat.normalScale.setScalar(0.64);
  mat.aoMap = mat.metalnessMap;
  mat.aoMapIntensity = 0.65;
  mat.customProgramCacheKey = () => "tour-" + idx;
  const voice = { value: 0 };
  artist.userData.voice = voice;
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.voice = voice;
    shader.uniforms.tee = {
      value: new THREE.Color([0x133647, 0xb40828, 0x3b222a, 0x451567, 0x111327][idx]!),
    };
    shader.vertexShader =
      "uniform float voice;varying vec3 rest;\n" +
      shader.vertexShader.replace(
        "#include <begin_vertex>",
        "#include <begin_vertex>\nrest = position; transformed.y -= voice*.034*smoothstep(.075,.13,rest.z)*(1.-smoothstep(.765,.812,rest.y))*smoothstep(.68,.76,rest.y);",
      );
    shader.fragmentShader =
      "varying vec3 rest; uniform vec3 tee; uniform float voice;\n" +
      shader.fragmentShader
        .replace(
          "#include <map_fragment>",
          `
      #include <map_fragment>
      float x=abs(rest.x), y=rest.y;
      float lum=dot(diffuseColor.rgb,vec3(.299,.587,.114));
      if(rest.z>.10 && x<.115 && y>.749){
        float eye=${idx === 2 ? ".89" : idx === 1 || idx === 3 ? ".934" : ".922"};
        vec2 uv=vec2((x-.063)/.052,(y-eye-.15*(x-.064))/.028);
        float k=length(uv);
        diffuseColor.rgb*=1.-.5*(1.-smoothstep(.64,1.4,k));
        if(${idx === 2}){
          float opening=.006+.018*voice;
          vec2 lip=vec2(x/.046,(y-.794+.19*x)/opening);
          if(length(lip)<1.)diffuseColor.rgb=lip.y>.55?vec3(.83,.68,.54):(lip.y<-.52?vec3(.31,.028,.045):vec3(.021,.003,.009));
        }
      }
      float neckline=.61+1.25*x;
      float folds=.74+.12*sin(y*132.+x*12.)+.11*cos(91.*y-x*32.);
      float weave=.95+.05*cos(x*780.)*cos(y*783.);
      if(${idx !== 2} && y>.11 && y<min(.73,neckline) && x<${idx === 0 ? ".19" : ".327"}){
        diffuseColor.rgb=tee*(.54+lum*1.78)*folds*weave;
        vec2 q=vec2(rest.x,(y-.41)*.73);
        float rad=length(q);
        bool bolt=abs(q.x-.52*q.y+sign(q.y)*.024)<.026-.18*abs(q.y) && abs(q.y)<.124;
        if(rest.z>.02 && (bolt || abs(rad-.091)<.005))diffuseColor.rgb=vec3(.96,.81,.57);
      }
      if(${idx === 1 || idx === 4} && y>.14 && y<.712 && x>.05+max(0.,y-.48)*.2 && x<.327){
        diffuseColor.rgb=vec3(.027,.021,.039)*(.54+lum*2.)*folds;
        if(abs(x-.075)<.003 && y<.52)diffuseColor.rgb=vec3(.45,.39,.43);
      }
      if(y>.068 && y<.134 && x<.25){
        diffuseColor.rgb=vec3(.017,.01,.022);
        if(abs(y-.1)<.015 && fract(x*22.)<.45)diffuseColor.rgb=vec3(.7,.56,.36);
      }
      if(y<.068 && y>-.84) diffuseColor.rgb=vec3(.025,.022,.052)*(.45+lum*5.);
      if(y<-.7 && ${idx !== 2}) {
        diffuseColor.rgb=vec3(.026,.018,.025)*(.3+lum*1.4);
        if(y>-.84 && fract(y*21.)<.1)diffuseColor.rgb=vec3(.46,.28,.14);
      }
      if(y<.05 && y>-.69){
        diffuseColor.rgb*=weave*folds;
        if(${idx === 1} && rest.z>.0 && abs(y+.39+.032*sin(x*32.))<.038 && x>.051 && x<.153){
          diffuseColor.rgb=fract(y*93.+x*4.)<.39?vec3(.35,.29,.24):vec3(.16,.07,.046);
        }
      }
      if(x>.65 && x<.77 && y>.36){
        diffuseColor.rgb=vec3(.012,.008,.02);
        if(fract(x*28.)<.18)diffuseColor.rgb=vec3(.69,.6,.53);
      }
    `,
        )
        .replace(
          "#include <opaque_fragment>",
          `
      float edge=1.-abs(dot(normal,normalize(vViewPosition)));
      vec3 rim=mix(vec3(.04,.62,1.),vec3(1.,.095,.025),smoothstep(-.35,.35,normal.x));
      outgoingLight=pow(max(outgoingLight,vec3(0.)),vec3(1.12))*.96+rim*pow(edge,3.)*.34;
      #include <opaque_fragment>
    `,
        );
  };
}

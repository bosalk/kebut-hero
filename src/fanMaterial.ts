import * as T from "three";
function merch() {
  const canvas = document.createElement("canvas");
  canvas.width = 1024;
  canvas.height = 512;
  const g = canvas.getContext("2d")!;
  for (let i = 0; i < 8; i++) {
    g.save();
    g.translate(128 + (i % 4) * 256, 128 + Math.floor(i / 4) * 256);
    g.fillStyle = g.strokeStyle = ["#ffdfaa", "#f48d5b", "#e5dec6", "#ffc02e"][i % 4]!;
    g.textAlign = "center";
    g.font = "italic 1000 38px Impact, Arial Black, sans-serif";
    g.fillText(["RIOT", "KEBUT", "THRASH", "LIVE", "NOISE", "HERO", "STATIC", "CREW"][i]!, 0, -52);
    g.lineWidth = 5;
    if (i % 3 === 0) {
      g.beginPath();
      g.arc(0, 19, 57, 0, Math.PI * 2);
      g.stroke();
      g.fill(new Path2D("M8 -40 L-38 28 H-5 L-21 87 L42 9 H11 L34 -40Z"));
    } else if (i % 3 === 1) {
      g.fill(new Path2D("M-44 -29 L0 -42 L44 -29 L52 10 L27 38 L21 66 H-21 L-27 38 L-52 10Z"));
      g.globalCompositeOperation = "destination-out";
      g.fill(new Path2D("M-38 -3 L-6 9 L-25 21Z M38 -3 L6 9 L25 21Z M0 14 L-7 30 H7Z"));
      g.globalCompositeOperation = "source-over";
    } else {
      for (let j = 0; j < 5; j++) {
        g.rotate((Math.PI * 2) / 5);
        g.beginPath();
        g.moveTo(0, -37);
        g.lineTo(38, 76);
        g.stroke();
      }
    }
    g.font = "bold 20px sans-serif";
    g.fillText("?  I N  T O U R  ?", 0, 107);
    g.restore();
  }
  const t = new T.CanvasTexture(canvas);
  t.flipY = false;
  t.colorSpace = T.SRGBColorSpace;
  return t;
}
let prints: T.Texture;
export function fanMaterial(
  source: T.MeshStandardMaterial,
  poses: T.DataTexture,
  body: number,
  lamps: T.Mesh[],
) {
  const m = new T.MeshStandardMaterial({ map: source.map, roughness: 0.76, side: T.DoubleSide });
  prints ??= merch();
  const fixtures = [1, 2, 4, 6].map((i) => lamps[i]!);
  const positions = fixtures.map((f) => f.getWorldPosition(new T.Vector3()));
  const gels = fixtures.map((f) => (f.material as T.MeshBasicMaterial).color);
  m.customProgramCacheKey = () => "pit" + body;
  m.onBeforeCompile = (shader) => {
    shader.uniforms.rigPosition = { value: positions };
    shader.uniforms.rigColor = { value: gels };
    shader.uniforms.poseTable = { value: poses };
    shader.uniforms.prints = { value: prints };
    const common = "varying vec4 vLook; varying vec4 vRest; varying vec3 vFanWorld;\n";
    shader.vertexShader =
      common +
      `
 attribute vec4 pose,look,rig;
 uniform highp sampler2D poseTable;
 mat4 poseAt(float joint,int frame){
   ivec2 p=ivec2(int(joint)*4,int(pose.x)*48+frame%48);
   return mat4(texelFetch(poseTable,p,0),texelFetch(poseTable,p+ivec2(1,0),0),texelFetch(poseTable,p+ivec2(2,0),0),texelFetch(poseTable,p+ivec2(3,0),0));
 }
 mat4 sampleJoint(float j){
   int f=int(pose.y);
   return poseAt(j,f)*(1.-fract(pose.y))+poseAt(j,f+1)*fract(pose.y);
 }
 ` +
      shader.vertexShader
        .replace(
          "#include <beginnormal_vertex>",
          `
 #include <beginnormal_vertex>
 mat4 bones=sampleJoint(rig.z>=1.?rig.y:rig.x);
 if(rig.z>0. && rig.z<1.)bones=bones*(1.-rig.z)+sampleJoint(rig.y)*rig.z;
 objectNormal=mat3(bones)*objectNormal;
 `,
        )
        .replace(
          "#include <begin_vertex>",
          `
 #include <begin_vertex>
 vLook=look;vRest=vec4(position,rig.w);
 float ax=abs(position.x);
 if(${body === 0 || body === 4}){
   float wrist=smoothstep(.51,.84,ax);
   transformed.y+=wrist*(.031+.062*smoothstep(.84,.95,ax));
   transformed.z+=wrist*.032;
 }else if(${body === 2}){
   transformed.y-=.073*smoothstep(.46,.8,ax);
   transformed.z-=.06*smoothstep(.46,.8,ax);
 }
 // Bend the inner fingers for horns, or all four for the fist pump.
 if(ax>.866 && (pose.x==4. ||pose.x==6.)){
    float curl=pose.x==4.?1.:1.-smoothstep(.018,.027,abs(position.z+.109));
    float angle=min(3.05,(ax-.866)*26.);
    transformed.x=mix(position.x,sign(position.x)*(.866+.045*sin(angle)),curl);
    transformed.y-=.036*(1.-cos(angle))*curl;
 }
 if(rig.w>.5)transformed.x*=.84+.23*look.x;
 transformed=(bones*vec4(transformed,1.)).xyz;
 transformed.x+=pose.w*smoothstep(75.,170.,transformed.y)*5.;
 transformed.y+=pose.z/instanceMatrix[1].y;
 vFanWorld=(instanceMatrix*vec4(transformed,1.)).xyz;
 `,
        );
    shader.fragmentShader =
      common +
      "uniform sampler2D prints; uniform vec3 rigPosition[4],rigColor[4];\n" +
      shader.fragmentShader
        .replace(
          "#include <map_fragment>",
          `
 #include <map_fragment>
 float x=abs(vRest.x),y=vRest.y;
 float value=dot(diffuseColor.rgb,vec3(.3,.6,.1));
 float h=vLook.z;
 vec3 dye=h<.29?vec3(.038,.019,.024):h<.47?vec3(.11,.042,.018):h<.54?vec3(.34,.127,.035):h<.66?vec3(.28,.009,.024):h<.76?vec3(.054,.018,.109):h<.85?vec3(.015,.149,.163):vec3(.018,.013,.025);
 float t=vLook.y;
 vec3 shirt=t<.29?vec3(.017,.015,.027):t<.43?vec3(.133,.011,.021):t<.6?vec3(.024,.052,.113):t<.71?vec3(.076,.024,.083):t<.8?vec3(.123,.052,.025):t<.89?vec3(.115,.112,.13):vec3(.012,.076,.069);
 bool sleeve=x<(vLook.x<.28?.20:vLook.x<.81?.325:.632);
 if(vRest.w>.5 || (y>.77 && vRest.z<-.035) || y>1.004){
    diffuseColor.rgb=dye*(vRest.w>.5?1.:.59+value);
 }else if(y<.12){
    diffuseColor.rgb=vec3(.016,.019,.032)*(.7+2.*value);
 }else if(y<.71 && sleeve){
    float fold=1.+.11*sin(y*144.+x*13.)+.061*sin(52.*x-y*88.);
    diffuseColor.rgb=shirt*(.74+value*1.47)*fold;
    if(vRest.z<-.025 && x<.161 && y>.226 && y<.615){
      float id=floor(vLook.x*8.);
      vec2 uv=vec2(.5-vRest.x/.322,(.615-y)/.389);
      vec4 printInk=texture2D(prints,(uv+vec2(mod(id,4.),floor(id/4.)))/vec2(4.,2.));
      diffuseColor.rgb=mix(diffuseColor.rgb,printInk.rgb*.81,printInk.a*.91);
    }
    if(vLook.x>.7 && abs(x-.128)<.006)diffuseColor.rgb+=.065;
 }else if(x>.681 && x<.776 && vLook.x>.24){
    diffuseColor.rgb=fract(x*35.)<.16?vec3(.39,.28,.15):vec3(.014,.009,.017);
 }else{
    diffuseColor.rgb=mix(vec3(.166,.052,.024),vec3(.93,.51,.277),vLook.w)*(.5+value);
 }
 `,
        )
        .replace(
          "#include <opaque_fragment>",
          `
 vec3 N=inverseTransformDirection(normal,viewMatrix);
 float edge=pow(1.-abs(dot(normal,normalize(vViewPosition))),2.);
 float upper=smoothstep(-.99,-.03,vFanWorld.y);
 vec3 spill=vec3(0.);
 for(int j=0;j<4;j++){
   vec3 source=rigPosition[j];
   vec3 L=source-vFanWorld;
   vec3 gel=rigColor[j];
   spill+=gel*pow(max(dot(N,normalize(L)),0.),1.35)*2.9/(1.+.94*L.x*L.x+.029*L.z*L.z);
 }
 outgoingLight=outgoingLight*(.081+.212*upper)+spill*(.114+edge*.67)*upper+diffuseColor.rgb*.059;
 #include <opaque_fragment>
 `,
        );
  };
  return m;
}

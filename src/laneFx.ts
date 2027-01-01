// Efek per lane: cincin kejut + percikan api saat kena, pilar cahaya saat ditahan.
import * as THREE from "three";

const SPARKS = 14;

function fade(stops: Array<[number, number]>): THREE.CanvasTexture {
  const c = document.createElement("canvas");
  c.width = 4; c.height = 128;
  const g = c.getContext("2d")!;
  const gr = g.createLinearGradient(0, 128, 0, 0);
  for (const [at, a] of stops) gr.addColorStop(at, `rgba(255,255,255,${a})`);
  g.fillStyle = gr;
  g.fillRect(0, 0, 4, 128);
  return new THREE.CanvasTexture(c);
}

export class LaneFx {
  private ring: THREE.Mesh<THREE.RingGeometry, THREE.MeshBasicMaterial>;
  private beam: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial>;
  private flames: Array<THREE.Mesh<THREE.CircleGeometry, THREE.MeshBasicMaterial>> = [];
  private hold = 0;
  private last = 0;
  press = 0; // 0 lepas .. 1 tertekan penuh

  constructor(scene: THREE.Scene, color: string) {
    const mat = (c: THREE.ColorRepresentation, map?: THREE.Texture) => {
      const m = new THREE.MeshBasicMaterial({
        color: c, transparent: true, opacity: 0, depthWrite: false, depthTest: false,
        blending: THREE.AdditiveBlending,
      });
      if (map) m.map = map;
      return m;
    };
    this.ring = new THREE.Mesh(new THREE.RingGeometry(0.86, 1, 48), mat(color));
    const geo = new THREE.PlaneGeometry(1, 1);
    geo.translate(0, 0.5, 0); // tumbuh dari bawah
    this.beam = new THREE.Mesh(geo, mat(color, fade([[0, 0.9], [0.4, 0.35], [1, 0]])));
    const dot = new THREE.CircleGeometry(1, 10);
    for (let i = 0; i < SPARKS; i++) {
      this.flames.push(new THREE.Mesh(dot, mat(i % 3 === 0 ? 0xffffff : i % 3 === 1 ? 0xffb020 : color)));
    }
    for (const m of [this.beam, this.ring, ...this.flames]) {
      m.renderOrder = 12;
      m.visible = false;
      scene.add(m);
    }
  }

  update(at: THREE.Vector3, rx: number, now: number, hitAge: number, down: boolean, calm: boolean): void {
    const dt = Math.min(0.05, Math.max(0, (now - this.last) / 1000));
    this.last = now;
    // Turun cepat, naik agak pelan: terasa seperti tombol fisik.
    this.press += ((down ? 1 : 0) - this.press) * Math.min(1, dt * (down ? 45 : 16));
    this.hold += ((down ? 1 : 0) - this.hold) * Math.min(1, dt * (down ? 30 : 9));

    this.beam.visible = this.hold > 0.02;
    this.beam.position.copy(at);
    this.beam.scale.set(rx * 1.7, rx * (3.6 + (calm ? 0 : Math.sin(now / 45) * 0.25)), 1);
    this.beam.material.opacity = this.hold * 0.55;

    const t = hitAge / 380;
    const hit = !calm && t >= 0 && t < 1;
    this.ring.visible = hit;
    if (hit) {
      const r = rx * (1 + 1.1 * (1 - (1 - t) * (1 - t)));
      this.ring.position.copy(at);
      this.ring.scale.set(r, r * 0.55, 1);
      this.ring.material.opacity = 1 - t;
    }
    this.flames.forEach((f, i) => {
      f.visible = hit;
      if (!hit) return;
      const k = i / (SPARKS - 1) - 0.5; // sebar kiri-kanan
      const jit = (i * 0.618) % 1;
      f.position.set(
        at.x + k * rx * (1.2 + 1.8 * t),
        at.y + rx * (0.2 + (2 + 2.4 * jit) * t - 2.2 * t * t),
        at.z,
      );
      const s = rx * (0.09 + 0.09 * jit) * (1 - t);
      f.scale.set(s, s * 2.2, 1);
      f.material.opacity = 1 - t * t;
    });
  }
}

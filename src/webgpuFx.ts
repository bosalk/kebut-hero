// Renderer efek WebGPU buat KEBUT HERO: api, partikel, glow, shockwave,
// dan sparkle digambar GPU (instanced quads + shader WGSL, blending
// additive) di canvas transparan di atas canvas game. Resolusi render
// mengikuti skala HD canvas utama (devicePixelRatio penuh/supersample).
//
// Fallback: kalau browser tidak punya WebGPU, adapter/device gagal,
// atau device lost di tengah main, `active` jadi false dan game
// menggambar efek yang sama persis pakai Canvas 2D seperti sebelumnya.
// Data efeknya satu sumber (array flames/particles/flashes/shockwaves
// di main.ts) — modul ini cuma menggambar, tidak mengubah gameplay.

export interface GpuFxItem {
  x: number; // pusat, px CSS
  y: number;
  sx: number; // setengah lebar quad, px CSS
  sy: number; // setengah tinggi quad, px CSS
  r: number; // warna 0..1
  g: number;
  b: number;
  a: number; // alpha/intensitas 0..1
  rot: number; // radian
  kind: number; // 0 glow · 1 api · 2 bintang · 3 cincin · 4 streak
}

export const FX_GLOW = 0;
export const FX_FLAME = 1;
export const FX_STAR = 2;
export const FX_RING = 3;
export const FX_STREAK = 4;

// Tipe minimal WebGPU (lib.dom TypeScript belum membawa tipenya, dan
// game ini sengaja tanpa dependensi runtime/tipe tambahan).
interface GpuBuffer { destroy(): void }
interface GpuQueue {
  writeBuffer(buffer: GpuBuffer, offset: number, data: ArrayBufferView): void;
  submit(commands: unknown[]): void;
}
interface GpuDevice {
  queue: GpuQueue;
  lost: Promise<{ message?: string }>;
  createBuffer(desc: Record<string, unknown>): GpuBuffer;
  createShaderModule(desc: { code: string }): unknown;
  createRenderPipeline(desc: Record<string, unknown>): unknown;
  createBindGroup(desc: Record<string, unknown>): unknown;
  createCommandEncoder(): {
    beginRenderPass(desc: Record<string, unknown>): {
      setPipeline(p: unknown): void;
      setBindGroup(i: number, g: unknown): void;
      setVertexBuffer(i: number, b: GpuBuffer): void;
      draw(vertexCount: number, instanceCount: number): void;
      end(): void;
    };
    finish(): unknown;
  };
}
interface GpuCanvasContext {
  configure(desc: Record<string, unknown>): void;
  getCurrentTexture(): { createView(): unknown };
}
interface GpuNavigator {
  gpu?: {
    requestAdapter(): Promise<{ requestDevice(): Promise<GpuDevice> } | null>;
    getPreferredCanvasFormat(): string;
  };
}

const MAX_INSTANCES = 8192;
const FLOATS_PER_INSTANCE = 12; // pos2 size2 color4 rot kind pad2

const WGSL = /* wgsl */ `
struct Uniforms {
  viewport: vec2<f32>,
  time: f32,
  pad: f32,
}
@group(0) @binding(0) var<uniform> u: Uniforms;

struct VsOut {
  @builtin(position) pos: vec4<f32>,
  @location(0) uv: vec2<f32>,
  @location(1) color: vec4<f32>,
  @location(2) kind: f32,
}

@vertex
fn vs(
  @builtin(vertex_index) vi: u32,
  @location(0) center: vec2<f32>,
  @location(1) size: vec2<f32>,
  @location(2) color: vec4<f32>,
  @location(3) rotKind: vec2<f32>,
) -> VsOut {
  // Dua segitiga membentuk quad satuan (-1..1).
  var corners = array<vec2<f32>, 6>(
    vec2<f32>(-1.0, -1.0), vec2<f32>(1.0, -1.0), vec2<f32>(-1.0, 1.0),
    vec2<f32>(-1.0, 1.0), vec2<f32>(1.0, -1.0), vec2<f32>(1.0, 1.0),
  );
  let corner = corners[vi];
  let c = cos(rotKind.x);
  let s = sin(rotKind.x);
  let local = corner * size;
  let rotated = vec2<f32>(local.x * c - local.y * s, local.x * s + local.y * c);
  let px = center + rotated;
  var out: VsOut;
  out.pos = vec4<f32>(px.x / u.viewport.x * 2.0 - 1.0, 1.0 - px.y / u.viewport.y * 2.0, 0.0, 1.0);
  out.uv = corner;
  out.color = color;
  out.kind = rotKind.y;
  return out;
}

@fragment
fn fs(in: VsOut) -> @location(0) vec4<f32> {
  let uv = in.uv;
  let d = length(uv);
  var alpha = 0.0;
  var rgb = in.color.rgb;
  if (in.kind < 0.5) {
    // Glow lembut: inti putih panas, tepi memudar halus (bukan lingkaran keras).
    let fall = pow(max(0.0, 1.0 - d), 2.4);
    let core = pow(max(0.0, 1.0 - d), 7.0);
    alpha = fall;
    rgb = mix(rgb, vec3<f32>(1.0), core * 0.85);
  } else if (in.kind < 1.5) {
    // Api: tetesan meruncing ke atas (uv.y negatif = atas), melebar di
    // bawah, inti putih-kuning, tepi warna api yang dikirim CPU.
    let taper = mix(0.16, 1.0, smoothstep(-1.0, 0.45, uv.y));
    let p = vec2<f32>(uv.x / taper, uv.y * 0.86);
    let dd = length(p);
    let body = pow(max(0.0, 1.0 - dd), 1.7);
    let core = pow(max(0.0, 1.0 - dd), 5.0);
    alpha = body;
    rgb = mix(rgb, vec3<f32>(1.0, 0.93, 0.72), core * 0.9);
  } else if (in.kind < 2.5) {
    // Bintang sparkle 4 sisi: dua bilah runcing menyilang + inti.
    let ax = abs(uv.x);
    let ay = abs(uv.y);
    let bladeX = pow(max(0.0, 1.0 - ax), 2.0 + ay * 22.0);
    let bladeY = pow(max(0.0, 1.0 - ay), 2.0 + ax * 22.0);
    let core = pow(max(0.0, 1.0 - d), 6.0);
    alpha = clamp(bladeX + bladeY + core, 0.0, 1.0);
    rgb = mix(rgb, vec3<f32>(1.0), core * 0.8);
  } else if (in.kind < 3.5) {
    // Cincin shockwave elips: pita cahaya tipis di tepi quad.
    let band = exp(-pow((d - 0.86) * 7.0, 2.0));
    alpha = band;
    rgb = mix(rgb, vec3<f32>(1.0), band * 0.35);
  } else {
    // Streak percikan: garis memanjang meruncing di kedua ujung.
    let along = max(0.0, 1.0 - abs(uv.x));
    let across = pow(max(0.0, 1.0 - abs(uv.y)), 2.6);
    alpha = along * across;
    rgb = mix(rgb, vec3<f32>(1.0), across * along * 0.7);
  }
  let a = alpha * in.color.a;
  // Premultiplied + blending additive: glow menumpuk terang di atas game.
  return vec4<f32>(rgb * a, a);
}
`;

export class WebGpuFx {
  active = false;
  status = "WebGPU: mengecek…";
  lastCount = 0;
  private device: GpuDevice | null = null;
  private context: GpuCanvasContext | null = null;
  private pipeline: unknown = null;
  private bindGroup: unknown = null;
  private uniformBuffer: GpuBuffer | null = null;
  private instanceBuffer: GpuBuffer | null = null;
  private data = new Float32Array(MAX_INSTANCES * FLOATS_PER_INSTANCE);
  private canvas: HTMLCanvasElement;
  private width = 0;
  private height = 0;

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
  }

  async init(forceOff: boolean): Promise<boolean> {
    if (forceOff) {
      this.status = "Canvas FX (WebGPU dimatikan via ?gpu=off)";
      return false;
    }
    const gpu = (navigator as unknown as GpuNavigator).gpu;
    if (!gpu) {
      this.status = "Canvas FX (browser ini belum support WebGPU)";
      return false;
    }
    try {
      const adapter = await gpu.requestAdapter();
      if (!adapter) {
        this.status = "Canvas FX (adapter WebGPU tidak tersedia)";
        return false;
      }
      const device = await adapter.requestDevice();
      const context = this.canvas.getContext("webgpu") as unknown as GpuCanvasContext | null;
      if (!context) {
        this.status = "Canvas FX (context WebGPU gagal dibuat)";
        return false;
      }
      const format = gpu.getPreferredCanvasFormat();
      context.configure({ device, format, alphaMode: "premultiplied" });
      const module = device.createShaderModule({ code: WGSL });
      this.pipeline = device.createRenderPipeline({
        layout: "auto",
        vertex: {
          module,
          entryPoint: "vs",
          buffers: [{
            arrayStride: FLOATS_PER_INSTANCE * 4,
            stepMode: "instance",
            attributes: [
              { shaderLocation: 0, offset: 0, format: "float32x2" },
              { shaderLocation: 1, offset: 8, format: "float32x2" },
              { shaderLocation: 2, offset: 16, format: "float32x4" },
              { shaderLocation: 3, offset: 32, format: "float32x2" },
            ],
          }],
        },
        fragment: {
          module,
          entryPoint: "fs",
          targets: [{
            format,
            blend: {
              color: { srcFactor: "one", dstFactor: "one", operation: "add" },
              alpha: { srcFactor: "one", dstFactor: "one", operation: "add" },
            },
          }],
        },
        primitive: { topology: "triangle-list" },
      });
      // Buffer usage: UNIFORM=64 COPY_DST=8 · VERTEX=32 COPY_DST=8.
      this.uniformBuffer = device.createBuffer({ size: 16, usage: 64 | 8 });
      this.instanceBuffer = device.createBuffer({
        size: MAX_INSTANCES * FLOATS_PER_INSTANCE * 4,
        usage: 32 | 8,
      });
      const layout = (this.pipeline as {
        getBindGroupLayout(i: number): unknown;
      }).getBindGroupLayout(0);
      this.bindGroup = device.createBindGroup({
        layout,
        entries: [{ binding: 0, resource: { buffer: this.uniformBuffer } }],
      });
      this.device = device;
      this.context = context;
      this.active = true;
      this.status = "⚡ WebGPU FX aktif (api + partikel + glow HD)";
      // Device lost (driver reset / GPU hang): matikan diam-diam,
      // frame berikutnya Canvas 2D mengambil alih efeknya.
      void device.lost.then(() => {
        if (this.active) {
          this.active = false;
          this.status = "Canvas FX (device WebGPU lost, fallback otomatis)";
          this.canvas.style.display = "none";
        }
      });
      return true;
    } catch (err) {
      this.active = false;
      this.status = `Canvas FX (WebGPU gagal: ${err instanceof Error ? err.message : "error"})`;
      return false;
    }
  }

  resize(cssW: number, cssH: number, scale: number): void {
    this.width = cssW;
    this.height = cssH;
    this.canvas.width = Math.max(1, Math.round(cssW * scale));
    this.canvas.height = Math.max(1, Math.round(cssH * scale));
    this.canvas.style.width = `${cssW}px`;
    this.canvas.style.height = `${cssH}px`;
  }

  render(items: GpuFxItem[], nowMs: number): void {
    if (!this.active || !this.device || !this.context || !this.instanceBuffer || !this.uniformBuffer) {
      this.lastCount = 0;
      return;
    }
    const count = Math.min(items.length, MAX_INSTANCES);
    this.lastCount = count;
    try {
      const d = this.data;
      for (let i = 0; i < count; i++) {
        const it = items[i]!;
        const o = i * FLOATS_PER_INSTANCE;
        d[o] = it.x; d[o + 1] = it.y;
        d[o + 2] = it.sx; d[o + 3] = it.sy;
        d[o + 4] = it.r; d[o + 5] = it.g; d[o + 6] = it.b; d[o + 7] = it.a;
        d[o + 8] = it.rot; d[o + 9] = it.kind;
        d[o + 10] = 0; d[o + 11] = 0;
      }
      const queue = this.device.queue;
      queue.writeBuffer(this.uniformBuffer, 0, new Float32Array([this.width, this.height, nowMs / 1000, 0]));
      if (count > 0) {
        queue.writeBuffer(this.instanceBuffer, 0, d.subarray(0, count * FLOATS_PER_INSTANCE));
      }
      const encoder = this.device.createCommandEncoder();
      const pass = encoder.beginRenderPass({
        colorAttachments: [{
          view: this.context.getCurrentTexture().createView(),
          clearValue: { r: 0, g: 0, b: 0, a: 0 },
          loadOp: "clear",
          storeOp: "store",
        }],
      });
      if (count > 0) {
        pass.setPipeline(this.pipeline);
        pass.setBindGroup(0, this.bindGroup);
        pass.setVertexBuffer(0, this.instanceBuffer);
        pass.draw(6, count);
      }
      pass.end();
      queue.submit([encoder.finish()]);
    } catch {
      // Error render sesaat: fallback ke Canvas 2D mulai frame berikut.
      this.active = false;
      this.status = "Canvas FX (render WebGPU error, fallback otomatis)";
      this.canvas.style.display = "none";
    }
  }
}

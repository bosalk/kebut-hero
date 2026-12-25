import "./style.css";

// KEBUT HERO — rhythm gitar 5 lane.
// Lagu: demo sintetis, file lokal (drag-drop), atau URL YouTube yang
// diambil backend lokal (yt-dlp + ffmpeg, cache lokal). Chart dibuat
// dari analisis onset multi-band + pitch-tracking melodi gitar audio
// aslinya (lane mengikuti kontur nada riff), atau dari file chart
// terpisah (JSON/.chart/MIDI). Ada gitaris panggung yang strum/headbang
// mengikuti kombo, highway papan gitar, dan kalibrasi latency metronom.

const LANES = 5;
const LANE_COLORS = ["#37e08b", "#ff4757", "#ffd32a", "#3aa0ff", "#ff8c2e"];
const LANE_KEYS = ["A", "S", "D", "F", "G"];
const KEY_TO_LANE: Record<string, number> = {
  KeyA: 0, KeyS: 1, KeyD: 2, KeyF: 3, KeyG: 4,
  Digit1: 0, Digit2: 1, Digit3: 2, Digit4: 3, Digit5: 4,
};
// Mapping stick/gitar USB bisa dikalibrasi (lihat layar KALIBRASI STICK).

type Difficulty = "easy" | "medium" | "hard" | "expert";
// Kesulitan ala Guitar Hero 2: Easy/Medium/Hard/Expert, naik bertahap
// di TIGA hal sekaligus — kecepatan scroll, kerapatan note, dan lebar
// jendela timing.
// speed = waktu tempuh note dari ujung highway ke receptor (detik).
// Makin KECIL makin KENCANG jatuhnya:
//   Easy 2,80 dtk (santai) · Medium 1,95 · Hard 1,15 (70% lebih cepat
//   dari Medium, langsung terasa) · Expert 0,90 (lebih dari 2x Medium).
// density = peluang/kerapatan note chart (Easy jarang, Expert rapat).
const DIFF: Record<Difficulty, { label: string; speed: number; density: number; window: number; gapScale: number; subdiv: number }> = {
  easy: { label: "Easy", speed: 2.8, density: 0.35, window: 0.17, gapScale: 1.7, subdiv: 2 },
  medium: { label: "Medium", speed: 1.95, density: 0.55, window: 0.14, gapScale: 1.2, subdiv: 2 },
  hard: { label: "Hard", speed: 1.15, density: 0.8, window: 0.115, gapScale: 0.85, subdiv: 4 },
  expert: { label: "Expert", speed: 0.9, density: 1, window: 0.095, gapScale: 0.68, subdiv: 4 },
};

interface Note {
  time: number;
  lane: number;
  hold: number; // detik, 0 = tap biasa
  hit: boolean;
  missed: boolean;
  holding: boolean;
  holdDone: boolean;
}

type Phase = "menu" | "playing" | "paused" | "over";

const canvas = document.getElementById("game") as HTMLCanvasElement;
// alpha:false + desynchronized: kompositor tidak perlu blending canvas
// dengan halaman, frame lebih mulus dan warna glow lebih bersih.
const ctx = canvas.getContext("2d", { alpha: false, desynchronized: true })!;
const ui = document.getElementById("ui") as HTMLDivElement;

let W = 0;
let H = 0;
let DPR = 1;
// ===== Render HD =====
// Canvas dirender pada devicePixelRatio PENUH (tidak lagi dipotong di 2),
// dan di layar DPR 1 tetap di-supersample 2x lalu diperkecil CSS —
// tepi note, teks receptor, dan glow jadi anti-aliased halus, bukan
// bergerigi. Satu-satunya rem: total piksel dibatasi ~16,7 juta
// (setara 4K x2) supaya GPU laptop kentang tidak megap-megap; di
// bawah batas itu skalanya tidak dikurangi sama sekali.
const MAX_RENDER_PIXELS = 16_700_000;
function renderScale(): number {
  const native = window.devicePixelRatio || 1;
  const wanted = Math.max(native, 2); // supersampling minimum 2x
  const area = Math.max(1, window.innerWidth * window.innerHeight);
  const cap = Math.sqrt(MAX_RENDER_PIXELS / area);
  return Math.max(native, Math.min(wanted, cap));
}
function resize(): void {
  DPR = renderScale();
  W = window.innerWidth;
  H = window.innerHeight;
  canvas.width = Math.round(W * DPR);
  canvas.height = Math.round(H * DPR);
  canvas.style.width = `${W}px`;
  canvas.style.height = `${H}px`;
  ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
  // Anti-aliasing gambar/pattern kualitas tertinggi + teks tajam.
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
  const c = ctx as CanvasRenderingContext2D & { textRendering?: string; fontKerning?: string };
  c.textRendering = "optimizeLegibility";
  c.fontKerning = "normal";
}
window.addEventListener("resize", resize);
// Pindah monitor / zoom browser mengubah DPR tanpa resize: dengarkan.
let dprQuery: MediaQueryList | null = null;
function watchDpr(): void {
  dprQuery?.removeEventListener?.("change", onDprChange);
  dprQuery = window.matchMedia(`(resolution: ${window.devicePixelRatio || 1}dppx)`);
  dprQuery.addEventListener?.("change", onDprChange);
}
function onDprChange(): void { resize(); watchDpr(); }
resize();
watchDpr();

// Tekstur papan resolusi tinggi (2048x2048, dibuat sekali): charcoal
// brushed + bintik halus deterministik. Dipakai sebagai pattern yang
// diperkecil 4x, jadi seratnya tetap tajam di layar HD/retina tanpa
// garis kasar yang bikin pusing.
let boardPattern: CanvasPattern | null = null;
function getBoardPattern(): CanvasPattern | null {
  if (boardPattern) return boardPattern;
  const S = 2048;
  const tex = document.createElement("canvas");
  tex.width = S; tex.height = S;
  const g = tex.getContext("2d")!;
  const base = g.createLinearGradient(0, 0, S, 0);
  base.addColorStop(0, "#101118");
  base.addColorStop(0.5, "#1e202b");
  base.addColorStop(1, "#101118");
  g.fillStyle = base;
  g.fillRect(0, 0, S, S);
  let seed = 0x9e3779b9;
  const rnd = (): number => {
    seed ^= seed << 13; seed ^= seed >>> 17; seed ^= seed << 5;
    return ((seed >>> 0) % 100000) / 100000;
  };
  // Serat brushed vertikal sangat halus (ribuan garis alpha rendah).
  for (let i = 0; i < 2600; i++) {
    const x = rnd() * S;
    const light = rnd() > 0.5;
    g.strokeStyle = light
      ? `rgba(255,255,255,${0.012 + rnd() * 0.035})`
      : `rgba(0,0,0,${0.03 + rnd() * 0.07})`;
    g.lineWidth = 0.6 + rnd() * 1.6;
    g.beginPath();
    g.moveTo(x, -20);
    g.bezierCurveTo(x + (rnd() - 0.5) * 26, S * 0.33, x + (rnd() - 0.5) * 26, S * 0.66, x + (rnd() - 0.5) * 14, S + 20);
    g.stroke();
  }
  // Bintik mineral halus ala permukaan premium.
  for (let i = 0; i < 16000; i++) {
    const x = rnd() * S, y = rnd() * S, r = 0.5 + rnd() * 1.5;
    g.fillStyle = rnd() > 0.55
      ? `rgba(255,244,220,${0.02 + rnd() * 0.06})`
      : `rgba(0,0,0,${0.04 + rnd() * 0.09})`;
    g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2); g.fill();
  }
  // Kilau satin diagonal statis.
  const sheen = g.createLinearGradient(0, 0, S, S);
  sheen.addColorStop(0.34, "rgba(255,255,255,0)");
  sheen.addColorStop(0.5, "rgba(255,240,214,0.05)");
  sheen.addColorStop(0.66, "rgba(255,255,255,0)");
  g.fillStyle = sheen;
  g.fillRect(0, 0, S, S);
  boardPattern = ctx.createPattern(tex, "repeat");
  // 2048px tekstur -> tile 512px CSS: supersample 4x, tetap tajam.
  boardPattern?.setTransform(new DOMMatrix().scale(0.25));
  return boardPattern;
}

// ---------- UI ----------
ui.innerHTML = `
  <div id="hud">
    <div id="progressWrap"><div id="progress"></div></div>
    <div id="song"></div>
    <div id="healthWrap"><div id="health"></div></div>
    <div id="score"><div class="num">0</div><div class="combo"></div></div>
    <div id="judge"></div>
    <div id="comboBurst"></div>
  </div>
  <div class="panel enter" id="menu">
    <h1>KEBUT<br>HERO</h1>
    <p class="sub">Game rhythm gitar 5 lane. Note jatuh, pencet tombolnya pas di garis.</p>
    <div class="keys">${LANE_KEYS.map((k, i) => `<div class="key" style="color:${LANE_COLORS[i]};border-color:${LANE_COLORS[i]}">${k}</div>`).join("")}</div>
    <div class="row">
      <select id="difficulty">
        <option value="easy">Easy</option>
        <option value="medium" selected>Medium</option>
        <option value="hard">Hard</option>
        <option value="expert">Expert</option>
      </select>
      <button class="btn" id="playDemo">▶ LAGU DEMO</button>
      <button class="btn alt" id="pickFile">🎵 LAGU SENDIRI</button>
      <input type="file" id="fileInput" accept="audio/*" class="hidden" />
    </div>
    <div class="ytBox">
      <div class="ytTitle">▶ MODE YOUTUBE (backend lokal)</div>
      <input type="url" id="ytUrl" placeholder="Tempel link YouTube lagu rock di sini…" />
      <p class="note" id="backendStatus">Mengecek backend lokal (yt-dlp + ffmpeg)…</p>
      <div class="row ytRow">
        <label>Kepadatan
          <select id="density">
            <option value="santai">Santai</option>
            <option value="normal" selected>Normal</option>
            <option value="brutal">Brutal</option>
          </select>
        </label>
        <label>Offset <input type="range" id="offsetSlider" min="-500" max="500" step="5" value="0" />
          <span id="offsetValue">0 ms</span></label>
      </div>
      <div class="row ytRow">
        <button class="btn" id="ytPlay" type="button">▶ AMBIL &amp; MAIN</button>
        <button class="btn alt small" id="pickChart" type="button">🎼 IMPORT CHART (JSON/.chart/MIDI)</button>
        <input type="file" id="chartInput" accept=".json,.chart,.mid,.midi" class="hidden" />
        <button class="btn alt small hidden" id="clearChart" type="button">✕ Hapus chart</button>
      </div>
      <p class="note" id="chartStatus">Chart riff: onset + pitch-tracking melodi gitar dari audio aslinya — lane naik/turun mengikuti nada riff, bukan cuma ketukan drum. Import file chart kalau punya pola note sendiri.</p>
      <p class="note">Backend lokal (satu perintah <b>npm run dev</b>) mengambil audio pakai
      yt-dlp + ffmpeg ke cache lokal. Note lahir dari ketukan lagunya, bukan acak.
      Saat main: <b>[ ]</b> geser offset ±50 ms. File lagu lokal bisa di-<b>drag-drop</b> ke sini.</p>
    </div>
    <div class="row">
      <button class="btn alt" id="calibrateStick" type="button">🎸 MAPPING STICK</button>
      <button class="btn alt" id="calibrateLatency" type="button">⏱ KALIBRASI LATENCY</button>
    </div>
    <p class="note" id="padStatus">🎸 Stick belum terdeteksi — colok stick/gitar USB lalu tekan tombol apa saja.</p>
    <p class="note">Keyboard <b>A S D F G</b> (atau 1–5), klik/sentuh lane, atau stick gitar USB.
    Note panjang ditahan. <b>Esc/P</b> jeda.</p>
    <p class="note" id="status"></p>
  </div>
  <div id="ytControls" class="hidden">
    <button class="mini" id="offsetMinus" type="button">Offset −50ms [</button>
    <button class="mini" id="offsetPlus" type="button">Offset +50ms ]</button>
    <button class="mini" id="densityBtn" type="button">Kepadatan: Normal</button>
    <button class="mini" id="ytRestart" type="button">↺ Ulang</button>
    <button class="mini" id="ytStick" type="button">🎸 Stick</button>
    <button class="mini" id="ytExit" type="button">✕ Menu</button>
    <span id="ytInfo"></span>
  </div>
  <div id="dropOverlay" class="hidden">🎵 Lepaskan file lagu / chart di sini</div>
  <div class="panel hidden" id="remap">
    <div class="big">🎸 MAPPING STICK</div>
    <p class="note" id="remapPadName">Gamepad: belum terdeteksi — colok stick/gitar USB lalu tekan tombol apa saja.</p>
    <div class="row hidden" id="padDeviceRow">
      <label class="check" for="padDevice">Pilih device
        <select id="padDevice"></select>
      </label>
    </div>
    <p class="sub" id="remapPrompt">Klik <b>Remap</b> di lane yang mau diubah, lalu tekan tombol stick/gitar-nya.</p>
    <div id="remapRows"></div>
    <p class="note" id="remapLive">Live: —</p>
    <p class="note" id="remapLast">Input terakhir: —</p>
    <label class="check"><input type="checkbox" id="requireStrum" /> Wajib strum buat pukul note (tahan fret, lalu strum)</label>
    <div class="row">
      <button class="btn" id="remapSave" type="button">SIMPAN</button>
      <button class="btn alt" id="remapPreset" type="button">Preset stik biasa (L2 L1 R1 R2 A/X)</button>
      <button class="btn alt" id="remapClear" type="button">Hapus mapping</button>
      <button class="btn alt" id="remapCancel" type="button">Batal</button>
    </div>
    <p class="note">Preset stik biasa: Lane 1–5 = L2, L1, R1, R2, A/X · Strum Up/Down = D-pad atas/bawah.
    Keyboard <b>A S D F G</b> tetap jalan apa pun mapping stick-nya.</p>
  </div>
  <div class="panel hidden" id="latency">
    <div class="big">⏱ KALIBRASI LATENCY</div>
    <p class="sub">Metronom bunyi tiap 600 ms. <b>Tap tepat pas bunyi kliknya</b> —
    pakai tombol TAP besar, spasi, tombol <b>A S D F G</b>, atau tombol stick apa saja.
    10 tap valid, median keterlambatan tap jadi offset sinkronisasi yang tersimpan.</p>
    <div id="latencyPulse">●</div>
    <button class="btn" id="latencyTap" type="button">TAP!</button>
    <p class="note" id="latencyProgress">Belum mulai. Offset sekarang: 0 ms.</p>
    <p class="note" id="latencyResult"></p>
    <div class="row">
      <button class="btn" id="latencyStart" type="button">▶ MULAI METRONOM</button>
      <button class="btn alt hidden" id="latencySave" type="button">SIMPAN &amp; PAKAI OFFSET</button>
      <button class="btn alt" id="latencyCancel" type="button">Batal</button>
    </div>
    <p class="note">Kalau tap selalu telat (audio + input delay), offset positif menggeser
    note mundur supaya pencetanmu terasa nempel di garis. Hasil tersimpan di browser ini
    dan dipakai di semua mode, termasuk lagu demo.</p>
  </div>
  <div class="panel hidden" id="over">
    <div class="big" id="overTitle">SELESAI!</div>
    <div class="stats" id="overStats"></div>
    <div class="row">
      <button class="btn" id="again">MAIN LAGI</button>
      <button class="btn alt" id="toMenu">MENU</button>
    </div>
  </div>`;

const $ = (id: string): HTMLElement => document.getElementById(id)!;
const hud = $("hud");
const menuEl = $("menu");
const overEl = $("over");
const scoreNum = document.querySelector("#score .num") as HTMLElement;
const comboEl = document.querySelector("#score .combo") as HTMLElement;
const judgeEl = $("judge");
const comboBurstEl = $("comboBurst");
const healthEl = $("health");
const progressEl = $("progress");
const songEl = $("song");
const statusEl = $("status");

// ---------- State ----------
let phase: Phase = "menu";
let difficulty: Difficulty = "medium";
let notes: Note[] = [];
let songTitle = "";
let songDuration = 0;
let score = 0;
let combo = 0;
let maxCombo = 0;
let health = 70;
let counts = { perfect: 0, great: 0, good: 0, miss: 0 };
let judgeText = "";
let judgeColor = "#fff";
let judgeAt = 0;
const laneDown = [false, false, false, false, false];
const laneFlash = [0, 0, 0, 0, 0];
const laneHitAt = [0, 0, 0, 0, 0];
// Animasi hit "tas tas tas": tiap note kena receptor menghentak dan
// meledak bintang + percikan streak + shockwave dobel + flash + semburan
// api. Kelipatan kombo (10/20/30…, lebih besar di 25/50) teks kombo
// meledak di tengah layar + confetti bintang + layar bergetar tipis
// terkendali (maks ~4px, <300ms, highway sendiri tidak bergeser).
// Kombo makin tinggi, api makin besar (fireScale 1 → ~2,1 di kombo 60).
const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
interface Particle {
  x: number; y: number; vx: number; vy: number; born: number; life: number;
  r: number; color: string; kind: "spark" | "star"; rot: number; vr: number;
}
interface Ring { lane: number; born: number; color: string }
interface Shockwave { x: number; y: number; born: number; color: string; maxR: number; delay: number }
interface Flash { x: number; y: number; born: number; color: string; maxR: number }
interface Flame { x: number; y: number; vx: number; vy: number; born: number; life: number; r: number; seed: number }
interface HitGhost { lane: number; born: number; color: string }
let hitGhosts: HitGhost[] = [];
let particles: Particle[] = [];
let rings: Ring[] = [];
let shockwaves: Shockwave[] = [];
let flashes: Flash[] = [];
let flames: Flame[] = [];
const lastFlameAt = [0, 0, 0, 0, 0];
// Getar layar tipis terkendali: amplitudo dibatasi, cepat reda.
let shakeAt = -1e9;
let shakeAmp = 0;
function kickShake(amp: number): void {
  if (reducedMotion) return;
  shakeAt = performance.now();
  shakeAmp = Math.min(4.5, Math.max(shakeAmp * 0.5, amp));
}
// Kamera 3D halus: geser sedikit mengikuti lane terakhir + zoom tipis
// mengikuti kombo. Di-lerp pelan, amplitudo kecil, supaya tidak mabok.
let camX = 0;
let camZoom = 1;
let lastHitLane = 2;
// Gitaris panggung: strum tiap note kena, headbang makin liar ikut
// kombo, nunduk lesu sesaat tiap miss.
let guitaristStrumAt = 0;
let guitaristMissAt = 0;
let prevComboShown = 0;
function fireScale(): number {
  return 1 + (Math.min(combo, 60) / 60) * 1.1;
}
function spawnFlames(x: number, y: number, count: number, spread: number, speed: number, baseR: number): void {
  // Api hit = feedback gameplay inti, bukan dekorasi: tetap muncul
  // walau sistem prefers-reduced-motion (itu biang hit terasa polos).
  for (let i = 0; i < count; i++) {
    flames.push({
      x: x + (Math.random() - 0.5) * spread,
      y: y + (Math.random() - 0.5) * 8,
      vx: (Math.random() - 0.5) * 34,
      vy: -(speed * (0.65 + Math.random() * 0.7)),
      born: performance.now(),
      life: 420 + Math.random() * 380,
      r: baseR * (0.7 + Math.random() * 0.7),
      seed: Math.random() * Math.PI * 2,
    });
  }
  if (flames.length > 240) flames = flames.slice(-240);
}
function spawnHitFx(lane: number, big = false, milestone = false): void {
  laneHitAt[lane] = performance.now();
  lastHitLane = lane;
  // JANGAN return di reducedMotion: ledakan hit adalah satu-satunya
  // tanda note kena. Di sistem reduced-motion versi lama hit polos
  // total — pemain tidak tahu kena atau belum.
  const now = performance.now();
  const c = getLaneCenter(lane, 1);
  const fs = fireScale();
  const laneColor = LANE_COLORS[lane]!;
  hitGhosts.push({ lane, born: now, color: laneColor });
  if (hitGhosts.length > 16) hitGhosts = hitGhosts.slice(-16);
  rings.push({ lane, born: now, color: big || combo >= 20 ? "#ff8c2e" : laneColor });
  if (rings.length > 14) rings = rings.slice(-14);
  // Shockwave dobel: gelombang pertama cepat, kedua menyusul 70ms —
  // terasa "tas!" menghentak, bukan cincin pelan.
  const baseR = Math.max(46, Math.min(c.laneW * 0.62, 68));
  shockwaves.push({ x: c.x, y: c.y, born: now, color: "#ffffff", maxR: baseR * (milestone ? 3.6 : big ? 3.0 : 2.5), delay: 0 });
  shockwaves.push({ x: c.x, y: c.y, born: now, color: milestone ? "#ffb340" : laneColor, maxR: baseR * (milestone ? 2.8 : big ? 2.3 : 1.9), delay: 80 });
  if (shockwaves.length > 24) shockwaves = shockwaves.slice(-24);
  // Flash radial sesaat di receptor.
  flashes.push({ x: c.x, y: c.y, born: now, color: milestone ? "#ffd76a" : laneColor, maxR: baseR * (milestone ? 3.2 : big ? 2.6 : 2.1) });
  if (flashes.length > 12) flashes = flashes.slice(-12);
  // Semburan api menyembur naik dari receptor.
  spawnFlames(c.x, c.y - 4, Math.round((milestone ? 42 : big ? 30 : 22) * fs), 52, (milestone ? 330 : big ? 280 : 230) * fs, (milestone ? 14 : big ? 12 : 10) * fs);
  // Percikan streak: garis cepat menyembur ke atas menyebar.
  const sparks = milestone ? 48 : big ? 36 : 28;
  for (let i = 0; i < sparks; i++) {
    const a = -Math.PI / 2 + (Math.random() - 0.5) * 2.2;
    const sp = 120 + Math.random() * (milestone ? 380 : big ? 300 : 220);
    particles.push({
      x: c.x + (Math.random() - 0.5) * 30, y: c.y,
      vx: Math.cos(a) * sp, vy: Math.sin(a) * sp,
      born: now, life: 450 + Math.random() * 400,
      r: 2 + Math.random() * 3,
      color: Math.random() < 0.4 ? "#ffffff" : Math.random() < 0.55 ? "#ffb347" : laneColor,
      kind: "spark", rot: a, vr: 0,
    });
  }
  // Bintang sparkle berputar beterbangan dari receptor.
  const stars = milestone ? 26 : big ? 20 : 15;
  for (let i = 0; i < stars; i++) {
    const a = -Math.PI / 2 + (Math.random() - 0.5) * 2.4;
    const sp = 60 + Math.random() * (milestone ? 260 : big ? 200 : 150);
    particles.push({
      x: c.x + (Math.random() - 0.5) * 34, y: c.y - 4,
      vx: Math.cos(a) * sp, vy: Math.sin(a) * sp - 40,
      born: now, life: 650 + Math.random() * 450,
      r: 7 + Math.random() * (milestone ? 12 : 10),
      color: Math.random() < 0.5 ? "#ffd76a" : Math.random() < 0.5 ? "#ffffff" : laneColor,
      kind: "star", rot: Math.random() * Math.PI, vr: (Math.random() - 0.5) * 14,
    });
  }
  if (particles.length > 420) particles = particles.slice(-420);
  kickShake(milestone ? 4.2 : big ? 2.2 : 1.1);
}

// Teks kombo besar meledak tiap kelipatan 10 (lebih besar di 25/50/75…)
// + hujan bintang confetti dari atas highway.
function spawnComboBurst(bigMilestone: boolean): void {
  comboBurstEl.textContent = `${combo} KOMBO!${bigMilestone ? " 🔥" : ""}`;
  comboBurstEl.classList.toggle("mega", bigMilestone);
  comboBurstEl.classList.remove("explode");
  void comboBurstEl.offsetWidth; // restart animasi meledak
  comboBurstEl.classList.add("explode");
  const now = performance.now();
  const top = getHighwayBounds(0.25);
  const count = bigMilestone ? 42 : 24;
  for (let i = 0; i < count; i++) {
    particles.push({
      x: top.left + Math.random() * top.width,
      y: top.y + Math.random() * H * 0.22,
      vx: (Math.random() - 0.5) * 90,
      vy: 30 + Math.random() * 130,
      born: now, life: 700 + Math.random() * 600,
      r: 5 + Math.random() * 9,
      color: ["#ffd76a", "#ffffff", "#ffb347", ...LANE_COLORS][Math.floor(Math.random() * 8)]!,
      kind: "star", rot: Math.random() * Math.PI, vr: (Math.random() - 0.5) * 12,
    });
  }
  if (particles.length > 460) particles = particles.slice(-460);
}
function enterScreen(el: HTMLElement): void {
  el.classList.remove("enter");
  void el.offsetWidth; // restart animasi masuk
  el.classList.add("enter");
}
let lastSource: "demo" | "file" | "youtube" = "demo";
let fileBuffer: AudioBuffer | null = null;
let fileName = "";

// ---------- Audio ----------
let actx: AudioContext | null = null;
let master: GainNode | null = null;
let startAt = 0; // actx time saat lagu t=0
let pauseOffset = 0;
let bufferSource: AudioBufferSourceNode | null = null;
let demoTimer: number | null = null;
let demoEvents: Array<{ time: number; play: (t: number) => void }> = [];
let demoNext = 0;

function ensureAudio(): AudioContext {
  if (!actx) {
    actx = new AudioContext();
    master = actx.createGain();
    master.gain.value = 0.9;
    const comp = actx.createDynamicsCompressor();
    master.connect(comp).connect(actx.destination);
  }
  if (actx.state === "suspended") void actx.resume();
  return actx;
}

function songTime(): number {
  if (!actx) return 0;
  if (phase === "paused") return pauseOffset;
  return actx.currentTime - startAt;
}

function stopAudio(): void {
  if (bufferSource) {
    try { bufferSource.stop(); } catch { /* sudah berhenti */ }
    bufferSource.disconnect();
    bufferSource = null;
  }
  if (demoTimer !== null) {
    window.clearInterval(demoTimer);
    demoTimer = null;
  }
}

// ---------- Lagu demo: rock n roll sintetis orisinal ----------
// Progresi 12-bar blues E-A-B, tempo 168, gitar distorsi + bass jalan + drum.
const DEMO_BPM = 168;
const BEAT = 60 / DEMO_BPM;
const BARS = 36; // ~51 detik + intro
const CHORD_ROOTS = [
  82.41, 82.41, 82.41, 82.41, // E
  110.0, 110.0, 82.41, 82.41, // A A E E
  123.47, 110.0, 82.41, 123.47, // B A E B
];

function seeded(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function buildDemo(): { chart: Note[]; duration: number } {
  const rand = seeded(20261225);
  const chart: Note[] = [];
  demoEvents = [];
  const density = DIFF[difficulty].density;
  let lane = 2;
  let sameLaneRun = 0;
  const intro = 4 * BEAT;
  for (let bar = 0; bar < BARS; bar++) {
    const root = CHORD_ROOTS[bar % 12]!;
    const barStart = intro + bar * 4 * BEAT;
    const intensity = bar < 4 ? 0.55 : bar >= BARS - 4 ? 1 : 0.85;
    for (let step = 0; step < 8; step++) {
      const t = barStart + step * BEAT * 0.5;
      // Drum: kick di beat, snare di 2 & 4, hat tiap 8th
      demoEvents.push({ time: t, play: (at) => hat(at, step % 2 === 0 ? 0.16 : 0.1) });
      if (step % 2 === 0) demoEvents.push({ time: t, play: (at) => kick(at) });
      if (step === 2 || step === 6) demoEvents.push({ time: t, play: (at) => snare(at) });
      // Bass jalan (walking): root-3-5-6
      const bassSteps = [1, 1.26, 1.5, 1.68];
      if (step % 2 === 0) {
        const f = root * bassSteps[step / 2]!;
        demoEvents.push({ time: t, play: (at) => bassNote(at, f) });
      }
      // Gitar ritme: power chord tiap 8th, aksen di beat
      demoEvents.push({ time: t, play: (at) => guitarChord(at, root * 2, step % 2 === 0 ? 0.2 : 0.13) });
      // Lead + chart: riff pentatonik, chart mengikuti nada lead
      const playLead = rand() < density * intensity;
      if (playLead) {
        let move = Math.floor(rand() * 5) - 2;
        if (move === 0) move = rand() < 0.5 ? -1 : 1;
        let nextLane = Math.max(0, Math.min(LANES - 1, lane + move));
        if (nextLane === lane || (nextLane === 2 && sameLaneRun >= 1)) {
          nextLane = Math.max(0, Math.min(LANES - 1, lane + (lane <= 2 ? 1 : -1) * (1 + Math.floor(rand() * 2))));
        }
        sameLaneRun = nextLane === lane ? sameLaneRun + 1 : 0;
        lane = nextLane;
        const scale = [1, 1.19, 1.335, 1.5, 1.78, 2, 2.38, 2.67];
        const freq = root * 4 * scale[Math.min(scale.length - 1, lane + Math.floor(rand() * 3))]!;
        const isHold = rand() < 0.1;
        const hold = isHold ? BEAT * (1 + Math.floor(rand() * 2)) : 0;
        demoEvents.push({ time: t, play: (at) => leadNote(at, freq, hold > 0 ? hold : BEAT * 0.45) });
        chart.push({ time: t, lane, hold, hit: false, missed: false, holding: false, holdDone: false });
        // Chord note dobel di aksen (medium/hard)
        if (difficulty !== "easy" && step % 4 === 0 && rand() < (difficulty === "expert" ? 0.7 : difficulty === "hard" ? 0.55 : 0.4)) {
          const lane2 = (lane + 2 + Math.floor(rand() * 2)) % LANES;
          if (lane2 !== lane) {
            chart.push({ time: t, lane: lane2, hold: 0, hit: false, missed: false, holding: false, holdDone: false });
          }
        }
      }
    }
  }
  // Ending: chord panjang
  const endT = intro + BARS * 4 * BEAT;
  demoEvents.push({ time: endT, play: (at) => guitarChord(at, 164.81, 0.3, 2.2) });
  demoEvents.push({ time: endT, play: (at) => kick(at) });
  demoEvents.push({ time: endT, play: (at) => snare(at) });
  chart.push({ time: endT, lane: 2, hold: 1.6, hit: false, missed: false, holding: false, holdDone: false });
  demoEvents.sort((a, b) => a.time - b.time);
  chart.sort((a, b) => a.time - b.time);
  return { chart, duration: endT + 2.4 };
}

function noiseBuffer(ac: AudioContext): AudioBuffer {
  const buf = ac.createBuffer(1, ac.sampleRate * 0.5, ac.sampleRate);
  const d = buf.getChannelData(0);
  for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  return buf;
}
let cachedNoise: AudioBuffer | null = null;
function noiseSrc(ac: AudioContext): AudioBufferSourceNode {
  if (!cachedNoise) cachedNoise = noiseBuffer(ac);
  const src = ac.createBufferSource();
  src.buffer = cachedNoise;
  return src;
}

function env(g: GainNode, at: number, peak: number, dur: number): void {
  g.gain.setValueAtTime(0, at);
  g.gain.linearRampToValueAtTime(peak, at + 0.005);
  g.gain.exponentialRampToValueAtTime(0.0001, at + dur);
}

function kick(at: number): void {
  const ac = actx!;
  const o = ac.createOscillator();
  const g = ac.createGain();
  o.frequency.setValueAtTime(150, at);
  o.frequency.exponentialRampToValueAtTime(45, at + 0.12);
  env(g, at, 0.85, 0.16);
  o.connect(g).connect(master!);
  o.start(at); o.stop(at + 0.2);
}
function snare(at: number): void {
  const ac = actx!;
  const n = noiseSrc(ac);
  const f = ac.createBiquadFilter();
  f.type = "bandpass"; f.frequency.value = 1900; f.Q.value = 0.7;
  const g = ac.createGain();
  env(g, at, 0.5, 0.13);
  n.connect(f).connect(g).connect(master!);
  n.start(at); n.stop(at + 0.16);
}
function hat(at: number, vol: number): void {
  const ac = actx!;
  const n = noiseSrc(ac);
  const f = ac.createBiquadFilter();
  f.type = "highpass"; f.frequency.value = 7500;
  const g = ac.createGain();
  env(g, at, vol, 0.045);
  n.connect(f).connect(g).connect(master!);
  n.start(at); n.stop(at + 0.06);
}
function bassNote(at: number, freq: number): void {
  const ac = actx!;
  const o = ac.createOscillator();
  o.type = "triangle";
  o.frequency.value = freq;
  const g = ac.createGain();
  env(g, at, 0.42, BEAT * 0.95);
  o.connect(g).connect(master!);
  o.start(at); o.stop(at + BEAT);
}
function distortion(ac: AudioContext): WaveShaperNode {
  const ws = ac.createWaveShaper();
  const curve = new Float32Array(256);
  for (let i = 0; i < 256; i++) {
    const x = (i / 128) - 1;
    curve[i] = Math.tanh(3.2 * x);
  }
  ws.curve = curve;
  return ws;
}
let cachedDist: WaveShaperNode | null = null;
function guitarChord(at: number, root: number, vol: number, dur = BEAT * 0.48): void {
  const ac = actx!;
  if (!cachedDist) {
    cachedDist = distortion(ac);
    const f = ac.createBiquadFilter();
    f.type = "lowpass"; f.frequency.value = 3400;
    cachedDist.connect(f).connect(master!);
  }
  for (const mult of [1, 1.5, 2]) {
    const o = ac.createOscillator();
    o.type = "sawtooth";
    o.frequency.value = root * mult;
    const g = ac.createGain();
    env(g, at, vol / mult, dur);
    o.connect(g).connect(cachedDist);
    o.start(at); o.stop(at + dur + 0.05);
  }
}
function leadNote(at: number, freq: number, dur: number): void {
  const ac = actx!;
  const o = ac.createOscillator();
  o.type = "square";
  o.frequency.setValueAtTime(freq * 0.97, at);
  o.frequency.exponentialRampToValueAtTime(freq, at + 0.04);
  const f = ac.createBiquadFilter();
  f.type = "lowpass"; f.frequency.value = 4200;
  const g = ac.createGain();
  env(g, at, 0.14, Math.max(0.12, dur));
  o.connect(f).connect(g).connect(master!);
  o.start(at); o.stop(at + dur + 0.05);
}
// Suara hit dimatikan sepenuhnya atas permintaan pengguna ("tak tuk"
// mengganggu, nggak bisa galau) — feedback kena murni animasi ledakan.
function blip(freq: number, vol = 0.12, dur = 0.09): void {
  if (!actx || !master) return;
  const at = actx.currentTime;
  const o = actx.createOscillator();
  o.type = "sine";
  o.frequency.value = freq;
  const g = actx.createGain();
  env(g, at, vol, dur);
  o.connect(g).connect(master);
  o.start(at); o.stop(at + dur + 0.03);
}

function scheduleDemo(fromOffset: number): void {
  const ac = ensureAudio();
  demoNext = demoEvents.findIndex((e) => e.time >= fromOffset);
  if (demoNext < 0) demoNext = demoEvents.length;
  startAt = ac.currentTime + 0.06 - fromOffset;
  demoTimer = window.setInterval(() => {
    if (!actx) return;
    const ahead = actx.currentTime - startAt + 0.35;
    while (demoNext < demoEvents.length && demoEvents[demoNext]!.time < ahead) {
      const e = demoEvents[demoNext]!;
      e.play(startAt + e.time);
      demoNext++;
    }
  }, 60);
}

// ---------- Chart otomatis dari file lagu (deteksi ketukan/onset) ----------

// ---------- Analisis onset multi-band dari audio asli ----------
// decodeAudioData -> FFT per frame -> energi bass/mid/high ->
// spectral flux (kenaikan energi) per band -> peak picking dengan
// threshold adaptif + cooldown -> lane dari band dominan & centroid.
// BUKAN note acak / grid BPM konstan: note lahir dari ketukan lagunya.

type Density = "santai" | "normal" | "brutal";
const DENSITY: Record<Density, {
  label: string; thresholdK: number; floorPct: number;
  globalGap: number; laneGap: number; chordProb: number;
}> = {
  santai: { label: "Santai", thresholdK: 1.9, floorPct: 0.86, globalGap: 0.30, laneGap: 0.38, chordProb: 0 },
  normal: { label: "Normal", thresholdK: 1.55, floorPct: 0.74, globalGap: 0.155, laneGap: 0.24, chordProb: 0.35 },
  brutal: { label: "Brutal", thresholdK: 1.28, floorPct: 0.6, globalGap: 0.10, laneGap: 0.16, chordProb: 0.55 },
};
let density: Density = "normal";
let analyzedRaw: RawNote[] = [];
// Beat grid lagu terakhir yang dianalisis: tempo + waktu tiap beat hasil
// beat-tracking. Dipakai buat snap note ke subdivisi, garis fret, denyut
// lampu/gitaris — semua mengikuti irama lagu aslinya.
let songBeat: { bpm: number; beats: number[]; subdiv: number } | null = null;
function beatPhaseAt(t: number): number {
  if (lastSource === "demo") return t / BEAT;
  const beats = songBeat?.beats;
  if (!beats || beats.length < 2) return t / 0.5;
  if (t <= beats[0]!) return (t - beats[0]!) / Math.max(0.2, beats[1]! - beats[0]!);
  let lo = 0, hi = beats.length - 1;
  while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (beats[mid]! <= t) lo = mid; else hi = mid - 1; }
  const period = lo + 1 < beats.length ? beats[lo + 1]! - beats[lo]! : beats[lo]! - beats[lo - 1]!;
  return lo + (t - beats[lo]!) / Math.max(0.2, period);
}
const SYNC_OFFSET_KEY = "kebut-hero-sync-offset-ms";
let syncOffsetMs = (() => {
  const v = Number(localStorage.getItem(SYNC_OFFSET_KEY) ?? 0);
  return Number.isFinite(v) ? Math.max(-500, Math.min(500, v)) : 0;
})();
// Satu-satunya tempat offset diterapkan: semua mode (demo/file/YouTube/
// chart impor) membaca waktu note lewat sini, jadi kalibrasi latency
// berlaku di mana-mana dan tidak dobel.
function noteTime(n: Note): number {
  return n.time + syncOffsetMs / 1000;
}

function fftMagnitudes(re: Float32Array, im: Float32Array): void {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      [re[i], re[j]] = [re[j]!, re[i]!];
      [im[i], im[j]] = [im[j]!, im[i]!];
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = -2 * Math.PI / len;
    const wr = Math.cos(ang);
    const wi = Math.sin(ang);
    for (let i = 0; i < n; i += len) {
      let cwr = 1;
      let cwi = 0;
      for (let k = 0; k < len / 2; k++) {
        const ur = re[i + k]!;
        const ui = im[i + k]!;
        const vr = re[i + k + len / 2]! * cwr - im[i + k + len / 2]! * cwi;
        const vi = re[i + k + len / 2]! * cwi + im[i + k + len / 2]! * cwr;
        re[i + k] = ur + vr;
        im[i + k] = ui + vi;
        re[i + k + len / 2] = ur - vr;
        im[i + k + len / 2] = ui - vi;
        const nextWr = cwr * wr - cwi * wi;
        cwi = cwr * wi + cwi * wr;
        cwr = nextWr;
      }
    }
  }
}

function beatPhaseOf(beats: number[], t: number, periodSec: number): number {
  if (!beats.length) return t / periodSec;
  if (t <= beats[0]!) return (t - beats[0]!) / periodSec;
  let lo = 0, hi = beats.length - 1;
  while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (beats[mid]! <= t) lo = mid; else hi = mid - 1; }
  const next = lo + 1 < beats.length ? beats[lo + 1]! : beats[lo]! + periodSec;
  return lo + (t - beats[lo]!) / Math.max(0.15, next - beats[lo]!);
}
function timeOfPhase(beats: number[], phase: number, periodSec: number): number {
  if (!beats.length) return phase * periodSec;
  const idx = Math.floor(phase);
  const frac = phase - idx;
  if (idx < 0) return beats[0]! + phase * periodSec;
  if (idx >= beats.length) return beats[beats.length - 1]! + (phase - (beats.length - 1)) * periodSec;
  const next = idx + 1 < beats.length ? beats[idx + 1]! : beats[idx]! + periodSec;
  return beats[idx]! + frac * (next - beats[idx]!);
}

function analyzeBuffer(buf: AudioBuffer): RawNote[] {
  // Kerapatan chart lagu asli = kepadatan pilihan (Santai/Normal/Brutal)
  // diskalakan kesulitan ala GH2: Easy note jarang & berjarak lega,
  // Expert rapat & chord sering. Jadi ganti kesulitan terasa juga di
  // lagu YouTube/file, bukan cuma kecepatan scroll-nya.
  const baseCfg = DENSITY[density];
  const diff = DIFF[difficulty];
  const cfg = {
    ...baseCfg,
    thresholdK: baseCfg.thresholdK * (2 - diff.density) ,
    globalGap: baseCfg.globalGap * diff.gapScale,
    laneGap: baseCfg.laneGap * diff.gapScale,
    chordProb: Math.min(0.8, baseCfg.chordProb * diff.density * 1.6),
  };
  // Mono + downsample x2 bila sample rate tinggi: analisis lebih ringan,
  // resolusi waktu tetap ~23 ms per hop.
  const ch0 = buf.getChannelData(0);
  const ch1 = buf.numberOfChannels > 1 ? buf.getChannelData(1) : ch0;
  const ds = buf.sampleRate > 30000 ? 2 : 1;
  const sr = buf.sampleRate / ds;
  const monoLen = Math.floor(ch0.length / ds);
  const mono = new Float32Array(monoLen);
  for (let i = 0; i < monoLen; i++) {
    let sum = 0;
    for (let j = 0; j < ds; j++) sum += (ch0[i * ds + j]! + ch1[i * ds + j]!) * 0.5;
    mono[i] = sum / ds;
  }
  const FFT = 1024;
  const HOP = 512;
  const frames = Math.max(0, Math.floor((monoLen - FFT) / HOP));
  if (frames < 8) return [];
  const hopSec = HOP / sr;
  const binHz = sr / FFT;
  const bands: Array<[number, number]> = [[30, 180], [180, 2500], [2500, 9000]]; // bass, mid, high
  const bandBins = bands.map(([lo, hi]) => [
    Math.max(1, Math.floor(lo / binHz)),
    Math.min(FFT / 2 - 1, Math.ceil(hi / binHz)),
  ] as const);
  const logE: Float32Array[] = [new Float32Array(frames), new Float32Array(frames), new Float32Array(frames)];
  const centroid = new Float32Array(frames);
  // Pitch-tracking melodi: nada dominan band gitar (160–2200 Hz) per
  // frame. Lane note nanti mengikuti kontur nada ini — riff naik, lane
  // naik; riff turun, lane turun — bukan cuma posisi spektral kasar.
  const pitchMidi = new Float32Array(frames).fill(-1);
  const pitchConf = new Float32Array(frames);
  const pitchLoBin = Math.max(2, Math.floor(160 / binHz));
  const pitchHiBin = Math.min(FFT / 2 - 2, Math.ceil(2200 / binHz));
  const re = new Float32Array(FFT);
  const im = new Float32Array(FFT);
  const hann = new Float32Array(FFT);
  for (let i = 0; i < FFT; i++) hann[i] = 0.5 - 0.5 * Math.cos(2 * Math.PI * i / (FFT - 1));
  for (let f = 0; f < frames; f++) {
    const base = f * HOP;
    for (let i = 0; i < FFT; i++) {
      re[i] = mono[base + i]! * hann[i]!;
      im[i] = 0;
    }
    fftMagnitudes(re, im);
    let cNum = 0;
    let cDen = 0;
    for (let b = 0; b < 3; b++) {
      const [lo, hi] = bandBins[b]!;
      let energy = 0;
      for (let k = lo; k <= hi; k++) {
        const mag2 = re[k]! * re[k]! + im[k]! * im[k]!;
        energy += mag2;
        if (b === 1) { cNum += k * binHz * mag2; cDen += mag2; }
      }
      logE[b]![f] = Math.log10(energy + 1e-9);
    }
    centroid[f] = cDen > 0 ? cNum / cDen : 800;
    // Puncak spektral band gitar + penekanan harmonik: kalau sub-harmonik
    // (setengah frekuensi) cukup kuat, itu fundamentalnya — gitar
    // distorsi harmoniknya sering lebih keras dari nada dasarnya.
    let peakBin = -1;
    let peakMag = 0;
    let midEnergy = 0;
    for (let k = pitchLoBin; k <= pitchHiBin; k++) {
      const mag2 = re[k]! * re[k]! + im[k]! * im[k]!;
      midEnergy += mag2;
      if (mag2 > peakMag) { peakMag = mag2; peakBin = k; }
    }
    if (peakBin > 0 && midEnergy > 0) {
      let bin = peakBin;
      for (let guard = 0; guard < 2; guard++) {
        const sub = Math.round(bin / 2);
        if (sub < pitchLoBin) break;
        const subMag = Math.max(
          re[sub - 1]! ** 2 + im[sub - 1]! ** 2,
          re[sub]! ** 2 + im[sub]! ** 2,
          re[sub + 1]! ** 2 + im[sub + 1]! ** 2);
        if (subMag > peakMag * 0.22) { bin = sub; peakMag = subMag; } else break;
      }
      // Interpolasi parabolik biar nada di antara dua bin tetap akurat.
      const m0 = Math.log((re[bin - 1]! ** 2 + im[bin - 1]! ** 2) + 1e-12);
      const m1 = Math.log((re[bin]! ** 2 + im[bin]! ** 2) + 1e-12);
      const m2 = Math.log((re[bin + 1]! ** 2 + im[bin + 1]! ** 2) + 1e-12);
      const denom = m0 - 2 * m1 + m2;
      const shiftBins = denom !== 0 ? Math.max(-0.5, Math.min(0.5, 0.5 * (m0 - m2) / denom)) : 0;
      const freq = (bin + shiftBins) * binHz;
      pitchMidi[f] = 69 + 12 * Math.log2(freq / 440);
      pitchConf[f] = Math.min(1, peakMag / (midEnergy + 1e-12) * 6);
    }
  }
  // Spectral flux per band + skor gabungan. Band mid (gitar) paling
  // berat: chart harus mengikuti riff, bukan kick drum & hi-hat.
  const weights = [0.55, 1.2, 0.4];
  const flux: Float32Array[] = [new Float32Array(frames), new Float32Array(frames), new Float32Array(frames)];
  const score = new Float32Array(frames);
  const totalLogE = new Float32Array(frames);
  for (let f = 0; f < frames; f++) {
    totalLogE[f] = Math.max(logE[0]![f]!, logE[1]![f]!, logE[2]![f]!);
    if (f === 0) continue;
    let s = 0;
    for (let b = 0; b < 3; b++) {
      flux[b]![f] = Math.max(0, logE[b]![f]! - logE[b]![f - 1]!);
      s += weights[b]! * flux[b]![f]!;
    }
    score[f] = s;
  }
  const sortedScore = [...score].sort((a, b) => a - b);
  const floor = sortedScore[Math.floor(sortedScore.length * cfg.floorPct)] ?? 0;
  const maxLogE = Math.max(...totalLogE);
  const winFrames = Math.max(8, Math.round(0.75 / hopSec));
  // Rata-rata lokal skor (prefix sum)
  const prefix = new Float64Array(frames + 1);
  for (let f = 0; f < frames; f++) prefix[f + 1] = prefix[f]! + score[f]!;
  const localMean = (f: number): number => {
    const lo = Math.max(0, f - winFrames);
    const hi = Math.min(frames, f + winFrames);
    return (prefix[hi]! - prefix[lo]!) / Math.max(1, hi - lo);
  };

  // Pass 1: kumpulkan kandidat onset + skor posisi spektral kontinu.
  interface Cand { t: number; pos: number; midi: number; hold: number; strong: boolean; dom: number; second: number; fb: number; fm: number; fh: number; sc: number }
  const cands: Cand[] = [];
  let lastCandAt = -9;
  let lastCandMidi = -1;
  for (let f = 2; f < frames - 2; f++) {
    const t = f * hopSec;
    if (t < 0.35 || t > buf.duration - 0.4) continue;
    if (totalLogE[f]! < maxLogE - 2.2) continue;
    const sc = score[f]!;
    const isOnset = sc >= floor && sc >= localMean(f) * cfg.thresholdK + 0.02 &&
      sc >= score[f - 1]! && sc >= score[f + 1]! && sc >= score[f - 2]! && sc >= score[f + 2]!;
    // Riff legato/hammer-on: nada berubah jelas tanpa serangan baru.
    // Kalau pitch stabil bergeser >=3 semitone dari note terakhir dan
    // band gitarnya kuat, itu note riff juga — bukan cuma beat.
    const midiNow = pitchMidi[f]!;
    const isPitchChange = !isOnset && lastCandMidi > 0 && midiNow > 0 &&
      Math.abs(midiNow - lastCandMidi) >= 3 && pitchConf[f]! > 0.35 &&
      Math.abs(pitchMidi[f + 1]! - midiNow) < 1.2 &&
      Math.abs(pitchMidi[f + 2]! - midiNow) < 1.2 &&
      flux[1]![f]! > 0.015 && sc >= floor * 0.45;
    if (!isOnset && !isPitchChange) continue;
    if (t - lastCandAt < cfg.globalGap) continue;
    const fb = flux[0]![f]! * weights[0]!;
    const fm = flux[1]![f]! * weights[1]!;
    const fh = flux[2]![f]! * weights[2]!;
    const dom = Math.max(fb, fm, fh);
    const sum = fb + fm + fh + 1e-9;
    // Posisi kontinu 0..4: bass kiri, high kanan, mid dari centroid log.
    const centPos = Math.max(0, Math.min(4,
      Math.log2(Math.max(120, centroid[f]!) / 160) / Math.log2(3200 / 160) * 4));
    const pos = (fb * 0.3 + fm * centPos + fh * 3.7) / sum;
    const domBand = dom === fb ? 0 : dom === fh ? 2 : 1;
    // Posisi lane dari nada melodi: MIDI 45 (A2) → kiri, 76 (E5) →
    // kanan. Dicampur posisi spektral lama sebagai penyeimbang, bobot
    // pitch naik kalau deteksinya yakin dan band gitar yang dominan.
    const midiMed = [pitchMidi[f]!, pitchMidi[f + 1]!, pitchMidi[f + 2]!]
      .filter((m) => m > 0).sort((a, b) => a - b)[1] ?? midiNow;
    const conf = Math.max(pitchConf[f]!, pitchConf[f + 1]!);
    const pitchPos = Math.max(0, Math.min(4, (midiMed - 47) / (73 - 47) * 4));
    const pitchWeight = midiMed > 0 ? Math.min(0.96, 0.6 + conf * 0.5) * (fm >= fb ? 1 : 0.72) : 0;
    const riffPos = pos * (1 - pitchWeight) + pitchPos * pitchWeight;
    let hold = 0;
    const sustainFrames = Math.round(0.5 / hopSec);
    const pitchSustained = midiMed > 0 && f + sustainFrames < frames &&
      Math.abs(pitchMidi[f + sustainFrames]! - midiMed) < 1.5;
    if (f + sustainFrames < frames &&
        logE[domBand]![f + sustainFrames]! > logE[domBand]![f]! - 0.35 &&
        score[f + Math.round(0.25 / hopSec)]! < sc * 0.5 &&
        (pitchSustained || midiMed <= 0)) hold = 0.55;
    const second = [fb, fm, fh].sort((a, b) => b - a)[1]!;
    cands.push({ t, pos: riffPos, midi: midiMed, hold, strong: sc > floor * 2.2, dom, second, fb, fm, fh, sc });
    lastCandAt = t;
    if (midiMed > 0) lastCandMidi = midiMed;
  }
  // ---------- Beat-tracking: tempo + grid beat lagu ----------
  // Envelope ketukan drum (bass+high dominan) -> autokorelasi buat tempo
  // -> dynamic programming (Ellis) buat urutan beat yang mengikuti drift
  // tempo lagu. Note kemudian di-snap ke subdivisi grid ini; onset yang
  // jauh dari ketukan dibuang — chart nempel irama, bukan melayang.
  {
    const env = new Float32Array(frames);
    for (let f = 1; f < frames; f++) {
      env[f] = flux[0]![f]! * 1.3 + flux[2]![f]! * 0.9 + flux[1]![f]! * 0.55;
    }
    // Haluskan sedikit + normalisasi
    const envS = new Float32Array(frames);
    let envMax = 1e-9;
    for (let f = 0; f < frames; f++) {
      envS[f] = (env[Math.max(0, f - 1)]! + env[f]! * 2 + env[Math.min(frames - 1, f + 1)]!) / 4;
      if (envS[f]! > envMax) envMax = envS[f]!;
    }
    for (let f = 0; f < frames; f++) envS[f] = envS[f]! / envMax;
    // Autokorelasi lag tempo 55–190 BPM, prior lembut ke ~120 BPM
    const minLag = Math.max(4, Math.round(60 / 190 / hopSec));
    const maxLag = Math.min(frames - 1, Math.round(60 / 55 / hopSec));
    let bestLag = Math.round(0.5 / hopSec);
    let bestScore = -Infinity;
    const acScores = new Map<number, number>();
    for (let lag = minLag; lag <= maxLag; lag++) {
      let sum = 0;
      for (let f = lag; f < frames; f++) sum += envS[f]! * envS[f - lag]!;
      sum /= (frames - lag);
      const bpm = 60 / (lag * hopSec);
      const prior = Math.exp(-0.5 * Math.pow(Math.log2(bpm / 122) / 0.85, 2));
      const weighted = sum * (0.55 + 0.45 * prior);
      acScores.set(lag, weighted);
      if (weighted > bestScore) { bestScore = weighted; bestLag = lag; }
    }
    // Koreksi oktaf: kalau lag dobel/setengah hampir sekuat, pilih yang
    // BPM-nya lebih masuk akal buat lagu rock/pop (80–170).
    const bpmOf = (lag: number) => 60 / (lag * hopSec);
    if (bpmOf(bestLag) > 170 && acScores.get(bestLag * 2) !== undefined &&
        acScores.get(bestLag * 2)! > bestScore * 0.8) bestLag *= 2;
    else if (bpmOf(bestLag) < 80) {
      const half = Math.round(bestLag / 2);
      if (acScores.get(half) !== undefined && acScores.get(half)! > bestScore * 0.8) bestLag = half;
    }
    // Interpolasi parabolik skor autokorelasi: periode pecahan frame,
    // biar BPM tidak terkuantisasi kasar oleh hop 23 ms.
    const acPrev = acScores.get(bestLag - 1) ?? bestScore;
    const acNext = acScores.get(bestLag + 1) ?? bestScore;
    const acDenom = acPrev - 2 * bestScore + acNext;
    const lagShift = acDenom !== 0 ? Math.max(-0.5, Math.min(0.5, 0.5 * (acPrev - acNext) / acDenom)) : 0;
    const period = bestLag + lagShift; // frame per beat (pecahan)
    // DP beat-tracking: skor beat = kekuatan onset di frame itu, transisi
    // dihukum kalau jarak beat menyimpang dari periode tempo.
    const dp = new Float64Array(frames).fill(-Infinity);
    const back = new Int32Array(frames).fill(-1);
    const minStep = Math.max(3, Math.round(period * 0.72));
    const maxStep = Math.round(period * 1.38);
    for (let f = 0; f < frames; f++) {
      const local = envS[f]! * 2.2;
      if (f < minStep) { dp[f] = local; continue; }
      let best = -Infinity;
      let bestPrev = -1;
      for (let step = minStep; step <= maxStep && step <= f; step++) {
        const prev = f - step;
        if (dp[prev] === -Infinity) continue;
        const dev = (step - period) / period;
        const val = dp[prev]! - 6.5 * dev * dev;
        if (val > best) { best = val; bestPrev = prev; }
      }
      // Mulai rantai baru juga boleh (intro sepi), tapi dihukum ringan.
      if (local - 0.6 > best + local) { dp[f] = local - 0.6; back[f] = -1; }
      else { dp[f] = best + local; back[f] = bestPrev; }
    }
    let endF = frames - 1;
    let endScore = -Infinity;
    for (let f = Math.max(0, frames - maxStep); f < frames; f++) {
      if (dp[f]! > endScore) { endScore = dp[f]!; endF = f; }
    }
    const beatFrames: number[] = [];
    for (let f = endF; f >= 0; f = back[f]!) {
      beatFrames.push(f);
      if (back[f] === -1) break;
    }
    beatFrames.reverse();
    // Buang beat awal yang rantainya putus/terlalu rapat, rapikan.
    const beats: number[] = [];
    for (const bf of beatFrames) {
      const bt = bf * hopSec;
      if (!beats.length || bt - beats[beats.length - 1]! > period * hopSec * 0.6) beats.push(bt);
    }
    const bpm = bpmOf(period);
    // Subdivisi: Santai 8th, Normal/Brutal 16th — tapi kalau lagu triplet/
    // shuffle (onset nempel grid 3 jauh lebih baik), pakai triplet.
    // Subdivisi grid ikut kesulitan: Easy/Medium maksimal 8th,
    // Hard/Expert 16th (tetap tunduk pilihan Santai).
    let subdiv = Math.min(density === "santai" ? 2 : 4, diff.subdiv);
    if (density !== "santai" && diff.subdiv >= 4 && beats.length > 4 && cands.length > 12) {
      const capture = (sub: number): number => {
        let hit = 0;
        for (const c of cands) {
          const ph = beatPhaseOf(beats, c.t, period * hopSec);
          const frac = ph - Math.floor(ph);
          const dist = Math.abs(frac * sub - Math.round(frac * sub)) / sub;
          if (dist < 0.09) hit += c.sc;
        }
        return hit;
      };
      if (capture(3) > capture(4) * 1.18) subdiv = 3;
    }
    songBeat = { bpm, beats, subdiv };
    // Snap + saring off-grid + aksen: note di beat boleh lemah, note
    // 16th ganjil harus aksen beneran (drum/riff keras), sisanya buang.
    const periodSec = period * hopSec;
    const snapped: Cand[] = [];
    for (const c of cands) {
      const ph = beatPhaseOf(beats, c.t, periodSec);
      const gridPh = Math.round(ph * subdiv) / subdiv;
      const snapT = timeOfPhase(beats, gridPh, periodSec);
      const dist = Math.abs(snapT - c.t);
      const subdivDur = periodSec / subdiv;
      const tol = Math.min(0.085, subdivDur * 0.48);
      if (dist > tol && !c.strong) continue;
      if (dist > tol * 1.7) continue; // jauh dari ketukan: bukan note
      const subIdx = ((Math.round(ph * subdiv) % subdiv) + subdiv) % subdiv;
      const onBeat = subIdx === 0;
      const onHalf = subdiv === 4 && subIdx === 2;
      // Aksen drum: bass menghantam di beat -> note wajib ada & boleh chord.
      const drumAccent = c.fb > c.dom * 0.55;
      if (!onBeat && !onHalf && density === "normal" && c.sc < floor * 1.7 && !drumAccent) continue;
      if (!onBeat && density === "santai" && c.sc < floor * 1.25 && !drumAccent) continue;
      c.t = Math.max(0.05, snapT);
      if (c.hold > 0) c.hold = Math.max(subdivDur, Math.round(c.hold / subdivDur) * subdivDur);
      if (onBeat && drumAccent) c.strong = true;
      snapped.push(c);
    }
    // Dedup waktu snap yang sama: simpan maks 2 kandidat terkuat per titik
    // grid (chord), buang duplikat posisi mirip.
    snapped.sort((a, b) => a.t - b.t || b.sc - a.sc);
    const dedup: Cand[] = [];
    for (const c of snapped) {
      const same = dedup.filter((d) => Math.abs(d.t - c.t) < 0.01);
      if (same.length >= 2) continue;
      if (same.some((d) => Math.abs(d.pos - c.pos) < 0.8)) continue;
      dedup.push(c);
    }
    cands.length = 0;
    cands.push(...dedup);
  }
  // Normalisasi kuantil posisi spektral lagu ini sendiri: onset
  // terendah ke lane kiri, tertinggi ke lane kanan. Tanpa ini lagu rock
  // (mid dominan) menumpuk semua note di lane tengah.
  const sortedPos = cands.map((c) => c.pos).sort((a, b) => a - b);
  const q = (pct: number): number =>
    sortedPos[Math.min(sortedPos.length - 1, Math.floor(sortedPos.length * pct))] ?? 2;
  const posLo = q(0.08);
  const posHi = Math.max(posLo + 0.35, q(0.92));
  const laneOf = (pos: number): number =>
    Math.max(0, Math.min(LANES - 1, Math.round((pos - posLo) / (posHi - posLo) * (LANES - 1))));
  // Pass 2: cooldown per lane + chord band kedua.
  const raw: RawNote[] = [];
  const lastLaneAt = [-9, -9, -9, -9, -9];
  let prevLane = 2;
  let prevMidi = -1;
  let sameRun = 0;
  for (const c of cands) {
    let lane = laneOf(c.pos);
    if (!c.strong && Math.abs(lane - prevLane) > 2) {
      lane = prevLane + Math.sign(lane - prevLane) * 2;
    }
    // Kontur riff: nada bergerak kecil, lane ikut bergerak kecil —
    // jangan lompat jauh kalau melodinya cuma geser 1-2 semitone.
    if (c.midi > 0 && prevMidi > 0 && Math.abs(c.midi - prevMidi) < 4.5 &&
        Math.abs(lane - prevLane) > 1) {
      lane = prevLane + Math.sign(lane - prevLane);
    }
    // Nada sama berulang (pedal riff) sah di lane sama; yang digeser
    // cuma pengulangan yang nadanya sebenarnya sudah berubah.
    if (lane === prevLane && sameRun >= 2 &&
        !(c.midi > 0 && prevMidi > 0 && Math.abs(c.midi - prevMidi) < 1.5)) {
      // Jangan tiga note beruntun di lane sama: geser ke arah posisinya.
      const dir = c.pos >= 2 ? 1 : -1;
      const alt = [lane + dir, lane - dir, lane + 2 * dir, lane - 2 * dir]
        .find((l) => l >= 0 && l < LANES && c.t - lastLaneAt[l]! >= cfg.laneGap);
      if (alt !== undefined) lane = alt;
    }
    if (c.t - lastLaneAt[lane]! < cfg.laneGap) {
      const alt = [lane - 1, lane + 1, lane - 2, lane + 2]
        .find((l) => l >= 0 && l < LANES && c.t - lastLaneAt[l]! >= cfg.laneGap);
      if (alt === undefined) continue;
      lane = alt;
    }
    raw.push({ time: c.t, lane, hold: c.hold });
    lastLaneAt[lane] = c.t;
    sameRun = lane === prevLane ? sameRun + 1 : 0;
    prevLane = lane;
    if (c.midi > 0) prevMidi = c.midi;
    // Chord dobel cuma buat power-chord beneran: bass + mid sama-sama
    // menghantam, bukan tiap snare/hi-hat keras.
    if (cfg.chordProb > 0 && c.strong && c.fb > c.dom * 0.5 && c.fm > c.dom * 0.5) {
      const lane2 = c.dom === c.fb ? 3 : c.dom === c.fh ? 1 : (lane <= 2 ? 4 : 0);
      if (lane2 !== lane && c.t - lastLaneAt[lane2]! >= cfg.laneGap) {
        raw.push({ time: c.t, lane: lane2, hold: 0 });
        lastLaneAt[lane2] = c.t;
      }
    }
  }
  return cleanRawNotes(raw);
}

function buildAudioNotes(): Note[] {
  if (importedChart) {
    const { raw } = pickVariant(importedChart);
    return raw
      .map((n) => ({
        time: n.time + importedChart!.fileOffset,
        lane: n.lane, hold: n.hold,
        hit: false, missed: false, holding: false, holdDone: false,
      }))
      .filter((n) => n.time >= 0.05)
      .sort((a, b) => a.time - b.time);
  }
  return analyzedRaw
    .map((n) => ({
      time: n.time, lane: n.lane, hold: n.hold,
      hit: false, missed: false, holding: false, holdDone: false,
    }))
    .filter((n) => n.time >= 0.05)
    .sort((a, b) => a.time - b.time);
}

// Offset/kepadatan diubah di tengah lagu: note terlihat dipertahankan,
// note berikutnya dibangun ulang.
function rebuildFutureNotes(): void {
  if (phase !== "playing" || lastSource === "demo") return;
  const threshold = songTime() + DIFF[difficulty].speed;
  const kept = notes.filter((n) => noteTime(n) <= threshold);
  const fresh = buildAudioNotes().filter((n) => noteTime(n) > threshold);
  notes = [...kept, ...fresh].sort((a, b) => a.time - b.time);
  refreshSongLabel();
}

function refreshSongLabel(): void {
  const src = importedChart
    ? `chart ${importedChart.name} (${pickVariant(importedChart).key})`
    : `riff nempel beat ${songBeat ? Math.round(songBeat.bpm) + " BPM" : ""} ${DENSITY[density].label}`;
  songEl.textContent = `${songTitle} · ${DIFF[difficulty].label} · ${notes.length} note · ${src} · offset ${syncOffsetMs}ms`;
}

function setSyncOffsetMs(ms: number, announce = false): void {
  syncOffsetMs = Math.max(-500, Math.min(500, Math.round(ms / 5) * 5));
  localStorage.setItem(SYNC_OFFSET_KEY, String(syncOffsetMs));
  ($("offsetSlider") as HTMLInputElement).value = String(syncOffsetMs);
  $("offsetValue").textContent = `${syncOffsetMs > 0 ? "+" : ""}${syncOffsetMs} ms`;
  rebuildFutureNotes();
  if (announce) setJudge(`OFFSET ${syncOffsetMs > 0 ? "+" : ""}${syncOffsetMs} ms`, "#ffd76a");
}

// ---------- Mulai / jeda / selesai ----------
function resetState(): void {
  score = 0; combo = 0; maxCombo = 0; health = 70;
  counts = { perfect: 0, great: 0, good: 0, miss: 0 };
  judgeText = "";
  for (const n of notes) { n.hit = false; n.missed = false; n.holding = false; n.holdDone = false; }
  updateHud();
}

function startGame(source: "demo" | "file" | "youtube", fromOffset = 0): void {
  ensureAudio();
  stopAudio();
  lastSource = source;
  difficulty = ($("difficulty") as HTMLSelectElement).value as Difficulty;
  if (source === "demo") {
    const built = buildDemo();
    notes = built.chart;
    songDuration = built.duration;
    songTitle = "🎸 Rock n Roll Demo (sintetis orisinal)";
    if (fromOffset === 0) resetState();
    phase = "playing";
    scheduleDemo(fromOffset);
  } else {
    if (!fileBuffer) return;
    if (fromOffset === 0) {
      notes = buildAudioNotes();
      resetState();
    }
    songDuration = fileBuffer.duration;
    songTitle = source === "youtube" ? `▶ ${fileName}` : `🎵 ${fileName}`;
    phase = "playing";
    const ac = ensureAudio();
    bufferSource = ac.createBufferSource();
    bufferSource.buffer = fileBuffer;
    bufferSource.connect(master!);
    startAt = ac.currentTime + 0.06 - fromOffset;
    bufferSource.start(ac.currentTime + 0.06, fromOffset);
  }
  menuEl.classList.add("hidden");
  overEl.classList.add("hidden");
  hud.style.display = "block";
  enterScreen(hud);
  particles = []; rings = []; flames = []; shockwaves = []; flashes = []; hitGhosts = [];
  shakeAmp = 0;
  comboBurstEl.classList.remove("explode");
  comboBurstEl.textContent = "";
  $("ytControls").classList.toggle("hidden", source === "demo");
  if (source === "demo") {
    songEl.textContent = `${songTitle} · ${DIFF[difficulty].label} · ${notes.length} note`;
  } else {
    refreshSongLabel();
  }
}

function pauseGame(): void {
  if (phase !== "playing") return;
  pauseOffset = songTime();
  phase = "paused";
  stopAudio();
  judgeText = "JEDA — Esc/P lanjut";
  judgeColor = "#fff";
  judgeAt = performance.now();
  showJudge();
}

function resumeGame(): void {
  if (phase !== "paused") return;
  startGame(lastSource, pauseOffset);
}

function endGame(failed: boolean): void {
  phase = "over";
  stopAudio();
  $("ytControls").classList.add("hidden");
  hud.style.display = "none";
  const total = Math.max(1, counts.perfect + counts.great + counts.good + counts.miss);
  const acc = ((counts.perfect + counts.great * 0.7 + counts.good * 0.4) / total) * 100;
  const grade = failed ? "💀" : acc >= 95 ? "S" : acc >= 88 ? "A" : acc >= 75 ? "B" : acc >= 60 ? "C" : "D";
  const bestKey = `kebut-hero-best-${lastSource}-${difficulty}`;
  const best = Math.max(score, Number(localStorage.getItem(bestKey) ?? 0));
  localStorage.setItem(bestKey, String(best));
  $("overTitle").textContent = failed ? "PENONTON BUBAR!" : `SELESAI! Nilai ${grade}`;
  $("overStats").innerHTML =
    `Skor <b>${score.toLocaleString("id-ID")}</b> (terbaik ${best.toLocaleString("id-ID")})<br>` +
    `Kombo maks <b>${maxCombo}x</b> · Akurasi <b>${acc.toFixed(1)}%</b><br>` +
    `Perfect ${counts.perfect} · Great ${counts.great} · Good ${counts.good} · Miss ${counts.miss}`;
  overEl.classList.remove("hidden");
  enterScreen(overEl);
}



// ---------- Mode YouTube via backend lokal (yt-dlp + ffmpeg) ----------
// Frontend kirim URL ke backend lokal; backend mengunduh & mengonversi
// audio ke cache lokal, frontend decodeAudioData lalu analisis onset
// multi-band. Chart file terpisah (JSON/.chart/MIDI) tetap bisa dipakai
// sebagai pola note pengganti hasil analisis.

interface RawNote { time: number; lane: number; hold: number }
interface ImportedChart {
  name: string;
  title: string;
  bpm: number | null;
  fileOffset: number;
  variants: Record<string, RawNote[]>;
}
let importedChart: ImportedChart | null = null;

function parseYouTubeUrl(raw: string): { videoId: string } | null {
  const text = raw.trim();
  if (!text) return null;
  if (/^[\w-]{11}$/.test(text)) return { videoId: text };
  let url: URL;
  try {
    url = new URL(/^https?:\/\//i.test(text) ? text : `https://${text}`);
  } catch {
    return null;
  }
  const host = url.hostname.replace(/^(www\.|m\.|music\.)/, "");
  if (!["youtube.com", "youtube-nocookie.com", "youtu.be"].includes(host)) return null;
  let videoId = url.searchParams.get("v") ?? "";
  const parts = url.pathname.split("/").filter(Boolean);
  if (!videoId && host === "youtu.be" && parts[0]) videoId = parts[0];
  if (!videoId && parts.length >= 2 && ["shorts", "live", "embed", "v"].includes(parts[0]!)) {
    videoId = parts[1]!;
  }
  return /^[\w-]{11}$/.test(videoId) ? { videoId } : null;
}

async function checkBackendHealth(): Promise<void> {
  const el = $("backendStatus");
  try {
    const res = await fetch("/api/health");
    if (!res.ok) throw new Error(String(res.status));
    const data = await res.json() as {
      ytDlp: boolean; ffmpeg: boolean;
      ytDlpVersion: string | null; ffmpegVersion: string | null;
    };
    el.textContent = data.ytDlp && data.ffmpeg
      ? `✅ Backend lokal siap · yt-dlp ${data.ytDlpVersion} · ffmpeg terpasang`
      : `⚠️ Tool belum terpasang: ${[!data.ytDlp && "yt-dlp", !data.ffmpeg && "ffmpeg"].filter(Boolean).join(" dan ")}. ` +
        "Windows: winget install yt-dlp.yt-dlp Gyan.FFmpeg · macOS: brew install yt-dlp ffmpeg · " +
        "Linux: sudo apt install ffmpeg && pipx install yt-dlp";
  } catch {
    el.textContent = "⚠️ Backend lokal tidak terjangkau. Jalanin game pakai satu perintah: npm run dev";
  }
}

async function decodeAndAnalyze(data: ArrayBuffer, title: string): Promise<void> {
  const ac = ensureAudio();
  statusEl.textContent = `Decode audio ${title}…`;
  fileBuffer = await ac.decodeAudioData(data);
  fileName = title;
  if (!importedChart) {
    statusEl.textContent = `Analisis onset bass/mid/high (${DENSITY[density].label})…`;
    // Beri kesempatan UI menggambar status sebelum analisis berat.
    await new Promise((r) => setTimeout(r, 30));
    analyzedRaw = analyzeBuffer(fileBuffer);
    if (!analyzedRaw.length) {
      throw new Error("Tidak ketemu ketukan di audio itu. Coba kepadatan Brutal atau lagu lain.");
    }
  }
}

async function startYouTubeAudio(): Promise<void> {
  const input = $("ytUrl") as HTMLInputElement;
  if (!parseYouTubeUrl(input.value)) {
    statusEl.textContent = "Link YouTube tidak dikenali. Tempel link video lagu rock-nya (watch/youtu.be/shorts).";
    input.focus();
    return;
  }
  const btn = $("ytPlay") as HTMLButtonElement;
  btn.disabled = true;
  try {
    statusEl.textContent = "Backend lokal mengambil audio pakai yt-dlp + ffmpeg… (pertama kali bisa agak lama)";
    const res = await fetch("/api/youtube", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ url: input.value.trim() }),
    });
    const data = await res.json().catch(() => null) as
      { ok: boolean; title?: string; audioUrl?: string; cached?: boolean; error?: string } | null;
    if (!res.ok || !data?.ok || !data.audioUrl) {
      throw new Error(data?.error || `Backend error (${res.status}). Jalanin pakai npm run dev.`);
    }
    statusEl.textContent = data.cached
      ? `Audio dari cache lokal: ${data.title}`
      : `Audio beres: ${data.title}`;
    const audioRes = await fetch(data.audioUrl);
    if (!audioRes.ok) throw new Error("Gagal mengambil audio dari cache backend.");
    await decodeAndAnalyze(await audioRes.arrayBuffer(), data.title || "YouTube");
    startGame("youtube");
  } catch (err) {
    statusEl.textContent = err instanceof Error ? err.message : "Gagal mengambil lagu YouTube.";
    void checkBackendHealth();
  } finally {
    btn.disabled = false;
  }
}

async function playLocalFile(file: File): Promise<void> {
  const lower = file.name.toLowerCase();
  if (/\.(json|chart|mid|midi)$/.test(lower)) {
    await handleChartFile(file);
    return;
  }
  statusEl.textContent = `Membaca ${file.name}…`;
  try {
    await decodeAndAnalyze(
      await file.arrayBuffer(),
      file.name.replace(/\.[^.]+$/, ""),
    );
    startGame("file");
  } catch (err) {
    statusEl.textContent = err instanceof Error
      ? err.message
      : "File itu tidak bisa dibaca sebagai audio. Coba MP3/WAV/OGG/M4A/FLAC.";
  }
}

function pickVariant(chart: ImportedChart): { key: string; raw: RawNote[] } {
  const order: Record<Difficulty, string[]> = {
    easy: ["easy", "medium", "hard", "expert", "default"],
    medium: ["medium", "hard", "easy", "expert", "default"],
    hard: ["hard", "expert", "medium", "easy", "default"],
    expert: ["expert", "hard", "medium", "easy", "default"],
  };
  for (const key of order[difficulty]) {
    const raw = chart.variants[key];
    if (raw && raw.length) return { key, raw };
  }
  const first = Object.entries(chart.variants)[0];
  return { key: first?.[0] ?? "default", raw: first?.[1] ?? [] };
}

// ---------- Import chart: JSON / .chart / MIDI ----------
function cleanRawNotes(raw: RawNote[]): RawNote[] {
  const seen = new Set<string>();
  return raw
    .filter((n) => Number.isFinite(n.time) && n.time >= 0 && n.lane >= 0 && n.lane < LANES)
    .sort((a, b) => a.time - b.time || a.lane - b.lane)
    .filter((n) => {
      const key = `${n.time.toFixed(3)}-${n.lane}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
}

function parseChartJson(text: string, name: string): ImportedChart {
  const root = JSON.parse(text) as Record<string, unknown> | unknown[];
  const obj = Array.isArray(root) ? {} : root;
  const list = (Array.isArray(root) ? root : (obj.notes ?? obj.chart ?? obj.events)) as unknown;
  if (!Array.isArray(list)) throw new Error("JSON chart harus berisi array notes.");
  const bpm = typeof obj.bpm === "number" ? obj.bpm : null;
  const laneBase = obj.laneBase === 1 ? 1 : 0;
  const raw: RawNote[] = [];
  for (const item of list) {
    if (!item || typeof item !== "object") continue;
    const n = item as Record<string, unknown>;
    const num = (...keys: string[]): number | undefined => {
      for (const k of keys) if (typeof n[k] === "number") return n[k] as number;
      return undefined;
    };
    let time = num("time", "t", "start", "seconds");
    const beat = num("beat", "beats");
    if (time === undefined && beat !== undefined) {
      if (!bpm) throw new Error("Note memakai beat tapi JSON tidak punya bpm.");
      time = beat * 60 / bpm;
    }
    const laneRaw = num("lane", "fret", "column", "l");
    if (time === undefined || laneRaw === undefined) continue;
    raw.push({
      time,
      lane: Math.round(laneRaw) - laneBase,
      hold: Math.max(0, num("hold", "duration", "length") ?? 0),
    });
  }
  const cleaned = cleanRawNotes(raw);
  if (!cleaned.length) throw new Error("Tidak ada note valid (lane 0–4) di JSON itu.");
  return {
    name,
    title: typeof obj.title === "string" ? obj.title : typeof obj.name === "string" ? obj.name : name,
    bpm,
    fileOffset: typeof obj.offset === "number" ? obj.offset
      : typeof obj.offsetSeconds === "number" ? obj.offsetSeconds : 0,
    variants: { default: cleaned },
  };
}

function tickConverter(tempoMap: Array<{ tick: number; bpm: number }>, ppq: number): (tick: number) => number {
  const map = [...tempoMap].sort((a, b) => a.tick - b.tick);
  if (!map.length || map[0]!.tick > 0) map.unshift({ tick: 0, bpm: 120 });
  return (tick: number): number => {
    let sec = 0;
    for (let i = 0; i < map.length; i++) {
      const seg = map[i]!;
      const nextTick = i + 1 < map.length ? map[i + 1]!.tick : Infinity;
      const upto = Math.min(tick, nextTick);
      if (upto > seg.tick) sec += (upto - seg.tick) * 60 / (seg.bpm * ppq);
      if (tick <= nextTick) break;
    }
    return sec;
  };
}

function parseDotChart(text: string, name: string): ImportedChart {
  let resolution = 192;
  let fileOffset = 0;
  let title = name;
  const tempoMap: Array<{ tick: number; bpm: number }> = [];
  const sectionNotes: Record<string, Array<{ tick: number; lane: number; dur: number }>> = {};
  const sectionKey: Record<string, string> = {
    EasySingle: "easy", MediumSingle: "medium", HardSingle: "hard", ExpertSingle: "expert",
    EasyDoubleGuitar: "easy", MediumDoubleGuitar: "medium",
    HardDoubleGuitar: "hard", ExpertDoubleGuitar: "expert",
  };
  let section = "";
  for (const lineRaw of text.split(/\r?\n/)) {
    const line = lineRaw.trim();
    const sec = line.match(/^\[([^\]]+)\]$/);
    if (sec) { section = sec[1]!; continue; }
    if (!line || line === "{" || line === "}") continue;
    if (section === "Song") {
      const m = line.match(/^(\w+)\s*=\s*(.+)$/);
      if (!m) continue;
      if (m[1] === "Resolution") resolution = Number(m[2]) || resolution;
      if (m[1] === "Offset") fileOffset = Number(m[2]) || 0;
      if (m[1] === "Name") title = m[2]!.replace(/^"|"$/g, "");
    } else if (section === "SyncTrack") {
      const m = line.match(/^(\d+)\s*=\s*B\s+(\d+)/);
      if (m) tempoMap.push({ tick: Number(m[1]), bpm: Number(m[2]) / 1000 });
    } else if (sectionKey[section]) {
      const m = line.match(/^(\d+)\s*=\s*N\s+(\d+)\s+(\d+)/);
      if (!m) continue;
      const lane = Number(m[2]);
      if (lane > 4) continue; // 5=open, 6=tap, 7=force di format Clone Hero
      const key = sectionKey[section]!;
      (sectionNotes[key] ??= []).push({ tick: Number(m[1]), lane, dur: Number(m[3]) });
    }
  }
  const toSec = tickConverter(tempoMap, resolution);
  const variants: Record<string, RawNote[]> = {};
  for (const [key, list] of Object.entries(sectionNotes)) {
    variants[key] = cleanRawNotes(list.map((n) => ({
      time: toSec(n.tick),
      lane: n.lane,
      hold: n.dur > 0 ? Math.max(0, toSec(n.tick + n.dur) - toSec(n.tick)) : 0,
    })));
  }
  if (!Object.values(variants).some((v) => v.length)) {
    throw new Error("Tidak ada section note (Easy/Medium/Hard/ExpertSingle) di file .chart itu.");
  }
  return {
    name, title,
    bpm: tempoMap.length ? tempoMap[0]!.bpm : null,
    fileOffset, variants,
  };
}

function parseMidi(buf: ArrayBuffer, name: string): ImportedChart {
  const bytes = new Uint8Array(buf);
  const view = new DataView(buf);
  const tag = (off: number): string => String.fromCharCode(...bytes.slice(off, off + 4));
  if (bytes.length < 14 || tag(0) !== "MThd") throw new Error("File itu bukan MIDI (MThd tidak ditemukan).");
  const division = view.getUint16(12);
  if (division & 0x8000) throw new Error("MIDI SMPTE tidak didukung, pakai PPQ.");
  const ppq = division || 480;
  const tempoMap: Array<{ tick: number; bpm: number }> = [];
  const finished: Array<{ pitch: number; start: number; end: number }> = [];
  let off = 8 + view.getUint32(4);
  while (off + 8 <= bytes.length) {
    const isTrack = tag(off) === "MTrk";
    const len = view.getUint32(off + 4);
    const end = Math.min(bytes.length, off + 8 + len);
    if (isTrack) {
      let p = off + 8;
      let tick = 0;
      let running = 0;
      const active = new Map<number, number[]>();
      const readVlq = (): number => {
        let v = 0;
        while (p < end) {
          const b = bytes[p++]!;
          v = (v << 7) | (b & 0x7f);
          if (!(b & 0x80)) break;
        }
        return v;
      };
      while (p < end) {
        tick += readVlq();
        if (p >= end) break;
        let status = bytes[p]!;
        if (status & 0x80) { p++; running = status; } else status = running;
        if (status === 0xff) {
          const type = bytes[p++]!;
          const mlen = readVlq();
          if (type === 0x51 && mlen === 3) {
            const usec = (bytes[p]! << 16) | (bytes[p + 1]! << 8) | bytes[p + 2]!;
            if (usec > 0) tempoMap.push({ tick, bpm: 60000000 / usec });
          }
          p += mlen;
          if (type === 0x2f) break;
        } else if (status === 0xf0 || status === 0xf7) {
          p += readVlq();
        } else {
          const kind = status & 0xf0;
          const d1 = bytes[p++]!;
          const d2 = kind === 0xc0 || kind === 0xd0 ? 0 : bytes[p++]!;
          if (kind === 0x90 && d2 > 0) {
            (active.get(d1) ?? active.set(d1, []).get(d1)!).push(tick);
          } else if (kind === 0x80 || (kind === 0x90 && d2 === 0)) {
            const starts = active.get(d1);
            const start = starts?.shift();
            if (start !== undefined) finished.push({ pitch: d1, start, end: tick });
          }
        }
      }
    }
    off = end;
  }
  const toSec = tickConverter(tempoMap, ppq);
  const bases: Record<string, number> = { easy: 60, medium: 72, hard: 84, expert: 96 };
  const variants: Record<string, RawNote[]> = {};
  for (const [key, base] of Object.entries(bases)) {
    const raw = finished
      .filter((n) => n.pitch >= base && n.pitch <= base + 4)
      .map((n) => ({
        time: toSec(n.start),
        lane: n.pitch - base,
        hold: Math.max(0, toSec(n.end) - toSec(n.start)),
      }))
      .map((n) => ({ ...n, hold: n.hold >= 0.3 ? n.hold : 0 }));
    if (raw.length) variants[key] = cleanRawNotes(raw);
  }
  if (!Object.keys(variants).length) {
    throw new Error("Tidak ada note gitar (pitch 60–64/72–76/84–88/96–100) di MIDI itu.");
  }
  return {
    name, title: name,
    bpm: tempoMap.length ? tempoMap[0]!.bpm : null,
    fileOffset: 0, variants,
  };
}

async function handleChartFile(file: File): Promise<void> {
  const lower = file.name.toLowerCase();
  try {
    let chart: ImportedChart;
    if (lower.endsWith(".json")) chart = parseChartJson(await file.text(), file.name);
    else if (lower.endsWith(".chart")) chart = parseDotChart(await file.text(), file.name);
    else if (lower.endsWith(".mid") || lower.endsWith(".midi")) chart = parseMidi(await file.arrayBuffer(), file.name);
    else throw new Error("Format chart harus .json, .chart, atau .mid/.midi.");
    importedChart = chart;
    const { key, raw } = pickVariant(chart);
    const sections = Object.keys(chart.variants).join("/");
    $("chartStatus").textContent =
      `Chart: ${chart.title} · ${raw.length} note (${key}; tersedia ${sections})` +
      `${chart.bpm ? ` · ${Math.round(chart.bpm)} BPM` : ""}` +
      `${chart.fileOffset ? ` · offset file ${chart.fileOffset.toFixed(2)} dtk` : ""}. ` +
      `Atur slider Offset kalau note meleset dari lagu.`;
    $("clearChart").classList.remove("hidden");
  } catch (err) {
    $("chartStatus").textContent = err instanceof Error ? err.message : "File chart tidak bisa dibaca.";
  }
}

function clearImportedChart(): void {
  importedChart = null;
  $("chartStatus").textContent = "Chart: analisis onset bass/mid/high dari audio aslinya. Import file chart kalau punya pola note sendiri.";
  $("clearChart").classList.add("hidden");
}

// ---------- Mapping stick / gitar USB (remap manual, tanpa hardcode) ----------
// Indeks tombol Gamepad API beda-beda tiap merek, jadi TIDAK ada mapping
// bawaan tombol 0-4. Pengguna memetakan sendiri lewat layar MAPPING STICK
// (atau preset stik biasa), tersimpan per gamepad di localStorage.
type PadInput =
  | { type: "button"; index: number }
  | { type: "axis"; index: number; dir: 1 | -1 };
type PadSlot = number | "strumUp" | "strumDown"; // number = lane 0..4
interface PadMapping {
  lanes: Array<PadInput | null>;
  strumUp: PadInput | null;
  strumDown: PadInput | null;
  requireStrum: boolean;
}
const LANE_NAMES = ["HIJAU", "MERAH", "KUNING", "BIRU", "ORANYE"];
const PADMAP_KEY = "kebut-hero-padmap-v2";
const PADMAP_KEY_V1 = "kebut-hero-padmap-v1";
const emptyPadMapping = (): PadMapping => ({
  lanes: [null, null, null, null, null],
  strumUp: null,
  strumDown: null,
  requireStrum: false,
});
// Preset stik biasa (standard mapping): L2 L1 R1 R2 A/X, strum D-pad.
const presetPadMapping = (): PadMapping => ({
  lanes: [6, 4, 5, 7, 0].map((index) => ({ type: "button" as const, index })),
  strumUp: { type: "button", index: 12 },
  strumDown: { type: "button", index: 13 },
  requireStrum: false,
});
let padMapping: PadMapping = emptyPadMapping();
let detectedPadId = "";
let detectedPadName = "";
let selectedPadIndex: number | null = null;
let padDeviceSignature = "";
let remapOpen = false;
let remapDraft: PadMapping = emptyPadMapping();
let remapListening: PadSlot | null = null;
let remapPrevButtons: boolean[] = [];
let remapPrevAxes: number[] = [];
let padPrevLanes: boolean[] = [false, false, false, false, false];
let padPrevStrumUp = false;
let padPrevStrumDown = false;
const laneKeyDown = [false, false, false, false, false];

function padInputLabel(input: PadInput | null): string {
  if (!input) return "belum di-map";
  return input.type === "button"
    ? `Tombol ${input.index}`
    : `Axis ${input.index} ${input.dir > 0 ? "+" : "−"}`;
}
function samePadInput(a: PadInput | null, b: PadInput | null): boolean {
  if (!a || !b) return false;
  return a.type === b.type && a.index === b.index &&
    (a.type !== "axis" || (b.type === "axis" && a.dir === b.dir));
}
function slotInput(map: PadMapping, slot: PadSlot): PadInput | null {
  return typeof slot === "number" ? map.lanes[slot]! : map[slot];
}
function setSlotInput(map: PadMapping, slot: PadSlot, input: PadInput | null): void {
  if (typeof slot === "number") map.lanes[slot] = input;
  else map[slot] = input;
}
function slotLabel(slot: PadSlot): string {
  if (typeof slot === "number") return `Lane ${slot + 1} ${LANE_NAMES[slot]} (${LANE_KEYS[slot]})`;
  return slot === "strumUp" ? "Strum Up" : "Strum Down";
}
const PAD_SLOTS: PadSlot[] = [0, 1, 2, 3, 4, "strumUp", "strumDown"];

function normalizePadMapping(raw: unknown): PadMapping | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  if (!Array.isArray(r.lanes) || r.lanes.length !== LANES) return null;
  const map = emptyPadMapping();
  map.lanes = r.lanes as Array<PadInput | null>;
  // Migrasi v1: satu slot `strum` -> Strum Down.
  map.strumUp = (r.strumUp as PadInput | null) ?? null;
  map.strumDown = (r.strumDown as PadInput | null) ?? (r.strum as PadInput | null) ?? null;
  map.requireStrum = !!r.requireStrum;
  return map;
}
function readPadMaps(): Record<string, PadMapping> {
  const out: Record<string, PadMapping> = {};
  for (const key of [PADMAP_KEY_V1, PADMAP_KEY]) {
    try {
      const raw = localStorage.getItem(key);
      if (!raw) continue;
      const parsed = JSON.parse(raw) as Record<string, unknown>;
      for (const [id, value] of Object.entries(parsed)) {
        const map = normalizePadMapping(value);
        if (map) out[id] = map;
      }
    } catch { /* abaikan storage rusak */ }
  }
  return out;
}
function loadPadMappingFor(padId: string): void {
  padMapping = readPadMaps()[padId] ?? emptyPadMapping();
  padPrevLanes = [false, false, false, false, false];
  padPrevStrumUp = false;
  padPrevStrumDown = false;
}
function savePadMapping(): void {
  const maps = readPadMaps();
  maps[detectedPadId || "default"] = padMapping;
  try { localStorage.setItem(PADMAP_KEY, JSON.stringify(maps)); } catch { /* storage penuh */ }
}
function padMappingSummary(): string {
  const lanes = padMapping.lanes.map(padInputLabel).join(" · ");
  const mapped = padMapping.lanes.some(Boolean);
  if (!mapped) return "Belum ada mapping — buka MAPPING STICK buat memetakan tombolnya.";
  return `Lane: ${lanes} · Strum ↑ ${padInputLabel(padMapping.strumUp)} / ↓ ${padInputLabel(padMapping.strumDown)}` +
    (padMapping.requireStrum ? " (wajib strum)" : "");
}
function connectedGamepads(): Gamepad[] {
  const pads = navigator.getGamepads ? navigator.getGamepads() : [];
  return [...pads].filter((p): p is Gamepad => !!p && p.connected);
}
function currentGamepad(): Gamepad | null {
  const pads = connectedGamepads();
  if (!pads.length) return null;
  return pads.find((p) => p.index === selectedPadIndex) ?? pads[0]!;
}
// Nilai analog input 0..1 (trigger LT/RT, axis strum, dsb).
function padInputValue(pad: Gamepad, input: PadInput | null): number {
  if (!input) return 0;
  if (input.type === "button") {
    const btn = pad.buttons[input.index];
    if (!btn) return 0;
    return btn.pressed && btn.value === 0 ? 1 : btn.value;
  }
  const v = (pad.axes[input.index] ?? 0) * input.dir;
  return Math.max(0, Math.min(1, v));
}
// Edge detection + hysteresis: nyala di >0.45, lepas di <=0.30,
// supaya trigger analog responsif tapi tidak flicker di tengah.
function padInputDownHyst(pad: Gamepad, input: PadInput | null, prev: boolean): boolean {
  const v = padInputValue(pad, input);
  return prev ? v > 0.3 : v > 0.45;
}
function refreshPadStatus(): void {
  $("padStatus").textContent = detectedPadName
    ? `🎸 Stick terdeteksi: ${detectedPadName}\n${padMappingSummary()}`
    : "🎸 Stick belum terdeteksi — colok stick/gitar USB lalu tekan tombol apa saja.";
  $("remapPadName").textContent = detectedPadName
    ? `Gamepad: ${detectedPadName}`
    : "Gamepad: belum terdeteksi — colok stick/gitar USB lalu tekan tombol apa saja.";
}
function refreshPadDevices(): void {
  const pads = connectedGamepads();
  const signature = pads.map((p) => `${p.index}:${p.id}`).join("|");
  if (signature === padDeviceSignature) return;
  padDeviceSignature = signature;
  const row = $("padDeviceRow");
  const select = $("padDevice") as HTMLSelectElement;
  row.classList.toggle("hidden", pads.length <= 1);
  select.innerHTML = pads
    .map((p) => `<option value="${p.index}">#${p.index} — ${p.id}</option>`)
    .join("");
  const current = currentGamepad();
  if (current) select.value = String(current.index);
}

function openRemap(): void {
  if (phase === "playing") pauseGame();
  remapOpen = true;
  remapListening = null;
  remapDraft = JSON.parse(JSON.stringify(padMapping)) as PadMapping;
  ($("requireStrum") as HTMLInputElement).checked = remapDraft.requireStrum;
  $("remap").classList.remove("hidden");
  enterScreen($("remap"));
  refreshPadDevices();
  refreshPadStatus();
  renderRemap();
}
function closeRemap(): void {
  remapOpen = false;
  remapListening = null;
  $("remap").classList.add("hidden");
  refreshPadStatus();
}
function renderRemap(): void {
  $("remapRows").innerHTML = PAD_SLOTS.map((slot) => {
    const input = slotInput(remapDraft, slot);
    const listening = remapListening === slot;
    const color = typeof slot === "number" ? LANE_COLORS[slot]! : "#ffd76a";
    const key = typeof slot === "number" ? slot : slot;
    return `<div class="mapRow${listening ? " listening" : ""}" data-slot="${key}">
      <span class="mapLight" data-light="${key}" style="--c:${color}"></span>
      <b style="color:${color}">${slotLabel(slot)}</b>
      <span class="mapBinding">${listening ? "Tekan tombol…" : padInputLabel(input)}</span>
      <button class="btn alt small mapBtn" type="button" data-remap="${key}">${listening ? "Menunggu…" : "Remap"}</button>
      ${input && !listening ? `<button class="btn alt small mapBtn" type="button" data-clear="${key}">✕</button>` : ""}
    </div>`;
  }).join("");
  $("remapRows").querySelectorAll<HTMLButtonElement>("[data-remap]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const raw = btn.dataset.remap!;
      remapListening = /^\d+$/.test(raw) ? Number(raw) : (raw as PadSlot);
      // Snapshot keadaan sekarang: input yang sudah tertekan tidak
      // langsung ke-capture, harus dilepas lalu ditekan lagi (edge).
      const pad = currentGamepad();
      remapPrevButtons = pad ? pad.buttons.map((b) => b.pressed || b.value > 0.5) : [];
      remapPrevAxes = pad ? [...pad.axes] : [];
      $("remapPrompt").innerHTML =
        `Tekan tombol stick/gitar buat <b>${slotLabel(remapListening)}</b>… (Esc buat batal)`;
      renderRemap();
    });
  });
  $("remapRows").querySelectorAll<HTMLButtonElement>("[data-clear]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const raw = btn.dataset.clear!;
      setSlotInput(remapDraft, /^\d+$/.test(raw) ? Number(raw) : (raw as PadSlot), null);
      renderRemap();
    });
  });
}
function remapCapture(input: PadInput): void {
  if (remapListening === null) return;
  const slot = remapListening;
  // Satu input cuma buat satu slot: pindahkan, jangan dobel.
  for (const other of PAD_SLOTS) {
    if (other !== slot && samePadInput(slotInput(remapDraft, other), input)) {
      setSlotInput(remapDraft, other, null);
    }
  }
  setSlotInput(remapDraft, slot, input);
  remapListening = null;
  $("remapLast").textContent = `Input terakhir: ${padInputLabel(input)} → ${slotLabel(slot)}`;
  $("remapPrompt").innerHTML =
    `✅ <b>${slotLabel(slot)}</b> = ${padInputLabel(input)}. Klik Remap slot lain, tes lampunya, lalu <b>SIMPAN</b>.`;
  blip(660, 0.1, 0.07);
  renderRemap();
}
function pollRemap(pad: Gamepad): void {
  // Indikator live: lampu tiap slot + daftar input mentah yang aktif.
  for (const slot of PAD_SLOTS) {
    const el = document.querySelector(`[data-light="${slot}"]`) as HTMLElement | null;
    if (el) {
      const prev = el.classList.contains("on");
      el.classList.toggle("on", padInputDownHyst(pad, slotInput(remapDraft, slot), prev));
    }
  }
  const live: string[] = [];
  pad.buttons.forEach((b, i) => {
    if (b.pressed || b.value > 0.1) live.push(`Tombol ${i} (${b.value.toFixed(2)})`);
  });
  pad.axes.forEach((v, i) => {
    if (Math.abs(v) > 0.25) live.push(`Axis ${i} (${v.toFixed(2)})`);
  });
  $("remapLive").textContent = `Live: ${live.length ? live.join(" · ") : "—"}`;

  const buttonsDown = pad.buttons.map((b) => b.pressed || b.value > 0.5);
  if (remapListening !== null) {
    // Dengarkan SEMUA tombol: edge pressed / value > 0.5.
    for (let i = 0; i < pad.buttons.length; i++) {
      if (buttonsDown[i] && !remapPrevButtons[i]) {
        remapPrevButtons = buttonsDown;
        remapPrevAxes = [...pad.axes];
        remapCapture({ type: "button", index: i });
        return;
      }
    }
    // Dengarkan SEMUA axis: |val| > 0.65, simpan indeks + arah.
    for (let i = 0; i < pad.axes.length; i++) {
      const v = pad.axes[i]!;
      const prev = remapPrevAxes[i] ?? 0;
      if (Math.abs(v) > 0.65 && Math.abs(prev) <= 0.65) {
        remapPrevButtons = buttonsDown;
        remapPrevAxes = [...pad.axes];
        remapCapture({ type: "axis", index: i, dir: v > 0 ? 1 : -1 });
        return;
      }
    }
  }
  remapPrevButtons = buttonsDown;
  remapPrevAxes = [...pad.axes];
}

// ---------- Penilaian ----------
function multiplier(): number {
  return combo >= 30 ? 4 : combo >= 20 ? 3 : combo >= 10 ? 2 : 1;
}

function showJudge(): void {
  judgeEl.classList.toggle("miss", judgeText === "MISS");
  judgeEl.classList.remove("pop");
  void judgeEl.offsetWidth;
  judgeEl.classList.add("pop");
  judgeEl.textContent = judgeText;
  judgeEl.style.color = judgeColor;
  judgeEl.style.opacity = "1";
}

function setJudge(text: string, color: string): void {
  judgeText = text;
  judgeColor = color;
  judgeAt = performance.now();
  showJudge();
}

function updateHud(): void {
  scoreNum.textContent = score.toLocaleString("id-ID");
  comboEl.textContent = combo > 1 ? `${combo} KOMBO ×${multiplier()}${combo >= 30 ? " 🔥" : ""}` : "";
  comboEl.classList.toggle("hot", combo >= 20 && combo < 40);
  comboEl.classList.toggle("blaze", combo >= 40);
  if (combo > prevComboShown && combo > 1) {
    comboEl.classList.remove("pop", "popBig");
    void comboEl.offsetWidth;
    comboEl.classList.add(combo % 10 === 0 || combo % 25 === 0 ? "popBig" : "pop");
    scoreNum.classList.remove("pop");
    void scoreNum.offsetWidth;
    scoreNum.classList.add("pop");
  }
  prevComboShown = combo;
  healthEl.style.width = `${Math.max(0, Math.min(100, health))}%`;
  healthEl.style.background = health < 30
    ? "linear-gradient(90deg,#ff4757,#ff8c2e)"
    : "linear-gradient(90deg,#37e08b,#b6f34d)";
}

function missPenalty(): void {
  guitaristMissAt = performance.now();
  combo = 0;
  health = Math.max(0, health - 1.5);
  // Tanpa suara "tuk" miss juga — pencetan senyap, cuma lagu yang bunyi.
  updateHud();
}

function attemptLaneHit(lane: number): boolean {
  const t = songTime();
  const win = DIFF[difficulty].window;
  let best: Note | null = null;
  let bestDiff = Infinity;
  for (const n of notes) {
    if (n.lane !== lane || n.hit || n.missed) continue;
    const d = Math.abs(noteTime(n) - t);
    if (d < bestDiff) { bestDiff = d; best = n; }
    if (noteTime(n) - t > win) break;
  }
  if (!best || bestDiff > win) return false;
  best.hit = true;
  if (best.hold > 0) best.holding = true;
  combo++;
  maxCombo = Math.max(maxCombo, combo);
  let label: string;
  let pts: number;
  let color: string;
  if (bestDiff <= win * 0.35) { label = "PERFECT!"; pts = 300; color = "#ffd76a"; counts.perfect++; }
  else if (bestDiff <= win * 0.65) { label = "GREAT"; pts = 200; color = "#37e08b"; counts.great++; }
  else { label = "GOOD"; pts = 100; color = "#3aa0ff"; counts.good++; }
  score += pts * multiplier();
  health = Math.min(100, health + 1.2);
  guitaristStrumAt = performance.now();
  // Kelipatan kombo: teks besar meledak + ledakan ekstra. 25/50/75… mega.
  const milestone = combo >= 10 && combo % 10 === 0;
  const mega = combo >= 25 && combo % 25 === 0;
  spawnHitFx(lane, label === "PERFECT!" || milestone, milestone || mega);
  if (milestone || mega) spawnComboBurst(mega);
  setJudge(`${label} +${pts * multiplier()}`, color);
  updateHud();
  return true;
}

function pressLane(lane: number, viaPad = false): void {
  laneDown[lane] = true;
  laneFlash[lane] = performance.now();
  if (phase !== "playing") return;
  // Stick mode wajib-strum: fret cuma memilih lane, pukulan dari strum.
  if (viaPad && padMapping.requireStrum && (padMapping.strumUp || padMapping.strumDown)) return;
  if (!attemptLaneHit(lane)) missPenalty();
}

function strumHit(): void {
  if (phase !== "playing") return;
  const held = laneDown.map((d, i) => (d ? i : -1)).filter((i) => i >= 0);
  for (const lane of held) laneFlash[lane] = performance.now();
  if (!held.length) {
    setJudge("STRUM KOSONG!", "#ff8c2e");
    missPenalty();
    return;
  }
  const anyHit = held.map((lane) => attemptLaneHit(lane)).some(Boolean);
  if (!anyHit) missPenalty();
}

function releaseLane(lane: number): void {
  laneDown[lane] = false;
}

function updateGameplay(): void {
  if (phase !== "playing") return;
  const t = songTime();
  const win = DIFF[difficulty].window;
  for (const n of notes) {
    if (!n.hit && !n.missed && t - noteTime(n) > win) {
      n.missed = true;
      counts.miss++;
      guitaristMissAt = performance.now();
      combo = 0;
      health -= 4;
      setJudge("MISS", "#ff4757");
      updateHud();
      if (health <= 0) { endGame(true); return; }
    }
    if (n.holding && !n.holdDone) {
      if (laneDown[n.lane]) {
        score += 2 * multiplier();
        if (t >= noteTime(n) + n.hold) {
          n.holding = false;
          n.holdDone = true;
          health = Math.min(100, health + 2);
          guitaristStrumAt = performance.now();
          spawnHitFx(n.lane, true, true);
          setJudge("TAHANAN MANTAP!", "#ffd76a");
        }
      } else if (t < noteTime(n) + n.hold - 0.08) {
        n.holding = false;
        n.holdDone = true;
        combo = 0;
        guitaristMissAt = performance.now();
        setJudge("LEPAS!", "#ff8c2e");
      }
      updateHud();
    }
  }
  progressEl.style.width = `${Math.min(100, (t / Math.max(1, songDuration)) * 100)}%`;
  if (t > songDuration + 0.4) endGame(false);
}

// ---------- Gambar ----------
// Satu sumber koordinat: getHighwayBounds(p) & getLaneCenter(lane, p).
// p = 0 jauh (atas), 1 = garis pukul receptor, >1 lewat receptor.
// Panggung 3D: lebar atas 54% bawah + kurva perspektif pow 1,38 — note
// di jauh rapat & lambat, mendekat melebar & cepat, terasa dalam seperti
// KEBUT GANG, tapi tanpa garis jalan bergerak yang bikin mabok. Semua
// elemen (pagar, garis lane, garis beat, note, ekor hold, receptor)
// memakai proyeksi yang sama. Kamera (camX/camZoom) digeser sangat
// sedikit & di-lerp di draw().
function highwayGeom(): { topY: number; hitY: number; topW: number; botW: number; cx: number } {
  const botW = Math.min(W * 0.92, 580) * camZoom;
  const receptorR = Math.min((botW / LANES) * 0.38, 36);
  const hitY = Math.min(H * 0.87, H - receptorR - 22);
  return { topY: Math.max(64, H * 0.085), hitY, topW: botW * 0.54, botW, cx: W / 2 + camX };
}
function persp(p: number): number {
  return p <= 1 ? Math.pow(Math.max(0, p), 1.38) : 1 + (p - 1) * 1.38;
}
// Gelapkan/terangkan warna hex buat sisi & muka puck 3D.
function shade(hex: string, f: number): string {
  const n = parseInt(hex.slice(1), 16);
  const ch = (v: number): number => Math.max(0, Math.min(255, Math.round(v * f)));
  return `rgb(${ch(n >> 16)},${ch((n >> 8) & 255)},${ch(n & 255)})`;
}
function getHighwayBounds(p: number): { left: number; right: number; width: number; y: number } {
  const g = highwayGeom();
  const e = persp(p);
  const width = g.topW + (g.botW - g.topW) * e;
  return {
    left: g.cx - width / 2,
    right: g.cx + width / 2,
    width,
    y: g.topY + (g.hitY - g.topY) * e,
  };
}
function getLaneCenter(lane: number, p: number): { x: number; y: number; laneW: number } {
  const b = getHighwayBounds(p);
  const laneW = b.width / LANES;
  return { x: b.left + laneW * (lane + 0.5), y: b.y, laneW };
}

// ---------- Gitaris panggung ----------
// Karakter di sisi kiri panggung: strum tiap note kena, headbang
// mengikuti beat yang amplitudonya naik ikut kombo, tangan kiri geser
// di neck mengikuti lane terakhir, nunduk lesu + gitar droop tiap miss,
// lompat kecil + api di gitar di kombo tinggi. Gerakan semua terikat
// beat/kombo dan amplitudo dibatasi — hidup, tapi tidak bikin mabok.
function drawGuitarist(now: number, beatPulse: number): void {
  const botW = Math.min(W * 0.92, 580) * camZoom;
  const sideSpace = Math.max(0, (W - botW) / 2);
  const s = Math.max(0.62, Math.min(1.28, H / 640)) * (W < 820 ? 0.74 : 1);
  const cx = (sideSpace > 170 ? sideSpace / 2 : 62 * s) + camX * 0.35;
  const playing = phase === "playing" || phase === "paused";
  const beatPhase = playing ? beatPhaseAt(songTime() - syncOffsetMs / 1000) : now / 620;
  const energy = reducedMotion ? 0
    : combo >= 40 ? 1 : combo >= 25 ? 0.8 : combo >= 10 ? 0.55 : playing ? 0.35 : 0.2;
  const missAge = now - guitaristMissAt;
  const slump = missAge < 750 && !reducedMotion ? Math.sin(Math.PI * missAge / 750) : 0;
  const strumAge = now - guitaristStrumAt;
  // Strum KERAS tiap note kena: hentakan besar cepat reda, badan ikut
  // menghentak (strumBounce) — "tas tas tas" kelihatan di gitarisnya.
  const strumKick = strumAge < 520 && !reducedMotion
    ? Math.exp(-strumAge / 165) * Math.sin(strumAge / 36) * 1.55 : 0;
  const strumBounce = strumAge < 380 && !reducedMotion
    ? Math.exp(-strumAge / 120) * Math.abs(Math.sin(strumAge / 52)) : 0;
  const jump = combo >= 25 && playing && !reducedMotion
    ? Math.abs(Math.sin(now / 300)) * 9 * s : 0;
  const feetY = H * 0.94 - jump - strumBounce * 7 * s;
  const hipY = feetY - 118 * s + strumBounce * 4 * s;
  const shoulderY = hipY - 92 * s + slump * 16 * s;
  const lean = (0.06 + energy * 0.05) * Math.sin(beatPhase * Math.PI * 2) + slump * 0.22;
  const headbang = reducedMotion ? 0
    : Math.pow(Math.abs(Math.sin(beatPhase * Math.PI)), 1.4) * (3 + energy * 13) * s;
  const headX = cx + lean * 60 * s;
  const headY = shoulderY - 46 * s + headbang + slump * 20 * s;
  const headR = 27 * s;

  ctx.save();
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  // Kerucut sorot khusus gitaris biar karakternya kebaca di panggung
  const cone = ctx.createLinearGradient(cx, 30, cx, feetY);
  cone.addColorStop(0, `rgba(255,205,110,${0.13 + 0.08 * beatPulse})`);
  cone.addColorStop(1, "rgba(255,205,110,0)");
  ctx.beginPath();
  ctx.moveTo(cx - 16 * s, 30);
  ctx.lineTo(cx + 16 * s, 30);
  ctx.lineTo(cx + 105 * s, feetY);
  ctx.lineTo(cx - 105 * s, feetY);
  ctx.closePath();
  ctx.fillStyle = cone;
  ctx.fill();
  // Bayangan + sorot lantai
  ctx.beginPath();
  ctx.ellipse(cx, H * 0.95, 74 * s, 13 * s, 0, 0, Math.PI * 2);
  ctx.fillStyle = "rgba(0,0,0,0.5)";
  ctx.fill();
  const spot = ctx.createRadialGradient(cx, feetY, 4, cx, feetY, 110 * s);
  spot.addColorStop(0, `rgba(255,190,90,${0.16 + 0.12 * beatPulse})`);
  spot.addColorStop(1, "rgba(255,190,90,0)");
  ctx.fillStyle = spot;
  ctx.beginPath();
  ctx.ellipse(cx, feetY, 110 * s, 30 * s, 0, 0, Math.PI * 2);
  ctx.fill();

  // Kaki: stance lebar, lutut menekuk ikut beat
  const kneeBob = reducedMotion ? 0 : Math.abs(Math.sin(beatPhase * Math.PI * 2)) * (2 + energy * 5) * s;
  const leg = (dir: number): void => {
    const footX = cx + dir * 44 * s;
    const kneeX = cx + dir * 30 * s;
    const kneeY = hipY + 58 * s + kneeBob;
    ctx.strokeStyle = "#332b52";
    ctx.lineWidth = 21 * s;
    ctx.beginPath(); ctx.moveTo(cx + dir * 13 * s, hipY); ctx.lineTo(kneeX, kneeY); ctx.lineTo(footX, feetY - 8 * s); ctx.stroke();
    // Sepatu boot
    ctx.strokeStyle = "#0d0b16";
    ctx.lineWidth = 13 * s;
    ctx.beginPath(); ctx.moveTo(footX - 8 * s, feetY - 4 * s); ctx.lineTo(footX + 17 * s, feetY - 4 * s); ctx.stroke();
    ctx.strokeStyle = "rgba(255,183,80,0.75)";
    ctx.lineWidth = 3 * s;
    ctx.beginPath(); ctx.moveTo(footX - 8 * s, feetY - 10 * s); ctx.lineTo(footX + 15 * s, feetY - 10 * s); ctx.stroke();
  };
  leg(-1); leg(1);

  // Torso: jaket hitam terbuka, kaos amber, miring ikut lean/slump
  const shL = { x: cx - 34 * s + lean * 46 * s, y: shoulderY };
  const shR = { x: cx + 34 * s + lean * 46 * s, y: shoulderY + 4 * s };
  ctx.beginPath();
  ctx.moveTo(shL.x, shL.y);
  ctx.lineTo(shR.x, shR.y);
  ctx.lineTo(cx + 27 * s, hipY + 8 * s);
  ctx.lineTo(cx - 27 * s, hipY + 8 * s);
  ctx.closePath();
  ctx.fillStyle = slump > 0.4 ? "#33283d" : "#282040";
  ctx.fill();
  ctx.strokeStyle = "rgba(255,220,180,0.10)";
  ctx.lineWidth = 2 * s;
  ctx.stroke();
  // Kaos di tengah jaket
  ctx.beginPath();
  ctx.moveTo(cx - 13 * s + lean * 40 * s, shoulderY + 6 * s);
  ctx.lineTo(cx + 15 * s + lean * 40 * s, shoulderY + 8 * s);
  ctx.lineTo(cx + 11 * s, hipY + 6 * s);
  ctx.lineTo(cx - 11 * s, hipY + 6 * s);
  ctx.closePath();
  const shirt = ctx.createLinearGradient(0, shoulderY, 0, hipY);
  shirt.addColorStop(0, "#ffb340");
  shirt.addColorStop(1, "#ff5e3a");
  ctx.fillStyle = shirt;
  ctx.fill();
  // Sabuk
  ctx.fillStyle = "#0d0b16";
  ctx.fillRect(cx - 28 * s, hipY - 2 * s, 56 * s, 10 * s);
  ctx.fillStyle = "#ffd76a";
  ctx.fillRect(cx - 7 * s, hipY - 1 * s, 14 * s, 8 * s);

  // Gitar: body di pinggul kanan, neck naik ke kanan-atas. Droop saat
  // miss, terangkat saat kombo tinggi.
  const gX = cx + 26 * s + lean * 30 * s;
  const gY = hipY - 26 * s + slump * 18 * s - energy * 6 * s;
  const gAng = -0.52 + slump * 0.34 - energy * 0.07 + strumKick * 0.055;
  const neckLen = 138 * s;
  // Api di gitar kombo tinggi (di belakang body)
  if (combo >= 30 && playing && !reducedMotion) {
    ctx.save();
    ctx.globalCompositeOperation = "lighter";
    for (let i = 0; i < 5; i++) {
      const fx = gX + (i - 2) * 15 * s;
      const fh = (34 + 16 * Math.sin(now / 90 + i * 1.9)) * s * (0.7 + energy * 0.6);
      ctx.beginPath();
      ctx.moveTo(fx - 11 * s, gY + 8 * s);
      ctx.quadraticCurveTo(fx - 8 * s, gY - fh * 0.6, fx + Math.sin(now / 120 + i) * 5 * s, gY - fh);
      ctx.quadraticCurveTo(fx + 8 * s, gY - fh * 0.6, fx + 11 * s, gY + 8 * s);
      ctx.fillStyle = i % 2 ? "rgba(255,122,24,0.4)" : "rgba(255,62,18,0.34)";
      ctx.fill();
    }
    ctx.restore();
  }
  ctx.save();
  ctx.translate(gX, gY);
  ctx.rotate(gAng);
  // Neck + headstock + fret + senar
  ctx.fillStyle = "#4a2c1c";
  ctx.fillRect(18 * s, -7 * s, neckLen - 8 * s, 14 * s);
  ctx.fillStyle = "#2c1a10";
  ctx.beginPath();
  ctx.moveTo(neckLen + 8 * s, -11 * s);
  ctx.lineTo(neckLen + 34 * s, -6 * s);
  ctx.lineTo(neckLen + 34 * s, 7 * s);
  ctx.lineTo(neckLen + 8 * s, 10 * s);
  ctx.closePath(); ctx.fill();
  ctx.strokeStyle = "rgba(230,220,200,0.55)";
  ctx.lineWidth = 1.4 * s;
  for (let i = 1; i <= 7; i++) {
    const fx = 26 * s + i * (neckLen - 30 * s) / 8;
    ctx.beginPath(); ctx.moveTo(fx, -7 * s); ctx.lineTo(fx, 7 * s); ctx.stroke();
  }
  ctx.strokeStyle = "rgba(255,240,210,0.8)";
  ctx.lineWidth = 1.1 * s;
  for (const off of [-4, -1.5, 1.5, 4]) {
    ctx.beginPath(); ctx.moveTo(-34 * s, off * s); ctx.lineTo(neckLen + 30 * s, off * 0.7 * s); ctx.stroke();
  }
  // Body: dua lekuk, gradasi amber-merah, pickup + lubang suara
  const bodyGrad = ctx.createRadialGradient(-8 * s, -12 * s, 6 * s, 0, 0, 58 * s);
  bodyGrad.addColorStop(0, "#ffc14d");
  bodyGrad.addColorStop(0.55, "#ff7a24");
  bodyGrad.addColorStop(1, "#c93a12");
  ctx.beginPath();
  ctx.ellipse(-20 * s, 16 * s, 38 * s, 31 * s, 0.35, 0, Math.PI * 2);
  ctx.ellipse(18 * s, -12 * s, 27 * s, 22 * s, 0.35, 0, Math.PI * 2);
  ctx.fillStyle = bodyGrad;
  ctx.fill();
  ctx.strokeStyle = "rgba(60,20,4,0.85)";
  ctx.lineWidth = 3 * s;
  ctx.stroke();
  ctx.beginPath();
  ctx.ellipse(4 * s, 0, 13 * s, 10 * s, 0.35, 0, Math.PI * 2);
  ctx.fillStyle = "#2c1408";
  ctx.fill();
  ctx.fillStyle = "#171423";
  ctx.fillRect(-26 * s, -4 * s, 20 * s, 7 * s);
  ctx.fillRect(16 * s, -5 * s, 16 * s, 7 * s);
  ctx.restore();

  // Tangan kiri di neck: posisi fret mengikuti lane terakhir yang kena
  const fretK = 0.32 + lastHitLane * 0.13;
  const handL = {
    x: gX + Math.cos(gAng) * neckLen * fretK,
    y: gY + Math.sin(gAng) * neckLen * fretK + 8 * s,
  };
  ctx.strokeStyle = "#282040";
  ctx.lineWidth = 17 * s;
  ctx.beginPath();
  ctx.moveTo(shL.x, shL.y + 8 * s);
  ctx.quadraticCurveTo(cx - 52 * s, shoulderY + 52 * s, handL.x, handL.y);
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(handL.x, handL.y, 10 * s, 0, Math.PI * 2);
  ctx.fillStyle = "#f2b183";
  ctx.fill();
  // Tangan kanan strum: ayunan di atas body, menghentak tiap note kena
  const strumSwing = reducedMotion ? 0
    : Math.sin(beatPhase * Math.PI * 2) * (0.35 + energy * 0.55) + strumKick * 1.15;
  const elbowR = { x: shR.x + 34 * s, y: shoulderY + 44 * s };
  const handR = {
    x: gX + Math.sin(strumSwing) * 38 * s,
    y: gY - 6 * s + Math.cos(strumSwing) * 26 * s - 12 * s,
  };
  // Jejak ayunan pick (motion trail) pas strum keras.
  if (Math.abs(strumKick) > 0.35) {
    ctx.save();
    ctx.globalCompositeOperation = "lighter";
    for (let i = 1; i <= 3; i++) {
      const trailSwing = strumSwing - strumKick * 0.22 * i;
      ctx.beginPath();
      ctx.arc(gX + Math.sin(trailSwing) * 38 * s, gY - 18 * s + Math.cos(trailSwing) * 26 * s, (10 - i * 2) * s, 0, Math.PI * 2);
      ctx.fillStyle = `rgba(255,183,80,${0.20 - i * 0.05})`;
      ctx.fill();
    }
    ctx.restore();
  }
  ctx.strokeStyle = "#282040";
  ctx.lineWidth = 17 * s;
  ctx.beginPath();
  ctx.moveTo(shR.x, shR.y + 8 * s);
  ctx.quadraticCurveTo(elbowR.x, elbowR.y, handR.x, handR.y);
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(handR.x, handR.y, 10 * s, 0, Math.PI * 2);
  ctx.fillStyle = "#f2b183";
  ctx.fill();
  // Pick di jari
  ctx.beginPath();
  ctx.moveTo(handR.x, handR.y + 4 * s);
  ctx.lineTo(handR.x + 9 * s, handR.y + 14 * s);
  ctx.lineTo(handR.x - 6 * s, handR.y + 15 * s);
  ctx.closePath();
  ctx.fillStyle = "#ffd76a";
  ctx.fill();

  // Kepala: helm kuning miring (ciri KEBUT), rambut, ekspresi ikut keadaan
  ctx.save();
  ctx.translate(headX, headY);
  ctx.rotate(lean * 0.5 + slump * 0.38 + (reducedMotion ? 0 : Math.sin(beatPhase * Math.PI * 2) * energy * 0.08));
  ctx.beginPath();
  ctx.arc(0, 0, headR, 0, Math.PI * 2);
  ctx.fillStyle = "#f2b183";
  ctx.fill();
  ctx.strokeStyle = "rgba(90,45,20,0.55)";
  ctx.lineWidth = 2 * s;
  ctx.stroke();
  // Rambut jabrik keluar dari bawah helm
  ctx.fillStyle = "#241a12";
  for (const [hx, hy, hr] of [[-24, -6, 9], [-27, 6, 8], [24, -8, 9], [27, 4, 8]] as const) {
    ctx.beginPath(); ctx.arc(hx * s, hy * s, hr * s, 0, Math.PI * 2); ctx.fill();
  }
  // Helm kuning miring
  ctx.save();
  ctx.rotate(-0.14 - energy * 0.05);
  ctx.beginPath();
  ctx.arc(0, -4 * s, headR * 1.08, Math.PI * 1.02, Math.PI * 1.98);
  ctx.quadraticCurveTo(headR * 1.18, -2 * s, headR * 0.72, 0);
  ctx.lineTo(-headR * 0.72, 0);
  ctx.quadraticCurveTo(-headR * 1.18, -2 * s, -headR * 1.08, -4 * s);
  ctx.closePath();
  const helm = ctx.createLinearGradient(0, -headR * 1.2, 0, 0);
  helm.addColorStop(0, "#ffe066");
  helm.addColorStop(1, "#f5a623");
  ctx.fillStyle = helm;
  ctx.fill();
  ctx.strokeStyle = "rgba(120,70,0,0.7)";
  ctx.lineWidth = 2.4 * s;
  ctx.stroke();
  ctx.fillStyle = "rgba(255,255,255,0.5)";
  ctx.beginPath();
  ctx.ellipse(-headR * 0.42, -headR * 0.78, headR * 0.34, headR * 0.16, -0.5, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
  // Mata + mulut
  ctx.strokeStyle = "#241a12";
  ctx.fillStyle = "#241a12";
  ctx.lineWidth = 3 * s;
  if (slump > 0.35) {
    for (const dir of [-1, 1]) {
      const ex = dir * 10 * s;
      ctx.beginPath();
      ctx.moveTo(ex - 5 * s, 2 * s); ctx.lineTo(ex + 5 * s, 11 * s);
      ctx.moveTo(ex + 5 * s, 2 * s); ctx.lineTo(ex - 5 * s, 11 * s);
      ctx.stroke();
    }
    ctx.beginPath();
    ctx.arc(0, 24 * s, 8 * s, Math.PI * 1.15, Math.PI * 1.85);
    ctx.stroke();
    // Keringat panik
    ctx.fillStyle = "rgba(140,210,255,0.9)";
    for (const [dx, dy] of [[-32, 2], [33, -4]] as const) {
      ctx.beginPath();
      ctx.ellipse(dx * s, dy * s + slump * 8 * s, 3.4 * s, 5.4 * s, 0.3, 0, Math.PI * 2);
      ctx.fill();
    }
  } else if (combo >= 25 && playing) {
    // Kacamata hitam + mulut nyanyi terbuka
    ctx.fillRect(-21 * s, 0, 42 * s, 11 * s);
    ctx.strokeStyle = "rgba(255,255,255,0.65)";
    ctx.lineWidth = 2 * s;
    ctx.beginPath(); ctx.moveTo(-16 * s, 9 * s); ctx.lineTo(-6 * s, 2 * s); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(4 * s, 9 * s); ctx.lineTo(14 * s, 2 * s); ctx.stroke();
    ctx.beginPath();
    ctx.ellipse(0, 19 * s, 8 * s, 6.5 * s + beatPulse * 2.5 * s, 0, 0, Math.PI * 2);
    ctx.fillStyle = "#7a2d1a";
    ctx.fill();
  } else {
    for (const dir of [-1, 1]) {
      ctx.beginPath();
      ctx.arc(dir * 10 * s, 6 * s, 3.2 * s, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.beginPath();
    ctx.arc(0, 13 * s, 10 * s, Math.PI * 0.15, Math.PI * 0.85);
    ctx.stroke();
  }
  ctx.restore();
  ctx.restore();
}

function draw(now: number): void {
  // Panggung 3D: backdrop, truss lampu, kerucut sorot, dinding samping,
  // penonton siluet, highway perspektif dalam. Gerakan semua pelan &
  // amplitudo kecil (kamera lerp, sorot goyang tipis, penonton bobbing
  // lambat) supaya terasa hidup tanpa bikin pusing/mabok.
  const beatPulse = reducedMotion ? 0.35
    : phase === "playing" || phase === "paused"
      ? Math.pow(1 - (((beatPhaseAt(songTime() - syncOffsetMs / 1000) % 1) + 1) % 1), 2)
      : 0.5 + 0.5 * Math.sin(now / 2600);
  // Kamera: geser ke lane terakhir + napas pelan, zoom tipis ikut kombo.
  if (reducedMotion || phase !== "playing") {
    camX += (0 - camX) * 0.05;
    camZoom += (1 - camZoom) * 0.05;
  } else {
    const targetX = (lastHitLane - 2) * (combo >= 20 ? 6 : 3.5) + Math.sin(now / 2600) * 3;
    const targetZoom = 1 + (Math.min(combo, 50) / 50) * 0.035 + beatPulse * 0.005;
    camX += (targetX - camX) * 0.035;
    camZoom += (targetZoom - camZoom) * 0.03;
  }
  // Getar layar tipis terkendali pas hit/milestone: maks ~4,5px,
  // reda <300ms. Seluruh panggung bergeser bareng, highway tidak
  // berubah bentuk — terasa menghentak tanpa bikin mabok.
  ctx.save();
  if (!reducedMotion) {
    const shakeAge = now - shakeAt;
    if (shakeAge < 300 && shakeAmp > 0) {
      const k = 1 - shakeAge / 300;
      const amp = shakeAmp * k * k;
      ctx.translate(Math.sin(shakeAge / 13) * amp, Math.cos(shakeAge / 17) * amp * 0.7);
    } else {
      shakeAmp = 0;
    }
  }
  // Backdrop panggung: gradasi vertikal + horizon glow di ujung highway.
  const bg = ctx.createLinearGradient(0, 0, 0, H);
  bg.addColorStop(0, "#241743");
  bg.addColorStop(0.45, "#151126");
  bg.addColorStop(1, "#07070c");
  ctx.fillStyle = bg;
  ctx.fillRect(-14, -14, W + 28, H + 28);
  const stageLight = (x: number, y: number, r: number, rgb: string, a: number): void => {
    const g = ctx.createRadialGradient(x, y, 0, x, y, r);
    g.addColorStop(0, `rgba(${rgb},${a})`);
    g.addColorStop(1, `rgba(${rgb},0)`);
    ctx.fillStyle = g;
    ctx.fillRect(x - r, y - r, r * 2, r * 2);
  };
  const R = Math.max(W, H) * 0.62;
  stageLight(W * 0.08, -H * 0.12, R, "124,72,220", 0.12 + 0.08 * beatPulse);
  stageLight(W * 0.92, -H * 0.12, R, "255,140,46", 0.10 + 0.08 * beatPulse);
  stageLight(W / 2 + camX, H * 0.10, R * 0.55, "255,183,80", 0.10 + 0.08 * beatPulse);
  stageLight(W / 2, H * 1.08, R * 0.75, "255,94,58", 0.05 + 0.04 * beatPulse);

  const top = getHighwayBounds(0);
  const bot = getHighwayBounds(1.04);
  const highwayPath = (): void => {
    ctx.beginPath();
    ctx.moveTo(top.left, top.y);
    ctx.lineTo(top.right, top.y);
    ctx.lineTo(bot.right, bot.y);
    ctx.lineTo(bot.left, bot.y);
    ctx.closePath();
  };

  // Tumpukan ampli/speaker siluet di kiri-kanan ujung panggung.
  ctx.fillStyle = "rgba(10,9,16,0.92)";
  for (const side of [-1, 1]) {
    const baseX = W / 2 + camX + side * (top.width / 2 + Math.min(W * 0.16, 150));
    for (let i = 0; i < 3; i++) {
      const w = 54 - i * 8;
      const h = 44 - i * 6;
      const x = baseX - w / 2 + side * i * 7;
      const y = top.y + 66 - i * (h - 4);
      ctx.fillRect(x, y - h, w, h);
      ctx.strokeStyle = "rgba(255,183,80,0.14)";
      ctx.lineWidth = 1;
      ctx.strokeRect(x, y - h, w, h);
      ctx.beginPath();
      ctx.arc(x + w / 2, y - h / 2, Math.min(w, h) * 0.3, 0, Math.PI * 2);
      ctx.strokeStyle = "rgba(255,255,255,0.10)";
      ctx.stroke();
    }
  }
  // Truss lampu di atas + titik lampu berdenyut beat.
  ctx.fillStyle = "rgba(8,7,13,0.95)";
  ctx.fillRect(0, 0, W, 30);
  ctx.strokeStyle = "rgba(255,255,255,0.12)";
  ctx.lineWidth = 1;
  ctx.beginPath(); ctx.moveTo(0, 30); ctx.lineTo(W, 30); ctx.stroke();
  const trussCols = ["124,72,220", "255,140,46", "255,210,90", "58,160,255", "255,71,87"];
  for (let i = 0; i < 9; i++) {
    const x = (W / 10) * (i + 0.5) + camX * 0.4;
    const rgb = trussCols[i % trussCols.length]!;
    stageLight(x, 34, 46, rgb, 0.10 + 0.16 * beatPulse);
    ctx.beginPath();
    ctx.arc(x, 22, 5, 0, Math.PI * 2);
    ctx.fillStyle = `rgba(${rgb},${0.55 + 0.45 * beatPulse})`;
    ctx.fill();
  }
  // Kerucut sorot dari truss ke highway, goyang sangat pelan.
  if (!reducedMotion) {
    ctx.save();
    ctx.globalCompositeOperation = "lighter";
    const cones: Array<[number, string, number]> = [
      [W * 0.16, "124,72,220", 0], [W * 0.84, "255,140,46", 2.1], [W * 0.5, "255,210,90", 4.2],
    ];
    for (const [sx, rgb, seed] of cones) {
      const tx = W / 2 + camX + Math.sin(now / 3400 + seed) * W * 0.05;
      const ty = H * 0.62;
      const grad = ctx.createLinearGradient(sx, 30, tx, ty);
      grad.addColorStop(0, `rgba(${rgb},${0.20 + 0.09 * beatPulse})`);
      grad.addColorStop(1, `rgba(${rgb},0)`);
      ctx.beginPath();
      ctx.moveTo(sx - 7, 30);
      ctx.lineTo(sx + 7, 30);
      ctx.lineTo(tx + W * 0.13, ty);
      ctx.lineTo(tx - W * 0.13, ty);
      ctx.closePath();
      ctx.fillStyle = grad;
      ctx.fill();
    }
    ctx.restore();
  }

  // Dinding samping + lantai panggung: bidang miring dari tepi highway
  // ke tepi layar bawah, memberi kedalaman ruang.
  for (const side of [-1, 1]) {
    const edgeTop = side < 0 ? top.left : top.right;
    const edgeBot = side < 0 ? bot.left : bot.right;
    const outerX = side < 0 ? -W * 0.06 : W * 1.06;
    const wall = ctx.createLinearGradient(edgeTop, top.y, outerX, H);
    wall.addColorStop(0, "rgba(44,34,72,0.6)");
    wall.addColorStop(1, "rgba(8,7,13,0.9)");
    ctx.beginPath();
    ctx.moveTo(edgeTop, top.y);
    ctx.lineTo(outerX, top.y + H * 0.16);
    ctx.lineTo(outerX, H);
    ctx.lineTo(edgeBot, bot.y);
    ctx.closePath();
    ctx.fillStyle = wall;
    ctx.fill();
  }
  // Penonton siluet di bawah (di belakang highway), bobbing lambat;
  // tangan naik saat kombo >= 25.
  ctx.fillStyle = "#0a0912";
  const crowdN = Math.max(10, Math.floor(W / 54));
  for (let i = 0; i < crowdN; i++) {
    const x = (W / crowdN) * (i + 0.5) + Math.sin(i * 12.9898) * 9;
    const bob = reducedMotion ? 0 : Math.sin(now / 620 + i * 1.37) * (phase === "playing" ? 3.2 : 1.4);
    const headR = 13 + (Math.sin(i * 78.233) * 0.5 + 0.5) * 6;
    const headY = H - 26 + bob + (i % 2) * 9;
    if (combo >= 25 && phase === "playing" && i % 3 === 0 && !reducedMotion) {
      ctx.strokeStyle = "#0a0912";
      ctx.lineWidth = 7;
      ctx.lineCap = "round";
      const wave = Math.sin(now / 300 + i) * 6;
      ctx.beginPath(); ctx.moveTo(x - headR * 0.7, headY + headR); ctx.lineTo(x - headR * 1.5 + wave, headY - headR * 1.9); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(x + headR * 0.7, headY + headR); ctx.lineTo(x + headR * 1.5 - wave, headY - headR * 1.9); ctx.stroke();
    }
    ctx.beginPath();
    ctx.arc(x, headY, headR, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.ellipse(x, H + 8, headR * 1.75, headR * 1.25, 0, Math.PI, Math.PI * 2);
    ctx.fill();
  }

  // Gitaris panggung di kiri (di belakang highway, di depan dinding).
  drawGuitarist(now, beatPulse);

  // Papan premium gelap tenang: charcoal dalam, kilau tengah statis,
  // glow tepi amber, inlay elegan diam. Tanpa serat kayu kasar dan
  // tanpa fret berjalan (bikin pusing) — tekstur halus tidak bergerak.
  const railGlow = Math.min(combo, 50) / 50;
  // Glow luar papan (bayangan amber lembut di sekeliling tepi)
  ctx.save();
  highwayPath();
  ctx.shadowColor = `rgba(255,166,66,${0.28 + railGlow * 0.4})`;
  ctx.shadowBlur = (26 + railGlow * 22) * Math.min(DPR, 2); // glow diskalakan resolusi render, tetap halus di HD
  ctx.fillStyle = "#0b0c10";
  ctx.fill();
  ctx.restore();
  highwayPath();
  const surf = ctx.createLinearGradient(top.left, 0, top.right, 0);
  surf.addColorStop(0, "#0d0e13");
  surf.addColorStop(0.28, "#171922");
  surf.addColorStop(0.5, "#1d1f2a");
  surf.addColorStop(0.72, "#171922");
  surf.addColorStop(1, "#0d0e13");
  ctx.fillStyle = surf;
  ctx.fill();
  // Lapisan tekstur HD 2048 di atas permukaan (pattern supersample 4x).
  const texPattern = getBoardPattern();
  if (texPattern) {
    highwayPath();
    ctx.save();
    ctx.globalAlpha = 0.85;
    ctx.fillStyle = texPattern;
    ctx.fill();
    ctx.restore();
  }
  // Kedalaman vertikal sangat halus (jauh lebih gelap)
  highwayPath();
  const depth = ctx.createLinearGradient(0, top.y, 0, bot.y);
  depth.addColorStop(0, "rgba(0,0,0,0.42)");
  depth.addColorStop(0.45, "rgba(0,0,0,0)");
  depth.addColorStop(1, "rgba(255,190,110,0.05)");
  ctx.fillStyle = depth;
  ctx.fill();
  // Rel tepi dobel: glow amber lebar samar + garis krem tipis di dalam,
  // membara oranye saat kombo tinggi.
  for (const side of [-1, 1]) {
    const x0 = side < 0 ? top.left : top.right;
    const x1 = side < 0 ? bot.left : bot.right;
    ctx.beginPath(); ctx.moveTo(x0, top.y); ctx.lineTo(x1, bot.y);
    ctx.strokeStyle = `rgba(255,166,66,${0.16 + railGlow * 0.3})`;
    ctx.lineWidth = 7 + railGlow * 5;
    ctx.stroke();
    ctx.beginPath(); ctx.moveTo(x0, top.y); ctx.lineTo(x1, bot.y);
    ctx.strokeStyle = `rgba(255,${Math.round(236 - railGlow * 56)},${Math.round(204 - railGlow * 104)},${0.62 + railGlow * 0.33})`;
    ctx.lineWidth = 1.8 + railGlow * 1.2;
    ctx.stroke();
  }
  ctx.beginPath();
  ctx.moveTo(top.left, top.y);
  ctx.lineTo(top.right, top.y);
  ctx.strokeStyle = "rgba(255,214,150,0.4)";
  ctx.lineWidth = 1.6;
  ctx.stroke();

  const t = phase === "menu" || phase === "over" ? -10 : songTime();
  const approach = DIFF[difficulty].speed;

  ctx.save();
  highwayPath();
  ctx.clip(); // garis beat, kilat lane, note terpotong tepi pagar

  // Strip lane bergantian samar: permukaan papan terasa berdimensi.
  for (let lane = 0; lane < LANES; lane += 2) {
    const a = getLaneCenter(lane, 0);
    const b = getLaneCenter(lane, 1.04);
    ctx.beginPath();
    ctx.moveTo(a.x - a.laneW / 2, a.y);
    ctx.lineTo(a.x + a.laneW / 2, a.y);
    ctx.lineTo(b.x + b.laneW / 2, b.y);
    ctx.lineTo(b.x - b.laneW / 2, b.y);
    ctx.closePath();
    ctx.fillStyle = "rgba(255,255,255,0.02)";
    ctx.fill();
  }
  // Serat perspektif sangat halus di atas tekstur HD: 160 garis alpha
  // rendah mengikuti arah papan (statis, tidak bergerak/berkedip) —
  // memberi arah kedalaman tanpa pola kasar yang bikin pusing.
  for (let i = 0; i < 160; i++) {
    const frac = (i + 0.5) / 160;
    const a = getHighwayBounds(0);
    const b = getHighwayBounds(1.04);
    ctx.beginPath();
    ctx.moveTo(a.left + a.width * frac, a.y);
    ctx.lineTo(b.left + b.width * frac, b.y);
    ctx.strokeStyle = i % 2 ? "rgba(255,255,255,0.012)" : "rgba(0,0,0,0.035)";
    ctx.lineWidth = 0.7;
    ctx.stroke();
  }
  // Kilau satin statis miring di tengah papan (seperti pantulan lampu
  // panggung di permukaan premium), sangat samar.
  {
    const a = getHighwayBounds(0);
    const b = getHighwayBounds(1.04);
    const sheen = ctx.createLinearGradient(a.left, 0, a.right, 0);
    sheen.addColorStop(0.32, "rgba(255,255,255,0)");
    sheen.addColorStop(0.5, "rgba(255,240,214,0.055)");
    sheen.addColorStop(0.68, "rgba(255,255,255,0)");
    ctx.beginPath();
    ctx.moveTo(a.left, a.y); ctx.lineTo(a.right, a.y);
    ctx.lineTo(b.right, b.y); ctx.lineTo(b.left, b.y);
    ctx.closePath();
    ctx.fillStyle = sheen;
    ctx.fill();
  }
  // Enam senar tipis samar di atas papan (di bawah note)
  for (let i = 0; i < 6; i++) {
    const frac = 0.06 + (i / 5) * 0.88;
    const a = getHighwayBounds(0);
    const b = getHighwayBounds(1.04);
    ctx.beginPath();
    ctx.moveTo(a.left + a.width * frac, a.y);
    ctx.lineTo(b.left + b.width * frac, b.y);
    ctx.strokeStyle = "rgba(245,238,220,0.13)";
    ctx.lineWidth = 1;
    ctx.stroke();
  }
  // Kilat lane saat ditekan (datar, di dalam pagar)
  for (let lane = 0; lane < LANES; lane++) {
    if (!(laneDown[lane] || now - laneFlash[lane]! < 120) || phase !== "playing") continue;
    const a = getLaneCenter(lane, 0);
    const b = getLaneCenter(lane, 1.04);
    ctx.beginPath();
    ctx.moveTo(a.x - a.laneW / 2, a.y);
    ctx.lineTo(a.x + a.laneW / 2, a.y);
    ctx.lineTo(b.x + b.laneW / 2, b.y);
    ctx.lineTo(b.x - b.laneW / 2, b.y);
    ctx.closePath();
    ctx.fillStyle = LANE_COLORS[lane] + "16";
    ctx.fill();
  }
  // Garis pemisah lane statis
  ctx.strokeStyle = "rgba(255,255,255,0.08)";
  ctx.lineWidth = 1;
  for (let lane = 1; lane < LANES; lane++) {
    const a = getHighwayBounds(0);
    const b = getHighwayBounds(1.04);
    ctx.beginPath();
    ctx.moveTo(a.left + (a.width / LANES) * lane, a.y);
    ctx.lineTo(b.left + (b.width / LANES) * lane, b.y);
    ctx.stroke();
  }
  // Inlay elegan DIAM (mother-of-pearl): belah ketupat kecil di tengah
  // papan pada kedalaman tetap + titik dobel di tengah. Tidak bergerak
  // mengikuti lagu, alpha rendah — aksen premium, bukan distraksi.
  for (const [pIn, kind] of [[0.16, "diamond"], [0.34, "diamond"], [0.52, "double"], [0.7, "diamond"], [0.86, "diamond"]] as Array<[number, string]>) {
    const bi = getHighwayBounds(pIn);
    const cx = bi.left + bi.width / 2;
    const r = Math.max(3, bi.width * 0.02);
    const pearl = ctx.createRadialGradient(cx - r * 0.3, bi.y - r * 0.3, r * 0.1, cx, bi.y, r * 1.4);
    pearl.addColorStop(0, "rgba(255,252,244,0.62)");
    pearl.addColorStop(0.6, "rgba(226,216,196,0.4)");
    pearl.addColorStop(1, "rgba(190,178,152,0.22)");
    ctx.fillStyle = pearl;
    if (kind === "double") {
      for (const off of [-0.14, 0.14]) {
        ctx.beginPath();
        ctx.ellipse(cx + bi.width * off, bi.y, r * 0.62, r * 0.36, 0, 0, Math.PI * 2);
        ctx.fill();
      }
    } else {
      ctx.beginPath();
      ctx.moveTo(cx, bi.y - r * 0.62);
      ctx.lineTo(cx + r, bi.y);
      ctx.lineTo(cx, bi.y + r * 0.62);
      ctx.lineTo(cx - r, bi.y);
      ctx.closePath();
      ctx.fill();
      ctx.strokeStyle = "rgba(255,214,150,0.28)";
      ctx.lineWidth = 1;
      ctx.stroke();
    }
  }
  // Ekor hold + note puck gepeng (jauh dulu), fade sesudah receptor
  const visible = notes.filter((n) => {
    const dt = noteTime(n) - t;
    return dt < approach && dt > -Math.max(0.3, n.hold + 0.15);
  }).sort((a, b) => b.time - a.time);
  for (const n of visible) {
    const p = 1 - (noteTime(n) - t) / approach;
    const c = getLaneCenter(n.lane, p);
    const rx = Math.min(c.laneW * 0.37, 38);
    const ry = rx * 0.44;
    const fade = n.holding ? 1 : p > 1 ? Math.max(0, 1 - (p - 1) / 0.07) : 1; // ekor hold tetap menyala walau kepala note sudah lewat receptor
    if (fade <= 0) continue;
    ctx.globalAlpha = fade * (n.missed ? 0.35 : 1);
    if (n.hold > 0 && !n.holdDone && !n.missed) {
      const pEnd = 1 - (noteTime(n) + n.hold - t) / approach;
      const e = getLaneCenter(n.lane, Math.max(0, pEnd));
      const activeHold = n.holding && laneDown[n.lane] && phase === "playing";
      if (activeHold) {
        // Ekor menyala api selama ditahan: dari receptor ke ujung ekor,
        // gradasi putih-kuning di receptor → oranye → merah transparan
        // di ujung, berdenyut pelan. Ukuran ikut kombo (fireScale).
        const s = getLaneCenter(n.lane, 1);
        const fs = fireScale();
        const pulse = reducedMotion ? 0.5 : 0.5 + 0.5 * Math.sin(now / 85 + n.lane * 1.7);
        const layers: Array<[number, string, string]> = [
          [0.82 + 0.12 * pulse, "rgba(255,62,18,0.55)", "rgba(255,62,18,0.08)"],
          [0.58 + 0.07 * pulse, "rgba(255,122,24,0.78)", "rgba(255,80,20,0.16)"],
          [0.34, "rgba(255,196,48,0.9)", "rgba(255,140,30,0.32)"],
          [0.15, "rgba(255,246,200,0.8)", "rgba(255,210,90,0.35)"],
        ];
        ctx.lineCap = "round";
        ctx.save();
        ctx.globalCompositeOperation = "lighter";
        for (const [wMul, c0, c1] of layers) {
          const grad = ctx.createLinearGradient(s.x, s.y, e.x, e.y);
          grad.addColorStop(0, c0);
          grad.addColorStop(1, c1);
          ctx.beginPath();
          ctx.moveTo(s.x, s.y);
          ctx.lineTo(e.x, e.y);
          ctx.strokeStyle = grad;
          ctx.lineWidth = rx * wMul * Math.min(fs, 1.45);
          ctx.stroke();
        }
        ctx.restore();
        // Partikel api naik dari receptor + sepanjang ekor (dithrottle).
        if (now - lastFlameAt[n.lane]! > 42) {
          lastFlameAt[n.lane] = now;
          spawnFlames(s.x, s.y - 6, Math.round(3 * fs), 30, 150 * fs, 8 * fs);
          const k = Math.random() * 0.75;
          spawnFlames(s.x + (e.x - s.x) * k, s.y + (e.y - s.y) * k, 2, 16, 105 * fs, 6 * fs);
        }
      } else {
        ctx.beginPath();
        ctx.moveTo(c.x, c.y);
        ctx.lineTo(e.x, e.y);
        ctx.strokeStyle = LANE_COLORS[n.lane] + "80";
        ctx.lineWidth = rx * 0.72;
        ctx.lineCap = "butt";
        ctx.stroke();
        // Inti oranye tipis: petunjuk ekor ini bakal menyala saat ditahan.
        ctx.beginPath();
        ctx.moveTo(c.x, c.y);
        ctx.lineTo(e.x, e.y);
        ctx.strokeStyle = "rgba(255,140,46,0.35)";
        ctx.lineWidth = rx * 0.24;
        ctx.stroke();
      }
    }
    if ((n.hit && n.hold === 0) || (n.hit && n.holdDone) || (n.holding && p > 1.03)) { ctx.globalAlpha = 1; continue; }
    // Puck tebal 3D: bayangan di papan, dinding sisi gelap, muka atas
    // gradasi terang, inti putih. Ketebalan ikut skala perspektif.
    const thick = Math.max(2.5, ry * 0.62);
    ctx.beginPath();
    ctx.ellipse(c.x, c.y + thick + ry * 0.55, rx * 1.04, ry * 0.8, 0, 0, Math.PI * 2);
    ctx.fillStyle = "rgba(0,0,0,0.45)";
    ctx.fill();
    // Dinding sisi puck
    ctx.beginPath();
    ctx.moveTo(c.x - rx, c.y);
    ctx.lineTo(c.x - rx, c.y + thick);
    ctx.ellipse(c.x, c.y + thick, rx, ry, 0, Math.PI, 0, true);
    ctx.lineTo(c.x + rx, c.y);
    ctx.ellipse(c.x, c.y, rx, ry, 0, 0, Math.PI, false);
    ctx.closePath();
    ctx.fillStyle = n.missed ? "#2c2c34" : shade(LANE_COLORS[n.lane]!, 0.42);
    ctx.fill();
    // Muka atas
    const face = ctx.createRadialGradient(c.x - rx * 0.3, c.y - ry * 0.5, rx * 0.1, c.x, c.y, rx * 1.15);
    if (n.missed) {
      face.addColorStop(0, "#6a6a76");
      face.addColorStop(1, "#44444e");
    } else {
      face.addColorStop(0, shade(LANE_COLORS[n.lane]!, 1.45));
      face.addColorStop(0.55, LANE_COLORS[n.lane]!);
      face.addColorStop(1, shade(LANE_COLORS[n.lane]!, 0.72));
    }
    ctx.beginPath();
    ctx.ellipse(c.x, c.y, rx, ry, 0, 0, Math.PI * 2);
    ctx.fillStyle = face;
    ctx.fill();
    ctx.strokeStyle = "rgba(255,255,255,0.85)";
    ctx.lineWidth = Math.max(1.2, rx * 0.055);
    ctx.stroke();
    ctx.beginPath();
    ctx.ellipse(c.x, c.y, rx * 0.42, ry * 0.42, 0, 0, Math.PI * 2);
    ctx.fillStyle = "rgba(255,255,255,0.92)";
    ctx.fill();
    ctx.globalAlpha = 1;
  }
  ctx.restore();

  // Receptor terbakar: lidah api di belakang tombol saat hold ditahan,
  // sesaat sesudah hit, dan kecil terus-menerus di kombo tinggi (>=30).
  // Posisi statis, cuma ujung lidahnya bergoyang pelan — tidak pusing.
  if (phase === "playing") {
    const fs = fireScale();
    ctx.save();
    ctx.globalCompositeOperation = "lighter";
    for (let lane = 0; lane < LANES; lane++) {
      const activeHold = laneDown[lane] && notes.some((n) => n.holding && n.lane === lane);
      const hitAge = now - laneHitAt[lane]!;
      const intensity = activeHold ? 1
        : hitAge < 560 ? (1 - hitAge / 560) * 0.95
        : combo >= 30 ? 0.34 : 0;
      if (intensity <= 0) continue;
      const c = getLaneCenter(lane, 1);
      const rx = Math.min(c.laneW * 0.38, 36, (W / LANES) * 0.42);
      const hBase = Math.min(92, (40 + 30 * fs) * intensity);
      for (const [off, wMul, hMul, seed] of [[-0.48, 0.62, 0.72, 1.3], [0, 0.85, 1, 0], [0.48, 0.62, 0.8, 2.6]] as const) {
        const sway = Math.sin(now / 110 + lane * 2.1 + seed) * rx * 0.16;
        const flick = 0.88 + 0.12 * Math.sin(now / 67 + seed * 3 + lane);
        const h = hBase * hMul * flick;
        const w = rx * wMul * (0.8 + 0.3 * intensity);
        const bx = c.x + off * rx;
        const by = c.y + rx * 0.18;
        const layers: Array<[number, string]> = [
          [1, "rgba(255,62,18,0.34)"],
          [0.68, "rgba(255,122,24,0.42)"],
          [0.4, "rgba(255,205,64,0.55)"],
        ];
        for (const [sMul, color] of layers) {
          const ww = w * sMul;
          const hh = h * (0.55 + 0.45 * sMul);
          ctx.beginPath();
          ctx.moveTo(bx - ww, by);
          ctx.quadraticCurveTo(bx - ww * 0.85, by - hh * 0.55, bx + sway * sMul, by - hh);
          ctx.quadraticCurveTo(bx + ww * 0.85, by - hh * 0.55, bx + ww, by);
          ctx.quadraticCurveTo(bx, by + rx * 0.22, bx - ww, by);
          ctx.fillStyle = color;
          ctx.fill();
        }
      }
    }
    ctx.restore();
  }

  // Receptor ASDFG: ukuran dibatasi agar selalu muat viewport.
  // Pas kena receptor MENGHENTAK: gepeng melebar (squash) lalu memantul
  // balik berosilasi reda — "tas!" terasa di tombolnya.
  for (let lane = 0; lane < LANES; lane++) {
    const c = getLaneCenter(lane, 1);
    const rxBase = Math.min(c.laneW * 0.38, 36, (W / LANES) * 0.42);
    const down = laneDown[lane];
    const hitAge = now - laneHitAt[lane]!;
    const punch = hitAge < 520
      ? Math.exp(-hitAge / 120) * Math.cos(hitAge / 52) : 0;
    const glow = hitAge < 700 ? 1 - hitAge / 700 : 0; // receptor menyala 700ms sesudah kena
    const rx = rxBase * (1 + 0.34 * punch);
    const ry = rxBase * 0.62 * (1 - 0.26 * punch);
    // Alas receptor tebal: bayangan + dinding sisi, tombol terasa fisik.
    ctx.beginPath();
    ctx.ellipse(c.x, c.y + ry * 0.72, rx, ry * 0.82, 0, 0, Math.PI * 2);
    ctx.fillStyle = "rgba(0,0,0,0.5)";
    ctx.fill();
    ctx.beginPath();
    ctx.ellipse(c.x, c.y + ry * 0.34, rx, ry, 0, 0, Math.PI * 2);
    ctx.fillStyle = shade(LANE_COLORS[lane]!, down ? 0.55 : 0.3);
    ctx.fill();
    if (glow > 0) {
      // Halo menyala besar di belakang receptor: tanda kena paling jelas.
      ctx.save();
      ctx.globalCompositeOperation = "lighter";
      const haloR = rxBase * (2.1 + 0.9 * (1 - glow));
      const halo = ctx.createRadialGradient(c.x, c.y, 0, c.x, c.y, haloR);
      halo.addColorStop(0, "rgba(255,255,255,0.95)");
      halo.addColorStop(0.32, LANE_COLORS[lane]!);
      halo.addColorStop(1, "rgba(255,140,46,0)");
      ctx.beginPath();
      ctx.ellipse(c.x, c.y, haloR, haloR * 0.68, 0, 0, Math.PI * 2);
      ctx.fillStyle = halo;
      ctx.globalAlpha = 0.85 * glow;
      ctx.fill();
      ctx.restore();
    }
    ctx.beginPath();
    ctx.ellipse(c.x, c.y, rx, ry, 0, 0, Math.PI * 2);
    ctx.fillStyle = down || glow > 0.12 ? LANE_COLORS[lane]! : "#14141a";
    ctx.fill();
    if (glow > 0.35) {
      // Inti putih panas sesaat sesudah kena.
      ctx.beginPath();
      ctx.ellipse(c.x, c.y, rx * 0.72, ry * 0.72, 0, 0, Math.PI * 2);
      ctx.fillStyle = `rgba(255,255,255,${(0.85 * (glow - 0.35) / 0.65).toFixed(3)})`;
      ctx.fill();
    }
    ctx.strokeStyle = glow > 0.15 ? "#ffffff" : LANE_COLORS[lane]!;
    ctx.lineWidth = 3 + 4 * glow;
    ctx.stroke();
    ctx.fillStyle = down || glow > 0.12 ? "#101016" : "#fff";
    ctx.font = `900 ${Math.round(Math.min(24, rxBase * 0.72 * (1 + 0.18 * Math.max(0, punch))))}px Inter, system-ui, sans-serif`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(LANE_KEYS[lane]!, c.x, c.y + 1);
  }
  // Ledakan hit "tas tas tas": flash radial + shockwave dobel mengembang
  // cepat + cincin receptor. Semua additive, fade <450ms.
  ctx.save();
  ctx.globalCompositeOperation = "lighter";
  flashes = flashes.filter((f) => now - f.born < 420);
  for (const f of flashes) {
    const k = (now - f.born) / 420;
    const r = f.maxR * (0.35 + 0.65 * k);
    const g = ctx.createRadialGradient(f.x, f.y, 0, f.x, f.y, r);
    g.addColorStop(0, "rgba(255,255,255,0.85)");
    g.addColorStop(0.35, f.color);
    g.addColorStop(1, "rgba(255,140,46,0)");
    ctx.beginPath();
    ctx.ellipse(f.x, f.y, r, r * 0.66, 0, 0, Math.PI * 2);
    ctx.fillStyle = g;
    ctx.globalAlpha = 0.95 * (1 - k) * (1 - k);
    ctx.fill();
  }
  shockwaves = shockwaves.filter((s) => now - s.born - s.delay < 650);
  for (const s of shockwaves) {
    const age = now - s.born - s.delay;
    if (age < 0) continue;
    const k = age / 650;
    const ease = 1 - Math.pow(1 - k, 3); // meledak cepat lalu melambat
    const rx = 12 + (s.maxR - 12) * ease;
    ctx.beginPath();
    ctx.ellipse(s.x, s.y, rx, rx * 0.62, 0, 0, Math.PI * 2);
    ctx.strokeStyle = s.color;
    ctx.globalAlpha = 0.95 * (1 - k);
    ctx.lineWidth = 8 * (1 - k) + 1.2;
    ctx.stroke();
  }
  ctx.globalAlpha = 1;
  ctx.restore();
  // Hantu puck: note yang kena membesar meledak di receptor lalu hilang
  // (note aslinya sudah hilang seketika saat kena).
  hitGhosts = hitGhosts.filter((g) => now - g.born < 380);
  for (const g of hitGhosts) {
    const k = (now - g.born) / 380;
    const c = getLaneCenter(g.lane, 1);
    const rx = Math.min(c.laneW * 0.38, 38) * (1 + k * 1.15);
    const ry = rx * 0.44;
    ctx.save();
    ctx.globalCompositeOperation = "lighter";
    ctx.beginPath();
    ctx.ellipse(c.x, c.y, rx, ry, 0, 0, Math.PI * 2);
    ctx.fillStyle = g.color;
    ctx.globalAlpha = 0.9 * (1 - k) * (1 - k);
    ctx.fill();
    ctx.beginPath();
    ctx.ellipse(c.x, c.y, rx * 0.45, ry * 0.45, 0, 0, Math.PI * 2);
    ctx.fillStyle = "#ffffff";
    ctx.globalAlpha = 0.95 * (1 - k);
    ctx.fill();
    ctx.restore();
  }
  rings = rings.filter((r) => now - r.born < 600);
  for (const r of rings) {
    const k = (now - r.born) / 600;
    const c = getLaneCenter(r.lane, 1);
    const rx = Math.min(c.laneW * 0.38, 36) * (1 + k * 0.85);
    ctx.beginPath();
    ctx.ellipse(c.x, c.y, rx, rx * 0.62, 0, 0, Math.PI * 2);
    ctx.strokeStyle = r.color;
    ctx.globalAlpha = 0.85 * (1 - k);
    ctx.lineWidth = 5 * (1 - k) + 0.8;
    ctx.stroke();
    ctx.globalAlpha = 1;
  }
  // Percikan streak + bintang sparkle berputar beterbangan.
  particles = particles.filter((pt) => now - pt.born < pt.life);
  if (particles.length) {
    ctx.save();
    ctx.globalCompositeOperation = "lighter";
    ctx.lineCap = "round";
    for (const pt of particles) {
      const age = (now - pt.born) / 1000;
      const k = (now - pt.born) / pt.life;
      const x = pt.x + pt.vx * age;
      const y = pt.y + pt.vy * age + 260 * age * age;
      if (pt.kind === "spark") {
        // Streak: garis searah kecepatan, ekor memudar.
        const tail = 0.045 + 0.03 * (1 - k);
        ctx.beginPath();
        ctx.moveTo(x - pt.vx * tail, y - (pt.vy + 520 * age) * tail);
        ctx.lineTo(x, y);
        ctx.strokeStyle = pt.color;
        ctx.globalAlpha = 0.95 * (1 - k);
        ctx.lineWidth = pt.r * (1 - k * 0.5);
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(x, y, pt.r * 0.7, 0, Math.PI * 2);
        ctx.fillStyle = "#ffffff";
        ctx.fill();
      } else {
        // Bintang 4 sisi (sparkle) berputar, membesar lalu menyusut.
        const scale = Math.sin(Math.min(1, k * 1.15) * Math.PI);
        const r = pt.r * (0.35 + 0.85 * scale);
        if (r < 0.6) continue;
        const rot = pt.rot + pt.vr * age;
        ctx.beginPath();
        for (let i = 0; i < 8; i++) {
          const ang = rot + (i * Math.PI) / 4;
          const rad = i % 2 === 0 ? r : r * 0.34;
          const px = x + Math.cos(ang) * rad;
          const py = y + Math.sin(ang) * rad;
          if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
        }
        ctx.closePath();
        ctx.fillStyle = pt.color;
        ctx.globalAlpha = 0.95 * (1 - k * k);
        ctx.fill();
        ctx.beginPath();
        ctx.arc(x, y, r * 0.2, 0, Math.PI * 2);
        ctx.fillStyle = "#ffffff";
        ctx.fill();
      }
    }
    ctx.globalAlpha = 1;
    ctx.restore();
  }
  // Partikel api naik: tetesan api memanjang ke atas, menyusut & memudar,
  // warna mendingin kuning → oranye → merah selama naik.
  flames = flames.filter((f) => now - f.born < f.life);
  if (flames.length) {
    ctx.save();
    ctx.globalCompositeOperation = "lighter";
    for (const f of flames) {
      const age = (now - f.born) / 1000;
      const k = (now - f.born) / f.life;
      const x = f.x + f.vx * age + Math.sin(now / 130 + f.seed) * 5 * k;
      const y = f.y + f.vy * age * (1 - 0.35 * k);
      const r = f.r * (1 - k * 0.75);
      if (r <= 0.4) continue;
      const layers: Array<[number, string]> = k < 0.35
        ? [[1, "rgba(255,110,24,"], [0.62, "rgba(255,190,52,"], [0.34, "rgba(255,246,200,"]]
        : [[1, "rgba(255,62,18,"], [0.6, "rgba(255,122,24,"], [0.32, "rgba(255,205,64,"]];
      for (const [sMul, rgb] of layers) {
        ctx.beginPath();
        ctx.ellipse(x, y, r * sMul, r * sMul * 1.65, 0, 0, Math.PI * 2);
        ctx.fillStyle = `${rgb}${(0.5 * (1 - k)).toFixed(3)})`;
        ctx.fill();
      }
    }
    ctx.restore();
  }
  ctx.restore(); // tutup getar layar
  if (judgeText && phase !== "paused") {
    const age = now - judgeAt;
    judgeEl.style.opacity = age > 980 ? "0" : String((judgeText === "MISS" ? 0.55 : 1) * (1 - Math.max(0, age - 680) / 300));
  }
}

// ---------- Input ----------
window.addEventListener("keydown", (e) => {
  if (e.repeat) return;
  if (latencyOpen) {
    if (e.code === "Escape") { closeLatency(); return; }
    if (e.code === "Space" || KEY_TO_LANE[e.code] !== undefined) {
      e.preventDefault();
      latencyTap();
    }
    return;
  }
  const target = e.target as HTMLElement | null;
  const typing = !!target && ["INPUT", "SELECT", "TEXTAREA"].includes(target.tagName);
  if (remapOpen) {
    if (e.code === "Escape") {
      if (remapListening !== null) {
        remapListening = null;
        $("remapPrompt").innerHTML = "Remap dibatalkan. Klik <b>Remap</b> buat coba lagi.";
        renderRemap();
      } else closeRemap();
    }
    return;
  }
  if (typing) return;
  if (phase === "playing") {
    if (e.code === "BracketLeft") { setSyncOffsetMs(syncOffsetMs - 50, true); return; }
    if (e.code === "BracketRight") { setSyncOffsetMs(syncOffsetMs + 50, true); return; }
  }
  if ((e.code === "ShiftRight" || e.code === "Enter") && phase === "playing" &&
      laneDown.some(Boolean)) { strumHit(); return; }
  if (e.code === "Escape" || e.code === "KeyP") {
    if (phase === "playing") pauseGame();
    else if (phase === "paused") resumeGame();
    return;
  }
  const lane = KEY_TO_LANE[e.code];
  if (lane !== undefined) {
    e.preventDefault();
    laneKeyDown[lane] = true;
    pressLane(lane);
  }
});
window.addEventListener("keyup", (e) => {
  const lane = KEY_TO_LANE[e.code];
  if (lane !== undefined) {
    laneKeyDown[lane] = false;
    // Jangan lepas lane yang masih ditahan stick.
    if (!padPrevLanes[lane]) releaseLane(lane);
  }
});

function laneFromPoint(x: number, _y: number): number {
  const b = getHighwayBounds(1);
  const rel = (x - b.left) / b.width;
  return Math.max(0, Math.min(LANES - 1, Math.floor(rel * LANES)));
}
const pointerLanes = new Map<number, number>();
canvas.addEventListener("pointerdown", (e) => {
  if (latencyOpen) return;
  const lane = laneFromPoint(e.clientX, e.clientY);
  pointerLanes.set(e.pointerId, lane);
  pressLane(lane);
});
canvas.addEventListener("pointerup", (e) => {
  const lane = pointerLanes.get(e.pointerId);
  if (lane !== undefined) releaseLane(lane);
  pointerLanes.delete(e.pointerId);
});
canvas.addEventListener("pointercancel", (e) => {
  const lane = pointerLanes.get(e.pointerId);
  if (lane !== undefined) releaseLane(lane);
  pointerLanes.delete(e.pointerId);
});

// Stick / gitar USB (mapping hasil remap manual; keyboard tetap bebas)
function pollGamepad(): void {
  if (latencyOpen) return;
  refreshPadDevices();
  const pad = currentGamepad();
  if (!pad) {
    if (detectedPadName) {
      detectedPadName = "";
      detectedPadId = "";
      padPrevLanes = [false, false, false, false, false];
      padPrevStrumUp = false;
      padPrevStrumDown = false;
      refreshPadStatus();
    }
    return;
  }
  if (pad.id !== detectedPadId) {
    detectedPadId = pad.id;
    detectedPadName = pad.id;
    loadPadMappingFor(pad.id);
    if (remapOpen) {
      remapDraft = JSON.parse(JSON.stringify(padMapping)) as PadMapping;
      remapListening = null;
      renderRemap();
    }
    refreshPadStatus();
  }
  if (remapOpen) {
    pollRemap(pad);
    return;
  }
  // Edge detection curr && !prev, hysteresis value >0.45 / lepas <=0.30.
  for (let lane = 0; lane < LANES; lane++) {
    const down = padInputDownHyst(pad, padMapping.lanes[lane]!, padPrevLanes[lane]!);
    if (down && !padPrevLanes[lane]) pressLane(lane, true);
    if (!down && padPrevLanes[lane] && !laneKeyDown[lane]) releaseLane(lane);
    padPrevLanes[lane] = down;
  }
  const strumUp = padInputDownHyst(pad, padMapping.strumUp, padPrevStrumUp);
  if (strumUp && !padPrevStrumUp) strumHit();
  padPrevStrumUp = strumUp;
  const strumDown = padInputDownHyst(pad, padMapping.strumDown, padPrevStrumDown);
  if (strumDown && !padPrevStrumDown) strumHit();
  padPrevStrumDown = strumDown;
}


// ---------- Kalibrasi latency (tap metronom) ----------
// Klik metronom dijadwalkan di jam AudioContext (akurat), tap pemain
// diukur terhadap klik terdekat. Median 10 tap = keterlambatan total
// (audio keluar + input masuk). Offset disimpan lewat setSyncOffsetMs
// (persisten localStorage) dan berlaku semua mode lewat noteTime().
const LATENCY_BEAT_SEC = 0.6; // 100 BPM
const LATENCY_TAPS_NEEDED = 10;
let latencyOpen = false;
let latencyRunning = false;
let latencyStartCtx = 0;
let latencyTaps: number[] = [];
let latencyUsedClicks = new Set<number>();
let latencySources: OscillatorNode[] = [];
let latencySuggestedMs: number | null = null;
let latencyPrevPadButtons: boolean[] = [];

function latencyClick(at: number, accent: boolean): void {
  const ac = actx!;
  const o = ac.createOscillator();
  const g = ac.createGain();
  o.type = "square";
  o.frequency.value = accent ? 1568 : 1046;
  g.gain.setValueAtTime(0.0001, at);
  g.gain.exponentialRampToValueAtTime(accent ? 0.32 : 0.22, at + 0.004);
  g.gain.exponentialRampToValueAtTime(0.0001, at + 0.07);
  o.connect(g).connect(master!);
  o.start(at);
  o.stop(at + 0.09);
  latencySources.push(o);
}
function stopLatencyMetronome(): void {
  for (const o of latencySources) {
    try { o.stop(); } catch { /* sudah berhenti */ }
  }
  latencySources = [];
  latencyRunning = false;
}
function latencyProgressText(extra = ""): void {
  const dots = "●".repeat(latencyTaps.length) + "○".repeat(Math.max(0, LATENCY_TAPS_NEEDED - latencyTaps.length));
  $("latencyProgress").textContent =
    `${dots}  ${latencyTaps.length}/${LATENCY_TAPS_NEEDED} tap${extra}`;
}
function openLatency(): void {
  latencyOpen = true;
  latencySuggestedMs = null;
  latencyTaps = [];
  $("latencySave").classList.add("hidden");
  $("latencyResult").textContent = "";
  $("latencyProgress").textContent =
    `Belum mulai. Offset sekarang: ${syncOffsetMs > 0 ? "+" : ""}${syncOffsetMs} ms.`;
  ($("latencyStart") as HTMLButtonElement).textContent = "▶ MULAI METRONOM";
  const el = $("latency");
  el.classList.remove("hidden");
  enterScreen(el);
}
function closeLatency(): void {
  stopLatencyMetronome();
  latencyOpen = false;
  $("latency").classList.add("hidden");
}
function startLatency(): void {
  const ac = ensureAudio();
  stopLatencyMetronome();
  latencyTaps = [];
  latencyUsedClicks = new Set();
  latencySuggestedMs = null;
  $("latencySave").classList.add("hidden");
  $("latencyResult").textContent = "Dengerin kliknya… tap tepat pas bunyi!";
  latencyStartCtx = ac.currentTime + 0.7;
  for (let i = 0; i < 40; i++) {
    latencyClick(latencyStartCtx + i * LATENCY_BEAT_SEC, i % 4 === 0);
  }
  latencyRunning = true;
  ($("latencyStart") as HTMLButtonElement).textContent = "↺ ULANG DARI AWAL";
  latencyProgressText(" — tap pas klik!");
}
function finishLatency(): void {
  stopLatencyMetronome();
  const sorted = [...latencyTaps].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  const median = sorted.length % 2 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
  latencySuggestedMs = Math.max(-500, Math.min(500, Math.round(median / 5) * 5));
  const spread = Math.round(sorted[sorted.length - 1]! - sorted[0]!);
  $("latencyResult").innerHTML =
    `Median tap kamu <b>${median >= 0 ? "+" : ""}${Math.round(median)} ms</b> ` +
    `(${median >= 0 ? "telat" : "kecepetan"} dari klik, sebaran ${spread} ms). ` +
    `Offset yang disarankan: <b>${latencySuggestedMs > 0 ? "+" : ""}${latencySuggestedMs} ms</b>. ` +
    `Klik SIMPAN &amp; PAKAI, atau ULANG kalau hasilnya kerasa ngaco.`;
  $("latencySave").classList.remove("hidden");
  latencyProgressText(" — selesai!");
}
function latencyTap(): void {
  if (!latencyOpen || !latencyRunning || !actx) return;
  const t = actx.currentTime;
  const idx = Math.round((t - latencyStartCtx) / LATENCY_BEAT_SEC);
  if (idx < 0) return;
  const errMs = (t - (latencyStartCtx + idx * LATENCY_BEAT_SEC)) * 1000;
  if (Math.abs(errMs) > 280) {
    $("latencyResult").textContent = "Tap itu kejauhan dari klik — tunggu klik berikutnya, tap pas bunyinya.";
    return;
  }
  if (latencyUsedClicks.has(idx)) return;
  latencyUsedClicks.add(idx);
  latencyTaps.push(errMs);
  const tapBtn = $("latencyTap");
  tapBtn.classList.remove("tapped");
  void tapBtn.offsetWidth;
  tapBtn.classList.add("tapped");
  latencyProgressText(` — tap terakhir ${errMs >= 0 ? "+" : ""}${Math.round(errMs)} ms`);
  if (latencyTaps.length >= LATENCY_TAPS_NEEDED) finishLatency();
}
// Denyut visual metronom + tap dari stick (tombol apa saja).
function pollLatency(now: number): void {
  if (!latencyOpen) return;
  const pulse = $("latencyPulse");
  if (latencyRunning && actx) {
    const phase01 = ((actx.currentTime - latencyStartCtx) / LATENCY_BEAT_SEC) % 1;
    const k = phase01 < 0 ? 0 : Math.exp(-phase01 * 6);
    pulse.style.transform = `scale(${1 + k * 0.9})`;
    pulse.style.opacity = String(0.35 + k * 0.65);
    pulse.style.color = k > 0.55 ? "#ffd76a" : "#8a7f5c";
  } else {
    pulse.style.transform = `scale(${1 + 0.06 * Math.sin(now / 500)})`;
    pulse.style.opacity = "0.5";
  }
  const pad = currentGamepad();
  if (pad && latencyRunning) {
    const down = pad.buttons.map((b) => b.pressed || b.value > 0.5);
    if (down.some((d, i) => d && !latencyPrevPadButtons[i])) latencyTap();
    latencyPrevPadButtons = down;
  }
}

// ---------- Tombol UI ----------
$("playDemo").addEventListener("click", () => startGame("demo"));
$("ytPlay").addEventListener("click", (e) => { (e.currentTarget as HTMLElement).blur(); void startYouTubeAudio(); });
$("pickChart").addEventListener("click", () => ($("chartInput") as HTMLInputElement).click());
$("clearChart").addEventListener("click", clearImportedChart);
$("chartInput").addEventListener("change", async (e) => {
  const input = e.target as HTMLInputElement;
  const file = input.files?.[0];
  if (file) await handleChartFile(file);
  input.value = "";
});
$("offsetMinus").addEventListener("click", (e) => { (e.currentTarget as HTMLElement).blur(); setSyncOffsetMs(syncOffsetMs - 50, true); });
$("offsetPlus").addEventListener("click", (e) => { (e.currentTarget as HTMLElement).blur(); setSyncOffsetMs(syncOffsetMs + 50, true); });
$("densityBtn").addEventListener("click", (e) => {
  (e.currentTarget as HTMLElement).blur();
  const order: Density[] = ["santai", "normal", "brutal"];
  density = order[(order.indexOf(density) + 1) % order.length]!;
  ($("density") as HTMLSelectElement).value = density;
  (e.currentTarget as HTMLElement).textContent = `Kepadatan: ${DENSITY[density].label}`;
  if (fileBuffer && !importedChart && phase === "playing") {
    analyzedRaw = analyzeBuffer(fileBuffer);
    rebuildFutureNotes();
  }
  setJudge(`KEPADATAN ${DENSITY[density].label.toUpperCase()}`, "#ffd76a");
});
$("ytRestart").addEventListener("click", (e) => { (e.currentTarget as HTMLElement).blur(); startGame(lastSource); });
$("ytExit").addEventListener("click", () => {
  phase = "menu";
  stopAudio();
  hud.style.display = "none";
  $("ytControls").classList.add("hidden");
  overEl.classList.add("hidden");
  menuEl.classList.remove("hidden");
  enterScreen(menuEl);
});
$("ytStick").addEventListener("click", (e) => { (e.currentTarget as HTMLElement).blur(); openRemap(); });
$("density").addEventListener("change", (e) => {
  density = (e.target as HTMLSelectElement).value as Density;
  $("densityBtn").textContent = `Kepadatan: ${DENSITY[density].label}`;
});
$("offsetSlider").addEventListener("input", (e) => {
  setSyncOffsetMs(Number((e.target as HTMLInputElement).value));
});
// Drag-drop file lagu / chart lokal
let dragDepth = 0;
window.addEventListener("dragenter", (e) => {
  e.preventDefault();
  dragDepth++;
  $("dropOverlay").classList.remove("hidden");
});
window.addEventListener("dragover", (e) => e.preventDefault());
window.addEventListener("dragleave", (e) => {
  e.preventDefault();
  if (--dragDepth <= 0) { dragDepth = 0; $("dropOverlay").classList.add("hidden"); }
});
window.addEventListener("drop", (e) => {
  e.preventDefault();
  dragDepth = 0;
  $("dropOverlay").classList.add("hidden");
  const file = e.dataTransfer?.files?.[0];
  if (file) void playLocalFile(file);
});
$("calibrateStick").addEventListener("click", () => openRemap());
$("calibrateLatency").addEventListener("click", () => openLatency());
$("latencyCancel").addEventListener("click", () => closeLatency());
$("latencyStart").addEventListener("click", (e) => { (e.currentTarget as HTMLElement).blur(); startLatency(); });
$("latencyTap").addEventListener("pointerdown", (e) => { e.preventDefault(); latencyTap(); });
$("latencySave").addEventListener("click", () => {
  if (latencySuggestedMs === null) return;
  setSyncOffsetMs(latencySuggestedMs);
  statusEl.textContent = `Offset latency tersimpan: ${syncOffsetMs > 0 ? "+" : ""}${syncOffsetMs} ms (dipakai semua mode).`;
  closeLatency();
});
setSyncOffsetMs(syncOffsetMs); // tampilkan offset tersimpan di slider menu
$("remapCancel").addEventListener("click", closeRemap);
$("remapPreset").addEventListener("click", () => {
  remapDraft = presetPadMapping();
  remapListening = null;
  $("remapPrompt").innerHTML =
    "Preset stik biasa kepasang (L2 L1 R1 R2 A/X, strum D-pad). Tes pencet tombolnya, lampunya harus nyala, lalu <b>SIMPAN</b>.";
  renderRemap();
});
$("remapClear").addEventListener("click", () => {
  remapDraft = emptyPadMapping();
  remapListening = null;
  ($("requireStrum") as HTMLInputElement).checked = false;
  $("remapPrompt").innerHTML = "Mapping dikosongkan. Klik <b>Remap</b> tiap lane buat memetakan ulang, lalu <b>SIMPAN</b>.";
  renderRemap();
});
$("remapSave").addEventListener("click", () => {
  remapDraft.requireStrum = !!(remapDraft.strumUp || remapDraft.strumDown) &&
    ($("requireStrum") as HTMLInputElement).checked;
  padMapping = remapDraft;
  padPrevLanes = [false, false, false, false, false];
  padPrevStrumUp = false;
  padPrevStrumDown = false;
  savePadMapping();
  closeRemap();
  statusEl.textContent = `Mapping stick tersimpan. ${padMappingSummary()}`;
});
($("padDevice") as HTMLSelectElement).addEventListener("change", (e) => {
  selectedPadIndex = Number((e.target as HTMLSelectElement).value);
  padDeviceSignature = ""; // paksa dropdown + status segar
  const pad = currentGamepad();
  if (pad) {
    detectedPadId = pad.id;
    detectedPadName = pad.id;
    loadPadMappingFor(pad.id);
    remapDraft = JSON.parse(JSON.stringify(padMapping)) as PadMapping;
    remapListening = null;
    ($("requireStrum") as HTMLInputElement).checked = remapDraft.requireStrum;
    renderRemap();
  }
  refreshPadStatus();
});
window.addEventListener("gamepadconnected", () => { padDeviceSignature = ""; refreshPadStatus(); });
window.addEventListener("gamepaddisconnected", () => { padDeviceSignature = ""; refreshPadStatus(); });
$("pickFile").addEventListener("click", () => ($("fileInput") as HTMLInputElement).click());
$("again").addEventListener("click", () => startGame(lastSource));
$("toMenu").addEventListener("click", () => {
  phase = "menu";
  stopAudio();
  hud.style.display = "none";
  $("ytControls").classList.add("hidden");
  overEl.classList.add("hidden");
  menuEl.classList.remove("hidden");
  enterScreen(menuEl);
});
$("fileInput").addEventListener("change", async (e) => {
  const input = e.target as HTMLInputElement;
  const file = input.files?.[0];
  if (file) await playLocalFile(file);
  input.value = "";
});

// ---------- Loop ----------
function frame(now: number): void {
  pollLatency(now);
  pollGamepad();
  updateGameplay();
  draw(now);
  requestAnimationFrame(frame);
}
void checkBackendHealth();
if (new URLSearchParams(location.search).get("autostart") === "demo") startGame("demo");
if (new URLSearchParams(location.search).get("latency") === "1") openLatency();
requestAnimationFrame(frame);

// Hook tes otomatis (read-only): dipakai verifikasi headless buat
// autoplay + cek chart riff/latency. Tidak mengubah gameplay.
(window as unknown as { __kebutHero: unknown }).__kebutHero = {
  get phase() { return phase; },
  get combo() { return combo; },
  get score() { return score; },
  get notes() { return notes.map((n) => ({ time: noteTime(n), lane: n.lane, hold: n.hold, hit: n.hit, missed: n.missed })); },
  get syncOffsetMs() { return syncOffsetMs; },
  get audioTime() { return actx ? actx.currentTime : -1; },
  get audioState() { return actx ? actx.state : "none"; },
  get fx() { return { particles: particles.length, shockwaves: shockwaves.length, flashes: flashes.length, flames: flames.length, ghosts: hitGhosts.length, judge: judgeText, reducedMotion }; },
  songTime,
};

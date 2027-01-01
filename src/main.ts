import "./style.css";
import { WebGpuFx, FX_GLOW, FX_FLAME, FX_STAR, FX_RING, FX_STREAK, type GpuFxItem } from "./webgpuFx";
import { Guitarist3D } from "./guitarist3d";
import { Band3D } from "./band3d";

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

type Difficulty = "easy" | "medium" | "hard" | "expert" | "brutal";
// Kesulitan ala Guitar Hero 2: Easy/Medium/Hard/Expert, naik bertahap
// di TIGA hal sekaligus — kecepatan scroll, kerapatan note, dan lebar
// jendela timing.
// speed = waktu tempuh note dari ujung highway ke receptor (detik).
// Makin KECIL makin KENCANG jatuhnya. Dulu Easy 2,80 / Medium 1,95:
// di papan sepanjang ini note merayap hampir 2 detik di Medium,
// terasa "delay turunnya" dibanding Guitar Hero. Sekarang:
//   Easy 2,15 · Medium 1,45 · Hard 1,02 · Expert 0,82 · Brutal 0,64.
// density = peluang/kerapatan note chart (Easy jarang, Expert rapat).
const DIFF: Record<Difficulty, { label: string; speed: number; density: number; window: number; gapScale: number; subdiv: number }> = {
  easy: { label: "Easy", speed: 2.15, density: 0.35, window: 0.17, gapScale: 1.7, subdiv: 2 },
  medium: { label: "Medium", speed: 1.45, density: 0.55, window: 0.14, gapScale: 1.2, subdiv: 2 },
  hard: { label: "Hard", speed: 1.02, density: 0.8, window: 0.115, gapScale: 0.85, subdiv: 4 },
  expert: { label: "Expert", speed: 0.82, density: 1, window: 0.095, gapScale: 0.68, subdiv: 4 },
  brutal: { label: "Brutal", speed: 0.64, density: 1.25, window: 0.075, gapScale: 0.5, subdiv: 4 },
};

interface Note {
  time: number;
  lane: number;
  hold: number; // detik, 0 = tap biasa
  star?: boolean; // note frasa Star Power (biru berbintang)
  solo?: boolean; // note di bagian SOLO lagu
  hit: boolean;
  missed: boolean;
  holding: boolean;
  holdDone: boolean;
}

type Phase = "menu" | "playing" | "paused" | "countdown" | "over";

const canvas = document.getElementById("game") as HTMLCanvasElement;
// alpha:false + desynchronized: kompositor tidak perlu blending canvas
// dengan halaman, frame lebih mulus dan warna glow lebih bersih.
const ctx = canvas.getContext("2d", { alpha: false, desynchronized: true })!;
const ui = document.getElementById("ui") as HTMLDivElement;
// Layer efek WebGPU (api/partikel/glow HD) di canvas transparan di atas
// game. Kalau tidak support/gagal, gpuFx.active=false dan semua efek
// digambar Canvas 2D seperti sebelumnya — gameplay tidak berubah.
const gpuCanvas = document.getElementById("gpuFx") as HTMLCanvasElement;
const gpuFx = new WebGpuFx(gpuCanvas);
// Gitaris 3D hasil download (CC0) di layer transparan kanan atas.
// Kalau WebGL/GLB gagal, ready=false dan gitaris kartun 2D lama tampil.
const guitarist3d = new Guitarist3D(document.getElementById("guitarist3d") as HTMLCanvasElement);

let W = 0;
let H = 0;
let DPR = 1;
// ===== Render HD =====
// Canvas dirender supersample 1,5x di layar DPR 1 (dulu 2x): di
// 1920x1080 itu 4,7 juta piksel, bukan 8,3 juta — 44% lebih ringan
// buat Canvas 2D + layer WebGPU, tepi note/teks tetap anti-aliased
// halus, dan FPS lebih stabil = input stick terasa nempel. Layar
// retina tetap pakai DPR aslinya. Total piksel tetap dibatasi
// ~16,7 juta supaya GPU laptop kentang tidak megap-megap.
const MAX_RENDER_PIXELS = 16_700_000;
function renderScale(): number {
  const native = window.devicePixelRatio || 1;
  const wanted = Math.max(native, 1.5); // supersampling minimum 1,5x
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
  gpuFx.resize(W, H, DPR);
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
  // Permukaan highway: papan kayu kotor penuh graffiti semprot —
  // coretan bintang, panah, lingkaran, dan goresan warna di atas
  // planks cokelat. Deterministik, statis, digambar sekali.
  const S = 1024;
  const tex = document.createElement("canvas");
  tex.width = S; tex.height = S;
  const g = tex.getContext("2d")!;
  let seed = 0x51ab3;
  const rnd = (): number => {
    seed ^= seed << 13; seed ^= seed >>> 17; seed ^= seed << 5;
    return ((seed >>> 0) % 100000) / 100000;
  };
  const base = g.createLinearGradient(0, 0, S, 0);
  base.addColorStop(0, "#17181f");
  base.addColorStop(0.5, "#93703f");
  base.addColorStop(1, "#17181f");
  g.fillStyle = base;
  g.fillRect(0, 0, S, S);
  // Planks vertikal + serat kayu
  for (let i = 0; i < 8; i++) {
    const x = (S / 8) * i;
    g.fillStyle = i % 2 ? "rgba(255,220,170,0.06)" : "rgba(40,22,8,0.10)";
    g.fillRect(x, 0, S / 8, S);
    g.fillStyle = "rgba(30,16,6,0.55)";
    g.fillRect(x - 2, 0, 4, S);
  }
  for (let i = 0; i < 700; i++) {
    const x = rnd() * S, y = rnd() * S, len = 30 + rnd() * 150;
    g.strokeStyle = rnd() > 0.5 ? `rgba(255,226,180,${0.03 + rnd() * 0.06})` : `rgba(46,26,10,${0.05 + rnd() * 0.1})`;
    g.lineWidth = 0.8 + rnd() * 2;
    g.beginPath(); g.moveTo(x, y);
    g.quadraticCurveTo(x + (rnd() - 0.5) * 14, y + len / 2, x + (rnd() - 0.5) * 10, y + len);
    g.stroke();
  }
  // Noda gelap lebar (kotor panggung)
  for (let i = 0; i < 34; i++) {
    const x = rnd() * S, y = rnd() * S, r = 60 + rnd() * 220;
    const blotch = g.createRadialGradient(x, y, 0, x, y, r);
    blotch.addColorStop(0, rnd() > 0.4 ? "rgba(24,12,4,0.20)" : "rgba(255,214,150,0.07)");
    blotch.addColorStop(1, "rgba(0,0,0,0)");
    g.fillStyle = blotch;
    g.fillRect(x - r, y - r, r * 2, r * 2);
  }
  // Graffiti semprot: bintang, lingkaran, panah, coretan
  const spray = ["rgba(46,213,115,0.5)", "rgba(255,71,87,0.48)", "rgba(255,211,42,0.5)", "rgba(58,160,255,0.45)", "rgba(255,140,46,0.5)", "rgba(20,16,12,0.55)"];
  g.lineCap = "round"; g.lineJoin = "round";
  for (let i = 0; i < 46; i++) {
    const x = rnd() * S, y = rnd() * S, r = 22 + rnd() * 66;
    g.strokeStyle = spray[Math.floor(rnd() * spray.length)]!;
    g.lineWidth = 5 + rnd() * 8;
    const kind = i % 4;
    g.beginPath();
    if (kind === 0) { // bintang
      for (let k = 0; k <= 10; k++) {
        const ang = -Math.PI / 2 + (k * Math.PI) / 5;
        const rad = k % 2 === 0 ? r : r * 0.45;
        const px = x + Math.cos(ang) * rad, py = y + Math.sin(ang) * rad;
        if (k === 0) g.moveTo(px, py); else g.lineTo(px, py);
      }
    } else if (kind === 1) { // lingkaran coret
      g.arc(x, y, r * 0.7, rnd() * 3, rnd() * 3 + 4.6);
    } else if (kind === 2) { // panah
      const a = rnd() * Math.PI * 2;
      g.moveTo(x - Math.cos(a) * r, y - Math.sin(a) * r);
      g.lineTo(x + Math.cos(a) * r, y + Math.sin(a) * r);
      g.moveTo(x + Math.cos(a) * r, y + Math.sin(a) * r);
      g.lineTo(x + Math.cos(a + 2.6) * r * 0.55, y + Math.sin(a + 2.6) * r * 0.55);
      g.moveTo(x + Math.cos(a) * r, y + Math.sin(a) * r);
      g.lineTo(x + Math.cos(a - 2.6) * r * 0.55, y + Math.sin(a - 2.6) * r * 0.55);
    } else { // coretan zigzag
      g.moveTo(x - r, y);
      for (let k = 1; k <= 5; k++) g.lineTo(x - r + (2 * r * k) / 5, y + (k % 2 ? -1 : 1) * r * 0.4);
    }
    g.stroke();
  }
  // Goresan/lecet terang
  for (let i = 0; i < 130; i++) {
    const x = rnd() * S, y = rnd() * S;
    g.strokeStyle = `rgba(255,244,220,${0.05 + rnd() * 0.13})`;
    g.lineWidth = 1 + rnd() * 2.4;
    g.beginPath(); g.moveTo(x, y);
    g.lineTo(x + (rnd() - 0.5) * 120, y + (rnd() - 0.5) * 40);
    g.stroke();
  }
  boardPattern = ctx.createPattern(tex, "repeat");
  boardPattern?.setTransform(new DOMMatrix().scale(0.62));
  return boardPattern;
}

// ---------- UI ----------
ui.innerHTML = `
  <div id="hud">
    <div id="progressWrap"><div id="progress"></div></div>
    <div id="song"></div>
    <div id="score">
      <div class="num">0</div>
      <div id="comboLights">${"<i></i>".repeat(10)}</div>
      <div class="comboRow"><span class="combo"></span><span id="mult">×1</span></div>
    </div>
    <div id="rockWrap">
      <div id="starWrap"><div id="starFill"></div><span id="starLabel">⭐ STAR POWER</span></div>
      <div id="rockMeter">
        <div id="rockFace"></div>
        <div id="health"></div>
        <div id="rockText">ROCK</div>
      </div>
    </div>
    <button id="pauseBtn" type="button" title="Jeda (Esc/P/Enter/Start)">❚❚</button>
    <div id="judge"></div>
    <div id="banner"></div>
    <div id="comboBurst"></div>
  </div>
  <div class="panel enter" id="menu">
    <div class="menuShell">
      <!-- Layar 1: Lobi -->
      <section class="screen" id="screenLobby">
        <header class="menuHead"><h1>KEBUT HERO</h1></header>
        <p class="lobbyTag">Pilih lagu. Pilih kesulitan. Gas.</p>
        <div class="keys lobbyKeys" aria-hidden="true">
          <span class="key" style="color:#37e08b;border-color:#37e08b">A</span>
          <span class="key" style="color:#ff4757;border-color:#ff4757">S</span>
          <span class="key" style="color:#ffd32a;border-color:#ffd32a">D</span>
          <span class="key" style="color:#2e9bff;border-color:#2e9bff">F</span>
          <span class="key" style="color:#ff8c2e;border-color:#ff8c2e">G</span>
        </div>
        <nav class="lobbyNav">
          <button class="btn lobbyBtn main" id="lobbyPlay" type="button">▶ MAIN</button>
          <button class="btn alt lobbyBtn" id="lobbyPlaylist" type="button">PLAYLIST (0)</button>
          <button class="btn alt lobbyBtn" id="lobbyMore" type="button">LAINNYA</button>
        </nav>
      </section>

      <!-- Layar 2: Pilih lagu -->
      <section class="screen hidden" id="screenSongs">
        <div class="screenHead">
          <button class="btn alt small backBtn" id="songsBack" type="button">← Lobi</button>
          <h2>Pilih Lagu</h2>
        </div>
        <div class="browseChips" id="browseChips"></div>
        <p class="note" id="enchorStatus"></p>
        <div id="enchorResults" class="enchorResults songList"></div>
      </section>

      <!-- Layar 2b: Playlist -->
      <section class="screen hidden" id="screenPlaylist">
        <div class="screenHead">
          <button class="btn alt small backBtn" id="playlistBack" type="button">← Lobi</button>
          <h2><span id="playlistToggle">Playlist (0)</span></h2>
        </div>
        <div id="playlistList" class="enchorResults songList"></div>
        <p class="note" id="playlistStatus"></p>
      </section>

      <!-- Layar 3: Pilih kesulitan + PLAY -->
      <section class="screen hidden" id="screenDiff">
        <div class="screenHead">
          <button class="btn alt small backBtn" id="diffBack" type="button">← Lagu</button>
          <h2 id="selectedSongTitle"></h2>
        </div>
        <p class="note" id="diffNote"></p>
        <div class="diffChoices" id="diffChoices"></div>
        <button class="btn bigPlay hidden" id="selectedPlay" type="button">▶ PLAY</button>
      </section>

      <!-- Layar memuat -->
      <section class="screen hidden" id="loadPanel" aria-live="polite">
        <h2 id="loadTitle">Memuat lagu…</h2>
        <div class="loadBarWrap"><div class="loadBar" id="loadBar"></div></div>
        <p class="note" id="loadStage">Menyiapkan…</p>
        <div class="loadBtns">
          <button class="btn alt small hidden" id="loadContinue" type="button">Tetap lanjutkan</button>
          <button class="btn alt small" id="loadCancel" type="button">✕ Batal</button>
        </div>
      </section>

      <!-- Layar Lainnya -->
      <section class="screen hidden" id="screenMore">
        <div class="screenHead">
          <button class="btn alt small backBtn" id="moreBack" type="button">← Lobi</button>
          <h2>Lainnya</h2>
        </div>
        <div class="moreBody">
          <h3 class="moreLabel">Sinkronisasi</h3>
          <label class="offsetCtl">Offset
            <input type="range" id="offsetSlider" min="-500" max="500" step="5" value="0" />
            <span id="offsetValue">0 ms</span>
          </label>
          <h3 class="moreLabel">Link YouTube</h3>
          <div class="menuPlayRow">
            <input type="url" id="ytUrl" placeholder="Tempel link YouTube…" />
            <button class="btn alt small" id="ytPlay" type="button">▶ Ambil Lagu</button>
          </div>
          <p class="note" id="backendStatus">Mengecek backend lokal…</p>
          <div id="ytChoices" class="enchorResults"></div>
          <h3 class="moreLabel">File &amp; chart</h3>
          <div class="menuActions">
            <button class="btn alt small" id="playDemo" type="button">▶ Lagu Demo</button>
            <button class="btn alt small" id="pickFile" type="button">🎵 Lagu Sendiri</button>
            <input type="file" id="fileInput" accept="audio/*" class="hidden" />
            <button class="btn alt small" id="pickChart" type="button">🎼 Import Chart</button>
            <input type="file" id="chartInput" accept=".json,.chart,.mid,.midi" class="hidden" />
            <button class="btn alt small hidden" id="clearChart" type="button">✕ Hapus chart</button>
          </div>
          <p class="note" id="chartStatus"></p>
          <h3 class="moreLabel">Cari chart Enchor</h3>
          <div class="menuPlayRow">
            <input type="search" id="enchorQuery" placeholder="Cari lagu / artis…" />
            <button class="btn alt small" id="enchorSearch" type="button">🔎 Cari</button>
          </div>
          <h3 class="moreLabel">Stick &amp; latency</h3>
          <div class="menuActions">
            <button class="btn alt small" id="calibrateStick" type="button">🎸 Mapping Stick</button>
            <button class="btn alt small" id="calibrateLatency" type="button">⏱ Kalibrasi Latency</button>
          </div>
          <p class="note" id="status"></p>
          <div class="menuMeta">
            <span id="padStatus">🎸 Stick belum terdeteksi</span>
            <span id="gpuStatus">⚡ WebGPU FX: mengecek…</span>
            <span id="latencyInfo"></span>
          </div>
        </div>
        </div>
      </section>
    </div>
  </div>
  <div id="ytControls" class="hidden">
    <button class="mini" id="offsetMinus" type="button">Offset −50ms [</button>
    <button class="mini" id="offsetPlus" type="button">Offset +50ms ]</button>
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
  <div class="panel hidden" id="pauseOverlay">
    <div class="big pauseTitle">❚❚ JEDA</div>
    <p class="sub">Lagu dan note berhenti di sini. Skor, kombo, dan hold yang lagi ditahan aman.</p>
    <div class="row pauseRow">
      <button class="btn" id="pauseResume" type="button">▶ LANJUT</button>
      <button class="btn alt" id="pauseRestart" type="button">↺ ULANG DARI AWAL</button>
      <button class="btn alt" id="pauseQuit" type="button">✕ KELUAR KE LOBI</button>
      <button class="btn alt" id="pauseLatency" type="button">⏱ KALIBRASI LATENCY</button>
    </div>
    <p class="note" id="pauseLatencyInfo"></p>
    <p class="note">Esc / P juga bisa buat jeda dan lanjut. Habis lanjut ada hitung mundur 3-2-1 dulu.</p>
  </div>
  <div id="countdown" class="hidden">3</div>
  <div class="panel hidden" id="over">
    <div class="big" id="overTitle">SELESAI!</div>
    <div class="stats" id="overStats"></div>
    <div class="row">
      <button class="btn" id="again">MAIN LAGI</button>
      <button class="btn alt" id="toMenu">KEMBALI KE LOBI</button>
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
const multEl = $("mult");
const comboLightsEl = $("comboLights");
const starWrapEl = $("starWrap");
const starFillEl = $("starFill");
const starLabelEl = $("starLabel");
const bannerEl = $("banner");
const progressEl = $("progress");
const songEl = $("song");
const statusEl = $("status");
void gpuFx.init(new URLSearchParams(location.search).get("gpu") === "off").then(() => {
  $("gpuStatus").textContent = gpuFx.status;
  if (!gpuFx.active) gpuCanvas.style.display = "none";
});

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
// Star Power ala Guitar Hero: meter keisi dari note kena (note biru
// berbintang ngisi jauh lebih banyak). Di >=50 bisa diaktifkan pakai
// Space / miring stick / tombol stick hasil mapping: skor DOBEL, layar
// biru berapi, meter terkuras selama aktif.
let starMeter = 0; // 0..100
let starActive = false;
let starReadyShown = false;
let starActivations = 0;
// SOLO: bagian terpadat lagu (dihitung dari chart-nya sendiri).
// ENCORE: 15% terakhir lagu, penonton menggila.
let soloStart = -1;
let soloEnd = -1;
let soloHits = 0;
let soloTotal = 0;
let soloState: "none" | "waiting" | "active" | "done" = "none";
let soloBonus = 0;
let soloPct = -1;
let encoreStart = -1;
let encoreActive = false;
let lastEncoreConfettiAt = 0;
let endFailed = false;
let lastGameT = 0;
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
interface Flame { x: number; y: number; vx: number; vy: number; born: number; life: number; r: number; seed: number; star?: boolean; color?: string }
interface Firework { x: number; y: number; vx: number; vy: number; born: number; life: number; color: string }
interface HitGhost { lane: number; born: number; color: string }
let hitGhosts: HitGhost[] = [];
let particles: Particle[] = [];
let rings: Ring[] = [];
let shockwaves: Shockwave[] = [];
let flashes: Flash[] = [];
let flames: Flame[] = [];
let fireworks: Firework[] = [];
let lastFireworkAt = 0;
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
function spawnFlames(x: number, y: number, count: number, spread: number, speed: number, baseR: number, star = starActive, color?: string): void {
  // GPU sanggup jauh lebih banyak api: semburan dibuat lebih rapat.
  if (gpuFx.active) count = Math.round(count * 1.9);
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
      star,
      color,
    });
  }
  const flameCap = gpuFx.active ? 560 : 240;
  if (flames.length > flameCap) flames = flames.slice(-flameCap);
}
function spawnHitFx(lane: number, big = false, milestone = false): void {
  laneHitAt[lane] = performance.now();
  lastHitLane = lane;
  // JANGAN return di reducedMotion: ledakan hit adalah satu-satunya
  // tanda note kena. Di sistem reduced-motion versi lama hit polos
  // total — pemain tidak tahu kena atau belum.
  const now = performance.now();
  const c = getLaneCenter(lane, 1);
  const laneColor = LANE_COLORS[lane]!;
  hitGhosts.push({ lane, born: now, color: laneColor });
  if (hitGhosts.length > 16) hitGhosts = hitGhosts.slice(-16);
  rings.push({ lane, born: now, color: laneColor });
  if (rings.length > 14) rings = rings.slice(-14);
  // Efek kena dibuat ringkas: satu cincin, kilatan kecil, api pendek.
  const baseR = Math.max(46, Math.min(c.laneW * 0.62, 68));
  shockwaves.push({ x: c.x, y: c.y, born: now, color: laneColor, maxR: baseR * (big ? 1.5 : 1.2), delay: 0 });
  if (shockwaves.length > 24) shockwaves = shockwaves.slice(-24);
  flashes.push({ x: c.x, y: c.y, born: now, color: laneColor, maxR: baseR * (milestone ? 1.4 : 1.1) });
  if (flashes.length > 12) flashes = flashes.slice(-12);
  spawnFlames(c.x, c.y - 4, big ? 7 : 5, 30, 110, 7, starActive, laneColor);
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

// ---------- Star Power / Solo / Encore / Firework ----------
function showBanner(text: string, kind: "star" | "solo" | "encore" | "bonus"): void {
  bannerEl.textContent = text;
  bannerEl.className = kind;
  void bannerEl.offsetWidth; // restart animasi banner
  bannerEl.classList.add("show");
}
function spawnStarConfetti(count: number, colors: string[]): void {
  count = Math.ceil(count / 4);
  const now = performance.now();
  const top = getHighwayBounds(0.3);
  for (let i = 0; i < count; i++) {
    particles.push({
      x: top.left + Math.random() * top.width,
      y: top.y + Math.random() * H * 0.3,
      vx: (Math.random() - 0.5) * 110,
      vy: 20 + Math.random() * 150,
      born: now, life: 800 + Math.random() * 700,
      r: 5 + Math.random() * 10,
      color: colors[Math.floor(Math.random() * colors.length)]!,
      kind: "star", rot: Math.random() * Math.PI, vr: (Math.random() - 0.5) * 12,
    });
  }
  if (particles.length > 520) particles = particles.slice(-520);
}
function gainStar(amount: number): void {
  if (starActive) return; // meter tidak ngisi selama Star Power aktif
  const before = starMeter;
  starMeter = Math.min(100, starMeter + amount);
  if (before < 50 && starMeter >= 50 && !starReadyShown) {
    starReadyShown = true;
    showBanner("⭐ STAR POWER SIAP! [Space]", "star");
    spawnStarConfetti(22, ["#57c8ff", "#bfe9ff", "#ffffff"]);
  }
  updateHud();
}
function activateStarPower(): void {
  if (phase !== "playing" || starActive) return;
  if (starMeter < 50) {
    setJudge(`⭐ STAR POWER ${Math.floor(starMeter)}% — belum siap`, "#57c8ff");
    return;
  }
  starActive = true;
  starReadyShown = false;
  starActivations++;
  guitaristStrumAt = performance.now();
  showBanner("⭐ STAR POWER! SKOR ×2 ⭐", "star");
  spawnStarConfetti(46, ["#57c8ff", "#2e9bff", "#bfe9ff", "#ffffff"]);
  for (let lane = 0; lane < LANES; lane++) {
    const c = getLaneCenter(lane, 1);
    spawnFlames(c.x, c.y - 6, 20, 44, 330, 13, true);
    shockwaves.push({ x: c.x, y: c.y, born: performance.now(), color: "#57c8ff", maxR: 150, delay: lane * 45 });
  }
  kickShake(3.4);
  updateHud();
}
// Tandai note frasa Star Power + bagian SOLO + titik ENCORE dari chart
// lagu ini sendiri. Frasa bintang: 6 note biru tiap ~45 note.
// Solo: jendela terpadat di tengah lagu. Encore: 15% terakhir.
function markSpecialNotes(): void {
  for (const n of notes) { n.star = false; n.solo = false; }
  if (notes.length >= 30) {
    for (let start = 12; start < notes.length; start += 45) {
      for (let i = start; i < Math.min(start + 6, notes.length); i++) notes[i]!.star = true;
    }
  }
  soloStart = -1; soloEnd = -1; soloTotal = 0;
  if (soloState !== "active" && soloState !== "done") soloState = "none";
  if (songDuration > 35 && notes.length >= 40) {
    const winLen = Math.max(8, Math.min(16, songDuration * 0.18));
    let bestStart = -1;
    let bestCount = 0;
    for (const n of notes) {
      const t0 = noteTime(n);
      if (t0 < songDuration * 0.2 || t0 > songDuration * 0.72) continue;
      let count = 0;
      for (const m of notes) {
        const tm = noteTime(m);
        if (tm >= t0 && tm < t0 + winLen) count++;
        if (tm >= t0 + winLen) break;
      }
      if (count > bestCount) { bestCount = count; bestStart = t0; }
    }
    if (bestStart >= 0 && bestCount >= 12) {
      soloStart = bestStart;
      soloEnd = bestStart + winLen;
      soloTotal = bestCount;
      if (soloState === "none") soloState = "waiting";
      for (const n of notes) {
        const tm = noteTime(n);
        if (tm >= soloStart && tm < soloEnd) n.solo = true;
      }
    }
  }
  encoreStart = songDuration > 30
    ? songDuration - Math.max(8, Math.min(20, songDuration * 0.15))
    : -1;
}
function spawnFirework(big = false): void {
  const colors = ["#ffd76a", "#57c8ff", "#ff5e3a", "#37e08b", "#ff8ce8", "#ffffff"];
  const side = Math.random() < 0.5 ? 0.06 + Math.random() * 0.24 : 0.7 + Math.random() * 0.24;
  fireworks.push({
    x: W * side,
    y: H + 12,
    vx: (Math.random() - 0.5) * 60,
    vy: -(H * (1.02 + Math.random() * 0.34)) / (big ? 1.12 : 1),
    born: performance.now(),
    life: 680 + Math.random() * 300,
    color: colors[Math.floor(Math.random() * colors.length)]!,
  });
  if (fireworks.length > 14) fireworks = fireworks.slice(-14);
}
function explodeFirework(f: Firework, now: number): void {
  const age = (now - f.born) / 1000;
  const x = f.x + f.vx * age;
  const y = f.y + f.vy * age + 190 * age * age;
  for (let i = 0; i < 62; i++) {
    const a = (i / 62) * Math.PI * 2 + Math.random() * 0.12;
    const sp = 90 + Math.random() * 240;
    particles.push({
      x, y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp,
      born: now, life: 1050 + Math.random() * 750,
      r: 2.2 + Math.random() * 3,
      color: Math.random() < 0.25 ? "#ffffff" : f.color,
      kind: Math.random() < 0.3 ? "star" : "spark",
      rot: a, vr: (Math.random() - 0.5) * 10,
    });
  }
  flashes.push({ x, y, born: now, color: f.color, maxR: 130 });
  if (particles.length > 620) particles = particles.slice(-620);
}
function enterScreen(el: HTMLElement): void {
  el.classList.remove("enter");
  void el.offsetWidth; // restart animasi masuk
  el.classList.add("enter");
}
let lastSource: "demo" | "file" | "youtube" | "enchor" = "demo";
let fileBuffer: AudioBuffer | null = null;
let fileName = "";

// ---------- Audio ----------
let actx: AudioContext | null = null;
let master: GainNode | null = null;
let startAt = 0; // actx time saat lagu t=0
let pauseOffset = 0;
let countdownTimer: number | null = null;
let holdGraceUntil = -1; // sesudah resume, hold tidak putus walau jari sempat lepas saat jeda
let bufferSource: AudioBufferSourceNode | null = null;
let demoTimer: number | null = null;
let demoEvents: Array<{ time: number; play: (t: number) => void }> = [];
let demoNext = 0;

function ensureAudio(): AudioContext {
  if (!actx) {
    actx = new AudioContext({ latencyHint: "interactive" });
    master = actx.createGain();
    master.gain.value = 0.9;
    const comp = actx.createDynamicsCompressor();
    master.connect(comp).connect(actx.destination);
    migrateSyncOffsetForAutoLatency();
    refreshLatencyInfo();
  }
  if (actx.state === "suspended") void actx.resume();
  return actx;
}

// Latency keluar audio (detik): jeda dari actx.currentTime sampai
// bunyi beneran keluar speaker/headphone. Dulu ini TIDAK dikoreksi:
// note sampai garis + judgement jalan duluan, bunyinya belakangan,
// jadi pencetan yang pas di telinga terasa telat di judgement.
// outputLatency = total estimasi browser; fallback baseLatency.
function audioOutputLatencySec(): number {
  if (!actx) return 0;
  const out = actx.outputLatency || 0;
  const base = actx.baseLatency || 0;
  const v = out > 0 ? out : base;
  return Math.max(0, Math.min(0.5, v));
}
let lastInputAgeMs = -1; // umur timestamp pencetan terakhir pas diproses
let lastHitErrorMs: number | null = null; // selisih pencet vs note (+ telat)
const hitErrorHistory: number[] = []; // 20 hit terakhir buat median diagnosis
// Jeda tampil layar: frame yang digambar sekarang baru kelihatan di
// vsync berikutnya (~16,7 ms di 60 Hz, ~6,9 ms di 144 Hz). Dulu note
// digambar di posisi songTime saat draw, jadi pas kelihatan di mata
// posisinya sudah telat satu frame dari bunyi+judgement. Di Expert
// (scroll 0,90 dtk, papan ~900 px) satu frame 60 Hz = ~23 px lewat
// garis receptor — persis rasa "pas nyampe note-nya delay". Visual
// sekarang digambar sejauh satu interval frame ke depan; judgement
// dan miss tetap memakai songTime asli, tidak digeser.
let frameIntervalMs = 16.7;
let lastFrameStampMs = -1;
function visualLeadMs(): number {
  return phase === "playing" ? Math.min(25, frameIntervalMs) : 0;
}
function visualSongTime(): number {
  return songTime() + visualLeadMs() / 1000;
}
const PAD_POLL_MS = 4;
function latencyInfoText(): string {
  const audioMs = actx ? Math.round(audioOutputLatencySec() * 1000) : null;
  const parts = [
    audioMs === null
      ? "latency audio dikoreksi otomatis pas lagu mulai"
      : `audio keluar ~${audioMs} ms (sudah dikoreksi otomatis)`,
    `stick dibaca tiap ~${PAD_POLL_MS} ms di luar render`,
    `layar ~${Math.round(visualLeadMs())} ms (satu frame) dikompensasi di visual note`,
    `offset kalibrasi ${syncOffsetMs > 0 ? "+" : ""}${syncOffsetMs} ms` +
      (Math.abs(syncOffsetMs) > 120 ? " (BESAR — tidak wajar, kalibrasi ulang disarankan)" : ""),
  ];
  if (lastInputAgeMs >= 0) parts.push(`pencetan terakhir masuk ${Math.round(lastInputAgeMs)} ms sesudah ditekan`);
  if (lastHitErrorMs !== null) {
    parts.push(`hit terakhir ${lastHitErrorMs >= 0 ? "+" : ""}${Math.round(lastHitErrorMs)} ms dari garis`);
  }
  if (hitErrorHistory.length >= 5) {
    const sorted = [...hitErrorHistory].sort((a, b) => a - b);
    const med = sorted[Math.floor(sorted.length / 2)]!;
    parts.push(`median ${hitErrorHistory.length} hit terakhir ${med >= 0 ? "+" : ""}${Math.round(med)} ms (${med >= 0 ? "cenderung telat" : "cenderung kecepetan"})`);
  }
  return `⏱ Delay terukur: ${parts.join(" · ")}.`;
}
function refreshLatencyInfo(): void {
  const el = document.getElementById("latencyInfo");
  if (el) el.textContent = latencyInfoText();
  const pauseEl = document.getElementById("pauseLatencyInfo");
  if (pauseEl) pauseEl.textContent = latencyInfoText();
}
// Offset lama (hasil kalibrasi versi sebelumnya) sudah termasuk
// latency audio. Sekarang latency itu dikoreksi otomatis, jadi
// offset tersimpan dikurangi sekali sebesar latency audio supaya
// totalnya tidak dobel. Mapping stick tidak disentuh sama sekali.
const LATENCY_MIGRATION_KEY = "kebut-hero-auto-latency-v2";
function migrateSyncOffsetForAutoLatency(): void {
  try {
    if (localStorage.getItem(LATENCY_MIGRATION_KEY)) return;
    localStorage.setItem(LATENCY_MIGRATION_KEY, "1");
    if (syncOffsetMs !== 0) {
      const audioMs = Math.round(audioOutputLatencySec() * 1000 / 5) * 5;
      if (audioMs > 0) setSyncOffsetMs(syncOffsetMs - audioMs);
    }
  } catch { /* storage tidak tersedia */ }
}

// Waktu lagu yang DIDENGAR pemain sekarang (bukan waktu render
// audio): semua visual note, miss, dan judgement membaca jam ini,
// jadi garis pukul nempel ke bunyi yang keluar.
function songTime(): number {
  if (!actx) return 0;
  if (phase === "paused" || phase === "countdown") return pauseOffset;
  return actx.currentTime - startAt - audioOutputLatencySec();
}
// Waktu lagu pada saat tombol BENERAN ditekan (timestamp event
// keyboard/pointer atau pad.timestamp stick), bukan saat frame
// render berikutnya memprosesnya. Inilah yang dipakai judgement.
function songTimeAt(eventPerfMs: number): number {
  if (phase === "paused" || phase === "countdown") return pauseOffset;
  const ageSec = Math.max(0, Math.min(0.35, (performance.now() - eventPerfMs) / 1000));
  lastInputAgeMs = ageSec * 1000;
  return songTime() - ageSec;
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
  let holdUntil = -1; // selama nada panjang bunyi, tidak ada note baru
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
      // Lead + chart: riff pentatonik, chart mengikuti nada lead.
      // Nada yang lagi ditahan (hold) tidak ditimpa note baru — sama
      // seperti chart lagu asli: panjang ya panjang, pendek ya bulet.
      const playLead = t >= holdUntil && rand() < density * intensity;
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
        // Nada tinggi jauh lebih sering ditahan panjang (kayak lead
        // gitar beneran); nada rendah/ritme kebanyakan bulet pendek.
        // Durasi bunyi lead = durasi hold chart, persis.
        const isHold = rand() < (lane >= 3 ? 0.3 : lane === 2 ? 0.14 : 0.06);
        const hold = isHold ? BEAT * (1 + Math.floor(rand() * 2)) : 0;
        if (hold > 0) holdUntil = t + hold;
        demoEvents.push({ time: t, play: (at) => leadNote(at, freq, hold > 0 ? hold : BEAT * 0.45) });
        chart.push({ time: t, lane, hold, hit: false, missed: false, holding: false, holdDone: false });
        // Chord note dobel di aksen (medium/hard); kalau note utama
        // panjang, pasangan chord-nya ikut panjang.
        if (difficulty !== "easy" && step % 4 === 0 && rand() < (difficulty === "brutal" ? 0.85 : difficulty === "expert" ? 0.7 : difficulty === "hard" ? 0.55 : 0.4)) {
          const lane2 = (lane + 2 + Math.floor(rand() * 2)) % LANES;
          if (lane2 !== lane) {
            chart.push({ time: t, lane: lane2, hold, hit: false, missed: false, holding: false, holdDone: false });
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
  normal: { label: "Normal", thresholdK: 1.45, floorPct: 0.70, globalGap: 0.14, laneGap: 0.20, chordProb: 0.35 },
  brutal: { label: "Brutal", thresholdK: 1.20, floorPct: 0.55, globalGap: 0.09, laneGap: 0.13, chordProb: 0.55 },
};
let density: Density = "normal";
// Kepadatan bukan pilihan terpisah lagi: auto-chart YouTube mengikuti
// kesulitan (Easy=Santai, Medium/Hard=Normal, Expert/Brutal=Brutal).
// Chart Enchor mengikuti varian kesulitannya sendiri.
function syncDensityFromDifficulty(): void {
  density = difficulty === "easy" ? "santai"
    : difficulty === "expert" || difficulty === "brutal" ? "brutal" : "normal";
}
let analyzedRaw: RawNote[] = [];
let lastAnalysisDebug: unknown = null; // hook tes: kandidat chart terakhir
let lastGridShiftMs = 0; // hook tes: geseran fase grid terakhir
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
// Indeks note pertama dengan noteTime >= t (notes selalu urut waktu).
// Dulu attemptLaneHit/updateGameplay/draw menyapu SEMUA note dari awal
// lagu tiap pencetan/frame — di Expert lagu panjang itu ribuan note
// per frame, beban yang tidak perlu di jalur paling sensitif.
function noteLowerBound(t: number): number {
  let lo = 0, hi = notes.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (noteTime(notes[mid]!) < t) lo = mid + 1; else hi = mid;
  }
  return lo;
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
  // Timestamp frame = TENGAH jendela FFT, bukan awalnya. Spectral flux
  // memuncak saat bunyi serangan berada di sekitar tengah jendela Hann
  // (di situlah bobot jendela maksimum), jadi mencatat waktu frame di
  // awal jendela membuat semua onset + beat grid sistematis lebih awal
  // sebesar setengah jendela (~23 ms) sebelum snap bahkan dimulai.
  const frameCenterSec = (FFT / 2) / sr;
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
  // Ambang LOKAL buat bagian sepi: floor global (persentil seluruh lagu)
  // + gerbang energi maxLogE global membuat intro/verse pelan kalah dari
  // reff keras — petikan bersih teng-tung di verse tidak pernah lolos.
  // Floor efektif turun mengikuti rata-rata lokal (dibatasi bawah 35%
  // floor global supaya noise di bagian hening tetap tertolak), dan
  // gerbang energi memakai maksimum lokal ±2,5 dtk dengan lantai absolut
  // maxLogE-3,6.
  const floorEff = (f: number): number =>
    Math.min(floor, Math.max(floor * 0.35, localMean(f) * 1.05));
  const localMaxLogE = new Float32Array(frames);
  {
    const w = Math.max(16, Math.round(2.5 / hopSec));
    for (let f = 0; f < frames; f++) {
      let m = -Infinity;
      const lo = Math.max(0, f - w), hi = Math.min(frames - 1, f + w);
      for (let g = lo; g <= hi; g++) if (totalLogE[g]! > m) m = totalLogE[g]!;
      localMaxLogE[f] = m;
    }
  }

  // Pass 1: kumpulkan kandidat onset + skor posisi spektral kontinu.
  interface Cand { t: number; pos: number; midi: number; conf: number; hold: number; strong: boolean; pitchChange: boolean; dom: number; second: number; fb: number; fm: number; fh: number; sc: number; sr: number; slot?: number }
  const cands: Cand[] = [];
  let lastCandAt = -9;
  let lastCandMidi = -1;
  for (let f = 2; f < frames - 2; f++) {
    let t = f * hopSec + frameCenterSec;
    if (t < 0.35 || t > buf.duration - 0.4) continue;
    // Frame serangan energinya masih rendah (jendela FFT baru kena
    // awal bunyi) padahal flux-nya paling besar — gerbang energi
    // harus lihat 2 frame berikutnya juga, kalau tidak nada yang
    // masuk dari sepi (termasuk nada tinggi panjang) hilang.
    if (Math.max(totalLogE[f]!, totalLogE[f + 1]!, totalLogE[f + 2]!) < Math.max(localMaxLogE[f]! - 2.2, maxLogE - 3.6)) continue;
    const sc = score[f]!;
    const isOnset = sc >= floorEff(f) && sc >= localMean(f) * cfg.thresholdK + 0.02 &&
      sc >= score[f - 1]! && sc >= score[f + 1]! && sc >= score[f - 2]! && sc >= score[f + 2]!;
    // Riff legato/hammer-on: nada berubah jelas tanpa serangan baru.
    // Kalau pitch stabil bergeser >=3 semitone dari note terakhir dan
    // band gitarnya kuat, itu note riff juga — bukan cuma beat.
    const midiNow = pitchMidi[f]!;
    // Lompatan persis 1 oktaf itu tracker-nya yang pindah harmonik,
    // bukan nada baru — jangan dihitung ganti nada.
    const midiDiff = lastCandMidi > 0 && midiNow > 0 ? Math.abs(midiNow - lastCandMidi) : 0;
    const octaveFlip = Math.abs(midiDiff - 12) < 1.5 || Math.abs(midiDiff - 24) < 1.5;
    const isPitchChange = !isOnset && lastCandMidi > 0 && midiNow > 0 &&
      midiDiff >= 3 && !octaveFlip && pitchConf[f]! > 0.35 &&
      Math.abs(pitchMidi[f + 1]! - midiNow) < 1.2 &&
      Math.abs(pitchMidi[f + 2]! - midiNow) < 1.2 &&
      flux[1]![f]! > 0.015 && sc >= floorEff(f) * 0.45;
    if (!isOnset && !isPitchChange) continue;
    // Waktu onset sub-hop: puncak flux terkuantisasi hop 23 ms, padahal
    // serangan aslinya bisa di antara dua frame. Interpolasi parabolik
    // skor flux di sekitar puncak menggeser waktu kandidat maksimal
    // setengah hop ke posisi serangan sebenarnya — note berjangkar ke
    // onset ini, jadi ketepatannya menentukan ketepatan chart.
    if (isOnset) {
      const s0 = score[f - 1]!, s1 = score[f]!, s2 = score[f + 1]!;
      const sDenom = s0 - 2 * s1 + s2;
      if (sDenom !== 0) {
        const shift = Math.max(-0.5, Math.min(0.5, 0.5 * (s0 - s2) / sDenom));
        t += shift * hopSec;
      }
    }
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
    const midiMed = [pitchMidi[f + 2]!, pitchMidi[f + 3]!, pitchMidi[f + 4]!]
      .filter((m) => m > 0).sort((a, b) => a - b)[1] ?? midiNow;
    const conf = Math.max(pitchConf[f]!, pitchConf[f + 1]!);
    const pitchPos = Math.max(0, Math.min(4, (midiMed - 47) / (73 - 47) * 4));
    const pitchWeight = midiMed > 0 ? Math.min(0.96, 0.6 + conf * 0.5) * (fm >= fb ? 1 : 0.72) : 0;
    const riffPos = pos * (1 - pitchWeight) + pitchPos * pitchWeight;
    // ---------- Sustain: nada ini beneran bertahan berapa lama? ----------
    // Dulu hold cuma dicek di satu titik (+0,5 dtk) dan batal kalau ada
    // onset lain di tengah — di lagu rock drum selalu bunyi, jadi nada
    // tinggi yang ditahan panjang malah jadi bulet. Sekarang nadanya
    // dilacak frame demi frame: pitch harus tetap (boleh geser oktaf
    // karena tracker pindah harmonik, boleh vibrato/bend tipis) dan
    // energi band gitarnya tidak runtuh. Drum yang lewat cuma bikin
    // 1-4 frame kotor, ditoleransi. Durasi hold = durasi bunyi aslinya
    // (dipotong nanti kalau nada berikutnya masuk), bukan angka tetap.
    // Nada pendek yang energinya langsung jatuh tetap bulet.
    let hold = 0;
    // Gerbang melodi dilonggarkan buat piano/vokal: nada piano rendah
    // flux bass-nya besar (fm kalah dari fb) dan vokal di mix rapat
    // keyakinan pitch-nya lebih rendah dari gitar distorsi.
    const melodic = midiMed > 0 && conf > 0.12 && fm >= fb * 0.3;
    if (melodic) {
      const refE = Math.max(logE[1]![f]!, logE[1]![f + 1]!, logE[1]![Math.min(frames - 1, f + 2)]!);
      const maxFrames = Math.min(frames - 1, f + Math.round(3.2 / hopSec));
      let lastGood = f;
      let dirtyPitch = 0;
      let dirtyNoise = 0;
      let dirtyEnergy = 0;
      for (let g = f + 2; g <= maxFrames; g++) {
        const m = pitchMidi[g]!;
        let pitchGood = false;
        if (m > 0 && pitchConf[g]! > 0.08) {
          const d = Math.abs(m - midiMed);
          const dClass = Math.min(d, Math.abs(d - 12), Math.abs(d - 24));
          // Vibrato/slide vokal + arpeggio piano yang lewat bikin
          // tracker sesaat pindah nada: toleransi 1,35 semitone.
          pitchGood = dClass < 1.15;
        }
        // Energi boleh meluruh jauh (piano: amplitudo tinggal ~19%
        // serangan awal masih bunyi jelas; log10 energi -1,45).
        // Batas lama -1,05 memotong ekor piano di ~30% amplitudo.
        const energyGood = logE[1]![g]! > refE - 1.25 && logE[1]![g]! > maxLogE - 3.1;
        if (pitchGood && energyGood) { lastGood = g; dirtyPitch = 0; dirtyNoise = 0; dirtyEnergy = 0; }
        else if (!energyGood) { if (++dirtyEnergy > 3) break; }
        // Pitch kotor DENGAN keyakinan tinggi = nada lain beneran
        // bunyi (riff pendek berikutnya): toleransi ~116 ms saja,
        // hold tidak rakus menelan teng-tung. Pitch kotor keyakinan
        // rendah = noise drum lewat di atas nada panjang: toleransi
        // ~232 ms, snare tidak memutus hold.
        else if (pitchConf[g]! > 0.25) { if (++dirtyPitch > 5) break; }
        else if (++dirtyNoise > 10) break;
      }
      const dur = (lastGood - f) * hopSec;
      // Ambang hold 0,45 dtk: petikan pendek beruntun energinya
      // disambung petikan berikutnya sehingga sustain terbaca
      // 0,3-0,44 dtk dan berubah jadi hold yang menelan teng-tung
      // sesudahnya. Nada panjang beneran bertahan jauh di atas ini.
      if (dur >= 0.45) hold = Math.min(dur, 3.2);
    } else if (domBand === 1 && fm > fb && fm > fh) {
      // Power chord tanpa pitch jelas: energi mid bertahan lama dan
      // tidak ada serangan mid baru yang keras = chord ditahan.
      const refE = Math.max(logE[1]![f]!, logE[1]![f + 1]!);
      const maxFrames = Math.min(frames - 1, f + Math.round(2.4 / hopSec));
      let lastGood = f;
      let dirty = 0;
      for (let g = f + 2; g <= maxFrames; g++) {
        const energyGood = logE[1]![g]! > refE - 0.8 && flux[1]![g]! < 0.16;
        if (energyGood) { lastGood = g; dirty = 0; }
        else if (++dirty > 3) break;
      }
      const dur = (lastGood - f) * hopSec;
      if (dur >= 0.45) hold = Math.min(dur, 2.4);
    }
    const second = [fb, fm, fh].sort((a, b) => b - a)[1]!;
    cands.push({ t, pos: riffPos, midi: midiMed, conf, hold, strong: sc > floorEff(f) * 2.2, pitchChange: isPitchChange, dom, second, fb, fm, fh, sc, sr: sc / Math.max(floorEff(f), 1e-9) });
    lastCandAt = t;
    if (midiMed > 0) lastCandMidi = midiMed;
  }
  lastAnalysisDebug = cands.map((c) => ({
    t: +c.t.toFixed(3), midi: +c.midi.toFixed(1), conf: +c.conf.toFixed(2),
    hold: +c.hold.toFixed(2), fb: +c.fb.toFixed(3), fm: +c.fm.toFixed(3),
    fh: +c.fh.toFixed(3), sc: +c.sc.toFixed(3), pc: c.pitchChange,
  }));
  // ---------- Hold tidak ditimpa note lain ----------
  // Selama nada panjang bunyi, kandidat di tengahnya kebanyakan drum
  // (kick/snare/hat) — itu dibuang, pemain lagi nahan tombol. Yang
  // boleh memotong hold cuma nada melodi berikutnya beneran: pitch
  // berubah jelas, atau serangan ulang nada yang sama (riff berulang
  // cepat berarti nadanya memang pendek-pendek, hold-nya dibatalkan).
  {
    const keptCands: Cand[] = [];
    for (const c of cands) {
      const prev = keptCands[keptCands.length - 1];
      if (prev && prev.hold > 0 && c.t > prev.t + 0.05 && c.t < prev.t + prev.hold - 0.06) {
        const diff = prev.midi > 0 && c.midi > 0 ? Math.abs(c.midi - prev.midi) : -1;
        const diffClass = diff < 0 ? -1 : Math.min(diff, Math.abs(diff - 12), Math.abs(diff - 24));
        const nextMelody = c.pitchChange ||
          (diffClass >= 1.8 && c.fm >= c.fb && c.fm >= c.fh * 0.75 && c.conf > 0.30) ||
          // Serangan ulang nada sama / naik setengah nada: pitch-nya
          // yakin dan band gitar yang menghantam — bukan snare (pitch
          // snare acak, keyakinannya rendah).
          (diffClass >= 0 && diffClass < 1.8 && c.conf > 0.28 &&
            c.fm > Math.max(0.08, c.dom * 0.03) && c.sr > 1);
        // Hold panjang (>=0,6 dtk, nada vokal/piano beneran) tidak
        // dipotong kandidat JAUH lebih lemah di tengahnya — arpeggio
        // piano pelan tiap 0,375 dtk dulu memotong semua hold jadi
        // ~0,37 dtk. Tapi serangan teng-tung yang volumenya sebanding
        // dengan serangan hold-nya sendiri adalah nada berikutnya
        // beneran: itu memotong hold, bukan termakan hold.
        if (prev.hold >= 0.6 && c.sc < prev.sc * 0.32 && !c.strong) continue;
        if (!nextMelody) continue; // drum lewat: hold lanjut terus
        prev.hold = c.t - prev.t;
        if (prev.hold < 0.30) prev.hold = 0; // ternyata pendek: bulet
      }
      keptCands.push(c);
    }
    cands.length = 0;
    cands.push(...keptCands);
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
      // Interpolasi parabolik puncak envelope: waktu beat sub-hop,
      // tidak terkuantisasi kasar ke kelipatan hop 23 ms.
      const e0 = envS[Math.max(0, bf - 1)]!, e1 = envS[bf]!, e2 = envS[Math.min(frames - 1, bf + 1)]!;
      const eDenom = e0 - 2 * e1 + e2;
      const eShift = eDenom !== 0 ? Math.max(-1, Math.min(1, 0.5 * (e0 - e2) / eDenom)) : 0;
      const bt = (bf + eShift) * hopSec + frameCenterSec;
      if (!beats.length || bt - beats[beats.length - 1]! > period * hopSec * 0.6) beats.push(bt);
    }
    // Haluskan jitter beat DP: langkah DP terkuantisasi hop 23 ms dan
    // puncak envelope bergeser antar-beat, jadi jarak antar-beat hasil
    // DP bergetar ±30 ms dari tempo sebenarnya. Snap ke grid bergetar
    // itu menarik note maju-mundur dari bunyinya. Fit linear lokal
    // (jendela 9 beat) membuang jitter sambil tetap mengikuti drift
    // tempo lagu asli yang berubah pelan.
    if (beats.length >= 5) {
      const src = [...beats];
      const halfWin = 4;
      for (let i = 0; i < src.length; i++) {
        const lo = Math.max(0, i - halfWin);
        const hi = Math.min(src.length - 1, i + halfWin);
        let sx = 0, sy = 0, sxx = 0, sxy = 0;
        const cnt = hi - lo + 1;
        for (let j = lo; j <= hi; j++) { sx += j; sy += src[j]!; sxx += j * j; sxy += j * src[j]!; }
        const denom = cnt * sxx - sx * sx;
        if (denom !== 0) {
          const slope = (cnt * sxy - sx * sy) / denom;
          const intercept = (sy - slope * sx) / cnt;
          beats[i] = intercept + slope * i;
        }
      }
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
    const periodSec = period * hopSec;
    // Penyelarasan fase grid ke onset asli: envelope drum (bass/high,
    // serangan perkusif yang meluruh cepat) memuncak di frame yang
    // lebih awal daripada onset melodi, jadi fase beat hasil DP bisa
    // sistematis ~30 ms lebih awal dari bunyi yang didengar, dan snap
    // menarik semua note ikut awal. Geser seluruh grid sebesar median
    // selisih kandidat kuat ke titik subdivisi terdekatnya, dibatasi
    // setengah subdivisi supaya grid tidak lompat ke ketukan sebelah.
    if (beats.length > 4 && cands.length > 8) {
      const subdivDur0 = periodSec / subdiv;
      const offsetsAll: number[] = [];
      const offsetsOnBeat: number[] = [];
      for (const c of cands) {
        // Hanya kandidat band mid (melodi/gitar): onset perkusif
        // bass/high flux-nya memuncak lebih awal dari bunyinya dan
        // justru merekalah yang menarik fase grid ke awal.
        if (c.fm < c.fb || c.fm < c.fh) continue;
        if (!c.strong && c.sr < 1.7) continue;
        const ph = beatPhaseOf(beats, c.t, periodSec);
        const snapT = timeOfPhase(beats, Math.round(ph * subdiv) / subdiv, periodSec);
        const off = c.t - snapT;
        if (Math.abs(off) > subdivDur0 * 0.5) continue;
        offsetsAll.push(off);
        // Fase grid hanya dari kandidat ON-BEAT: onset offbeat di lagu
        // swing/shuffle memang sengaja terlambat dari slot lurusnya,
        // median semua kandidat menarik fase grid ikut terlambat dan
        // note on-beat jadi mendarat sesudah bunyinya.
        const subIdx0 = ((Math.round(ph * subdiv) % subdiv) + subdiv) % subdiv;
        if (subIdx0 === 0) offsetsOnBeat.push(off);
      }
      const offsets = offsetsOnBeat.length >= 8 ? offsetsOnBeat : offsetsAll;
      if (offsets.length >= 8) {
        offsets.sort((a, b) => a - b);
        const med = offsets[Math.floor(offsets.length / 2)]!;
        const shift = Math.max(-subdivDur0 / 2, Math.min(subdivDur0 / 2, med));
        lastGridShiftMs = Math.round(shift * 1000);
        if (Math.abs(shift) > 0.004) {
          for (let i = 0; i < beats.length; i++) beats[i] = beats[i]! + shift;
        }
      }
    }
    songBeat = { bpm, beats, subdiv };
    // Snap + saring off-grid + aksen: note di beat boleh lemah, note
    // 16th ganjil harus aksen beneran (drum/riff keras), sisanya buang.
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
      // Petikan melodi 16th (teng-tung offbeat) band gitarnya dominan
      // dan pitch-nya jelas: itu ketukan lagu beneran, jangan dibuang
      // ambang aksen floor*1.7 yang dibuat buat menolak noise drum.
      const melodicCand = c.fm >= c.fb && c.fm >= c.fh * 0.75 && c.conf > 0.22;
      // Kandidat drum murni (band gitar kalah, pitch tidak jelas) tanpa
      // aksen bass di beat adalah note palsu: wajib sangat kuat.
      if (!melodicCand && !drumAccent && c.sr < 1.5) continue;
      // Kandidat hi-hat murni (flux cuma band high) bukan note gitar.
      if (c.fm < c.dom * 0.05 && c.fb < c.dom * 0.2 && c.sr < 3.2) continue;
      if (!onBeat && !onHalf && density === "normal" && !drumAccent &&
          c.sr < (melodicCand ? 1.05 : 1.7)) continue;
      if (!onBeat && density === "santai" && c.sr < 1.25 && !drumAccent) continue;
      // Note BERJANGKAR ke onset aslinya, bukan dipaksa ke slot grid.
      // Snap penuh lama (c.t = snapT) menarik serangan gitar yang
      // menyimpang manusiawi ±20-40 ms dari grid kaku, swing, atau
      // tempo drift ke posisi grid yang salah — chart terasa tidak
      // pas walau deteksi onsetnya benar. Sekarang grid hanya menarik
      // sebagian: bobot grid turun saat onsetnya yakin (flux kuat,
      // pitch jelas, band gitar dominan) dan saat jarak ke slot besar
      // (penyimpangan itu memang bunyi aslinya, bukan noise). Onset
      // lemah yang dekat slot tetap dirapikan ke grid.
      const onsetConf = Math.max(0.25, Math.min(0.95,
        0.30 + 0.18 * Math.log2(Math.max(1, c.sc / Math.max(floor, 1e-9))) +
        0.35 * c.conf + (c.fm >= c.fb && c.fm >= c.fh ? 0.12 : 0) -
        (c.pitchChange ? 0.10 : 0)));
      let gridWeight = (1 - onsetConf) * Math.exp(-dist / 0.04);
      // Sangat dekat slot (<12 ms): rapikan hampir penuh, selisih yang
      // ditimbulkan paling besar beberapa ms dan chart terbaca bersih.
      if (dist <= 0.012) gridWeight = Math.max(gridWeight, 0.7 * (1 - dist / 0.012));
      const origT = c.t;
      const origHold = c.hold;
      c.slot = gridPh;
      c.t = Math.max(0.05, origT + (snapT - origT) * gridWeight);
      if (c.hold > 0) {
        // Ekor hold berjangkar ke akhir bunyi aslinya juga, ditarik
        // ringan ke grid beat di atasnya: nada panjang berakhir
        // dekat ketukan tanpa dipanjangkan sampai setengah subdivisi.
        const origEnd = origT + origHold;
        const endPh = beatPhaseOf(beats, origEnd, periodSec);
        const gridEnd = Math.ceil(endPh * subdiv - 0.001) / subdiv;
        const gridEndT = timeOfPhase(beats, gridEnd, periodSec);
        const endT = origEnd + Math.max(0, gridEndT - origEnd) * 0.35;
        c.hold = endT - c.t;
        if (c.hold < 0.26) c.hold = 0;
      }
      if (onBeat && drumAccent) c.strong = true;
      snapped.push(c);
    }
    // Dedup waktu snap yang sama: simpan maks 2 kandidat terkuat per titik
    // grid (chord), buang duplikat posisi mirip.
    snapped.sort((a, b) => a.t - b.t || b.sc - a.sc);
    const dedup: Cand[] = [];
    for (const c of snapped) {
      // Waktu note sekarang berjangkar onset (tidak identik per slot),
      // jadi dedup chord memakai slot grid-nya, bukan waktu persis.
      const same = dedup.filter((d) => d.slot === c.slot);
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
    if (cfg.chordProb > 0 && c.strong && c.fb > c.dom * 0.62 && c.fm > c.dom * 0.62 &&
        c.slot !== undefined && Math.abs(c.slot - Math.round(c.slot)) < 0.01) {
      const lane2 = c.dom === c.fb ? 3 : c.dom === c.fh ? 1 : (lane <= 2 ? 4 : 0);
      if (lane2 !== lane && c.t - lastLaneAt[lane2]! >= cfg.laneGap) {
        raw.push({ time: c.t, lane: lane2, hold: c.hold });
        lastLaneAt[lane2] = c.t;
      }
    }
  }
  // Hold menang, note kecil yang nyelip di tengahnya dibuang.
  // Pass kandidat di atas cuma melihat kandidat sebelumnya, lalu snap
  // grid bisa menggeser note masuk ke dalam hold dan chord bisa
  // menggandakan hold — jadi aturan terakhir ditegakkan di sini, di
  // note final: tidak ada note yang MULAI di dalam interval hold,
  // lane mana pun. Pemain lagi nahan tombol; note kecil di
  // pertengahan hold itu yang bikin chart terasa rusak. Chord yang
  // mulai bareng hold (waktu sama) tetap boleh.
  raw.sort((a, b) => a.time - b.time || a.lane - b.lane);
  const kept: RawNote[] = [];
  let holdStart = -Infinity;
  let holdEnd = -Infinity;
  for (const n of raw) {
    if (n.time > holdStart + 0.05 && n.time < holdEnd - 0.02) continue;
    n.hold = Math.min(Math.max(0, n.hold), 4);
    if (n.hold > 0 && n.hold < 0.26) n.hold = 0;
    kept.push(n);
    if (n.hold > 0) {
      // Chord hold mulai bareng: intervalnya gabungan ekor terpanjang.
      if (Math.abs(n.time - holdStart) <= 0.05) holdEnd = Math.max(holdEnd, n.time + n.hold);
      else { holdStart = n.time; holdEnd = n.time + n.hold; }
    }
  }
  // Ekor hold jangan nempel/nabrak note berikutnya: beri napas 50 ms
  // sebelum note sesudah ekor, lane mana pun.
  for (let i = 0; i < kept.length; i++) {
    const n = kept[i]!;
    if (n.hold <= 0) continue;
    for (let j = i + 1; j < kept.length; j++) {
      const m = kept[j]!;
      if (m.time <= n.time + 0.05) continue; // chord bareng
      if (m.time >= n.time + n.hold + 0.05) break;
      n.hold = Math.min(n.hold, m.time - n.time - 0.05);
      break;
    }
    if (n.hold < 0.26) n.hold = 0;
  }
  return cleanRawNotes(kept);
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
  markSpecialNotes();
  refreshSongLabel();
}

function setSongLabel(text: string): void {
  songEl.textContent = text;
  songEl.title = text; // strip vertikal kiri bisa kepotong, hover = teks penuh
}
// Label varian chart yang BENAR-BENAR dimainkan. Brutal memakai
// varian Expert (chart Enchor maksimal Expert) dengan scroll/window
// Brutal. Varian pilihan tidak ada: sebut penggantinya terus terang.
function variantLabel(chart: ImportedChart): string {
  const { key, raw } = pickVariant(chart);
  const wanted = difficulty === "brutal" ? "expert" : difficulty;
  let label = `chart ${key} · ${raw.length} note`;
  if (difficulty === "brutal" && key === "expert") label += " (Brutal)";
  else if (key !== wanted) label += ` (pengganti, varian ${wanted} tidak ada)`;
  return label;
}
function refreshSongLabel(): void {
  const src = importedChart
    ? variantLabel(importedChart)
    : `${songBeat ? Math.round(songBeat.bpm) + " BPM · " : ""}auto-chart ${DIFF[difficulty].label}`;
  setSongLabel(`${songTitle} · ${src} · offset ${syncOffsetMs}ms`);
}

function setSyncOffsetMs(ms: number, announce = false): void {
  syncOffsetMs = Math.max(-500, Math.min(500, Math.round(ms / 5) * 5));
  localStorage.setItem(SYNC_OFFSET_KEY, String(syncOffsetMs));
  ($("offsetSlider") as HTMLInputElement).value = String(syncOffsetMs);
  $("offsetValue").textContent = `${syncOffsetMs > 0 ? "+" : ""}${syncOffsetMs} ms`;
  rebuildFutureNotes();
  if (phase === "playing" && lastSource === "demo") {
    setSongLabel(`🎸 Rock n Roll Demo · ${DEMO_BPM} BPM · offset ${syncOffsetMs}ms`);
  } else if (phase === "playing") {
    refreshSongLabel();
  }
  if (announce) setJudge(`OFFSET ${syncOffsetMs > 0 ? "+" : ""}${syncOffsetMs} ms`, "#ffd76a");
  refreshLatencyInfo();
}

// ---------- Mulai / jeda / selesai ----------
function resetState(): void {
  score = 0; combo = 0; maxCombo = 0; health = 70;
  counts = { perfect: 0, great: 0, good: 0, miss: 0 };
  starMeter = 0; starActive = false; starReadyShown = false; starActivations = 0;
  soloHits = 0; soloBonus = 0; soloPct = -1; soloState = "none";
  encoreActive = false; endFailed = false; fireworks = [];
  judgeText = "";
  for (const n of notes) { n.hit = false; n.missed = false; n.holding = false; n.holdDone = false; }
  updateHud();
}

function startGame(source: "demo" | "file" | "youtube" | "enchor", fromOffset = 0): void {
  ensureAudio();
  stopAudio();
  lastSource = source;
  syncDensityFromDifficulty();
  if (source === "demo") {
    if (fromOffset === 0) {
      const built = buildDemo();
      notes = built.chart;
      songDuration = built.duration;
    }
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
    songTitle = source === "youtube" ? `▶ ${fileName}` : source === "enchor" ? `🎼 ${fileName}` : `🎵 ${fileName}`;
    phase = "playing";
    const ac = ensureAudio();
    bufferSource = ac.createBufferSource();
    bufferSource.buffer = fileBuffer;
    bufferSource.connect(master!);
    startAt = ac.currentTime + 0.06 - fromOffset;
    bufferSource.start(ac.currentTime + 0.06, fromOffset);
  }
  markSpecialNotes();
  lastGameT = songTime();
  bannerEl.classList.remove("show");
  $("pauseOverlay").classList.add("hidden");
  $("countdown").classList.add("hidden");
  menuEl.classList.add("hidden");
  overEl.classList.add("hidden");
  overEl.classList.remove("fireworks");
  hud.style.display = "block";
  enterScreen(hud);
  particles = []; rings = []; flames = []; shockwaves = []; flashes = []; hitGhosts = [];
  shakeAmp = 0;
  comboBurstEl.classList.remove("explode");
  comboBurstEl.textContent = "";
  $("ytControls").classList.toggle("hidden", source === "demo");
  if (source === "demo") {
    setSongLabel(`🎸 Rock n Roll Demo · ${DEMO_BPM} BPM · offset ${syncOffsetMs}ms`);
  } else {
    refreshSongLabel();
  }
}

function pauseGame(): void {
  if (phase === "countdown") { cancelCountdown(); return; }
  if (phase !== "playing") return;
  pauseOffset = songTime();
  phase = "paused";
  refreshLatencyInfo();
  stopAudio();
  $("pauseOverlay").classList.remove("hidden");
  enterScreen($("pauseOverlay"));
  ($("pauseResume") as HTMLElement).focus();
}

function cancelCountdown(): void {
  if (countdownTimer !== null) { window.clearInterval(countdownTimer); countdownTimer = null; }
  $("countdown").classList.add("hidden");
  phase = "paused";
  $("pauseOverlay").classList.remove("hidden");
}

function resumeGame(): void {
  if (phase !== "paused") return;
  // Hitung mundur 3-2-1: audio + chart tetap beku di pauseOffset,
  // pemain bisa siap-siap (termasuk nahan lagi lane hold-nya).
  phase = "countdown";
  $("pauseOverlay").classList.add("hidden");
  const el = $("countdown");
  let n = 3;
  el.textContent = String(n);
  el.classList.remove("hidden");
  el.classList.remove("pop"); void el.offsetWidth; el.classList.add("pop");
  countdownTimer = window.setInterval(() => {
    n--;
    if (n > 0) {
      el.textContent = String(n);
      el.classList.remove("pop"); void el.offsetWidth; el.classList.add("pop");
      return;
    }
    if (countdownTimer !== null) { window.clearInterval(countdownTimer); countdownTimer = null; }
    el.classList.add("hidden");
    holdGraceUntil = pauseOffset + 0.4;
    startGame(lastSource, pauseOffset);
  }, 650);
}

function restartFromPause(): void {
  if (countdownTimer !== null) { window.clearInterval(countdownTimer); countdownTimer = null; }
  $("countdown").classList.add("hidden");
  $("pauseOverlay").classList.add("hidden");
  startGame(lastSource);
}

// Satu layar satu keputusan, ala Guitar Hero II:
// lobi -> pilih lagu -> pilih kesulitan -> PLAY -> hasil -> lobi.
type MenuScreen = "lobby" | "songs" | "playlist" | "diff" | "more" | "load";
let menuScreen: MenuScreen = "lobby";
let diffReturn: "songs" | "playlist" | "more" = "songs";
let loadReturn: MenuScreen = "diff";
function showScreen(name: MenuScreen): void {
  menuScreen = name;
  const ids: Record<MenuScreen, string> = {
    lobby: "screenLobby", songs: "screenSongs", playlist: "screenPlaylist",
    diff: "screenDiff", more: "screenMore", load: "loadPanel",
  };
  for (const [k, id] of Object.entries(ids)) {
    document.getElementById(id)?.classList.toggle("hidden", k !== name);
  }
  enterScreen(menuEl);
}

function quitToMenu(): void {
  if (countdownTimer !== null) { window.clearInterval(countdownTimer); countdownTimer = null; }
  $("countdown").classList.add("hidden");
  $("pauseOverlay").classList.add("hidden");
  phase = "menu";
  stopAudio();
  hud.style.display = "none";
  $("ytControls").classList.add("hidden");
  overEl.classList.add("hidden");
  menuEl.classList.remove("hidden");
  showScreen("lobby");
}

function endGame(failed: boolean): void {
  phase = "over";
  endFailed = failed;
  starActive = false;
  encoreActive = false;
  stopAudio();
  if (!failed) {
    // Firework ending: volley pembuka, lanjut meledak di belakang panel.
    for (let i = 0; i < 5; i++) spawnFirework(true);
    lastFireworkAt = performance.now();
  }
  $("ytControls").classList.add("hidden");
  hud.style.display = "none";
  const total = Math.max(1, counts.perfect + counts.great + counts.good + counts.miss);
  const acc = ((counts.perfect + counts.great * 0.7 + counts.good * 0.4) / total) * 100;
  const grade = failed ? "💀" : acc >= 95 ? "S" : acc >= 88 ? "A" : acc >= 75 ? "B" : acc >= 60 ? "C" : "D";
  const bestKey = `kebut-hero-best-${lastSource}-${difficulty}`;
  const best = Math.max(score, Number(localStorage.getItem(bestKey) ?? 0));
  localStorage.setItem(bestKey, String(best));
  $("overTitle").textContent = failed ? "PENONTON BUBAR!" : `SELESAI! Nilai ${grade}`;
  const statRow = (k: string, v: string) =>
    `<div class="statRow"><span>${k}</span><b>${v}</b></div>`;
  $("overStats").innerHTML =
    `<div class="statScore">${score.toLocaleString("id-ID")}</div>` +
    statRow("Skor terbaik", best.toLocaleString("id-ID")) +
    statRow("Kombo maks", `${maxCombo}x`) +
    statRow("Akurasi", `${acc.toFixed(1)}%`) +
    statRow("Perfect / Great / Good / Miss",
      `${counts.perfect} / ${counts.great} / ${counts.good} / ${counts.miss}`) +
    (soloPct >= 0 ? statRow("🎸 Solo", `${soloPct}%${soloBonus ? ` · bonus +${soloBonus.toLocaleString("id-ID")}` : ""}`) : "") +
    (starActivations ? statRow("⭐ Star Power dipakai", `${starActivations}x`) : "");
  overEl.classList.toggle("fireworks", !failed);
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
  beatGrid: { bpm: number; beats: number[]; subdiv: number } | null;
}
let importedChart: ImportedChart | null = null;
// Penanda muatan lagu: klik lagu baru membatalkan muatan lagu lama
// yang masih jalan, supaya chart/audio lama tidak menimpa lagu baru.
let songLoadSeq = 0;
function beginSongLoad(clearChart = true): number {
  songLoadSeq++;
  if (clearChart) {
    setImportedChart(null);
    $("chartStatus").textContent = "";
    $("clearChart").classList.add("hidden");
    $("enchorStatus").textContent = "";
  }
  return songLoadSeq;
}
function isCurrentLoad(seq: number): boolean { return seq === songLoadSeq; }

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
  if (importedChart) {
    songBeat = importedChart.beatGrid;
  } else {
    statusEl.textContent = `Analisis onset bass/mid/high (auto-chart ${DIFF[difficulty].label})…`;
    // Beri kesempatan UI menggambar status sebelum analisis berat.
    await new Promise((r) => setTimeout(r, 30));
    analyzedRaw = analyzeBuffer(fileBuffer);
    if (!analyzedRaw.length) {
      throw new Error("Tidak ketemu ketukan di audio itu. Coba kepadatan Brutal atau lagu lain.");
    }
  }
}

async function startYouTubeAutoChart(url: string): Promise<void> {
  // Fallback lama: audio YouTube -> auto-chart analisis onset.
  const seq = beginSongLoad();
  statusEl.textContent = "Mode auto-chart: backend lokal mengambil audio YouTube pakai yt-dlp + ffmpeg…";
  const res = await fetch("/api/youtube", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ url }),
  });
  const data = await res.json().catch(() => null) as
    { ok: boolean; title?: string; audioUrl?: string; cached?: boolean; error?: string } | null;
  if (!res.ok || !data?.ok || !data.audioUrl) {
    throw new Error(data?.error || `Backend error (${res.status}). Jalanin pakai npm run dev.`);
  }
  if (!isCurrentLoad(seq)) return;
  const audioRes = await fetch(data.audioUrl);
  if (!audioRes.ok) throw new Error("Gagal mengambil audio dari cache backend.");
  const buf = await audioRes.arrayBuffer();
  if (!isCurrentLoad(seq)) return;
  await decodeAndAnalyze(buf, data.title || "YouTube");
  if (!isCurrentLoad(seq)) return;
  statusEl.textContent = `Mode auto-chart YouTube: ${data.title}`;
  startGame("youtube");
}

async function startYouTubeAudio(): Promise<void> {
  const input = $("ytUrl") as HTMLInputElement;
  if (!parseYouTubeUrl(input.value)) {
    statusEl.textContent = "Link YouTube tidak dikenali. Tempel link video lagu rock-nya (watch/youtu.be/shorts).";
    input.focus();
    return;
  }
  const url = input.value.trim();
  const seq = beginSongLoad();
  const btn = $("ytPlay") as HTMLButtonElement;
  btn.disabled = true;
  $("ytChoices").innerHTML = "";
  try {
    statusEl.textContent = "Membaca judul video, mencari chart Enchor yang cocok persis…";
    const res = await fetch("/api/youtube/auto", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ url }),
    });
    const data = await res.json().catch(() => null) as {
      ok: boolean; mode?: "enchor" | "ambiguous" | "autochart";
      videoTitle?: string; title?: string; audioUrl?: string; cached?: boolean;
      reason?: string; entry?: EnchorResult; candidates?: EnchorResult[];
      error?: string;
    } | null;
    if (!isCurrentLoad(seq)) return;
    if (!res.ok || !data?.ok || !data.mode) {
      throw new Error(data?.error || `Backend error (${res.status}). Jalanin pakai npm run dev.`);
    }
    if (data.mode === "enchor" && data.entry) {
      statusEl.textContent = `Chart Enchor ketemu: "${data.videoTitle}" cocok persis. Pilih kesulitan dulu.`;
      selectSong(data.entry, "more");
      return;
    }
    if (data.mode === "ambiguous" && data.candidates?.length) {
      statusEl.textContent = `${data.reason} Pilih chart-nya, atau pakai auto-chart YouTube:`;
      const box = $("ytChoices");
      for (const c of data.candidates) {
        const b = document.createElement("button");
        b.type = "button";
        b.className = "songPick";
        b.appendChild(songRowContent(c));
        b.addEventListener("click", () => { box.innerHTML = ""; selectSong(c, "more"); });
        box.appendChild(b);
      }
      const b = document.createElement("button");
      b.type = "button";
      b.className = "songPick autoPick";
      b.textContent = "▶ Auto-chart dari audio YouTube saja";
      b.addEventListener("click", () => {
        box.innerHTML = "";
        showDifficultySelection(data.videoTitle || data.title || "Auto-chart YouTube",
          ["easy", "medium", "hard", "expert"], async () => {
            try { await startYouTubeAutoChart(url); }
            catch (err) {
              showScreen("more");
              statusEl.textContent = err instanceof Error ? err.message : "Gagal mengambil lagu YouTube.";
            }
          }, "more", "Memakai auto-chart dari audio YouTube.");
      });
      box.appendChild(b);
      return;
    }
    // autochart: audio sudah diambil backend, tapi kesulitan dipilih
    // dulu di layar kesulitan; analisis jalan sesudah PLAY diklik.
    // Chart lama sudah dibersihkan beginSongLoad() di awal klik.
    statusEl.textContent = `Chart Enchor tidak ada (${data.reason || "tidak ada chart Enchor yang cocok"}), memakai auto-chart dari audio YouTube: ${data.title}. Pilih kesulitan dulu.`;
    const audioUrl = data.audioUrl!;
    const title = data.title || "YouTube";
    showDifficultySelection(title, ["easy", "medium", "hard", "expert"], async () => {
      try {
        const audioRes = await fetch(audioUrl);
        if (!audioRes.ok) throw new Error("Gagal mengambil audio dari cache backend.");
        const buf = await audioRes.arrayBuffer();
        await decodeAndAnalyze(buf, title);
        statusEl.textContent = `Mode auto-chart YouTube: ${title}`;
        startGame("youtube");
      } catch (err) {
        showScreen("more");
        statusEl.textContent = err instanceof Error ? err.message : "Gagal mengambil lagu YouTube.";
      }
    }, "more", "Chart Enchor tidak ada, memakai auto-chart dari audio YouTube.");
  } catch (err) {
    // Endpoint otomatis gagal (Enchor/backend): jangan buang pengguna,
    // coba langsung auto-chart audio YouTube lalu layar kesulitan.
    try {
      statusEl.textContent = "Pencarian chart otomatis gagal, memakai auto-chart dari audio YouTube…";
      const res2 = await fetch("/api/youtube", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ url }),
      });
      const data2 = await res2.json().catch(() => null) as
        { ok: boolean; title?: string; audioUrl?: string; error?: string } | null;
      if (!res2.ok || !data2?.ok || !data2.audioUrl) {
        throw new Error(data2?.error || (err instanceof Error ? err.message : "Gagal mengambil lagu YouTube."));
      }
      const audioUrl = data2.audioUrl;
      const title = data2.title || "YouTube";
      showDifficultySelection(title, ["easy", "medium", "hard", "expert"], async () => {
        try {
          const audioRes = await fetch(audioUrl);
          if (!audioRes.ok) throw new Error("Gagal mengambil audio dari cache backend.");
          const buf = await audioRes.arrayBuffer();
          await decodeAndAnalyze(buf, title);
          statusEl.textContent = `Mode auto-chart YouTube: ${title}`;
          startGame("youtube");
        } catch (err2) {
          showScreen("more");
          statusEl.textContent = err2 instanceof Error ? err2.message : "Gagal mengambil lagu YouTube.";
        }
      }, "more", "Chart Enchor tidak ada, memakai auto-chart dari audio YouTube.");
    } catch (err2) {
      statusEl.textContent = err2 instanceof Error ? err2.message : "Gagal mengambil lagu YouTube.";
      void checkBackendHealth();
    }
  } finally {
    btn.disabled = false;
  }
}

let importedAudioPickPending = false;
async function playLocalFile(file: File): Promise<void> {
  const lower = file.name.toLowerCase();
  if (/\.(json|chart|mid|midi)$/.test(lower)) {
    await handleChartFile(file);
    return;
  }
  const title = file.name.replace(/\.[^.]+$/, "");
  const start = async (): Promise<void> => {
    statusEl.textContent = `Membaca ${file.name}…`;
    try {
      await decodeAndAnalyze(await file.arrayBuffer(), title);
      startGame("file");
    } catch (err) {
      showScreen("more");
      statusEl.textContent = err instanceof Error
        ? err.message
        : "File itu tidak bisa dibaca sebagai audio. Coba MP3/WAV/OGG/M4A/FLAC.";
    }
  };
  if (importedAudioPickPending) {
    // Kesulitan sudah dipilih di layar import chart sebelum PLAY.
    importedAudioPickPending = false;
    await start();
    return;
  }
  showDifficultySelection(title,
    importedChart ? Object.keys(importedChart.variants) : ["easy", "medium", "hard", "expert"],
    start, "more");
}

function pickVariant(chart: ImportedChart): { key: string; raw: RawNote[] } {
  const order: Record<Difficulty, string[]> = {
    easy: ["easy", "medium", "hard", "expert", "default"],
    medium: ["medium", "hard", "easy", "expert", "default"],
    hard: ["hard", "expert", "medium", "easy", "default"],
    expert: ["expert", "hard", "medium", "easy", "default"],
    brutal: ["expert", "hard", "medium", "easy", "default"],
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
    beatGrid: bpm ? beatGridFromTempo([{ tick: 0, bpm }], 192, Math.ceil((cleaned[cleaned.length-1]?.time ?? 0) * bpm / 60) * 192, 0) : null,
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

// Grid beat dari SyncTrack/tempo map chart: satu beat tiap ppq tick,
// waktunya dikonversi lewat tempo map yang sama dengan note, jadi
// garis fret mengikuti tempo lagu chart ini, bukan sisa lagu lama.
function beatGridFromTempo(
  tempoMap: Array<{ tick: number; bpm: number }>,
  ppq: number,
  maxTick: number,
  fileOffset: number,
): { bpm: number; beats: number[]; subdiv: number } | null {
  if (!tempoMap.length || ppq <= 0) return null;
  const toSec = tickConverter(tempoMap, ppq);
  const beats: number[] = [];
  const lastTick = Math.max(maxTick, ppq * 4);
  for (let tick = 0; tick <= lastTick + ppq * 4; tick += ppq) {
    beats.push(toSec(tick) + fileOffset);
  }
  const bpms = tempoMap.map((t) => t.bpm).sort((a, b) => a - b);
  const bpm = bpms[Math.floor(bpms.length / 2)] ?? tempoMap[0]!.bpm;
  return { bpm, beats, subdiv: 4 };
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
  const maxTick = Math.max(0, ...Object.values(sectionNotes).flat().map((n) => n.tick + n.dur));
  return {
    name, title,
    bpm: tempoMap.length ? tempoMap[0]!.bpm : null,
    fileOffset, variants,
    beatGrid: beatGridFromTempo(tempoMap, resolution, maxTick, fileOffset),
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
  // MIDI Harmonix/Enchor multitrack: PART DRUMS/BASS/VOCALS memakai
  // rentang pitch yang sama dengan gitar. Membaca semua track membuat
  // varian Medium termuat note drum+bass+vokal (21 Guns: 1.939 note,
  // padahal PART GUITAR medium hanya 650). Kumpulkan per track, lalu
  // pilih track gitar saja.
  const tracks: Array<{ name: string; finished: Array<{ pitch: number; start: number; end: number }> }> = [];
  let off = 8 + view.getUint32(4);
  while (off + 8 <= bytes.length) {
    const isTrack = tag(off) === "MTrk";
    const len = view.getUint32(off + 4);
    const end = Math.min(bytes.length, off + 8 + len);
    if (isTrack) {
      let p = off + 8;
      let tick = 0;
      let running = 0;
      let trackName = "";
      const finished: Array<{ pitch: number; start: number; end: number }> = [];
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
        // Running status HANYA dari pesan channel. Meta/sysex (0xff/0xf0,
        // penanda phrase/tap Guitar Hero) tidak boleh menimpanya: note
        // sesudah sysex di chart GH/Clone Hero memakai running status
        // channel sebelumnya. Menimpanya membuat parser desync total
        // sesudah sysex pertama (Welcome to the Black Parade Neversoft:
        // note berhenti di 15,9 dtk dari audio 312 dtk).
        if (status & 0x80) { p++; if (status < 0xf0) running = status; } else status = running;
        if (status === 0xff) {
          const type = bytes[p++]!;
          const mlen = readVlq();
          if (type === 0x03) {
            trackName = new TextDecoder().decode(bytes.slice(p, p + mlen));
          }
          if (type === 0x51 && mlen === 3) {
            const usec = (bytes[p]! << 16) | (bytes[p + 1]! << 8) | bytes[p + 2]!;
            if (usec > 0) tempoMap.push({ tick, bpm: 60000000 / usec });
          }
          p += mlen;
          if (type === 0x2f) break;
        } else if (status === 0xf0 || status === 0xf7) {
          // JANGAN p += readVlq(): nilai lama p dibaca sebelum readVlq
          // jalan, jadi p mendarat di byte 0xf7 penutup sysex dan byte
          // itu terbaca sebagai delta 15232 tick. Tiap sysex menggeser
          // semua note sesudahnya (Black Parade: +15232 tick di sysex
          // pertama, makin parah tiap penanda phrase berikutnya).
          const slen = readVlq();
          p += slen;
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
      tracks.push({ name: trackName, finished });
    }
    off = end;
  }
  const guitarTrack =
    tracks.find((t) => t.name.trim().toUpperCase() === "PART GUITAR") ||
    tracks.find((t) => /GUITAR/i.test(t.name) && !/COOP/i.test(t.name)) ||
    tracks.find((t) => /T1 GEMS/i.test(t.name)) ||
    null;
  const finished = guitarTrack
    ? guitarTrack.finished
    : tracks.flatMap((t) => t.finished);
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
  const maxTick = Math.max(0, ...finished.map((n) => n.end));
  return {
    name, title: name,
    bpm: tempoMap.length ? tempoMap[0]!.bpm : null,
    fileOffset: 0, variants,
    beatGrid: beatGridFromTempo(tempoMap, ppq, maxTick, 0),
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
    setImportedChart(chart);
    const sections = Object.keys(chart.variants);
    $("chartStatus").textContent =
      `Chart: ${chart.title} · varian tersedia ${sections.join("/")}` +
      `${chart.bpm ? ` · ${Math.round(chart.bpm)} BPM` : ""}` +
      `${chart.fileOffset ? ` · offset file ${chart.fileOffset.toFixed(2)} dtk` : ""}. ` +
      `Pilih kesulitan dulu.`;
    $("clearChart").classList.remove("hidden");
    showDifficultySelection(chart.title, sections, () => {
      if (fileBuffer) {
        startGame(lastSource === "demo" ? "file" : lastSource);
      } else {
        // Chart impor tidak membawa audio: PLAY meminta file audionya,
        // lalu playLocalFile memakai chart + kesulitan yang dipilih.
        statusEl.textContent = `Chart ${chart.title} mode ${DIFF[difficulty].label} dipilih. Pilih file audio lagunya.`;
        importedAudioPickPending = true;
        ($("fileInput") as HTMLInputElement).click();
      }
    }, "more");
  } catch (err) {
    $("chartStatus").textContent = err instanceof Error ? err.message : "File chart tidak bisa dibaca.";
  }
}

// Pasang chart impor/Enchor: songBeat SELALU direset ke tempo
// SyncTrack chart ini (atau null), tidak pernah sisa lagu sebelumnya.
function setImportedChart(chart: ImportedChart | null): void {
  importedChart = chart;
  songBeat = chart?.beatGrid ?? null;
}

function clearImportedChart(): void {
  setImportedChart(null);
  $("chartStatus").textContent = "";
  $("clearChart").classList.add("hidden");
}


// ---------- Chart Enchor (enchor.us) lewat backend lokal ----------
// Cari di menu, klik satu chart: backend mengunduh paket .sng chart
// itu saja, membongkar .chart/.mid + audio pasangannya ke cache
// lokal (.cache/enchor, .gitignore), lalu langsung main. Chart yang
// sudah di cache tampil di daftar cache dan bisa dimainkan offline.
interface EnchorResult {
  md5: string;
  name: string;
  artist: string;
  charter: string;
  year?: string;
  difficulties?: string[];
  hasVideoBackground?: boolean;
  cached?: boolean;
  chartName?: string;
  chartUrl?: string;
  audioUrl?: string;
  songLengthMs?: number | null;
  audioBytes?: number | null;
  packageBytes?: number | null;
  packName?: string | null;
  driveChartIsPack?: boolean;
  delayMs?: number | null;
}

// Paket album/setlist multi-lagu tidak ditampilkan sebagai lagu satuan.
const ALBUM_PACK_RE = /\b(full album|album pack|song pack|mega ?pack|setlist|discography|recharted|rock band|guitar hero)\b/i;
function isAlbumPack(r: EnchorResult): boolean {
  if (r.songLengthMs && r.songLengthMs > 20 * 60 * 1000) return true;
  // packName DLC resmi bukan paket album (driveChartIsPack=false);
  // menyaringnya menyembunyikan chart Harmonix/Neversoft satuan.
  if (r.driveChartIsPack) return true;
  return ALBUM_PACK_RE.test(r.name || "") || /\(album\)/i.test(r.name || "");
}

// Nama dari Enchor bisa membawa markup mentah seperti
// <color=#FD8E00>OrangeHat</color>; jangan pernah tampil apa adanya.
function cleanDisplay(s: string | undefined | null): string {
  return (s || "").replace(/<\/?[a-zA-Z][^>]*>/g, "").replace(/\s+/g, " ").trim();
}
function enchorLabel(r: EnchorResult): string {
  const diffs = r.difficulties?.length ? ` · ${r.difficulties.join("/")}` : "";
  const cache = r.cached ? " · 💾 cache" : "";
  const artist = cleanDisplay(r.artist);
  const charter = cleanDisplay(r.charter);
  return `${artist ? `${artist} — ` : ""}${cleanDisplay(r.name)}${charter ? ` [${charter}]` : ""}${diffs}${cache}`;
}


// ---------- Panel memuat: progres bergerak, timeout, batal ----------
let loadAbort: AbortController | null = null;
let loadTimer: number | null = null;
let loadStartedAt = 0;
let loadContinueResolve: ((ok: boolean) => void) | null = null;

function fmtMB(n?: number | null): string {
  return n ? `${(n / 1048576).toFixed(1)} MB` : "? MB";
}
function fmtDur(ms?: number | null): string {
  if (!ms) return "";
  const m = Math.round(ms / 60000);
  return m >= 60 ? `${(m / 60).toFixed(1)} jam` : `${m} menit`;
}
function showLoad(title: string): void {
  loadStartedAt = Date.now();
  if (menuScreen !== "load") loadReturn = menuScreen;
  showScreen("load");
  $("loadTitle").textContent = title;
  $("loadContinue").classList.add("hidden");
  setLoadStage("Menyiapkan…", 0);
  if (loadTimer !== null) window.clearInterval(loadTimer);
  loadTimer = window.setInterval(() => {
    const el = $("loadStage");
    const base = el.dataset.base || "";
    const sec = Math.round((Date.now() - loadStartedAt) / 1000);
    el.textContent = `${base} (${sec} dtk)`;
  }, 500);
}
function setLoadStage(message: string, percent: number | null): void {
  const el = $("loadStage");
  el.dataset.base = message;
  const sec = Math.round((Date.now() - loadStartedAt) / 1000);
  el.textContent = `${message} (${sec} dtk)`;
  const bar = $("loadBar");
  if (percent === null) {
    bar.classList.add("indeterminate");
    bar.style.width = "40%";
  } else {
    bar.classList.remove("indeterminate");
    bar.style.width = `${Math.max(0, Math.min(100, percent))}%`;
  }
}
function hideLoad(): void {
  if (!menuEl.classList.contains("hidden") && menuScreen === "load") showScreen(loadReturn);
  if (loadTimer !== null) { window.clearInterval(loadTimer); loadTimer = null; }
  loadAbort = null;
  loadContinueResolve = null;
}
function cancelLoad(): void {
  songLoadSeq++; // hasil muatan yang masih jalan diabaikan
  loadAbort?.abort();
  if (loadContinueResolve) { loadContinueResolve(false); loadContinueResolve = null; }
  hideLoad();
  $("enchorStatus").textContent = "Memuat lagu dibatalkan.";
  const play = $("selectedPlay") as HTMLButtonElement;
  play.disabled = false;
  play.textContent = "▶ PLAY";
}
// Peringatan paket besar: berhenti dan minta keputusan, jangan diam.
function confirmBigPackage(message: string): Promise<boolean> {
  setLoadStage(message, null);
  $("loadContinue").classList.remove("hidden");
  return new Promise((resolve) => { loadContinueResolve = resolve; });
}

async function fetchWithProgress(
  url: string, signal: AbortSignal, label: string,
  onPct: (pct: number | null, received: number, total: number) => void,
): Promise<ArrayBuffer> {
  let res: Response;
  try { res = await fetch(url, { signal }); }
  catch (e) {
    if (e instanceof DOMException && e.name === "AbortError") throw e;
    throw new Error(`Gagal mengambil ${label} dari backend lokal. Pastikan game jalan pakai npm run dev, lalu coba lagi.`);
  }
  if (!res.ok) throw new Error(`Gagal mengambil ${label} dari cache backend (HTTP ${res.status}).`);
  const total = Number(res.headers.get("content-length") || 0);
  if (!res.body) return res.arrayBuffer();
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let received = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value); received += value.length;
    onPct(total ? Math.round(received / total * 100) : null, received, total);
  }
  const out = new Uint8Array(received);
  let off = 0;
  for (const c of chunks) { out.set(c, off); off += c.length; }
  return out.buffer;
}

function withTimeout<T>(promise: Promise<T>, ms: number, message: string): Promise<T> {
  return Promise.race([
    promise,
    new Promise<T>((_, reject) => window.setTimeout(() => reject(new Error(message)), ms)),
  ]);
}

async function playEnchorChart(r: EnchorResult, statusEl2?: HTMLElement): Promise<boolean> {
  const seq = beginSongLoad();
  const status = statusEl2 ?? $("enchorStatus");
  const playBtn = $("selectedPlay") as HTMLButtonElement;
  playBtn.disabled = true;
  playBtn.textContent = "⏳ MEMUAT…";
  loadAbort = new AbortController();
  const signal = loadAbort.signal;
  showLoad(`Memuat: ${enchorLabel(r)}`);
  try {
    if (isAlbumPack(r)) {
      throw new Error(`"${r.name}" itu paket album/setlist multi-lagu${r.songLengthMs ? ` (${fmtDur(r.songLengthMs)})` : ""}, bukan lagu satuan. Pilih lagu satuannya dari kategori artis.`);
    }
    // Kunci cache md5 sama dari jalur mana pun: lagu yang sudah di
    // cache langsung memakai file cache, tanpa POST unduhan lagi.
    const cachedEntry = cachedSongs.find((c) => c.md5 === r.md5);
    let entry: EnchorResult = cachedEntry
      ? { ...r, ...cachedEntry, cached: true }
      : r.cached
        ? { ...r, chartUrl: r.chartUrl || `/api/enchor/cache/${r.md5}/chart`,
            audioUrl: r.audioUrl || `/api/enchor/cache/${r.md5}/audio` }
        : r;
    if (!entry.cached || !entry.chartUrl || !entry.audioUrl) {
      setLoadStage("Menghubungi backend lokal untuk unduhan Enchor…", 0);
      const res = await withTimeout(fetch("/api/enchor/download", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          md5: r.md5,
          hasVideoBackground: !!r.hasVideoBackground,
          name: cleanDisplay(r.name), artist: cleanDisplay(r.artist), charter: cleanDisplay(r.charter),
          songLengthMs: r.songLengthMs || null,
          difficulties: r.difficulties || [],
          delayMs: r.delayMs ?? null,
        }),
        signal,
      }), 30000, "Backend lokal tidak menjawab dalam 30 detik. Pastikan game jalan pakai npm run dev, lalu coba lagi.");
      const data = await res.json().catch(() => null) as
        (EnchorResult & { ok: boolean; error?: string; job?: boolean; done?: boolean }) | null;
      if (!res.ok || !data?.ok) {
        throw new Error(data?.error || `Backend Enchor error (${res.status}). Jalanin pakai npm run dev.`);
      }
      if (data.done && data.chartUrl && data.audioUrl) {
        entry = { ...r, ...data, cached: true };
      } else {
        // Poll progres unduh/bongkar/gabung dari backend, maks 10 menit.
        const deadline = Date.now() + 10 * 60 * 1000;
        for (;;) {
          if (!isCurrentLoad(seq)) return false;
          if (Date.now() > deadline) {
            throw new Error("Unduhan chart melewati 10 menit dan dihentikan. Cek koneksi internet, atau pilih chart lain yang lebih kecil.");
          }
          await new Promise((res2) => setTimeout(res2, 500));
          const pr = await fetch(`/api/enchor/progress?md5=${r.md5}`, { signal });
          const job = await pr.json().catch(() => null) as {
            ok: boolean; done?: boolean; error?: string; stage?: string;
            percent?: number | null; message?: string; entry?: EnchorResult;
          } | null;
          if (!pr.ok || !job?.ok) throw new Error(job?.error || "Progres unduhan tidak terbaca dari backend.");
          setLoadStage(job.message || "Mengunduh chart…", job.percent ?? null);
          status.textContent = job.message || "";
          if (job.done) {
            if (job.error) throw new Error(job.error);
            if (!job.entry?.chartUrl || !job.entry?.audioUrl) throw new Error("Unduhan selesai tapi chart/audio tidak ditemukan di cache.");
            entry = { ...r, ...job.entry, cached: true };
            break;
          }
        }
      }
    } else {
      setLoadStage("Chart ada di cache lokal, mengambil file chart…", 0);
    }
    if (!isCurrentLoad(seq)) return false;
    // Paket besar terdeteksi dari durasi/ukuran: beri keterangan dulu.
    const bigDur = entry.songLengthMs && entry.songLengthMs > 15 * 60 * 1000;
    const bigAudio = entry.audioBytes && entry.audioBytes > 60 * 1048576;
    if (bigDur || bigAudio) {
      const ok = await confirmBigPackage(
        `Paket besar: durasi ${fmtDur(entry.songLengthMs) || "tidak diketahui"}, audio ${fmtMB(entry.audioBytes)}. ` +
        `Decode bisa lama dan makan memori. Lanjutkan, atau batal dan pilih lagu satuan lain.`);
      if (!ok || !isCurrentLoad(seq)) { status.textContent = "Memuat paket besar dibatalkan."; return false; }
      $("loadContinue").classList.add("hidden");
    }
    setLoadStage("Mengambil file chart dari cache…", 0);
    const chartBuf = await withTimeout(
      fetchWithProgress(entry.chartUrl!, signal, "file chart", (pct, got, total) =>
        setLoadStage(`Mengambil file chart… ${fmtMB(got)}${total ? ` / ${fmtMB(total)}` : ""}`, pct)),
      120000, "Mengambil file chart melewati 2 menit. Backend lokal mungkin macet, restart npm run dev lalu coba lagi.");
    if (!isCurrentLoad(seq)) return false;
    const chartName = entry.chartName || "notes.chart";
    setLoadStage("Membaca note chart…", null);
    await new Promise((res2) => setTimeout(res2, 30));
    const chart = chartName.endsWith(".chart")
      ? parseDotChart(new TextDecoder().decode(chartBuf), chartName)
      : parseMidi(chartBuf, chartName);
    if (!isCurrentLoad(seq)) return false;
    // Offset paket: delay song.ini (ms) dari metadata .sng/search.
    // .chart Offset yang sama persis dengan delay tidak dihitung dobel.
    const delaySec = (entry.delayMs ?? r.delayMs ?? 0) / 1000;
    if (delaySec && Math.abs(chart.fileOffset - delaySec) > 0.001) {
      chart.fileOffset += delaySec;
      if (chart.beatGrid) chart.beatGrid.beats = chart.beatGrid.beats.map((b) => b + delaySec);
    }
    setImportedChart(chart);
    $("clearChart").classList.remove("hidden");
    const audioBuf = await withTimeout(
      fetchWithProgress(entry.audioUrl!, signal, "audio", (pct, got, total) =>
        setLoadStage(`Mengambil audio pasangan chart… ${fmtMB(got)}${total ? ` / ${fmtMB(total)}` : ""}`, pct)),
      180000, "Mengambil audio melewati 3 menit. Backend lokal mungkin macet, restart npm run dev lalu coba lagi.");
    if (!isCurrentLoad(seq)) return false;
    setLoadStage(`Decode audio ${fmtMB(audioBuf.byteLength)}${entry.songLengthMs ? `, durasi ${fmtDur(entry.songLengthMs)}` : ""}…`, null);
    status.textContent = `Decode audio ${entry.name}…`;
    await withTimeout(
      decodeAndAnalyze(audioBuf, `${entry.artist ? `${entry.artist} — ` : ""}${entry.name}`),
      180000,
      "Decode audio melewati 3 menit dan dihentikan. Lagunya terlalu panjang/besar untuk dimuat, pilih lagu satuan lain.");
    if (!isCurrentLoad(seq)) return false;
    // Validasi chart vs audio paket: note terakhir jauh sebelum audio
    // habis = chart rusak/versi audio lain, jangan dimainkan diam-diam.
    if (importedChart && fileBuffer) {
      const { raw } = pickVariant(importedChart);
      const lastEnd = raw.length
        ? Math.max(...raw.map((n) => n.time + n.hold)) + importedChart.fileOffset : 0;
      const dur = fileBuffer.duration;
      if (dur > 60 && lastEnd < dur * 0.5 && dur - lastEnd > 60) {
        throw new Error(
          `Chart ${entry.name} [${cleanDisplay(entry.charter)}] tidak cocok dengan audionya: ` +
          `note terakhir ${Math.round(lastEnd)} dtk, audio ${Math.round(dur)} dtk. ` +
          `Pilih chart lain untuk lagu ini.`);
      }
      if (lastEnd > dur + 15 && lastEnd > dur * 1.1) {
        throw new Error(
          `Chart ${entry.name} [${cleanDisplay(entry.charter)}] melewati audionya: ` +
          `note terakhir ${Math.round(lastEnd)} dtk, audio ${Math.round(dur)} dtk. ` +
          `Pilih chart lain untuk lagu ini.`);
      }
    }
    setLoadStage("Siap, mulai main…", 100);
    void refreshEnchorCache();
    startGame("enchor");
    if (importedChart) {
      status.textContent = `Dimainkan: ${enchorLabel(entry)} · ${variantLabel(importedChart)}` +
        ` · varian tersedia: ${Object.keys(importedChart.variants).join("/")}.`;
    }
    return true;
  } catch (err) {
    if (!isCurrentLoad(seq) || (err instanceof DOMException && err.name === "AbortError")) {
      status.textContent = "Memuat lagu dibatalkan.";
      return false;
    }
    const msg = err instanceof Error ? err.message : "Chart Enchor gagal dimuat.";
    status.textContent = msg;
    setLoadStage(`Gagal: ${msg}`, null);
    return false;
  } finally {
    if (isCurrentLoad(seq)) hideLoad();
    playBtn.disabled = false;
    playBtn.textContent = "▶ PLAY";
  }
}

// ---------- Alur pilih lagu -> kesulitan -> PLAY ----------
let selectedDifficulty: Difficulty | null = null;
let pendingPlay: (() => void | Promise<void>) | null = null;
const DIFF_ORDER: Difficulty[] = ["easy", "medium", "hard", "expert", "brutal"];

// Satu-satunya pintu ke gameplay lagu: layar kesulitan dulu, klik
// kesulitan, tombol PLAY besar muncul, baru PLAY menjalankan pendingPlay.
// Semua jalur (kategori, playlist, cache, Ambil Lagu YouTube, pencarian
// ketik, import chart) lewat sini; tidak ada kesulitan diam-diam.
function showDifficultySelection(
  title: string, difficulties: string[],
  play: () => void | Promise<void>,
  from: "songs" | "playlist" | "more" = "songs",
  note = "",
): void {
  $("diffNote").textContent = note;
  diffReturn = from;
  $("diffBack").textContent = from === "more" ? "← Lainnya" : from === "playlist" ? "← Playlist" : "← Lagu";
  selectedDifficulty = null;
  pendingPlay = play;
  showScreen("diff");
  $("selectedSongTitle").textContent = title;
  $("selectedPlay").classList.add("hidden");
  const wrap = $("diffChoices");
  wrap.innerHTML = "";
  const avail = difficulties.map((d) => d.toLowerCase());
  for (const d of DIFF_ORDER) {
    const b = document.createElement("button");
    b.type = "button";
    b.className = `diffChoice diff-${d}`;
    // Brutal memakai varian Expert chart; tanpa Expert tidak tersedia.
    const ok = !avail.length || avail.includes("default") || avail.includes(d === "brutal" ? "expert" : d);
    const dName = document.createElement("span");
    dName.className = "diffName";
    dName.textContent = DIFF[d].label;
    const dSub = document.createElement("span");
    dSub.className = "diffSub";
    dSub.textContent = !ok ? "tidak ada di chart ini"
      : d === "brutal" ? "chart Expert · scroll paling cepat"
      : `chart ${DIFF[d].label}`;
    b.append(dName, dSub);
    b.disabled = !ok;
    if (ok) b.addEventListener("click", () => {
      b.blur();
      selectedDifficulty = d;
      difficulty = d;
      syncDensityFromDifficulty();
      wrap.querySelectorAll(".diffChoice").forEach((x) => x.classList.remove("chosen"));
      b.classList.add("chosen");
      $("selectedPlay").classList.remove("hidden");
    });
    wrap.appendChild(b);
  }
}

function selectSong(r: EnchorResult, from: "songs" | "playlist" | "more" = "songs"): void {
  const artist = cleanDisplay(r.artist);
  showDifficultySelection(
    `${artist ? `${artist} — ` : ""}${cleanDisplay(r.name)}`, r.difficulties || [],
    () => playEnchorChart(r).then(() => undefined), from);
}


// Baris lagu satu baris: judul besar, artis redup, badge kesulitan/cache
// kecil di kanan. Semua teks lewat textContent, bukan innerHTML.
function songRowContent(r: EnchorResult, index?: number): HTMLElement {
  const wrap = document.createElement("span");
  wrap.className = "songMain";
  if (index !== undefined) {
    const num = document.createElement("span");
    num.className = "songNum";
    num.textContent = String(index + 1);
    wrap.appendChild(num);
  }
  const text = document.createElement("span");
  text.className = "songText";
  const title = document.createElement("span");
  title.className = "songName";
  title.textContent = cleanDisplay(r.name) || "Tanpa judul";
  const sub = document.createElement("span");
  sub.className = "songArtist";
  const charter = cleanDisplay(r.charter);
  sub.textContent = [cleanDisplay(r.artist), charter ? `chart ${charter}` : ""]
    .filter(Boolean).join(" · ");
  text.append(title, sub);
  wrap.appendChild(text);
  const badges = document.createElement("span");
  badges.className = "songBadges";
  const diffs = (r.difficulties || []).map((d) => d.toLowerCase())
    .filter((d) => ["easy", "medium", "hard", "expert"].includes(d));
  if (diffs.length) {
    const b = document.createElement("span");
    b.className = "badge badgeDiff";
    b.textContent = diffs.length === 4 ? "EASY–EXPERT"
      : diffs.map((d) => d.toUpperCase()).join(" · ");
    b.title = `Varian chart: ${diffs.join(", ")}`;
    badges.appendChild(b);
  }
  if (r.cached) {
    const b = document.createElement("span");
    b.className = "badge badgeCache";
    b.textContent = "💾 cache";
    badges.appendChild(b);
  }
  wrap.appendChild(badges);
  return wrap;
}

let cachedSongs: EnchorResult[] = [];
function renderEnchorResults(el: HTMLElement, allResults: EnchorResult[], heading: string, addAll = false): void {
  const results = allResults.filter((r) => !isAlbumPack(r))
    .map((r) => cachedSongs.some((c) => c.md5 === r.md5) ? { ...r, cached: true } : r);
  el.innerHTML = "";
  if (!results.length) return;
  const head = document.createElement("p");
  head.className = "listHead";
  head.textContent = heading;
  el.appendChild(head);
  if (addAll) {
    const all = document.createElement("button");
    all.type = "button";
    all.className = "addAllBtn";
    all.textContent = `➕ Tambah semua (${results.length}) ke playlist`;
    all.addEventListener("click", () => { all.blur(); addAllToPlaylist(results); });
    el.appendChild(all);
  }
  for (const r of results) {
    const row = document.createElement("div");
    row.className = "enchorRow";
    const title = document.createElement("button");
    title.type = "button";
    title.className = "songPick";
    title.appendChild(songRowContent(r));
    title.addEventListener("click", () => { title.blur(); selectSong(r); });
    const add = document.createElement("button");
    add.type = "button";
    add.className = "addBtn";
    add.textContent = playlist.some((x) => x.md5 === r.md5) ? "✓ Di playlist" : "+ Playlist";
    add.title = "Tambah ke playlist";
    add.addEventListener("click", () => { add.blur(); addToPlaylist(r); add.textContent = "✓ Di playlist"; });
    row.append(title, add);
    el.appendChild(row);
  }
}

async function searchEnchorUi(browseQuery?: string, browseLabel?: string): Promise<void> {
  const input = $("enchorQuery") as HTMLInputElement;
  const status = $("enchorStatus");
  const query = browseQuery !== undefined ? browseQuery : input.value.trim();
  if (browseQuery === undefined && !query) { input.focus(); return; }
  const btn = $("enchorSearch") as HTMLButtonElement;
  btn.disabled = true;
  status.textContent = `Mencari ${browseLabel ? `kategori ${browseLabel}` : `"${query}"`} di Enchor…`;
  try {
    const res = await fetch("/api/enchor/search", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ query }),
    });
    const data = await res.json().catch(() => null) as
      { ok: boolean; results?: EnchorResult[]; error?: string } | null;
    if (!res.ok || !data?.ok) {
      throw new Error(data?.error || `Pencarian Enchor gagal (${res.status}). Jalanin pakai npm run dev.`);
    }
    const results = data.results || [];
    status.textContent = results.length
      ? `${results.length} lagu. Klik lagu untuk lanjut.`
      : `Tidak ada chart gitar buat "${query}" di Enchor.`;
    renderEnchorResults($("enchorResults"), results, browseLabel ? `Kategori ${browseLabel}:` : "Hasil Enchor:", true);
    showScreen("songs");
  } catch (err) {
    status.textContent = err instanceof Error ? err.message : "Pencarian Enchor gagal.";
  } finally {
    btn.disabled = false;
  }
}


// ---------- Playlist Enchor (tanpa ketik: jelajah kategori) ----------
// Kategori siap klik, semuanya terverifikasi mengembalikan hasil dari
// Enchor asli. Playlist tersimpan di localStorage dan hanya daftar lagu
// di lobi untuk dipilih satu-satu (alur Guitar Hero II): selesai lagu
// tampil layar hasil, lalu pemain sendiri yang kembali ke lobi.
const BROWSE_CATEGORIES: Array<{ label: string; query: string }> = [
  { label: "🆕 Terbaru", query: "" },
  { label: "Avenged Sevenfold", query: "Avenged Sevenfold" },
  { label: "Green Day", query: "Green Day" },
  { label: "Metallica", query: "Metallica" },
  { label: "Linkin Park", query: "Linkin Park" },
  { label: "My Chemical Romance", query: "My Chemical Romance" },
  { label: "Paramore", query: "Paramore" },
  { label: "System of a Down", query: "System of a Down" },
];
const PLAYLIST_KEY = "kebut-hero-playlist-v1";
let playlist: EnchorResult[] = [];

function savePlaylist(): void {
  try {
    localStorage.setItem(PLAYLIST_KEY, JSON.stringify({ items: playlist }));
  } catch { /* localStorage penuh/diblokir: playlist sesi ini saja */ }
}
function loadPlaylist(): void {
  try {
    const raw = JSON.parse(localStorage.getItem(PLAYLIST_KEY) || "null") as
      { items?: EnchorResult[] } | null;
    if (raw && Array.isArray(raw.items)) {
      playlist = raw.items.filter((x) => x && typeof x.md5 === "string" && x.name && !isAlbumPack(x));
    }
  } catch { playlist = []; }
}
function playlistStatusText(msg: string): void {
  const el = document.getElementById("playlistStatus");
  if (el) el.textContent = msg;
}
function renderPlaylist(): void {
  $("playlistToggle").textContent = `Playlist (${playlist.length})`;
  $("lobbyPlaylist").textContent = `PLAYLIST (${playlist.length})`;
  const list = $("playlistList");
  list.innerHTML = "";
  if (!playlist.length) {
    playlistStatusText("Kosong. Klik artis di atas, lalu + Playlist di lagu yang mau dimainkan.");
    return;
  }
  playlist.forEach((raw, i) => {
    const cachedEntry = cachedSongs.find((c) => c.md5 === raw.md5);
    const r = cachedEntry ? { ...raw, ...cachedEntry, cached: true } : raw;
    const row = document.createElement("div");
    row.className = "enchorRow";
    const main = document.createElement("button");
    main.type = "button";
    main.className = "songPick";
    main.appendChild(songRowContent(r, i));
    main.addEventListener("click", () => { main.blur(); selectSong(r, "playlist"); });
    const mk = (label: string, title: string, fn: () => void, disabled = false) => {
      const b = document.createElement("button");
      b.type = "button"; b.className = "iconBtn";
      b.textContent = label; b.title = title; b.disabled = disabled;
      b.setAttribute("aria-label", title);
      b.addEventListener("click", () => { b.blur(); fn(); });
      return b;
    };
    row.append(main,
      mk("↑", "Naik", () => movePlaylistItem(i, -1), i === 0),
      mk("↓", "Turun", () => movePlaylistItem(i, 1), i === playlist.length - 1),
      mk("✕", "Hapus dari playlist", () => {
        playlist.splice(i, 1); savePlaylist(); renderPlaylist();
      }));
    list.appendChild(row);
  });
}
function movePlaylistItem(i: number, dir: number): void {
  const j = i + dir;
  if (j < 0 || j >= playlist.length) return;
  [playlist[i], playlist[j]] = [playlist[j]!, playlist[i]!];
  savePlaylist(); renderPlaylist();
}
function addToPlaylist(r: EnchorResult): void {
  if (isAlbumPack(r)) { playlistStatusText("Paket album/setlist tidak masuk playlist. Pilih lagu satuannya."); return; }
  if (playlist.some((x) => x.md5 === r.md5)) {
    playlistStatusText(`Sudah ada di playlist: ${enchorLabel(r)}`);
    return;
  }
  playlist.push({ ...r });
  savePlaylist(); renderPlaylist();
  playlistStatusText(`Masuk playlist (${playlist.length}): ${enchorLabel(r)}`);
}
function addAllToPlaylist(results: EnchorResult[]): void {
  let added = 0;
  for (const r of results.filter((x) => !isAlbumPack(x))) {
    if (!playlist.some((x) => x.md5 === r.md5)) { playlist.push({ ...r }); added++; }
  }
  savePlaylist(); renderPlaylist();
  playlistStatusText(added
    ? `${added} chart masuk playlist, total ${playlist.length}. Klik lagunya, pilih kesulitan, lalu PLAY.`
    : "Semua hasil itu sudah ada di playlist.");
}
function renderBrowseChips(): void {
  const wrap = $("browseChips");
  wrap.innerHTML = "";
  for (const cat of BROWSE_CATEGORIES) {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "btn alt small chipBtn";
    b.textContent = cat.label;
    b.addEventListener("click", () => { b.blur(); void searchEnchorUi(cat.query, cat.label); });
    wrap.appendChild(b);
  }
}

async function refreshEnchorCache(): Promise<void> {
  try {
    const res = await fetch("/api/enchor/cache");
    if (!res.ok) return;
    const data = await res.json() as { ok: boolean; results?: EnchorResult[] };
    if (data.ok && data.results?.length) {
      cachedSongs = data.results.filter((r) => !isAlbumPack(r));
      renderPlaylist();
      // Daftar lagu awal = lagu cache (offline), menyatu di satu daftar.
      if (!$("enchorResults").children.length) {
        renderEnchorResults($("enchorResults"), cachedSongs, "💾 Lagu di cache lokal (bisa offline):");
      }
    }
  } catch { /* backend belum jalan, daftar cache kosong saja */ }
}

// ---------- Mapping stick / gitar USB (remap manual, tanpa hardcode) ----------
// Indeks tombol Gamepad API beda-beda tiap merek, jadi TIDAK ada mapping
// bawaan tombol 0-4. Pengguna memetakan sendiri lewat layar MAPPING STICK
// (atau preset stik biasa), tersimpan per gamepad di localStorage.
type PadInput =
  | { type: "button"; index: number }
  | { type: "axis"; index: number; dir: 1 | -1 };
type PadSlot = number | "strumUp" | "strumDown" | "starPower" | "pause"; // number = lane 0..4
interface PadMapping {
  lanes: Array<PadInput | null>;
  strumUp: PadInput | null;
  strumDown: PadInput | null;
  starPower: PadInput | null;
  pause: PadInput | null;
  requireStrum: boolean;
}
const LANE_NAMES = ["HIJAU", "MERAH", "KUNING", "BIRU", "ORANYE"];
const PADMAP_KEY = "kebut-hero-padmap-v2";
const PADMAP_KEY_V1 = "kebut-hero-padmap-v1";
const emptyPadMapping = (): PadMapping => ({
  lanes: [null, null, null, null, null],
  strumUp: null,
  strumDown: null,
  starPower: null,
  pause: { type: "button", index: 9 }, // Start standar gamepad, bisa diremap
  requireStrum: false,
});
// Preset stik biasa (standard mapping): L2 L1 R1 R2 A/X, strum D-pad.
const presetPadMapping = (): PadMapping => ({
  lanes: [6, 4, 5, 7, 0].map((index) => ({ type: "button" as const, index })),
  strumUp: { type: "button", index: 12 },
  strumDown: { type: "button", index: 13 },
  starPower: { type: "button", index: 8 }, // Select/Back stik biasa
  pause: { type: "button", index: 9 }, // Start stik biasa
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
let padPrevStar = false;
let padPrevStarButtons: boolean[] = [];
let padPrevPause = false;
let padAxisBaseline: number[] = [];
let padPrevTilt = false;
let lastTiltAt = 0;
const laneKeyDown = [false, false, false, false, false];
// Whammy: energi goyangan analog (0..1) dari perubahan sumbu yang
// tidak ke-map ke lane/strum/star/pause. Makin kencang analog
// digoyang makin besar energinya; berhenti digoyang mereda halus
// di draw(). HANYA aktif saat Star Power mode biru menyala: di luar
// itu goyangan analog tidak menaikkan energi dan hold tampil normal.
// Hanya efek visual + bonus skor kecil saat hold aktif,
// judgement/timing hold tidak disentuh.
let whammyEnergy = 0;
let whammyPhase = 0;
let whammyPrevAxes: number[] = [];
let whammyLastDrawAt = 0;
let whammyBonusAcc = 0;
// Energi whammy yang benar-benar dipakai efek/bonus: nol di luar
// Star Power, jadi gelombang langsung hilang saat mode biru habis.
function whammyFx(): number { return starActive ? whammyEnergy : 0; }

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
  return slot === "strumUp" ? "Strum Up" : slot === "strumDown" ? "Strum Down"
    : slot === "pause" ? "⏸ Pause / Start" : "⭐ Star Power (miring/tombol)";
}
const PAD_SLOTS: PadSlot[] = [0, 1, 2, 3, 4, "strumUp", "strumDown", "starPower", "pause"];

function normalizePadMapping(raw: unknown): PadMapping | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  if (!Array.isArray(r.lanes) || r.lanes.length !== LANES) return null;
  const map = emptyPadMapping();
  map.lanes = r.lanes as Array<PadInput | null>;
  // Migrasi v1: satu slot `strum` -> Strum Down.
  map.strumUp = (r.strumUp as PadInput | null) ?? null;
  map.strumDown = (r.strumDown as PadInput | null) ?? (r.strum as PadInput | null) ?? null;
  map.starPower = (r.starPower as PadInput | null) ?? null;
  // Mapping lama belum punya slot Pause: default Start (tombol 9),
  // kecuali tombol itu sudah dipakai slot lain di mapping lama.
  map.pause = (r.pause as PadInput | null) ?? { type: "button", index: 9 };
  if (r.pause === undefined &&
      [...map.lanes, map.strumUp, map.strumDown, map.starPower]
        .some((i) => samePadInput(i, map.pause))) {
    map.pause = null;
  }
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
  padPrevStar = false;
  padPrevStarButtons = [];
  padPrevPause = false;
  padAxisBaseline = [];
  padPrevTilt = false;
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
  return `Lane: ${lanes} · Strum ↑ ${padInputLabel(padMapping.strumUp)} / ↓ ${padInputLabel(padMapping.strumDown)} · ⭐ ${padInputLabel(padMapping.starPower)} · ⏸ ${padInputLabel(padMapping.pause)}` +
    (padMapping.requireStrum ? " (wajib strum)" : "");
}
function connectedGamepads(): Gamepad[] {
  const pads = navigator.getGamepads ? navigator.getGamepads() : [];
  return [...pads].filter((p): p is Gamepad => !!p && p.connected);
}
function currentGamepad(): Gamepad | null {
  // Jalur cepat buat polling 4 ms: tanpa alokasi array/filter.
  const pads = navigator.getGamepads ? navigator.getGamepads() : [];
  if (selectedPadIndex !== null) {
    const sel = pads[selectedPadIndex];
    if (sel && sel.connected) return sel;
  }
  for (const p of pads) if (p && p.connected) return p;
  return null;
}
// Nilai analog input 0..1 (trigger LT/RT, axis strum, dsb).
function padInputValue(pad: Gamepad, input: PadInput | null): number {
  if (!input) return 0;
  if (input.type === "button") {
    const btn = pad.buttons[input.index];
    if (!btn) return 0;
    // Trigger analog (L2/R2 preset lane): begitu browser bilang
    // pressed, anggap sudah lewat ambang — jangan tunggu value naik.
    return btn.pressed ? Math.max(btn.value, 0.21) : btn.value;
  }
  const v = (pad.axes[input.index] ?? 0) * input.dir;
  return Math.max(0, Math.min(1, v));
}
// Edge detection + hysteresis: nyala di >0.20, lepas di <=0.12.
// Ambang lama 0.45 bikin trigger analog (L2/R2) harus ditekan
// hampir setengah jalan dulu baru kebaca — itu delay fisik yang
// kerasa. 0.20 cukup di atas noise istirahat trigger, hysteresis
// 0.12 mencegah flicker pas dilepas pelan.
function padInputDownHyst(pad: Gamepad, input: PadInput | null, prev: boolean): boolean {
  const v = padInputValue(pad, input);
  return prev ? v > 0.12 : v > 0.2;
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
    const color = typeof slot === "number" ? LANE_COLORS[slot]! : slot === "starPower" ? "#57c8ff" : "#ffd76a";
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
  const base = combo >= 30 ? 4 : combo >= 20 ? 3 : combo >= 10 ? 2 : 1;
  return starActive ? base * 2 : base; // Star Power = skor dobel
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
  comboEl.textContent = combo > 1
    ? `${combo} KOMBO${starActive ? " ⭐" : combo >= 30 ? " 🔥" : ""}` : "";
  starFillEl.style.width = `${Math.max(0, Math.min(100, starMeter))}%`;
  starWrapEl.classList.toggle("ready", !starActive && starMeter >= 50);
  starWrapEl.classList.toggle("active", starActive);
  starLabelEl.textContent = starActive
    ? "⭐ STAR POWER ×2!"
    : starMeter >= 50 ? "⭐ SIAP! [Space / miringkan stick]" : "⭐ STAR POWER";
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
  // Jarum rock meter: health 0..100 -> sudut -72..+72 derajat.
  const rockAngle = -72 + (Math.max(0, Math.min(100, health)) / 100) * 144;
  healthEl.style.transform = `translateX(-50%) rotate(${rockAngle.toFixed(1)}deg)`;
  multEl.textContent = `×${multiplier()}`;
  multEl.classList.toggle("hot", multiplier() >= 4);
  // Deretan lampu combo: nyala mengikuti sisa kombo menuju multiplier
  // berikutnya (10 lampu = 10 kombo per tingkat, penuh saat x4/x8).
  const lit = combo >= 30 ? 10 : combo % 10;
  for (let i = 0; i < comboLightsEl.children.length; i++) {
    (comboLightsEl.children[i] as HTMLElement).classList.toggle("on", i < lit);
  }
}

function missPenalty(): void {
  guitaristMissAt = performance.now();
  combo = 0;
  health = Math.max(0, health - (starActive ? 0.7 : 1.5));
  // Tanpa suara "tuk" miss juga — pencetan senyap, cuma lagu yang bunyi.
  updateHud();
}

function attemptLaneHit(lane: number, atSongTime = songTime()): boolean {
  const t = atSongTime;
  const win = DIFF[difficulty].window;
  let best: Note | null = null;
  let bestDiff = Infinity;
  for (let i = noteLowerBound(t - win); i < notes.length; i++) {
    const n = notes[i]!;
    if (noteTime(n) - t > win) break;
    if (n.lane !== lane || n.hit || n.missed) continue;
    const d = Math.abs(noteTime(n) - t);
    if (d < bestDiff) { bestDiff = d; best = n; }
  }
  if (!best || bestDiff > win) return false;
  lastHitErrorMs = (t - noteTime(best)) * 1000;
  hitErrorHistory.push(lastHitErrorMs);
  if (hitErrorHistory.length > 20) hitErrorHistory.shift();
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
  health = Math.min(100, health + (starActive ? 2 : 1.2));
  // Meter Star Power: note bintang biru ngisi jauh lebih banyak.
  gainStar((label === "PERFECT!" ? 1.4 : label === "GREAT" ? 1 : 0.7) + (best.star ? 4.5 : 0));
  if (best.solo && soloState === "active") soloHits++;
  guitaristStrumAt = performance.now();
  // Kelipatan kombo: teks besar meledak + ledakan ekstra. 25/50/75… mega.
  const milestone = combo >= 10 && combo % 10 === 0;
  const mega = combo >= 25 && combo % 25 === 0;
  spawnHitFx(lane, label === "PERFECT!" || milestone, milestone || mega);
  if (milestone || mega) spawnComboBurst(mega);
  setJudge(`${best.star ? "⭐ " : ""}${label} +${pts * multiplier()}`, best.star ? "#57c8ff" : color);
  updateHud();
  return true;
}

function pressLane(lane: number, viaPad = false, eventPerfMs = performance.now()): void {
  laneDown[lane] = true;
  laneFlash[lane] = performance.now();
  if (phase !== "playing") return;
  // Stick mode wajib-strum: fret cuma memilih lane, pukulan dari strum.
  if (viaPad && padMapping.requireStrum && (padMapping.strumUp || padMapping.strumDown)) return;
  if (!attemptLaneHit(lane, songTimeAt(eventPerfMs))) missPenalty();
}

function strumHit(eventPerfMs = performance.now()): void {
  if (phase !== "playing") return;
  const held = laneDown.map((d, i) => (d ? i : -1)).filter((i) => i >= 0);
  for (const lane of held) laneFlash[lane] = performance.now();
  if (!held.length) {
    setJudge("STRUM KOSONG!", "#ff8c2e");
    missPenalty();
    return;
  }
  const t = songTimeAt(eventPerfMs);
  const anyHit = held.map((lane) => attemptLaneHit(lane, t)).some(Boolean);
  if (!anyHit) missPenalty();
}

function releaseLane(lane: number): void {
  laneDown[lane] = false;
}

function updateGameplay(): void {
  if (phase !== "playing") return;
  const t = songTime();
  const dt = Math.max(0, Math.min(0.1, t - lastGameT));
  lastGameT = t;
  // Star Power terkuras selama aktif (~15 dtk dari meter penuh).
  if (starActive) {
    starMeter = Math.max(0, starMeter - dt * 6.5);
    if (starMeter <= 0) {
      starActive = false;
      whammyEnergy = 0; // gelombang whammy berhenti bareng mode biru
      setJudge("⭐ STAR POWER HABIS", "#57c8ff");
    }
    updateHud();
  }
  // SOLO mulai/selesai + bonus persen kena.
  if (soloState === "waiting" && soloStart >= 0 && t >= soloStart) {
    soloState = "active";
    soloHits = 0;
    showBanner("🎸 SOLO! 🎸", "solo");
    spawnStarConfetti(30, ["#ffd76a", "#ffb340", "#ffffff"]);
    kickShake(2.6);
  } else if (soloState === "active" && t >= soloEnd) {
    soloState = "done";
    soloPct = soloTotal ? Math.round((soloHits / soloTotal) * 100) : 0;
    soloBonus = soloPct >= 95 ? 5000 : soloPct >= 85 ? 3000 : soloPct >= 70 ? 1500 : soloPct >= 50 ? 500 : 0;
    if (soloBonus) score += soloBonus;
    showBanner(
      soloPct >= 95 ? `🔥 SOLO SEMPURNA ${soloPct}% +${soloBonus.toLocaleString("id-ID")}`
        : `🎸 SOLO ${soloPct}%${soloBonus ? ` +${soloBonus.toLocaleString("id-ID")}` : ""}`,
      "bonus",
    );
    spawnStarConfetti(soloPct >= 85 ? 44 : 22, ["#ffd76a", "#ffffff", "#ffb340"]);
    updateHud();
  }
  // ENCORE: penonton menggila di pengujung lagu.
  if (!encoreActive && encoreStart >= 0 && t >= encoreStart && t < songDuration) {
    encoreActive = true;
    lastEncoreConfettiAt = performance.now();
    showBanner("🔥 ENCORE! 🔥", "encore");
    spawnStarConfetti(52, ["#ff5e3a", "#ffd76a", "#57c8ff", "#ffffff"]);
    kickShake(3);
  }
  if (encoreActive && performance.now() - lastEncoreConfettiAt > 2600) {
    lastEncoreConfettiAt = performance.now();
    spawnStarConfetti(26, ["#ff5e3a", "#ffd76a", "#ffffff"]);
    health = Math.min(100, health + 1.5); // sorakan penonton ngasih tenaga
    updateHud();
  }
  const win = DIFF[difficulty].window;
  // Cuma note di sekitar sekarang: hold terpanjang 4 dtk ke belakang,
  // note masa depan belum bisa miss/holding.
  for (let i = noteLowerBound(t - 4.5); i < notes.length; i++) {
    const n = notes[i]!;
    if (noteTime(n) > t + 0.01 && !n.holding) break;
    // Grace 70 ms sebelum cap MISS: pencetan stick yang timestamp-nya
    // masih di dalam window tapi baru terproses sesudah frame berat
    // tetap dinilai dari waktu pencetnya, bukan kalah oleh proses.
    if (!n.hit && !n.missed && t - noteTime(n) > win + 0.07) {
      n.missed = true;
      counts.miss++;
      guitaristMissAt = performance.now();
      combo = 0;
      health -= starActive ? 2 : 4; // Star Power nahan penonton bubar
      setJudge("MISS", "#ff4757");
      updateHud();
      if (health <= 0) { endGame(true); return; }
    }
    if (n.holding && !n.holdDone) {
      if (laneDown[n.lane]) {
        score += 2 * multiplier();
        // Bonus whammy: analog digoyang saat hold ditahan, maks
        // ~+0,6 poin/frame pada energi penuh (~+36/detik di 60 fps).
        if (whammyFx() > 0.25) {
          whammyBonusAcc += whammyFx() * 0.6;
          const bonus = Math.floor(whammyBonusAcc);
          if (bonus > 0) { score += bonus; whammyBonusAcc -= bonus; }
        }
        if (t >= noteTime(n) + n.hold) {
          n.holding = false;
          n.holdDone = true;
          health = Math.min(100, health + 2);
          gainStar(3);
          guitaristStrumAt = performance.now();
          spawnHitFx(n.lane, true, true);
          setJudge("TAHANAN MANTAP!", "#ffd76a");
        }
      } else if (t >= holdGraceUntil && t < noteTime(n) + n.hold - 0.08) {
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
// Panggung 3D: lebar atas 54% bawah + kurva perspektif pow 1,15 — note
// di jauh rapat & lambat, mendekat melebar & cepat, terasa dalam seperti
// KEBUT GANG, tapi tanpa garis jalan bergerak yang bikin mabok. Semua
// elemen (pagar, garis lane, garis beat, note, ekor hold, receptor)
// memakai proyeksi yang sama. Kamera (camX/camZoom) digeser sangat
// sedikit & di-lerp di draw().
function highwayGeom(): { topY: number; hitY: number; topW: number; botW: number; cx: number } {
  // Highway lebar + PANJANG ala Guitar Hero asli: bawah ~58% layar,
  // ujung atas/titik hilang jauh di dekat atas layar (4,5% tinggi),
  // jadi papan membentang hampir sepenuh layar dan note terlihat
  // jauh lebih lama sebelum sampai receptor. Receptor tetap dekat
  // bawah; satu proyeksi persp() yang sama buat semua elemen. Satu proyeksi yang sama
  // buat lane/note/fret/receptor, jadi tidak bikin pusing.
  const botW = (W < 820 ? W * 0.94 : Math.min(W * 0.46, 780)) * camZoom;
  const receptorR = Math.min((botW / LANES) * 0.4, 52);
  const hitY = Math.min(H * 0.90, H - receptorR - 18);
  return { topY: H * 0.45, hitY, topW: botW * 0.22, botW, cx: W / 2 + camX };
}
function persp(p: number): number {
  // Eksponen 1,15 (dulu 1,38): kurva lama bikin note cuma menempuh
  // 15% papan di 25% waktu pertama dan 38% di separuh waktu, lalu
  // ngebut 33% papan di seperempat terakhir — merayap di atas,
  // kaget di bawah, terasa delay. Sekarang 20% / 45% / 72%:
  // gerak tegas merata ala Guitar Hero, tetap ada rasa dalamnya.
  return p <= 1 ? Math.pow(Math.max(0, p), 2.2) : 1 + (p - 1) * 2.2;
}
// Gelapkan/terangkan warna hex buat sisi & muka puck 3D.
function shade(hex: string, f: number): string {
  const n = parseInt(hex.slice(1), 16);
  const ch = (v: number): number => Math.max(0, Math.min(255, Math.round(v * f)));
  return `rgb(${ch(n >> 16)},${ch((n >> 8) & 255)},${ch(n & 255)})`;
}
// Warna hex jadi rgba; whiteMix 0..1 mencampur ke putih buat inti
// berkilau yang tetap sewarna lane (hijau berkilau, bukan oranye).
function rgbaOf(hex: string, alpha: number, whiteMix = 0): string {
  const n = parseInt(hex.slice(1), 16);
  const ch = (v: number): number => Math.round(v + (255 - v) * whiteMix);
  return `rgba(${ch(n >> 16)},${ch((n >> 8) & 255)},${ch(n & 255)},${alpha})`;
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

// ---------- Panggung konser gelap ----------
// Elemen kartun lama (speaker clipart, api KEBUT!, bintang, zigzag,
// gitaris) dimatikan: background sekarang panggung gelap navy/charcoal
// + spotlight lembut. Taruh file public/bg-stage.jpg untuk memakai
// gambar panggung sendiri (cover, digelapkan overlay).
const SHOW_CLIPART_STAGE = false;
const SHOW_GUITARIST = false;
const bgStageImg = new Image();
let bgStageReady = false;
bgStageImg.onload = () => { bgStageReady = true; stageCacheKey = ""; };
bgStageImg.src = "bg-stage.jpg";
function drawDarkStageWall(c: CanvasRenderingContext2D, beatPulse: number): void {
  const wall = c.createLinearGradient(0, 0, 0, H);
  if (starActive) { wall.addColorStop(0, "#0a1c3a"); wall.addColorStop(0.55, "#071226"); wall.addColorStop(1, "#03060f"); }
  else if (encoreActive) { wall.addColorStop(0, "#24101e"); wall.addColorStop(0.55, "#160a14"); wall.addColorStop(1, "#070408"); }
  else { wall.addColorStop(0, "#10182b"); wall.addColorStop(0.55, "#0b0f1c"); wall.addColorStop(1, "#05070d"); }
  c.fillStyle = wall;
  c.fillRect(-16, -16, W + 32, H + 32);
  if (bgStageReady && bgStageImg.naturalWidth > 0) {
    const scale = Math.max(W / bgStageImg.naturalWidth, H / bgStageImg.naturalHeight);
    const dw = bgStageImg.naturalWidth * scale, dh = bgStageImg.naturalHeight * scale;
    c.drawImage(bgStageImg, (W - dw) / 2, (H - dh) / 2, dw, dh);
    c.fillStyle = "rgba(5,8,16,0.55)";
    c.fillRect(0, 0, W, H);
  }
  // Spotlight lembut: kerucut cahaya samar dari atas + genangan di lantai
  c.save();
  c.globalCompositeOperation = "lighter";
  for (const fx of [0.22, 0.5, 0.78]) {
    const x = W * fx;
    const cone = c.createLinearGradient(0, 0, 0, H * 0.92);
    const a = 0.05 + 0.025 * beatPulse;
    cone.addColorStop(0, starActive ? `rgba(120,200,255,${a + 0.03})` : `rgba(255,214,150,${a})`);
    cone.addColorStop(1, "rgba(255,214,150,0)");
    c.beginPath();
    c.moveTo(x - W * 0.012, -10);
    c.lineTo(x + W * 0.012, -10);
    c.lineTo(x + W * 0.13, H * 0.92);
    c.lineTo(x - W * 0.13, H * 0.92);
    c.closePath();
    c.fillStyle = cone;
    c.fill();
    const pool = c.createRadialGradient(x, H * 0.9, 4, x, H * 0.9, W * 0.14);
    pool.addColorStop(0, `rgba(255,220,170,${0.06 + 0.03 * beatPulse})`);
    pool.addColorStop(1, "rgba(255,220,170,0)");
    c.fillStyle = pool;
    c.fillRect(x - W * 0.14, H * 0.78, W * 0.28, H * 0.24);
  }
  c.restore();
  // Lantai panggung gelap + vignette tepi
  const floor = c.createLinearGradient(0, H * 0.8, 0, H);
  floor.addColorStop(0, "rgba(0,0,0,0)");
  floor.addColorStop(1, "rgba(0,0,0,0.72)");
  c.fillStyle = floor;
  c.fillRect(0, H * 0.8, W, H * 0.2);
  const vig = c.createRadialGradient(W / 2, H * 0.45, Math.min(W, H) * 0.35, W / 2, H * 0.5, Math.max(W, H) * 0.75);
  vig.addColorStop(0, "rgba(0,0,0,0)");
  vig.addColorStop(1, "rgba(0,0,0,0.5)");
  c.fillStyle = vig;
  c.fillRect(0, 0, W, H);
}

// ---------- Panggung kartun rock (lama, dimatikan) ----------
// Dinding graffiti merah-hijau, tumpukan speaker besar di kiri, gitaris
// kartun original besar di kanan atas. Semua prosedural, gerakan
// terkendali mengikuti beat/kombo — highway tetap satu proyeksi.
function drawSpeakerStack(now: number, beatPulse: number, c: CanvasRenderingContext2D = ctx): void {
  const u = Math.min(H / 900, W / 1500) * (W < 820 ? 0.8 : 1);
  const baseX = W * 0.015;
  const groundY = H * 0.99;
  const cab = (x: number, y: number, w: number, h: number, skew: number, cones: number): void => {
    c.save();
    c.translate(x, y);
    c.transform(1, 0, skew, 1, 0, 0);
    // Badan kabinet
    const body = c.createLinearGradient(0, 0, w, 0);
    body.addColorStop(0, "#2b2f3a");
    body.addColorStop(0.75, "#171a22");
    body.addColorStop(1, "#0c0e14");
    c.fillStyle = body;
    c.fillRect(0, 0, w, h);
    c.strokeStyle = "#05060a";
    c.lineWidth = 5 * u + 2;
    c.strokeRect(0, 0, w, h);
    c.strokeStyle = "rgba(255,255,255,0.16)";
    c.lineWidth = 2;
    c.strokeRect(7 * u, 7 * u, w - 14 * u, h - 14 * u);
    // Cone speaker berdenyut tipis ikut beat
    const pulse = 1 + beatPulse * 0.03;
    for (let i = 0; i < cones; i++) {
      const cx = w * (cones === 1 ? 0.5 : 0.28 + i * 0.44);
      const cy = h * 0.52;
      const r = Math.min(w, h) * (cones === 1 ? 0.36 : 0.27) * pulse;
      for (const [rr, col] of [[1, "#3d4a63"], [0.78, "#5d74a3"], [0.52, "#33415e"], [0.3, "#7d95c4"], [0.14, "#1c2438"]] as const) {
        c.beginPath();
        c.arc(cx, cy, r * rr, 0, Math.PI * 2);
        c.fillStyle = col;
        c.fill();
        c.strokeStyle = "rgba(5,6,10,0.65)";
        c.lineWidth = 2.4 * u + 1;
        c.stroke();
      }
      c.beginPath();
      c.arc(cx - r * 0.3, cy - r * 0.34, r * 0.16, 0, Math.PI * 2);
      c.fillStyle = "rgba(220,235,255,0.35)";
      c.fill();
    }
    c.restore();
  };
  // Tumpukan kiri: dua kabinet besar bawah, satu miring di atasnya
  cab(baseX, groundY - 330 * u, 330 * u, 330 * u, -0.05, 1);
  cab(baseX + 18 * u, groundY - 640 * u, 300 * u, 318 * u, -0.04, 2);
  c.save();
  c.translate(baseX + 150 * u, groundY - 800 * u);
  c.rotate(-0.045);
  c.translate(-150 * u, -800 * u + groundY * 0);
  c.restore();
  cab(baseX + 34 * u, groundY - 905 * u, 252 * u, 258 * u, -0.03, 1);
  // Stiker kecil di kabinet bawah
  c.save();
  c.translate(baseX + 52 * u, groundY - 96 * u);
  c.rotate(-0.14);
  c.fillStyle = "#ffd32a";
  c.fillRect(0, 0, 86 * u, 44 * u);
  c.strokeStyle = "#14100a";
  c.lineWidth = 3 * u + 1;
  c.strokeRect(0, 0, 86 * u, 44 * u);
  c.fillStyle = "#14100a";
  c.font = `900 ${25 * u}px system-ui, sans-serif`;
  c.textAlign = "center";
  c.textBaseline = "middle";
  c.fillText("KEBUT", 43 * u, 23 * u);
  c.restore();
  void now;
}

function drawHeroGuitarist(now: number, beatPulse: number): void {
  const playing = phase === "playing" || phase === "paused";
  const beatPhase = playing ? beatPhaseAt(songTime() - syncOffsetMs / 1000) : now / 620;
  const energy = reducedMotion ? 0
    : combo >= 40 ? 1 : combo >= 25 ? 0.8 : combo >= 10 ? 0.55 : playing ? 0.35 : 0.2;
  const missAge = now - guitaristMissAt;
  const slump = missAge < 750 && !reducedMotion ? Math.sin(Math.PI * missAge / 750) : 0;
  const strumAge = now - guitaristStrumAt;
  const strumKick = strumAge < 520 && !reducedMotion
    ? Math.exp(-strumAge / 165) * Math.sin(strumAge / 36) * 1.55 : 0;
  const u = Math.min(H / 900, W / 1400) * (W < 820 ? 0.82 : 1);
  const bob = reducedMotion ? 0 : Math.abs(Math.sin(beatPhase * Math.PI)) * (4 + energy * 9) * u;
  const cx = W * 0.765 + camX * 0.3;
  const hipY = H * 0.62 - bob;
  const shoulderY = hipY - 235 * u + slump * 26 * u;
  const headR = 74 * u;
  const headX = cx - 18 * u + Math.sin(beatPhase * Math.PI * 2) * (3 + energy * 7) * u;
  const headY = shoulderY - 96 * u + (reducedMotion ? 0 : Math.pow(Math.abs(Math.sin(beatPhase * Math.PI)), 1.4) * (5 + energy * 20) * u) + slump * 30 * u;

  ctx.save();
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  // Sorot hangat di belakang gitaris
  const spot = ctx.createRadialGradient(cx, H * 0.34, 10, cx, H * 0.34, 430 * u);
  spot.addColorStop(0, `rgba(255,190,90,${0.20 + 0.1 * beatPulse})`);
  spot.addColorStop(1, "rgba(255,190,90,0)");
  ctx.fillStyle = spot;
  ctx.fillRect(cx - 450 * u, -40, 900 * u, H * 0.85);

  // Kaki celana gelap, stance lebar (sebagian tertutup highway/HUD)
  for (const dir of [-1, 1]) {
    ctx.strokeStyle = "#23202e";
    ctx.lineWidth = 62 * u;
    ctx.beginPath();
    ctx.moveTo(cx + dir * 34 * u, hipY);
    ctx.lineTo(cx + dir * 86 * u, hipY + 150 * u);
    ctx.lineTo(cx + dir * 104 * u, H * 1.01);
    ctx.stroke();
    ctx.strokeStyle = "rgba(255,255,255,0.10)";
    ctx.lineWidth = 7 * u;
    ctx.beginPath();
    ctx.moveTo(cx + dir * 70 * u, hipY + 120 * u);
    ctx.lineTo(cx + dir * 92 * u, hipY + 260 * u);
    ctx.stroke();
  }
  // Torso: kemeja merah terbuka, dada/kaos hitam, outline komik tebal
  const torsoPath = (): void => {
    ctx.beginPath();
    ctx.moveTo(cx - 118 * u, shoulderY);
    ctx.quadraticCurveTo(cx, shoulderY - 34 * u, cx + 122 * u, shoulderY + 6 * u);
    ctx.lineTo(cx + 92 * u, hipY + 26 * u);
    ctx.quadraticCurveTo(cx, hipY + 48 * u, cx - 88 * u, hipY + 22 * u);
    ctx.closePath();
  };
  torsoPath();
  const shirt = ctx.createLinearGradient(cx - 120 * u, shoulderY, cx + 120 * u, hipY);
  shirt.addColorStop(0, "#c22e3e");
  shirt.addColorStop(0.55, "#8e1f30");
  shirt.addColorStop(1, "#5e1422");
  ctx.fillStyle = shirt;
  ctx.fill();
  ctx.strokeStyle = "#160a0e";
  ctx.lineWidth = 7 * u + 2;
  ctx.stroke();
  // Bukaan kemeja + kaos hitam di tengah
  ctx.beginPath();
  ctx.moveTo(cx - 34 * u, shoulderY + 6 * u);
  ctx.lineTo(cx + 38 * u, shoulderY + 10 * u);
  ctx.lineTo(cx + 26 * u, hipY + 30 * u);
  ctx.lineTo(cx - 24 * u, hipY + 28 * u);
  ctx.closePath();
  ctx.fillStyle = "#191922";
  ctx.fill();
  ctx.strokeStyle = "rgba(0,0,0,0.55)";
  ctx.lineWidth = 4 * u + 1;
  ctx.stroke();
  // Lipatan kemeja
  ctx.strokeStyle = "rgba(0,0,0,0.35)";
  ctx.lineWidth = 5 * u + 1;
  for (const [x0, y0, x1, y1] of [[-92, 60, -58, 190], [96, 70, 66, 196], [-104, 130, -70, 224]] as const) {
    ctx.beginPath();
    ctx.moveTo(cx + x0 * u, shoulderY + y0 * u);
    ctx.quadraticCurveTo(cx + (x0 + x1) / 2 * u - 12 * u, shoulderY + (y0 + y1) / 2 * u, cx + x1 * u, shoulderY + y1 * u);
    ctx.stroke();
  }
  // Sabuk + gesper
  ctx.fillStyle = "#100d14";
  ctx.fillRect(cx - 92 * u, hipY + 8 * u, 184 * u, 26 * u);
  ctx.fillStyle = "#ffd76a";
  ctx.fillRect(cx - 20 * u, hipY + 12 * u, 40 * u, 18 * u);

  // Gitar listrik hitam diagonal: body di pinggul, neck ke kanan-atas
  const gX = cx + 62 * u;
  const gY = hipY - 58 * u + slump * 22 * u - energy * 8 * u;
  const gAng = -0.42 + slump * 0.3 - energy * 0.05 + strumKick * 0.04;
  const neckLen = 262 * u;
  // Api di belakang body saat kombo tinggi
  if (combo >= 30 && playing && !reducedMotion) {
    ctx.save();
    ctx.globalCompositeOperation = "lighter";
    for (let i = 0; i < 6; i++) {
      const fx = gX + (i - 2.5) * 34 * u;
      const fh = (86 + 38 * Math.sin(now / 90 + i * 1.9)) * u * (0.7 + energy * 0.6);
      ctx.beginPath();
      ctx.moveTo(fx - 26 * u, gY + 26 * u);
      ctx.quadraticCurveTo(fx - 20 * u, gY - fh * 0.6, fx + Math.sin(now / 120 + i) * 12 * u, gY - fh);
      ctx.quadraticCurveTo(fx + 20 * u, gY - fh * 0.6, fx + 26 * u, gY + 26 * u);
      ctx.fillStyle = i % 2 ? "rgba(255,122,24,0.4)" : "rgba(255,62,18,0.34)";
      ctx.fill();
    }
    ctx.restore();
  }
  ctx.save();
  ctx.translate(gX, gY);
  ctx.rotate(gAng);
  // Neck + headstock runcing + fret + senar
  ctx.fillStyle = "#3a2417";
  ctx.fillRect(30 * u, -17 * u, neckLen, 34 * u);
  ctx.strokeStyle = "#120a06";
  ctx.lineWidth = 5 * u + 1;
  ctx.strokeRect(30 * u, -17 * u, neckLen, 34 * u);
  ctx.beginPath();
  ctx.moveTo(neckLen + 30 * u, -24 * u);
  ctx.lineTo(neckLen + 108 * u, -8 * u);
  ctx.lineTo(neckLen + 96 * u, 20 * u);
  ctx.lineTo(neckLen + 30 * u, 18 * u);
  ctx.closePath();
  ctx.fillStyle = "#14141c";
  ctx.fill();
  ctx.stroke();
  ctx.fillStyle = "#c8ccd8";
  for (let i = 0; i < 4; i++) {
    ctx.beginPath();
    ctx.arc(neckLen + (48 + i * 17) * u, (-14 + i * 7) * u, 5.5 * u, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.strokeStyle = "rgba(230,220,200,0.6)";
  ctx.lineWidth = 2.4 * u + 0.6;
  for (let i = 1; i <= 9; i++) {
    const fx = 44 * u + i * (neckLen - 30 * u) / 10;
    ctx.beginPath(); ctx.moveTo(fx, -17 * u); ctx.lineTo(fx, 17 * u); ctx.stroke();
  }
  ctx.strokeStyle = "rgba(255,244,220,0.85)";
  ctx.lineWidth = 1.8 * u + 0.5;
  for (const off of [-10, -4, 3, 10]) {
    ctx.beginPath();
    ctx.moveTo(-90 * u, off * u);
    ctx.lineTo(neckLen + 92 * u, off * 0.55 * u);
    ctx.stroke();
  }
  // Body gitar: lekuk tajam original, hitam mengkilap, pickguard putih
  const bodyGrad = ctx.createRadialGradient(-30 * u, -40 * u, 16 * u, 0, 0, 165 * u);
  bodyGrad.addColorStop(0, "#4a4f63");
  bodyGrad.addColorStop(0.45, "#1d1f2b");
  bodyGrad.addColorStop(1, "#07080e");
  ctx.beginPath();
  ctx.moveTo(-128 * u, 62 * u);
  ctx.quadraticCurveTo(-152 * u, -34 * u, -62 * u, -66 * u);
  ctx.quadraticCurveTo(-16 * u, -104 * u, 44 * u, -72 * u);
  ctx.quadraticCurveTo(112 * u, -96 * u, 118 * u, -34 * u);
  ctx.quadraticCurveTo(92 * u, 22 * u, 118 * u, 74 * u);
  ctx.quadraticCurveTo(58 * u, 128 * u, -28 * u, 112 * u);
  ctx.quadraticCurveTo(-104 * u, 122 * u, -128 * u, 62 * u);
  ctx.closePath();
  ctx.fillStyle = bodyGrad;
  ctx.fill();
  ctx.strokeStyle = "#05060a";
  ctx.lineWidth = 8 * u + 2;
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(-70 * u, 44 * u);
  ctx.quadraticCurveTo(-30 * u, -38 * u, 52 * u, -46 * u);
  ctx.quadraticCurveTo(88 * u, -6 * u, 60 * u, 54 * u);
  ctx.quadraticCurveTo(-6 * u, 88 * u, -70 * u, 44 * u);
  ctx.closePath();
  ctx.fillStyle = "rgba(238,236,228,0.92)";
  ctx.fill();
  ctx.strokeStyle = "rgba(10,10,14,0.7)";
  ctx.lineWidth = 3.4 * u + 1;
  ctx.stroke();
  // Pickup + knob
  ctx.fillStyle = "#101018";
  ctx.fillRect(-34 * u, -16 * u, 58 * u, 17 * u);
  ctx.fillRect(36 * u, -18 * u, 52 * u, 17 * u);
  for (const [kx, ky] of [[62, 58], [92, 34]] as const) {
    ctx.beginPath();
    ctx.arc(kx * u, ky * u, 11 * u, 0, Math.PI * 2);
    ctx.fillStyle = "#c8ccd8";
    ctx.fill();
    ctx.strokeStyle = "#14141c";
    ctx.lineWidth = 3 * u + 1;
    ctx.stroke();
  }
  ctx.restore();

  // Lengan kiri (viewer kanan) memanjang ke neck, tangan di fret
  const fretK = 0.42 + lastHitLane * 0.11;
  const handL = {
    x: gX + Math.cos(gAng) * neckLen * fretK,
    y: gY + Math.sin(gAng) * neckLen * fretK + 20 * u,
  };
  ctx.strokeStyle = "#e8a878";
  ctx.lineWidth = 46 * u;
  ctx.beginPath();
  ctx.moveTo(cx + 108 * u, shoulderY + 34 * u);
  ctx.quadraticCurveTo(cx + 196 * u, shoulderY + 96 * u, handL.x, handL.y);
  ctx.stroke();
  ctx.strokeStyle = "rgba(20,10,8,0.35)";
  ctx.lineWidth = 5 * u + 1;
  ctx.beginPath();
  ctx.moveTo(cx + 108 * u, shoulderY + 56 * u);
  ctx.quadraticCurveTo(cx + 196 * u, shoulderY + 118 * u, handL.x, handL.y + 20 * u);
  ctx.stroke();
  // Tato lengan kiri: spiral + bintang
  ctx.strokeStyle = "rgba(38,44,84,0.85)";
  ctx.lineWidth = 5 * u + 1;
  ctx.beginPath();
  ctx.arc(cx + 168 * u, shoulderY + 88 * u, 17 * u, 0.4, 5.4);
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(cx + 168 * u, shoulderY + 88 * u, 9 * u, 2.2, 7.6);
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(handL.x, handL.y, 25 * u, 0, Math.PI * 2);
  ctx.fillStyle = "#f0b184";
  ctx.fill();
  ctx.strokeStyle = "rgba(90,45,20,0.6)";
  ctx.lineWidth = 4 * u + 1;
  ctx.stroke();

  // Lengan kanan bertato (viewer kiri) strum di atas body
  const strumSwing = reducedMotion ? 0
    : Math.sin(beatPhase * Math.PI * 2) * (0.35 + energy * 0.5) + strumKick * 1.1;
  const handR = {
    x: gX - 44 * u + Math.sin(strumSwing) * 62 * u,
    y: gY - 30 * u + Math.cos(strumSwing) * 44 * u,
  };
  const elbowR = { x: cx - 168 * u, y: shoulderY + 148 * u };
  ctx.strokeStyle = "#e8a878";
  ctx.lineWidth = 50 * u;
  ctx.beginPath();
  ctx.moveTo(cx - 108 * u, shoulderY + 36 * u);
  ctx.quadraticCurveTo(elbowR.x, elbowR.y, handR.x, handR.y);
  ctx.stroke();
  // Tato: gelang api + tengkorak kecil di lengan strum
  ctx.strokeStyle = "rgba(38,44,84,0.9)";
  ctx.lineWidth = 6 * u + 1;
  for (let i = 0; i < 4; i++) {
    const tx = cx - 140 * u + i * 4 * u;
    const ty = shoulderY + (92 + i * 22) * u;
    ctx.beginPath();
    ctx.moveTo(tx - 20 * u, ty);
    ctx.quadraticCurveTo(tx, ty - 18 * u, tx + 20 * u, ty);
    ctx.stroke();
  }
  ctx.beginPath();
  ctx.arc(elbowR.x + 14 * u, elbowR.y - 8 * u, 17 * u, 0, Math.PI * 2);
  ctx.fillStyle = "rgba(240,238,228,0.95)";
  ctx.fill();
  ctx.fillStyle = "#1c1c28";
  for (const dir of [-1, 1]) {
    ctx.beginPath();
    ctx.arc(elbowR.x + 14 * u + dir * 7 * u, elbowR.y - 11 * u, 4.4 * u, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.fillRect(elbowR.x + 6 * u, elbowR.y + 2 * u, 16 * u, 7 * u);
  ctx.beginPath();
  ctx.arc(handR.x, handR.y, 27 * u, 0, Math.PI * 2);
  ctx.fillStyle = "#f0b184";
  ctx.fill();
  ctx.strokeStyle = "rgba(90,45,20,0.6)";
  ctx.lineWidth = 4 * u + 1;
  ctx.stroke();
  // Pick kuning di jari
  ctx.beginPath();
  ctx.moveTo(handR.x, handR.y + 10 * u);
  ctx.lineTo(handR.x + 22 * u, handR.y + 34 * u);
  ctx.lineTo(handR.x - 15 * u, handR.y + 36 * u);
  ctx.closePath();
  ctx.fillStyle = "#ffd32a";
  ctx.fill();
  ctx.strokeStyle = "#14100a";
  ctx.lineWidth = 3 * u + 1;
  ctx.stroke();

  // Kepala kartun: rahang tegas, rambut jabrik, grin gigi, anting
  ctx.save();
  ctx.translate(headX, headY);
  ctx.rotate(-0.06 + slump * 0.3 + (reducedMotion ? 0 : Math.sin(beatPhase * Math.PI * 2) * energy * 0.06));
  // Leher
  ctx.fillStyle = "#d98f5c";
  ctx.fillRect(-24 * u, headR * 0.55, 48 * u, 52 * u);
  // Wajah
  ctx.beginPath();
  ctx.moveTo(-headR * 0.82, -headR * 0.5);
  ctx.quadraticCurveTo(-headR * 0.95, headR * 0.42, -headR * 0.42, headR * 0.86);
  ctx.quadraticCurveTo(0, headR * 1.06, headR * 0.46, headR * 0.84);
  ctx.quadraticCurveTo(headR * 0.92, headR * 0.4, headR * 0.8, -headR * 0.52);
  ctx.quadraticCurveTo(0, -headR * 0.96, -headR * 0.82, -headR * 0.5);
  ctx.closePath();
  const skin = ctx.createLinearGradient(-headR, -headR, headR, headR);
  skin.addColorStop(0, "#f6c294");
  skin.addColorStop(1, "#dd925e");
  ctx.fillStyle = skin;
  ctx.fill();
  ctx.strokeStyle = "#2a1408";
  ctx.lineWidth = 6 * u + 2;
  ctx.stroke();
  // Telinga + anting ring
  ctx.beginPath();
  ctx.arc(-headR * 0.86, headR * 0.08, headR * 0.2, 0, Math.PI * 2);
  ctx.fillStyle = "#eaa878";
  ctx.fill();
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(-headR * 0.88, headR * 0.38, headR * 0.15, 0, Math.PI * 2);
  ctx.strokeStyle = "#ffd76a";
  ctx.lineWidth = 5 * u + 1;
  ctx.stroke();
  // Rambut jabrik hitam-cokelat
  ctx.fillStyle = "#241419";
  ctx.beginPath();
  ctx.moveTo(-headR * 0.9, -headR * 0.34);
  const spikes: Array<[number, number]> = [
    [-0.98, -1.02], [-0.62, -0.72], [-0.5, -1.34], [-0.18, -0.86],
    [0.02, -1.46], [0.3, -0.9], [0.58, -1.3], [0.72, -0.8], [0.94, -1.04], [0.86, -0.36],
  ];
  for (const [sx, sy] of spikes) ctx.lineTo(sx * headR, sy * headR);
  ctx.quadraticCurveTo(0, -headR * 0.52, -headR * 0.9, -headR * 0.34);
  ctx.closePath();
  ctx.fill();
  ctx.strokeStyle = "#0d060a";
  ctx.lineWidth = 5 * u + 1;
  ctx.stroke();
  // Alis miring + mata
  ctx.strokeStyle = "#1c0f08";
  ctx.lineWidth = 8 * u + 2;
  ctx.beginPath();
  ctx.moveTo(-headR * 0.58, -headR * 0.16);
  ctx.lineTo(-headR * 0.14, -headR * 0.02);
  ctx.moveTo(headR * 0.58, -headR * 0.18);
  ctx.lineTo(headR * 0.16, -headR * 0.03);
  ctx.stroke();
  ctx.fillStyle = "#fff";
  for (const dir of [-1, 1]) {
    ctx.beginPath();
    ctx.ellipse(dir * headR * 0.36, headR * 0.1, headR * 0.17, headR * 0.13, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = "#1c0f08";
    ctx.lineWidth = 4 * u + 1;
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(dir * headR * 0.36 + (slump > 0.35 ? 0 : headR * 0.04), headR * 0.11, headR * 0.065, 0, Math.PI * 2);
    ctx.fillStyle = "#14100c";
    ctx.fill();
    ctx.fillStyle = "#fff";
  }
  // Hidung
  ctx.strokeStyle = "rgba(120,60,28,0.85)";
  ctx.lineWidth = 5 * u + 1;
  ctx.beginPath();
  ctx.moveTo(headR * 0.04, headR * 0.16);
  ctx.lineTo(-headR * 0.05, headR * 0.4);
  ctx.quadraticCurveTo(headR * 0.08, headR * 0.48, headR * 0.2, headR * 0.42);
  ctx.stroke();
  // Mulut: grin gigi saat main, manyun saat miss
  if (slump > 0.35) {
    ctx.strokeStyle = "#1c0f08";
    ctx.lineWidth = 7 * u + 2;
    ctx.beginPath();
    ctx.arc(0, headR * 0.86, headR * 0.3, Math.PI * 1.18, Math.PI * 1.82);
    ctx.stroke();
    ctx.fillStyle = "rgba(140,210,255,0.95)";
    for (const [dx, dy] of [[-1.06, 0.1], [1.02, -0.04]] as const) {
      ctx.beginPath();
      ctx.ellipse(dx * headR, dy * headR + slump * 14 * u, 7 * u, 11 * u, 0.3, 0, Math.PI * 2);
      ctx.fill();
    }
  } else {
    ctx.beginPath();
    ctx.moveTo(-headR * 0.42, headR * 0.52);
    ctx.quadraticCurveTo(0, headR * (0.86 + energy * 0.12), headR * 0.46, headR * 0.5);
    ctx.quadraticCurveTo(0, headR * 0.66, -headR * 0.42, headR * 0.52);
    ctx.closePath();
    ctx.fillStyle = "#fff";
    ctx.fill();
    ctx.strokeStyle = "#1c0f08";
    ctx.lineWidth = 5 * u + 1;
    ctx.stroke();
    ctx.strokeStyle = "rgba(20,16,12,0.55)";
    ctx.lineWidth = 3 * u + 0.8;
    for (const fx of [-0.22, 0, 0.22]) {
      ctx.beginPath();
      ctx.moveTo(fx * headR, headR * 0.56);
      ctx.lineTo(fx * headR, headR * 0.72);
      ctx.stroke();
    }
  }
  // Jenggot tipis di dagu
  ctx.strokeStyle = "rgba(36,20,25,0.8)";
  ctx.lineWidth = 6 * u + 1;
  ctx.beginPath();
  ctx.arc(0, headR * 0.78, headR * 0.34, Math.PI * 0.25, Math.PI * 0.75);
  ctx.stroke();
  ctx.restore();
  ctx.restore();
}

function drawStageWall(c: CanvasRenderingContext2D, beatPulse: number): void {
  // Dinding bata gelap merah-cokelat
  const wall = c.createLinearGradient(0, 0, 0, H);
  if (starActive) {
    wall.addColorStop(0, "#123a6e");
    wall.addColorStop(0.55, "#0c2450");
    wall.addColorStop(1, "#050d20");
  } else if (encoreActive) {
    wall.addColorStop(0, "#5e1a34");
    wall.addColorStop(0.55, "#3a1024");
    wall.addColorStop(1, "#160710");
  } else {
    wall.addColorStop(0, "#571f22");
    wall.addColorStop(0.5, "#3d1a20");
    wall.addColorStop(1, "#180b10");
  }
  c.fillStyle = wall;
  c.fillRect(-16, -16, W + 32, H + 32);
  // Garis bata samar
  c.strokeStyle = "rgba(0,0,0,0.28)";
  c.lineWidth = 2;
  const bh = Math.max(34, H / 18);
  for (let y = bh; y < H * 0.86; y += bh) {
    c.beginPath(); c.moveTo(0, y); c.lineTo(W, y); c.stroke();
    const off = (Math.round(y / bh) % 2) * 60;
    for (let x = off; x < W; x += 120) {
      c.beginPath(); c.moveTo(x, y - bh); c.lineTo(x, y); c.stroke();
    }
  }
  // Graffiti besar di dinding: api hijau/kuning, bintang, zigzag,
  // lingkaran semprot — statis, cuma denyut alpha tipis ikut beat.
  const u = Math.min(H / 900, W / 1500);
  c.save();
  c.lineCap = "round";
  c.lineJoin = "round";
  const flame = (x: number, y: number, w: number, h: number, col: string): void => {
    c.beginPath();
    c.moveTo(x - w / 2, y);
    c.quadraticCurveTo(x - w * 0.62, y - h * 0.45, x - w * 0.18, y - h * 0.62);
    c.quadraticCurveTo(x - w * 0.3, y - h * 0.86, x + w * 0.06, y - h);
    c.quadraticCurveTo(x + w * 0.16, y - h * 0.7, x + w * 0.42, y - h * 0.78);
    c.quadraticCurveTo(x + w * 0.6, y - h * 0.4, x + w / 2, y);
    c.quadraticCurveTo(x, y + h * 0.07, x - w / 2, y);
    c.closePath();
    c.fillStyle = col;
    c.fill();
    c.strokeStyle = "rgba(10,6,8,0.8)";
    c.lineWidth = 5 * u + 2;
    c.stroke();
  };
  const a = 0.92; void beatPulse;
  flame(W * 0.30, H * 0.40, 190 * u + 60, 330 * u + 90, `rgba(255,140,30,${0.75 * a})`);
  flame(W * 0.30, H * 0.40, 120 * u + 36, 220 * u + 60, `rgba(255,211,42,${0.8 * a})`);
  flame(W * 0.635, H * 0.36, 150 * u + 44, 260 * u + 70, `rgba(46,213,115,${0.62 * a})`);
  flame(W * 0.635, H * 0.36, 92 * u + 26, 168 * u + 44, `rgba(182,243,77,${0.66 * a})`);
  flame(W * 0.055, H * 0.30, 120 * u + 36, 210 * u + 56, `rgba(255,71,87,${0.6 * a})`);
  // Bintang semprot + lingkaran + zigzag
  const star = (x: number, y: number, r: number, col: string): void => {
    c.beginPath();
    for (let k = 0; k <= 10; k++) {
      const ang = -Math.PI / 2 + (k * Math.PI) / 5;
      const rad = k % 2 === 0 ? r : r * 0.45;
      const px = x + Math.cos(ang) * rad, py = y + Math.sin(ang) * rad;
      if (k === 0) c.moveTo(px, py); else c.lineTo(px, py);
    }
    c.closePath();
    c.fillStyle = col;
    c.fill();
    c.strokeStyle = "rgba(10,6,8,0.85)";
    c.lineWidth = 5 * u + 2;
    c.stroke();
  };
  star(W * 0.42, H * 0.14, 54 * u + 18, "rgba(255,211,42,0.85)");
  star(W * 0.13, H * 0.52, 40 * u + 14, "rgba(58,160,255,0.8)");
  star(W * 0.93, H * 0.10, 44 * u + 15, "rgba(255,140,46,0.85)");
  c.strokeStyle = "rgba(182,243,77,0.75)";
  c.lineWidth = 9 * u + 3;
  c.beginPath();
  c.arc(W * 0.55, H * 0.13, 52 * u + 16, 0.4, 5.6);
  c.stroke();
  c.strokeStyle = "rgba(255,71,87,0.8)";
  c.beginPath();
  const zx = W * 0.16, zy = H * 0.66;
  c.moveTo(zx, zy);
  for (let k = 1; k <= 6; k++) c.lineTo(zx + k * (46 * u + 14), zy + (k % 2 ? -1 : 1) * (26 * u + 8));
  c.stroke();
  // Tulisan graffiti KEBUT! miring di dinding kiri-tengah
  c.save();
  c.translate(W * 0.275, H * 0.185);
  c.rotate(-0.09);
  c.font = `900 ${Math.round(62 * u + 22)}px system-ui, sans-serif`;
  c.textAlign = "center";
  c.textBaseline = "middle";
  c.lineWidth = 12 * u + 4;
  c.strokeStyle = "#12060a";
  c.strokeText("KEBUT!", 0, 0);
  const tg = c.createLinearGradient(0, -50 * u, 0, 50 * u);
  tg.addColorStop(0, "#ffe066");
  tg.addColorStop(0.55, "#ff9a2e");
  tg.addColorStop(1, "#ff4757");
  c.fillStyle = tg;
  c.fillText("KEBUT!", 0, 0);
  c.restore();
  c.restore();

  // Lantai panggung gelap di bawah dinding
  const floor = c.createLinearGradient(0, H * 0.8, 0, H);
  floor.addColorStop(0, "rgba(0,0,0,0)");
  floor.addColorStop(1, "rgba(0,0,0,0.72)");
  c.fillStyle = floor;
  c.fillRect(0, H * 0.8, W, H * 0.2);
}

let stageCache: HTMLCanvasElement | null = null;
let stageCacheKey = "";
function drawGraffitiStage(now: number, beatPulse: number): void {
  // Dinding graffiti + speaker itu statis: dirender sekali ke
  // offscreen (per ukuran/mode), tiap frame tinggal drawImage.
  // Gitaris + penonton tetap dinamis di atasnya.
  const key = `${W}x${H}@${DPR}|${starActive ? "star" : encoreActive ? "encore" : "normal"}`;
  if (!stageCache || stageCacheKey !== key) {
    stageCache = document.createElement("canvas");
    stageCache.width = Math.max(2, Math.round(W * DPR));
    stageCache.height = Math.max(2, Math.round(H * DPR));
    const g = stageCache.getContext("2d")!;
    g.setTransform(DPR, 0, 0, DPR, 0, 0);
    if (SHOW_CLIPART_STAGE) { drawStageWall(g, beatPulse); drawSpeakerStack(now, 0.5, g); }
    else drawDarkStageWall(g, beatPulse);
    stageCacheKey = key;
  }
  if (bandShown()) { ctx.fillStyle = "#08060f"; ctx.fillRect(0, 0, W, H); return; }
  ctx.drawImage(stageCache, 0, 0, W, H);
  if (SHOW_GUITARIST && !guitarist3d.ready) drawHeroGuitarist(now, beatPulse);

  // Penonton siluet bawah, bobbing lambat (di belakang highway)
  ctx.fillStyle = "rgba(8,5,10,0.94)";
  const crowdN = Math.max(10, Math.floor(W / 58));
  for (let i = 0; i < crowdN; i++) {
    const x = (W / crowdN) * (i + 0.5) + Math.sin(i * 12.9898) * 9;
    const bob = reducedMotion ? 0 : Math.sin(now / (encoreActive ? 380 : 620) + i * 1.37) * (phase === "playing" ? (encoreActive ? 5 : 3.2) : 1.4);
    const headR = 13 + (Math.sin(i * 78.233) * 0.5 + 0.5) * 6;
    const headY = H - 22 + bob + (i % 2) * 9;
    if (phase === "playing" && !reducedMotion && (encoreActive ? i % 2 === 0 : (combo >= 25 || starActive) && i % 3 === 0)) {
      ctx.strokeStyle = "rgba(8,5,10,0.94)";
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
}

const bandCanvas = document.getElementById("band3d") as HTMLCanvasElement;
const band3d = new Band3D(bandCanvas);
const bandShown = (): boolean => bandCanvas.classList.contains("show");
function draw(now: number): void {
  // Whammy mereda halus (~0,6 dtk) kalau analog berhenti digoyang;
  // fase gelombang jalan makin cepat ikut energi goyangan.
  if (whammyLastDrawAt > 0) {
    const dtMs = Math.min(100, now - whammyLastDrawAt);
    whammyEnergy *= Math.exp(-dtMs / 600);
    if (whammyEnergy < 0.01) whammyEnergy = 0;
    whammyPhase += (dtMs / 1000) * (3 + 17 * whammyEnergy);
  }
  whammyLastDrawAt = now;
  // Panggung 3D: backdrop, truss lampu, kerucut sorot, dinding samping,
  // penonton siluet, highway perspektif dalam. Gerakan semua pelan &
  // amplitudo kecil (kamera lerp, sorot goyang tipis, penonton bobbing
  // lambat) supaya terasa hidup tanpa bikin pusing/mabok.
  const beatPulse = reducedMotion ? 0.35
    : phase === "playing" || phase === "paused"
      ? Math.pow(1 - (((beatPhaseAt(visualSongTime() - syncOffsetMs / 1000) % 1) + 1) % 1), 2)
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
  // Panggung kartun rock: dinding graffiti, speaker kiri, gitaris
  // besar kanan, penonton bawah — highway digambar di atasnya.
  drawGraffitiStage(now, beatPulse);
  if (bandShown()) ctx.drawImage(bandCanvas, 0, 0, W, H);
  const t = phase === "menu" || phase === "over" ? -10 : visualSongTime();
  const approach = DIFF[difficulty].speed;

  // Papan highway ala Guitar Hero: permukaan ebony gelap bertekstur,
  // strip lane berwarna samar, garis pemisah + senar lane jelas, fret
  // bar mengikuti beat lagu (tipis, alpha rendah, fade di ujung jauh —
  // terasa iramanya tanpa garis kasar yang bikin pusing), rel logam
  // samping berstud, nut di ujung atas, garis pukul di receptor.
  const railGlow = Math.min(combo, 50) / 50;
  // Dinding samping papan: ketebalan fisik, papan tidak terasa kertas.
  for (const side of [-1, 1]) {
    const ex0 = side < 0 ? top.left : top.right;
    const ex1 = side < 0 ? bot.left : bot.right;
    const wallGrad = ctx.createLinearGradient(0, top.y, 0, bot.y);
    wallGrad.addColorStop(0, "#05060a");
    wallGrad.addColorStop(1, side < 0 ? "#1a140d" : "#120e0a");
    ctx.beginPath();
    ctx.moveTo(ex0, top.y);
    ctx.lineTo(ex0 + side * 13, top.y + 7);
    ctx.lineTo(ex1 + side * 17, bot.y + 4);
    ctx.lineTo(ex1, bot.y);
    ctx.closePath();
    ctx.fillStyle = wallGrad;
    ctx.fill();
  }
  // Glow luar papan: stroke tebal transparan berlapis, BUKAN shadowBlur.
  // shadowBlur di path sebesar papan + supersample 1,5x adalah operasi
  // Canvas 2D termahal di frame ini (blur software per piksel) dan di
  // Expert frame drop-nya langsung terasa sebagai note telat sampai.
  for (const [wMul, alpha] of [[3.2, 0.05], [2.1, 0.08], [1.25, 0.12]] as const) {
    highwayPath();
    ctx.strokeStyle = starActive
      ? `rgba(87,200,255,${alpha * (1 + beatPulse)})`
      : `rgba(255,166,66,${alpha * (0.7 + railGlow)})`;
    ctx.lineWidth = (14 + railGlow * 12) * wMul;
    ctx.stroke();
  }
  highwayPath();
  ctx.fillStyle = "#0b0c10";
  ctx.fill();
  highwayPath();
  const surf = ctx.createLinearGradient(top.left, 0, top.right, 0);
  surf.addColorStop(0, "#101116");
  surf.addColorStop(0.28, "#17181f");
  surf.addColorStop(0.5, "#1c1d26");
  surf.addColorStop(0.72, "#17181f");
  surf.addColorStop(1, "#101116");
  ctx.fillStyle = surf;
  ctx.fill();
  // Lapisan tekstur HD 2048 di atas permukaan (pattern supersample 4x).
  const texPattern = getBoardPattern();
  if (texPattern) {
    highwayPath();
    ctx.save();
    ctx.globalAlpha = 0; // papan datar matte: graffiti papan dimatikan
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
  // Rel samping logam ala Guitar Hero: badan rel gelap tebal, muka
  // logam terang di tepi dalam, glow amber/biru Star Power membara
  // ikut kombo, stud lampu kecil diam di sepanjang rel.
  for (const side of [-1, 1]) {
    const x0 = side < 0 ? top.left : top.right;
    const x1 = side < 0 ? bot.left : bot.right;
    ctx.lineCap = "round";
    ctx.beginPath(); ctx.moveTo(x0, top.y); ctx.lineTo(x1, bot.y);
    ctx.strokeStyle = "rgba(4,5,8,0.92)";
    ctx.lineWidth = 13;
    ctx.stroke();
    const metal = ctx.createLinearGradient(0, top.y, 0, bot.y);
    metal.addColorStop(0, "#4a4d58");
    metal.addColorStop(0.5, "#8b8fa0");
    metal.addColorStop(1, "#5a5e6c");
    ctx.beginPath(); ctx.moveTo(x0 + side * 3.5, top.y); ctx.lineTo(x1 + side * 4.5, bot.y);
    ctx.strokeStyle = metal;
    ctx.lineWidth = 3.4;
    ctx.stroke();
    ctx.beginPath(); ctx.moveTo(x0, top.y); ctx.lineTo(x1, bot.y);
    ctx.strokeStyle = starActive ? `rgba(87,200,255,${0.5 + 0.3 * beatPulse})` : `rgba(255,166,66,${0.2 + railGlow * 0.34})`;
    ctx.lineWidth = 6 + railGlow * 5;
    ctx.stroke();
    ctx.beginPath(); ctx.moveTo(x0 - side * 2.5, top.y); ctx.lineTo(x1 - side * 3, bot.y);
    ctx.strokeStyle = starActive
      ? `rgba(191,233,255,${0.75 + 0.25 * beatPulse})`
      : `rgba(255,${Math.round(236 - railGlow * 56)},${Math.round(204 - railGlow * 104)},${0.72 + railGlow * 0.28})`;
    ctx.lineWidth = 1.9 + railGlow * 1.2;
    ctx.stroke();
    // Stud rel BERGERAK ke pemain secepat note (dp/dt = 1/approach,
    // sama persis gerak note) ala Guitar Hero 2: papan terasa jalan.
    for (let i = 0; i < 9; i++) {
      const pStud = reducedMotion ? 0.08 + i * 0.115 : (((i / 9 + t / approach) % 1) + 1) % 1 * 1.1 - 0.05;
      if (pStud < 0.01 || pStud > 1.05) continue;
      const bs = getHighwayBounds(pStud);
      const sx = (side < 0 ? bs.left : bs.right) + side * 4;
      const sr = 1.6 + pStud * 2.4;
      ctx.beginPath();
      ctx.arc(sx, bs.y, sr, 0, Math.PI * 2);
      ctx.fillStyle = starActive
        ? `rgba(140,220,255,${0.55 + 0.4 * beatPulse})`
        : `rgba(255,183,80,${0.4 + railGlow * 0.45 + beatPulse * 0.15})`;
      ctx.fill();
      ctx.beginPath();
      ctx.arc(sx - sr * 0.3, bs.y - sr * 0.3, sr * 0.38, 0, Math.PI * 2);
      ctx.fillStyle = "rgba(255,252,240,0.75)";
      ctx.fill();
    }
  }
  ctx.save();
  highwayPath();
  ctx.clip(); // garis beat, kilat lane, note terpotong tepi pagar

  // Strip lane berwarna sangat samar ala Guitar Hero: tiap lane
  // bernuansa warna tombolnya, papan langsung kebaca lima jalurnya
  // tanpa jadi pelangi yang mengganggu note.
  for (let lane = 0; lane < LANES; lane++) {
    const a = getLaneCenter(lane, 0);
    const b = getLaneCenter(lane, 1.04);
    ctx.beginPath();
    ctx.moveTo(a.x - a.laneW / 2, a.y);
    ctx.lineTo(a.x + a.laneW / 2, a.y);
    ctx.lineTo(b.x + b.laneW / 2, b.y);
    ctx.lineTo(b.x - b.laneW / 2, b.y);
    ctx.closePath();
    const strip = ctx.createLinearGradient(0, a.y, 0, b.y);
    strip.addColorStop(0, LANE_COLORS[lane] + "05");
    strip.addColorStop(0.55, LANE_COLORS[lane] + "08");
    strip.addColorStop(1, LANE_COLORS[lane] + "0e");
    ctx.fillStyle = strip;
    ctx.fill();
    if (lane % 2 === 0) {
      ctx.fillStyle = "rgba(255,255,255,0.018)";
      ctx.fill();
    }
  }
  // Gerak papan ala referensi Guitar Hero: permukaan matte gelap
  // polos bersih, TIDAK ada pita/bintik tekstur bergerak. Papan
  // terasa jalan hanya dari beat-line/fret putih tipis yang
  // meluncur secepat note (di bawah) + stud lampu rel samping.
  // Serat perspektif sangat halus di atas tekstur HD: 160 garis alpha
  // rendah mengikuti arah papan (statis, tidak bergerak/berkedip) —
  // memberi arah kedalaman tanpa pola kasar yang bikin pusing.
  {
    const a = getHighwayBounds(0);
    const b = getHighwayBounds(1.04);
    for (const parity of [0, 1]) {
      ctx.beginPath();
      for (let i = parity; i < 160; i += 2) {
        const frac = (i + 0.5) / 160;
        ctx.moveTo(a.left + a.width * frac, a.y);
        ctx.lineTo(b.left + b.width * frac, b.y);
      }
      ctx.strokeStyle = parity ? "rgba(255,255,255,0.004)" : "rgba(0,0,0,0.012)";
      ctx.lineWidth = 0.7;
      ctx.stroke();
    }
  }
  // Kilau satin statis miring di tengah papan (seperti pantulan lampu
  // panggung di permukaan premium), sangat samar.
  {
    const a = getHighwayBounds(0);
    const b = getHighwayBounds(1.04);
    const sheen = ctx.createLinearGradient(a.left, 0, a.right, 0);
    sheen.addColorStop(0.32, "rgba(255,255,255,0)");
    sheen.addColorStop(0.5, "rgba(255,240,214,0.025)");
    sheen.addColorStop(0.68, "rgba(255,255,255,0)");
    ctx.beginPath();
    ctx.moveTo(a.left, a.y); ctx.lineTo(a.right, a.y);
    ctx.lineTo(b.right, b.y); ctx.lineTo(b.left, b.y);
    ctx.closePath();
    ctx.fillStyle = sheen;
    ctx.fill();
  }
  // Fret bar beat ala Guitar Hero: palang melintang mengikuti beat
  // lagu asli (grid beat-tracking / demo 168 BPM), palang birama tiap
  // 4 beat lebih tegas + takik di rel. Tipis, alpha rendah, fade di
  // ujung jauh dan sesudah receptor — irama kebaca, tidak bikin
  // pusing. Reduced-motion: palang diam di kedalaman tetap.
  {
    const drawFret = (p: number, measure: boolean, alphaMul: number): void => {
      if (p < -0.02 || p > 1.06) return;
      const bf = getHighwayBounds(p);
      const fadeTop = Math.min(1, Math.max(0, p / 0.16));
      const fadeBot = p > 1 ? Math.max(0, 1 - (p - 1) / 0.06) : 1;
      const alpha = (measure ? 0.42 : 0.22) * fadeTop * fadeBot * alphaMul;
      if (alpha <= 0.004) return;
      const wBar = (measure ? 2.6 : 1.4) * (0.55 + p * 0.75);
      ctx.beginPath();
      ctx.moveTo(bf.left, bf.y + wBar * 0.9);
      ctx.lineTo(bf.right, bf.y + wBar * 0.9);
      ctx.strokeStyle = `rgba(0,0,0,${alpha * 0.9})`;
      ctx.lineWidth = wBar;
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(bf.left, bf.y);
      ctx.lineTo(bf.right, bf.y);
      ctx.strokeStyle = starActive
        ? `rgba(160,225,255,${alpha})`
        : `rgba(255,244,222,${alpha})`;
      ctx.lineWidth = wBar;
      ctx.stroke();
      if (measure) {
        for (const side of [-1, 1]) {
          const tx = side < 0 ? bf.left : bf.right;
          ctx.beginPath();
          ctx.moveTo(tx - side * 2, bf.y);
          ctx.lineTo(tx + side * (5 + p * 5), bf.y);
          ctx.strokeStyle = starActive
            ? `rgba(140,220,255,${alpha * 1.5})`
            : `rgba(255,183,80,${alpha * 1.5})`;
          ctx.lineWidth = wBar + 0.8;
          ctx.stroke();
        }
      }
    };
    if (phase === "playing" || phase === "paused") {
      if (reducedMotion) {
        for (const [p, m] of [[0.18, false], [0.38, false], [0.58, true], [0.78, false], [0.94, false]] as Array<[number, boolean]>) drawFret(p, m, 0.8);
      } else {
        const offset = syncOffsetMs / 1000;
        if (lastSource === "demo") {
          const k0 = Math.max(0, Math.floor((t - offset) / BEAT) - 1);
          for (let k = k0; k < k0 + 40; k++) {
            const p = 1 - (k * BEAT + offset - t) / approach;
            if (p < -0.02) break;
            drawFret(p, k % 4 === 0, 1);
          }
        } else if (songBeat && songBeat.beats.length > 1) {
          const beats = songBeat.beats;
          let lo = 0, hi = beats.length - 1;
          const target = t - offset - approach * 0.1;
          while (lo < hi) { const mid = (lo + hi) >> 1; if (beats[mid]! < target) lo = mid + 1; else hi = mid; }
          for (let k = Math.max(0, lo - 1); k < beats.length; k++) {
            const p = 1 - (beats[k]! + offset - t) / approach;
            if (p < -0.02) break;
            drawFret(p, k % 4 === 0, 1);
          }
        } else {
          // Chart impor tanpa grid beat: palang tiap 0,5 dtk, lebih samar.
          const k0 = Math.max(0, Math.floor((t - offset) / 0.5) - 1);
          for (let k = k0; k < k0 + 24; k++) {
            const p = 1 - (k * 0.5 + offset - t) / approach;
            if (p < -0.02) break;
            drawFret(p, k % 4 === 0, 0.65);
          }
        }
      }
    } else {
      // Menu/hasil: palang diam, papan tidak kosong melompong.
      for (const [p, m] of [[0.16, false], [0.34, false], [0.52, true], [0.7, false], [0.86, false]] as Array<[number, boolean]>) drawFret(p, m, 0.9);
    }
  }
  // Senar di tengah tiap lane (di bawah note): warna lane samar +
  // inti terang tipis, seperti senar gitar di atas fretboard.
  for (let lane = 0; lane < LANES; lane++) {
    const a = getLaneCenter(lane, 0);
    const b = getLaneCenter(lane, 1.04);
    ctx.beginPath();
    ctx.moveTo(a.x, a.y);
    ctx.lineTo(b.x, b.y);
    ctx.strokeStyle = (starActive ? "#57c8ff" : LANE_COLORS[lane]!) + "30";
    ctx.lineWidth = 2.2;
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(a.x, a.y);
    ctx.lineTo(b.x, b.y);
    ctx.strokeStyle = "rgba(255,250,238,0.16)";
    ctx.lineWidth = 0.9;
    ctx.stroke();
  }
  // Isian warna kolom lane saat ditekan DIMATIKAN (permintaan pengguna:
  // warna-warni bikin pusing). Papan tetap gelap netral saat tombol
  // ditahan; indikasi pencet hanya di receptor.
  // Garis pemisah lane JELAS: alur gelap + garis terang di atasnya,
  // lima jalur kebaca sekilas walau note lagi rapat.
  for (let lane = 1; lane < LANES; lane++) {
    const a = getHighwayBounds(0);
    const b = getHighwayBounds(1.04);
    const ax = a.left + (a.width / LANES) * lane;
    const bx = b.left + (b.width / LANES) * lane;
    ctx.beginPath();
    ctx.moveTo(ax, a.y);
    ctx.lineTo(bx, b.y);
    ctx.strokeStyle = "rgba(0,0,0,0.55)";
    ctx.lineWidth = 3;
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(ax, a.y);
    ctx.lineTo(bx, b.y);
    ctx.strokeStyle = starActive ? "rgba(160,225,255,0.34)" : "rgba(255,246,230,0.26)";
    ctx.lineWidth = 1.3;
    ctx.stroke();
  }
  // Garis pukul melintang di receptor: patokan mata kapan note kena.
  {
    const bh = getHighwayBounds(1);
    ctx.beginPath();
    ctx.moveTo(bh.left, bh.y + 2);
    ctx.lineTo(bh.right, bh.y + 2);
    ctx.strokeStyle = "rgba(0,0,0,0.5)";
    ctx.lineWidth = 3;
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(bh.left, bh.y);
    ctx.lineTo(bh.right, bh.y);
    ctx.strokeStyle = starActive
      ? `rgba(160,225,255,${0.4 + 0.3 * beatPulse})`
      : `rgba(255,240,214,${0.3 + 0.18 * beatPulse})`;
    ctx.lineWidth = 1.8;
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
    pearl.addColorStop(0, "rgba(255,252,244,0.22)");
    pearl.addColorStop(0.6, "rgba(226,216,196,0.14)");
    pearl.addColorStop(1, "rgba(190,178,152,0.22)");
    ctx.fillStyle = pearl;
    if (kind === "double") {
      for (const off of [-0.14, 0.14]) {
        ctx.beginPath();
        ctx.ellipse(cx + bi.width * off, bi.y, Math.max(0.1, r * 0.62), Math.max(0.1, r * 0.36), 0, 0, Math.PI * 2);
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
  // Ekor hold + note puck bulat (jauh dulu), fade sesudah receptor
  // Note terlihat: slice jendela waktu saja (tanpa filter+sort semua
  // note tiap frame), digambar jauh-dulu = urutan waktu terbalik.
  const visStart = noteLowerBound(t - 4.15);
  const visEnd = noteLowerBound(t + approach);
  for (let vi = visEnd - 1; vi >= visStart; vi--) {
    const n = notes[vi]!;
    const dtv = noteTime(n) - t;
    if (dtv <= -Math.max(0.3, n.hold + 0.15)) continue;
    const p = 1 - (noteTime(n) - t) / approach;
    const c = getLaneCenter(n.lane, p);
    const rx = Math.max(1, Math.min(c.laneW * 0.38, 50));
    // Rasio tinggi/lebar 0,95 konsisten atas-bawah: note terbaca bulat
    // tegak, tidak gepeng seperti koin rebah yang bikin pusing, dan
    // pas masuk ring receptor (rasio 0,95) saat sampai garis pukul.
    const ry = Math.max(0.6, rx * 0.45);
    const fade = n.holding ? 1 : p > 1 ? Math.max(0, 1 - (p - 1) / 0.07) : 1; // ekor hold tetap menyala walau kepala note sudah lewat receptor
    if (fade <= 0) continue;
    const noteColor = starActive ? "#45c8ff" : n.star ? "#2e9bff" : LANE_COLORS[n.lane]!;
    ctx.globalAlpha = fade * (n.missed ? 0.35 : 1);
    if (n.hold > 0 && !n.holdDone && !n.missed) {
      const pEnd = 1 - (noteTime(n) + n.hold - t) / approach;
      const e = getLaneCenter(n.lane, Math.max(0, pEnd));
      const activeHold = n.holding && laneDown[n.lane] && phase === "playing";
      if (activeHold) {
        // Ekor menyala selama ditahan: dari receptor ke ujung ekor,
        // berkilau sewarna lane, berdenyut pelan. Ukuran ikut kombo.
        const s = getLaneCenter(n.lane, 1);
        const fs = fireScale();
        const pulse = reducedMotion ? 0.5 : 0.5 + 0.5 * Math.sin(now / 85 + n.lane * 1.7);
        // Warna ekor mengikuti lane-nya sendiri (noteColor sudah
        // biru saat Star Power): luar warna lane, makin ke inti
        // makin terang berkilau keputihan sewarna lane.
        const layers: Array<[number, string, string]> = [
          [0.82 + 0.12 * pulse, rgbaOf(noteColor, 0.55), rgbaOf(noteColor, 0.08)],
          [0.58 + 0.07 * pulse, rgbaOf(noteColor, 0.8, 0.12), rgbaOf(noteColor, 0.16, 0.12)],
          [0.34, rgbaOf(noteColor, 0.92, 0.38), rgbaOf(noteColor, 0.32, 0.38)],
          [0.15, rgbaOf(noteColor, 0.85, 0.78), rgbaOf(noteColor, 0.35, 0.65)],
        ];
        ctx.lineCap = "round";
        ctx.save();
        ctx.globalCompositeOperation = "lighter";
        // Whammy: ekor jadi gelombang besar sewarna lane, amplitudo
        // ikut energi goyangan analog (maks ~46 px), nol di receptor
        // dan di ujung ekor. Gelombang dibatasi lane setempat: di
        // tiap titik, amplitudo maks 52% dari setengah lebar lane
        // (minus margin tepi), dan setengah lebar ekor/glow hanya
        // boleh memakai sisa ruangnya. Jadi amplitudo + setengah
        // lebar stroke tidak pernah melewati batas lane, di ujung
        // atas papan yang sempit gelombang mengecil mengikuti lane,
        // di bawah tetap besar. Tanpa goyangan ekor lurus.
        const wSeg = 32;
        const fsCap = Math.min(fs, 1.45);
        const pTailEnd = Math.max(0, pEnd);
        const tailGeom = (u: number): { x: number; y: number; localRx: number; allowedHalf: number } => {
          const center = getLaneCenter(n.lane, 1 + (pTailEnd - 1) * u);
          const localRx = Math.max(1, Math.min(center.laneW * 0.38, 50));
          const maxHalf = Math.max(1, center.laneW / 2 - Math.max(2, center.laneW * 0.02));
          const amp = Math.min(
            whammyFx() * 46 * Math.sin(u * Math.PI),
            maxHalf * 0.52,
          );
          const off = Math.sin(u * Math.PI * 3 - whammyPhase) * amp;
          return {
            x: center.x + off,
            y: center.y,
            localRx,
            allowedHalf: Math.max(1, maxHalf - amp),
          };
        };
        const tailPoint = (u: number): [number, number] => {
          const g = tailGeom(u);
          return [g.x, g.y];
        };
        // Stroke per segmen: lebar garis canvas konstan sepanjang
        // path, jadi tiap segmen digambar sendiri dengan lebar
        // dibatasi ruang lane di kedua ujung segmen itu.
        const strokeTail = (style: string | CanvasGradient, widthMul: number): void => {
          ctx.strokeStyle = style;
          for (let i = 0; i < wSeg; i++) {
            const a = tailGeom(i / wSeg);
            const b = tailGeom((i + 1) / wSeg);
            const mid = tailGeom((i + 0.5) / wSeg);
            ctx.beginPath();
            ctx.moveTo(a.x, a.y);
            ctx.lineTo(b.x, b.y);
            ctx.lineWidth = Math.min(
              mid.localRx * widthMul * fsCap,
              2 * Math.min(a.allowedHalf, b.allowedHalf),
            );
            ctx.stroke();
          }
        };
        if (whammyFx() > 0.05) {
          // Glow lebar ekstra di belakang gelombang, tetap di lane.
          strokeTail(
            rgbaOf(noteColor, 0.22 * whammyFx(), 0.1),
            1.5 + 1.3 * whammyFx(),
          );
        }
        for (const [wMul, c0, c1] of layers) {
          const grad = ctx.createLinearGradient(s.x, s.y, e.x, e.y);
          grad.addColorStop(0, c0);
          grad.addColorStop(1, c1);
          strokeTail(grad, wMul * (1 + 0.9 * whammyFx()));
        }
        ctx.restore();
        // Partikel api naik dari receptor + sepanjang ekor (dithrottle).
        // Whammy bikin semburan jauh lebih rapat dan banyak.
        if (now - lastFlameAt[n.lane]! > Math.max(14, 42 - 28 * whammyFx())) {
          lastFlameAt[n.lane] = now;
          spawnFlames(s.x, s.y - 6, Math.round((3 + 7 * whammyFx()) * fs), 30 + 26 * whammyFx(), (150 + 130 * whammyFx()) * fs, (8 + 6 * whammyFx()) * fs, starActive, noteColor);
          const k = Math.random() * 0.75;
          const [fx, fy] = tailPoint(k);
          spawnFlames(fx, fy, 2 + Math.round(4 * whammyFx()), 16 + 18 * whammyFx(), (105 + 90 * whammyFx()) * fs, 6 * fs, starActive, noteColor);
        }
      } else {
        ctx.beginPath();
        ctx.moveTo(c.x, c.y);
        ctx.lineTo(e.x, e.y);
        ctx.strokeStyle = noteColor + "80";
        ctx.lineWidth = rx * 0.72;
        ctx.lineCap = "butt";
        ctx.stroke();
        // Inti terang sewarna lane: petunjuk ekor bakal menyala saat ditahan.
        ctx.beginPath();
        ctx.moveTo(c.x, c.y);
        ctx.lineTo(e.x, e.y);
        ctx.strokeStyle = rgbaOf(noteColor, 0.35, 0.3);
        ctx.lineWidth = rx * 0.24;
        ctx.stroke();
      }
    }
    if ((n.hit && n.hold === 0) || (n.hit && n.holdDone) || (n.holding && p > 1.03)) { ctx.globalAlpha = 1; continue; }
    // Puck tebal 3D: bayangan di papan, dinding sisi gelap, muka atas
    // gradasi terang, inti putih. Ketebalan ikut skala perspektif.
    const thick = Math.max(2, rx * 0.16);
    if (!n.missed) {
      // Glow tipis sewarna note di papan (depth, bukan flat oval)
      ctx.beginPath();
      ctx.ellipse(c.x, c.y + thick * 0.6, Math.max(0.1, rx * 1.22), Math.max(0.1, ry * 1.35), 0, 0, Math.PI * 2);
      ctx.fillStyle = noteColor + "2e";
      ctx.fill();
    }
    ctx.beginPath();
    ctx.ellipse(c.x, c.y + thick + ry * 0.55, Math.max(0.1, rx * 1.04), Math.max(0.1, ry * 0.92), 0, 0, Math.PI * 2);
    ctx.fillStyle = "rgba(0,0,0,0.45)";
    ctx.fill();
    // Dinding sisi puck
    ctx.beginPath();
    ctx.moveTo(c.x - rx, c.y);
    ctx.lineTo(c.x - rx, c.y + thick);
    ctx.ellipse(c.x, c.y + thick, Math.max(0.1, rx), Math.max(0.1, ry), 0, Math.PI, 0, true);
    ctx.lineTo(c.x + rx, c.y);
    ctx.ellipse(c.x, c.y, Math.max(0.1, rx), Math.max(0.1, ry), 0, 0, Math.PI, false);
    ctx.closePath();
    ctx.fillStyle = n.missed ? "#2c2c34" : shade(noteColor, 0.42);
    ctx.fill();
    // Muka atas
    const face = ctx.createRadialGradient(c.x - rx * 0.3, c.y - ry * 0.5, rx * 0.1, c.x, c.y, rx * 1.15);
    if (n.missed) {
      face.addColorStop(0, "#6a6a76");
      face.addColorStop(1, "#44444e");
    } else {
      face.addColorStop(0, shade(noteColor, 1.45));
      face.addColorStop(0.55, noteColor);
      face.addColorStop(1, shade(noteColor, 0.72));
    }
    ctx.beginPath();
    ctx.ellipse(c.x, c.y, Math.max(0.1, rx), Math.max(0.1, ry), 0, 0, Math.PI * 2);
    ctx.fillStyle = face;
    ctx.fill();
    ctx.strokeStyle = "rgba(255,255,255,0.85)";
    ctx.lineWidth = Math.max(1.2, rx * 0.055);
    ctx.stroke();
    // Rim terang atas + specular kecil: puck terasa timbul
    ctx.beginPath();
    ctx.ellipse(c.x, c.y - ry * 0.08, Math.max(0.1, rx * 0.9), Math.max(0.1, ry * 0.82), 0, Math.PI * 1.08, Math.PI * 1.92);
    ctx.strokeStyle = "rgba(255,255,255,0.75)";
    ctx.lineWidth = Math.max(1, rx * 0.045);
    ctx.stroke();
    ctx.beginPath();
    ctx.ellipse(c.x - rx * 0.34, c.y - ry * 0.42, Math.max(0.1, rx * 0.22), Math.max(0.1, ry * 0.2), -0.4, 0, Math.PI * 2);
    ctx.fillStyle = "rgba(255,255,255,0.55)";
    ctx.fill();
    if (n.solo && !n.missed) {
      // Cincin emas: ini note bagian SOLO.
      ctx.beginPath();
      ctx.ellipse(c.x, c.y, Math.max(0.1, rx * 1.14), Math.max(0.1, ry * 1.14), 0, 0, Math.PI * 2);
      ctx.strokeStyle = "rgba(255,215,106,0.9)";
      ctx.lineWidth = Math.max(1.6, rx * 0.09);
      ctx.stroke();
    }
    if (n.star && !n.missed) {
      // Bintang putih di tengah note frasa Star Power.
      ctx.beginPath();
      const sr = rx * 0.52;
      for (let i = 0; i < 10; i++) {
        const ang = -Math.PI / 2 + (i * Math.PI) / 5;
        const rad = i % 2 === 0 ? sr : sr * 0.45;
        const px = c.x + Math.cos(ang) * rad;
        const py = c.y + Math.sin(ang) * rad * 0.95;
        if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
      }
      ctx.closePath();
      ctx.fillStyle = "rgba(255,255,255,0.96)";
      ctx.fill();
    } else {
      ctx.beginPath();
      ctx.ellipse(c.x, c.y, Math.max(0.1, rx * 0.42), Math.max(0.1, ry * 0.42), 0, 0, Math.PI * 2);
      ctx.fillStyle = "rgba(255,255,255,0.92)";
      ctx.fill();
    }
    ctx.globalAlpha = 1;
  }
  ctx.restore();


  // Fade-out 20% teratas highway: papan menyatu ke latar gelap,
  // bukan terpotong garis putih lurus di horizon.
  {
    const fadeH = (bot.y - top.y) * 0.2;
    const fadeGrad = ctx.createLinearGradient(0, top.y - 2, 0, top.y + fadeH);
    fadeGrad.addColorStop(0, "rgba(8,11,20,0.98)");
    fadeGrad.addColorStop(0.55, "rgba(8,11,20,0.72)");
    fadeGrad.addColorStop(1, "rgba(8,11,20,0)");
    ctx.beginPath();
    ctx.moveTo(top.left - 22, top.y - 4);
    ctx.lineTo(top.right + 22, top.y - 4);
    const fb = getHighwayBounds(0.2);
    ctx.lineTo(fb.right + 22, top.y + fadeH);
    ctx.lineTo(fb.left - 22, top.y + fadeH);
    ctx.closePath();
    ctx.fillStyle = fadeGrad;
    ctx.fill();
  }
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
        : starActive ? 0.46
        : combo >= 30 ? 0.34 : 0;
      if (intensity <= 0) continue;
      const c = getLaneCenter(lane, 1);
      const rx = Math.min(c.laneW * 0.4, 54, (W / LANES) * 0.44);
      const hBase = Math.min(150, (40 + 30 * fs) * intensity * (activeHold ? 1 + 0.7 * whammyFx() : 1));
      for (const [off, wMul, hMul, seed] of [[-0.48, 0.62, 0.72, 1.3], [0, 0.85, 1, 0], [0.48, 0.62, 0.8, 2.6]] as const) {
        const sway = Math.sin(now / 110 + lane * 2.1 + seed) * rx * 0.16;
        const flick = 0.88 + 0.12 * Math.sin(now / 67 + seed * 3 + lane);
        const h = hBase * hMul * flick;
        const w = rx * wMul * (0.8 + 0.3 * intensity);
        const bx = c.x + off * rx;
        const by = c.y + rx * 0.18;
        const recColor = starActive ? "#2e9bff" : LANE_COLORS[lane]!;
        const layers: Array<[number, string]> = [
          [1, rgbaOf(recColor, 0.34)],
          [0.68, rgbaOf(recColor, 0.45, 0.15)],
          [0.4, rgbaOf(recColor, 0.6, 0.5)],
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

  // Receptor tanpa huruf: ukuran dibatasi agar selalu muat viewport.
  // Pas kena receptor MENGHENTAK: gepeng melebar (squash) lalu memantul
  // balik berosilasi reda — "tas!" terasa di tombolnya.
  for (let lane = 0; lane < LANES; lane++) {
    const c = getLaneCenter(lane, 1);
    const rxBase = Math.min(c.laneW * 0.4, 54, (W / LANES) * 0.44);
    const down = laneDown[lane];
    const hitAge = now - laneHitAt[lane]!;
    const punch = hitAge < 520
      ? Math.exp(-hitAge / 120) * Math.cos(hitAge / 52) : 0;
    const glow = hitAge < 700 ? 1 - hitAge / 700 : 0; // receptor menyala 700ms sesudah kena
    const rx = rxBase * (1 + 0.16 * punch);
    const ry = Math.max(2, rxBase * 0.45 * (1 - 0.12 * punch));
    // Alas receptor tebal: bayangan + dinding sisi, tombol terasa fisik.
    ctx.beginPath();
    ctx.ellipse(c.x, c.y + ry * 0.72, Math.max(0.1, rx), Math.max(0.1, ry * 0.82), 0, 0, Math.PI * 2);
    ctx.fillStyle = "rgba(0,0,0,0.5)";
    ctx.fill();
    ctx.beginPath();
    ctx.ellipse(c.x, c.y + ry * 0.34, Math.max(0.1, rx), Math.max(0.1, ry), 0, 0, Math.PI * 2);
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
      ctx.ellipse(c.x, c.y, Math.max(0.1, haloR), Math.max(0.1, haloR * 0.45), 0, 0, Math.PI * 2);
      ctx.fillStyle = halo;
      ctx.globalAlpha = 0.85 * glow;
      ctx.fill();
      ctx.restore();
    }
    ctx.beginPath();
    ctx.ellipse(c.x, c.y, Math.max(0.1, rx), Math.max(0.1, ry), 0, 0, Math.PI * 2);
    const recFace = ctx.createRadialGradient(c.x - rx * 0.3, c.y - ry * 0.55, rx * 0.12, c.x, c.y, rx * 1.15);
    if (down || glow > 0.12) {
      recFace.addColorStop(0, shade(LANE_COLORS[lane]!, 1.5));
      recFace.addColorStop(0.55, LANE_COLORS[lane]!);
      recFace.addColorStop(1, shade(LANE_COLORS[lane]!, 0.68));
    } else {
      recFace.addColorStop(0, "#26262f");
      recFace.addColorStop(0.6, "#14141a");
      recFace.addColorStop(1, "#0a0a0f");
    }
    ctx.fillStyle = recFace;
    ctx.fill();
    if (glow > 0.35) {
      // Inti putih panas sesaat sesudah kena.
      ctx.beginPath();
      ctx.ellipse(c.x, c.y, Math.max(0.1, rx * 0.72), Math.max(0.1, ry * 0.72), 0, 0, Math.PI * 2);
      ctx.fillStyle = `rgba(255,255,255,${(0.85 * (glow - 0.35) / 0.65).toFixed(3)})`;
      ctx.fill();
    }
    ctx.strokeStyle = glow > 0.15 ? "#ffffff" : LANE_COLORS[lane]!;
    ctx.lineWidth = 3 + 4 * glow;
    ctx.stroke();
    // Rim + inner highlight tombol
    ctx.beginPath();
    ctx.ellipse(c.x, c.y - ry * 0.1, Math.max(0.1, rx * 0.88), Math.max(0.1, ry * 0.8), 0, Math.PI * 1.1, Math.PI * 1.9);
    ctx.strokeStyle = "rgba(255,255,255,0.5)";
    ctx.lineWidth = 1.6;
    ctx.stroke();
    ctx.beginPath();
    ctx.ellipse(c.x - rx * 0.34, c.y - ry * 0.44, Math.max(0.1, rx * 0.2), Math.max(0.1, ry * 0.18), -0.4, 0, Math.PI * 2);
    ctx.fillStyle = "rgba(255,255,255,0.4)";
    ctx.fill();
  }
  // Ledakan hit "tas tas tas": flash radial + shockwave dobel mengembang
  // cepat + cincin receptor. Semua additive, fade <450ms.
  // Kalau WebGPU aktif, flash/shockwave/partikel/api digambar GPU
  // (buildGpuItems di bawah) — di sini array-nya tetap diprune, tapi
  // gambar Canvas 2D-nya dilewati supaya tidak dobel.
  const gpuDraw = gpuFx.active;
  ctx.save();
  ctx.globalCompositeOperation = "lighter";
  flashes = flashes.filter((f) => now - f.born < 420);
  for (const f of gpuDraw ? [] as Flash[] : flashes) {
    const k = (now - f.born) / 420;
    const r = f.maxR * (0.35 + 0.65 * k);
    const g = ctx.createRadialGradient(f.x, f.y, 0, f.x, f.y, r);
    g.addColorStop(0, "rgba(255,255,255,0.85)");
    g.addColorStop(0.35, f.color);
    g.addColorStop(1, "rgba(255,140,46,0)");
    ctx.beginPath();
    ctx.ellipse(f.x, f.y, Math.max(0.1, r), Math.max(0.1, r * 0.45), 0, 0, Math.PI * 2);
    ctx.fillStyle = g;
    ctx.globalAlpha = 0.95 * (1 - k) * (1 - k);
    ctx.fill();
  }
  shockwaves = shockwaves.filter((s) => now - s.born - s.delay < 650);
  for (const s of gpuDraw ? [] as Shockwave[] : shockwaves) {
    const age = now - s.born - s.delay;
    if (age < 0) continue;
    const k = age / 650;
    const ease = 1 - Math.pow(1 - k, 3); // meledak cepat lalu melambat
    const rx = 12 + (s.maxR - 12) * ease;
    ctx.beginPath();
    ctx.ellipse(s.x, s.y, Math.max(0.1, rx), Math.max(0.1, rx * 0.95), 0, 0, Math.PI * 2);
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
    const rx = Math.min(c.laneW * 0.4, 54) * (1 + k * 1.15);
    const ry = rx * 0.6;
    ctx.save();
    ctx.globalCompositeOperation = "lighter";
    ctx.beginPath();
    ctx.ellipse(c.x, c.y, Math.max(0.1, rx), Math.max(0.1, ry), 0, 0, Math.PI * 2);
    ctx.fillStyle = g.color;
    ctx.globalAlpha = 0.9 * (1 - k) * (1 - k);
    ctx.fill();
    ctx.beginPath();
    ctx.ellipse(c.x, c.y, Math.max(0.1, rx * 0.45), Math.max(0.1, ry * 0.45), 0, 0, Math.PI * 2);
    ctx.fillStyle = "#ffffff";
    ctx.globalAlpha = 0.95 * (1 - k);
    ctx.fill();
    ctx.restore();
  }
  rings = rings.filter((r) => now - r.born < 600);
  for (const r of rings) {
    const k = (now - r.born) / 600;
    const c = getLaneCenter(r.lane, 1);
    const rx = Math.min(c.laneW * 0.4, 54) * (1 + k * 0.85);
    ctx.beginPath();
    ctx.ellipse(c.x, c.y, Math.max(0.1, rx), Math.max(0.1, rx * 0.62), 0, 0, Math.PI * 2);
    ctx.strokeStyle = r.color;
    ctx.globalAlpha = 0.85 * (1 - k);
    ctx.lineWidth = 5 * (1 - k) + 0.8;
    ctx.stroke();
    ctx.globalAlpha = 1;
  }
  // Percikan streak + bintang sparkle berputar beterbangan.
  particles = particles.filter((pt) => now - pt.born < pt.life);
  if (particles.length && !gpuDraw) {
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
  if (flames.length && !gpuDraw) {
    ctx.save();
    ctx.globalCompositeOperation = "lighter";
    for (const f of flames) {
      const age = (now - f.born) / 1000;
      const k = (now - f.born) / f.life;
      const x = f.x + f.vx * age + Math.sin(now / 130 + f.seed) * 5 * k;
      const y = f.y + f.vy * age * (1 - 0.35 * k);
      const r = f.r * (1 - k * 0.75);
      if (r <= 0.4) continue;
      const layers: Array<[number, string]> = f.color
        ? [[1, rgbaOf(f.color, 1).slice(0, -2)], [0.62, rgbaOf(f.color, 1, 0.3).slice(0, -2)], [0.34, rgbaOf(f.color, 1, 0.7).slice(0, -2)]]
        : f.star
          ? [[1, "rgba(24,110,255,"], [0.62, "rgba(87,200,255,"], [0.34, "rgba(230,248,255,"]]
          : k < 0.35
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
  // Firework ending: roket naik lalu meledak, terus berlanjut selama
  // layar hasil tampil (panel hasil dibuat tembus pandang).
  if (phase === "over" && !endFailed && now - lastFireworkAt > 420) {
    lastFireworkAt = now;
    spawnFirework();
  }
  if (fireworks.length) {
    ctx.save();
    ctx.globalCompositeOperation = "lighter";
    const alive: Firework[] = [];
    for (const f of fireworks) {
      const ageMs = now - f.born;
      if (ageMs >= f.life) {
        explodeFirework(f, now);
        continue;
      }
      alive.push(f);
      const age = ageMs / 1000;
      const x = f.x + f.vx * age;
      const y = f.y + f.vy * age + 190 * age * age;
      // Ekor roket: streak ke bawah + kepala menyala.
      const tail = ctx.createLinearGradient(x, y, x - f.vx * 0.09, y + 64);
      tail.addColorStop(0, f.color);
      tail.addColorStop(1, "rgba(255,190,90,0)");
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(x - f.vx * 0.09, y + 64);
      ctx.strokeStyle = tail;
      ctx.lineWidth = 3;
      ctx.lineCap = "round";
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(x, y, 4.2, 0, Math.PI * 2);
      ctx.fillStyle = "#ffffff";
      ctx.fill();
      if (!reducedMotion && Math.random() < 0.55) {
        particles.push({
          x, y: y + 8, vx: (Math.random() - 0.5) * 36, vy: 40 + Math.random() * 60,
          born: now, life: 380 + Math.random() * 260,
          r: 1.6 + Math.random() * 1.8, color: "#ffcf7a",
          kind: "spark", rot: 0, vr: 0,
        });
      }
    }
    fireworks = alive;
    ctx.restore();
  }
  ctx.restore(); // tutup getar layar
  // Vignette biru berdenyut di tepi layar selama Star Power aktif.
  if (starActive && phase === "playing") {
    const vg = ctx.createRadialGradient(W / 2, H / 2, Math.min(W, H) * 0.34, W / 2, H / 2, Math.max(W, H) * 0.72);
    vg.addColorStop(0, "rgba(46,155,255,0)");
    vg.addColorStop(1, `rgba(24,110,255,${0.26 + 0.14 * beatPulse})`);
    ctx.fillStyle = vg;
    ctx.fillRect(0, 0, W, H);
  }
  if (judgeText && phase !== "paused") {
    const age = now - judgeAt;
    judgeEl.style.opacity = age > 980 ? "0" : String((judgeText === "MISS" ? 0.55 : 1) * (1 - Math.max(0, age - 680) / 300));
  }
}


// ---------- Layer efek WebGPU ----------
// Mengubah array efek yang sama (flames/particles/flashes/shockwaves/
// fireworks) jadi item instanced buat GPU. Posisi dihitung dengan rumus
// yang sama persis seperti gambar Canvas 2D-nya, jadi rasa hit-nya
// identik — cuma lebih rapat, lebih halus, dan glow-nya additive HD.
const hexRgbCache = new Map<string, [number, number, number]>();
function hexRgb(hex: string): [number, number, number] {
  let v = hexRgbCache.get(hex);
  if (!v) {
    const n = parseInt(hex.slice(1), 16);
    v = [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
    hexRgbCache.set(hex, v);
  }
  return v;
}
function buildGpuItems(now: number): GpuFxItem[] {
  const items: GpuFxItem[] = [];
  const push = (x: number, y: number, sx: number, sy: number, hex: string, a: number, rot: number, kind: number): void => {
    if (a <= 0.004 || sx <= 0.3 || sy <= 0.3) return;
    const [r, g, b] = hexRgb(hex);
    items.push({ x, y, sx, sy, r, g, b, a: Math.min(1, a), rot, kind });
  };
  for (const f of flashes) {
    const k = (now - f.born) / 420;
    if (k < 0 || k >= 1) continue;
    const r = f.maxR * (0.35 + 0.65 * k);
    push(f.x, f.y, r, r * 0.66, f.color, 0.95 * (1 - k) * (1 - k), 0, FX_GLOW);
  }
  for (const s of shockwaves) {
    const age = now - s.born - s.delay;
    if (age < 0 || age >= 650) continue;
    const k = age / 650;
    const ease = 1 - Math.pow(1 - k, 3);
    const rx = 12 + (s.maxR - 12) * ease;
    push(s.x, s.y, rx, rx * 0.62, s.color, 0.95 * (1 - k), 0, FX_RING);
  }
  for (const pt of particles) {
    const age = (now - pt.born) / 1000;
    const k = (now - pt.born) / pt.life;
    if (k < 0 || k >= 1) continue;
    const x = pt.x + pt.vx * age;
    const y = pt.y + pt.vy * age + 260 * age * age;
    if (pt.kind === "spark") {
      const vy = pt.vy + 520 * age;
      const len = Math.hypot(pt.vx, vy) * 0.055 + 7;
      push(x, y, len, pt.r * (1 - k * 0.5) * 1.7, pt.color, 0.95 * (1 - k), Math.atan2(vy, pt.vx), FX_STREAK);
      push(x, y, pt.r * 2.4, pt.r * 2.4, "#ffffff", 0.8 * (1 - k), 0, FX_GLOW);
    } else {
      const scale = Math.sin(Math.min(1, k * 1.15) * Math.PI);
      const r = pt.r * (0.35 + 0.85 * scale) * 1.25;
      push(x, y, r, r, pt.color, 0.95 * (1 - k * k), pt.rot + pt.vr * age, FX_STAR);
    }
  }
  for (const f of flames) {
    const age = (now - f.born) / 1000;
    const k = (now - f.born) / f.life;
    if (k < 0 || k >= 1) continue;
    const x = f.x + f.vx * age + Math.sin(now / 130 + f.seed) * 5 * k;
    const y = f.y + f.vy * age * (1 - 0.35 * k);
    const r = f.r * (1 - k * 0.75);
    const hex = f.color ?? (f.star ? "#2e9bff" : k < 0.35 ? "#ff8c1e" : "#ff5014");
    push(x, y, r * 1.2, r * 2.0, hex, 0.72 * (1 - k), Math.sin(now / 160 + f.seed) * 0.16, FX_FLAME);
  }
  // Halo glow di receptor yang baru kena + semua receptor saat Star Power.
  for (let lane = 0; lane < LANES; lane++) {
    const c = getLaneCenter(lane, 1);
    const hitAge = now - laneHitAt[lane]!;
    if (hitAge < 300) {
      const k = hitAge / 300;
      push(c.x, c.y, c.laneW * 0.62, c.laneW * 0.4, starActive ? "#57c8ff" : LANE_COLORS[lane]!, 0.55 * (1 - k), 0, FX_GLOW);
    } else if (starActive && phase === "playing") {
      push(c.x, c.y - 6, c.laneW * 0.5, c.laneW * 0.34, "#2e9bff", 0.16 + 0.07 * Math.sin(now / 180 + lane), 0, FX_GLOW);
    }
  }
  // Kepala + ekor roket firework sebagai glow/streak GPU.
  for (const f of fireworks) {
    const age = (now - f.born) / 1000;
    const x = f.x + f.vx * age;
    const y = f.y + f.vy * age + 190 * age * age;
    push(x, y + 26, 5, 34, f.color, 0.5, Math.atan2(1, f.vx / 240) - Math.PI / 2, FX_STREAK);
    push(x, y, 15, 15, f.color, 0.9, 0, FX_GLOW);
  }
  // Bara ambient naik pelan saat kombo panas / Star Power (deterministik,
  // tanpa state): panggung terasa hidup, geraknya lambat tidak pusing.
  if (phase === "playing" && (combo >= 20 || starActive) && !reducedMotion) {
    const half = Math.min(W * 0.34, 320);
    const count = starActive ? 90 : 56;
    for (let i = 0; i < count; i++) {
      const seed = i * 137.508;
      const speed = 26 + (i % 7) * 7;
      const rise = (now / 1000 * speed + seed * 3.1) % (H * 0.78);
      const x = W / 2 + Math.sin(seed) * half + Math.sin(now / 900 + seed) * 9;
      const y = H - 30 - rise;
      const tw = 0.35 + 0.65 * Math.abs(Math.sin(now / 420 + seed * 2.0));
      const fade = Math.sin(Math.min(1, rise / (H * 0.78)) * Math.PI);
      push(x, y, 3.4, 5.2, starActive ? "#57c8ff" : "#ffab4a", 0.34 * tw * fade, 0, FX_FLAME);
    }
  }
  return items;
}

// ---------- Input ----------
window.addEventListener("keydown", (e) => {
  if (e.repeat) return;
  if (latencyOpen) {
    if (e.code === "Escape") { closeLatency(); return; }
    if (e.code === "Space" || KEY_TO_LANE[e.code] !== undefined) {
      e.preventDefault();
      latencyTap(e.timeStamp);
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
    if (e.code === "Space") { e.preventDefault(); activateStarPower(); return; }
    if (e.code === "BracketLeft") { setSyncOffsetMs(syncOffsetMs - 50, true); return; }
    if (e.code === "BracketRight") { setSyncOffsetMs(syncOffsetMs + 50, true); return; }
  }
  if (e.code === "ShiftRight" && phase === "playing" &&
      laneDown.some(Boolean)) { strumHit(e.timeStamp); return; }
  // Enter = tombol Start keyboard: jeda saat main, lanjut saat jeda
  // (countdown yang sama dengan tombol layar). Esc/P tetap jalan.
  if (e.code === "Escape" || e.code === "KeyP" || e.code === "Enter") {
    if (e.code === "Enter") e.preventDefault();
    if (phase === "playing" || phase === "countdown") pauseGame();
    else if (phase === "paused") resumeGame();
    return;
  }
  const lane = KEY_TO_LANE[e.code];
  if (lane !== undefined) {
    e.preventDefault();
    laneKeyDown[lane] = true;
    pressLane(lane, false, e.timeStamp);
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
  pressLane(lane, false, e.timeStamp);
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
// Dipolling dari setInterval 4 ms TERPISAH dari render: dulu cuma
// sekali per frame rAF, jadi pencetan nunggu frame berikutnya
// (rata-rata 8 ms di 60 fps, 33 ms kalau render drop ke 30 fps)
// sebelum judgement jalan. Sekarang judgement juga memakai
// pad.timestamp (waktu snapshot stick berubah), bukan waktu poll.
let lastPadSnapshotTs = -1;
let lastPadDeviceRefreshAt = 0;
function pollGamepad(): void {
  if (latencyOpen) return;
  const nowMs = performance.now();
  if (nowMs - lastPadDeviceRefreshAt > 500) {
    lastPadDeviceRefreshAt = nowMs;
    refreshPadDevices();
  }
  const pad = currentGamepad();
  if (!pad) {
    if (detectedPadName) {
      detectedPadName = "";
      detectedPadId = "";
      padPrevLanes = [false, false, false, false, false];
      padPrevStrumUp = false;
      padPrevStrumDown = false;
      padPrevStar = false;
      padPrevStarButtons = [];
      padPrevPause = false;
      whammyPrevAxes = [];
      padAxisBaseline = [];
      padPrevTilt = false;
      lastPadSnapshotTs = -1;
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
  // Snapshot belum berubah sejak poll terakhir: tidak ada edge baru,
  // lewati biar polling 4 ms nyaris gratis. (timestamp 0 = browser
  // tidak mengisinya; tetap proses, edge detection yang menjaga.)
  if (pad.timestamp > 0 && pad.timestamp === lastPadSnapshotTs) return;
  lastPadSnapshotTs = pad.timestamp;
  const eventMs = pad.timestamp > 0 ? pad.timestamp : performance.now();
  // Tombol Start (slot Pause, default tombol 9, bisa diremap):
  // jeda saat main, lanjut countdown saat jeda, batal countdown
  // balik ke jeda. Sama persis dengan Esc/P/Enter dan tombol layar.
  const pauseDown = padInputDownHyst(pad, padMapping.pause, padPrevPause);
  if (pauseDown && !padPrevPause &&
      (phase === "playing" || phase === "countdown" || phase === "paused")) {
    padPrevPause = pauseDown;
    // Sinkronkan state prev supaya pencetan bersamaan tidak bocor
    // jadi lane/strum sesudah jeda/resume.
    for (let lane = 0; lane < LANES; lane++) {
      padPrevLanes[lane] = padInputDownHyst(pad, padMapping.lanes[lane]!, padPrevLanes[lane]!);
    }
    padPrevStrumUp = padInputDownHyst(pad, padMapping.strumUp, padPrevStrumUp);
    padPrevStrumDown = padInputDownHyst(pad, padMapping.strumDown, padPrevStrumDown);
    whammyPrevAxes = [...pad.axes];
    if (phase === "paused") resumeGame(); else pauseGame();
    return;
  }
  padPrevPause = pauseDown;
  // Edge detection curr && !prev, hysteresis value >0.20 / lepas <=0.12.
  for (let lane = 0; lane < LANES; lane++) {
    const down = padInputDownHyst(pad, padMapping.lanes[lane]!, padPrevLanes[lane]!);
    if (down && !padPrevLanes[lane]) pressLane(lane, true, eventMs);
    if (!down && padPrevLanes[lane] && !laneKeyDown[lane]) releaseLane(lane);
    padPrevLanes[lane] = down;
  }
  const strumUp = padInputDownHyst(pad, padMapping.strumUp, padPrevStrumUp);
  if (strumUp && !padPrevStrumUp) strumHit(eventMs);
  padPrevStrumUp = strumUp;
  const strumDown = padInputDownHyst(pad, padMapping.strumDown, padPrevStrumDown);
  if (strumDown && !padPrevStrumDown) strumHit(eventMs);
  padPrevStrumDown = strumDown;
  // ⭐ Star Power dari stick, tiga jalan:
  // 1) tombol/axis hasil mapping slot Star Power,
  // 2) tombol Select (8) kalau slot belum di-map (9 = Start/Pause),
  // 3) MIRINGKAN stick/gitar: axis yang tidak ke-map menyimpang jauh
  //    dari posisi istirahatnya (baseline saat stick terdeteksi).
  const starDown = padInputDownHyst(pad, padMapping.starPower, padPrevStar);
  if (starDown && !padPrevStar) activateStarPower();
  padPrevStar = starDown;
  if (!padMapping.starPower) {
    for (const idx of [8]) {
      const btn = pad.buttons[idx];
      const down = !!btn && (btn.pressed || btn.value > 0.5);
      if (down && !padPrevStarButtons[idx]) activateStarPower();
      padPrevStarButtons[idx] = down;
    }
  }
  if (!padAxisBaseline.length) padAxisBaseline = [...pad.axes];
  const mappedAxes = new Set(
    [...padMapping.lanes, padMapping.strumUp, padMapping.strumDown, padMapping.starPower, padMapping.pause]
      .filter((i): i is PadInput => !!i && i.type === "axis")
      .map((i) => i.index),
  );
  // Whammy: perubahan sumbu analog yang tidak ke-map = goyangan.
  // Bukan pencetan lane/strum, cuma menaikkan energi efek hold.
  if (whammyPrevAxes.length === pad.axes.length) {
    let move = 0;
    pad.axes.forEach((v, i) => {
      if (mappedAxes.has(i)) return;
      const d = Math.abs(v - whammyPrevAxes[i]!);
      if (d > 0.004) move += d;
    });
    // Goyangan di luar Star Power tidak disimpan jadi energi,
    // supaya tidak meledak jadi gelombang saat mode biru menyala.
    if (move > 0 && starActive) whammyEnergy = Math.min(1, whammyEnergy + move * 1.4);
  }
  whammyPrevAxes = [...pad.axes];
  let tilted = false;
  pad.axes.forEach((v, i) => {
    if (mappedAxes.has(i)) return;
    if (Math.abs(v - (padAxisBaseline[i] ?? 0)) > 0.78) tilted = true;
  });
  // Goyangan whammy saat hold aktif jangan ikut memicu Star Power.
  const anyHolding = notes.some((n) => n.holding && laneDown[n.lane]);
  if (tilted && !anyHolding && !padPrevTilt && performance.now() - lastTiltAt > 900) {
    lastTiltAt = performance.now();
    activateStarPower();
  }
  padPrevTilt = tilted;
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
  if (phase === "paused") $("pauseOverlay").classList.add("hidden");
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
  if (phase === "paused") $("pauseOverlay").classList.remove("hidden");
  refreshLatencyInfo();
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
function latencyTap(eventPerfMs = performance.now()): void {
  if (!latencyOpen || !latencyRunning || !actx) return;
  // Tap diukur terhadap klik yang DIDENGAR: kurangi latency audio
  // (sudah dikoreksi otomatis di gameplay) dan umur timestamp
  // pencetan, jadi offset hasil kalibrasi murni sisa delay input.
  const ageSec = Math.max(0, Math.min(0.25, (performance.now() - eventPerfMs) / 1000));
  lastInputAgeMs = ageSec * 1000;
  const t = actx.currentTime - audioOutputLatencySec() - ageSec;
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
    const phase01 = ((actx.currentTime - audioOutputLatencySec() - latencyStartCtx) / LATENCY_BEAT_SEC) % 1;
    const k = phase01 < 0 ? 0 : Math.exp(-phase01 * 6);
    pulse.style.transform = `scale(${1 + k * 0.9})`;
    pulse.style.opacity = String(0.35 + k * 0.65);
    pulse.style.color = k > 0.55 ? "#ffd76a" : "#8a7f5c";
  } else {
    pulse.style.transform = `scale(${1 + 0.06 * Math.sin(now / 500)})`;
    pulse.style.opacity = "0.5";
  }
}
// Tap stick buat kalibrasi dibaca dari polling 4 ms yang sama,
// bukan nunggu frame render; ambang rendah biar trigger analog
// tidak perlu ditekan dalam-dalam.
function pollLatencyPad(): void {
  if (!latencyOpen || !latencyRunning) return;
  const pad = currentGamepad();
  if (!pad) return;
  const down = pad.buttons.map((b) => b.pressed || b.value > 0.2);
  if (down.some((d, i) => d && !latencyPrevPadButtons[i])) {
    latencyTap(pad.timestamp > 0 ? pad.timestamp : performance.now());
  }
  latencyPrevPadButtons = down;
}

// ---------- Tombol UI ----------
// Navigasi layar lobi ala Guitar Hero II.
$("lobbyPlay").addEventListener("click", (e) => {
  (e.currentTarget as HTMLElement).blur();
  showScreen("songs");
  if (!$("enchorResults").children.length) void searchEnchorUi("", "Terbaru");
});
$("lobbyPlaylist").addEventListener("click", (e) => {
  (e.currentTarget as HTMLElement).blur();
  renderPlaylist();
  showScreen("playlist");
});
$("lobbyMore").addEventListener("click", (e) => {
  (e.currentTarget as HTMLElement).blur();
  showScreen("more");
});
$("songsBack").addEventListener("click", () => showScreen("lobby"));
$("playlistBack").addEventListener("click", () => showScreen("lobby"));
$("moreBack").addEventListener("click", () => showScreen("lobby"));
$("diffBack").addEventListener("click", () => showScreen(diffReturn));
$("playDemo").addEventListener("click", (e) => {
  (e.currentTarget as HTMLElement).blur();
  showDifficultySelection("Lagu Demo", ["easy", "medium", "hard", "expert"],
    () => startGame("demo"), "more");
});
$("pauseBtn").addEventListener("click", (e) => {
  (e.currentTarget as HTMLElement).blur();
  if (phase === "playing" || phase === "countdown") pauseGame();
  else if (phase === "paused") resumeGame();
});
$("pauseResume").addEventListener("click", (e) => { (e.currentTarget as HTMLElement).blur(); resumeGame(); });
$("pauseRestart").addEventListener("click", (e) => { (e.currentTarget as HTMLElement).blur(); restartFromPause(); });
$("pauseQuit").addEventListener("click", () => quitToMenu());
$("pauseLatency").addEventListener("click", () => openLatency());
$("ytPlay").addEventListener("click", (e) => { (e.currentTarget as HTMLElement).blur(); void startYouTubeAudio(); });
$("enchorSearch").addEventListener("click", (e) => { (e.currentTarget as HTMLElement).blur(); void searchEnchorUi(); });
$("enchorQuery").addEventListener("keydown", (e) => {
  if ((e as KeyboardEvent).key === "Enter") { e.preventDefault(); void searchEnchorUi(); }
});
void refreshEnchorCache();
loadPlaylist();
renderBrowseChips();
renderPlaylist();
$("selectedPlay").addEventListener("click", (e) => {
  (e.currentTarget as HTMLElement).blur();
  if (!pendingPlay || !selectedDifficulty) return;
  void pendingPlay();
});
$("loadCancel").addEventListener("click", (e) => { (e.currentTarget as HTMLElement).blur(); cancelLoad(); });
$("loadContinue").addEventListener("click", (e) => {
  (e.currentTarget as HTMLElement).blur();
  $("loadContinue").classList.add("hidden");
  if (loadContinueResolve) { loadContinueResolve(true); loadContinueResolve = null; }
});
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
$("ytRestart").addEventListener("click", (e) => { (e.currentTarget as HTMLElement).blur(); startGame(lastSource); });
$("ytExit").addEventListener("click", () => quitToMenu());
$("ytStick").addEventListener("click", (e) => { (e.currentTarget as HTMLElement).blur(); openRemap(); });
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
$("latencyTap").addEventListener("pointerdown", (e) => { e.preventDefault(); latencyTap(e.timeStamp); });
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
$("toMenu").addEventListener("click", () => quitToMenu());
$("fileInput").addEventListener("change", async (e) => {
  const input = e.target as HTMLInputElement;
  const file = input.files?.[0];
  if (file) await playLocalFile(file);
  input.value = "";
});

// ---------- Loop ----------
// Polling input 4 ms di luar render. setInterval bisa telat kalau
// main thread sibuk render, tapi judgement memakai timestamp
// pencetan, jadi telat poll tidak lagi menggeser penilaian.
window.setInterval(() => {
  pollGamepad();
  pollLatencyPad();
}, PAD_POLL_MS);
let pausedFrameDrawn = false;
function frame(now: number): void {
  if (lastFrameStampMs > 0) {
    const delta = now - lastFrameStampMs;
    if (delta >= 3 && delta <= 50) frameIntervalMs += (delta - frameIntervalMs) * 0.12;
  }
  lastFrameStampMs = now;
  pollLatency(now);
  if (phase === "paused" && pausedFrameDrawn && !latencyOpen && !remapOpen) {
    // Jeda: layar beku di balik overlay. Render ulang canvas 2D +
    // 3D + WebGPU tiap frame cuma buang CPU/GPU dan bikin resume
    // pertama berat; satu frame beku sudah cukup.
    requestAnimationFrame(frame);
    return;
  }
  pausedFrameDrawn = phase === "paused";
  updateGameplay();
  const performanceTime=songTime()-syncOffsetMs/1000;
  const performanceBeat=beatPhaseAt(performanceTime);
  const chartIndex=Math.max(0,noteLowerBound(performanceTime+.035)-1);
  const performanceNote=notes[chartIndex];
  const since=performanceNote?performanceTime-noteTime(performanceNote):1;

  const demo=lastSource==="demo";
  const beat=Math.floor(performanceBeat);
  const bar=Math.floor((beat-4)/4);
  const inSong=bar>=0&&bar<BARS;
  const root=CHORD_ROOTS[((bar%12)+12)%12]!;
  const bassPulse=1-Math.min(1,(performanceBeat-beat)*5);
  const end=4+BARS*4;
  const rhythmStroke=inSong?Math.sin(2*Math.PI*performanceBeat):
    performanceBeat>=end&&performanceBeat<end+.25?Math.sin((performanceBeat-end)*4*Math.PI):0;
  // Overlap smooth envelopes so that quick chart changes never snap the torso.
  let gesture=0, weight=1;
  if(!demo) for(let i=noteLowerBound(performanceTime-.95); i<notes.length; i++){
    const n=notes[i]!;
    const age=performanceTime-noteTime(n);
    if(age<-.55) break;
    const w=Math.sin(Math.PI*(age+.55)/1.5)**2;
    gesture+=w*(1-n.lane*.5);
    weight+=w;
  }
  gesture=1.22*gesture/weight;
  const bassLane = (n:number) => [0,2,3,4][n&3]!*.72+
    (CHORD_ROOTS[((Math.floor((n-4)/4)%12)+12)%12]!>100?1:0);
  const prep = Math.max(0,(performanceBeat-beat-.62)/.38);
  const handLane = bassLane(beat)+(bassLane(beat+1)-bassLane(beat))*prep*prep*(3-2*prep);
  band3d.render({
    star: starActive,
    solo: performanceTime >= soloStart && performanceTime < soloEnd,
    performanceTime,
    demo,
    intensity:demo?(!inSong?.22:bar<4?.55:bar>=BARS-4?1:.85):(performanceTime>=soloStart&&performanceTime<soloEnd?1:.72),
    guitarCue: demo
      ? {lane:root<90?3:root<120?1:2,stroke:rhythmStroke,alternate:false}
      : {gesture,lane:performanceNote?.lane??2,stroke:since<.101&&since>=-.036?(1-Math.abs(since-.019)/.102)*(chartIndex%2?1:-1):0,alternate:false},
    bassCue:{lane:demo?handLane:1+beat%4*.62,stroke:demo&&!inSong?0:bassPulse,alternate:beat%2===0},
    now,
    bpm: demo?60/BEAT:null,
    beatPhase: phase === "playing" || phase === "paused" || phase === "countdown"
      ? performanceBeat : now / 620,
    combo,
    missAt: guitaristMissAt,
    playing: phase === "playing",
    paused: phase === "paused" || phase === "countdown",
    visible: phase === "playing" || phase === "countdown" || phase === "paused",
    // Panggung tetap hidup walau OS minta reduced motion; matikan lewat ?calm=1.
    reducedMotion: new URLSearchParams(location.search).has("calm"),
    fxLight: false,
  });
  draw(now);
  document.getElementById("guitarist3d")!.style.visibility = bandShown() ? "hidden" : ""; // jangan dobel sama band
  if (SHOW_GUITARIST) guitarist3d.render({
    now,
    beatPhase: phase === "playing" || phase === "paused" || phase === "countdown"
      ? beatPhaseAt(songTime() - syncOffsetMs / 1000) : now / 620,
    beatPulse: phase === "playing"
      ? Math.pow(1 - (((beatPhaseAt(songTime() - syncOffsetMs / 1000) % 1) + 1) % 1), 2) : 0.4,
    combo,
    playing: phase === "playing",
    paused: phase === "paused" || phase === "countdown",
    starActive,
    encoreActive,
    reducedMotion,
    strumAt: guitaristStrumAt,
    missAt: guitaristMissAt,
    lastLane: lastHitLane,
  });
  if (gpuFx.active) gpuFx.render(buildGpuItems(now), now);
  requestAnimationFrame(frame);
}
void checkBackendHealth();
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
  get star() { return { meter: starMeter, active: starActive, activations: starActivations, multiplier: multiplier() }; },
  get whammy() { return { energy: whammyEnergy, fx: whammyFx() }; },
  get solo() { return { start: soloStart, end: soloEnd, hits: soloHits, total: soloTotal, state: soloState, pct: soloPct, bonus: soloBonus }; },
  get encore() { return { start: encoreStart, active: encoreActive }; },
  get fireworks() { return fireworks.length; },
  get gpu() { return { active: gpuFx.active, status: gpuFx.status, count: gpuFx.lastCount }; },
  get guitarist3d() { return { ready: guitarist3d.ready, failed: guitarist3d.failed }; },
  get health() { return health; },
  get analysis() { return lastAnalysisDebug; },
  get beatGrid() { return songBeat; },
  get gridShiftMs() { return lastGridShiftMs; },
  get latency() {
    return {
      outputMs: Math.round(audioOutputLatencySec() * 1000),
      pollMs: PAD_POLL_MS,
      lastInputAgeMs: Math.round(lastInputAgeMs),
      lastHitErrorMs: lastHitErrorMs === null ? null : Math.round(lastHitErrorMs),
      visualLeadMs: Math.round(visualLeadMs()),
      frameIntervalMs: Math.round(frameIntervalMs * 10) / 10,
      syncOffsetMs,
    };
  },
  pressLaneAt(lane: number, ageMs: number) { pressLane(lane, false, performance.now() - ageMs); },
  // Tes chart sintetis: analisis buffer buatan tanpa file lagu asli.
  analyzeSamples(samples: Float32Array, sampleRate: number, diff: Difficulty, dens: Density) {
    const prevDiff = difficulty; const prevDens = density;
    difficulty = diff; density = dens;
    try {
      const fake = {
        numberOfChannels: 1, sampleRate, duration: samples.length / sampleRate,
        getChannelData: () => samples,
      } as unknown as AudioBuffer;
      return analyzeBuffer(fake).map((n) => ({ time: +n.time.toFixed(3), lane: n.lane, hold: +n.hold.toFixed(3) }));
    } finally { difficulty = prevDiff; density = prevDens; }
  },
  hitFx(lane: number) { spawnHitFx(lane, true, true); },
  activateStarPower,
  songTime,
};

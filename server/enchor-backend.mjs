// Backend lokal Enchor (Chorus Encore): cari chart lewat API publik
// resmi, unduh HANYA paket .sng yang dipilih pengguna, bongkar isinya
// (.chart/.mid + audio) ke cache lokal, gabungkan multitrack pakai
// ffmpeg bila perlu. Tidak ada unduhan massal katalog, tidak ada
// chart/audio yang dibundle ke script. Cache di .cache/ (.gitignore).
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const rootDir = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
export const ENCHOR_CACHE_DIR = process.env.KEBUT_ENCHOR_CACHE_DIR
  ? path.resolve(process.env.KEBUT_ENCHOR_CACHE_DIR)
  : path.join(rootDir, ".cache", "enchor");
const FFMPEG = process.env.FFMPEG_BIN || "ffmpeg";
const API_BASE = "https://api.enchor.us/v1";
const FILES_BASE = "https://files.enchor.us";
const MAX_SNG_BYTES = 250 * 1024 * 1024;
const AUDIO_EXT = /\.(ogg|opus|mp3|wav|flac|m4a)$/i;
// Paket album/setlist multi-lagu tidak ditampilkan sebagai lagu:
// durasi >20 menit, atau judul/metadata menandai paket album/game.
export const MAX_SONG_MS = 20 * 60 * 1000;
const ALBUM_PACK_RE = /\b(full album|album pack|song pack|mega ?pack|setlist|discography|recharted|rock band|guitar hero)\b/i;
export function isAlbumPack({ name = "", album = "", packName = "", songLengthMs = null, driveChartIsPack = false } = {}) {
  if (songLengthMs && Number(songLengthMs) > MAX_SONG_MS) return true;
  // packName saja bukan paket album: chart satuan Harmonix/Neversoft
  // ber-packName "Rock Band 2 DLC" / "Guitar Hero: Warriors of Rock DLC"
  // dan driveChartIsPack=false. Menyaringnya menyembunyikan chart resmi
  // Welcome to the Black Parade, menyisakan chart lain saja.
  if (driveChartIsPack) return true;
  return ALBUM_PACK_RE.test(String(name)) || /\(album\)/i.test(String(name));
}
const STEM_NAMES = [
  "song", "guitar", "rhythm", "bass", "drums", "keys", "vocals",
  "crowd", "preview",
];

function err(message, status = 500) {
  const e = new Error(message);
  e.status = status;
  return e;
}

// ---------- Parser .sng (SNGPKG v1) ----------
// Layout: "SNGPKG" + versi u32 + mask 16 byte + metadata + indeks file
// + data file termask XOR. Semua angka little-endian.
export function parseSng(buf) {
  if (!Buffer.isBuffer(buf)) buf = Buffer.from(buf);
  if (buf.length < 34 || buf.subarray(0, 6).toString("latin1") !== "SNGPKG") {
    throw err("File itu bukan paket .sng (SNGPKG tidak ditemukan).", 422);
  }
  const version = buf.readUInt32LE(6);
  if (version !== 1) throw err(`Versi .sng ${version} tidak didukung, hanya versi 1.`, 422);
  const mask = buf.subarray(10, 26);
  let p = 26;
  const metaLen = Number(buf.readBigUInt64LE(p)); p += 8;
  const metaCount = Number(buf.readBigUInt64LE(p)); p += 8;
  const metadata = {};
  for (let i = 0; i < metaCount; i++) {
    const kl = buf.readInt32LE(p); p += 4;
    const key = buf.subarray(p, p + kl).toString("utf8"); p += kl;
    const vl = buf.readInt32LE(p); p += 4;
    metadata[key] = buf.subarray(p, p + vl).toString("utf8"); p += vl;
  }
  if (p !== 34 + metaLen) throw err("Metadata .sng rusak (panjang tidak cocok).", 422);
  const indexLen = Number(buf.readBigUInt64LE(p)); p += 8;
  const fileCount = Number(buf.readBigUInt64LE(p)); p += 8;
  const entries = [];
  for (let i = 0; i < fileCount; i++) {
    const nl = buf[p]; p += 1;
    const name = buf.subarray(p, p + nl).toString("utf8"); p += nl;
    const len = Number(buf.readBigUInt64LE(p)); p += 8;
    const off = Number(buf.readBigUInt64LE(p)); p += 8;
    entries.push({ name, len, off });
  }
  if (p !== 42 + metaLen + indexLen) throw err("Indeks file .sng rusak (panjang tidak cocok).", 422);
  const files = entries.map((e) => {
    if (e.off + e.len > buf.length) throw err(`File ${e.name} di .sng melewati akhir paket.`, 422);
    const raw = buf.subarray(e.off, e.off + e.len);
    const data = Buffer.alloc(raw.length);
    for (let i = 0; i < raw.length; i++) {
      data[i] = raw[i] ^ (mask[i % 16] ^ (i & 0xff));
    }
    return { name: e.name, data };
  });
  return { metadata, files };
}

// Pilih chart (.chart diutamakan, lalu .mid) dan track audio dari
// isi paket. Nama file dinormalkan ke basename huruf kecil.
export function pickChartAndAudio(files) {
  const byBase = new Map();
  for (const f of files) {
    const base = path.posix.basename(f.name.replace(/\\/g, "/")).toLowerCase();
    if (!byBase.has(base)) byBase.set(base, { ...f, base });
  }
  const chart =
    byBase.get("notes.chart") ||
    [...byBase.values()].find((f) => f.base.endsWith(".chart")) ||
    byBase.get("notes.mid") || byBase.get("notes.midi") ||
    [...byBase.values()].find((f) => /\.(mid|midi)$/.test(f.base)) ||
    null;
  const audio = [...byBase.values()]
    .filter((f) => AUDIO_EXT.test(f.base))
    .filter((f) => !f.base.startsWith("preview"))
    .sort((a, b) => {
      const rank = (n) => {
        const i = STEM_NAMES.indexOf(n.replace(AUDIO_EXT, ""));
        return i === -1 ? 99 : i;
      };
      return rank(a.base) - rank(b.base);
    });
  return { chart, audio };
}

function runFfmpeg(args, onProgress) {
  return new Promise((resolve) => {
    const extraPath = [path.join(os.homedir(), ".local", "bin"), "/usr/local/bin"];
    const env = {
      ...process.env,
      PATH: [...extraPath, process.env.PATH || ""].join(path.delimiter),
    };
    let child;
    try {
      child = spawn(FFMPEG, args, { windowsHide: true, env });
    } catch (e) {
      resolve({ ok: false, enoent: true, err: String(e) });
      return;
    }
    let errOut = "";
    child.stdout?.on("data", (d) => {
      const m = String(d).match(/out_time_ms=(\d+)/);
      if (m && onProgress) onProgress(Number(m[1]) / 1000);
    });
    const timer = setTimeout(() => child.kill("SIGKILL"), 300000);
    child.stderr.on("data", (d) => { errOut += d; });
    child.on("error", (e) => {
      clearTimeout(timer);
      resolve({ ok: false, enoent: e.code === "ENOENT", err: String(e) });
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      resolve({ ok: code === 0, enoent: false, err: errOut });
    });
  });
}

export const FFMPEG_HINT =
  "ffmpeg belum terpasang, track audio terpisah tidak bisa digabung. " +
  "Pasang dulu lalu restart server: Windows: winget install Gyan.FFmpeg · " +
  "macOS: brew install ffmpeg · Linux: sudo apt install ffmpeg";

// Gabungkan beberapa stem jadi satu mp3. Satu track: pakai apa adanya.
export async function mergeAudioTracks(tracks, outDir, onProgress) {
  fs.mkdirSync(outDir, { recursive: true });
  if (!tracks.length) throw err("Paket chart tidak berisi file audio.", 422);
  if (tracks.length === 1) {
    const ext = path.extname(tracks[0].base).toLowerCase();
    const audioName = `audio${ext}`;
    fs.writeFileSync(path.join(outDir, audioName), tracks[0].data);
    return { audioName, merged: false, trackNames: [tracks[0].base] };
  }
  const inputs = [];
  const args = ["-y", "-nostats", "-progress", "pipe:1"];
  tracks.forEach((t, i) => {
    const tmp = path.join(outDir, `stem-${i}${path.extname(t.base).toLowerCase()}`);
    fs.writeFileSync(tmp, t.data);
    inputs.push(tmp);
    args.push("-i", tmp);
  });
  const audioName = "audio.mp3";
  args.push(
    "-filter_complex",
    `amix=inputs=${tracks.length}:duration=longest:dropout_transition=0:normalize=0,alimiter=limit=0.95`,
    "-codec:a", "libmp3lame", "-q:a", "2",
    path.join(outDir, audioName),
  );
  const res = await runFfmpeg(args, onProgress);
  for (const tmp of inputs) fs.rmSync(tmp, { force: true });
  if (!res.ok) {
    if (res.enoent) throw err(FFMPEG_HINT, 501);
    const tail = res.err.trim().split("\n").slice(-5).join("\n");
    throw err(`ffmpeg gagal menggabungkan ${tracks.length} track audio.\n${tail}`, 502);
  }
  return { audioName, merged: true, trackNames: tracks.map((t) => t.base) };
}

// ---------- Cache lokal ----------
function cacheEntryDir(md5) {
  return path.join(ENCHOR_CACHE_DIR, md5);
}

export function readCacheMeta(md5) {
  try {
    const meta = JSON.parse(fs.readFileSync(path.join(cacheEntryDir(md5), "meta.json"), "utf8"));
    if (meta.md5 !== md5) return null;
    if (!fs.existsSync(path.join(cacheEntryDir(md5), meta.chartName))) return null;
    if (!fs.existsSync(path.join(cacheEntryDir(md5), meta.audioName))) return null;
    return meta;
  } catch {
    return null;
  }
}

function chartDifficulties(meta) {
  if (Array.isArray(meta.difficulties) && meta.difficulties.length) return meta.difficulties;
  try {
    if (!meta.chartName?.endsWith(".chart")) return [];
    const text = fs.readFileSync(path.join(cacheEntryDir(meta.md5), meta.chartName), "utf8");
    const found = [];
    for (const d of ["Easy", "Medium", "Hard", "Expert"]) {
      if (new RegExp(`\\[${d}(Single|DoubleGuitar|DoubleBass)\\]`).test(text)) found.push(d.toLowerCase());
    }
    return found;
  } catch { return []; }
}

export function listCachedCharts() {
  let names = [];
  try { names = fs.readdirSync(ENCHOR_CACHE_DIR); } catch { return []; }
  return names
    .filter((n) => /^[0-9a-f]{32}$/.test(n))
    .map((md5) => readCacheMeta(md5))
    .filter(Boolean)
    .sort((a, b) => (b.downloadedAt || 0) - (a.downloadedAt || 0));
}

function publicEntry(meta, cached) {
  return {
    ok: true,
    md5: meta.md5,
    name: meta.name,
    artist: meta.artist,
    charter: meta.charter,
    cached,
    chartName: meta.chartName,
    chartBytes: meta.chartBytes,
    audioBytes: meta.audioBytes || null,
    packageBytes: meta.packageBytes || null,
    songLengthMs: meta.songLengthMs || null,
    delayMs: meta.delayMs ?? null,
    difficulties: chartDifficulties(meta),
    audioName: meta.audioName,
    merged: meta.merged,
    trackNames: meta.trackNames,
    chartUrl: `/api/enchor/cache/${meta.md5}/chart`,
    audioUrl: `/api/enchor/cache/${meta.md5}/audio`,
  };
}

// ---------- API Enchor resmi ----------
export async function searchEnchor(query) {
  // Query kosong = jelajah Terbaru (API mengembalikan chart terbaru).
  const q = String(query || "").trim();
  let res;
  try {
    res = await fetch(`${API_BASE}/search`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        search: q, page: 1, per_page: 50, instrument: "guitar", source: "api",
      }),
    });
  } catch (e) {
    throw err(`Tidak bisa menghubungi api.enchor.us: ${e.message}`, 502);
  }
  if (res.status === 429) throw err("Enchor membatasi pencarian (429). Tunggu sebentar lalu coba lagi.", 429);
  if (res.status === 503) throw err("Server Enchor sedang sibuk (503). Tunggu beberapa detik lalu coba lagi.", 503);
  if (!res.ok && res.status !== 201) throw err(`Pencarian Enchor gagal (HTTP ${res.status}).`, 502);
  const data = await res.json().catch(() => null);
  const charts = Array.isArray(data?.data) ? data.data : [];
  const seenMd5 = new Set();
  return charts
    .filter((c) => !seenMd5.has(c.md5) && seenMd5.add(c.md5))
    .filter((c) => /^[0-9a-f]{32}$/.test(c.md5 || ""))
    .map((c) => ({
      md5: c.md5,
      name: c.name || "Tanpa judul",
      artist: c.artist || "",
      album: c.album || "",
      charter: c.charter || "",
      year: c.year || "",
      songLengthMs: c.song_length || null,
      hasVideoBackground: !!c.hasVideoBackground,
      difficulties: (c.notesData?.noteCounts || [])
        .filter((n) => n.instrument === "guitar")
        .map((n) => n.difficulty),
      packName: c.packName || null,
      driveChartIsPack: !!c.driveChartIsPack,
      delayMs: Number(c.delay) || 0,
      cached: !!readCacheMeta(c.md5),
      chartUrl: readCacheMeta(c.md5) ? `/api/enchor/cache/${c.md5}/chart` : null,
      audioUrl: readCacheMeta(c.md5) ? `/api/enchor/cache/${c.md5}/audio` : null,
    }))
    .filter((c) => !isAlbumPack(c))
    .slice(0, 20);
}

const downloadInFlight = new Map();
const downloadJobs = new Map();

export async function downloadEnchorChart({ md5, hasVideoBackground, name, artist, charter, songLengthMs, difficulties, delayMs }, onProgress = () => {}) {
  if (!/^[0-9a-f]{32}$/.test(md5 || "")) throw err("md5 chart tidak valid.", 400);
  const existing = readCacheMeta(md5);
  if (existing) {
    console.log(`[kebut-hero] cache hit ${md5} (${existing.artist} - ${existing.name}), tanpa unduhan .sng.`);
    onProgress({ stage: "cache", percent: 100, message: "Chart sudah ada di cache lokal." });
    return publicEntry(existing, true);
  }
  console.log(`[kebut-hero] cache miss ${md5}, mengunduh .sng dari Enchor.`);
  if (downloadInFlight.has(md5)) return downloadInFlight.get(md5);

  const job = (async () => {
    const fileName = hasVideoBackground ? `${md5}_novideo.sng` : `${md5}.sng`;
    let res;
    try {
      res = await fetch(`${FILES_BASE}/${fileName}`);
    } catch (e) {
      throw err(`Tidak bisa mengunduh chart dari files.enchor.us: ${e.message}`, 502);
    }
    if (!res.ok) throw err(`Unduhan chart Enchor gagal (HTTP ${res.status}).`, 502);
    const declared = Number(res.headers.get("content-length") || 0);
    if (declared > MAX_SNG_BYTES) throw err("Paket chart terlalu besar untuk diunduh.", 413);
    const chunks = []; let received = 0;
    onProgress({ stage: "unduh", percent: 0, received: 0, total: declared || null, message: "Mengunduh paket chart dari Enchor…" });
    for await (const chunk of res.body) {
      chunks.push(chunk); received += chunk.length;
      if (received > MAX_SNG_BYTES) throw err("Paket chart terlalu besar untuk diunduh.", 413);
      onProgress({ stage: "unduh", percent: declared ? Math.round(received / declared * 100) : null,
        received, total: declared || null,
        message: `Mengunduh paket chart… ${(received / 1048576).toFixed(1)}${declared ? ` / ${(declared / 1048576).toFixed(1)}` : ""} MB` });
    }
    const buf = Buffer.concat(chunks);

    onProgress({ stage: "bongkar", percent: null, message: `Membongkar paket .sng (${(buf.length / 1048576).toFixed(1)} MB)…` });
    const { metadata, files } = parseSng(buf);
    const { chart, audio } = pickChartAndAudio(files);
    if (!chart) throw err("Paket chart tidak berisi file .chart atau .mid.", 422);
    if (!audio.length) throw err("Paket chart tidak berisi file audio.", 422);

    fs.mkdirSync(ENCHOR_CACHE_DIR, { recursive: true });
    const tmpDir = path.join(ENCHOR_CACHE_DIR, `.tmp-${md5}-${Date.now()}`);
    fs.mkdirSync(tmpDir, { recursive: true });
    try {
      const chartName = chart.base.endsWith(".chart") ? "notes.chart" : "notes.mid";
      fs.writeFileSync(path.join(tmpDir, chartName), chart.data);
      onProgress({ stage: "audio", percent: null, message: audio.length > 1 ? `Menggabungkan ${audio.length} track audio pakai ffmpeg…` : "Menyiapkan audio pasangan chart…" });
      const { audioName, merged, trackNames } = await mergeAudioTracks(audio, tmpDir,
        (sec) => onProgress({ stage: "audio", percent: null, message: `Menggabungkan track audio pakai ffmpeg… ${Math.round(sec)} dtk audio diproses` }));
      const meta = {
        md5,
        name: metadata.name || name || "Tanpa judul",
        artist: metadata.artist || artist || "",
        charter: metadata.charter || charter || "",
        chartName,
        chartBytes: chart.data.length,
        audioName,
        merged,
        trackNames,
        packageBytes: buf.length,
        audioBytes: fs.statSync(path.join(tmpDir, audioName)).size,
        songLengthMs: Number(metadata.song_length || songLengthMs || 0) || null,
        // delay song.ini (ms): offset chart terhadap audio paket.
        // Diabaikan = chart bergeser sebesar delay-nya.
        delayMs: Number(metadata.delay ?? delayMs ?? 0) || 0,
        difficulties: Array.isArray(difficulties) ? difficulties : [],
        downloadedAt: Date.now(),
      };
      fs.writeFileSync(path.join(tmpDir, "meta.json"), JSON.stringify(meta, null, 2));
      const finalDir = cacheEntryDir(md5);
      fs.rmSync(finalDir, { recursive: true, force: true });
      fs.renameSync(tmpDir, finalDir);
      return publicEntry(meta, false);
    } catch (e) {
      fs.rmSync(tmpDir, { recursive: true, force: true });
      throw e;
    }
  })();
  downloadInFlight.set(md5, job);
  try {
    return await job;
  } finally {
    downloadInFlight.delete(md5);
  }
}

// ---------- HTTP ----------
function sendJson(res, status, obj) {
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
  res.end(JSON.stringify(obj));
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let data = "";
    req.on("data", (chunk) => {
      data += chunk;
      if (data.length > 65536) reject(err("Body terlalu besar", 413));
    });
    req.on("end", () => resolve(data));
    req.on("error", reject);
  });
}

const AUDIO_MIME = {
  ".mp3": "audio/mpeg", ".ogg": "audio/ogg", ".opus": "audio/ogg",
  ".wav": "audio/wav", ".flac": "audio/flac", ".m4a": "audio/mp4",
};

export async function handleEnchorApi(req, res, url) {
  if (!url.pathname.startsWith("/api/enchor/")) return false;
  try {
    if (url.pathname === "/api/enchor/search" && req.method === "POST") {
      const body = JSON.parse((await readBody(req)) || "{}");
      const results = await searchEnchor(body.query);
      sendJson(res, 200, { ok: true, results });
      return true;
    }
    if (url.pathname === "/api/enchor/download" && req.method === "POST") {
      const body = JSON.parse((await readBody(req)) || "{}");
      if (!/^[0-9a-f]{32}$/.test(body.md5 || "")) throw err("md5 chart tidak valid.", 400);
      const cached = readCacheMeta(body.md5);
      if (cached) { sendJson(res, 200, { ...publicEntry(cached, true), job: false, done: true, stage: "cache", percent: 100 }); return true; }
      let job = downloadJobs.get(body.md5);
      if (!job) {
        job = { md5: body.md5, stage: "mulai", percent: 0, message: "Menyiapkan unduhan…", done: false, error: null, entry: null, startedAt: Date.now() };
        downloadJobs.set(body.md5, job);
        downloadEnchorChart(body, (p) => Object.assign(job, p))
          .then((entry) => { job.done = true; job.stage = "selesai"; job.percent = 100; job.entry = entry; job.message = "Chart siap."; })
          .catch((e) => { job.done = true; job.error = e.message || "Unduhan gagal."; job.stage = "gagal"; })
          .finally(() => setTimeout(() => downloadJobs.delete(body.md5), 60000));
      }
      sendJson(res, 202, { ok: true, job: true, ...job, entry: undefined });
      return true;
    }
    if (url.pathname === "/api/enchor/progress" && req.method === "GET") {
      const md5 = url.searchParams.get("md5") || "";
      const job = downloadJobs.get(md5);
      if (job) { sendJson(res, 200, { ok: true, ...job }); return true; }
      const cached = readCacheMeta(md5);
      if (cached) { sendJson(res, 200, { ok: true, done: true, stage: "cache", percent: 100, entry: publicEntry(cached, true) }); return true; }
      sendJson(res, 404, { ok: false, error: "Tidak ada unduhan berjalan untuk chart itu." });
      return true;
    }
    if (url.pathname === "/api/enchor/cache" && req.method === "GET") {
      const results = listCachedCharts()
        .filter((meta) => !isAlbumPack(meta))
        .map((meta) => ({
        ...publicEntry(meta, true),
        name: meta.name, artist: meta.artist, charter: meta.charter,
        hasVideoBackground: false,
      }));
      sendJson(res, 200, { ok: true, results });
      return true;
    }
    const fileMatch = url.pathname.match(/^\/api\/enchor\/cache\/([0-9a-f]{32})\/(chart|audio)$/);
    if (fileMatch && req.method === "GET") {
      const meta = readCacheMeta(fileMatch[1]);
      if (!meta) {
        sendJson(res, 404, { ok: false, error: "Chart belum ada di cache lokal." });
        return true;
      }
      const fileName = fileMatch[2] === "chart" ? meta.chartName : meta.audioName;
      const file = path.join(cacheEntryDir(meta.md5), fileName);
      const size = fs.statSync(file).size;
      const mime = fileMatch[2] === "chart"
        ? "application/octet-stream"
        : AUDIO_MIME[path.extname(fileName).toLowerCase()] || "application/octet-stream";
      const range = req.headers.range?.match(/bytes=(\d*)-(\d*)/);
      if (range && fileMatch[2] === "audio") {
        const start = range[1] ? Number(range[1]) : 0;
        const end = range[2] ? Math.min(Number(range[2]), size - 1) : size - 1;
        res.writeHead(206, {
          "Content-Type": mime,
          "Content-Range": `bytes ${start}-${end}/${size}`,
          "Accept-Ranges": "bytes",
          "Content-Length": end - start + 1,
        });
        fs.createReadStream(file, { start, end }).pipe(res);
      } else {
        res.writeHead(200, {
          "Content-Type": mime,
          "Accept-Ranges": "bytes",
          "Content-Length": size,
        });
        fs.createReadStream(file).pipe(res);
      }
      return true;
    }
    sendJson(res, 404, { ok: false, error: "Endpoint Enchor tidak dikenal." });
    return true;
  } catch (e) {
    sendJson(res, e.status || 500, { ok: false, error: e.message || "Backend Enchor gagal." });
    return true;
  }
}

// ---------- Pencocokan judul video YouTube -> chart Enchor ----------
// Aturan ketat: artis DAN judul harus sama persis sesudah normalisasi.
// Beda versi (live/remix/cover/...) tidak pernah dipakai diam-diam.
const VERSION_MARKERS = [
  "live", "remix", "cover", "acoustic", "instrumental", "karaoke",
  "sped up", "slowed", "nightcore", "tribute", "demo", "remaster",
  "remastered", "radio edit", "extended", "re recorded", "rerecorded",
];

export function normalizeSongText(raw) {
  return String(raw || "")
    .normalize("NFD").replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim().replace(/\s+/g, " ");
}

function versionMarkersOf(normalized) {
  return VERSION_MARKERS.filter((m) => ` ${normalized} `.includes(` ${m} `));
}

function stripVersionMarkers(normalized) {
  let out = ` ${normalized} `;
  for (const m of VERSION_MARKERS) out = out.split(` ${m} `).join(" ");
  return out.trim().replace(/\s+/g, " ");
}

// "Avenged Sevenfold - Gunslinger [Lyrics on screen] [Full HD]"
//   -> { artist: "Avenged Sevenfold", title: "Gunslinger", versions: [] }
export function parseVideoTitle(rawTitle) {
  let text = String(rawTitle || "").trim();
  // Buang tag kurung yang bukan penanda versi: [Lyrics], (Official Video),
  // [Full HD], (Official Audio), [4K], dst. Tag versi dipertahankan.
  text = text.replace(/[[(]([^\])]*)[\])]/g, (whole, inner) => {
    const n = normalizeSongText(inner);
    const marker = VERSION_MARKERS.find((m) => n === m || n.startsWith(`${m} `));
    // "(Live at Wembley)" -> penanda "live" saja, sisanya nama tempat.
    return marker ? ` ${marker} ` : (versionMarkersOf(n).length ? ` ${inner} ` : " ");
  });
  text = text.replace(/\s+/g, " ").trim();
  // Nomor track album di depan: "10. Brena - A Perfect Circle".
  text = text.replace(/^\d{1,3}[.)]\s+/, "").trim();
  // Buang ekor promosi video: "21 Guns l Throwback Thursday",
  // "21 Guns | Official Video", "21 Guns - Throwback Thursday".
  // Huruf "l" kecil sering dipakai menggantikan pemisah "|".
  text = text.replace(
    /\s+(?:\||l|I|[-–—])\s+(?:throwback(?:\s+\w+)?|official\b.*|lyrics?\b.*|audio\b.*|video\b.*|hd\b.*|4k\b.*|visualizer\b.*)$/i,
    "",
  ).trim();
  const parts = text.split(/\s+[-–—|]\s+|:\s+/).map((p) => p.trim()).filter(Boolean);
  let artist = "", title = text;
  if (parts.length >= 2) {
    artist = parts[0];
    title = parts.slice(1).join(" - ");
  }
  // "Judul ft. X" / "Artis feat. X": ambil nama utama saja.
  artist = artist.split(/\s+(?:feat\.?|ft\.?|featuring)\s+/i)[0].trim();
  title = title.split(/\s+(?:feat\.?|ft\.?|featuring)\s+/i)[0].trim();
  const versions = versionMarkersOf(normalizeSongText(`${artist} ${title}`));
  return { artist, title, versions };
}

export function matchEnchorChart(rawTitle, results, videoDurationMs = null) {
  const { artist, title, versions } = parseVideoTitle(rawTitle);
  // Judul video dua format: "Artis - Judul" dan "Judul - Artis"
  // ("What I've Done (Official 4K Music Video) - Linkin Park",
  // "10. Brena - A Perfect Circle"). Dua-duanya dicoba; yang cocok
  // persis dengan chart Enchor yang menang.
  const orientations = [
    { artist, title },
    { artist: title, title: artist },
  ].filter((o, i, arr) => o.artist && o.title &&
    arr.findIndex((x) => normalizeSongText(x.artist) === normalizeSongText(o.artist) &&
      normalizeSongText(x.title) === normalizeSongText(o.title)) === i);
  if (!orientations.length) {
    return { status: "none", artist, title, reason: "Judul video tidak terbaca sebagai Artis - Judul." };
  }
  for (const o of orientations) {
    const wantArtist = normalizeSongText(o.artist);
    const wantTitle = stripVersionMarkers(normalizeSongText(o.title));
    if (!wantArtist || !wantTitle) continue;
    const exact = [], versionMismatch = [];
    for (const r of results || []) {
      const chartArtist = normalizeSongText(r.artist);
      const chartTitleRaw = normalizeSongText(r.name);
      const chartTitle = stripVersionMarkers(chartTitleRaw);
      if (chartArtist !== wantArtist || chartTitle !== wantTitle) continue;
      const chartVersions = versionMarkersOf(chartTitleRaw);
      const sameVersion = versions.length === chartVersions.length &&
        versions.every((v) => chartVersions.includes(v));
      (sameVersion ? exact : versionMismatch).push(r);
    }
    if (exact.length) {
      // Chart sama lagu beda charter: pilih durasi paling dekat dengan
      // video, lalu yang sudah di cache, lalu varian kesulitan terbanyak.
      const durDiff = (r) => (videoDurationMs && r.songLengthMs)
        ? Math.abs(r.songLengthMs - videoDurationMs) : null;
      exact.sort((a, b) => {
        const da = durDiff(a), db = durDiff(b);
        if (da !== null && db !== null && da !== db) return da - db;
        const rank = (r) => (r.cached ? 0 : 100)
          + ((r.difficulties || []).includes("expert") ? 0 : 10)
          - Math.min((r.difficulties || []).length, 4);
        return rank(a) - rank(b);
      });
      const best = exact[0];
      const diff = durDiff(best);
      // Durasi chart meleset jauh dari video = versi audio lain;
      // jangan dipaksakan, fallback auto-chart dari audio video.
      if (diff !== null && diff > Math.max(20000, videoDurationMs * 0.12)) {
        return {
          status: "none", artist: o.artist, title: o.title,
          reason: `Chart Enchor ketemu tapi durasinya meleset ${Math.round(diff / 1000)} detik dari video, memakai auto-chart.`,
          rejected: best, durationDiffMs: diff,
        };
      }
      return {
        status: "match", artist: o.artist, title: o.title, chart: best,
        alternatives: exact.slice(1), durationDiffMs: diff,
      };
    }
    if (versionMismatch.length) {
      return {
        status: "ambiguous", artist: o.artist, title: o.title, candidates: versionMismatch,
        reason: "Chart ketemu tapi beda versi (live/remix/cover/dll.) dari video.",
      };
    }
  }
  return { status: "none", artist, title, reason: "Tidak ada chart Enchor dengan artis + judul yang sama persis." };
}

export async function findEnchorChartForTitle(rawTitle, videoDurationMs = null) {
  const { artist, title } = parseVideoTitle(rawTitle);
  if (!artist || !title) return matchEnchorChart(rawTitle, [], videoDurationMs);
  // Urutan kata berpengaruh di pencarian Enchor, dan judul video bisa
  // Judul-Artis: cari dua urutan, gabung tanpa duplikat md5.
  const queries = [`${artist} ${title}`, `${title} ${artist}`]
    .filter((q, i, arr) => arr.indexOf(q) === i);
  const merged = new Map();
  let lastError = null;
  for (const q of queries) {
    try {
      for (const r of await searchEnchor(q)) if (!merged.has(r.md5)) merged.set(r.md5, r);
    } catch (e) { lastError = e; }
    // Sudah ada kandidat cocok persis: tidak perlu query kedua.
    if (matchEnchorChart(rawTitle, [...merged.values()], videoDurationMs).status === "match") break;
  }
  if (!merged.size && lastError) throw lastError;
  return matchEnchorChart(rawTitle, [...merged.values()], videoDurationMs);
}

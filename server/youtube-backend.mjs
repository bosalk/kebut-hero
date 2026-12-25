// Backend lokal KEBUT HERO: terima URL YouTube, yt-dlp + ffmpeg
// mengunduh & mengonversi audio ke cache lokal (.cache/, di-gitignore).
// Dipakai Vite dev server (middleware) dan server.mjs (produksi lokal).
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const rootDir = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
export const CACHE_DIR = process.env.KEBUT_CACHE_DIR
  ? path.resolve(process.env.KEBUT_CACHE_DIR)
  : path.join(rootDir, ".cache", "youtube-audio");
const YTDLP = process.env.YTDLP_BIN || "yt-dlp";
const FFMPEG = process.env.FFMPEG_BIN || "ffmpeg";

export const INSTALL_HINT =
  "Pasang dulu yt-dlp dan ffmpeg, lalu restart server:\n" +
  "• Windows:  winget install yt-dlp.yt-dlp Gyan.FFmpeg\n" +
  "• macOS:    brew install yt-dlp ffmpeg\n" +
  "• Linux:    sudo apt install ffmpeg && pipx install yt-dlp\n" +
  "Cek: yt-dlp --version && ffmpeg -version";

function run(cmd, args, { timeoutMs = 300000 } = {}) {
  return new Promise((resolve) => {
    let out = "";
    let err = "";
    let child;
    try {
      // yt-dlp hasil pipx tinggal di ~/.local/bin; pastikan ketemu walau
      // server distart dari shell yang PATH-nya belum memuat folder itu.
      const extraPath = [path.join(os.homedir(), ".local", "bin"), "/usr/local/bin"];
      const env = {
        ...process.env,
        PATH: [...extraPath, process.env.PATH || ""].join(path.delimiter),
      };
      child = spawn(cmd, args, { windowsHide: true, env });
    } catch (e) {
      resolve({ ok: false, code: -1, out, err: String(e), enoent: true });
      return;
    }
    const timer = setTimeout(() => child.kill("SIGKILL"), timeoutMs);
    child.stdout.on("data", (d) => { out += d; });
    child.stderr.on("data", (d) => { err += d; });
    child.on("error", (e) => {
      clearTimeout(timer);
      resolve({ ok: false, code: -1, out, err: String(e), enoent: e.code === "ENOENT" });
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      resolve({ ok: code === 0, code, out, err, enoent: false });
    });
  });
}

let toolCache = null;
export async function checkTools(force = false) {
  if (toolCache && !force) return toolCache;
  const [yt, ff] = await Promise.all([
    run(YTDLP, ["--version"], { timeoutMs: 10000 }),
    run(FFMPEG, ["-version"], { timeoutMs: 10000 }),
  ]);
  toolCache = {
    ytDlp: yt.ok,
    ffmpeg: ff.ok,
    ytDlpVersion: yt.ok ? yt.out.trim().split("\n")[0] : null,
    ffmpegVersion: ff.ok ? ff.out.trim().split("\n")[0] : null,
  };
  return toolCache;
}

export function parseYouTubeUrl(raw) {
  const text = String(raw || "").trim();
  if (/^[\w-]{11}$/.test(text)) return { videoId: text };
  let url;
  try {
    url = new URL(/^https?:\/\//i.test(text) ? text : `https://${text}`);
  } catch {
    return null;
  }
  const host = url.hostname.replace(/^(www\.|m\.|music\.)/, "");
  if (!["youtube.com", "youtube-nocookie.com", "youtu.be"].includes(host)) return null;
  let videoId = url.searchParams.get("v") || "";
  const parts = url.pathname.split("/").filter(Boolean);
  if (!videoId && host === "youtu.be" && parts[0]) videoId = parts[0];
  if (!videoId && parts.length >= 2 && ["shorts", "live", "embed", "v"].includes(parts[0])) {
    videoId = parts[1];
  }
  if (!/^[\w-]{11}$/.test(videoId)) return null;
  return { videoId };
}

const inFlight = new Map();

export async function fetchYouTubeAudio(rawUrl) {
  const parsed = parseYouTubeUrl(rawUrl);
  if (!parsed) {
    const e = new Error("Link YouTube tidak dikenali. Tempel link video (watch/youtu.be/shorts), bukan link playlist saja.");
    e.status = 400;
    throw e;
  }
  const { videoId } = parsed;
  fs.mkdirSync(CACHE_DIR, { recursive: true });
  const audioPath = path.join(CACHE_DIR, `${videoId}.mp3`);
  const metaPath = path.join(CACHE_DIR, `${videoId}.json`);
  if (fs.existsSync(audioPath) && fs.statSync(audioPath).size > 0) {
    let meta = {};
    try { meta = JSON.parse(fs.readFileSync(metaPath, "utf8")); } catch { /* meta opsional */ }
    return { videoId, title: meta.title || videoId, duration: meta.duration || 0, cached: true, audioPath };
  }
  if (inFlight.has(videoId)) return inFlight.get(videoId);

  const job = (async () => {
    const tools = await checkTools(true);
    const missing = [
      !tools.ytDlp && "yt-dlp",
      !tools.ffmpeg && "ffmpeg",
    ].filter(Boolean);
    if (missing.length) {
      const e = new Error(`Tool belum terpasang: ${missing.join(" dan ")}.\n${INSTALL_HINT}`);
      e.status = 501;
      e.missing = missing;
      throw e;
    }
    const url = `https://www.youtube.com/watch?v=${videoId}`;
    const outTemplate = path.join(CACHE_DIR, "%(id)s.%(ext)s");
    // JANGAN kirim `--ffmpeg-location ffmpeg`: yt-dlp menafsirkannya
    // sebagai path file/folder, bukan nama program di PATH, lalu gagal
    // ("ffmpeg-location ffmpeg does not exist") padahal perintah manual
    // tanpa argumen itu jalan. Hanya kirim kalau FFMPEG_BIN berupa path.
    const ffmpegLocationArgs = /[\\/]/.test(FFMPEG)
      ? ["--ffmpeg-location", FFMPEG]
      : [];
    const attempts = [
      // Percobaan 1: setara perintah manual yang terbukti jalan,
      // ditambah info-json buat judul/durasi.
      [
        "--no-playlist",
        "-x",
        "--audio-format", "mp3",
        "--audio-quality", "0",
        ...ffmpegLocationArgs,
        "--write-info-json",
        "-o", outTemplate,
        url,
      ],
      // Percobaan 2: paling polos, persis `yt-dlp -x --audio-format mp3`.
      ["--no-playlist", "-x", "--audio-format", "mp3", "-o", outTemplate, url],
    ];
    let res = null;
    for (let i = 0; i < attempts.length; i++) {
      console.log(`[kebut-hero] yt-dlp ambil ${videoId} (percobaan ${i + 1}/${attempts.length})…`);
      res = await run(YTDLP, attempts[i]);
      if (res.ok && fs.existsSync(audioPath) && fs.statSync(audioPath).size > 0) break;
      // yt-dlp kadang selesai tapi file-nya masih .webm/.m4a (post-process
      // gagal di tengah): konversi sendiri pakai ffmpeg.
      const leftover = fs.readdirSync(CACHE_DIR)
        .filter((f) => f.startsWith(`${videoId}.`) && /\.(webm|m4a|opus|ogg|wav)$/i.test(f))
        .map((f) => path.join(CACHE_DIR, f))
        .find((f) => fs.statSync(f).size > 0);
      if (leftover) {
        console.log(`[kebut-hero] konversi ${path.basename(leftover)} -> mp3 pakai ffmpeg…`);
        const conv = await run(FFMPEG, ["-y", "-i", leftover, "-vn", "-codec:a", "libmp3lame", "-q:a", "0", audioPath]);
        if (conv.ok && fs.existsSync(audioPath) && fs.statSync(audioPath).size > 0) {
          fs.rmSync(leftover, { force: true });
          res = { ...res, ok: true };
          break;
        }
        console.error(`[kebut-hero] ffmpeg gagal konversi:\n${(conv.err || "").trim().split("\n").slice(-6).join("\n")}`);
      }
      const tail = `${res.out}\n${res.err}`.trim().split("\n").slice(-8).join("\n");
      console.error(`[kebut-hero] yt-dlp percobaan ${i + 1} gagal (kode ${res.code}):\n${tail}`);
      // Bersihkan sisa partial sebelum percobaan berikutnya.
      for (const f of fs.readdirSync(CACHE_DIR)) {
        if (f.startsWith(`${videoId}.`) && !f.endsWith(".info.json")) {
          fs.rmSync(path.join(CACHE_DIR, f), { force: true });
        }
      }
    }
    if (!res?.ok || !fs.existsSync(audioPath) || fs.statSync(audioPath).size === 0) {
      const tail = `${res?.out || ""}\n${res?.err || ""}`.trim().split("\n").slice(-8).join("\n");
      const e = new Error(
        `yt-dlp gagal mengambil audio video ${videoId} (kode ${res?.code}). ` +
        `Detail lengkapnya ada di terminal server. ` +
        `Mungkin video privat/terbatas wilayah, atau yt-dlp perlu update (pipx upgrade yt-dlp).\n${tail}`,
      );
      e.status = 502;
      throw e;
    }
    console.log(`[kebut-hero] audio ${videoId} beres -> cache lokal.`);
    let meta = { title: videoId, duration: 0 };
    const infoPath = path.join(CACHE_DIR, `${videoId}.info.json`);
    try {
      const info = JSON.parse(fs.readFileSync(infoPath, "utf8"));
      meta = { title: info.title || videoId, duration: info.duration || 0 };
      fs.rmSync(infoPath, { force: true });
    } catch { /* meta opsional */ }
    fs.writeFileSync(metaPath, JSON.stringify(meta));
    return { videoId, ...meta, cached: false, audioPath };
  })();
  inFlight.set(videoId, job);
  try {
    return await job;
  } finally {
    inFlight.delete(videoId);
  }
}

function sendJson(res, status, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
  res.end(body);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let data = "";
    req.on("data", (chunk) => {
      data += chunk;
      if (data.length > 65536) reject(new Error("Body terlalu besar"));
    });
    req.on("end", () => resolve(data));
    req.on("error", reject);
  });
}

// Middleware kompatibel Vite (connect) dan http.createServer biasa.
// Mengembalikan true kalau request ditangani backend ini.
export async function handleApi(req, res) {
  const url = new URL(req.url || "/", "http://localhost");
  if (!url.pathname.startsWith("/api/")) return false;

  if (url.pathname === "/api/health" && req.method === "GET") {
    const tools = await checkTools();
    sendJson(res, 200, { ok: true, ...tools, installHint: INSTALL_HINT });
    return true;
  }

  if (url.pathname === "/api/youtube" && req.method === "POST") {
    try {
      const body = JSON.parse(await readBody(req) || "{}");
      const result = await fetchYouTubeAudio(body.url);
      sendJson(res, 200, {
        ok: true,
        videoId: result.videoId,
        title: result.title,
        duration: result.duration,
        cached: result.cached,
        audioUrl: `/api/audio/${result.videoId}.mp3`,
      });
    } catch (e) {
      sendJson(res, e.status || 500, {
        ok: false,
        error: e.message || "Backend gagal.",
        missing: e.missing || undefined,
      });
    }
    return true;
  }

  const audioMatch = url.pathname.match(/^\/api\/audio\/([\w-]{11})\.mp3$/);
  if (audioMatch && req.method === "GET") {
    const file = path.join(CACHE_DIR, `${audioMatch[1]}.mp3`);
    if (!fs.existsSync(file)) {
      sendJson(res, 404, { ok: false, error: "Audio belum ada di cache. Ambil dulu lewat POST /api/youtube." });
      return true;
    }
    const size = fs.statSync(file).size;
    const range = req.headers.range?.match(/bytes=(\d*)-(\d*)/);
    if (range) {
      const start = range[1] ? Number(range[1]) : 0;
      const end = range[2] ? Math.min(Number(range[2]), size - 1) : size - 1;
      res.writeHead(206, {
        "Content-Type": "audio/mpeg",
        "Content-Range": `bytes ${start}-${end}/${size}`,
        "Accept-Ranges": "bytes",
        "Content-Length": end - start + 1,
      });
      fs.createReadStream(file, { start, end }).pipe(res);
    } else {
      res.writeHead(200, {
        "Content-Type": "audio/mpeg",
        "Accept-Ranges": "bytes",
        "Content-Length": size,
      });
      fs.createReadStream(file).pipe(res);
    }
    return true;
  }

  sendJson(res, 404, { ok: false, error: "Endpoint tidak dikenal." });
  return true;
}

export function apiMiddleware() {
  return (req, res, next) => {
    handleApi(req, res)
      .then((handled) => { if (!handled && next) next(); })
      .catch((e) => {
        if (!res.headersSent) sendJson(res, 500, { ok: false, error: String(e) });
      });
  };
}

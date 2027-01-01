// Server lokal produksi: sajikan dist/ + backend YouTube (yt-dlp/ffmpeg).
// Jalanin: npm run build && npm start   (dev cukup: npm run dev)
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { handleApi, checkTools, INSTALL_HINT } from "./server/youtube-backend.mjs";

const root = path.dirname(fileURLToPath(import.meta.url));
const dist = path.join(root, "dist");
const port = Number(process.env.PORT || 5173);
const mime = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript",
  ".css": "text/css",
  ".json": "application/json",
  ".png": "image/png",
  ".svg": "image/svg+xml",
};

const server = http.createServer(async (req, res) => {
  try {
    if (await handleApi(req, res)) return;
  } catch (e) {
    res.writeHead(500, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ ok: false, error: String(e) }));
    return;
  }
  let pathname = decodeURIComponent(new URL(req.url || "/", "http://localhost").pathname);
  if (pathname === "/") pathname = "/index.html";
  const file = path.join(dist, pathname);
  if (!file.startsWith(dist) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
    res.writeHead(404, { "Content-Type": "text/plain" });
    res.end("Tidak ditemukan. Sudah npm run build?");
    return;
  }
  res.writeHead(200, { "Content-Type": mime[path.extname(file)] || "application/octet-stream" });
  fs.createReadStream(file).pipe(res);
});

server.listen(port, async () => {
  console.log(`KEBUT HERO jalan di http://localhost:${port}`);
  const tools = await checkTools();
  if (!tools.ytDlp || !tools.ffmpeg) {
    console.log("\n⚠️  Mode YouTube belum bisa dipakai:");
    if (!tools.ytDlp) console.log("- yt-dlp belum terpasang");
    if (!tools.ffmpeg) console.log("- ffmpeg belum terpasang");
    console.log(INSTALL_HINT);
  } else {
    console.log(`yt-dlp ${tools.ytDlpVersion} · ${tools.ffmpegVersion.split("Copyright")[0].trim()}`);
  }
});

# KEBUT HERO

Game rhythm gitar 5 lane di browser, alurnya ala Guitar Hero II:
lobi → pilih lagu → pilih kesulitan → **PLAY** → layar hasil → balik lobi.
Dibuat buat dimainkan sendiri di komputer lokal, pakai keyboard atau stick.

▶️ **Tonton gameplay:** https://x.com/OneOurly/status/2138168944649531632

| Lobi | Pilih lagu |
|---|---|
| ![Lobi](docs/screenshots/lobi.svg) | ![Pilih lagu](docs/screenshots/pilih-lagu.svg) |
| **Pilih kesulitan, lalu PLAY** | **Playlist** |
| ![Pilih kesulitan dan PLAY](docs/screenshots/kesulitan-play.svg) | ![Playlist](docs/screenshots/playlist.svg) |

## Fitur

- **Lobi satu layar satu keputusan** — MAIN, PLAYLIST, LAINNYA. Tidak ada
  menu numpuk: pilih lagu, pilih kesulitan, tombol PLAY besar muncul.
- **Kategori artis tanpa ketik** — tombol Terbaru, Avenged Sevenfold,
  Green Day, Metallica, Linkin Park, My Chemical Romance, Paramore, dan
  System of a Down langsung menampilkan chart dari
  [Enchor](https://enchor.us). Pencarian ketik juga ada di LAINNYA.
- **Chart Enchor asli** — klik lagu, backend lokal mengunduh paket chart
  itu saja (`.sng`), membongkarnya, dan memakai audio pasangan dari paket
  yang sama supaya sinkron. Paket multitrack digabung otomatis pakai
  ffmpeg. Paket album/setlist disaring keluar, yang tampil lagu satuan.
- **Cache lokal** — chart yang pernah diunduh tersimpan di
  `.cache/enchor/<md5>/` dan bisa dimainkan lagi offline tanpa download
  ulang. Cache tidak ikut masuk repo (lihat `.gitignore`).
- **Playlist** — tambah lagu dari kategori/pencarian, urutan bisa
  dinaikkan/diturunkan/dihapus, tersimpan di browser. Playlist daftar
  lagu untuk dipilih satu-satu, bukan antrean jalan sendiri: selesai lagu
  kembali ke lobi.
- **Kesulitan per lagu** — Easy, Medium, Hard, Expert, dan **Brutal**
  (chart Expert dengan scroll paling cepat dan jendela timing paling
  sempit). Varian yang tidak ada di chart ditandai "tidak ada" dan tidak
  bisa diklik. HUD menampilkan varian dan jumlah note yang dimainkan.
- **Link YouTube** — tempel link, klik **Ambil Lagu**: judul video dibaca,
  chart Enchor yang artis + judulnya cocok persis dipakai otomatis.
  Tidak ketemu, jatuh ke **auto-chart** dari audio video (onset, pitch,
  dan beat grid dari audio asli). Beda versi (live/remix/cover) tidak
  dipakai diam-diam.
- **Sumber lagu lain** — file lokal (drag-drop atau tombol Lagu Sendiri),
  lagu demo sintetis, dan import chart `.chart`/MIDI/JSON
  (contoh di `examples/`).
- **Star Power + whammy** — note biru berbintang mengisi meter; aktifkan
  dengan Space atau tombol stick hasil mapping. Whammy analog pada ekor
  hold hanya aktif saat Star Power menyala, gelombang tetap di dalam lane.
- **Pause** — Esc/P, Enter, atau tombol Start stick. Layar jeda berisi
  lanjut, ulang, kalibrasi, dan kembali ke lobi.
- **Mapping stick manual** — indeks tombol Gamepad API beda tiap merek,
  jadi lane 1–5, strum, Star Power, whammy, dan pause dipetakan sendiri
  dan tersimpan per gamepad di `localStorage`. Tidak ada mapping
  hardcode yang mengasumsikan tombol 0–4.
- **Kalibrasi latency** — stick dibaca tiap ~4 ms di luar render,
  judgement memakai timestamp pencetan, latency audio browser dikoreksi
  otomatis. Metronom kalibrasi 10 tap menghasilkan offset yang tersimpan.
- Skor, kombo, meter penonton (ROCK), nilai akhir, dan skor terbaik
  tersimpan di browser.

## Cara jalan

Syarat: Node.js 18+. Mode YouTube dan penggabungan multitrack Enchor
butuh **yt-dlp** dan **ffmpeg** terpasang di mesin yang sama.

```bash
npm install
npm run dev
```

Buka http://localhost:5173 — frontend dan backend lokal jalan sekaligus.
Produksi lokal: `npm run build && npm start`.

Pasang yt-dlp + ffmpeg:

```bash
# Windows
winget install yt-dlp.yt-dlp Gyan.FFmpeg
# macOS
brew install yt-dlp ffmpeg
# Linux (Debian/Ubuntu)
sudo apt install ffmpeg && pipx install yt-dlp
```

Di WSL, jalankan dari folder project di filesystem Linux, misalnya:

```bash
git clone https://github.com/bosalk/kebut-hero.git
cd ~/kebut-hero
npm install
npm run dev
```

Cek tool: `yt-dlp --version && ffmpeg -version`, lalu restart
`npm run dev`. Kalau tool belum ada, game menampilkan error yang jelas
beserta cara pasangnya; mode kategori Enchor lagu satuan dan lagu cache
tetap bisa jalan selama paketnya tidak butuh penggabungan multitrack.

## Kontrol

| Aksi | Keyboard | Stick |
|---|---|---|
| Lane 1–5 | `A` `S` `D` `F` `G` | hasil mapping sendiri |
| Note panjang | tahan tombol lane | tahan tombol lane |
| Star Power | `Space` | hasil mapping |
| Whammy | — | axis analog hasil mapping, saat Star Power aktif |
| Jeda / lanjut | `Esc` / `P` / `Enter` | tombol Start hasil mapping |
| Geser offset saat main | `[` dan `]` (±50 ms) | — |

## Struktur folder

```text
index.html               halaman game
src/main.ts              gameplay, menu, chart parser, auto-chart
src/style.css            tampilan menu dan HUD
src/guitarist3d.ts       karakter gitaris 3D di panggung
src/webgpuFx.ts          efek partikel WebGPU (fallback Canvas 2D)
server.mjs               server lokal produksi
server/youtube-backend.mjs   ambil audio YouTube via yt-dlp + ffmpeg
server/enchor-backend.mjs    cari/unduh/bongkar chart Enchor, cache lokal
examples/                contoh chart JSON dan .chart
public/models/           model gitaris GLB + lisensinya
docs/screenshots/        screenshot untuk README ini
.cache/                  cache chart/audio lokal (tidak masuk repo)
```

Model gitaris `public/models/guitarist-character.glb` berlisensi CC0 1.0,
detailnya di `public/models/LICENSES.txt`.

## Catatan dan batasan

- Ini game lokal satu pemain. Backend-nya server kecil di mesin sendiri
  buat yt-dlp, ffmpeg, dan unduhan chart; bukan layanan publik dan tidak
  ada akun.
- Chart dan audio lagu **tidak dibundel di repo ini**. Yang diunduh hanya
  chart yang dipilih, disimpan di `.cache/` mesin sendiri, dan tidak
  ikut ter-commit. Hapus folder `.cache` kalau mau bersih-bersih.
- Ketersediaan dan kualitas chart tergantung katalog Enchor. Chart yang
  cuma punya varian Expert tidak bisa dimainkan di Easy/Medium/Hard.
- Auto-chart dari audio adalah hasil analisis onset/pitch/beat, bukan
  chart buatan manusia; lagu dengan riff rapat atau tempo berubah bisa
  terasa kurang pas dibanding chart asli.
- Mode YouTube tergantung yt-dlp dan ketersediaan video; video yang
  dibatasi wilayah/usia bisa gagal diambil.
- Mapping stick, playlist, offset, dan skor terbaik tersimpan di
  `localStorage` browser, bukan di repo. Ganti browser atau bersihkan
  data situs akan mengosongkannya.
- Screenshot di `docs/screenshots/` adalah tangkapan UI versi saat ini
  yang dibungkus SVG berisi gambar ter-embed, supaya bisa di-push lewat
  jalur snapshot teks.

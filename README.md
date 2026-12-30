# KEBUT HERO — Rhythm Gitar Web

Game rhythm gitar 5 lane mirip Guitar Hero, buat dimainkan sendiri.
Tempel link YouTube lagu rock, chart-nya dibuat dari ketukan lagu aslinya.

Panggungnya sekarang pakai karakter gitaris 3D beneran (model GLB
"Guitarist Character" dari Mint, lisensi CC0 1.0 — lihat
`public/models/LICENSES.txt`) yang headbang ikut beat dan strum tiap
note kena, plus highway panjang ala Guitar Hero asli: ujung papan
jauh di atas layar, note terlihat lebih lama sebelum sampai receptor.
Kalau WebGL/model gagal dimuat, gitaris kartun 2D lama tampil sebagai
cadangan dan game tetap jalan.

## Jalanin (satu perintah)

```bash
npm install
npm run dev
```

Buka http://localhost:5173 — frontend dan backend lokal jalan sekaligus
dari perintah itu. Produksi lokal: `npm run build && npm start`.

## Syarat mode YouTube: yt-dlp + ffmpeg

Backend lokal memakai **yt-dlp** dan **ffmpeg** buat mengambil dan
mengonversi audio ke cache lokal (`.cache/`, sudah di-`.gitignore`).
Kalau belum terpasang, game dan server menampilkan error yang jelas
beserta cara pasangnya:

```bash
# Windows
winget install yt-dlp.yt-dlp Gyan.FFmpeg
# macOS
brew install yt-dlp ffmpeg
# Linux (Debian/Ubuntu)
sudo apt install ffmpeg && pipx install yt-dlp
```

Cek: `yt-dlp --version && ffmpeg -version`, lalu restart `npm run dev`.
Lagu yang pernah diambil tersimpan di `.cache/youtube-audio/<videoId>.mp3`,
jadi putaran berikutnya langsung dari cache. Hapus folder `.cache` kalau
mau bersih-bersih.

## Cara main

- **Keyboard A S D F G** (atau 1–5), klik/sentuh lane, atau stick.
- Note panjang: tahan tombolnya. **Esc/P**: jeda.
- **[ ]**: geser offset ±50 ms saat main.
- Skor, kombo ×1–×4, meter penonton, nilai S/A/B/C/D, skor terbaik tersimpan.
- **⭐ Star Power**: note biru berbintang ngisi meter Star Power (note biasa
  juga ngisi sedikit). Meter ≥50% → pencet **Space**, **miringkan stick/gitar**,
  atau tombol stick hasil mapping slot Star Power (preset: Select). Layar jadi
  **biru berapi**, note biru, **skor dobel** (×2–×8), miss lebih ringan, meter
  terkuras ~15 detik dari penuh.
- **🎸 Solo**: bagian terpadat lagu (dihitung dari chart-nya) ditandai cincin
  emas + banner SOLO; selesai solo dapat bonus sesuai persen kena
  (≥95% = +5.000).
- **🔥 Encore + firework**: 15% terakhir lagu penonton menggila (tangan naik,
  confetti, health nambah pelan); lagu selesai ditutup **firework** di belakang
  panel hasil.
- **Hit "tas tas tas"**: tiap note kena receptor menghentak (squash) dan
  meledak bintang sparkle + percikan streak + shockwave dobel + flash +
  semburan api, layar bergetar tipis terkendali. Tiap kelipatan kombo
  10/20/30… teks **"N KOMBO!"** besar meledak di tengah + hujan bintang
  (lebih besar lagi di 25/50/75…).
- **Gitaris panggung** di kiri highway: strum tiap note kena, headbang
  mengikuti beat yang makin liar ikut kombo, tangan kiri geser di neck
  mengikuti lane, nunduk lesu tiap miss, lompat + gitar berapi di kombo
  tinggi. Highway-nya **papan ala Guitar Hero**: permukaan ebony gelap
  bertekstur, strip lane berwarna samar, garis pemisah + senar lane jelas,
  fret bar mengikuti beat lagu (birama tiap 4 beat lebih tegas, tipis dan
  fade di ujung jauh biar tidak bikin pusing), rel logam samping berstud,
  nut di ujung atas, garis pukul di receptor, inlay mother-of-pearl diam.

- **⚡ WebGPU FX**: api, partikel, glow, shockwave, dan sparkle digambar
  GPU (instanced quads + shader WGSL, blending additive) di layer
  transparan di atas game, resolusi HD mengikuti skala render canvas
  utama. Semburan api/percikan dibuat lebih rapat karena GPU sanggup,
  plus halo glow receptor dan bara ambient saat kombo panas/Star Power.
  Statusnya tampil di menu ("⚡ WebGPU FX aktif" atau "Canvas FX …").
  Kalau browser tidak support WebGPU (atau device GPU lost di tengah
  main), efek yang sama otomatis digambar Canvas 2D seperti sebelumnya —
  gameplay tidak berubah. Matikan manual: buka game dengan `?gpu=off`.

## Stick / gitar USB

Klik **🎸 MAPPING STICK**. Indeks tombol Gamepad API beda-beda tiap merek,
jadi tidak ada mapping bawaan — petakan sendiri: klik **Remap** di
**Lane 1–5**, **Strum Up/Down**, atau **⭐ Star Power**, lalu tekan tombol/axis stick-nya
(tombol `pressed`/`value > 0.5`, axis `|val| > 0.65` + arah).
Nama gamepad (`gamepad.id`) tampil, ada dropdown pilih device kalau lebih
dari satu, indikator live tombol yang sedang ditekan, preset stik biasa
(**L2 L1 R1 R2 A/X**, strum D-pad), hapus mapping, dan pilihan wajib
strum. Mapping tersimpan di `localStorage` per gamepad. Saat main dipakai
edge detection dengan hysteresis (`value > 0.45` nyala, `<= 0.30` lepas)
supaya trigger analog LT/RT responsif. Keyboard **A S D F G** tetap jalan.

## Chart riff dari audio asli (bukan acak, bukan BPM konstan)

Audio di-decode (`decodeAudioData`), lalu dianalisis per frame dengan FFT:

1. Energi tiga band: **bass** 30–180 Hz, **mid** 180–2500 Hz,
   **high** 2500–9000 Hz.
2. **Onset** = kenaikan energi (spectral flux) tiap band, digabung
   berbobot dengan band mid (gitar) paling berat, dipilih dengan
   threshold adaptif terhadap rata-rata lokal.
3. **Pitch-tracking melodi**: nada dominan band gitar 160–2200 Hz per
   frame (puncak spektral + penekanan harmonik + interpolasi parabolik).
   **Lane mengikuti kontur nada riff** — melodi naik lane naik, melodi
   turun lane turun, nada berulang (pedal) tetap di lane sama, gerakan
   nada kecil tidak bikin lane lompat jauh. Perubahan nada legato
   (hammer-on) tanpa serangan baru juga jadi note.
4. Note dobel (chord) cuma buat power-chord beneran: bass + mid
   menghantam bersamaan.
5. **Cooldown** global dan per lane supaya note tidak menumpuk mustahil.
6. **Sustain dilacak frame demi frame**: nada yang pitch + energinya
   bertahan ≥0,32 detik jadi **note panjang (hold) sepanjang bunyi
   aslinya** — nada tinggi yang ditahan tidak lagi jadi bulet cuma
   karena drum bunyi di tengahnya. Nada pendek yang energinya
   langsung jatuh, dan riff nada sama yang dipetik berulang, tetap
   **bulet**. Selama hold bunyi, ketukan drum di tengahnya tidak
   jadi note (pemain lagi nahan tombol); hold dipotong tepat saat
   nada melodi berikutnya masuk, ekornya di-snap ke grid beat.
7. **Beat-tracking**: tempo dideteksi dari envelope ketukan drum
   (autokorelasi 55–190 BPM), lalu urutan beat dilacak dengan dynamic
   programming mengikuti drift tempo lagu. Semua note **di-snap ke
   subdivisi beat** (Santai 8th, Normal/Brutal 16th, triplet kalau lagu
   shuffle), onset jauh dari ketukan dibuang, note 16th ganjil cuma
   lolos kalau aksen drum/riff-nya keras. Garis fret, denyut lampu, dan
   headbang gitaris mengikuti beat grid yang sama; BPM terdeteksi tampil
   di label lagu.

**Kepadatan** mengatur seberapa rapat chart-nya:

- **Santai** — ketukan utama saja, cooldown panjang.
- **Normal** — seimbang (default).
- **Brutal** — hampir semua onset, cooldown pendek, chord lebih sering.

Kepadatan bisa diganti di menu atau tombol di dalam game (note berikutnya
dibangun ulang). **Slider offset** (−500…+500 ms) menggeser semua note
terhadap audio kalau terasa meleset, dan tersimpan di browser.

## Kalibrasi latency

Stick dibaca tiap ~4 ms di luar render, dan judgement memakai
timestamp saat tombol beneran ditekan (stick/keyboard/klik), bukan
saat frame berikutnya memprosesnya. Latency keluar audio
(`outputLatency` browser) dikoreksi otomatis, jadi garis pukul
nempel ke bunyi yang didengar. Angka delay terukur tampil di menu
dan layar jeda.

Kalau masih terasa meleset, klik **⏱ KALIBRASI LATENCY** di menu
atau layar jeda. Metronom bunyi tiap 600 ms (100 BPM); tap tepat pas
bunyi kliknya pakai tombol **TAP!** besar, spasi, **A S D F G**, atau
tombol stick apa saja. Sesudah 10 tap valid, median keterlambatan
tap jadi offset sinkronisasi yang disarankan — klik **SIMPAN &
PAKAI OFFSET**. Offset tersimpan di `localStorage` dan berlaku di
semua mode (demo, file, YouTube, chart impor). Offset lama dari
versi sebelumnya otomatis dikurangi latency audio sekali, supaya
koreksinya tidak dobel; mapping stick tidak berubah.

## Sumber lagu

- **▶ MODE YOUTUBE** — tempel link video, klik **AMBIL & MAIN**.
  Backend: `POST /api/youtube` → yt-dlp + ffmpeg → cache lokal →
  `GET /api/audio/<id>.mp3`. Status tool dicek di `GET /api/health`.
- **Drag-drop file lokal** — jatuhkan MP3/WAV/OGG/M4A/FLAC ke jendela game,
  langsung dianalisis dan dimainkan. Tombol **LAGU SENDIRI** juga bisa.
- **LAGU DEMO** — rock n roll sintetis orisinal 168 BPM.
- **IMPORT CHART** (opsional) — pola note dari file terpisah, menggantikan
  hasil analisis onset untuk lagu berikutnya:
  - **JSON**: `{ "title": "...", "bpm": 140, "offset": 0, "notes":
    [{ "time": 4.29, "lane": 2, "hold": 0.8 }, { "beat": 8, "lane": 4 }] }`
    (`lane` 0–4; contoh `examples/contoh-chart.json`)
  - **.chart** Clone Hero: `[SyncTrack]` tempo + section
    Easy/Medium/Hard/ExpertSingle (contoh `examples/contoh-chart.chart`)
  - **MIDI**: pitch gitar 60–64/72–76/84–88/96–100 per level.

## Level

Easy / Medium / Hard / Expert ala Guitar Hero 2: kecepatan scroll (2,80 / 1,95 / 1,15 / 0,90 detik tempuh note), kerapatan note, dan lebar jendela timing naik bertahap — Hard jauh lebih kencang dari Medium, Expert paling kencang dan rapat
(serta section chart file yang dipilih). Kepadatan Santai/Normal/Brutal
terpisah dari level.

## Chart Enchor (enchor.us)

Kotak **CHART ENCHOR** di menu: ketik nama lagu/artis, klik satu hasil,
backend lokal mengunduh paket `.sng` chart itu saja dari Enchor,
membongkarnya (file `.chart`/`.mid` + audio pasangannya), dan langsung
main tanpa import manual. Audio pasangan dari paket yang sama dipakai
supaya sinkron persis dengan chart-nya; audio YouTube tidak dipakai
untuk chart Enchor karena beda potongan/awal lagu bisa menggeser sinkron.

- Pencarian lewat API publik resmi `POST https://api.enchor.us/v1/search`,
  unduhan `https://files.enchor.us/<md5>.sng` (atau `_novideo.sng`).
  Hanya chart yang diklik yang diunduh, tidak ada unduhan massal katalog.
- Paket multitrack (song.ogg + guitar.ogg + drums.ogg, dst.) digabung
  otomatis pakai ffmpeg jadi satu file. Tanpa ffmpeg, error-nya jelas.
- Hasil unduhan disimpan di `.cache/enchor/<md5>/` (masuk `.gitignore`,
  tidak ikut ter-commit dan tidak dibundle ke zip script). Chart yang
  sudah pernah diunduh tampil di daftar cache menu dan bisa dimainkan
  offline tanpa download ulang.
- Garis fret mengikuti tempo SyncTrack chart tersebut.

### Otomatis dari link YouTube

Tempel link YouTube dan tekan **AMBIL & MAIN**: backend membaca judul
video, membersihkannya jadi artis + judul (tag seperti `[Lyrics on
screen]`/`[Full HD]` dibuang), lalu mencari chart Enchor yang artis
dan judulnya sama persis sesudah normalisasi. Ketemu: chart + audio
pasangan Enchor diunduh ke cache dan langsung dimainkan, status
menampilkan "Mode chart Enchor". Tidak ketemu: jatuh ke auto-chart
dari audio YouTube, status menampilkan "Mode auto-chart YouTube"
beserta alasannya. Beda versi (live/remix/cover/akustik/dll.) tidak
pernah dipakai diam-diam: UI menampilkan pilihan chart Enchor versi
itu atau auto-chart YouTube.

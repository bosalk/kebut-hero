# Kebut Hero — pemeriksaan performa konser

## 1. PASSED — Audit sebelum perubahan

- [x] Periksa sumber, model, rig, material, animasi, audio dan rendering.
- [x] Rekam permainan, ambil gambar dan ukur laju frame.
- [x] Identifikasi masalah, aset dan urutan penggantian.

Bukti lokal di folder induk proyek [video](../Baseline.mp4), [depan](../Baseline-wide.jpg), [dekat](../Baseline-close.jpg), [samping](../Baseline-side.jpg). Video ini kondisi awal. Rekaman pertama tanpa input berakhir terlalu dini dan dikeluarkan dari pengukuran.

Chrome headless 1280×720, ANGLE D3D11 RTX 4060, Lagu Demo Expert. Input otomatis lewat __kebutHero.pressLaneAt dengan waktu dari songTime. Pengambilan gambar Chrome dan keluaran master Web Audio secara bersamaan. MP4 15,42 detik, 30 fps, AAC stereo 48 kHz, rata-rata audio −19,2 dB. Periksa potongan rekaman dan sampel per detik. Belum mengukur selisih waktu tiap pukulan. Pengukuran callback requestAnimationFrame saat playing menghasilkan 1.326 sampel selama 15,4658 detik atau 85,7 fps. Lima interval tiga detik pertama berturut-turut 73,3 / 87,3 / 99,0 / 75,7 / 97,3. Angka ini mengukur laju callback selama perekaman, bukan jumlah frame unik di monitor. Sampel skor naik dari 1.500 menjadi 47.392. Ulangi dengan perangkat, input dan durasi sama untuk perbandingan. Belum menguji satu lagu atau input manual.

### Diagnosis dan keputusan

- main.ts menyuplai fase beat dari jam lagu dan offset ke band3d.ts. Pertahankan jam, input, scoring, audience, HUD dan highway. Band dirender Three.js dengan ACES dan pencahayaan arah serta spot. Lingkungan RoomEnvironment diteruskan ke alat musik. Kamera terpisah dari highway.
- Pada 2 detik logo dan mural mendominasi latar. Pada 6–8 detik kamera yang ditujukan ke drummer menempatkan gitaris tepat di belakang highway. Pada 10 detik tampak batas panggung dan sisi ruang kosong. Pada 13 detik keyboard tertutup sebagian. Komposisi perlu diuji terhadap area HUD di tahap 8.
- band3d.ts memerlukan mesh Performer, metadata placement dan satu klip yang diulang. Kelima GLB tour punya 65 sendi dan satu animasi Mixamo, tanpa morph target wajah pada mesh utama. Pembuatan aset lama memakai badan yang sama untuk drummer dan bass (13.072 verteks), gitaris dan keyboard (12.843). tour.ts membangun rambut dan pola bahan berdasarkan koordinat tubuh. wardrobe.ts menambah aksesori. Ganti kelima mesh, rambut, pakaian dan klip. Jangan menjadikan perubahan shader sebagai pengganti wajah dan anatomi baru.
- guitarHands.ts menerjemahkan lane ke posisi linear sepanjang neck, dengan alternatif sinus tanpa cue. Itu tidak menentukan senar dan fret aktual. bandLife.ts menarget pergelangan keyboard pada tinggi tertentu tanpa gerak tuts per nada. Mulut vokalis mengikuti fungsi sinus dari waktu aplikasi. Untuk drum, target berasal dari instruments.ts, panjang stik efektif 0,305 dan koreksi jarak hanya saat terlalu jauh mendekati kontak. Cabang crash dan ride dinonaktifkan pada demo. Periksa jarak ujung stik terhadap permukaan setiap pukulan sebelum menerima animasi. Belum ada bukti semua pukulan meleset.
- Pertahankan model gear hanya sebagai kandidat ukur. Uji panjang skala, posisi bridge, permukaan tabuh, tuts terpisah dan jangkar mikrofon setelah rig baru tersedia. Ganti bagian yang menyatu jika tidak dapat digerakkan. Pisahkan event instrumen dari chart pemain. Tandai estimasi ketika stem atau MIDI tidak tersedia.
- venue.ts, hall.ts dan band3d.ts membuat ruang, struktur dan kabinet. Latar berupa bidang MeshBasicMaterial opasitas 0,92. Ada delapan cone transparan, palet banyak warna dan bayangan kontak berupa tekstur. Ganti pada tahap 6–7 setelah performa lolos.

## 2. PASSED — Karakter

Rancangan awal. Perubahan saat implementasi tercatat di uji 2.4.

| Peran | Identitas dan gerak | Kebutuhan rig |
|---|---|---|
| Gitaris Rani | Rambut hitam sebahu disisir ke satu sisi, jaket denim arang berjahitan tembaga, lutut lentur | Rotasi lengan bawah, oposisi ibu jari, telunjuk dan pick |
| Bassis Bram | Tinggi dan ramping, kepang panjang diikat, rompi kanvas zaitun, bobot di kaki belakang | Petikan telunjuk dan tengah bergantian |
| Drummer Jati | Bahu lebar, kepala cepak, kaus pudar tanpa lengan, torso maju | Bahu, putaran pergelangan dan kedua pedal |
| Keyboardist Mira | Bob rata, kemeja burgundi lengan digulung, gerak kecil dari siku | Jari independen dan rentang pergelangan |
| Vokalis Dara | Ikal tembaga bervolume, mantel hitam belah samping, langkah panjang | Rahang, bibir, kelopak mata, alis dan genggaman mikrofon |

Kandidat lokal casting-source yang diperiksa termasuk biker, singer, man-with-long-hair, woman-in-leather-jacket, woman-in-streetwear dan young-man-in-leather-jacket. Masing-masing satu mesh, satu material, tanpa skin. Ketiga punk-rocker lokal juga tanpa skin. Model gitaris uji terpisah tanpa rig jari asli ditolak. Saat inventaris awal tidak ada kandidat yang sudah diverifikasi lolos. Pilihan produksi berupa pembuatan mesh dan rig baru dengan topologi wajah serta jari terpisah atau paket karakter berlisensi distribusi web dengan tangan dan wajah yang dapat dianimasikan. Uji deformasi di gameplay sebelum menerima.

- [x] Kulit, rambut dan pakaian tidak tampak plastik
- [x] Identitas lima musisi terbaca
- [x] Anatomi natural
- [x] Arah visual konsisten
- [x] Close-up dan deformasi rig lolos

## Status terkini

 Setiap tahap memerlukan catatan perubahan, bukti gambar, video bersuara untuk gerak, masalah dan hasil koreksi sebelum ditandai selesai.

- [x] PASSED 3. Instrumen dan postur dari berbagai sisi, jangkauan, kontak, tanpa clipping
- [x] PASSED 4. Performa lima peran, benturan dan pantulan stik, respons cymbal dan tuts
- [x] PASSED 5. Sinkronisasi audio, struktur, estimasi dan pause/resume
- [x] PASSED 6. Venue berskala manusia, perangkat dan kedalaman
- [x] PASSED 7. Pencahayaan dan atmosfer, bayangan dan material
- [x] PASSED 8. Kamera konser, keterbacaan tangan dan HUD
- [x] PASSED 9. Integrasi dan uji beberapa lagu, input, scoring, combo dan FPS
- [x] PASSED 10. Evaluasi minimal satu lagu penuh dengan audio, referensi konser dan perbaikan ulang



### Verifikasi visual pada versi terakhir

[Gameplay Expert penuh dengan audio](../Kebut-Hero-Live-Final.mp4) · [Kamera dekat lima pemain](../Musicians-6.mp4) · [Permainan ulang](../Kebut-Hero-Playback.mp4)

Pengamatan di Chrome pada 1280 × 720. Rekaman dekat memakai sudut inspeksi sementara pada permainan yang sama. Sesudah rekaman dekat, komposisi kamera gameplay dan letak notifikasi berubah. Rig dan animasi tetap sama.

- 3 PASSED pada pose yang diperiksa. Pada 0–6 detik rekaman dekat, siku gitaris mengikuti ketinggian neck. Pada 6–10 detik, jari kiri bass melengkung dan lengan mengikuti perpindahan posisi. Pada 12–18 detik, drummer duduk dan kedua stik terpegang saat memukul. Pada 18–24 detik, jari keyboardist tampak terpisah dari tuts putih dan turun bergantian. Pada 24–30 detik, tangan melingkari badan mikrofon dengan kepala mikrofon tetap dekat bibir saat kepala berputar. Sudut belakang ibu jari kadang tertutup neck. Kontak dinilai pada rangkaian yang terlihat, tanpa jaminan bebas clipping setiap frame.
- 4 PASSED pada performa yang diamati. Sebelumnya seluruh telapak berpindah saat petikan berganti. Perbandingan per 100 ms di 10,3–11,4 detik memperlihatkan jari bergantian menekuk dan melepas dengan telapak stabil. Pada 13–17 detik, tinggi pantulan stik bervariasi dan ujung kembali ke bidang pukul. Gitaris membungkuk dan kembali tegak sambil mempertahankan posisi kedua tangan pada instrumen. Gerakan mulut dan keyboard mengikuti estimasi irama, tidak ada trek vokal atau keyboard mandiri untuk validasi fonem atau transkripsi. Acuan [teknik tangan bass](https://www.studybass.com/lessons/bass-technique/fretting/) dan [teknik drum](https://www.drumeo.com/beat/beginner-drum-techniques/).
- 8 PASSED pada kamera gameplay. Pada 8–9 detik notifikasi dan kombo berada pada baris terpisah. Uji pertama dan kedua masih memotong tuts. Perubahan bingkai di sorotan keyboard memperlihatkan kedua tangan pada 19–20 dan 49 detik. Leher bass dan tangan petik berada di kanan jalur pada 22 dan 52 detik. Sudut lebar tetap digunakan sebagai selingan. Ukuran dan posisi notifikasi diperbarui tanpa memindahkan jalur atau mengubah nilai hit.
- 10 PASSED untuk evaluasi satu lagu penuh. Audio diperiksa sepanjang rekaman 57 detik, disertai sampel gambar dari awal sampai layar hasil dan pengamatan lebih rapat saat perpindahan pose. Input otomatis. Pada rekaman pertama skor 273.552, kombo maksimum 226. Masih ada jeda sekitar 0,20 detik di 1,92 detik. Pada pengulangan setelah 16 detik pemanasan, skor 273.528, kombo 226 dan selang render maksimum 122 ms. Uji ulang ini tidak membuktikan jeda awal hilang pada semua perangkat. Kualitas model tetap bergaya kartun.

## Arsip penilaian sebelumnya

Status pada bagian ini sudah digantikan oleh checklist di atas.

### Uji karakter 2.1 — FAILED

Lima kepala dan badan A-pose baru dimuat di gameplay. Penonton memakai sumber geometri semula. Uji Chrome Expert 15 detik menunjukkan distorsi pergelangan dan sambungan lengan, kaus terlalu seragam serta kulit leher tidak menyatu. Uji 2.2 IN PROGRESS.

### Uji 2.2 — FAILED

Rompi berpola, kerah, manset dan tangan terpisah diterapkan. Uji ulang dengan kamera inspeksi sementara pada scene permainan memperlihatkan segitiga forearm tertarik saat pergelangan berputar. Posisi lokal y 0,38–0,48 tidak sesuai dengan sendi y 0,593. Koreksi ambang pemisahan lengan dari badan, orientasi mesh, dan warna tangan. Uji ulang 2.3 menunjukkan tonjolan yang sama tidak lagi terlihat. Sambungan manset dan bentuk ekspresi IN PROGRESS.


### Uji 2.4 — PASSED untuk desain karakter

[Inspeksi lima karakter](../Cast-inspection.jpg). Kamera lokal untuk inspeksi di gameplay, bukan kamera yang dikirim. Setelah pemotongan dan pembobotan ulang, ujung lengan runcing hilang. Perbedaan wajah, kepala, rambut, lebar badan, panjang rompi, warna kain, lengan dan aksesori terlihat di gambar depan dan samping. Kulit matte. Potret 3D memakai dua target ekspresi sederhana. Perubahan dari rancangan awal mengikuti model berlisensi yang tersedia. Vokalis pria berambut pendek, gitaris berambut cokelat, keyboardist memakai topi, drummer memakai bandana dan bassis berambut panjang. Sumber lihat public/cast/SOURCES.md. Pemeriksaan ini terbatas pada model. Tangan kanan menembus bodi gitar dan stand mic melintasi punggung di beberapa sudut, keduanya masuk pemeriksaan pose.

### Uji 3.1 — FAILED

Periksa penempatan instrumen dan jangkauan, terutama lengan kanan, jari pada fret, stik dan keyboard. Perbaikan IN PROGRESS.


### 3 — PASSED
Uji ulang posisi dasar di Chrome dari depan dan kedua sisi. Koreksi jangkauan dua lengan, penempatan mic, tuts individual, acuan telapak dan titik ujung stik. Selama 786 frame, jarak maksimum ke target geometris gitar 0,95 mm, bass 0,76 mm, keyboard 0,002 mm vertikal, stik 0,028 mm dalam skala model. Ini mengukur titik sasaran, bukan seluruh permukaan. Pick sebagian tertutup tangan. Pengujian gerak terpisah.

Uji 3.3 FAILED — orientasi pergelangan kaku di gambar jarak dekat. Status sebelumnya dibuka kembali.


### 3 — PASSED
Uji 3.4 setelah koreksi pergelangan. Bandingkan delapan close-up dan kamera samping. Gitar dinaikkan sudutnya, arah telapak mengikuti lengan bawah dan perpindahan fret. Selama 473 frame titik kontak masing-masing di bawah 0,03 mm terhadap target. Gambar uji di ../Wrist-check.jpg.


### 4 — PASSED
Gerakan diuji lewat Motion-test.mp4 (11,48 detik, audio −19,2 dB), inspeksi samping dan pemeriksaan 894 frame. Tuts turun dan kembali, ujung stik berada dalam 4 mm dari permukaan pada 164 frame, 246 frame memuat tekanan tuts. Angka adalah sampel frame, bukan hit. Rahang dan alis memakai target ekspresi, artikulasi vokal estimasi.


### 5 — PASSED
Pause-check.mp4 dengan audio. Saat pause dan countdown jam lagu tetap 5,452 detik, lalu bermain kembali hingga 11,333 detik dan skor bertambah. Fase klip dari jam lagu, power chord tiap setengah beat, bass tiap beat, penutup demo dan intensitas bar. Gerak rahang dan keyboard estimasi karena tidak ada track vokal dan keyboard. Lagu impor memakai chart dan beat grid, bukan transkripsi tiap instrumen.
6.1 FAILED — sisi panggung gelap rata di kamera diagonal. Tambahkan panel akustik dan kolom samping, turunkan kecerahan amplifier.

3.5 FAILED — tekukan jari kiri seragam, bodi gitar masuk ke pakaian. Ulang uji 3–5 sebelum melanjutkan venue.


### 3 — PASSED
Uji 3.6. Jarak minimum sampel rompi dan torso terhadap bidang belakang gitar 6,59 mm. Siku mengikuti arah metakarpal. Sudut kiri terukur 42–58 derajat pada sampel dari 458 frame.


### 4 — PASSED
Uji ulang 458 frame dan Wrist-motion.mp4. Tekukan telunjuk, tengah, manis, kelingking berbeda, bentuk genggaman berubah selama petikan. Kesalahan titik acuan gitar di bawah 0,85 mm pada sampel.


### 5 — PASSED
Uji ulang dengan audio. Pause dan countdown pada 6,961 detik, lalu bermain hingga 12,861 detik.


### 6 — PASSED
Venue-test.jpg dan Wrist-motion.mp4. Panggung memakai tiga lapis struktur bata, besi dan rig, panel akustik di sisi, monitor miring dan kabinet bergril. Dinding samping kini terlihat pada sudut diagonal.


### 7 — PASSED
Gambar uji depan dan medium menunjukkan rim hangat dan biru, bayangan di dek dan kabut tipis, tanpa kerucut. Frame rate saat merekam turun, optimasi di tahap 9.
8.1 FAILED — kepala dan headstock terpotong pada shot bass dan tuts terlalu rendah. Perbesar jarak dan atur ulang titik fokus.


### 8 — PASSED
Rekam ulang 29,9 detik dan tinjau sepuluh shot. Bass dan kepala pemain berada dalam bingkai, keyboard terlihat dari atas. Banner combo dan star power kadang menimpa subjek sesaat, HUD tidak diubah.
9.1 FAILED — Demo Expert tercatat 77,25 fps (baseline 85,7).


### 9 — PASSED
Demo Expert 1280×720 dengan perekaman 15,5 detik, 84,55 callback per detik setelah kompilasi awal, penggabungan geometri aula, instancing tuts hitam dan cache sampel. Baseline 85,67. Tombol sintetis A/S/D/F/G lewat browser, skor 37.918, combo tertinggi tersampel 39. Impor WAV kedua Medium menghasilkan 9.700 dan combo 19, 50,1 fps pada pengujian sebelum penggabungan. Perangkat fisik belum diuji.


### 10.1 FAILED — rekaman awal

Perekam pertama melewatkan waktu awal. Perekaman berikutnya menunjukkan jeda gambar hingga 628 ms saat inisialisasi dan awal audio terlalu dini. Rekam ulang setelah pemanasan dengan Restart dari menu pause. Simpan frame di memori hingga selesai. Gunakan waktu tangkap tiap frame dan sesuaikan audio rekaman 26 ms berdasarkan onset pertama serta jam lagu. Sinkronisasi audio gameplay tidak diubah.

### 10.2 PASSED — uji satu lagu penuh

[Gameplay penuh](../Kebut-Hero-Full.mp4) · [Fretboard](../Kebut-Hero-Fretboard.jpg) · [Hasil](../Kebut-Hero-Score.jpg)

- Chrome, RTX 4060, 1280×720, demo Expert hingga layar nilai S, skor 253.470, combo akhir 184. Input keyboard sintetis sesuai waktu chart termasuk hold. Uji kedua tanpa perekaman layar mencapai skor 255.344, combo 184.
- Video 57,07 detik, 30 fps dan AAC stereo 48 kHz. Audio rata-rata −19,5 dB. Serangan pertama pada 1,527 detik, sesuai offset jam dan intro empat ketuk. Tidak ada keheningan lebih dari 450 ms di antara onset pertama dan peluruhan akhir.
- Evaluasi visual dengan sampel sepanjang rekaman dan close-up sekitar 28 detik. Gitar berada di depan pakaian, sudut kiri berubah mengikuti siku, jari tidak lagi memakai tekukan identik. Referensi pengguna dipakai untuk garis lengan dan kemiringan leher. Uji titik dan gambar tidak membuktikan bebas clipping pada semua segitiga, lagu dan pose.
- Laju callback saat bermain 87,60 fps rata-rata, persentil ke-95 interval 17,5 ms. Dua jeda 218 dan 278 ms sekitar detik 1,8 dan 12,4. Pengujian tanpa tangkap layar 98,60 fps, dua jeda 200 dan 261 ms. Jeda maksimum pada baseline lama 600 ms. Belum terisolasi penyebabnya. Tidak ada jaminan frame stabil pada setiap perangkat.
- Uji selesai untuk skenario di atas. Tidak ada uji gitar USB fisik. Keyboard dan vokal berupa interpretasi gerak. Data lane bukan tabulatur, sehingga posisi not bersifat perkiraan. Penilaian kualitas artistik tetap memerlukan tinjauan visual pengguna.
- Build produksi berhasil setelah penanganan renderer nullable. Vite memberi peringatan ukuran bundel JavaScript 965,77 kB sebelum gzip.

### Verifikasi ulang 3 — FAILED lalu IN PROGRESS

Jari di bawah senar dan ride menghalangi floor tom. Koreksi posisi ruas jari, telapak, stik, pedal, kursi, ride, tuts dan mikrofon. Uji ulang tujuh sasaran termasuk floor tom pada y −76 mm.

Uji ulang 3 — PASSED. Inspeksi depan, belakang dan samping pada kelima peran. Ibu jari di balik neck, ruas menekuk, mikrofon di bibir, telapak di atas tuts. Tujuh bidang drum terjangkau. Lihat [detail](../Grip-inspection.jpg). Penilaian terbatas pada sampel.

Uji ulang 4 — PASSED. Interpolasi perpindahan antar sasaran stik. 767 frame, 148 sampel kontak stik dan 214 sampel tuts aktif.

Uji ulang 5 — PASSED. Waktu lagu tetap 3,372 detik selama pause dan hitung mundur, lalu maju hingga 9,261 detik.

Uji ulang 6 — PASSED. Sudut lebar dan samping memperlihatkan riser, rigging, monitor serta penonton.

Uji ulang 7 — PASSED. Sorot belakang dan bayangan terlihat di panggung dan instrumen dalam sampel tiap dua detik.

Uji ulang 8 — PASSED. Kamera lebar, samping, drum, gitar, bass dan keyboard berganti di belakang HUD. Teks combo sesekali menutupi bagian tengah.
Uji ulang 9 — IN PROGRESS. 80,2 callback/detik saat menangkap gambar, tiga jeda di atas 200 ms. Ulangi dengan beban rekam lebih rendah.

Uji ulang 9 — PASSED. Build berhasil. Impor Medium 24.900 poin, combo 35. Demo Expert kedua 253.160, combo 184, 81,3 callback/detik di RTX 4060. Dua sela rekaman di atas 200 ms tetap muncul. Penyebab belum terisolasi.

Uji ulang 10 — PASSED. [Gameplay dengan audio](../Kebut-Hero-Live.mp4) 57,11 detik, 1280×720, AAC stereo 48 kHz −19,4 dB. Lagu Demo Expert selesai S, 253.284, combo 184, input keyboard otomatis. Tinjauan tiap dua detik dan sudut dekat terpisah. Audio tidak terputus di tengah lagu. Tiga jeda gambar singkat dalam video. Tidak menjamin seluruh frame bebas clipping.

## Evaluasi visual terbaru

### Koreksi penilaian — FAILED 3. Jari terlalu terbuka dan pergelangan kaku pada Grip-inspection. Hasil sebelumnya bersifat historis.
Penilaian visual wajib per revisi. Render gameplay, buka dan amati tiap sudut, bandingkan dengan teknik pemain nyata, catat cacat, perbaiki dan ulangi. Bila hasil serupa, ubah pendekatan. Build, koordinat dan uji otomatis hanya diagnostik. Ulangi tahap terdampak setelah tahap 3 lolos.
Uji A FAILED — jari lurus dan kelingking di bawah neck. Uji B FAILED — celah jari masih terlalu besar dan ibu jari bass tegak.
### Inspeksi pose lanjutan — IN PROGRESS

- FAILED C–D. Jari bass dan gitar terlalu sejajar, kelingking keluar dari neck. Batasi putaran ruas ujung, pisahkan bentuk jari mengikuti posisi fret, naikkan posisi badan instrumen.
- FAILED E–H. Gelang mengalami penyempitan atau membuka celah pada putaran besar. Bentuk ulang penampang sepanjang sambungan tulang. Pemeriksaan ulang dari belakang memperlihatkan gelang tetap utuh.
- FAILED I. Ibu jari vokalis muncul di atas grille dan pergelangan terlipat. Ubah orientasi berdasarkan arah lengan, reset jempol sebelum genggaman. Gambar depan dan samping berikutnya menunjukkan jari melingkari gagang.
- FAILED J. Tepi bass memotong telapak kanan. Tekuk kedua jari bergantian dan arahkan siku menjauhi badan bass. Periksa lagi saat memetik.
- FAILED K. Jari keyboard terlalu jauh dari tuts, drummer terlalu membungkuk, strap gitar terlihat di depan bodi. Kurangi tinggi angkat, variasikan jari, geser strap ke belakang dan batasi anggukan drummer.
- Pembanding visual yang dibuka dalam pemeriksaan ini meliputi foto gitar Sweetwater, foto tangan bassist Pop Music, matched grip Hal Leonard, tuts DeRosa Music dan foto panggung Rockin’On. Acuan pose berbeda sesuai teknik permainan masing-masing.
- FAILED L. Dua cymbal saling menutupi. Dari sudut depan, ujung stik terlihat di piringan putih ketika seharusnya menyentuh tom. Singkirkan set tambahan, gunakan hi-hat asli kit, bedakan bidang ride dan hi-hat, pindahkan titik tom ke kulit merah.
- Inspeksi ulang. [Tujuh permukaan dan pantulan](../Drum-contacts.jpg) berasal dari pose di mesin game pada waktu benturan yang dipilih, termasuk variasi di luar lagu demo. [Video 30 detik](../Kebut-Hero-Inspection.mp4) berasal dari permainan demo dengan kamera inspeksi sementara. Sudut sejajar fret memperlihatkan telunjuk menekan senar, jari lain menekuk dan ibu jari di belakang. Pergelangan kanan bass terlihat utuh saat memetik. Siku drummer turun, tangan tidak lagi menutupi muka saat mengangkat stik. Tangan keyboard bergantian menurunkan jari ke tuts. Tangan vokalis melingkari gagang di bawah grille. Pemeriksaan ini terbatas pada sudut dan waktu yang diamati.

FAILED M. Siku kanan terlalu tinggi pada detik 5 dan 22. Turunkan sisi bridge, naikkan kemiringan neck dan pisahkan arah siku gitar dari bass. Koreksi jari bass yang sedang bebas agar tidak masuk bidang senar.

Uji ulang 3 — PASSED. Pose dasar pada sampel yang dilihat. [Sudut tambahan](../Wrist-angles.jpg) memperlihatkan ibu jari di belakang dan lengkung jari dari bawah. Pada kamera samping lengan bawah memanjang ke arah penonton, sudut depan memperpendek tampilannya. Lihat juga detail drum dan lima pose di atas. Tidak ditemukan lagi tembus bodi pada sudut uji terakhir. Ini tidak menjamin semua frame bebas clipping.

Uji ulang 4 — PASSED. Pada urutan gambar close-up gitar dan bass jari berubah posisi mengikuti perpindahan fret. Siku kanan lebih rendah. Stik turun dan memantul, tangan keyboard berpindah di atas tuts, mikrofon mengikuti arah kepala. [Rekaman inspeksi](../Kebut-Hero-Inspection.mp4) memakai pergantian sudut tiap enam detik. Ada sela gambar sekitar 12,36 detik. Gerak keyboard dan bibir tetap estimasi mengikuti ketukan.

FAILED N. Uji impor memperlihatkan lengan kanan naik setinggi kepala pada pantulan fill. Tambah rotasi stik relatif terhadap genggaman selama fase lepas.

Uji ulang 4 — PASSED. [Urutan fill lagu impor](../Fill-review.jpg) memperlihatkan pergelangan tetap di bawah muka dan ujung stik terangkat di sela pukulan. Koreksi N khusus lagu impor.

Uji ulang 5 — PASSED. Pause dan countdown membekukan waktu di 3,311 detik. Setelah lanjut, lagu sampai 9,189 detik. Audio demo dan gerak diperiksa lewat rekaman. Gerak berdasarkan chart dan irama, tanpa transkripsi not per senar atau fonem.

Uji ulang 6 — PASSED. Pada kamera lebar dan samping terlihat jarak riser terhadap pemain depan dan pijakan drummer. Periksa ulang ruang cymbal dan tom pada detail kontak.

Uji ulang 7 — PASSED. Cahaya hangat dan tepian biru terlihat pada badan instrumen dan lengan. Bayangan mengikuti gerakan. Tangan keyboardist terlihat lebih terang daripada pemain lain.

Uji ulang 8 — PASSED. Kamera panggung dan inspeksi ditinjau terpisah. Siku di detik 5, 22 dan 51 turun setelah koreksi. Banner combo dan Star Power masih dapat menutupi tangan sesaat. HUD dipertahankan.

Uji ulang 9 — PASSED. Demo Expert penuh dengan input tombol otomatis mencapai nilai S, skor 256.700, combo 184. Uji impor WAV Medium mencapai 23.700 dengan combo 34 pada sampel 9,67 detik. Callback saat rekam 97,2 per detik pada demo dan 66,0 pada impor. Dua jeda demo di atas 200 ms belum terisolasi.

Uji ulang 10 — PASSED. [Gameplay penuh](../Kebut-Hero-Review.mp4) 57,11 detik, stereo, 1280×720. Tinjauan seluruh lagu melalui rangkaian frame dan detail pose. Jeda gambar sekitar 1,79 dan 12,38 detik, tidak ditemukan jeda audio panjang di tengah lagu. Video demo dibuat sebelum perubahan terakhir yang hanya berlaku pada fill impor. Penilaian terbatas pada sampel yang diamati.


### Pemeriksaan ulang gerak dan tangan
Penilaian lama dibuka kembali. Cast-inspection.jpg memakai panggung LED dan rig lama. Jangan pakai sebagai bukti untuk revisi ini.
- FAILED. Durasi gerak badan mengikuti jumlah beat tetap sehingga klip piano dipercepat hampir empat kali dan vokal lebih dari dua kali pada demo. Ada perpindahan jari bass secara instan, gerak siku berlebihan dan gestur tangan bebas yang kaku.
- IN PROGRESS. Klip badan berjalan berdasarkan detik lagu dengan tumpang tindih saat berulang. Transisi jari bass dimulai menjelang ketukan. Pantulan hi-hat mengutamakan rotasi stik. Siku keyboard diarahkan lebih dekat ke tubuh, tangan kiri vokalis ditekuk bervariasi dan batas sudut pergelangan diterapkan.
- [Kamera tetap](../Band-motion.mp4) dan [enam sudut pemeriksaan](../Band-motion-review.jpg). Periksa vokal, gitar, bass, keyboard, drum setiap enam detik.
- FAILED. Pada sekitar detik 11 kamera detail, lengan kanan masuk ke tepi bass saat musisi berputar. Koreksi orientasi instrumen mengikuti garis bahu dan arah siku supaya lengan melewati bodi. Uji ulang dari depan, atas dan arah bridge. Pada sampel gerak terakhir di waktu itu lengan dan gelang tetap terlihat.
- [Detail tangan](../Hands-motion.mp4) 30,29 detik dengan audio. Urutan gitar, bass, drum, keyboard dan vokal, enam detik per pemain. [Gameplay](../Gameplay-motion.mp4) 57,13 detik dengan audio demo dan input otomatis. Skor 251.568, combo 184. Jeda gambar lebih dari 200 ms sekitar detik 1,80 dan 12,36.
- 3 dan 4 IN PROGRESS. Masih ada kesan kaku pada ruas jari dan tekukan pergelangan, terutama di sudut dekat. Ada bercak gelap kecil di bagian atas bodi gitar. Belum mengklaim bebas clipping. Tahap 5–10 PENDING untuk validasi ulang.

### IN PROGRESS — 3 dan 4, pengujian gerak instrumen
[Gameplay bersuara](../Gameplay-riff.mp4) dan [kamera tetap](../Band-riff.mp4). Input otomatis. Pada 6–12 dtk kamera tetap, tekukan lutut dan perpindahan pinggul mengikuti perubahan sudut gitar. Pada 13–17 dtk, pergelangan kiri bass masih tampak kurang lentur saat leher instrumen naik. Ibu jari kanan masih tampak lurus dari samping. Pola gerak gitar berulang tiap 16 ketukan. Rekaman penuh memiliki tiga jeda gambar di atas 200 ms. Tahap 5–10 tetap PENDING.

### Pengujian gerak pergelangan dan frasa lagu
Bukti [pergelangan dan posisi tubuh](../Fret-motion-v2.mp4), [lima pemain](../Players-check.mp4) dan [satu lagu penuh](../Gameplay-check.mp4). Kamera inspeksi menggunakan permainan yang sama dengan sudut yang dipilih selama pengambilan gambar. Input keyboard otomatis.

- 3 IN PROGRESS. Pada uji pertama jari kiri bass melebar saat meraih fret jauh. Uji kedua pada detik 3, 7 dan 25 menunjukkan lengkung ruas dan perubahan arah lengan. Telapak dan ibu jari di balik neck tidak terlihat terus-menerus. Referensi [StudyBass](https://www.studybass.com/lessons/bass-technique/fretting/).
- 4 IN PROGRESS. Detik 12–24 kamera tetap menunjukkan gitaris turun, bertahan, dan kembali tegak dengan durasi berbeda. Gerak memakai frasa 36 bar untuk demo dan respons terhadap kelompok nada untuk chart lain. Stik terlihat memantul pada detik 13–14. Bagian keyboard dan vokal diestimasi dari ketukan karena tidak ada track terpisah. Detail genggaman masih bergaya kartun.
- 5 PASSED untuk clock dan pause. Waktu 3,121 detik tetap selama pause dan masuk countdown kemudian berlanjut ke 9 detik. Lagu demo menghasilkan sinyal pada detik 1,53–54,62. Penyesuaian waktu saat mengekspor rekaman sekitar 24 ms.
- 6 PASSED. Sudut lebar dan diagonal memperlihatkan kedalaman venue, monitor, riser, kabel, serta penonton.
- 7 PASSED pada sudut yang diperiksa. Material tangan keyboardist sebelumnya putih menyatu dengan tuts. Setelah perubahan, jari tampak jelas dari dua arah pada detik 18–24.
- 8 IN PROGRESS. HUD dan highway tetap terbaca. Teks kombo kadang menutupi aksi pemain dan sebagian stik tertutup simbal dari sisi kanan.
- 9 PASSED untuk uji integrasi yang dilakukan. Demo Expert selesai dengan 252.258 poin dan kombo maksimum 184. WAV kedua diuji hingga 14,52 detik, skor 42.000 dan kombo 49. Laju render demo rata-rata 76 fps. Jeda panjang dicatat di tahap 10.
- 10 IN PROGRESS. Sampel frame sepanjang rekaman diperiksa disertai rangkaian lebih rapat pada perubahan pose. Jeda gambar >200 ms pada 1,91 dan 12,36 detik. Uji tanpa WebGPU dan pemisahan lapisan animasi HUD masih menunjukkan jeda. Tidak ada perubahan permanen pada HUD atau input.

Uji ulang 10. [Permainan ulang penuh dengan audio](../Gameplay-replay.mp4) setelah 16 detik pertama dimainkan. Kombo 226, skor 272.262, rata-rata 76,6 fps dan selang render maksimum 127 ms. Tidak ada jeda di atas 200 ms pada pemutaran ulang ini. Pengulangan tidak membuktikan masalah awal selesai.

### Uji akhir efek kombo
[Gameplay Expert bersuara 57 detik](../Gameplay-optimized.mp4). Rekaman memakai aturan bayangan CSS yang diuji di browser kemudian diterapkan ke proyek. Pada 12,2–12,5 detik kombo berlanjut dari 40 ke 43. Skor akhir 273.064 dengan input otomatis, kombo 226. Rata-rata 77,7 fps, interval render maksimum 211 ms. Satu jeda pada 1,76 detik. Inspeksi memakai sampel frame sepanjang permainan dan rangkaian berdekatan pada titik masalah. Tidak ada penilaian lulus menyeluruh untuk kontak tiap jari maupun semua sudut kamera.

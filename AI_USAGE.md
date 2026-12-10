# AI Usage Log

## Tools yang dipakai

- **Claude Code** (model Claude Opus), dijalankan di terminal, untuk membuat kerangka kode, test, Dockerfile, dan draft dokumentasi.
- **Agent review di Claude Code** (code reviewer dan security reviewer) untuk dua putaran review terpisah setelah kode jadi. Temuan mereka tetap saya cek dulu, tidak langsung diterima.
- Tidak ada API LLM berbayar yang dipakai saat development. Triage memakai mock berbasis kata kunci (`backend/src/triage/mockTriage.js`). Client LLM asli (`llmClient.js`) diuji terhadap server HTTP palsu di test, dan siap dipakai lewat `LLM_API_KEY`.

## Cara kerja dengan AI

1. Dokumen study case diberikan utuh ke Claude Code, dengan arahan stack: Node.js + Express, PostgreSQL, React + Vite, Jest.
2. Saya minta rencana struktur folder dan alur data dulu sebelum kode ditulis, lalu file dibuat per bagian (validasi → parser AI → retry → pipeline → route → test → dashboard → Docker).
3. Setiap bagian dicek dengan menjalankan test, menjalankan seluruh sistem lewat `docker compose`, mengirim payload contoh dengan `curl`, dan mencoba dashboard di browser (termasuk skenario Notion/WhatsApp gagal lalu klik "Retry sync").
4. Setelah semua jalan, kode di-review dua kali oleh agent terpisah, lalu temuan yang valid diperbaiki dengan test yang membuktikan perbaikannya.

## Prompt utama

> Kerjakan technical study case ini (Bagian A–D). Backend Node.js + Express + PostgreSQL, frontend React + Vite, test dengan Jest. LLM pakai API OpenAI-compatible, tapi harus tetap jalan tanpa API key (mock). File kecil-kecil, error handling lengkap, jangan mutasi object.

> Parser output LLM harus aman: tahan terhadap JSON yang dibungkus markdown, teks tambahan, nilai enum yang beda huruf besar/kecil, dan field yang hilang. Jangan sampai throw.

> Retry hanya untuk error sementara (timeout, 429, 5xx). Kalau Notion gagal, WhatsApp tetap jalan. Tombol retry di dashboard tidak boleh mengirim balasan WhatsApp dua kali.

> Tulis REVIEW_NOTES untuk PR Laravel: risiko kalau AI Triage lambat/mati, konflik WhatsApp ganda, dan checklist pre-release.

> Review seluruh repo seperti reviewer rekrutmen yang ketat: cari bug nyata, race condition, hal yang tidak efisien, dan bagian spesifikasi yang terlewat. Sertakan skenario gagalnya.

## Bagian yang dibuat AI

Hampir semua kode awal dibuat oleh AI dari prompt di atas: `backend/src/**`, `frontend/src/**`, `tests/**`, Dockerfile, `docker-compose.yml`, CI, dan draft dokumen. Yang saya putuskan dan cek sendiri:

- **Webhook balas 202 dulu, AI jalan di background.** Supaya pengirim webhook tidak mengirim ulang karena menunggu LLM.
- **Fallback triage pakai urgensi Medium, bukan High.** Kalau AI mati, sistem tidak boleh mengirim balasan otomatis ke pelanggan berdasarkan tebakan. Sebagai gantinya pesan itu dianalisis ulang otomatis begitu LLM pulih.
- **Langkah yang sudah `synced` dilewati saat retry**, plus kunci per pesan supaya klik ganda tidak menjalankan sinkronisasi dua kali.
- **Mana temuan review yang dikerjakan dan mana yang dicatat saja** (misalnya login dashboard dan antrian kerja multi-instance saya tulis di README sebagai pekerjaan lanjutan, bukan dikerjakan setengah jadi).
- Isi REVIEW_NOTES, terutama poin kontrak payload yang tidak cocok antara PR Laravel dan endpoint webhook Bagian A.

## Halusinasi dan asumsi AI yang salah

Kode yang terlihat benar dan rapi, tapi ternyata salah:

| # | Yang ditulis AI | Kenyataannya | Ketahuan dari |
|---|-----------------|--------------|---------------|
| H1 | Test memakai `jest.spyOn(pipeline, 'processMessage')` | Object pipeline di-`Object.freeze`, spy tidak bisa dipasang ke object beku | Review sebelum test dijalankan |
| H2 | "Kategori manual aman": hasil AI disimpan setelah membaca ulang baris dan mengecek `category_overridden` | Baca-lalu-tulis tidak atomik. Override yang masuk di antara keduanya tetap tertimpa | Review kedua. Diganti `CASE WHEN category_overridden` di dalam satu `UPDATE`, dibuktikan dengan test di PostgreSQL asli |
| H3 | Pencocokan alias memakai `aliases[needle] ?? null` dan disebut "aman" | Jawaban LLM `"constructor"` membaca properti bawaan `Object.prototype` dan dianggap valid | Review kedua. Diganti `Object.hasOwn`, ada test-nya |
| H4 | Pemotongan ringkasan "maksimal 2 kalimat" dengan regex yang memecah di setiap titik | `Rp 50.000` atau `versi 2.1` ikut dianggap akhir kalimat, ringkasan terpotong di tengah angka | Baca ulang kode sendiri. Sekarang kalimat dianggap selesai hanya kalau tanda baca diikuti spasi |
| H5 | Validasi ditulis dengan API Zod 3 (`.passthrough()`, `z.string().datetime()`) | `npm audit` menandai Zod 3 rentan (high). Di Zod 4 API-nya berubah (`z.looseObject`, `z.iso.datetime`) | `npm audit`, lalu diporting dan pesan error-nya dibuat lebih jelas |

## Bug dan kekurangan yang ditemukan dan diperbaiki

| # | Masalah | Ketahuan dari | Perbaikan |
|---|---------|---------------|-----------|
| 1 | `withRetry` selalu melaporkan `attempts = maxAttempts` saat gagal, padahal error 400 berhenti di percobaan pertama. Log jadi menyesatkan. | Review manual `retry.js` | Hitung percobaan yang benar-benar dijalankan (`attemptsMade`). |
| 2 | Ringkasan yang dipotong ke 2 kalimat punya spasi dobel. | Test gagal | Trim tiap kalimat sebelum digabung. |
| 3 | Mock triage mengkategorikan "force close saat klik tombol bayar" sebagai Billing karena aturan Billing dicek lebih dulu. Contoh di soal sendiri jadi salah. | Test gagal | Kata crash/error dicek sebelum kata pembayaran. |
| 4 | Mock: "Saldo saya terpotong dua kali" hanya Medium; "tidak bisa login" satu orang langsung Critical; tanda "!" membuat "Terima kasih!" dianggap negatif; "Uang hilang ... sama sekali!" dianggap netral. | Mencoba langsung lewat `curl` dan dashboard | Daftar kata diperbaiki, ditambah test tabel untuk contoh-contoh ini. |
| 5 | Validasi `.strict()` menolak field tambahan dari provider (422, pesan hilang), dan `raw_payload` berisi hasil validasi, bukan body asli. | Review pertama | Field tambahan diterima, body asli yang disimpan. |
| 6 | Error database saat sinkronisasi menandai triage yang sukses sebagai `failed`. | Review pertama | Triage dan sinkronisasi ditangani terpisah. |
| 7 | Pesan bisa macet di `pending` selamanya setelah restart; tombol retry hanya muncul untuk `failed`; pesan yang AI-nya gagal tidak bisa dianalisis ulang. | Review pertama | Pemulihan saat start, tombol retry untuk status macet, endpoint dan tombol "Analisis ulang". |
| 8 | Kalau server mati tepat setelah hasil triage disimpan, pesan Critical tidak pernah dieskalasi (status Notion/WhatsApp masih `not_required`, jadi tidak terdeteksi saat restart). | Review kedua | Hasil triage dan tanda `pending` disimpan dalam satu `UPDATE`. Test mensimulasikan proses mati di titik itu. |
| 9 | Saat LLM mati, pesan Critical tertahan di Medium sampai ada yang klik "Analisis ulang". | Review kedua | Analisis ulang otomatis tiap 5 menit untuk pesan fallback 24 jam terakhir. |
| 10 | "Analisis ulang" yang diklik saat pesan masih diproses menjalankan LLM dua kali dan bisa mengirim WhatsApp dua kali. Pemulihan saat start juga bisa mengambil pesan baru yang sedang diproses. | Review kedua | Kunci per pesan untuk triage, pemulihan hanya untuk baris dari sebelum boot. |
| 11 | Analisis ulang yang menurunkan urgensi meninggalkan status sinkronisasi `failed`, jadi metrik "Sinkronisasi gagal" salah. | Review kedua | Status sinkronisasi ikut dihitung ulang dari urgensi baru. |
| 12 | Nomor dari WhatsApp Cloud API (tanpa `+`) ditolak 422. | Review kedua | Nomor yang hanya angka diberi `+`, lalu tetap divalidasi E.164. |
| 13 | Dashboard bisa menampilkan data filter lama kalau respons lambat datang belakangan. | Review kedua | Hanya respons dari request terbaru yang dipakai. |
| 14 | Feed diurutkan berdasarkan waktu pesan masuk ke server, padahal yang ditampilkan jam kirim pelanggan, jadi urutannya terlihat acak. | Melihat screenshot dashboard | Urut berdasarkan `sent_at`, index disesuaikan. |
| 15 | Pesan error sinkronisasi hanya ada di tooltip, operator tidak tahu apakah retry masuk akal. | Mencoba dashboard | Pesan error ditampilkan di bawah status. |
| 16 | Keamanan: webhook dan aksi dashboard tanpa batas request, port backend terbuka ke semua jaringan, CORS `*`, container nginx jalan sebagai root, Vite/Vitest versi lama rentan. | Security review dan `npm audit` | Rate limit, port backend hanya `127.0.0.1`, CORS ke dashboard, nginx unprivileged + CSP, container read-only tanpa capability, upgrade dependency (0 vulnerability). Backend menolak start kalau WhatsApp asli aktif tanpa `WEBHOOK_SECRET`. |

## Catatan

- Mock triage hanya untuk demo dan test. Akurasinya terbatas pada kata kunci di daftar; untuk produksi pakai LLM asli lewat `LLM_API_KEY`.
- Pesan pelanggan dikirim ke LLM di dalam tag `<customer_message>`, dan prompt sistem menyatakan isinya data, bukan instruksi. Hasilnya tetap divalidasi oleh `parse.js`, jadi model yang "dibujuk" paling jauh hanya bisa menghasilkan nilai yang valid.
- Semua klaim di README dan dokumen ini dicek dengan menjalankan test atau mencobanya langsung, bukan dari penjelasan AI.

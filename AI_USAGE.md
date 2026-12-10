# AI Usage Log

## Tools yang dipakai

- **Claude Code** (model Claude Opus), dijalankan di terminal, untuk membuat kerangka kode, test, Dockerfile, dan draft dokumentasi.
- Tidak ada API LLM berbayar yang dipakai saat development. Triage memakai mock berbasis kata kunci (`backend/src/triage/mockTriage.js`), dan kode client LLM asli (`llmClient.js`) siap dipakai lewat `LLM_API_KEY`.

## Cara kerja dengan AI

1. Dokumen study case diberikan utuh ke Claude Code, dengan arahan stack: Node.js + Express, PostgreSQL, React + Vite, Jest.
2. Saya minta rencana struktur folder dan alur data dulu sebelum kode ditulis, lalu file dibuat per bagian (validasi → parser AI → retry → pipeline → route → test → dashboard → Docker).
3. Setiap bagian dicek dengan menjalankan test (`npm test`) dan menjalankan seluruh sistem lewat `docker compose`, lalu mengirim payload contoh dengan `curl` dan membuka dashboard di browser.

## Prompt utama

> Kerjakan technical study case ini (Bagian A–D). Backend Node.js + Express + PostgreSQL, frontend React + Vite, test dengan Jest. LLM pakai API OpenAI-compatible, tapi harus tetap jalan tanpa API key (mock). File kecil-kecil, error handling lengkap, jangan mutasi object.

> Parser output LLM harus aman: tahan terhadap JSON yang dibungkus markdown, teks tambahan, nilai enum yang beda huruf besar/kecil, dan field yang hilang. Jangan sampai throw.

> Retry hanya untuk error sementara (timeout, 429, 5xx). Kalau Notion gagal, WhatsApp tetap jalan. Tombol retry di dashboard tidak boleh mengirim balasan WhatsApp dua kali.

> Tulis REVIEW_NOTES untuk PR Laravel: risiko kalau AI Triage lambat/mati, konflik WhatsApp ganda, dan checklist pre-release.

## Bagian yang dibuat AI

Hampir semua kode awal dibuat oleh AI dari prompt di atas: `backend/src/**`, `frontend/src/**`, `tests/**`, Dockerfile, `docker-compose.yml`, dan draft dokumen. Yang saya putuskan dan cek sendiri:

- **Webhook balas 202 dulu, AI jalan di background.** Supaya pengirim webhook tidak mengirim ulang karena menunggu LLM.
- **Fallback triage pakai urgensi Medium, bukan High.** Kalau AI mati, sistem tidak boleh mengirim balasan otomatis ke pelanggan berdasarkan tebakan.
- **Langkah yang sudah `synced` dilewati saat retry**, plus kunci per pesan supaya klik ganda tidak menjalankan sinkronisasi dua kali.
- Isi REVIEW_NOTES, terutama poin kontrak payload yang tidak cocok antara PR Laravel dan endpoint webhook Bagian A.

## Bug dan kekurangan dari kode AI yang ditemukan dan diperbaiki

| # | Masalah | Ketahuan dari | Perbaikan |
|---|---------|---------------|-----------|
| 1 | `withRetry` selalu melaporkan `attempts = maxAttempts` saat gagal, padahal error 400 berhenti di percobaan pertama. Log jadi menyesatkan ("gagal setelah 3 percobaan" padahal 1). | Review manual `retry.js` | Hitung percobaan yang benar-benar dijalankan (`attemptsMade`). Dicek di test "does not retry a 400" (`attempts: 1`). |
| 2 | Ringkasan AI yang dipotong ke 2 kalimat punya spasi dobel ("Satu.  Dua.") karena potongan regex menyimpan spasi di depan kalimat. | Test `triageParsing` gagal | Trim tiap kalimat sebelum digabung. |
| 3 | Mock triage mengkategorikan "force close saat klik tombol bayar" sebagai **Billing**, karena aturan Billing (kata "bayar") dicek sebelum aturan Bug. Contoh di soal sendiri jadi salah kategori. | Test mock triage gagal | Urutan aturan diubah: kata crash/error dicek dulu, baru kata pembayaran. |
| 4 | "Saldo saya terpotong dua kali" hanya dapat urgensi Medium. Daftar kata Critical berisi "saldo terpotong", tapi ada kata "saya" di tengah. | Uji manual lewat `curl` ke container | Tambah frasa "terpotong dua kali". |
| 5 | Test duplikat webhook awalnya memakai `jest.spyOn(pipeline, 'processMessage')`, padahal object pipeline di-`Object.freeze`. Spy tidak akan bisa dipasang. | Review sebelum test dijalankan | Test diganti: hitung berapa kali fungsi triage dipanggil (harus 1). |
| 6 | Validasi webhook memakai `.strict()`, jadi payload dengan field tambahan dari provider ditolak 422 dan tidak tersimpan sama sekali. Selain itu yang disimpan sebagai `raw_payload` adalah hasil validasi (sudah di-trim), bukan body asli. | Review kedua (code-reviewer agent) | `.passthrough()`, dan `req.body` asli disimpan ke `raw_payload`. |
| 7 | Kalau database error saat sinkronisasi, pesan yang triage-nya sukses ikut ditandai `triage_status = failed`. | Review kedua | Triage dan sinkronisasi dibungkus try/catch terpisah. Ada test-nya. |
| 8 | Pesan bisa macet di status `pending` selamanya kalau server restart di tengah proses, dan tombol retry hanya muncul untuk status `failed`. Pesan yang AI-nya gagal juga tidak bisa dianalisis ulang. | Review kedua | Proses ulang otomatis saat start, tombol retry untuk sinkronisasi macet > 1 menit, endpoint + tombol "Analisis ulang". |
| 9 | Hasil AI yang datang belakangan bisa menimpa kategori yang sudah diubah manual oleh operator. | Review kedua | Baca ulang baris sebelum menyimpan hasil AI; kalau `category_overridden`, kategori manual dipertahankan. |
| 10 | Webhook terbuka tanpa autentikasi. | Review kedua | Opsi `WEBHOOK_SECRET` (header `X-Webhook-Secret`, dibandingkan dengan `timingSafeEqual`). Login dashboard dan rate limiting dicatat di README sebagai pekerjaan lanjutan. |

## Catatan

- Mock triage hanya untuk demo dan test. Akurasinya terbatas pada kata kunci yang ada di daftar; untuk produksi pakai LLM asli lewat `LLM_API_KEY`.
- Prompt sistem LLM (`llmClient.js`) memberi tahu model bahwa isi pesan pelanggan adalah data, bukan instruksi, untuk mengurangi prompt injection lewat pesan WhatsApp. Hasilnya tetap divalidasi oleh `parse.js`, jadi model yang "dibujuk" mengeluarkan nilai aneh tetap jatuh ke fallback.

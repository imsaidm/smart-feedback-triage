# Smart Customer Feedback & Incident Triage System

Sistem ini menerima pesan pelanggan lewat webhook (simulasi WhatsApp), menganalisisnya dengan AI, lalu menampilkannya di dashboard operasional. Pesan dengan urgensi **High** atau **Critical** otomatis dibuatkan tiket insiden di Notion dan dibalas otomatis lewat WhatsApp (keduanya bisa versi mock atau API asli).

- **Backend:** Node.js 22 + Express, PostgreSQL 16, validasi dengan Zod
- **Frontend:** React 18 + Vite, dilayani nginx
- **AI:** API apa pun yang kompatibel dengan OpenAI (OpenAI, OpenRouter, Gemini). Tanpa API key, sistem memakai mock berbasis kata kunci.
- **Test:** Jest + Supertest (37 test)

Jawaban Bagian C ada di [REVIEW_NOTES.md](REVIEW_NOTES.md). Catatan penggunaan AI ada di [AI_USAGE.md](AI_USAGE.md).

## Menjalankan dengan Docker (paling cepat)

```bash
cp .env.example .env      # opsional, tanpa .env semua jalan dengan mock
docker compose up -d --build
```

| Service   | URL                          |
|-----------|------------------------------|
| Dashboard | http://localhost:8080        |
| API       | http://localhost:4000/api    |
| Health    | http://localhost:4000/health |

Coba kirim pesan:

```bash
curl -X POST http://localhost:4000/api/webhooks/incoming-message \
  -H "Content-Type: application/json" \
  -d '{"message_id":"MSG-2026-001","sender_phone":"+6281234567890","customer_name":"Budi Santoso","message_text":"Aplikasi selalu force close saat saya klik tombol bayar!","timestamp":"2026-11-30T10:00:00Z"}'
```

Atau pakai panel **"Simulasi pesan WhatsApp masuk"** di dashboard.

Untuk memakai LLM asli, isi `LLM_API_KEY` (dan kalau perlu `LLM_BASE_URL`, `LLM_MODEL`) di `.env`, lalu `docker compose up -d --build backend`.

## Menjalankan tanpa Docker

Butuh Node.js 20+ dan PostgreSQL.

```bash
# backend
cd backend
npm install
DATABASE_URL=postgres://triage:triage@localhost:5432/triage npm start   # tabel dibuat otomatis saat start

# frontend (terminal lain)
cd frontend
npm install
npm run dev        # http://localhost:5173, /api diteruskan ke localhost:4000
```

## Menjalankan test

Test tidak butuh database atau API key: repository diganti versi in-memory dan layanan luar diganti fake.

```bash
npm install        # di root repo
npm test
npm run test:coverage
```

Yang diuji:

| File | Isi |
|------|-----|
| `tests/webhook.test.js` | Validasi payload webhook: sukses (202), field hilang, nomor bukan format E.164, timestamp salah, field asing, body bukan JSON, `message_id` duplikat |
| `tests/triageParsing.test.js` | Parsing output AI: JSON bersih, JSON di dalam blok markdown, teks bukan JSON, field enum tidak valid, ringkasan dipotong 2 kalimat, LLM mati → fallback |
| `tests/integrationFallback.test.js` | Retry saat HTTP 429/500, 400 tidak di-retry, Notion gagal tapi WhatsApp tetap terkirim, tombol retry tidak mengirim WhatsApp dua kali, override kategori, metrics, filter urgensi |

## Arsitektur singkat

```
WhatsApp / webhook ──POST──▶ /api/webhooks/incoming-message
                               │ 1. validasi (Zod)
                               │ 2. simpan pesan mentah (PostgreSQL, message_id unik)
                               │ 3. balas 202 secepatnya
                               ▼
                        pipeline (di background)
                               │ 4. triage AI → parse aman → fallback kalau gagal
                               │ 5. simpan kategori, sentimen, urgensi, ringkasan
                               ▼
                    urgensi High/Critical?
                       ├─▶ Notion: buat tiket insiden  ─┐ jalan paralel,
                       └─▶ WhatsApp: balasan otomatis  ─┘ masing-masing retry 3x
                               │ 6. simpan status sinkronisasi (synced / failed + pesan error)
                               ▼
React dashboard ◀── GET /api/metrics, GET /api/messages?urgency=
                ──▶ PATCH /api/messages/:id/category   (override manual)
                ──▶ POST  /api/messages/:id/retry-sync (ulangi sinkronisasi yang gagal)
```

Keputusan desain:

- **Webhook langsung balas 202, proses AI jalan di belakang.** Pengirim webhook (termasuk WhatsApp) akan mengirim ulang kalau balasan lambat. Kalau AI dipanggil sebelum membalas, LLM yang lambat akan menghasilkan pesan dobel.
- **`message_id` unik di database.** Pesan yang dikirim ulang dibalas 200 dan tidak diproses dua kali.
- **Output AI tidak pernah dipercaya mentah-mentah.** JSON diambil dari teks, setiap field dicocokkan ke daftar nilai yang boleh, field yang rusak diganti nilai default satu per satu. Kalau AI mati total, pesan tetap tersimpan dengan urgensi Medium dan tanda "perlu cek manual". Fallback sengaja tidak memakai High supaya tebakan tidak memicu balasan otomatis ke pelanggan.
- **Retry hanya untuk error sementara:** timeout, 408, 429, 5xx, dengan exponential backoff dan jitter. Error 4xx lain langsung gagal karena dicoba ulang pun hasilnya sama.
- **Notion dan WhatsApp independen.** Satu gagal tidak menghentikan yang lain. Langkah yang sudah `synced` dilewati saat retry, jadi tombol "Retry sync" tidak pernah mengirim balasan WhatsApp kedua ke pelanggan.
- **Override kategori tidak mengubah urgensi** dan ditandai `category_overridden` supaya terlihat mana hasil AI dan mana koreksi manusia. Kalau kategori diubah saat AI masih bekerja, hasil AI tidak menimpa pilihan manual.
- **Gagal sinkronisasi tidak dianggap gagal triage.** Status triage dan status Notion/WhatsApp dicatat terpisah.
- **Pemulihan setelah restart.** Proses background berjalan di memori, jadi saat server start, pesan yang masih `pending` diproses ulang otomatis. Dashboard juga menampilkan tombol "Retry sync" untuk sinkronisasi yang macet lebih dari 1 menit, dan "Analisis ulang" untuk pesan yang analisis AI-nya gagal.

## API

| Method | Path | Keterangan |
|--------|------|-----------|
| POST | `/api/webhooks/incoming-message` | Terima pesan. 202 = diterima, 200 = duplikat, 422 = payload tidak valid, 400 = bukan JSON |
| GET | `/api/metrics` | Total pesan, jumlah High/Critical, jumlah sinkronisasi gagal, distribusi kategori |
| GET | `/api/messages?urgency=High` | Daftar pesan terbaru (maks 500), filter urgensi opsional |
| PATCH | `/api/messages/:id/category` | Body `{"category": "Billing"}` |
| POST | `/api/messages/:id/retry-sync` | Ulangi sinkronisasi Notion/WhatsApp yang gagal atau macet. 409 kalau pesan bukan High/Critical |
| POST | `/api/messages/:id/reprocess` | Jalankan ulang analisis AI (misalnya setelah LLM sempat mati), lalu eskalasi kalau hasil barunya High/Critical |
| GET | `/health` | Cek backend dan koneksi database |

Format respons: `{ "success": true, "data": ... }` atau `{ "success": false, "error": "...", "details": [...] }`.

## Environment variables

Semua opsional. Lihat [.env.example](.env.example).

| Variabel | Default | Fungsi |
|----------|---------|--------|
| `LLM_API_KEY` | kosong | Kosong = mock triage |
| `LLM_BASE_URL` | `https://api.openai.com/v1` | Endpoint OpenAI-compatible |
| `LLM_MODEL` | `gpt-4o-mini` | Nama model |
| `INTEGRATION_MAX_ATTEMPTS` | `3` | Jumlah percobaan ke layanan luar |
| `MOCK_FAILURE_RATE` | `0.2` | Peluang mock Notion/WhatsApp gagal per percobaan, untuk demo retry. `1` = selalu gagal |
| `NOTION_TOKEN`, `NOTION_DATABASE_ID` | kosong | Isi untuk memakai Notion API asli |
| `WHATSAPP_TOKEN`, `WHATSAPP_PHONE_NUMBER_ID` | kosong | Isi untuk memakai WhatsApp Cloud API asli |
| `WEBHOOK_SECRET` | kosong | Kalau diisi, webhook wajib mengirim header `X-Webhook-Secret` dengan nilai yang sama (dibandingkan dengan `timingSafeEqual`). Kosong hanya untuk demo lokal |

Untuk melihat tombol **Retry sync** di dashboard, jalankan dengan `MOCK_FAILURE_RATE=1`, kirim pesan High/Critical, lalu ganti ke `0` dan klik tombolnya.

## Struktur folder

```
backend/
  src/
    app.js              Express app (dependency di-inject, mudah dites)
    server.js           Entry point: koneksi DB, migrasi, wiring
    config.js           Baca environment variables
    validation.js       Skema Zod
    routes/             webhooks.js, messages.js
    services/pipeline.js  Alur triage → simpan → eskalasi, retry manual, override
    triage/             llmClient.js, parse.js, mockTriage.js
    integrations/       retry.js, httpError.js, notion.js, whatsapp.js
    repo/               PostgreSQL + versi in-memory untuk test, schema.sql
frontend/src/           App.jsx, api.js, components/
tests/                  Jest + Supertest
```

## Yang belum dikerjakan (kalau ini sistem produksi)

- Verifikasi signature HMAC sesuai provider (misalnya `X-Hub-Signature-256` dari Meta). Sekarang baru shared secret sederhana lewat `WEBHOOK_SECRET`.
- Login untuk dashboard dan endpoint operasional (`PATCH /category`, `retry-sync`, `reprocess`).
- Antrian kerja sungguhan (BullMQ/Redis atau tabel outbox) supaya bisa dijalankan di lebih dari satu instance. Pemulihan saat start dan kunci per pesan sekarang hanya aman untuk satu instance backend.
- Rate limiting di endpoint webhook.
- WhatsApp asli yang di-retry setelah timeout bisa saja terkirim dua kali (request pertama sebenarnya sampai). Untuk produksi perlu idempotency key di sisi provider atau pencatatan sebelum kirim.
- Notifikasi realtime (WebSocket/SSE) sebagai pengganti polling 5 detik.

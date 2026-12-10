# Smart Customer Feedback & Incident Triage System

[![CI](https://github.com/imsaidm/smart-feedback-triage/actions/workflows/ci.yml/badge.svg)](https://github.com/imsaidm/smart-feedback-triage/actions/workflows/ci.yml)

Sistem ini menerima pesan pelanggan lewat webhook (simulasi WhatsApp), menganalisisnya dengan AI, lalu menampilkannya di dashboard operasional. Pesan dengan urgensi **High** atau **Critical** otomatis dibuatkan tiket insiden di Notion dan dibalas otomatis lewat WhatsApp (keduanya bisa versi mock atau API asli).

![Dashboard: metrics, distribusi kategori, simulasi pesan, dan incident feed dengan satu sinkronisasi gagal yang bisa di-retry](docs/dashboard.png)

- **Backend:** Node.js 22 + Express, PostgreSQL 16, validasi dengan Zod 4
- **Frontend:** React 18 + Vite, dilayani nginx
- **AI:** API apa pun yang kompatibel dengan OpenAI (OpenAI, OpenRouter, Gemini). Tanpa API key, sistem memakai mock berbasis kata kunci.
- **Test:** 75 test backend (Jest + Supertest, termasuk PostgreSQL asli) dan 9 test dashboard (Vitest + Testing Library), dijalankan otomatis di GitHub Actions beserta smoke test `docker compose`.

Jawaban Bagian C ada di [REVIEW_NOTES.md](REVIEW_NOTES.md). Catatan penggunaan AI ada di [AI_USAGE.md](AI_USAGE.md).

## Menjalankan dengan Docker (paling cepat)

```bash
cp .env.example .env      # opsional, tanpa .env semua jalan dengan mock
docker compose up -d --build --wait
```

`--wait` menunggu sampai database dan backend lolos healthcheck. Tabel dibuat otomatis saat backend start.

| Service   | URL                          |
|-----------|------------------------------|
| Dashboard | http://localhost:8080        |
| API       | http://localhost:4000/api (hanya dari mesin ini; dashboard lewat nginx di `:8080/api`) |
| Health    | http://localhost:4000/health |

Coba kirim pesan:

```bash
curl -X POST http://localhost:4000/api/webhooks/incoming-message \
  -H "Content-Type: application/json" \
  -d '{"message_id":"MSG-2026-001","sender_phone":"+6281234567890","customer_name":"Budi Santoso","message_text":"Aplikasi selalu force close saat saya klik tombol bayar!","timestamp":"2026-11-30T10:00:00Z"}'
```

Atau pakai panel **"Simulasi pesan WhatsApp masuk"** di dashboard.

Untuk memakai LLM asli, isi `LLM_API_KEY` (dan kalau perlu `LLM_BASE_URL`, `LLM_MODEL`) di `.env`, lalu `docker compose up -d --build backend`. Log backend menulis mode yang aktif, misalnya `using LLM (gpt-4o-mini)` atau `using mock triage`.

### Mencoba skenario gagal dan retry

```bash
MOCK_FAILURE_RATE=1 docker compose up -d --wait backend   # Notion & WhatsApp mock selalu gagal
# kirim pesan High/Critical, misalnya:
curl -X POST http://localhost:4000/api/webhooks/incoming-message -H "Content-Type: application/json" \
  -d '{"message_id":"DEMO-1","sender_phone":"+6281234567890","customer_name":"Sari","message_text":"Saldo saya terpotong dua kali padahal transaksi gagal","timestamp":"2026-12-11T08:00:00+07:00"}'
MOCK_FAILURE_RATE=0 docker compose up -d --wait backend   # layanan "pulih"
```

Di dashboard baris itu tampil **Gagal** beserta pesan error-nya (misalnya `HTTP 503`). Klik **Retry sync**, statusnya berubah jadi **Terkirim**.

### Notion dan WhatsApp asli

- **Notion:** buat integration di notion.so/my-integrations, buat database dengan kolom judul bernama `Name` (bawaan Notion), lalu *Connect* integration ke database itu. Isi `NOTION_TOKEN` dan `NOTION_DATABASE_ID`. Setiap insiden menjadi satu halaman berisi ringkasan AI, kategori, urgensi, sentimen, data pelanggan, dan pesan asli.
- **WhatsApp Cloud API:** isi `WHATSAPP_TOKEN` dan `WHATSAPP_PHONE_NUMBER_ID`. Balasan berupa pesan teks biasa, yang diizinkan karena pelanggan baru saja mengirim pesan (masih dalam jendela layanan 24 jam).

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

```bash
npm ci --prefix backend && npm ci     # dependency backend + Jest di root
npm test                              # tanpa database: suite PostgreSQL di-skip
npm run test:coverage

# dengan PostgreSQL asli (suite ini menghapus dan membuat ulang tabel messages, pakai database kosong):
docker run -d --name triage-test-db -e POSTGRES_PASSWORD=test -p 55432:5432 postgres:16-alpine
TEST_DATABASE_URL=postgres://postgres:test@localhost:55432/postgres npm test

# dashboard
cd frontend && npm ci && npm test
```

Layanan luar tidak pernah dipanggil sungguhan. LLM, Notion, dan WhatsApp diganti server HTTP lokal yang bisa diatur untuk membalas 200, 429, 500, atau tidak membalas sama sekali (timeout), jadi kode `fetch`, timeout, dan retry yang asli ikut teruji.

| File | Isi |
|------|-----|
| `tests/webhook.test.js` | Validasi payload webhook: sukses (202), field hilang, nomor bukan format E.164, nomor gaya WhatsApp tanpa `+`, timestamp salah, body bukan JSON atau bukan object, field tambahan dari provider disimpan apa adanya, `message_id` duplikat, `WEBHOOK_SECRET`, rate limit |
| `tests/triageParsing.test.js` | Parsing output AI: JSON bersih, JSON di dalam blok markdown, teks bukan JSON, nilai enum tidak valid (termasuk `"constructor"`), ringkasan dipotong 2 kalimat tanpa memotong angka seperti `Rp 50.000`, contoh-contoh mock triage |
| `tests/llmClient.test.js` | Client LLM asli: isi request (model, header, pesan pelanggan dibungkus tag dan terpisah dari instruksi), retry 429, 401 tidak di-retry, timeout → fallback, jawaban bukan JSON → fallback, `LLM_JSON_MODE=false` |
| `tests/integrationClients.test.js` | Client Notion dan WhatsApp asli: isi request, nomor tanpa `+`, retry HTTP 500/429 lewat pipeline, error 400 tidak di-retry dan pesannya tersimpan |
| `tests/integrationFallback.test.js` | Pipeline: Notion mati tapi WhatsApp tetap terkirim, Retry sync tidak mengirim WhatsApp dua kali, crash saat sinkronisasi tidak menandai triage gagal, server mati tepat setelah triage tetap dieskalasi saat restart, override kategori tidak tertimpa hasil AI, analisis ulang yang diklik saat pesan masih diproses tidak jalan dua kali, fallback dianalisis ulang otomatis saat LLM pulih, metrics, filter urgensi |
| `tests/pgRepo.integration.test.js` | PostgreSQL asli: migrasi, duplikat `message_id`, constraint nilai enum, whitelist kolom update, kategori manual dipertahankan di dalam `UPDATE`, urutan feed, metrics, alur webhook sampai insiden tersinkron |
| `frontend/src/__tests__/*.test.jsx` | Badge urgensi, status sinkronisasi + pesan error, tombol Retry sync dan Analisis ulang, override kategori, metrics |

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
- **Retry hanya untuk error sementara:** timeout, 408, 429, 5xx, dengan exponential backoff dan jitter. Error 4xx lain langsung gagal karena dicoba ulang pun hasilnya sama. Pesan error disimpan dan ditampilkan di dashboard, supaya operator tahu apakah retry masuk akal.
- **Database ikut menjaga data.** Kolom kategori, sentimen, urgensi, dan status punya `CHECK` constraint, jadi nilai di luar daftar ditolak walaupun ada bug di kode. Daftar pesan untuk dashboard tidak ikut mengambil `raw_payload` supaya refresh tiap 5 detik tetap ringan.
- **Notion dan WhatsApp independen.** Satu gagal tidak menghentikan yang lain. Langkah yang sudah `synced` dilewati saat retry, jadi tombol "Retry sync" tidak pernah mengirim balasan WhatsApp kedua ke pelanggan.
- **Override kategori tidak mengubah urgensi** dan ditandai `category_overridden` supaya terlihat mana hasil AI dan mana koreksi manusia. Kalau kategori diubah saat AI masih bekerja, hasil AI tidak menimpa pilihan manual.
- **Gagal sinkronisasi tidak dianggap gagal triage.** Status triage dan status Notion/WhatsApp dicatat terpisah.
- **Eskalasi tidak bisa hilang di tengah jalan.** Hasil triage dan tanda `pending` untuk Notion/WhatsApp disimpan dalam satu `UPDATE`. Kalau server mati tepat setelah itu, pesan High/Critical tetap terlihat belum selesai dan diproses saat server start lagi.
- **Pemulihan setelah restart.** Proses background berjalan di memori, jadi saat server start, pesan yang masih `pending` dari sebelum boot diproses ulang otomatis. Dashboard juga menampilkan tombol "Retry sync" untuk sinkronisasi yang macet lebih dari 1 menit, dan "Analisis ulang" untuk pesan yang analisis AI-nya gagal.
- **LLM mati tidak membuat keluhan Critical terkubur.** Pesan yang mendapat fallback dicoba dianalisis ulang setiap 5 menit (`TRIAGE_RETRY_INTERVAL_MS`). Begitu LLM pulih, urgensinya diperbaiki dan eskalasi berjalan.
- **Satu pesan tidak diproses dua kali bersamaan.** Analisis dan sinkronisasi per pesan dikunci, jadi klik ganda atau "Analisis ulang" saat pesan masih diproses tidak memanggil LLM dua kali atau mengirim WhatsApp dua kali.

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
| `WEBHOOK_SECRET` | kosong | Kalau diisi, webhook wajib mengirim header `X-Webhook-Secret` dengan nilai yang sama (dibandingkan dengan `timingSafeEqual`). Kosong hanya untuk demo lokal. Wajib kalau `WHATSAPP_TOKEN` diisi: tanpa itu backend menolak start, supaya orang lain tidak bisa menyuruh bot mengirim WhatsApp ke nomor sembarang |
| `LLM_TIMEOUT_MS`, `INTEGRATION_TIMEOUT_MS` | `15000`, `5000` | Batas waktu satu request ke LLM dan ke Notion/WhatsApp |
| `LLM_JSON_MODE` | `true` | `false` untuk provider yang menolak `response_format` |
| `TRIAGE_RETRY_INTERVAL_MS` | `300000` | Interval analisis ulang pesan yang mendapat fallback. `0` = mati |
| `CORS_ORIGIN` | `http://localhost:8080` (compose) | Origin browser yang boleh memanggil API, dipisah koma |
| `RATE_LIMIT_WEBHOOK_PER_MINUTE`, `RATE_LIMIT_ACTIONS_PER_MINUTE` | `300`, `60` | Batas request per IP per menit untuk webhook dan aksi dashboard (override, retry, analisis ulang) |

## Struktur folder

```
backend/
  src/
    app.js              Express app (dependency di-inject, mudah dites)
    server.js           Entry point: koneksi DB, migrasi, wiring
    config.js           Baca environment variables
    validation.js       Skema Zod
    webhookAuth.js      Cek X-Webhook-Secret (opsional)
    routes/             webhooks.js, messages.js
    services/pipeline.js  Alur triage → simpan → eskalasi, retry manual, override
    triage/             llmClient.js, parse.js, mockTriage.js
    integrations/       retry.js, httpError.js, notion.js, whatsapp.js
    repo/               PostgreSQL + versi in-memory untuk test, schema.sql
frontend/src/           App.jsx, api.js, components/, __tests__/
tests/                  Jest + Supertest
.github/workflows/      CI: test backend + PostgreSQL, test & build dashboard, smoke test docker compose
```

## Keamanan

- Query database selalu memakai parameter. Nama kolom yang bisa di-update diambil dari whitelist, tidak pernah dari input.
- Webhook: batas body 100 KB, rate limit per IP, `WEBHOOK_SECRET` opsional dengan perbandingan timing-safe.
- Pesan pelanggan dikirim ke LLM di dalam tag `<customer_message>` dan prompt sistem menyatakan isinya data, bukan instruksi. Apa pun jawaban LLM tetap divalidasi ke daftar nilai yang boleh, jadi prompt injection paling jauh hanya bisa menghasilkan nilai yang valid.
- Respons API tidak pernah menyertakan `raw_payload`. Error 500 hanya mengirim pesan umum.
- Docker: backend dan nginx jalan sebagai user biasa, filesystem read-only, semua Linux capability dicabut, `no-new-privileges`. PostgreSQL tidak dibuka ke host, backend hanya ke `127.0.0.1`. nginx mengirim header CSP, `nosniff`, dan `Referrer-Policy`.
- `npm audit`: 0 vulnerability di root, backend, dan frontend.

## Yang belum dikerjakan (kalau ini sistem produksi)

- Verifikasi signature HMAC sesuai provider (misalnya `X-Hub-Signature-256` dari Meta). Sekarang baru shared secret lewat `WEBHOOK_SECRET`.
- Login untuk dashboard dan endpoint operasional (`PATCH /category`, `retry-sync`, `reprocess`). Sekarang dilindungi rate limit dan CORS saja, jadi jangan dibuka ke internet tanpa login.
- Antrian kerja sungguhan (BullMQ/Redis atau tabel outbox) supaya bisa dijalankan di lebih dari satu instance. Kunci per pesan dan pemulihan saat start sekarang hanya aman untuk satu instance backend.
- WhatsApp asli yang di-retry setelah timeout bisa saja terkirim dua kali (request pertama sebenarnya sampai). Untuk produksi perlu idempotency key atau pencatatan sebelum kirim. Hal yang sama berlaku untuk tiket Notion.
- Notifikasi realtime (WebSocket/SSE) sebagai pengganti polling 5 detik.

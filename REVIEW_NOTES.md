# Review Notes: `OrderStatusController@updateStatus` (Bagian C)

PR ini menambahkan panggilan `$this->aiTriageClient->notifyIncident(...)` ke dalam `updateStatus`. Fitur utama endpoint ini adalah mengubah status pesanan, dan perubahan di bawah membuat fitur itu bergantung pada layanan lain yang tidak ada hubungannya dengan menyimpan status.

Ringkasan: **belum layak rilis.** Ada satu masalah yang bisa membuat endpoint utama gagal atau lambat, dan satu masalah yang bisa membuat pelanggan menerima pesan WhatsApp ganda.

---

## 1. Risiko teknis untuk fitur utama `updateStatus`

**a. Request status ikut lambat atau gagal kalau AI Triage lambat atau mati.**
`notifyIncident()` dipanggil sinkron, di tengah request, sebelum response dikirim.
- Kalau AI Triage lambat (misalnya 20 detik karena LLM-nya lambat), setiap update status juga butuh 20 detik. Worker PHP-FPM tertahan selama itu, dan kalau banyak update masuk bersamaan, worker bisa habis sehingga endpoint lain ikut lambat.
- Kalau `AiTriageClient` tidak memasang timeout, request bisa menggantung sampai `max_execution_time` atau timeout dari nginx/load balancer.
- Kalau AI Triage mengembalikan error dan client melempar exception, user menerima **HTTP 500, padahal status sudah tersimpan** (`$order->save()` terjadi sebelumnya). Admin atau sistem yang memanggil akan mengira update gagal lalu mencoba lagi.

**b. Kondisi setengah jadi saat dicoba ulang.**
Karena `save()` sudah terjadi, percobaan ulang setelah error 500 masuk sebagai update kedua. Pada percobaan ulang ini `$oldStatus` sudah `delayed`, jadi WhatsApp keterlambatan tidak terkirim lagi. Kebetulan aman untuk WhatsApp. Tetapi kalau error terjadi **di dalam `sendWhatsApp`** (sebelum `notifyIncident`), notifikasi keterlambatan hilang dan tidak akan pernah terkirim ulang, karena status sudah `delayed` di database.

**c. Tidak ada validasi input `status`.**
`$request->input('status')` langsung disimpan. Nilai kosong, `null`, salah ketik (`"Delayed"`, `"delay"`), atau status yang tidak ada akan masuk ke database. Status `null` bahkan bisa menimpa status lama. Ini masalah lama, tapi PR ini menambah dampaknya karena nilai yang salah itu ikut dikirim ke AI Triage.

**d. `notifyIncident` dipanggil untuk setiap perubahan status.**
Tidak ada kondisi. Perubahan `paid → packed → shipped → delivered` semuanya dikirim ke layanan yang namanya *incident* triage. Volume ke layanan AI jadi besar, biaya LLM ikut naik, dan layanan AI bisa membuka tiket insiden untuk pesanan yang normal.

**e. Tidak ada otorisasi yang terlihat.**
Controller tidak mengecek siapa yang boleh mengubah status (`$this->authorize(...)` atau policy). Mungkin sudah diatur di middleware route, tapi perlu dipastikan sebelum menambah efek samping baru.

**f. Response membocorkan seluruh model.**
`'data' => $order` mengirim semua kolom `Order`, termasuk `customer_phone` dan kolom lain yang mungkin tidak perlu dilihat pemanggil. Sebaiknya memakai API Resource dengan field yang dipilih.

**g. Bug kecil di teks WhatsApp yang sudah ada.**
`"Halo{$order->customer_name}, ..."` tidak punya spasi setelah "Halo", jadi pelanggan menerima "HaloBudi, pesanan ...". Sekalian diperbaiki di PR ini.

---

## 2. Regresi pada notifikasi WhatsApp dan pengalaman pelanggan

Layanan AI Triage (Bagian A) mengirim **balasan WhatsApp otomatis** ke `sender_phone` kalau urgensinya High/Critical. PR ini mengirim `customer_phone` ke layanan yang sama. Ini menimbulkan beberapa masalah:

1. **Pelanggan menerima dua pesan untuk satu kejadian.** Saat status berubah ke `delayed`, Laravel mengirim "pesanan mengalami keterlambatan". Kalau AI Triage menilai kejadian ini High (misalnya "delayed" dianggap insiden), AI Triage juga mengirim "Laporan Anda sudah kami terima dan sedang ditangani". Pelanggan bingung karena **mereka tidak melaporkan apa-apa**. Balasan auto-reply AI Triage didesain untuk keluhan yang dikirim pelanggan, bukan untuk event sistem.
2. **Isi dan nada pesan tidak konsisten.** Dua sistem mengirim template berbeda ke nomor yang sama tanpa saling tahu. Urutannya juga tidak bisa ditebak.
3. **Spam saat update massal.** Kalau admin mengubah status 500 pesanan sekaligus (misalnya keterlambatan ekspedisi), pelanggan bisa menerima 2 pesan masing-masing. Volume dobel ini bisa memicu rate limit WhatsApp Business API (429), atau nomor bisnis dilaporkan sebagai spam dan quality rating-nya turun. Kalau rate limit kena, notifikasi keterlambatan yang penting pun ikut gagal.
4. **Format nomor bisa berbeda.** `customer_phone` di Laravel mungkin disimpan sebagai `0812...`, sedangkan webhook AI Triage mewajibkan E.164 (`+62812...`). Bisa jadi semua panggilan ditolak 422 (dan kalau tidak ditangani, berujung error 500 di Laravel, lihat poin 1a), atau nomor dianggap pelanggan berbeda sehingga deduplikasi tidak bekerja.
5. **Kontrak payload tidak cocok.** Endpoint AI Triage yang dibangun di Bagian A menerima `message_id`, `sender_phone`, `customer_name`, `message_text`, `timestamp`. PR ini mengirim `order_id`, `customer_phone`, `status`. Kalau `notifyIncident` memanggil endpoint webhook yang sama, semua request akan ditolak validasi. Perlu endpoint terpisah untuk event pesanan, atau mapping yang jelas.
6. **Data pribadi dikirim ke layanan baru.** Nomor HP pelanggan sekarang mengalir ke layanan AI, yang mungkin juga meneruskannya ke penyedia LLM pihak ketiga. Perlu dicek apakah ini sesuai kebijakan privasi (UU PDP). Untuk keperluan triage, `order_id` biasanya cukup.

---

## 3. Checklist sebelum PR disetujui

### Wajib sebelum rilis
- [ ] **Jadikan panggilan AI Triage asynchronous.** Kirim lewat queued job (`dispatch(new NotifyAiTriage($order->id, $oldStatus, $newStatus))->afterCommit()`). Atau lebih baik lagi, pakai event `OrderStatusChanged` dengan listener yang `ShouldQueue`. Response `updateStatus` tidak boleh menunggu layanan lain.
- [ ] **Kegagalan AI Triage tidak boleh menggagalkan update status.** Di dalam job: timeout yang tegas (`Http::timeout(5)`), `$tries` dan `$backoff`, dan `failed()` yang mencatat log atau mengirim alert, bukan melempar error ke user.
- [ ] **Tentukan satu pemilik notifikasi WhatsApp ke pelanggan.** Pilihan yang paling aman: event dari sistem pesanan **tidak** memicu auto-reply di AI Triage. Tambahkan field `source: "order_system"` atau endpoint terpisah, lalu AI Triage hanya membuat tiket, tidak membalas pelanggan.
- [ ] **Validasi `status`** dengan `$request->validate(['status' => ['required', Rule::in(Order::STATUSES)]])` atau enum PHP 8.1.
- [ ] **Kirim ke AI Triage hanya untuk status yang relevan** (misalnya `delayed`, `failed`, `cancelled`), dan hanya kalau status benar-benar berubah (`$order->wasChanged('status')`).
- [ ] **Bungkus update status dan pengiriman notifikasi dalam urutan yang aman.** Simpan dulu dalam transaksi, kirim notifikasi lewat job `afterCommit`, supaya notifikasi tidak terkirim untuk perubahan yang di-rollback.
- [ ] **Perbaiki teks "Halo{$name}"** menjadi `"Halo {$order->customer_name}, ..."`.

### Pengujian
- [ ] Feature test: AI Triage dimatikan (`Http::fake([... => Http::response(null, 500)])` atau timeout), `updateStatus` tetap 200 dan status tersimpan.
- [ ] Feature test: status berubah ke `delayed` → tepat **satu** pesan WhatsApp ke pelanggan (`Notification::fake()` / mock `NotificationService` dengan `->once()`).
- [ ] Feature test: status sama dikirim dua kali → tidak ada WhatsApp atau notifyIncident kedua.
- [ ] Feature test: status tidak valid → 422, database tidak berubah.
- [ ] Test kontrak: payload dari `AiTriageClient` diterima endpoint AI Triage (format nomor E.164, nama field sesuai).
- [ ] Uji beban kecil di staging: update status massal (misalnya 500 pesanan) tidak membuat antrian WhatsApp meledak.

### Operasional
- [ ] Feature flag (`config('features.ai_triage')`) supaya integrasi bisa dimatikan tanpa deploy ulang kalau ada masalah di production.
- [ ] Logging dengan `order_id` dan correlation id di kedua sistem supaya satu kejadian bisa ditelusuri.
- [ ] Monitoring: jumlah job gagal, latensi `updateStatus` (p95) sebelum dan sesudah rilis, jumlah pesan WhatsApp per pelanggan per jam.
- [ ] Rilis bertahap: aktifkan untuk sebagian kecil pesanan dulu, pantau, baru 100%.
- [ ] Review privasi: pastikan hanya data yang perlu yang dikirim ke AI Triage.

### Gambaran perbaikan (bukan implementasi penuh)

```php
public function updateStatus(UpdateOrderStatusRequest $request, Order $order)
{
    $this->authorize('updateStatus', $order);

    $oldStatus = $order->status;
    $order->update(['status' => $request->validated('status')]);

    if ($order->wasChanged('status')) {
        // Listener notifikasi WhatsApp dan listener AI Triage sama-sama ShouldQueue + afterCommit.
        OrderStatusChanged::dispatch($order->id, $oldStatus, $order->status);
    }

    return new OrderResource($order);
}
```

Dengan bentuk ini, `updateStatus` hanya bertanggung jawab menyimpan status. Notifikasi pelanggan dan pelaporan insiden berjalan di antrian masing-masing, dan kegagalan salah satunya tidak memengaruhi yang lain atau respons ke pemanggil.

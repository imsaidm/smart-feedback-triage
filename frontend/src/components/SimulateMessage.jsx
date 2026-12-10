import { useState } from 'react';
import { sendTestMessage } from '../api.js';

const SAMPLES = [
  'Aplikasi selalu force close saat saya klik tombol bayar!',
  'Saldo saya terpotong dua kali padahal transaksi gagal, tolong segera dicek',
  'Bisa tolong tambah fitur dark mode? Terima kasih, aplikasinya bagus.',
  'Jam operasional customer service sampai jam berapa ya?',
];

// Sends a fake WhatsApp message to the webhook, so the flow can be tried
// from the dashboard without curl or Postman.
export default function SimulateMessage({ onSent }) {
  const [text, setText] = useState(SAMPLES[0]);
  const [status, setStatus] = useState(null);

  const submit = async (event) => {
    event.preventDefault();
    setStatus({ tone: 'muted', text: 'Mengirim...' });
    try {
      await sendTestMessage({
        message_id: `MSG-${Date.now()}`,
        sender_phone: '+6281234567890',
        customer_name: 'Budi Santoso',
        message_text: text,
        timestamp: new Date().toISOString(),
      });
      setStatus({ tone: 'ok-text', text: 'Terkirim. Hasil analisis muncul di tabel dalam beberapa detik.' });
      onSent();
    } catch (error) {
      setStatus({ tone: 'warn-text', text: error.message });
    }
  };

  return (
    <form className="panel simulate" onSubmit={submit}>
      <h2>Simulasi pesan WhatsApp masuk</h2>
      <div className="samples">
        {SAMPLES.map((sample) => (
          <button type="button" key={sample} className="chip" onClick={() => setText(sample)}>
            {sample.slice(0, 32)}...
          </button>
        ))}
      </div>
      <textarea value={text} onChange={(event) => setText(event.target.value)} rows={2} maxLength={4000} required />
      <div className="simulate-actions">
        <button type="submit">Kirim ke webhook</button>
        {status && <span className={`small ${status.tone}`}>{status.text}</span>}
      </div>
    </form>
  );
}

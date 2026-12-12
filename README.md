# Sahutia 🎙️

**Dengar. Paham. Jawab.**

Sahutia membantu pengguna Indonesia berkomunikasi dalam bahasa asing:
isi konteksnya (ngomong sama siapa, dia bagian apa, bahas apa), nyalakan
mic saat lawan bicara bertanya, dan jawaban tertulisnya langsung muncul —
lengkap dengan arti pertanyaan dan arti jawaban dalam Bahasa Indonesia,
versi singkat, tombol salin, dan tombol dengarkan pengucapan.

Cocok buat apa aja: klien freelance, interview/HR, atasan/rekan kerja,
customer service, ngobrol santai, sampai perjalanan.

## Cara kerja

- **Mic → teks**: Web Speech API di browser (Chrome/Safari terbaru),
  bahasa bisa dipilih (Inggris, Jepang, Korea, Mandarin, Arab, dll).
- **Jawaban AI**: fungsi serverless `api/answer.js` di Vercel.
- **Konteks & riwayat** tersimpan hanya di perangkat pengguna
  (localStorage), tidak disimpan di server.

## Deploy (Vercel)

1. Import repo ini ke Vercel (framework preset: *Other*, tanpa build command).
2. Sambungkan AI-nya, pilih salah satu:
   - **Groq gratis (tercepat, disarankan untuk target 1–2 detik)**: buat API key
     gratis di [Groq Console](https://console.groq.com/keys), tambahkan
     `GROQ_API_KEY` di Environment Variables Vercel, lalu redeploy.
     Transkrip memakai Whisper Turbo dan jawaban memakai Llama instant.
   - **Gemini gratis**: buat API key gratis di
     [Google AI Studio](https://aistudio.google.com/apikey), lalu di Vercel
     buka *Project → Settings → Environment Variables*, tambahkan
     `GEMINI_API_KEY` = key tersebut, lalu redeploy.
   - **Vercel AI Gateway**: tanpa key, memakai OIDC token deployment.
     Perlu kredit AI Gateway aktif di tim Vercel (ada kredit gratis
     bulanan untuk model tertentu; mungkin perlu metode pembayaran).
3. Buka URL deployment, izinkan akses mic, dan pakai.

Variabel opsional: `GEMINI_MODEL` (default `gemini-2.5-flash-lite`),
`AI_MODEL` (default `google/gemini-2.5-flash-lite`), `AI_GATEWAY_API_KEY`.

Jangan pernah menaruh API key di kode atau di chat — cukup di
Environment Variables Vercel.

## Pengembangan lokal

```bash
npx vercel dev
```

Lalu buka `http://localhost:3000`. Mic butuh HTTPS atau localhost.

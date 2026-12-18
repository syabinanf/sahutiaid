// Sahutia — POST /api/answer
// Turns a foreign-language question (heard via the browser mic) into a
// ready-to-send written answer, using the conversation context the user set.
//
// AI provider, in order:
//   1. OPENAI_API_KEY env var  -> OpenAI (ChatGPT models, paid API)
//   2. GROQ_API_KEY env var    -> Groq (free tier)
//   3. GEMINI_API_KEY env var  -> Google Gemini (free tier key from AI Studio)
//   4. AI_GATEWAY_API_KEY env var -> Vercel AI Gateway
// No conversation content is logged or stored server-side.

const MAX = { contextText: 8000, question: 2000, who: 200, role: 200, topic: 500, intent: 1000, language: 60, tone: 60 };

// Simple in-memory rate limit (per warm instance): 20 requests / 10 minutes / IP.
const hits = new Map();
function rateLimited(ip) {
  const now = Date.now();
  const windowMs = 10 * 60 * 1000;
  const list = (hits.get(ip) || []).filter((t) => now - t < windowMs);
  list.push(now);
  hits.set(ip, list);
  if (hits.size > 5000) hits.clear();
  return list.length > 20;
}

function clip(value, max) {
  return typeof value === 'string' ? value.trim().slice(0, max) : '';
}

function buildPrompt(d) {
  return [
    'Sahutia: bantu pengguna Indonesia menjawab lawan bicara berbahasa asing. Transkripsi bisa salah dengar; tafsirkan maksud paling masuk akal.',
    `Lawan bicara: ${d.who || '-'} (${d.role || '-'}). Topik: ${d.topic || '-'}. Bahasa: ${d.language}. Gaya: ${d.tone}.`,
    ...(d.contextText ? [`Konteks dari file yang diupload pengguna:\n${d.contextText}`] : []),
    d.intent ? `Isi yang ingin disampaikan: ${d.intent}` : 'Tanpa instruksi isi: jawab wajar dan aman, jangan mengarang fakta/harga/janji; bila perlu minta detail atau bilang akan mengecek.',
    ...(d.history?.length ? ['Riwayat: ' + d.history.map((h) => h.q + ' -> ' + h.a).join(' | ')] : []),
    `Pertanyaan: """${d.question}"""`,
    'Balas HANYA JSON valid: {"transcript":"transkrip persis","questionMeaningId":"arti pertanyaan (Indonesia sederhana)","answer":"jawaban siap kirim, natural, 1-2 kalimat","answerMeaningId":"arti jawaban (Indonesia sederhana)","shortAnswer":"versi 1 kalimat sangat singkat","pronunciation":""}',
  ].join('\n');
}

function parseJson(text) {
  if (!text) return null;
  const cleaned = text.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '').trim();
  try { return JSON.parse(cleaned); } catch (_) {}
  const start = cleaned.indexOf('{');
  const end = cleaned.lastIndexOf('}');
  if (start >= 0 && end > start) {
    try { return JSON.parse(cleaned.slice(start, end + 1)); } catch (_) {}
  }
  return null;
}


// Fastest path: Groq Whisper Turbo transcription + GPT-OSS 20B answer (llama-3.1-8b-instant shut down 2026-08-16 for free tier).
// Each leg is typically sub-second to ~1s for a short question.
async function askGroq(prompt, audio, languageCode) {
  const key = process.env.GROQ_API_KEY;
  let transcript = '';
  if (audio) {
    const form = new FormData();
    const bytes = Buffer.from(audio.base64, 'base64');
    const ext = audio.mimeType.includes('mp4') ? 'm4a' : audio.mimeType.includes('ogg') ? 'ogg' : 'webm';
    form.append('file', new Blob([bytes], { type: audio.mimeType }), 'question.' + ext);
    form.append('model', process.env.GROQ_STT_MODEL || 'whisper-large-v3-turbo');
    form.append('response_format', 'json');
    if (languageCode) form.append('language', String(languageCode).slice(0, 2));
    const res = await fetch('https://api.groq.com/openai/v1/audio/transcriptions', {
      method: 'POST',
      headers: { Authorization: `Bearer ${key}` },
      body: form,
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error('groq_stt_' + res.status);
    transcript = String(data.text || '').trim();
    if (!transcript) throw new Error('groq_stt_empty');
    prompt = prompt.replace('(dengarkan rekaman audio terlampir; itu pertanyaan lawan bicara)', transcript);
  }
  const res = await fetch('https://api.groq.com/openai/v1/chat/completions', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
    body: JSON.stringify({
      model: process.env.GROQ_MODEL || 'qwen/qwen3.8-27b',
      messages: [{ role: 'user', content: prompt }],
      temperature: 0.5,
      max_completion_tokens: 400,
      response_format: { type: 'json_object' },
    }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error('groq_' + res.status + (data?.error?.code ? ':' + data.error.code : ''));
  const text = data?.choices?.[0]?.message?.content || '';
  if (transcript) {
    const parsed = parseJson(text);
    if (parsed && !parsed.transcript) return JSON.stringify({ ...parsed, transcript });
  }
  return text;
}

// OpenAI (ChatGPT) path: gpt-transcribe for recorded question + chat model for answer.
async function askOpenAI(prompt, audio, languageCode, contextImages = []) {
  const key = process.env.OPENAI_API_KEY;
  let transcript = '';
  if (audio) {
    const form = new FormData();
    const bytes = Buffer.from(audio.base64, 'base64');
    const ext = audio.mimeType.includes('mp4') ? 'm4a' : audio.mimeType.includes('ogg') ? 'ogg' : 'webm';
    form.append('file', new Blob([bytes], { type: audio.mimeType }), 'question.' + ext);
    form.append('model', process.env.OPENAI_STT_MODEL || 'gpt-transcribe');
    form.append('response_format', 'json');
    if (languageCode) form.append('language', String(languageCode).slice(0, 2));
    const res = await fetch('https://api.openai.com/v1/audio/transcriptions', {
      method: 'POST',
      headers: { Authorization: `Bearer ${key}` },
      body: form,
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error('openai_stt_' + res.status + (data?.error?.code ? ':' + data.error.code : ''));
    transcript = String(data.text || '').trim();
    if (!transcript) throw new Error('openai_stt_empty');
    prompt = prompt.replace('(dengarkan rekaman audio terlampir; itu pertanyaan lawan bicara)', transcript);
  }
  const res = await fetch('https://api.openai.com/v1/chat/completions', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
    body: JSON.stringify({
      model: process.env.OPENAI_MODEL || 'gpt-4o-mini',
      messages: [{ role: 'user', content: contextImages.length
        ? [{ type: 'text', text: prompt + '\nFoto terlampir adalah konteks tambahan dari pengguna; baca isinya dan pakai untuk menjawab.' },
           ...contextImages.map((im) => ({ type: 'image_url', image_url: { url: `data:${im.mimeType};base64,${im.base64}` } }))]
        : prompt }],
      temperature: 0.5,
      max_completion_tokens: 400,
      response_format: { type: 'json_object' },
    }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error('openai_' + res.status + (data?.error?.code ? ':' + data.error.code : ''));
  const text = data?.choices?.[0]?.message?.content || '';
  if (transcript) {
    const parsed = parseJson(text);
    if (parsed && !parsed.transcript) return JSON.stringify({ ...parsed, transcript });
  }
  return text;
}

async function askGemini(prompt, audio, contextImages = []) {
  const key = process.env.GEMINI_API_KEY;
  const model = process.env.GEMINI_MODEL || 'gemini-2.5-flash-lite';
  const res = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
      body: JSON.stringify({
        contents: [{ parts: [
          ...(audio ? [{ inlineData: { mimeType: audio.mimeType, data: audio.base64 } }] : []),
          ...contextImages.map((im) => ({ inlineData: { mimeType: im.mimeType, data: im.base64 } })),
          { text: prompt },
        ] }],
        generationConfig: { temperature: 0.5, maxOutputTokens: 500, responseMimeType: 'application/json', thinkingConfig: { thinkingBudget: 0 } },
      }),
    },
  );
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error('gemini_' + res.status);
  return data?.candidates?.[0]?.content?.parts?.map((p) => p.text || '').join('') || '';
}

async function askGateway(prompt, oidcToken) {
  const key = process.env.AI_GATEWAY_API_KEY || oidcToken || process.env.VERCEL_OIDC_TOKEN;
  if (!key) throw new Error('no_provider');
  const model = process.env.AI_MODEL || 'google/gemini-2.5-flash-lite';
  const res = await fetch('https://ai-gateway.vercel.sh/v1/chat/completions', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
    body: JSON.stringify({
      model,
      messages: [{ role: 'user', content: prompt }],
      temperature: 0.6,
    }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error('gateway_' + res.status);
  return data?.choices?.[0]?.message?.content || '';
}

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    res.status(405).json({ error: 'Method tidak didukung.' });
    return;
  }
  const ip = String(req.headers['x-forwarded-for'] || 'unknown').split(',')[0].trim();
  if (rateLimited(ip)) {
    res.status(429).json({ error: 'Terlalu banyak permintaan, tunggu sebentar ya.' });
    return;
  }
  const body = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : (req.body || {});
  const d = {
    question: clip(body.question, MAX.question),
    who: clip(body.who, MAX.who),
    role: clip(body.role, MAX.role),
    topic: clip(body.topic, MAX.topic),
    intent: clip(body.intent, MAX.intent),
    contextText: clip(body.contextText, MAX.contextText),
    language: clip(body.language, MAX.language) || 'Inggris',
    tone: clip(body.tone, MAX.tone) || 'sopan dan profesional',
    history: Array.isArray(body.history) ? body.history.slice(-6).map((h) => ({ q: clip(h?.q, 500), a: clip(h?.a, 500) })).filter((h) => h.q && h.a) : [],
  };
  const audio = (body.audio && typeof body.audio.base64 === 'string'
    && body.audio.base64.length > 100 && body.audio.base64.length < 8_000_000
    && /^audio\/[a-z0-9.+-]+$/i.test(String(body.audio.mimeType || '')))
    ? { base64: body.audio.base64, mimeType: String(body.audio.mimeType) }
    : null;
  if (!d.question && !audio) {
    res.status(400).json({ error: 'Pertanyaannya kosong.' });
    return;
  }
  if (audio && !d.question) d.question = '(dengarkan rekaman audio terlampir; itu pertanyaan lawan bicara)';

  const contextImages = (Array.isArray(body.contextImages) ? body.contextImages.slice(0, 2) : [])
    .filter((im) => im && typeof im.base64 === 'string' && im.base64.length > 100 && im.base64.length < 3_000_000 && /^image\/(jpeg|png|webp)$/.test(String(im.mimeType || '')))
    .map((im) => ({ base64: im.base64, mimeType: String(im.mimeType) }));
  const prompt = buildPrompt(d);
  const oidcToken = req.headers['x-vercel-oidc-token'];
  let text = '';
  let lastError = null;
  const errors = [];
  const attempts = [];
  if (process.env.OPENAI_API_KEY) attempts.push(() => askOpenAI(prompt, audio, body.languageCode, contextImages));
  if (process.env.GROQ_API_KEY) attempts.push(() => askGroq(prompt, audio, body.languageCode));
  if (process.env.GEMINI_API_KEY) attempts.push(() => askGemini(prompt, audio, contextImages));
  if (!audio && process.env.AI_GATEWAY_API_KEY) attempts.push(() => askGateway(prompt, oidcToken));
  for (const attempt of attempts) {
    try {
      text = await attempt();
      if (text) break;
    } catch (err) {
      lastError = err;
      errors.push(err.message);
    }
  }
  const parsed = parseJson(text);
  if (!parsed || !parsed.answer) {
    const noProvider = !process.env.OPENAI_API_KEY && !process.env.GROQ_API_KEY && !process.env.GEMINI_API_KEY && !process.env.AI_GATEWAY_API_KEY && !oidcToken && !process.env.VERCEL_OIDC_TOKEN;
    res.status(502).json({
      error: audio && !process.env.OPENAI_API_KEY && !process.env.GROQ_API_KEY && !process.env.GEMINI_API_KEY
        ? 'Mode rekaman mic butuh OPENAI_API_KEY, GROQ_API_KEY, atau GEMINI_API_KEY di Environment Variables Vercel supaya AI bisa mendengar rekamannya. Tambahkan lalu redeploy, atau ketik pertanyaannya manual.'
        : noProvider
        ? 'AI-nya belum tersambung. Tambahkan GEMINI_API_KEY gratis di Environment Variables Vercel, lalu redeploy.'
        : 'AI lagi tidak bisa menjawab (' + (errors.join(', ') || lastError?.message || 'respons kosong') + '). Coba lagi sebentar, atau cek kuota/kredit AI di Vercel.',
    });
    return;
  }
  res.status(200).json({
    transcript: String(parsed.transcript || d.question || ''),
    questionMeaningId: String(parsed.questionMeaningId || ''),
    answer: String(parsed.answer || ''),
    answerMeaningId: String(parsed.answerMeaningId || ''),
    shortAnswer: String(parsed.shortAnswer || ''),
    pronunciation: String(parsed.pronunciation || ''),
  });
}

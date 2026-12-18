'use strict';

const $ = (id) => document.getElementById(id);

const LANGUAGES = [
  ['en-US', 'Inggris (Amerika)'],
  ['en-GB', 'Inggris (Inggris)'],
  ['ja-JP', 'Jepang'],
  ['ko-KR', 'Korea'],
  ['zh-CN', 'Mandarin'],
  ['ar-SA', 'Arab'],
  ['es-ES', 'Spanyol'],
  ['fr-FR', 'Prancis'],
  ['de-DE', 'Jerman'],
  ['nl-NL', 'Belanda'],
  ['pt-BR', 'Portugis'],
  ['it-IT', 'Italia'],
  ['ru-RU', 'Rusia'],
  ['tr-TR', 'Turki'],
  ['hi-IN', 'Hindi'],
  ['th-TH', 'Thailand'],
  ['vi-VN', 'Vietnam'],
  ['ms-MY', 'Melayu'],
];

const PRESETS = [
  { label: '💼 Klien freelance', who: '', role: 'klien freelance', topic: 'proyek, harga, dan deadline', tone: 'sopan dan profesional' },
  { label: '🧑‍💼 Interview / HR', who: '', role: 'HRD / interviewer', topic: 'pengalaman dan kemampuan kerja', tone: 'sopan dan profesional' },
  { label: '👩‍💻 Atasan / rekan kerja', who: '', role: 'atasan / rekan kerja', topic: 'pekerjaan dan progres', tone: 'sopan dan profesional' },
  { label: '🛎️ Customer service', who: '', role: 'petugas customer service', topic: 'bantuan / keluhan layanan', tone: 'sopan dan profesional' },
  { label: '💬 Ngobrol santai', who: '', role: 'teman ngobrol', topic: 'ngobrol santai', tone: 'santai dan ramah' },
  { label: '✈️ Perjalanan', who: '', role: 'petugas / orang lokal', topic: 'arah, transportasi, dan kebutuhan perjalanan', tone: 'santai dan ramah' },
  { label: '✏️ Bebas isi sendiri', who: '', role: '', topic: '', tone: 'sopan dan profesional' },
];

const CONTEXT_KEY = 'sahutia-context';
const HISTORY_KEY = 'sahutia-history';
const FIELDS = ['who', 'role', 'topic', 'language', 'tone', 'intent'];
let contextText = '';
let contextImages = [];

function initLanguages() {
  const sel = $('language');
  for (const [code, name] of LANGUAGES) {
    const opt = document.createElement('option');
    opt.value = code;
    opt.textContent = name;
    sel.appendChild(opt);
  }
}

function initPresets() {
  const box = $('presets');
  PRESETS.forEach((preset, i) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'chip';
    btn.textContent = preset.label;
    btn.addEventListener('click', () => {
      box.querySelectorAll('.chip').forEach((c) => c.classList.remove('active'));
      btn.classList.add('active');
      if (preset.role) $('role').value = preset.role;
      if (preset.topic) $('topic').value = preset.topic;
      $('tone').value = preset.tone;
      saveContext();
      $('who').focus();
    });
    if (i === PRESETS.length - 1) btn.classList.add('active');
    box.appendChild(btn);
  });
}


async function handleContextFiles(files) {
  const status = $('contextFileStatus');
  contextText = ''; contextImages = [];
  const names = [];
  for (const file of [...files].slice(0, 4)) {
    names.push(file.name);
    try {
      if (file.type === 'application/pdf') {
        if (!window.pdfjsLib) throw new Error('pdfjs belum siap');
        pdfjsLib.GlobalWorkerOptions.workerSrc = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js';
        const buf = await file.arrayBuffer();
        const pdf = await pdfjsLib.getDocument({ data: buf }).promise;
        let text = '';
        for (let i = 1; i <= Math.min(pdf.numPages, 10); i++) {
          const page = await pdf.getPage(i);
          const tc = await page.getTextContent();
          text += tc.items.map((it) => it.str).join(' ') + '\n';
        }
        contextText += `\n[PDF: ${file.name}]\n` + text.slice(0, 6000);
      } else if (file.type.startsWith('image/')) {
        const bmp = await createImageBitmap(file);
        const scale = Math.min(1, 1024 / Math.max(bmp.width, bmp.height));
        const canvas = document.createElement('canvas');
        canvas.width = Math.round(bmp.width * scale); canvas.height = Math.round(bmp.height * scale);
        canvas.getContext('2d').drawImage(bmp, 0, 0, canvas.width, canvas.height);
        contextImages.push({ mimeType: 'image/jpeg', base64: canvas.toDataURL('image/jpeg', 0.82).split(',')[1] });
      }
    } catch (e) { names.push('(gagal dibaca: ' + file.name + ')'); }
  }
  status.textContent = names.length ? 'Konteks file aktif: ' + names.join(', ') : 'Bisa upload foto atau PDF sebagai konteks.';
}

function saveContext() {
  const data = {};
  for (const f of FIELDS) data[f] = $(f).value;
  try { localStorage.setItem(CONTEXT_KEY, JSON.stringify(data)); } catch (_) {}
}

function restoreContext() {
  try {
    const data = JSON.parse(localStorage.getItem(CONTEXT_KEY) || '{}');
    for (const f of FIELDS) if (data[f]) $(f).value = data[f];
  } catch (_) {}
}

function setStatus(text, live) {
  const el = $('micStatus');
  el.textContent = text;
  el.classList.toggle('live', !!live);
}

// --- Mic / speech recognition ---
let recognition = null;
let listening = false;
let finalText = '';

function setupRecognition() {
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!SR) return null;
  const rec = new SR();
  rec.continuous = true;
  rec.interimResults = true;
  rec.onresult = (event) => {
    let interim = '';
    for (let i = event.resultIndex; i < event.results.length; i++) {
      const res = event.results[i];
      if (res.isFinal) finalText += res[0].transcript.trim() + ' ';
      else interim += res[0].transcript;
    }
    $('transcript').value = (finalText + interim).trim();
  };
  rec.onerror = (event) => {
    if (event.error === 'not-allowed' || event.error === 'service-not-allowed') {
      setStatus('Akses mic ditolak. Izinkan mic di pengaturan browser, atau ketik pertanyaannya manual di kotak bawah.');
      stopListening(false);
    } else if (event.error === 'no-speech') {
      setStatus('Belum ada suara terdengar. Dekatkan mic dan coba lagi ya.', true);
    } else if (event.error !== 'aborted') {
      setStatus('Mic bermasalah (' + event.error + '). Coba lagi, atau ketik manual.');
      stopListening(false);
    }
  };
  rec.onend = () => {
    if (listening) {
      // Some browsers stop on their own after a pause; restart while user still wants to listen.
      try { rec.start(); } catch (_) { stopListening(false); }
    }
  };
  return rec;
}

let mediaRecorder = null;
let mediaStream = null;
let audioChunks = [];
let recordingMode = false;

async function startListening() {
  recordedAudio = null;
  // Recording mode first: works in far more browsers (incl. iPhone Safari)
  // than live speech recognition, which many in-app browsers block.
  if (navigator.mediaDevices?.getUserMedia && window.MediaRecorder) {
    try {
      if (!mediaStream || !mediaStream.active) mediaStream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const mimeType = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg']
        .find((t) => MediaRecorder.isTypeSupported(t)) || '';
      mediaRecorder = new MediaRecorder(mediaStream, mimeType ? { mimeType } : undefined);
      audioChunks = [];
      mediaRecorder.ondataavailable = (e) => { if (e.data.size) audioChunks.push(e.data); };
      mediaRecorder.onstop = async () => {
        stopVad();
        const blob = new Blob(audioChunks, { type: mediaRecorder.mimeType || 'audio/webm' });
        if (blob.size < 1000) {
          setStatus('Rekamannya terlalu pendek / tidak ada suara. Coba lagi, bicara dekat mic ya.');
          return;
        }
        recordedAudio = { base64: await blobToBase64(blob), mimeType: blob.type.split(';')[0] };
        $('transcript').value = '🎧 Lagi diubah jadi teks…';
        makeAnswer();
      };
      mediaRecorder.start();
      startVad(mediaStream);
      recordingMode = true;
      listening = true;
      $('micBtn').classList.add('listening');
      $('micBtn').setAttribute('aria-pressed', 'true');
      $('micLabel').textContent = 'Berhenti merekam';
      setStatus('🔴 Mendengarkan… dia bicara satu tarikan napas, berhenti, jawaban langsung dibuat. Mic menyala lagi sendiri buat pertanyaan berikutnya.', true);
      return;
    } catch (err) {
      recordingMode = false;
      if (err?.name === 'NotAllowedError') {
        setStatus('Akses mic ditolak. Izinkan mic untuk situs ini di pengaturan browser/HP, lalu coba lagi. Atau ketik pertanyaannya manual di kotak bawah.');
        return;
      }
      // fall through to speech recognition
    }
  }
  if (!recognition) recognition = setupRecognition();
  if (!recognition) {
    setStatus('Browser ini memblokir mic. Buka Sahutia di Chrome atau Safari (bukan browser di dalam aplikasi lain), atau ketik pertanyaannya manual di kotak bawah.');
    $('transcript').focus();
    return;
  }
  finalText = '';
  $('transcript').value = '';
  recognition.lang = $('language').value;
  try { recognition.start(); } catch (_) { /* already started */ }
  listening = true;
  $('micBtn').classList.add('listening');
  $('micBtn').setAttribute('aria-pressed', 'true');
  $('micLabel').textContent = 'Berhenti dengarkan';
  setStatus('🔴 Sedang mendengarkan… biarkan dia bertanya, lalu tekan tombol mic lagi kalau sudah selesai.', true);
}


// --- Deteksi hening: satu tarikan napas -> berhenti -> langsung jawab ---
let vadCtx = null, vadTimer = null;
function startVad(stream) {
  stopVad();
  try {
    vadCtx = new (window.AudioContext || window.webkitAudioContext)();
    const src = vadCtx.createMediaStreamSource(stream);
    const analyser = vadCtx.createAnalyser();
    analyser.fftSize = 512;
    src.connect(analyser);
    const buf = new Uint8Array(analyser.fftSize);
    let heardSpeech = false, silenceMs = 0, elapsed = 0;
    vadTimer = setInterval(() => {
      elapsed += 100;
      analyser.getByteTimeDomainData(buf);
      let sum = 0;
      for (let i = 0; i < buf.length; i++) { const v = (buf[i] - 128) / 128; sum += v * v; }
      const rms = Math.sqrt(sum / buf.length);
      if (rms > 0.045) { heardSpeech = true; silenceMs = 0; }
      else if (heardSpeech) {
        silenceMs += 100;
        if (silenceMs >= 900) { stopListening(false); return; }
      }
      if (elapsed > 30000) stopListening(false); // batas aman 30 detik
    }, 100);
  } catch (_) { /* tanpa VAD: berhenti manual tetap bisa */ }
}
function stopVad() {
  if (vadTimer) { clearInterval(vadTimer); vadTimer = null; }
  if (vadCtx) { vadCtx.close().catch(() => {}); vadCtx = null; }
}

function blobToBase64(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(',')[1] || '');
    reader.onerror = reject;
    reader.readAsDataURL(blob);
  });
}

function stopListening(announce = true) {
  listening = false;
  if (recordingMode && mediaRecorder && mediaRecorder.state !== 'inactive') {
    mediaRecorder.stop(); // onstop fills recordedAudio + status
  } else if (recognition) {
    try { recognition.stop(); } catch (_) {}
    if (announce) {
      setStatus($('transcript').value.trim()
        ? 'Selesai mendengarkan. Tekan “Buatkan jawaban” ya.'
        : 'Mic berhenti. Belum ada pertanyaan yang terdengar.');
    }
  }
  recordingMode = false;
  $('micBtn').classList.remove('listening');
  $('micBtn').setAttribute('aria-pressed', 'false');
  $('micLabel').textContent = 'Mulai dengarkan';
}

// --- Answer ---
let lastAnswer = '';
let recordedAudio = null; // { base64, mimeType } when mic used recording mode

async function makeAnswer() {
  const question = recordedAudio ? '' : $('transcript').value.trim();
  if (!question && !recordedAudio) {
    setStatus('Pertanyaannya masih kosong. Nyalakan mic dulu, atau ketik pertanyaannya.');
    return;
  }
  if (listening) stopListening(false);
  saveContext();
  const btn = $('answerBtn');
  btn.disabled = true;
  btn.textContent = 'Lagi mikir…';
  const t0 = performance.now();
  setStatus('Lagi buatkan jawaban…');
  try {
    const langName = $('language').selectedOptions[0]?.textContent || $('language').value;
    const res = await fetch('/api/answer', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        question,
        language: langName,
        languageCode: $('language').value,
        who: $('who').value.trim(),
        role: $('role').value.trim(),
        topic: $('topic').value.trim(),
        tone: $('tone').value,
        intent: $('intent').value.trim(),
        contextText: contextText.slice(0, 8000),
        contextImages: contextImages.slice(0, 2),
        audio: recordedAudio || undefined,
        history: loadHistory().slice(0, 6).reverse(),
      }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || 'Server lagi bermasalah, coba lagi sebentar.');
    if (data.transcript) $('transcript').value = data.transcript;
    showResult(data.transcript || question, data);
    setStatus('Jawaban siap dalam ' + ((performance.now() - t0) / 1000).toFixed(1) + ' detik. 👇 Mic menyala lagi buat pertanyaan berikutnya.');
    if ($('continuousToggle')?.checked) {
      setTimeout(() => { if (!listening) startListening(); }, 700);
    }
  } catch (err) {
    setStatus('Gagal buatkan jawaban: ' + err.message);
  } finally {
    btn.disabled = false;
    btn.textContent = 'Buatkan jawaban';
  }
}

function showResult(question, data) {
  lastAnswer = data.answer || '';
  $('questionMeaning').textContent = data.questionMeaningId || '—';
  $('answerText').textContent = lastAnswer;
  $('answerMeaning').textContent = data.answerMeaningId || '—';
  $('shortWrap').hidden = !data.shortAnswer;
  $('shortAnswer').textContent = data.shortAnswer || '';
  $('pronWrap').hidden = !data.pronunciation;
  $('pronunciation').textContent = data.pronunciation || '';
  $('resultCard').hidden = false;
  $('resultCard').scrollIntoView({ behavior: 'smooth', block: 'start' });
  addHistory(question, lastAnswer);
}

// --- History (local only) ---
function loadHistory() {
  try { return JSON.parse(localStorage.getItem(HISTORY_KEY) || '[]'); } catch (_) { return []; }
}

function renderHistory() {
  const items = loadHistory();
  $('historyCard').hidden = items.length === 0;
  const box = $('history');
  box.innerHTML = '';
  for (const item of items) {
    const div = document.createElement('div');
    div.className = 'history-item';
    const q = document.createElement('p'); q.className = 'q'; q.textContent = '❓ ' + item.q;
    const a = document.createElement('p'); a.className = 'a'; a.textContent = item.a;
    div.append(q, a);
    box.appendChild(div);
  }
}

function addHistory(q, a) {
  const items = [{ q, a }, ...loadHistory()].slice(0, 20);
  try { localStorage.setItem(HISTORY_KEY, JSON.stringify(items)); } catch (_) {}
  renderHistory();
}

// --- Wire up ---
initLanguages();
$('contextFile').addEventListener('change', (e) => handleContextFiles(e.target.files));
initPresets();
restoreContext();
renderHistory();

for (const f of FIELDS) $(f).addEventListener('change', saveContext);
$('micBtn').addEventListener('click', () => (listening ? stopListening() : startListening()));
$('answerBtn').addEventListener('click', makeAnswer);
$('clearBtn').addEventListener('click', () => {
  if (listening) stopListening(false);
  $('transcript').value = '';
  finalText = '';
  recordedAudio = null;
  setStatus('Mic belum menyala. Izinkan akses mic saat browser bertanya ya.');
});
$('copyBtn').addEventListener('click', async () => {
  try {
    await navigator.clipboard.writeText(lastAnswer);
    $('copyBtn').textContent = 'Tersalin ✓';
    setTimeout(() => { $('copyBtn').textContent = 'Salin jawaban'; }, 1800);
  } catch (_) {
    setStatus('Gagal menyalin otomatis — blok teks jawabannya lalu salin manual ya.');
  }
});
$('speakBtn').addEventListener('click', () => {
  if (!lastAnswer || !('speechSynthesis' in window)) return;
  speechSynthesis.cancel();
  const utter = new SpeechSynthesisUtterance(lastAnswer);
  utter.lang = $('language').value;
  utter.rate = 0.92;
  speechSynthesis.speak(utter);
});
$('againBtn').addEventListener('click', () => {
  $('resultCard').hidden = true;
  startListening();
  $('micBtn').scrollIntoView({ behavior: 'smooth', block: 'center' });
});
$('clearHistoryBtn').addEventListener('click', () => {
  try { localStorage.removeItem(HISTORY_KEY); } catch (_) {}
  renderHistory();
});

// CareCall demo server — step 1: browser <-> server <-> Gemini Live proxy.
// The API key stays on the server; the browser never sees it.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer, WebSocket } from 'ws';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
try { process.loadEnvFile(path.join(ROOT, '.env')); } catch { /* no .env */ }

const PORT = Number(process.env.PORT || 3000);
const MODEL = process.env.GEMINI_LIVE_MODEL || 'gemini-2.5-flash-native-audio-preview-09-2025';
const VOICE = process.env.GEMINI_VOICE || 'Kore';
const KEY = process.env.GEMINI_API_KEY;
const LIVE_URL = 'wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent';
const DATA = path.join(ROOT, 'data');

function readText(f) {
  try { return fs.readFileSync(path.join(DATA, f), 'utf8'); } catch { return ''; }
}

// Persona + memory context, rebuilt fresh for every call.
function buildSystemPrompt() {
  const persona = readText('persona.md');
  const memories = readText('memories.md');
  let last = readText('last_summary.json');
  try { last = JSON.stringify(JSON.parse(last), null, 2); } catch { /* keep raw */ }
  return `${persona}

## 家人提供的往事（可以自然地提起，帮助她回忆）
${memories || '（暂无）'}

## 上一次通话的摘要
${last || '（这是第一次通话）'}

今天是 ${new Date().toLocaleDateString('zh-CN', { timeZone: 'Asia/Shanghai', year: 'numeric', month: 'long', day: 'numeric', weekday: 'long' })}。`;
}

// Live transcription inserts spaces between Chinese characters; remove them.
function tidy(text) {
  return text.trim().replace(/(?<=[　-鿿＀-￯])\s+(?=[　-鿿＀-￯])/g, '');
}

function listCalls() {
  const dir = path.join(DATA, 'transcripts');
  let files = [];
  try { files = fs.readdirSync(dir).filter(f => f.endsWith('.json')); } catch { return []; }
  return files.sort().reverse().map(f => {
    try {
      const c = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'));
      c.turns = (c.turns || []).map(t => ({ ...t, text: tidy(t.text) }));
      return c;
    } catch { return null; }
  }).filter(Boolean);
}

// ---- static files + API ----
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css' };
const server = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://x');
  if (url.pathname === '/api/calls') {
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' }).end(JSON.stringify(listCalls()));
    return;
  }
  const file = url.pathname === '/' ? '/index.html' : url.pathname;
  const full = path.join(ROOT, 'public', path.normalize(file));
  if (!full.startsWith(path.join(ROOT, 'public'))) { res.writeHead(403).end(); return; }
  fs.readFile(full, (err, buf) => {
    if (err) { res.writeHead(404).end('not found'); return; }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(full)] || 'application/octet-stream' }).end(buf);
  });
});

// ---- live call proxy ----
const wss = new WebSocketServer({ server, path: '/live' });

wss.on('connection', (client) => {
  if (!KEY) {
    client.send(JSON.stringify({ error: '服务器没有读到 GEMINI_API_KEY，请检查 .env' }));
    client.close();
    return;
  }
  const startedAt = new Date();
  const turns = []; // [{role:'grandma'|'carecall', text}]
  const append = (role, text) => {
    if (!text) return;
    const last = turns[turns.length - 1];
    if (last && last.role === role) last.text += text; else turns.push({ role, text });
  };

  const upstream = new WebSocket(`${LIVE_URL}?key=${encodeURIComponent(KEY)}`);
  const pending = [];

  upstream.on('open', () => {
    upstream.send(JSON.stringify({
      setup: {
        model: `models/${MODEL}`,
        generationConfig: {
          responseModalities: ['AUDIO'],
          speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: VOICE } } },
        },
        systemInstruction: { parts: [{ text: buildSystemPrompt() }] },
        inputAudioTranscription: {},
        outputAudioTranscription: {},
      },
    }));
    for (const m of pending) upstream.send(m);
    pending.length = 0;
  });

  upstream.on('message', (data) => {
    const text = data.toString();
    try {
      const msg = JSON.parse(text);
      const sc = msg.serverContent;
      if (sc?.inputTranscription?.text) append('grandma', sc.inputTranscription.text);
      if (sc?.outputTranscription?.text) append('carecall', sc.outputTranscription.text);
    } catch { /* ignore */ }
    if (client.readyState === WebSocket.OPEN) client.send(text);
  });

  upstream.on('close', (code, reason) => {
    // Never echo the URL (it contains the key); reason text from Google is safe.
    if (client.readyState === WebSocket.OPEN) {
      client.send(JSON.stringify({ upstreamClosed: { code, reason: reason.toString() } }));
      client.close();
    }
  });
  upstream.on('error', (e) => {
    console.error('Gemini Live error:', e.message.replaceAll(KEY, '***'));
  });

  client.on('message', (data) => {
    const s = data.toString();
    if (upstream.readyState === WebSocket.OPEN) upstream.send(s); else pending.push(s);
  });

  client.on('close', () => {
    if (upstream.readyState <= WebSocket.OPEN) upstream.close();
    if (turns.length) {
      const id = startedAt.toISOString().replace(/[:.]/g, '-');
      const out = { id, startedAt: startedAt.toISOString(), endedAt: new Date().toISOString(), model: MODEL,
        turns: turns.map(t => ({ ...t, text: tidy(t.text) })) };
      fs.mkdirSync(path.join(DATA, 'transcripts'), { recursive: true });
      fs.writeFileSync(path.join(DATA, 'transcripts', `${id}.json`), JSON.stringify(out, null, 2));
      console.log(`Saved transcript data/transcripts/${id}.json (${turns.length} turns)`);
    }
  });
});

server.listen(PORT, () => {
  console.log(`CareCall demo: http://localhost:${PORT}  (model: ${MODEL}, key loaded: ${KEY ? 'yes' : 'NO'})`);
});

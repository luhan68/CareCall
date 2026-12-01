# CareCall

AI phone companion demo for an elderly grandmother in Shanghai with early dementia (Mandarin).
Local demo only, no Twilio.

## Run
```bash
cp .env.example .env   # fill in GEMINI_API_KEY (https://aistudio.google.com/apikey)
npm install
npm run models         # list Live-capable models for your key
npm start              # open http://localhost:3000 in Chrome, use headphones
```

## Structure
- `server.js` — static server + WebSocket proxy to Gemini Live API (key stays server-side); loads persona + memories + last call summary before each call; saves transcript on hang-up.
- `public/index.html` — call page (mic 16 kHz PCM in, 24 kHz PCM out, live captions).
- `data/persona.md` — persona prompt "小暖".
- `data/memories.md`, `data/last_summary.json` — sample context (replace with real family interview).

## Roadmap
1. ✅ Real-time voice call via Gemini Live
2. Summarizer agent → `{meds_confirmed, mood, topics, new_memories, concerns}` + checker agent that drops claims without a transcript quote
3. Sentiment score via Google Cloud Natural Language
4. SQLite storage + family dashboard with mood trend
5. Deterministic alert rules (e.g. meds unconfirmed 2 days in a row)

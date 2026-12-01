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

## Pipeline
1. ✅ Real-time voice call via Gemini Live (`server.js`, `public/index.html`)
2. ✅ Summarizer agent → `{meds_confirmed, mood, topics, new_memories, concerns}`, every claim with a verbatim quote; checker drops a claim if (a) the quote is not literally in the transcript (code) or (b) an LLM judge says the quote doesn't support it (`lib/agents.js`)
3. ✅ Sentiment of grandma's own words via Google Cloud Natural Language (`lib/sentiment.js`)
4. ✅ SQLite (`node:sqlite`, `data/carecall.db`) + family dashboard with mood trend at `/calls.html`
5. ✅ Deterministic alert rules in code, never the LLM (`lib/alerts.js`)

The family prompt ("call her and ask about …") is built in code from checked facts only.
`npm run demo-data` adds 5 days of clearly labelled sample calls; `npm run demo-data -- --clear` removes them.

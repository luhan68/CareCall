# CareCall

A daily AI phone companion for my grandmother (90s, Shanghai, early dementia).
She talks with it in Mandarin; the family dashboard is in English, with every transcript line translated.
This is a local demo: calls happen in the browser, and phone delivery through Twilio is designed but not built.

## Try it (for TAs / graders)

You need **Node.js 22.13+**, **Chrome**, and a microphone. Headphones help avoid echo.

```bash
git clone https://github.com/luhan68/CareCall.git
cd CareCall
npm install
cp .env.example .env
```

Open `.env` and add your own keys. No keys are included in this repo.

| Key | Needed for | Where to get it |
|---|---|---|
| `GEMINI_API_KEY` | live voice call, summarizer, checker, translation | https://aistudio.google.com/apikey (free tier is enough) |
| `GOOGLE_NL_API_KEY` | sentiment score (optional) | Google Cloud console: enable **Cloud Natural Language API**, then *Credentials → Create API key*, restricted to that API. Don't bind it to a service account. |

```bash
npm run demo-data   # optional: 5 days of clearly labelled sample calls, so the trend chart and alert rules have data to show
npm start
```

- **http://localhost:3000**: click **Start call** and allow the microphone. The companion greets you in Mandarin. You can play Grandma (English works too). Click **Hang up** when you're done.
- **http://localhost:3000/calls.html**: the family dashboard, with alerts, the mood trend chart, and each call's checked summary, sentiment and bilingual transcript. A new call appears a few seconds after hang-up.

Without any keys, `npm start` still serves the dashboard. With `npm run demo-data` loaded you can browse sample calls, but live calls need `GEMINI_API_KEY`.
To remove the sample calls, run `npm run demo-data -- --clear`. If the default Live model isn't available for your key, `npm run models` lists the ones that are; put one in `GEMINI_LIVE_MODEL`.

## How it works

```
Start call ─► server.js (WebSocket proxy, key stays server-side)
              loads persona + family stories + last call's checked summary
              ─► Gemini Live API (speech-to-speech, Mandarin)
Hang up    ─► transcript saved
              ├─ summarizer agent  → {meds_confirmed, mood, topics, new_memories, concerns}, each with a verbatim quote
              ├─ checker           → (a) code: the quote must literally appear in the transcript
              │                      (b) LLM judge: the quote must actually support the claim; otherwise the claim is dropped
              ├─ translation       → English for every turn
              └─ Cloud Natural Language sentiment on Grandma's own words (−1..1)
           ─► SQLite (data/carecall.db) ─► alert rules in plain code ─► family dashboard
```

| File | What it does |
|---|---|
| `server.js` | Static server, Gemini Live proxy, dashboard API |
| `public/index.html` | Call page: 16 kHz mic in, 24 kHz audio out, live captions |
| `public/calls.html` | Family dashboard |
| `lib/agents.js` | Summarizer, checker, translation (Gemini, structured JSON) |
| `lib/sentiment.js` | Google Cloud Natural Language sentiment |
| `lib/alerts.js` | **Deterministic alert rules.** The LLM never decides alerts. |
| `lib/pipeline.js` | Post-call pipeline; family prompt built in code from checked facts only |
| `lib/db.js` | SQLite through Node's built-in `node:sqlite` |
| `data/persona.md` | Companion persona (Mandarin, because the model speaks to Grandma) |
| `data/memories.md` | Family stories. The repo copy is **sample** content; the real interview stays private. |

### Alert rules (`lib/alerts.js`)
- R1: medication not confirmed on 2 consecutive days → high
- R2: Grandma's own words mention a fall, chest pain, breathlessness, money transfer, a scam or self-harm in the last 3 days → urgent
- R3: latest sentiment ≤ −0.3, or the last 3 calls all below 0 → medium
- R4: no successful call for more than 2 days → medium
- R5: the latest call has verified concerns → info

## Privacy
`.env`, the database, transcripts and the real last-call summary are all git-ignored. Only code and sample content are public.

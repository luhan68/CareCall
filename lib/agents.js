// Step 2: summarizer agent + checker agent (Gemini, structured JSON output).
// Try the configured model first, then fall back if it is overloaded (503) or slow.
const MODELS = () => [...new Set([process.env.GEMINI_TEXT_MODEL || 'gemini-3.8-flash', 'gemini-3.5-flash', 'gemini-flash-latest'])];

async function geminiJSON(prompt, schema) {
  let lastErr;
  for (const model of MODELS()) {
    for (let attempt = 0; attempt < 2; attempt++) {
      try { return await geminiOnce(model, prompt, schema); }
      catch (e) { lastErr = e; console.warn(`  ${model} attempt ${attempt + 1} failed: ${String(e.message).slice(0, 120)}`); }
    }
  }
  throw lastErr;
}

async function geminiOnce(model, prompt, schema) {
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`;
  const r = await fetch(url, {
    signal: AbortSignal.timeout(60000),
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-goog-api-key': process.env.GEMINI_API_KEY },
    body: JSON.stringify({
      contents: [{ role: 'user', parts: [{ text: prompt }] }],
      generationConfig: { responseMimeType: 'application/json', responseSchema: schema, temperature: 0 },
    }),
  });
  if (!r.ok) throw new Error(`Gemini ${r.status}: ${(await r.text()).slice(0, 300)}`);
  const j = await r.json();
  const text = j.candidates?.[0]?.content?.parts?.map(p => p.text || '').join('') || '';
  return JSON.parse(text);
}

export function formatTranscript(turns) {
  return turns.map((t, i) => `[${i + 1}] ${t.role === 'grandma' ? 'Grandma' : 'CareCall'}: ${t.text}`).join('\n');
}

const claim = { type: 'OBJECT', properties: { text: { type: 'STRING' }, quote: { type: 'STRING' }, quote_en: { type: 'STRING' } }, required: ['text', 'quote', 'quote_en'] };
const SUMMARY_SCHEMA = {
  type: 'OBJECT',
  properties: {
    meds_confirmed: { type: 'OBJECT', properties: { value: { type: 'STRING', enum: ['yes', 'no', 'unknown'] }, quote: { type: 'STRING' }, quote_en: { type: 'STRING' } }, required: ['value', 'quote', 'quote_en'] },
    mood: { type: 'OBJECT', properties: { value: { type: 'STRING' }, quote: { type: 'STRING' }, quote_en: { type: 'STRING' } }, required: ['value', 'quote', 'quote_en'] },
    topics: { type: 'ARRAY', items: claim },
    new_memories: { type: 'ARRAY', items: claim },
    concerns: { type: 'ARRAY', items: claim },
  },
  required: ['meds_confirmed', 'mood', 'topics', 'new_memories', 'concerns'],
};

export async function summarize(turns) {
  const prompt = `You are a family-care assistant. Below is a Mandarin phone call between an AI companion ("CareCall") and a grandmother in her 90s with early dementia. Write a structured summary for her family, in English.

Rules:
- Every claim MUST include "quote": the supporting words copied VERBATIM from the transcript in the original Chinese (keep traditional/simplified characters and punctuation exactly; do not rewrite or translate). Prefer Grandma's own words. Also give "quote_en": an English translation of that quote.
- meds_confirmed: Grandma clearly says she took her medicine -> "yes"; clearly says she did not -> "no"; not mentioned or unclear -> "unknown" (quote and quote_en = "").
- mood: 1-4 English words describing Grandma's mood.
- topics: what was talked about (short English phrases).
- new_memories: stories or new facts Grandma shared that the family would want to remember.
- concerns: things the family should pay attention to (forgetfulness, health complaints, loneliness, safety risks).
- Use empty arrays when there is nothing. Never invent anything that is not in the transcript.

Transcript:
${formatTranscript(turns)}`;
  return geminiJSON(prompt, SUMMARY_SCHEMA);
}

// English translation of every turn, for the family dashboard.
export async function translate(turns) {
  if (!turns.length) return [];
  const res = await geminiJSON(`Translate each numbered line of this Mandarin phone call into natural English. Return exactly ${turns.length} translations, in order, without the speaker name.

${formatTranscript(turns)}`, { type: 'OBJECT', properties: { en: { type: 'ARRAY', items: { type: 'STRING' } } }, required: ['en'] });
  return turns.map((_, i) => res.en?.[i] ?? '');
}

// Flatten summary into checkable claims.
export function toClaims(s) {
  const out = [];
  if (s.meds_confirmed && s.meds_confirmed.value !== 'unknown')
    out.push({ id: 'meds_confirmed', field: 'meds_confirmed', text: s.meds_confirmed.value === 'yes' ? 'Grandma confirmed she took her medicine' : 'Grandma said she did not take her medicine', value: s.meds_confirmed.value, quote: s.meds_confirmed.quote || '', quote_en: s.meds_confirmed.quote_en || '' });
  if (s.mood?.value) out.push({ id: 'mood', field: 'mood', text: `Grandma's mood: ${s.mood.value}`, value: s.mood.value, quote: s.mood.quote || '', quote_en: s.mood.quote_en || '' });
  for (const f of ['topics', 'new_memories', 'concerns'])
    (s[f] || []).forEach((c, i) => out.push({ id: `${f}.${i}`, field: f, text: c.text, value: c.text, quote: c.quote || '', quote_en: c.quote_en || '' }));
  return out;
}

const norm = (s) => (s || '').replace(/[\s\p{P}\p{S}]/gu, '');

export async function check(turns, summary) {
  const claims = toClaims(summary);
  const corpus = norm(turns.map(t => t.text).join(''));
  const dropped = [];
  // (a) deterministic: the quote must really appear in the transcript.
  const quoted = claims.filter(c => {
    const ok = norm(c.quote).length >= 2 && corpus.includes(norm(c.quote));
    if (!ok) dropped.push({ ...c, reason: 'Quoted words were not found in the transcript' });
    return ok;
  });
  // (b) LLM checker: does the quote actually support the claim?
  let verdicts = {};
  if (quoted.length) {
    const prompt = `You are a strict fact checker. For each claim, decide whether its quote really appears in the transcript AND is enough to support the claim. If there is any speculation, exaggeration, or misattribution (e.g. treating something CareCall said as a fact about Grandma), set supported=false. Write "reason" in English.

Transcript:
${formatTranscript(turns)}

Claims to check:
${quoted.map(c => `- id=${c.id} | claim: ${c.text} | quote: "${c.quote}"`).join('\n')}`;
    const res = await geminiJSON(prompt, {
      type: 'OBJECT',
      properties: { verdicts: { type: 'ARRAY', items: { type: 'OBJECT', properties: { id: { type: 'STRING' }, supported: { type: 'BOOLEAN' }, reason: { type: 'STRING' } }, required: ['id', 'supported', 'reason'] } } },
      required: ['verdicts'],
    });
    for (const v of res.verdicts || []) verdicts[v.id] = v;
  }
  const kept = [];
  for (const c of quoted) {
    const v = verdicts[c.id];
    if (v?.supported) kept.push(c); else dropped.push({ ...c, reason: v ? `Checker rejected: ${v.reason}` : 'Checker gave no verdict' });
  }
  const pick = (f) => kept.filter(c => c.field === f);
  const meds = pick('meds_confirmed')[0];
  return {
    summary: {
      meds_confirmed: meds ? meds.value === 'yes' : null, // null = not confirmed / unknown
      mood: pick('mood')[0]?.value ?? null,
      topics: pick('topics').map(c => c.value),
      new_memories: pick('new_memories').map(c => c.value),
      concerns: pick('concerns').map(c => c.value),
    },
    evidence: kept.map(({ id, field, text, quote, quote_en }) => ({ id, field, text, quote, quote_en })),
    dropped: dropped.map(({ id, field, text, quote, quote_en, reason }) => ({ id, field, text, quote, quote_en, reason })),
  };
}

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
  return turns.map((t, i) => `[${i + 1}] ${t.role === 'grandma' ? '外婆' : '小暖'}：${t.text}`).join('\n');
}

const claim = { type: 'OBJECT', properties: { text: { type: 'STRING' }, quote: { type: 'STRING' } }, required: ['text', 'quote'] };
const SUMMARY_SCHEMA = {
  type: 'OBJECT',
  properties: {
    meds_confirmed: { type: 'OBJECT', properties: { value: { type: 'STRING', enum: ['yes', 'no', 'unknown'] }, quote: { type: 'STRING' } }, required: ['value', 'quote'] },
    mood: { type: 'OBJECT', properties: { value: { type: 'STRING' }, quote: { type: 'STRING' } }, required: ['value', 'quote'] },
    topics: { type: 'ARRAY', items: claim },
    new_memories: { type: 'ARRAY', items: claim },
    concerns: { type: 'ARRAY', items: claim },
  },
  required: ['meds_confirmed', 'mood', 'topics', 'new_memories', 'concerns'],
};

export async function summarize(turns) {
  const prompt = `你是家庭照护助手。下面是 AI 陪伴"小暖"和一位有早期认知症的九旬外婆的电话记录。请为家人写一份结构化摘要。

规则：
- 每一条结论都必须附上 quote：从记录中逐字复制的原话（保留原文的繁体/简体、标点，不要改写、不要翻译），最好是外婆自己说的话。
- meds_confirmed：外婆明确说吃过药 → "yes"；明确说没吃 → "no"；没提到或说不清 → "unknown"（quote 留空字符串）。
- mood：用 2-6 个中文词概括外婆的情绪。
- topics：聊了哪些话题。
- new_memories：外婆讲到的、值得家人记下来的往事或新信息。
- concerns：需要家人关注的事（忘事、身体不适、孤独、安全风险等）。
- 没有就给空数组。不要编造记录里没有的内容。

通话记录：
${formatTranscript(turns)}`;
  return geminiJSON(prompt, SUMMARY_SCHEMA);
}

// Flatten summary into checkable claims.
export function toClaims(s) {
  const out = [];
  if (s.meds_confirmed && s.meds_confirmed.value !== 'unknown')
    out.push({ id: 'meds_confirmed', field: 'meds_confirmed', text: s.meds_confirmed.value === 'yes' ? '外婆确认已经吃药' : '外婆说没有吃药', value: s.meds_confirmed.value, quote: s.meds_confirmed.quote || '' });
  if (s.mood?.value) out.push({ id: 'mood', field: 'mood', text: `外婆情绪：${s.mood.value}`, value: s.mood.value, quote: s.mood.quote || '' });
  for (const f of ['topics', 'new_memories', 'concerns'])
    (s[f] || []).forEach((c, i) => out.push({ id: `${f}.${i}`, field: f, text: c.text, value: c.text, quote: c.quote || '' }));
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
    if (!ok) dropped.push({ ...c, reason: '引用的原话在通话记录里找不到' });
    return ok;
  });
  // (b) LLM checker: does the quote actually support the claim?
  let verdicts = {};
  if (quoted.length) {
    const prompt = `你是严格的事实核查员。对每一条结论，判断它所附的原话（quote）是否在通话记录中真实出现、并且足以支持这条结论。只要有一点推测、夸大或张冠李戴（比如把小暖说的话当成外婆的事实），就判为 supported=false。

通话记录：
${formatTranscript(turns)}

待核查的结论：
${quoted.map(c => `- id=${c.id}｜结论：${c.text}｜quote：「${c.quote}」`).join('\n')}`;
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
    if (v?.supported) kept.push(c); else dropped.push({ ...c, reason: v ? `核查未通过：${v.reason}` : '核查员没有给出判断' });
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
    evidence: kept.map(({ id, field, text, quote }) => ({ id, field, text, quote })),
    dropped: dropped.map(({ id, field, text, quote, reason }) => ({ id, field, text, quote, reason })),
  };
}

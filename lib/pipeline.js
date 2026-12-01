// After hang-up: summarize -> check -> sentiment -> store. Then refresh the memory used by the next call.
import fs from 'node:fs';
import path from 'node:path';
import { summarize, check, translate } from './agents.js';
import { scoreSentiment } from './sentiment.js';
import { getCall, updateCall } from './db.js';

// Family loop: built in code from checked facts only, so it can't invent anything.
export function familyPrompt(s) {
  if (s?.concerns?.[0]) return `Grandma mentioned: "${s.concerns[0]}". Give her a call and check in on her.`;
  if (s?.new_memories?.[0]) return `Grandma talked about "${s.new_memories[0]}" today. Call her and ask her about it.`;
  if (s?.topics?.[0]) return `Grandma talked about "${s.topics[0]}" today. Call her and keep the conversation going.`;
  return 'Give Grandma a call and hear how her day went.';
}

export async function processCall(id, dataDir) {
  const call = getCall(id);
  if (!call) return;
  updateCall(id, { status: 'processing', error: null });
  try {
    const grandmaSaid = call.turns.some(t => t.role === 'grandma' && t.text.trim());
    const [raw, sentiment, translation] = await Promise.all([
      grandmaSaid ? summarize(call.turns) : Promise.resolve(null),
      scoreSentiment(call.turns),
      translate(call.turns).catch(e => { console.warn('Translation failed:', e.message); return call.turns.map(() => ''); }),
    ]);
    const checked = raw ? await check(call.turns, raw)
      : { summary: { meds_confirmed: null, mood: null, topics: [], new_memories: [], concerns: [] }, evidence: [], dropped: [] };
    checked.summary.family_prompt = familyPrompt(checked.summary);
    updateCall(id, {
      status: 'done',
      translation: JSON.stringify(translation),
      raw_summary: JSON.stringify(raw),
      summary: JSON.stringify(checked.summary),
      evidence: JSON.stringify(checked.evidence),
      dropped: JSON.stringify(checked.dropped),
      meds_confirmed: checked.summary.meds_confirmed === null ? null : (checked.summary.meds_confirmed ? 1 : 0),
      mood: checked.summary.mood,
      sentiment_score: sentiment.score,
      sentiment_magnitude: sentiment.magnitude,
      sentiment_error: sentiment.error,
    });
    // Memory context for the next call = this call's checked summary.
    const { family_prompt, ...forNext } = checked.summary;
    fs.writeFileSync(path.join(dataDir, 'last_summary.json'),
      JSON.stringify({ date: call.startedAt.slice(0, 10), ...forNext }, null, 2));
    console.log(`Processed call ${id}: ${checked.evidence.length} claims kept, ${checked.dropped.length} dropped, sentiment ${sentiment.score ?? sentiment.error}`);
  } catch (e) {
    const msg = String(e.message || e).replaceAll(process.env.GEMINI_API_KEY || '\0', '***');
    updateCall(id, { status: 'error', error: msg });
    console.error(`Processing ${id} failed:`, msg);
  }
}

// Re-score calls whose sentiment failed earlier (e.g. before the NL key was set up).
export async function rescoreMissingSentiment(calls) {
  for (const c of calls.filter(c => !c.isDemo && c.status === 'done' && c.sentiment.score === null && c.sentiment.error)) {
    const s = await scoreSentiment(c.turns);
    updateCall(c.id, { sentiment_score: s.score, sentiment_magnitude: s.magnitude, sentiment_error: s.error });
    console.log(`Re-scored ${c.id}: ${s.score ?? s.error}`);
  }
}

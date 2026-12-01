// Step 3: Google Cloud Natural Language sentiment on grandma's own words.
export async function scoreSentiment(turns) {
  const key = process.env.GOOGLE_NL_API_KEY || process.env.GEMINI_API_KEY;
  const content = turns.filter(t => t.role === 'grandma').map(t => t.text).join('\n').trim();
  if (!content) return { score: null, magnitude: null, error: 'Grandma did not speak, nothing to score' };
  const r = await fetch('https://language.googleapis.com/v1/documents:analyzeSentiment', {
    method: 'POST', signal: AbortSignal.timeout(30000),
    headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
    body: JSON.stringify({ document: { type: 'PLAIN_TEXT', content }, encodingType: 'UTF8' }),
  });
  if (!r.ok) {
    let msg = await r.text();
    try { msg = JSON.parse(msg).error.message; } catch { msg = msg.slice(0, 200); }
    return { score: null, magnitude: null, error: `Natural Language API ${r.status}: ${msg}` };
  }
  const j = await r.json();
  return { score: j.documentSentiment?.score ?? null, magnitude: j.documentSentiment?.magnitude ?? null, error: null };
}

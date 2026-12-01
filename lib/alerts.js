// Step 5: alerts are decided by deterministic rules in code — never by the LLM.
// Input: calls (oldest first) from the database. Output: list of alerts for the family.

const TZ = 'Asia/Shanghai';
export const dayKey = (iso) => new Date(iso).toLocaleDateString('sv-SE', { timeZone: TZ }); // YYYY-MM-DD
const prevDay = (key) => { const d = new Date(key + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() - 1); return d.toISOString().slice(0, 10); };

// Safety keywords checked against grandma's own words (simplified + traditional).
const GLOSS = { '摔': 'fall', '跌倒': 'fall', '胸口': 'chest', '胸口痛': 'chest pain', '喘不上': 'can\'t breathe', '透不过气': 'breathless', '透不過氣': 'breathless',
  '头晕': 'dizzy', '頭暈': 'dizzy', '救命': 'help', '转账': 'money transfer', '轉賬': 'money transfer', '汇款': 'wire money', '匯款': 'wire money',
  '骗': 'scam', '騙': 'scam', '不想活': 'doesn\'t want to live', '想死': 'wants to die' };
const URGENT_WORDS = ['摔', '跌倒', '胸口', '胸口痛', '喘不上', '透不过气', '透不過氣', '头晕', '頭暈', '救命', '转账', '轉賬', '汇款', '匯款', '骗', '騙', '不想活', '想死'];

export const RULES = [
  'R1  Medication not confirmed on 2 consecutive days (Shanghai time) → high',
  'R2  Grandma\'s own words mention a fall, chest pain, breathlessness, money transfers, scams or self-harm (last 3 days) → urgent',
  'R3  Latest sentiment ≤ -0.3, or the last 3 calls all < 0 → medium',
  'R4  No successful call for more than 2 days → medium',
  'R5  Latest call has verified concerns → info',
];

export function computeAlerts(calls, now = new Date()) {
  const done = calls.filter(c => c.status === 'done');
  const alerts = [];
  if (!done.length) return alerts;
  const latest = done[done.length - 1];

  // R1: meds unconfirmed two calendar days in a row (a day counts as confirmed if any call that day confirmed).
  const byDay = new Map();
  for (const c of done) { const k = dayKey(c.startedAt); byDay.set(k, (byDay.get(k) || false) || c.medsConfirmed === true); }
  const days = [...byDay.keys()].sort();
  const d1 = days[days.length - 1], d0 = days[days.length - 2];
  if (d0 && prevDay(d1) === d0 && !byDay.get(d1) && !byDay.get(d0))
    alerts.push({ rule: 'R1', level: 'high', title: 'Medication not confirmed 2 days in a row', detail: `Neither the ${d0} nor the ${d1} call confirmed she took her blood-pressure pill. Please call her or ask a neighbor to check.` });

  // R2: urgent keywords in grandma's words in the last 3 days.
  const since = now.getTime() - 3 * 86400e3;
  for (const c of done.filter(c => new Date(c.startedAt).getTime() >= since)) {
    const said = c.turns.filter(t => t.role === 'grandma').map(t => t.text).join('');
    const hits = URGENT_WORDS.filter(w => said.includes(w));
    if (hits.length) alerts.push({ rule: 'R2', level: 'urgent', title: 'Grandma said something that needs attention now', detail: `In the ${dayKey(c.startedAt)} call Grandma said: ${hits.map(w => `${w} (${GLOSS[w]})`).join(', ')}. Please call her as soon as possible.`, callId: c.id });
  }

  // R3: low or falling sentiment.
  const scored = done.filter(c => typeof c.sentiment.score === 'number');
  const ls = scored[scored.length - 1];
  if (ls && ls.sentiment.score <= -0.3)
    alerts.push({ rule: 'R3', level: 'medium', title: 'Low mood on the latest call', detail: `Sentiment ${ls.sentiment.score.toFixed(2)} (−1 to +1). A trend signal, not a diagnosis. Maybe give her an extra call.`, callId: ls.id });
  else if (scored.length >= 3 && scored.slice(-3).every(c => c.sentiment.score < 0))
    alerts.push({ rule: 'R3', level: 'medium', title: 'Mood below zero 3 calls in a row', detail: 'The last 3 calls all scored below 0. A trend signal, not a diagnosis.' });

  // R4: no successful call for more than 2 days.
  const gapH = (now - new Date(latest.startedAt)) / 3600e3;
  if (gapH > 48) alerts.push({ rule: 'R4', level: 'medium', title: 'No call for over 2 days', detail: `The last successful call was ${Math.floor(gapH / 24)} days ago.` });

  // R5: checked concerns on the latest call.
  const concerns = latest.summary?.concerns || [];
  if (concerns.length) alerts.push({ rule: 'R5', level: 'info', title: 'Something to keep an eye on from the latest call', detail: concerns.join('; '), callId: latest.id });

  const order = { urgent: 0, high: 1, medium: 2, info: 3 };
  return alerts.sort((a, b) => order[a.level] - order[b.level]);
}

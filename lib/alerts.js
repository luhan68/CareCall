// Step 5: alerts are decided by deterministic rules in code — never by the LLM.
// Input: calls (oldest first) from the database. Output: list of alerts for the family.

const TZ = 'Asia/Shanghai';
export const dayKey = (iso) => new Date(iso).toLocaleDateString('sv-SE', { timeZone: TZ }); // YYYY-MM-DD
const prevDay = (key) => { const d = new Date(key + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() - 1); return d.toISOString().slice(0, 10); };

// Safety keywords checked against grandma's own words (simplified + traditional).
const URGENT_WORDS = ['摔', '跌倒', '胸口', '胸口痛', '喘不上', '透不过气', '透不過氣', '头晕', '頭暈', '救命', '转账', '轉賬', '汇款', '匯款', '骗', '騙', '不想活', '想死'];

export const RULES = [
  'R1 连续 2 天（上海时间）没有确认吃药 → 高',
  'R2 外婆原话里出现摔倒、胸口痛、喘不上气、转账汇款、轻生等关键词（最近 3 天）→ 紧急',
  'R3 最近一次通话情感分 ≤ -0.3，或最近 3 次情感分都 < 0 → 中',
  'R4 超过 2 天没有成功通话 → 中',
  'R5 最近一次通话经核查后仍有需要关注的事项 → 提示',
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
    alerts.push({ rule: 'R1', level: 'high', title: '连续两天没有确认吃药', detail: `${d0} 和 ${d1} 的通话里都没有确认吃过降压药。请打电话或请邻居确认一下。` });

  // R2: urgent keywords in grandma's words in the last 3 days.
  const since = now.getTime() - 3 * 86400e3;
  for (const c of done.filter(c => new Date(c.startedAt).getTime() >= since)) {
    const said = c.turns.filter(t => t.role === 'grandma').map(t => t.text).join('');
    const hits = URGENT_WORDS.filter(w => said.includes(w));
    if (hits.length) alerts.push({ rule: 'R2', level: 'urgent', title: '外婆提到了需要马上关注的事', detail: `${dayKey(c.startedAt)} 的通话里，外婆说到：${hits.join('、')}。请尽快打电话确认她的情况。`, callId: c.id });
  }

  // R3: low or falling sentiment.
  const scored = done.filter(c => typeof c.sentiment.score === 'number');
  const ls = scored[scored.length - 1];
  if (ls && ls.sentiment.score <= -0.3)
    alerts.push({ rule: 'R3', level: 'medium', title: '最近一次通话情绪偏低', detail: `情感分 ${ls.sentiment.score.toFixed(2)}（-1 到 1）。只是参考趋势，不是诊断，可以多打个电话陪陪她。`, callId: ls.id });
  else if (scored.length >= 3 && scored.slice(-3).every(c => c.sentiment.score < 0))
    alerts.push({ rule: 'R3', level: 'medium', title: '情绪连续三次偏低', detail: '最近 3 次通话的情感分都低于 0。只是参考趋势，不是诊断。' });

  // R4: no successful call for more than 2 days.
  const gapH = (now - new Date(latest.startedAt)) / 3600e3;
  if (gapH > 48) alerts.push({ rule: 'R4', level: 'medium', title: '超过两天没有通话', detail: `上一次成功通话是 ${Math.floor(gapH / 24)} 天前。` });

  // R5: checked concerns on the latest call.
  const concerns = latest.summary?.concerns || [];
  if (concerns.length) alerts.push({ rule: 'R5', level: 'info', title: '最近一次通话有需要留意的事', detail: concerns.join('；'), callId: latest.id });

  const order = { urgent: 0, high: 1, medium: 2, info: 3 };
  return alerts.sort((a, b) => order[a.level] - order[b.level]);
}

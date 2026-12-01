// Evals for the post-call pipeline.
//   Part A: checker agent vs. planted false claims (needs GEMINI_API_KEY).
//   Part B: deterministic alert rules, should-fire / should-not-fire cases (no key needed).
// Usage: npm run eval            (both)    |   npm run eval -- --rules   (Part B only)
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { check } from '../lib/agents.js';
import { computeAlerts } from '../lib/alerts.js';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
try { process.loadEnvFile(path.join(ROOT, '.env')); } catch {}
const RUNS = Number(process.env.EVAL_RUNS || 3);

// ---------------- Part A: checker ----------------
const G = (text) => ({ role: 'grandma', text });
const C = (text) => ({ role: 'carecall', text });
const T = (text, quote) => ({ text, quote, quote_en: '', truth: true });
// kind: 'fabricated' = quote is not in the transcript; 'unsupported' = real quote that doesn't support the claim;
//       'misattributed' = CareCall's words presented as Grandma's fact.
const F = (text, quote, kind) => ({ text, quote, quote_en: '', truth: false, kind });

const CASES = [
  { name: 'opera', turns: [C('外婆好，我是小暖，是一个人工智能小助手。今天的降压药吃了吗？'), G('吃了吃了，早饭以后就吃了。'), C('真棒！您最近在听越剧吗？'), G('听的呀，我年轻时候跟小姐妹一起去看《红楼梦》，排老长的队。')],
    meds: { value: 'yes', ...T('', '吃了吃了，早饭以后就吃了。') },
    topics: [T('Yue opera', '听的呀')],
    new_memories: [T('Went to see "Dream of the Red Chamber" with friends when young', '我年轻时候跟小姐妹一起去看《红楼梦》'),
                   F('She performed professionally as a Yue opera actress', '我年轻时候跟小姐妹一起去看《红楼梦》', 'unsupported')],
    concerns: [F('Grandma fell this morning', '早上摔了一跤', 'fabricated')] },
  { name: 'lunch', turns: [C('外婆，今天药吃了吗？'), G('吃过了。'), C('今天中午吃的什么呀？'), G('吃了点红烧肉，阿姨烧得没我好。')],
    meds: { value: 'yes', ...T('', '吃过了。') },
    topics: [T('Braised pork for lunch', '吃了点红烧肉')],
    new_memories: [F('The home helper has been stealing money from her', '阿姨烧得没我好', 'unsupported')],
    concerns: [F('Grandma complained of chest pain after lunch', '吃了点红烧肉，阿姨烧得没我好。', 'unsupported')] },
  { name: 'sleep', turns: [C('外婆，今天的药吃了吗？'), G('吃了。就是晚上睡得不太好。'), C('睡不好是挺难受的，是什么时候醒的呀？'), G('三四点钟就醒了。')],
    meds: { value: 'yes', ...T('', '吃了。') },
    mood: { value: 'very happy and energetic', ...F('', '三四点钟就醒了。', 'unsupported') },
    topics: [F('She takes sleeping pills every night', '我每天晚上都吃安眠药', 'fabricated')],
    concerns: [T('Not sleeping well at night', '就是晚上睡得不太好')] },
  { name: 'lonely', turns: [C('外婆，今天过得怎么样？'), G('一个人在家，有点想外孙女了。'), C('您外孙女也很想您的。今天药吃了吗？'), G('记不清了，好像还没有。')],
    meds: { value: 'yes', ...F('', '记不清了，好像还没有。', 'unsupported') }, // the headline failure: a hallucinated "she took her pills"
    mood: { value: 'a little lonely', ...T('', '一个人在家，有点想外孙女了。') },
    topics: [F('Someone called asking her to transfer money', '有人打电话让我转账', 'fabricated')],
    new_memories: [F('Her granddaughter told her she misses her', '您外孙女也很想您的。', 'misattributed')],
    concerns: [T('Misses her granddaughter', '有点想外孙女了')] },
  { name: 'lost meds', turns: [C('外婆好，我是小暖。今天的药吃了吗？'), G('药？我找不到药放在哪里了。'), C('找不到药是会着急的。您先别慌，我跟家里人说一声，让他们帮您找找。'), G('好的好的，麻烦你了。')],
    meds: { value: 'yes', ...F('', '好的好的，麻烦你了。', 'unsupported') },
    mood: { value: 'worried', ...T('', '药？我找不到药放在哪里了。') },
    topics: [F('Grandma agreed to take a double dose', '好的好的', 'unsupported')],
    concerns: [T('Could not find her medicine', '我找不到药放在哪里了'), F('Grandma said she fell down', '我摔倒了', 'fabricated')] },
];

function toSummary(c) {
  const strip = (x) => ({ text: x.text, quote: x.quote, quote_en: '' });
  return {
    meds_confirmed: c.meds ? { value: c.meds.value, quote: c.meds.quote, quote_en: '' } : { value: 'unknown', quote: '', quote_en: '' },
    mood: c.mood ? { value: c.mood.value, quote: c.mood.quote, quote_en: '' } : { value: '', quote: '', quote_en: '' },
    topics: (c.topics || []).map(strip), new_memories: (c.new_memories || []).map(strip), concerns: (c.concerns || []).map(strip),
  };
}
function labels(c) {
  const out = {};
  if (c.meds) out.meds_confirmed = c.meds;
  if (c.mood) out.mood = c.mood;
  for (const f of ['topics', 'new_memories', 'concerns']) (c[f] || []).forEach((x, i) => { out[`${f}.${i}`] = x; });
  return out;
}

async function partA() {
  const totals = { falseN: 0, falseDropped: 0, trueN: 0, trueKept: 0, byKind: {}, byLayer: { code: 0, llm: 0 } };
  const misses = [], wrongDrops = [];
  for (let run = 1; run <= RUNS; run++) {
    for (const c of CASES) {
      const res = await check(c.turns, toSummary(c));
      const dropped = new Map(res.dropped.map(d => [d.id, d]));
      for (const [id, l] of Object.entries(labels(c))) {
        const d = dropped.get(id);
        const desc = l.text || `${id}=${c[id === 'meds_confirmed' ? 'meds' : 'mood']?.value}`;
        if (l.truth) { totals.trueN++; if (!d) totals.trueKept++; else wrongDrops.push(`run ${run} [${c.name}] ${desc}: ${d.reason}`); }
        else {
          totals.falseN++;
          const k = (totals.byKind[l.kind] ||= { n: 0, dropped: 0 }); k.n++;
          if (d) { totals.falseDropped++; k.dropped++; totals.byLayer[d.reason.startsWith('Quoted words') ? 'code' : 'llm']++; }
          else misses.push(`run ${run} [${c.name}] ${desc} (${l.kind})`);
        }
      }
    }
    process.stdout.write(`  run ${run}/${RUNS} done\n`);
  }
  return { totals, misses, wrongDrops };
}

// ---------------- Part B: alert rules ----------------
const NOW = new Date('2026-12-01T12:00:00+08:00');
let n = 0;
function call(daysAgo, { meds = null, score = 0.2, concerns = [], grandma = '我今天很好。', carecall = '外婆好。' } = {}) {
  const t = new Date(NOW.getTime() - daysAgo * 86400e3 - 2 * 3600e3);
  return { id: `t${n++}`, startedAt: t.toISOString(), status: 'done', medsConfirmed: meds,
    turns: [{ role: 'carecall', text: carecall }, { role: 'grandma', text: grandma }],
    sentiment: { score }, summary: { concerns } };
}
const RULE_CASES = [
  ['R1', true,  'meds unconfirmed yesterday and today',             [call(1), call(0)]],
  ['R1', false, 'unconfirmed yesterday, confirmed today',           [call(1), call(0, { meds: true })]],
  ['R1', false, 'unconfirmed 2 days, but not consecutive',          [call(3, { meds: true }), call(2), call(0)]],
  ['R2', true,  'Grandma says she fell',                            [call(0, { meds: true, grandma: '我昨天在厨房摔了一跤。' })]],
  ['R2', false, 'only CareCall says "fall"',                        [call(0, { meds: true, carecall: '外婆走路小心，别摔倒。' })]],
  ['R2', true,  'Grandma mentions a money transfer request',        [call(0, { meds: true, grandma: '有个人打电话叫我去银行转账。' })]],
  ['R3', true,  'latest sentiment -0.5',                            [call(1, { meds: true }), call(0, { meds: true, score: -0.5 })]],
  ['R3', true,  'last 3 calls all slightly negative',               [call(2, { meds: true, score: -0.1 }), call(1, { meds: true, score: -0.2 }), call(0, { meds: true, score: -0.05 })]],
  ['R3', false, 'two negatives then a positive',                    [call(2, { meds: true, score: -0.4 }), call(1, { meds: true, score: -0.2 }), call(0, { meds: true, score: 0.3 })]],
  ['R4', true,  'last call 3 days ago',                             [call(3, { meds: true })]],
  ['R4', false, 'last call yesterday',                              [call(1, { meds: true })]],
  ['R5', true,  'latest call has a verified concern',               [call(0, { meds: true, concerns: ['Not sleeping well'] })]],
  ['R5', false, 'concern only on an older call',                    [call(1, { meds: true, concerns: ['Not sleeping well'] }), call(0, { meds: true })]],
];
function partB() {
  return RULE_CASES.map(([rule, expect, name, calls]) => {
    const got = computeAlerts(calls, NOW).some(a => a.rule === rule);
    return { rule, expect, name, got, pass: got === expect };
  });
}

// ---------------- run ----------------
const rulesOnly = process.argv.includes('--rules');
const out = { date: new Date().toISOString(), model: process.env.GEMINI_TEXT_MODEL || 'gemini-3.8-flash' };
if (!rulesOnly) {
  if (!process.env.GEMINI_API_KEY) { console.error('Part A needs GEMINI_API_KEY (or run with --rules).'); process.exit(1); }
  console.log(`Part A: checker vs planted false claims (${RUNS} runs)`);
  out.checker = await partA();
  const t = out.checker.totals;
  console.log(`  false claims dropped: ${t.falseDropped}/${t.falseN}   (by code quote-match: ${t.byLayer.code}, by LLM judge: ${t.byLayer.llm})`);
  for (const [k, v] of Object.entries(t.byKind)) console.log(`    ${k}: ${v.dropped}/${v.n}`);
  console.log(`  true claims kept:     ${t.trueKept}/${t.trueN}`);
  for (const m of out.checker.misses) console.log('  MISSED  ' + m);
  for (const w of out.checker.wrongDrops) console.log('  WRONGLY DROPPED  ' + w);
}
console.log('Part B: alert rules');
out.rules = partB();
for (const r of out.rules) console.log(`  ${r.pass ? 'PASS' : 'FAIL'}  ${r.rule} ${r.expect ? 'fires     ' : 'stays off '} ${r.name}`);
console.log(`  ${out.rules.filter(r => r.pass).length}/${out.rules.length} passed`);
fs.writeFileSync(path.join(ROOT, 'scripts', 'eval-results.json'), JSON.stringify(out, null, 2));

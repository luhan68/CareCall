// Inserts 5 days of clearly-labelled SAMPLE calls (is_demo=1) so the trend chart and alert rules have data to show.
// Usage: npm run demo-data          (add)   |   npm run demo-data -- --clear   (remove)
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openDb, insertCall, updateCall, deleteDemo } from '../lib/db.js';
import { familyPrompt } from '../lib/pipeline.js';

const DATA = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'data');
openDb(DATA);
deleteDemo();
if (process.argv.includes('--clear')) { console.log('Removed sample calls.'); process.exit(0); }

const days = [
  { ago: 5, meds: true, mood: '开心', score: 0.6, topics: ['越剧'], mem: ['年轻时和小姐妹一起去看越剧《红楼梦》'], concerns: [],
    turns: [['carecall', '外婆好，我是小暖，是一个人工智能小助手。今天的降压药吃了吗？'], ['grandma', '吃了吃了，早饭以后就吃了。'], ['carecall', '真棒！您最近在听越剧吗？'], ['grandma', '听的呀，我年轻时候跟小姐妹一起去看《红楼梦》，排老长的队。']] },
  { ago: 4, meds: true, mood: '平静', score: 0.3, topics: ['红烧肉'], mem: [], concerns: [],
    turns: [['carecall', '外婆，今天药吃了吗？'], ['grandma', '吃过了。'], ['carecall', '今天中午吃的什么呀？'], ['grandma', '吃了点红烧肉，阿姨烧得没我好。']] },
  { ago: 3, meds: true, mood: '有点累', score: 0.1, topics: ['睡眠'], mem: [], concerns: ['说晚上睡得不太好'],
    turns: [['carecall', '外婆，今天的药吃了吗？'], ['grandma', '吃了。就是晚上睡得不太好。'], ['carecall', '睡不好是挺难受的，是什么时候醒的呀？'], ['grandma', '三四点钟就醒了。']] },
  { ago: 2, meds: null, mood: '有点低落', score: -0.2, topics: ['想念家人'], mem: [], concerns: ['说有点想外孙女'],
    turns: [['carecall', '外婆，今天过得怎么样？'], ['grandma', '一个人在家，有点想外孙女了。'], ['carecall', '您外孙女也很想您的。今天药吃了吗？'], ['grandma', '记不清了，好像还没有。']] },
  { ago: 1, meds: null, mood: '有点糊涂', score: -0.35, topics: ['忘事'], mem: [], concerns: ['想不起来药放在哪里'],
    turns: [['carecall', '外婆好，我是小暖。今天的药吃了吗？'], ['grandma', '药？我找不到药放在哪里了。'], ['carecall', '找不到药是会着急的。您先别慌，我跟家里人说一声，让他们帮您找找。'], ['grandma', '好的好的，麻烦你了。']] },
];

for (const d of days) {
  const start = new Date(Date.now() - d.ago * 86400e3);
  const id = 'demo-' + d.ago;
  const turns = d.turns.map(([role, text]) => ({ role, text }));
  insertCall({ id, startedAt: start.toISOString(), endedAt: new Date(start.getTime() + 6 * 60e3).toISOString(), model: 'sample', turns, isDemo: true });
  const summary = { meds_confirmed: d.meds, mood: d.mood, topics: d.topics, new_memories: d.mem, concerns: d.concerns };
  summary.family_prompt = familyPrompt(summary);
  const g = turns.filter(t => t.role === 'grandma').map(t => t.text);
  const evidence = [
    ...(d.meds !== null ? [{ id: 'meds_confirmed', field: 'meds_confirmed', text: '外婆确认已经吃药', quote: g[0] }] : []),
    { id: 'mood', field: 'mood', text: `外婆情绪：${d.mood}`, quote: g[g.length - 1] },
    ...d.concerns.map((t, i) => ({ id: `concerns.${i}`, field: 'concerns', text: t, quote: g[g.length - 1] })),
  ];
  updateCall(id, { status: 'done', summary: JSON.stringify(summary), evidence: JSON.stringify(evidence), dropped: '[]',
    meds_confirmed: d.meds === null ? null : (d.meds ? 1 : 0), mood: d.mood, sentiment_score: d.score, sentiment_magnitude: Math.abs(d.score) + 0.4 });
}
console.log(`Inserted ${days.length} sample calls (labelled 示例数据).`);

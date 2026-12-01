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

// turns: [role, Mandarin, English]
const days = [
  { ago: 5, meds: true, mood: 'happy', score: 0.6, topics: ['Yue opera'], mem: ['Queued for hours with friends to see the Yue opera "Dream of the Red Chamber" when she was young'], concerns: [],
    turns: [['carecall', '外婆好，我是小暖，是一个人工智能小助手。今天的降压药吃了吗？', 'Hi Grandma, I\'m Xiaonuan, an AI assistant. Did you take your blood-pressure pill today?'],
            ['grandma', '吃了吃了，早饭以后就吃了。', 'Yes, yes, I took it right after breakfast.'],
            ['carecall', '真棒！您最近在听越剧吗？', 'Wonderful! Have you been listening to Yue opera lately?'],
            ['grandma', '听的呀，我年轻时候跟小姐妹一起去看《红楼梦》，排老长的队。', 'I have! When I was young my girlfriends and I went to see "Dream of the Red Chamber". The line was so long.']] },
  { ago: 4, meds: true, mood: 'calm', score: 0.3, topics: ['Braised pork for lunch'], mem: [], concerns: [],
    turns: [['carecall', '外婆，今天药吃了吗？', 'Grandma, did you take your medicine today?'], ['grandma', '吃过了。', 'I did.'],
            ['carecall', '今天中午吃的什么呀？', 'What did you have for lunch?'], ['grandma', '吃了点红烧肉，阿姨烧得没我好。', 'Some braised pork. The helper doesn\'t cook it as well as I do.']] },
  { ago: 3, meds: true, mood: 'a bit tired', score: 0.1, topics: ['Sleep'], mem: [], concerns: ['Not sleeping well at night'],
    turns: [['carecall', '外婆，今天的药吃了吗？', 'Grandma, did you take your medicine today?'], ['grandma', '吃了。就是晚上睡得不太好。', 'Yes. I just haven\'t been sleeping well at night.'],
            ['carecall', '睡不好是挺难受的，是什么时候醒的呀？', 'That must be hard. What time do you wake up?'], ['grandma', '三四点钟就醒了。', 'Around three or four.']] },
  { ago: 2, meds: null, mood: 'a little down', score: -0.2, topics: ['Missing family'], mem: [], concerns: ['Says she misses her granddaughter'],
    turns: [['carecall', '外婆，今天过得怎么样？', 'Grandma, how was your day?'], ['grandma', '一个人在家，有点想外孙女了。', 'I\'m home alone. I miss my granddaughter a bit.'],
            ['carecall', '您外孙女也很想您的。今天药吃了吗？', 'She misses you too. Did you take your medicine today?'], ['grandma', '记不清了，好像还没有。', 'I can\'t remember. I don\'t think so yet.']] },
  { ago: 1, meds: null, mood: 'confused', score: -0.35, topics: ['Misplaced medicine'], mem: [], concerns: ['Could not find where her medicine is'],
    turns: [['carecall', '外婆好，我是小暖。今天的药吃了吗？', 'Hi Grandma, it\'s Xiaonuan. Did you take your medicine today?'], ['grandma', '药？我找不到药放在哪里了。', 'Medicine? I can\'t find where I put it.'],
            ['carecall', '找不到药是会着急的。您先别慌，我跟家里人说一声，让他们帮您找找。', 'That\'s stressful. Don\'t worry, I\'ll let the family know so they can help you find it.'], ['grandma', '好的好的，麻烦你了。', 'Okay, okay, thank you.']] },
];

for (const d of days) {
  const start = new Date(Date.now() - d.ago * 86400e3);
  const id = 'demo-' + d.ago;
  const turns = d.turns.map(([role, text]) => ({ role, text }));
  insertCall({ id, startedAt: start.toISOString(), endedAt: new Date(start.getTime() + 6 * 60e3).toISOString(), model: 'sample', turns, isDemo: true });
  const summary = { meds_confirmed: d.meds, mood: d.mood, topics: d.topics, new_memories: d.mem, concerns: d.concerns };
  summary.family_prompt = familyPrompt(summary);
  const g = d.turns.filter(t => t[0] === 'grandma');
  const first = g[0], last = g[g.length - 1];
  const evidence = [
    ...(d.meds !== null ? [{ id: 'meds_confirmed', field: 'meds_confirmed', text: 'Grandma confirmed she took her medicine', quote: first[1], quote_en: first[2] }] : []),
    { id: 'mood', field: 'mood', text: `Grandma's mood: ${d.mood}`, quote: last[1], quote_en: last[2] },
    ...d.topics.map((t, i) => ({ id: `topics.${i}`, field: 'topics', text: t, quote: last[1], quote_en: last[2] })),
    ...d.mem.map((t, i) => ({ id: `new_memories.${i}`, field: 'new_memories', text: t, quote: last[1], quote_en: last[2] })),
    ...d.concerns.map((t, i) => ({ id: `concerns.${i}`, field: 'concerns', text: t, quote: last[1], quote_en: last[2] })),
  ];
  updateCall(id, { status: 'done', summary: JSON.stringify(summary), evidence: JSON.stringify(evidence), dropped: '[]',
    translation: JSON.stringify(d.turns.map(t => t[2])),
    meds_confirmed: d.meds === null ? null : (d.meds ? 1 : 0), mood: d.mood, sentiment_score: d.score, sentiment_magnitude: Math.abs(d.score) + 0.4 });
}
console.log(`Inserted ${days.length} sample calls (labelled "sample data").`);

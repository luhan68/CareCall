// Lists Gemini models that support the Live API (bidiGenerateContent). Never prints the key.
import path from 'node:path';
import { fileURLToPath } from 'node:url';
try { process.loadEnvFile(path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '.env')); } catch {}
const key = process.env.GEMINI_API_KEY;
if (!key) { console.error('GEMINI_API_KEY 没有设置（检查 .env）'); process.exit(1); }
let url = 'https://generativelanguage.googleapis.com/v1beta/models?pageSize=1000';
const r = await fetch(url, { headers: { 'x-goog-api-key': key } });
if (!r.ok) { console.error('请求失败:', r.status, (await r.text()).slice(0, 300)); process.exit(1); }
const { models = [] } = await r.json();
const live = models.filter(m => (m.supportedGenerationMethods || []).includes('bidiGenerateContent'));
console.log('支持 Live API 的模型（把其中一个填进 .env 的 GEMINI_LIVE_MODEL，去掉 models/ 前缀）:');
for (const m of live) console.log('  ' + m.name.replace('models/', ''));

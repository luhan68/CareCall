// Step 4: SQLite storage (Node's built-in node:sqlite, no native deps).
import { DatabaseSync } from 'node:sqlite';
import path from 'node:path';

let db;
export function openDb(dataDir) {
  db = new DatabaseSync(path.join(dataDir, 'carecall.db'));
  db.exec(`CREATE TABLE IF NOT EXISTS calls (
    id TEXT PRIMARY KEY,
    started_at TEXT NOT NULL,
    ended_at TEXT NOT NULL,
    model TEXT,
    transcript TEXT NOT NULL,          -- JSON [{role,text}]
    status TEXT NOT NULL DEFAULT 'pending', -- pending | processing | done | error
    error TEXT,
    raw_summary TEXT,                  -- summarizer output (before checking)
    summary TEXT,                      -- checked summary JSON
    evidence TEXT,                     -- kept claims + quotes
    dropped TEXT,                      -- claims removed by checker
    meds_confirmed INTEGER,            -- 1 / 0 / NULL(unknown)
    mood TEXT,
    sentiment_score REAL,
    sentiment_magnitude REAL,
    sentiment_error TEXT,
    is_demo INTEGER NOT NULL DEFAULT 0
  )`);
  const cols = db.prepare('PRAGMA table_info(calls)').all().map(c => c.name);
  if (!cols.includes('translation')) db.exec('ALTER TABLE calls ADD COLUMN translation TEXT'); // JSON [english per turn]
  return db;
}

export function insertCall(c) {
  db.prepare(`INSERT OR IGNORE INTO calls (id, started_at, ended_at, model, transcript, is_demo) VALUES (?,?,?,?,?,?)`)
    .run(c.id, c.startedAt, c.endedAt, c.model || null, JSON.stringify(c.turns), c.isDemo ? 1 : 0);
}

export function updateCall(id, fields) {
  const keys = Object.keys(fields);
  db.prepare(`UPDATE calls SET ${keys.map(k => `${k} = ?`).join(', ')} WHERE id = ?`)
    .run(...keys.map(k => fields[k]), id);
}

const J = (s) => (s ? JSON.parse(s) : null);
function hydrate(r) {
  return {
    id: r.id, startedAt: r.started_at, endedAt: r.ended_at, model: r.model, status: r.status, error: r.error,
    turns: J(r.transcript) || [], translation: J(r.translation) || [], summary: J(r.summary), evidence: J(r.evidence) || [], dropped: J(r.dropped) || [],
    medsConfirmed: r.meds_confirmed === null ? null : !!r.meds_confirmed, mood: r.mood,
    sentiment: { score: r.sentiment_score, magnitude: r.sentiment_magnitude, error: r.sentiment_error },
    isDemo: !!r.is_demo,
  };
}

export const getCall = (id) => { const r = db.prepare('SELECT * FROM calls WHERE id = ?').get(id); return r && hydrate(r); };
export const listCalls = () => db.prepare('SELECT * FROM calls ORDER BY started_at ASC').all().map(hydrate);
export const pendingIds = () => db.prepare(`SELECT id FROM calls WHERE is_demo = 0 AND (status IN ('pending','processing','error') OR translation IS NULL)`).all().map(r => r.id);
export const hasCall = (id) => !!db.prepare('SELECT 1 FROM calls WHERE id = ?').get(id);
export const deleteDemo = () => db.prepare('DELETE FROM calls WHERE is_demo = 1').run();

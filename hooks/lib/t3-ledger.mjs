// Sổ cục bộ dùng chung cho các tiến trình Flow. Không lưu prompt, email, nội dung trả lời hay đường dẫn dự án.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createHash, randomUUID } from 'node:crypto'
import { normModel } from './t3.mjs'

const DAY = 86400000
const hash = value => createHash('sha256').update(value).digest('hex')
export const ledgerFile = (home = os.homedir()) => path.join(home, '.claude', 'cache', 't3-flow.sqlite')

export function transaction(fn, { home, now = Date.now(), background = false } = {}) {
  const sqlite = process.getBuiltinModule?.('node:sqlite')
  if (!sqlite) throw new Error('Sổ điều phối cần Node có node:sqlite.')
  const file = ledgerFile(home)
  fs.mkdirSync(path.dirname(file), { recursive: true })
  const db = new sqlite.DatabaseSync(file)
  try {
    db.exec(`PRAGMA busy_timeout=${background ? 50 : 3000};
      BEGIN IMMEDIATE;
      CREATE TABLE IF NOT EXISTS samples (
        account TEXT, bucket TEXT, reset INTEGER, at INTEGER, remaining REAL,
        PRIMARY KEY(account,bucket,reset,at));
      CREATE TABLE IF NOT EXISTS work (
        id TEXT PRIMARY KEY, job TEXT, at INTEGER, role TEXT, lane INTEGER, mode TEXT,
        account TEXT, model TEXT, proposedAccount TEXT, proposedModel TEXT,
        state TEXT, thread TEXT UNIQUE, actualAccount TEXT, actualModel TEXT, finished INTEGER);
      CREATE UNIQUE INDEX IF NOT EXISTS busy_job_v2 ON work(job) WHERE state IN ('held','sent','running');
      CREATE TABLE IF NOT EXISTS rationale (
        id TEXT PRIMARY KEY, selected TEXT, proposal TEXT);
      CREATE INDEX IF NOT EXISTS by_time ON work(at);`)
    db.prepare('DELETE FROM samples WHERE at < ?').run(now - 2 * DAY)
    db.prepare("DELETE FROM work WHERE at < ? AND state NOT IN ('held','sent','running')").run(now - 30 * DAY)
    db.exec('DELETE FROM rationale WHERE id NOT IN (SELECT id FROM work)')
    const result = fn(db)
    db.exec('COMMIT')
    return result
  } finally { db.close() } // đóng giao dịch chưa COMMIT sẽ rollback
}

export function sample(db, budgets, now) {
  const add = db.prepare('INSERT OR IGNORE INTO samples VALUES (?,?,?,?,?)')
  for (const [account, b] of budgets) {
    for (const w of b.windows) if (w.valid && w.kind === 'weekly') add.run(account, w.id, w.reset, w.at ?? b.at, w.left)
  }
  const previous = new Map()
  for (const row of db.prepare('SELECT account,bucket,reset,max(remaining) AS n FROM samples WHERE at>=? AND at<=? GROUP BY account,bucket,reset HAVING count(*)>1').all(now - DAY, now)) {
    if (!previous.has(row.account)) previous.set(row.account, new Map())
    previous.get(row.account).set(row.bucket + ':' + row.reset, row.n)
  }
  return previous
}

export function reservations(db, now, trial = false) {
  const busy = new Map()
  // Chỉ giữ ngân sách tạm 5 phút khi chưa có task. Mã việc vẫn chặn giao trùng cho tới khi kiểm tra đã dừng.
  const rows = db.prepare("SELECT account,proposedAccount FROM work WHERE (state IN ('sent','running') AND at>?) OR (state='held' AND at>?)").all(now - DAY / 4, now - 300000)
  for (const r of rows) {
    const id = trial ? r.proposedAccount ?? r.account : r.account
    busy.set(id, (busy.get(id) ?? 0) + 1)
  }
  return busy
}

export function logChoice(db, { now, role, lane, mode, key, chosen, proposed, selectedUsage, proposedUsage }) {
  if (!chosen) return null
  const job = key ? hash(key) : null
  if (job) {
    const previous = db.prepare("SELECT id FROM work WHERE job=? AND state IN ('held','sent','running')").get(job)
    if (previous) throw new Error('Việc đã giữ chỗ: ' + previous.id + '. Kiểm tra tác vụ cũ, dùng ket-qua khi đã dừng rồi mới giao lại.')
  }
  const id = randomUUID()
  db.prepare('INSERT INTO work(id,job,at,role,lane,mode,account,model,proposedAccount,proposedModel,state) VALUES(?,?,?,?,?,?,?,?,?,?,?)')
    .run(id, job, now, role, lane, mode, chosen.providerInstanceId, normModel(chosen.model),
      proposed?.providerInstanceId ?? null, normModel(proposed?.model), job ? 'held' : 'preview')
  if (job) db.prepare('INSERT INTO rationale VALUES(?,?,?)').run(id, JSON.stringify(selectedUsage ?? null), JSON.stringify(proposedUsage ?? null))
  return id
}

export function attachTask(db, id, task) {
  if (!/^(node|thread):delegated-task:[\w:%.-]+$/.test(task ?? '') || task.length > 1024) throw new Error('Cần taskId hoặc childThreadId của T3.')
  const thread = task.replace(/^node:/, 'thread:')
  const change = db.prepare("UPDATE work SET state='sent',thread=? WHERE id=? AND state='held'").run(thread, id)
  if (!change.changes) throw new Error('Mã việc không ở trạng thái giữ chỗ.')
}

// Chỉ đọc dữ liệu vận hành. Không lấy lời nhắn, tiêu đề, tool input hay nội dung trả lời.
export function observeTask(thread, home = os.homedir()) {
  if (!thread) return null
  let db
  try {
    db = new (process.getBuiltinModule('node:sqlite').DatabaseSync)(path.join(home, '.t3','userdata','statev2.sqlite'), { readOnly: true })
    const run = db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='orchestration_v2_projection_runs'").get()
      ? db.prepare('SELECT status, requested_at FROM orchestration_v2_projection_runs WHERE thread_id=? ORDER BY requested_at DESC LIMIT 1').get(thread)
      : null
    const turn = db.prepare(`SELECT p.provider_instance_id AS account, json_extract(t.payload_json,'$.model') AS model, t.status
      FROM orchestration_v2_projection_provider_turns t JOIN orchestration_v2_projection_provider_threads p USING(provider_thread_id)
      WHERE t.thread_id=? AND (? IS NULL OR t.started_at>=?) ORDER BY t.started_at DESC LIMIT 1`).get(thread, run?.requested_at ?? null, run?.requested_at ?? null)
    if (!turn) return run ? { status: run.status, started: false } : null
    return { ...turn, started: true, status: run?.status ?? turn.status }
  } catch { return null } finally { db?.close() }
}

export function finishTask(db, id, result, now, home) {
  const row = db.prepare("SELECT * FROM work WHERE id=? AND state IN ('held','sent','running')").get(id)
  if (!row || !['dat','loi','huy'].includes(result)) throw new Error('Cần mã việc còn hiệu lực và kết quả dat, loi hoặc huy.')
  if (row.state === 'held' && result !== 'huy') throw new Error('Chưa gắn taskId. Chỉ hủy nếu chưa giao.')
  const actual = observeTask(row.thread, home)
  if (actual && !['completed','failed','interrupted','cancelled'].includes(actual.status)) throw new Error('Tác vụ T3 chưa dừng.')
  if (result === 'dat' && (!actual?.started || actual.status !== 'completed')) throw new Error('Chưa có bằng chứng worker T3 hoàn thành thành công.')
  const model = normModel(actual?.model)
  db.prepare('UPDATE work SET state=?,finished=?,actualAccount=?,actualModel=? WHERE id=?')
    .run(result, now, actual?.account ?? null, model, id)
  return { id, result, verifiedTarget: actual?.account && model ? actual.account === row.account && model === normModel(row.model) : null }
}

export function report(db, now, home) {
  const since = now - 7 * DAY
  const groups = db.prepare(`SELECT role,mode,account,model,proposedAccount,proposedModel,
    count(*) decisions, sum(state='preview') previews, sum(state='dat') passed, sum(state='loi') failed, sum(state='huy') cancelled,
    sum(actualAccount IS NOT NULL AND actualModel IS NOT NULL) measured,
    sum(CASE WHEN actualAccount IS NOT NULL AND actualModel IS NOT NULL AND (actualAccount<>account OR actualModel<>model) THEN 1 ELSE 0 END) mismatches
    FROM work WHERE at>=? GROUP BY role,mode,account,model,proposedAccount,proposedModel ORDER BY decisions DESC`).all(since)
  const pending = db.prepare("SELECT id,role,lane,state,at,account,model,thread FROM work WHERE state IN ('held','sent','running') ORDER BY at").all()
  for (const row of pending) {
    const actual = observeTask(row.thread, home)
    delete row.thread
    if (row.state !== 'held') row.state = actual?.started ? 'running' : 'sent'
    if (['completed','failed','interrupted','cancelled'].includes(actual?.status)) row.state = 'needs-review'
    row.needsCheck = row.state === 'needs-review' || now - row.at >= (row.state === 'running' ? DAY / 4 : 300000)
  }
  const recent = db.prepare(`SELECT w.id, role, mode, at, finished, state, account, model, actualAccount, actualModel,
    proposedAccount, proposedModel, selected, proposal FROM work w JOIN rationale r USING(id)
    WHERE at>=? ORDER BY at DESC LIMIT 20`).all(since)
  return { since: new Date(since).toISOString(), groups, pending,
    recent: recent.map(r => ({ ...r, state: pending.find(p => p.id === r.id)?.state ?? r.state,
      selected: JSON.parse(r.selected), proposal: JSON.parse(r.proposal) })) }
}

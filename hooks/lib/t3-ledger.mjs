// Sổ cục bộ dùng chung cho các tiến trình Flow. Không lưu prompt, email, nội dung trả lời hay đường dẫn dự án.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createHash, randomUUID } from 'node:crypto'
import { normModel } from './t3.mjs'
import { observeTask, checkTarget, stopped, pendingEvidence } from './t3-execution.mjs'
export { observeTask }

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
      CREATE TABLE IF NOT EXISTS dispatch_meta (
        id TEXT PRIMARY KEY, parent TEXT, candidates TEXT, alerted INTEGER);
      CREATE INDEX IF NOT EXISTS by_time ON work(at);`)
    db.prepare('DELETE FROM samples WHERE at < ?').run(now - 2 * DAY)
    db.prepare("DELETE FROM work WHERE at < ? AND state NOT IN ('held','sent','running')").run(now - 30 * DAY)
    db.exec('DELETE FROM rationale WHERE id NOT IN (SELECT id FROM work); DELETE FROM dispatch_meta WHERE id NOT IN (SELECT id FROM work)')
    const result = fn(db)
    db.exec('COMMIT')
    return result
  } finally { db.close() } // đóng giao dịch chưa COMMIT sẽ rollback
}

export function sample(db, budgets, now) {
  const add = db.prepare('INSERT OR IGNORE INTO samples VALUES (?,?,?,?,?)')
  for (const [account, b] of budgets) {
    for (const w of b.windows) if (w.valid && ['weekly','session'].includes(w.kind)) add.run(account, w.id, w.reset, w.at ?? b.at, w.left)
  }
  const previous = new Map()
  for (const row of db.prepare('SELECT account,bucket,reset,max(remaining) AS n FROM samples WHERE at>=? AND at<=? GROUP BY account,bucket,reset HAVING count(*)>1').all(now - DAY, now)) {
    if (!previous.has(row.account)) previous.set(row.account, new Map())
    previous.get(row.account).set(row.bucket + ':' + row.reset, row.n)
  }
  const prior = db.prepare(`SELECT at,remaining AS "left" FROM samples WHERE account=? AND bucket=?
    AND abs(reset-?)<=60000 AND at BETWEEN ? AND ? ORDER BY at LIMIT 1`)
  for (const [account,b] of budgets) for (const w of b.windows) {
    if (!w.valid || w.kind !== 'session' || w.trend) continue
    const first = prior.get(account,w.id,w.reset,now-900000,(w.at ?? b.at)-60000)
    if (!first) continue
    if (!previous.has(account)) previous.set(account,new Map())
    previous.get(account).set('session:'+w.id,first)
  }
  return previous
}

export function reservations(db, now, live = new Map(), ended = new Set()) {
  const busy = new Map()
  // Chỉ giữ ngân sách tạm 5 phút khi chưa có task. Mã việc vẫn chặn giao trùng cho tới khi kiểm tra đã dừng.
  // Đề xuất chỉ để so sánh, không chiếm chỗ trên tài khoản chưa được giao việc.
  const rows = db.prepare("SELECT coalesce(actualAccount,account) account,thread FROM work WHERE (state IN ('sent','running') AND at>?) OR (state='held' AND at>?)").all(now - DAY / 4, now - 300000)
  const count = account => busy.set(account, (busy.get(account) ?? 0) + 1)
  for (const account of live.values()) count(account)
  for (const { account,thread } of rows) if (!thread || (!live.has(thread) && !ended.has(thread))) count(account)
  return busy
}

export function logChoice(db, { now, role, lane, mode, key, chosen, proposed, selectedUsage, proposedUsage, candidates, parent = process.env.T3CODE_THREAD_ID }) {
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
  if (job) db.prepare('INSERT INTO dispatch_meta VALUES(?,?,?,NULL)').run(id,parent ?? null,JSON.stringify(candidates ?? []))
  return id
}

export function attachTask(db, id, task, home) {
  if (!/^(node|thread):delegated-task:[\w:%.-]+$/.test(task ?? '') || task.length > 1024) throw new Error('Cần taskId hoặc childThreadId của T3.')
  const thread = task.replace(/^node:/, 'thread:')
  const row = db.prepare('SELECT * FROM work WHERE id=?').get(id)
  if (!row || (row.state !== 'held' && !(row.thread === thread && ['sent','running'].includes(row.state)))) {
    throw new Error('Mã việc không ở trạng thái giữ chỗ.')
  }
  const tagged = thread.match(/%3Adelegate-task%3A([a-f0-9-]{36})$/i)?.[1]
  if (tagged && tagged !== id && db.prepare('SELECT 1 FROM work WHERE id=?').get(tagged)) throw new Error('Task thuộc mã việc Flow khác.')
  const actual = observeTask(thread, home)
  saveEvidence(db,row,thread,actual)
  return { id, linked:true, started:actual?.started ?? false, ...checkTarget(row,actual) }
}

function saveEvidence(db,row,thread,actual) {
  const state = actual?.started && !stopped(actual.status) ? 'running' : 'sent'
  const account = actual?.account ?? row.actualAccount
  const model = normModel(actual?.model) ?? row.actualModel
  if (row.thread !== thread || row.state !== state || account !== row.actualAccount || model !== row.actualModel) {
    db.prepare('UPDATE work SET thread=?,state=?,actualAccount=?,actualModel=? WHERE id=?')
      .run(thread,state,account,model,row.id)
  }
}

export function reconcile(db, now, home, notifyParent = null) {
  const rows = db.prepare(`SELECT w.*,m.parent,m.alerted FROM work w LEFT JOIN dispatch_meta m USING(id)
    WHERE (w.state IN ('sent','running') AND w.at>?) OR (w.state='held' AND w.at>? AND m.parent IS NOT NULL)`).all(now-DAY/4,now-300000)
  const ended = new Set(), warnings = []
  for (const {row,thread,actual} of pendingEvidence(home,rows)) {
    if (!row.thread && db.prepare('SELECT 1 FROM work WHERE thread=?').get(thread)) continue
    saveEvidence(db,row,thread,actual)
    if (stopped(actual?.status)) ended.add(thread)
    if (notifyParent && row.parent === notifyParent && !row.alerted && checkTarget(row,actual).mismatch) {
      warnings.push(row.id)
      db.prepare('UPDATE dispatch_meta SET alerted=? WHERE id=?').run(now,row.id)
    }
  }
  return { ended,warnings }
}

// Dùng sự kiện sẵn có của phiên. Không hẹn giờ hay gọi AI.
export function deliveryNotice(parent, { home = os.homedir(), now = Date.now() } = {}) {
  if (!parent || !fs.existsSync(ledgerFile(home))) return null
  const marker = path.join(home,'.claude','cache','t3-delivery-'+hash(parent))
  const last = fs.statSync(marker,{throwIfNoEntry:false})?.mtimeMs
  if (last <= now && now-last < 15000) return null
  const {warnings} = transaction(db => reconcile(db,now,home,parent), { home,now,background:true })
  fs.closeSync(fs.openSync(marker,'a'))
  fs.utimesSync(marker,new Date(now),new Date(now))
  return warnings.length ? 'Flow phát hiện đích T3 khác lúc giao: '+warnings.join(', ')+'. Kiểm tra bao-cao và chỉ định user, không giao trùng.' : null
}

export function finishTask(db, id, result, now, home) {
  const row = db.prepare("SELECT * FROM work WHERE id=? AND state IN ('held','sent','running')").get(id)
  if (!row || !['dat','loi','huy'].includes(result)) throw new Error('Cần mã việc còn hiệu lực và kết quả dat, loi hoặc huy.')
  if (row.state === 'held' && result !== 'huy') throw new Error('Chưa gắn taskId. Chỉ hủy nếu chưa giao.')
  const actual = observeTask(row.thread, home)
  if (actual && !['completed','failed','interrupted','cancelled'].includes(actual.status)) throw new Error('Tác vụ T3 chưa dừng.')
  if (result === 'dat' && (!actual?.started || actual.status !== 'completed')) throw new Error('Chưa có bằng chứng worker T3 hoàn thành thành công.')
  const model = normModel(actual?.model)
  const check = checkTarget(row,actual)
  if (result === 'dat' && check.mismatch) result = 'lech'
  db.prepare('UPDATE work SET state=?,finished=?,actualAccount=?,actualModel=? WHERE id=?')
    .run(result, now, actual?.account ?? null, model, id)
  return { id, result, ...check }
}

export function report(db, now, home) {
  reconcile(db,now,home)
  const since = now - 7 * DAY
  const groups = db.prepare(`SELECT role,mode,account,model,proposedAccount,proposedModel,
    count(*) decisions, sum(state='preview') previews, sum(state='dat') passed, sum(state='loi') failed, sum(state='huy') cancelled,
    sum(actualAccount IS NOT NULL AND actualModel IS NOT NULL) measured,
    sum(CASE WHEN actualAccount IS NOT NULL AND actualModel IS NOT NULL AND (actualAccount<>account OR actualModel<>model) THEN 1 ELSE 0 END) mismatches
    FROM work WHERE at>=? GROUP BY role,mode,account,model,proposedAccount,proposedModel ORDER BY decisions DESC`).all(since)
  const pending = db.prepare("SELECT id,role,lane,state,at,account,model,thread FROM work WHERE state IN ('held','sent','running') ORDER BY at").all()
  for (const row of pending) {
    const actual = observeTask(row.thread, home)
    Object.assign(row,checkTarget(row,actual))
    delete row.thread
    if (row.state !== 'held') row.state = actual?.started ? 'running' : 'sent'
    if (['completed','failed','interrupted','cancelled'].includes(actual?.status)) row.state = 'needs-review'
    row.needsCheck = !!row.mismatch || row.state === 'needs-review' || now - row.at >= (row.state === 'running' ? DAY / 4 : 300000)
  }
  const recent = db.prepare(`SELECT w.id, role, mode, at, finished, state, account, model, actualAccount, actualModel,
    proposedAccount, proposedModel, selected, proposal, candidates FROM work w JOIN rationale r USING(id) LEFT JOIN dispatch_meta USING(id)
    WHERE at>=? ORDER BY at DESC LIMIT 20`).all(since)
  return { since: new Date(since).toISOString(), groups, pending,
    recent: recent.map(r => ({ ...r, state: pending.find(p => p.id === r.id)?.state ?? r.state,
      selected: JSON.parse(r.selected), proposal: JSON.parse(r.proposal), candidates:JSON.parse(r.candidates ?? '[]') })) }
}

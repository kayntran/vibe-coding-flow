import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { transaction } from './t3-ledger.mjs'
import { readState, writeJsonAtomic } from './codex-accounts.mjs'
import { keyOf, seenDir, KIT_ROOT } from './kit-seen.mjs'
import { defaultMode } from './t3-economy.mjs'
import { readMonitor } from './t3-monitor.mjs'

const active = new Set(['queued', 'preparing', 'starting', 'running', 'waiting'])
const day = 86400000
const hash = s => createHash('sha256').update(s).digest('hex')

// Phiên nhập có createdBy=system, chỉ nhận khi người dùng đã thật sự gửi việc trong T3.
// Không lấy giờ nhập lịch sử làm ngày bắt đầu làm việc. Chỉ đọc trường nguồn và thời điểm.
const importedSQL = `SELECT m.created_at FROM orchestration_v2_projection_messages m
  WHERE m.thread_id=? AND m.role='user'
    AND json_extract(m.payload_json,'$.createdBy')='user'
    AND json_extract(m.payload_json,'$.creationSource') IN ('web','mobile')
  ORDER BY m.created_at LIMIT 1`

const rootsSQL = `SELECT t.project_id projectId,t.thread_id threadId,r.status,
  t.created_at created, json_extract(t.payload_json,'$.createdBy') creator,
  json_extract(pt.payload_json,'$.nativeThreadRef.nativeId') nativeId
  FROM orchestration_v2_projection_threads t
  LEFT JOIN orchestration_v2_projection_runs r ON r.run_id=(
    SELECT run_id FROM orchestration_v2_projection_runs WHERE thread_id=t.thread_id ORDER BY ordinal DESC LIMIT 1)
  LEFT JOIN orchestration_v2_projection_provider_threads pt ON pt.provider_thread_id=t.active_provider_thread_id
  WHERE t.deleted_at IS NULL AND t.archived_at IS NULL AND t.thread_id NOT LIKE 'thread:delegated-task:%'
    AND (json_extract(t.payload_json,'$.createdBy') IN ('user','agent')
      OR (t.thread_id LIKE 'import:%' AND json_extract(t.payload_json,'$.createdBy')='system' AND r.run_id IS NOT NULL))
    AND coalesce(json_extract(t.payload_json,'$.lineage.relationshipToParent'),'') <> 'subagent'`

function readRoots(db) {
  const roots = db.prepare(rootsSQL).all()
  if (!roots.some(r => r.creator === 'system')) return roots
  const hasMessages = db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='orchestration_v2_projection_messages'").get()
  const firstUser = hasMessages && db.prepare(importedSQL)
  return roots.filter(r => {
    if (r.creator !== 'system') return true
    const date = firstUser?.get(r.threadId)?.created_at
    if (!Number.isFinite(Date.parse(date))) return false
    r.created = date
    return true
  })
}

const workersSQL = `SELECT t.project_id projectId,t.thread_id threadId,r.status
  FROM orchestration_v2_projection_threads t
  JOIN orchestration_v2_projection_runs r ON r.run_id=(
    SELECT run_id FROM orchestration_v2_projection_runs WHERE thread_id=t.thread_id ORDER BY ordinal LIMIT 1)
  WHERE t.thread_id LIKE 'thread:delegated-task:%' AND r.requested_at>=? AND r.requested_at<=?`

function snapshot(home, since, now) {
  const sqlite = process.getBuiltinModule?.('node:sqlite')
  if (!sqlite) throw new Error('Cần Node hỗ trợ node:sqlite')
  const db = new sqlite.DatabaseSync(path.join(home, '.t3', 'userdata', 'statev2.sqlite'), { readOnly: true })
  try {
    db.exec('PRAGMA busy_timeout=100; PRAGMA query_only=ON; BEGIN')
    const projects = db.prepare('SELECT project_id projectId, title, workspace_root folder FROM projection_projects WHERE archived_at IS NULL AND deleted_at IS NULL')
      .all().filter(p => !p.folder || path.resolve(p.folder) !== path.resolve(home, '.t3', 'scratch'))
    const out = { projects, roots: readRoots(db), workers: [], errors: [] }
    if (since != null) {
      const range = [new Date(since).toISOString(), new Date(now).toISOString()]
      out.workers = db.prepare(workersSQL).all(...range)
      if (db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='orchestration_v2_projection_turn_items'").get()) {
        out.errors = db.prepare(`SELECT t.project_id projectId, CASE
          WHEN json_extract(i.payload_json,'$.failure.code')='VALIDATION_REQUIRED' THEN 'verification'
          ELSE json_extract(i.payload_json,'$.failure.class') END kind, count(*) n
          FROM orchestration_v2_projection_turn_items i
          JOIN orchestration_v2_projection_threads t ON t.thread_id=i.thread_id
          WHERE i.type='error' AND i.status='failed' AND i.updated_at BETWEEN ? AND ? GROUP BY 1,2`).all(...range)
      }
    }
    return out
  } finally { db.close() }
}

export function chooseCoordinator(roots, previous) {
  const live = roots.filter(r => active.has(r.status))
  const lead = roots.find(r => r.threadId === previous) ??
    [...roots].sort((a,b) => a.created.localeCompare(b.created) || a.threadId.localeCompare(b.threadId))[0]
  return { threadId: lead?.threadId ?? null, state: !lead ? 'missing' : active.has(lead.status) ? 'active' : 'idle', activeRoots: live.length }
}

function skillMark(nativeId, home, root) {
  const key = keyOf(nativeId)
  if (!key) return 'unknown'
  const rel = 'skills/flow-t3/SKILL.md'
  const entry = readState(path.join(seenDir(home), key + '.json')).snap?.[rel]
  const stat = fs.statSync(path.join(root, rel), { throwIfNoEntry: false })
  if (!stat || !entry) return 'unknown'
  return entry === stat.size + ':' + Math.trunc(stat.mtimeMs) ? 'current' : 'older'
}

function store(db, data, { now, home, root, audit, transfer }) {
  db.exec(`CREATE TABLE IF NOT EXISTS project_coordinators(
    project_id TEXT PRIMARY KEY, thread_id TEXT, state TEXT NOT NULL, active_roots INTEGER NOT NULL, updated_at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS coordinator_events(
      project_id TEXT, previous_id TEXT, thread_id TEXT, reason TEXT, at INTEGER)`)
  const prior = new Map(db.prepare('SELECT * FROM project_coordinators').all().map(r => [r.project_id, r]))
  const recorded = new Set(db.prepare('SELECT DISTINCT project_id FROM coordinator_events').all().map(r => r.project_id))
  const manual = new Set(db.prepare("SELECT DISTINCT project_id FROM coordinator_events WHERE reason='transfer'").all().map(r => r.project_id))
  const record = db.prepare('INSERT INTO coordinator_events VALUES (?,?,?,?,?)')
  let selected
  if (transfer) {
    const source = data.roots.find(r => r.threadId === transfer.from)
    selected = data.roots.find(r => r.threadId === transfer.to)
    if (!source || !selected || source.projectId !== selected.projectId || !data.projects.some(p => p.projectId === source.projectId)) {
      throw new Error('Chỉ chuyển giữa hai phiên chính còn mở của cùng dự án T3.')
    }
    if (transfer.expected && (source.projectId !== transfer.expected.projectId ||
        (prior.get(source.projectId)?.thread_id ?? '') !== transfer.expected.threadId)) {
      throw new Error('Điều phối đã thay đổi. Hãy xem lại dự án.')
    }
  }
  const put = db.prepare(`INSERT INTO project_coordinators VALUES(?,?,?,?,?) ON CONFLICT(project_id) DO UPDATE SET
    thread_id=excluded.thread_id,state=excluded.state,active_roots=excluded.active_roots,updated_at=excluded.updated_at
    WHERE excluded.updated_at >= updated_at`)
  const routes = audit ? new Map(db.prepare('SELECT thread,role,mode,state,account,model,actualAccount,actualModel FROM work WHERE thread IS NOT NULL')
    .all().map(r => [r.thread, r])) : null
  const projects = []
  for (const project of data.projects) {
    const id = project.projectId
    const roots = data.roots.filter(r => r.projectId === id)
    const old = prior.get(id)
    const explicit = selected?.projectId === id
    if (old?.updated_at > now) throw new Error('Sổ vừa được cập nhật, hãy đọc lại trước khi đổi điều phối.')
    // Khi tiếp quản dự án đã có phiên đang làm, giữ người đang điều phối. Sau đó chỉ chuyển khi được yêu cầu hoặc phiên đã đóng.
    const keep = recorded.has(id) || old?.state === 'active' ? old?.thread_id : null
    const incumbent = roots.find(r => r.threadId === keep)
    const repair = incumbent && !manual.has(id) && !active.has(incumbent.status) &&
      roots.some(r => r.creator === 'system' && r.created < incumbent.created)
    const lead = chooseCoordinator(roots, explicit ? selected.threadId : repair ? null : keep)
    if (explicit || !recorded.has(id) || old?.thread_id !== lead.threadId) {
      record.run(id, old?.thread_id ?? null, lead.threadId, explicit ? 'transfer' : !lead.threadId ? 'missing' : repair ? 'import-fixed' : keep ? 'replaced' : 'first', now)
    }
    put.run(id, lead.threadId, lead.state, lead.activeRoots, now)
    prior.delete(id)
    const workers = { total:0, linked:0, unlinked:0, confirmed:0, mismatch:0, otherMode:0, failed:0, interrupted:0 }
    const errors = {}
    for (const error of data.errors) if (error.projectId === id) {
      const kind = ['verification','authentication_error','permission_error','usage_limit','provider_error','validation_error'].includes(error.kind)
        ? error.kind : 'other'
      errors[kind] = (errors[kind] ?? 0) + error.n
    }
    if (audit) for (const item of data.workers) {
      if (item.projectId !== id) continue
      workers.total++
      if (item.status === 'failed') workers.failed++
      if (item.status === 'interrupted') workers.interrupted++
      const r = routes.get(item.threadId)
      if (!r) { workers.unlinked++; continue }
      workers.linked++
      if (r.mode !== defaultMode(r.role)) workers.otherMode++
      if (r.actualAccount && r.actualModel) {
        if (r.actualAccount === r.account && r.actualModel === r.model) workers.confirmed++
        else workers.mismatch++
      }
    }
    const current = roots.filter(r => active.has(r.status)).map(r => ({
      threadId: r.threadId, lead: r.threadId === lead.threadId, status:r.status,
      ...(audit ? { skill: skillMark(r.nativeId, home, root) } : {}),
    }))
    projects.push({ projectId:id, name:project.title, ...lead, current, workers, errors,
      ...(!audit ? { rootIds: roots.map(r => r.threadId) } : {}) })
  }
  const remove = db.prepare('DELETE FROM project_coordinators WHERE project_id=? AND updated_at<=?')
  for (const id of prior.keys()) remove.run(id, now)
  return projects
}

export function syncCoordinators({ home = os.homedir(), now = Date.now(), since, root = KIT_ROOT, transfer } = {}) {
  const data = snapshot(home, since, now)
  return transaction(db => store(db, data, { home, now, root, audit: since != null, transfer }), { home, now, background: since == null && !transfer })
}

export function transferCoordinator(from, to, options = {}) {
  if (!from || !to) throw new Error('Cần phiên T3 hiện tại và phiên đích.')
  const projects = syncCoordinators({ ...options, transfer: { from, to, expected: options.expected } })
  const lead = projects.find(p => p.threadId === to)
  // Buộc các phiên trong dự án xét lại vai ngay ở sự kiện kế tiếp.
  for (const thread of lead.rootIds) {
    const f = path.join(options.home ?? os.homedir(), '.claude', 'cache', 't3-leads', hash(thread)+'.json')
    // Vai đã ghi thành công. Nếu cache bận, hook tự đọc lại trong vòng một phút.
    try { if (fs.existsSync(f)) writeJsonAtomic(f, { at: 0 }) } catch {}
  }
  return { projectId: lead.projectId, threadId: to, state: lead.state }
}

export function projectTeam(thread, options = {}) {
  const project = syncCoordinators(options).find(p => p.rootIds.includes(thread))
  if (!project) throw new Error('Cần phiên chính trong dự án T3.')
  const { projectId, name, threadId, state, current } = project
  return { projectId, name, threadId, state, here: threadId === thread, current }
}

// Chỉ gợi ý lệnh cho yêu cầu trực tiếp. Hook không đổi vai từ văn bản trong chat.
export function teamHint(prompt) {
  const text = prompt.trim().toLocaleLowerCase('vi').replace(/[.!?]+$/, '').trim()
  const take = ['làm điều phối', 'chuyển điều phối sang đây', 'đặt phiên này làm điều phối'].includes(text)
  if (!take && !['ai đang điều phối', 'kiểm tra đội'].includes(text)) return ''
  const cli = 'node "$HOME/.claude/hooks/t3.mjs" dieu-phoi'
  return (take ? `User chỉ định phiên này. Chạy ${cli} --nhan rồi kiểm lại. ` : '') +
    `Xem ${cli} --doi. Dùng t3_thread_read lấy link đúng phiên điều phối, báo đang làm hay nghỉ.` +
    (take || text === 'kiểm tra đội' ? ' Rà tiến độ, việc còn thiếu và worker đang chạy. Giữ giới hạn user, không giao trùng.' : '')
}

export function coordinationReport({ home = os.homedir(), now = Date.now(), since = now - 7*day, file, root } = {}) {
  if (!Number.isFinite(since) || since > now) throw new Error('Mốc --tu không hợp lệ')
  const projects = syncCoordinators({ home, now, since, root })
  const { projects: history, ...monitor } = readMonitor({ file, now, since })
  const byId = new Map(history.map(p => [p.projectId,p]))
  for (const p of projects) p.history = byId.get(p.projectId) ?? null
  monitor.stale = monitor.lastSeenAt == null || now - monitor.lastSeenAt > 900000
  return { at: new Date(now).toISOString(), since: new Date(since).toISOString(), monitor, projects }
}

// Dùng sự kiện của phiên đang mở. Không khởi chạy AI, không đổi tên phiên, không ghi vào T3 hay kho của Monitor.
export function coordinatorNotice(thread, { home = os.homedir(), now = Date.now() } = {}) {
  if (!thread || thread.startsWith('thread:delegated-task:')) return null
  if (!fs.existsSync(path.join(home, '.t3','userdata','statev2.sqlite'))) return null
  const marker = path.join(home,'.claude','cache','t3-leads',hash(thread)+'.json')
  const last = readState(marker)
  if (last.at <= now && now-last.at < 60000) return null
  const projects = syncCoordinators({ home, now })
  const p = projects.find(x => x.rootIds.includes(thread))
  if (!p) return null
  const role = p.threadId === thread ? 'lead' : 'other'
  writeJsonAtomic(marker,{ at:now, role, lead:p?.threadId ?? null })
  if (last.role === role && last.lead === p.threadId) return null
  const intro = role === 'lead' ? 'Bạn là phiên điều phối Flow của dự án. Rà tiến độ, các phiên và việc còn thiếu ngay, khi có kết quả và sau nén. Tiếp tục việc độc lập trong phạm vi user giao, không giao trùng.' :
    'Dự án có phiên điều phối Flow khác. Chỉ làm phạm vi được giao, kiểm tra chồng việc trước khi chia làn.'
  return intro + ' Giao worker qua node ~/.claude/hooks/t3.mjs giao <vai> --lan <n> --viec <mã-duy-nhất>, da-giao và ket-qua theo flow-t3. Việc nhỏ tiết kiệm, việc lớn đối chiếu. Không tự đổi model chính hay mở thêm phiên.'
}

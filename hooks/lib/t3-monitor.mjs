import { statSync } from 'node:fs'
import { join } from 'node:path'

// Đường nóng khi giao việc: chỉ tra hạn mức, không quét lịch sử token.
export function monitorLimits({ home, file, now, freshMs }) {
  const result = new Map()
  const base = home ? join(home, 'AppData', 'Local') : process.env.LOCALAPPDATA
  file ??= base && join(base, 'FlowMonitor', 'flow-monitor.db')
  try {
    const sqlite = process.getBuiltinModule?.('node:sqlite')
    if (!sqlite || !file || !statSync(file, { throwIfNoEntry: false })?.isFile()) return result
    const db = new sqlite.DatabaseSync(file, { readOnly: true, timeout: 75 })
    try {
      db.exec('PRAGMA busy_timeout=75; PRAGMA query_only=ON; PRAGMA trusted_schema=OFF')
      const rows = db.prepare(`SELECT account_id, window_id, used, resets_at, max(at) AS at
        FROM quota_samples WHERE at BETWEEN ? AND ? GROUP BY account_id, window_id`)
      // Chỉ nhìn về trước giờ giao. Giờ reset do hãng tính từ số giây còn lại có thể lệch vài giây.
      const baseline = db.prepare(`SELECT at, used, resets_at FROM quota_samples
        WHERE account_id=? AND window_id=? AND at BETWEEN ? AND ? AND abs(resets_at-?)<=60000
        AND used BETWEEN 0 AND 100 ORDER BY at LIMIT 1`)
      for (const row of rows.iterate(now - freshMs, now)) {
        if (row.at >= now - 900000 && row.resets_at > now && row.resets_at - now <= 18300000) {
          row.before = baseline.get(row.account_id,row.window_id,now-900000,row.at-60000,row.resets_at)
        }
        if (!result.has(row.account_id)) result.set(row.account_id, new Map())
        result.get(row.account_id).set(row.window_id, row)
      }
    } finally { db.close() }
  } catch {
    // Monitor chưa cài, kho bận hoặc khác phiên bản: chỉ dùng số liệu T3.
    return new Map()
  }
  return result
}

const unavailable = reason => ({ available: false, reason, lastSeenAt: null, projects: [] })
const addKnown = (sum, value) => Number.isSafeInteger(value) ? (sum ?? 0) + value : sum
const counters = () => ({
  runs: 0, failed: 0, interrupted: 0, cancelled: 0, workers: 0, flowRuns: 0,
  events: 0, inputTokens: null, cacheReadTokens: null, cacheWriteTokens: null, outputTokens: null
})

// Chỉ giữ ID T3, không chuyển đường dẫn, tên tài khoản hay nội dung tự do ra ngoài.
function projectId(id) {
  return typeof id === 'string' && /^[\w-]+(?::[\w-]+)*$/.test(id) && id.length <= 128 ? id : null
}

function snapshot(db, since, now) {
  const projects = new Map()
  const sessions = new Map()
  const unattributed = counters()
  function bucket(id) {
    if (!id) return unattributed
    if (!projects.has(id)) projects.set(id, { projectId: id, ...counters() })
    return projects.get(id)
  }

  // Lượt tính theo lúc gửi. Lượt gửi trước cửa sổ vẫn có thể phát sinh token bên trong.
  const runs = db.prepare(`SELECT project_id, parent_id, origin, status, vendor, account_id,
    session_id, coalesce(sent_at, started_at) sent, coalesce(started_at, sent_at) start, ended_at
    FROM runs WHERE coalesce(sent_at, started_at) <= ? AND
    (coalesce(sent_at, started_at) >= ? OR ended_at >= ? OR ended_at IS NULL)`)
  for (const r of runs.iterate(now, since, since)) {
    const id = projectId(r.project_id)
    if (r.sent >= since) {
      const p = bucket(id)
      p.runs++
      if (r.parent_id) p.workers++
      if (r.origin === 'flow') p.flowRuns++
      if (['failed', 'interrupted', 'cancelled'].includes(r.status)) p[r.status]++
    }
    if (!r.session_id || !r.vendor || !r.account_id) continue
    if (!sessions.has(r.session_id)) sessions.set(r.session_id, [])
    sessions.get(r.session_id).push({ id, vendor: r.vendor, account: r.account_id,
      from: r.start, to: r.ended_at ?? now })
  }

  // Ghép mỗi sự kiện đúng một lần. Nhiều lượt cùng dự án vẫn chỉ có một chủ.
  const events = db.prepare(`SELECT session_id, vendor, account_id, at, input_tokens,
    cache_read_tokens, cache_write_tokens, output_tokens
    FROM usage_events WHERE at BETWEEN ? AND ?`)
  // Tránh tạo đối tượng có tên cột cho từng bản ghi trên kho lớn.
  events.setReturnArrays?.(true)
  for (const row of events.iterate(since, now)) {
    const [session, vendor, account, at, input, read, write, output] = Array.isArray(row) ? row : Object.values(row)
    let owner
    for (const run of sessions.get(session) ?? []) {
      if (run.vendor !== vendor || run.account !== account || at < run.from || at > run.to) continue
      if (owner !== undefined && owner !== run.id) { owner = null; break }
      owner = run.id
    }
    const p = bucket(owner)
    p.events++
    // Như SUM của Monitor, chỉ cộng số đã biết, giữ null khi cả nhóm thiếu.
    p.inputTokens = addKnown(p.inputTokens, input)
    p.cacheReadTokens = addKnown(p.cacheReadTokens, read)
    p.cacheWriteTokens = addKnown(p.cacheWriteTokens, write)
    p.outputTokens = addKnown(p.outputTokens, output)
  }

  const spans = db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='app_spans'").get()
  const { lastSeenAt } = db.prepare(`SELECT max(t) lastSeenAt FROM (
    SELECT max(at) t FROM usage_events WHERE at <= $now
    UNION ALL SELECT max(sent_at) FROM runs WHERE sent_at <= $now
    UNION ALL SELECT max(started_at) FROM runs WHERE started_at <= $now
    UNION ALL SELECT max(ended_at) FROM runs WHERE ended_at <= $now
    ${spans ? 'UNION ALL SELECT max(to_at) FROM app_spans WHERE to_at <= $now' : ''}
  )`).get({ $now: now })
  return { available: true, lastSeenAt, projects: [...projects.values()], unattributed }
}

export function readMonitor({ file, now = Date.now(), since = now - 7 * 86400000 } = {}) {
  try {
    file ??= process.env.LOCALAPPDATA && join(process.env.LOCALAPPDATA, 'FlowMonitor', 'flow-monitor.db')
    if (!file || !statSync(file, { throwIfNoEntry: false })?.isFile()) return unavailable('missing')
    const sqlite = process.getBuiltinModule?.('node:sqlite')
    if (!sqlite?.DatabaseSync) return unavailable('unsupported')
    const db = new sqlite.DatabaseSync(file, { readOnly: true, timeout: 75 })
    try {
      db.exec('PRAGMA busy_timeout=75; PRAGMA query_only=ON; PRAGMA trusted_schema=OFF; BEGIN')
      return snapshot(db, since, now)
    } finally { db.close() }
  } catch (error) {
    const code = error.errcode & 255
    if (code === 5 || code === 6) return unavailable('busy')
    if ([1, 11, 17, 26].includes(code)) return unavailable('schema')
    return unavailable('unreadable')
  }
}

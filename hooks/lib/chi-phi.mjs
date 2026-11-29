// Sổ chi phí JSONL. Đánh dấu kết quả bằng một dòng mới để các lượt ghi đồng thời không ghi đè nhau.
import { randomUUID } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const logFile = (opts) => opts.file ?? path.join(os.homedir(), '.claude', 'chi-phi.jsonl')

// Mỗi bản ghi dùng một lần ghi ở chế độ append. Lỗi sổ không được chặn việc chính.
function append(file, record) {
  const line = Buffer.from(`${JSON.stringify(record)}\n`)
  fs.mkdirSync(path.dirname(file), { recursive: true })
  const fd = fs.openSync(file, 'a', 0o600)
  try {
    return fs.writeSync(fd, line) === line.length ? record.id : null
  } finally {
    fs.closeSync(fd)
  }
}

function readRows(file) {
  if (!file) return []
  let content
  try { content = fs.readFileSync(file, 'utf8') } catch { return [] }
  const rows = []
  for (const line of content.split('\n')) {
    if (!line.trim()) continue
    try {
      const row = JSON.parse(line)
      if (typeof row?.id === 'string') rows.push(row)
    } catch { /* Bỏ qua từng dòng hỏng để vẫn đọc được phần còn lại. */ }
  }
  return rows
}

export function appendCost(entry, opts = {}) {
  try {
    const { project = null, role = null, host = null, model = null, effort = null,
      bac = null, tokens = null, secs = null, result = null } = entry
    return append(logFile(opts), {
      id: randomUUID(), t: new Date().toISOString(), project, role, host, model, effort,
      bac, tokens, secs, result, dat: null,
    })
  } catch { return null }
}

export function markDone(id, dat, opts = {}) {
  if (typeof dat !== 'boolean') return null
  try {
    const file = logFile(opts)
    if (!readRows(file).some((row) => row.id === id && !row.event)) return null
    return append(file, { event: 'dat', id, dat })
  } catch { return null }
}

const NOT_RUN = new Set(['app-chan', 'bo-qua', 'het-luot', 'chuyen-claude']) // chuyen-claude: worker-run trả exit 4, lượt Claude ghi riêng

// Lọc theo ngày ghi lượt, rồi dùng kết quả đánh dấu cuối cùng của lượt đó.
export function summary(opts = {}) {
  const since = opts.since == null ? -Infinity : Date.parse(opts.since)
  const entries = new Map()
  for (const row of [...readRows(opts.measurements), ...readRows(logFile(opts))]) {
    if (row.event === 'dat') {
      const entry = entries.get(row.id)
      if (entry && typeof row.dat === 'boolean') entry.dat = row.dat
    } else if (!row.event) { // dòng event khác (vd dung-claude của hook bẻ lái) không phải một lượt
      entries.set(row.id, row)
    }
  }

  const groups = new Map()
  for (const entry of entries.values()) {
    if (!(Date.parse(entry.t) >= since)) continue
    if (NOT_RUN.has(entry.result)) continue // app bị chặn/bỏ qua/hết lượt: model chưa làm việc nào ⇒ không tính là việc trượt
    const { role, model, dat, tokens, bac } = entry
    const key = JSON.stringify([role, model])
    if (!groups.has(key)) {
      groups.set(key, { role, model, viec: 0, dat: 0, tokens: 0, soTok: 0, bac: 0, soBac: 0 })
    }
    const group = groups.get(key)
    group.viec++
    if (dat === true) group.dat++
    if (Number.isFinite(tokens)) {
      group.tokens += tokens
      group.soTok++
    }
    if (Number.isFinite(bac)) {
      group.bac += bac
      group.soBac++
    }
  }

  return [...groups.values()].map(({ role, model, viec, dat, tokens, soTok, bac, soBac }) => ({
    role, model, viec, dat,
    tokTB: soTok ? tokens / soTok : null,
    tokMoiViecDat: soTok && dat ? tokens / dat : null,
    bacTB: soBac ? bac / soBac : null,
  }))
}

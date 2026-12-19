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

// ---------- gợi ý từ lịch sử (mục 5: chỉ tham khảo, không đổi cấu hình, model user chỉ định vẫn thắng) ----------
// "đạt" chỉ tính lượt đã đánh dấu (chi-phi.mjs dat); "tự báo xong" là kết quả worker tự nộp (yếu hơn, không coi là đạt).
const SELF_DONE = new Set(['done', 'ok', 'green', 'accept-do', 'done_with_concerns'])
export const MIN_DANH_DAU = 3

/** Theo vai × model, lọc role/project/since: { role, model, viec, danhDau, dat, xong, tokTB, tokMoiViecDat, secsTB }. */
export function stats(opts = {}) {
  const since = opts.since == null ? -Infinity : Date.parse(opts.since)
  const entries = new Map()
  for (const row of [...readRows(opts.measurements), ...readRows(logFile(opts))]) {
    if (row.event === 'dat') {
      const entry = entries.get(row.id)
      if (entry && typeof row.dat === 'boolean') entry.dat = row.dat
    } else if (!row.event) entries.set(row.id, { ...row })
  }
  const groups = new Map()
  for (const e of entries.values()) {
    if (!(Date.parse(e.t) >= since) || NOT_RUN.has(e.result)) continue
    if (opts.role != null && e.role !== opts.role) continue
    if (opts.project != null && e.project !== opts.project) continue
    const key = JSON.stringify([e.role, e.model])
    if (!groups.has(key)) groups.set(key, { role: e.role, model: e.model, viec: 0, danhDau: 0, dat: 0, xong: 0, tok: [], secs: [] })
    const g = groups.get(key)
    g.viec++
    if (typeof e.dat === 'boolean') { g.danhDau++; if (e.dat) g.dat++ }
    if (SELF_DONE.has(e.result)) g.xong++
    if (Number.isFinite(e.tokens)) g.tok.push(e.tokens)
    if (Number.isFinite(e.secs)) g.secs.push(e.secs)
  }
  const avg = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : null)
  return [...groups.values()].map(({ tok, secs, ...g }) => ({
    ...g, tokTB: avg(tok), tokMoiViecDat: tok.length && g.dat ? (avg(tok) * g.danhDau) / g.dat : null, secsTB: avg(secs),
  })).sort((a, b) => b.viec - a.viec)
}

/** { vai, min, du: model đủ lượt đã đánh dấu (xếp đạt cao, token/việc đạt thấp, nhanh), thieu: model chưa đủ }. */
export function goiY(vai, opts = {}) {
  const min = opts.min ?? MIN_DANH_DAU
  const rows = stats({ ...opts, role: vai })
  const rate = (r) => r.dat / r.danhDau
  const du = rows.filter((r) => r.danhDau >= min)
    .sort((a, b) => rate(b) - rate(a) || (a.tokMoiViecDat ?? Infinity) - (b.tokMoiViecDat ?? Infinity) || (a.secsTB ?? Infinity) - (b.secsTB ?? Infinity))
  return { vai, min, du, thieu: rows.filter((r) => r.danhDau < min) }
}

const number = (v) => new Intl.NumberFormat('vi-VN', { maximumFractionDigits: 1 }).format(v)
const phut = (s) => (s < 90 ? `${Math.round(s)} giây` : `${number(s / 60)} phút`)
const tok = (n) => (n >= 1000 ? `${number(n / 1000)}k` : number(n))
export const dongChiPhi = (r) => `${r.model ?? '—'}: ` + [r.danhDau ? `đạt ${r.dat}/${r.danhDau} lượt đã đánh dấu` : 'chưa lượt nào đánh dấu đạt/không',
  `tự báo xong ${r.xong}/${r.viec}`, r.tokTB != null && `~${tok(r.tokTB)} token/lượt`, r.secsTB != null && `~${phut(r.secsTB)}/lượt`,
  r.tokMoiViecDat != null && `~${tok(r.tokMoiViecDat)} token/việc đạt`].filter(Boolean).join(' · ')

/** Lời tiếng Việt cho goiY: model đủ dữ liệu, model thiếu, gợi ý hoặc lời giữ bảng chia việc. */
export function goiYLines({ vai, min, du, thieu }) {
  const out = [`Vai ${vai} — số liệu thật từ chi-phi.jsonl (tham khảo; không đổi cấu hình, model user chỉ định vẫn thắng):`]
  if (!du.length && !thieu.length) return [...out, 'Chưa có lượt nào của vai này ⇒ dùng bảng chia việc (models.mjs pick / t3.mjs giao).']
  du.forEach((r, i) => out.push(`  ${i + 1}. ${dongChiPhi(r)}`))
  if (thieu.length) out.push(`Thiếu dữ liệu (cần ≥ ${min} lượt đã đánh dấu đạt/không mỗi model):`, ...thieu.map((r) => `  - ${dongChiPhi(r)}`))
  out.push(du.length >= 2
    ? `Gợi ý: ${du[0].model} đang tốt nhất cho vai này theo lượt đã đánh dấu; chỉ dùng khi user chưa chỉ định và bảng chia việc cho phép.`
    : 'Chưa đủ dữ liệu để so model ⇒ giữ bảng chia việc; đánh dấu kết quả sau mỗi lượt (chi-phi.mjs dat <id> co|khong) để lần sau so được.')
  return out
}

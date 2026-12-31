// Đọc tin của user từ kho của T3 cho sổ việc. Chỉ đọc, không ghi, không giữ kết nối. T3 đổi cấu trúc bảng ⇒ ném lỗi, nơi gọi tự cho qua và ghi log.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { ledgerFile } from './t3-ledger.mjs'

const MAX = 500

const COLS = `m.message_id id, m.created_at luc, m.run_id run, r.status status, coalesce(json_extract(m.payload_json,'$.text'),'') text,
  json_extract(m.payload_json,'$.attachments') dinh
  FROM orchestration_v2_projection_messages m LEFT JOIN orchestration_v2_projection_runs r ON r.run_id=m.run_id
  WHERE m.thread_id=? AND m.role='user'`
// Thông báo của máy không phải tin, kể cả khi T3 ghi tên user (vd dòng "Resumed thread" rỗng lúc mở lại phiên).
const MOI_NGUOI = " AND json_extract(m.payload_json,'$.delegatedCompletion') IS NULL AND json_extract(m.payload_json,'$.notification') IS NULL"
const CUA_USER = `${MOI_NGUOI} AND json_extract(m.payload_json,'$.createdBy')='user'` // phiên thử thì nhận cả tin do AI khác gửi tới

// User trích một câu của AI rồi ghi ý kiến: T3 lưu thành link dài đã mã hoá. Đổi về chữ đọc được.
const TRICH = /\[[^\]\n]*\]\(t3-citation:\/\/[^)\s]*\)/g
const TRICH_1 = new RegExp(TRICH.source)
export const docDuoc = (text) => text.replace(TRICH, (link) => {
  const q = new URLSearchParams(link.slice(link.indexOf('?') + 1, -1))
  return `${q.get('comment') ?? ''} (về câu "${q.get('text') ?? ''}")`.trim()
})

const gon = (s) => String(s ?? '').replace(/\s+/g, ' ').trim()
/** Các trích dẫn trong chữ AI nhận: T3 đổi link thành [assistant-quote-n] và kèm một mảng JSON trong <assistant_citations>. */
function trichNhan(prompt) {
  const khoi = /<assistant_citations>([\s\S]*)<\/assistant_citations>/.exec(prompt)?.[1]
  if (!khoi) return []
  try {
    return JSON.parse(khoi.slice(khoi.search(/^\s*\[/m), khoi.lastIndexOf(']') + 1)).map((x) => [gon(x.citation?.text), gon(x.citation?.comment)])
  } catch { return [] }
}
/** Chữ hook nhận được có phải tin này không. File gửi kèm thì so mã file, tin trích dẫn thì so đúng từng cặp câu trích và ý kiến. */
export function laTin(prompt, { raw, dinh = [] }) {
  const p = gon(prompt)
  if (dinh.some((ma) => p.includes(ma))) return true
  const links = raw.match(TRICH)
  if (links) {
    const nhan = trichNhan(String(prompt ?? ''))
    return nhan.length === links.length && links.every((link, i) => {
      const q = new URLSearchParams(link.slice(link.indexOf('?') + 1, -1))
      return nhan[i][0] === gon(q.get('text')) && nhan[i][1] === gon(q.get('comment'))
    })
  }
  const chu = gon(raw)
  return chu.length > 0 && (p === chu || p.startsWith(`${chu} `))
}

// Chữ mà chính máy gửi vào phiên (việc nền xong, nhắc của hệ thống), không nằm trong kho tin T3.
const MAY = /<task-notification>|^\s*(?:\[SYSTEM NOTIFICATION|\[T3 Code:|Delegated task |<system-reminder>|Stop hook)/
export const laMay = (prompt, may) => MAY.test(prompt) || may.some((raw) => laTin(prompt, { raw }))
/**
 * Tin tới tay AI mà chữ đã bị đổi (chỉ hỏi khi có đúng một tin đang chờ): vẫn phải còn dấu vết của chính tin đó, không thì coi là chưa tới.
 */
export function conDauVet(prompt, raw, hideKeys) {
  const p = gon(prompt)
  if (!gon(raw)) return /^(?:\[Image #\d+\] ?)*$/.test(p) // chỉ có ảnh
  if (raw.startsWith('/')) return p.includes(raw.slice(1).split(/\s/)[0])
  if (TRICH_1.test(raw)) return p.includes('[assistant-quote-') && !trichNhan(String(prompt)).length
  if (hideKeys(raw) === raw) return false
  const chu = gon(raw).split(' '); const co = new Set(p.split(' ')) // khoá bị mod khác che: phần chữ còn lại vẫn khớp
  return chu.length > 1 && chu.filter((c) => co.has(c)).length * 2 >= chu.length
}

/**
 * { tu, may, tins: [{ id, luc, run, status, raw, text }] } — tin từ mốc `since`, cũ trước. Chưa có mốc ⇒ lấy từ đầu lượt đang chạy
 * (tin đang làm dở lúc bật sổ vẫn được tính), không có lượt nào chạy ⇒ từ 2 phút trước.
 */
export function readMessages(thread, { home = os.homedir(), since = null, now = Date.now(), all = false } = {}) {
  const sqlite = process.getBuiltinModule?.('node:sqlite')
  if (!sqlite) throw new Error('Cần Node có node:sqlite.')
  const file = path.join(home, '.t3', 'userdata', 'statev2.sqlite')
  if (!fs.existsSync(file)) throw new Error('Không thấy kho tin của T3.')
  const db = new sqlite.DatabaseSync(file, { readOnly: true, timeout: 200 })
  try {
    db.exec('PRAGMA query_only=ON; PRAGMA trusted_schema=OFF; BEGIN') // mốc và danh sách tin lấy từ cùng một ảnh chụp
    if (!db.prepare('SELECT 1 FROM orchestration_v2_projection_threads WHERE thread_id=?').get(thread)) throw new Error('Không thấy phiên này trong T3.')
    const loc = all ? MOI_NGUOI : CUA_USER
    let tu = since
    if (!tu) {
      tu = new Date(now - 120_000).toISOString()
      // Lượt đang chạy là lượt chưa kết thúc và không phải đang xếp hàng. Lượt treo từ quá một ngày trước thì bỏ qua.
      const dau = db.prepare(`SELECT min(m.created_at) luc FROM orchestration_v2_projection_messages m WHERE m.role='user' AND m.run_id=(
        SELECT x.run_id FROM orchestration_v2_projection_messages x JOIN orchestration_v2_projection_runs r ON r.run_id=x.run_id
        WHERE x.thread_id=? AND x.role='user' AND x.created_at>=?
          AND r.status NOT IN ('completed','failed','cancelled','interrupted','rolled_back','queued')
        ORDER BY x.created_at DESC LIMIT 1)`).get(thread, new Date(now - 86_400_000).toISOString())?.luc
      if (dau && dau < tu) tu = dau
    }
    const tins = db.prepare(`SELECT ${COLS}${loc} AND m.created_at>=? ORDER BY m.created_at DESC, m.message_id DESC LIMIT ${MAX}`).all(thread, tu).reverse()
      .map((t) => ({ ...t, raw: t.text, text: docDuoc(t.text), dinh: JSON.parse(t.dinh || '[]').map((d) => d?.id).filter(Boolean) }))
    // Tin do máy gửi gần đây, để biết lượt này được gọi dậy bởi ai.
    const may = all ? [] : db.prepare(`SELECT ${COLS} AND (json_extract(m.payload_json,'$.createdBy')<>'user' OR json_extract(m.payload_json,'$.notification') IS NOT NULL) ORDER BY m.created_at DESC LIMIT 20`).all(thread).map((t) => t.text)
    return { tu, tins, may }
  } finally { db.close() }
}

/** Phiên này có AI phụ nào đang chạy qua Flow không (không đọc được ⇒ coi như không). */
export function childrenRunning(thread, { home = os.homedir() } = {}) {
  const file = ledgerFile(home)
  if (!fs.existsSync(file)) return false
  let db
  try {
    db = new (process.getBuiltinModule('node:sqlite').DatabaseSync)(file, { readOnly: true, timeout: 50 })
    return Boolean(db.prepare("SELECT 1 FROM work JOIN dispatch_meta USING(id) WHERE parent=? AND state IN ('sent','running') LIMIT 1").get(thread))
  } catch { return false } finally { db?.close() }
}

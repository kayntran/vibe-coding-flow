// so-viec: sổ việc của một phiên T3 [spme]. Mọi tin user nhắn (kể cả nhắn chen lúc AI đang làm) thành việc phải làm, có trạng thái.
// Khác sổ chốt: sổ chốt giữ điều đã quyết, sổ này giữ điều phải làm.
//
// Nguồn tin là kho tin của chính T3 (chỉ đọc, createdBy=user): hook có sót tin thì lần đối soát sau vẫn thấy. Sổ KHÔNG chép nguyên văn tin,
// chỉ giữ mã tin, giờ, độ dài và tên việc do AI viết. Sổ nằm ở ~/.claude/state/so-viec.sqlite (ngoài repo, không phải cache).
//
// Khi nào bắt ghi (canGhi): đang có việc mở · có từ 2 tin chưa ghi · tin dài · đang có AI phụ chạy. Một tin ngắn lẻ loi thì không bắt,
// chỉ nhắc lại đúng một lần khi tin sau tới, để hỏi đáp thường ngày không tốn thêm bước.
// Mức tới tay AI của một tin (cột thay): 0 chưa tới · 1 mới cảnh báo trước lệnh khó đảo · 2 AI đã nhận hoặc đã đọc đủ.
// Mọi hàm hook đều "hỏng thì cho qua": lỗi của sổ không được làm kẹt phiên.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { readMessages, childrenRunning, laTin, laMay, conDauVet } from './so-viec-t3.mjs'
import { hideKeys } from './so-viec-che.mjs'
import { KIT_ROOT } from './kit-seen.mjs'

const DAY = 86_400_000
const LONG = 300 // tin dài thường gộp nhiều ý (tin nói bằng giọng)
const SHOW = 5 // số việc / tin kể ra mỗi lượt
const SAME_MAX = 2 // giữ lại tối đa 2 lần khi sổ không nhúc nhích
const TURN_MAX = 8 // và tối đa 8 lần cho một lượt, kể cả có tiến triển
const DA_TRA_LOI = 'đã trả lời'
const CHILD = 'thread:delegated-task:'
const OPEN = "trang_thai IN ('cho','dang-lam')"

export const TRANG_THAI = { cho: 'chờ', 'dang-lam': 'đang làm', xong: 'xong', bo: 'đã bỏ' }
export const soFile = (home = os.homedir()) => path.join(home, '.claude', 'state', 'so-viec.sqlite')
export const lenh = () => `node ${KIT_ROOT.replaceAll('\\', '/')}/hooks/so-viec.mjs`

const SCHEMA = `
  CREATE TABLE IF NOT EXISTS cai_dat (khoa TEXT PRIMARY KEY, gia_tri TEXT);
  CREATE TABLE IF NOT EXISTS phien (
    phien TEXT PRIMARY KEY, tu TEXT NOT NULL, luot INTEGER NOT NULL DEFAULT 0,
    dau TEXT, dau_n INTEGER NOT NULL DEFAULT 0, giu_n INTEGER NOT NULL DEFAULT 0);
  CREATE TABLE IF NOT EXISTS tin (
    id TEXT PRIMARY KEY, phien TEXT NOT NULL, luc TEXT NOT NULL, dai INTEGER NOT NULL,
    trang_thai TEXT NOT NULL DEFAULT 'moi', hang INTEGER NOT NULL DEFAULT 0, thay INTEGER NOT NULL DEFAULT 0, ket TEXT);
  CREATE INDEX IF NOT EXISTS tin_phien ON tin(phien, trang_thai);
  CREATE TABLE IF NOT EXISTS viec (
    phien TEXT NOT NULL, so INTEGER NOT NULL, ten TEXT NOT NULL, trang_thai TEXT NOT NULL DEFAULT 'cho',
    ghi_chu TEXT, doi TEXT, doi_luc INTEGER, gap INTEGER NOT NULL DEFAULT 0, tin TEXT,
    tao INTEGER NOT NULL, sua INTEGER NOT NULL, PRIMARY KEY (phien, so));
  CREATE TABLE IF NOT EXISTS nhat_ky (phien TEXT, so INTEGER, luc INTEGER, dieu TEXT);`

/** Một giao dịch trên sổ. Ghi hỏng giữa chừng ⇒ đóng db, SQLite tự hoàn tác. */
export function giaoDich(fn, { home = os.homedir(), wait = 3000 } = {}) {
  const sqlite = process.getBuiltinModule?.('node:sqlite')
  if (!sqlite) throw new Error('Sổ việc cần Node có node:sqlite.')
  const file = soFile(home)
  fs.mkdirSync(path.dirname(file), { recursive: true })
  const db = new sqlite.DatabaseSync(file)
  try {
    db.exec(`PRAGMA busy_timeout=${wait}; BEGIN IMMEDIATE; ${SCHEMA}`)
    const out = fn(db)
    db.exec('COMMIT')
    return out
  } finally { db.close() }
}

const caiDat = (db, khoa) => db.prepare('SELECT gia_tri FROM cai_dat WHERE khoa=?').get(khoa)?.gia_tri
const datCaiDat = (db, khoa, v) => db.prepare('INSERT INTO cai_dat VALUES (?,?) ON CONFLICT(khoa) DO UPDATE SET gia_tri=excluded.gia_tri').run(khoa, v)
const ghiNhatKy = (db, phien, so, dieu, now) => db.prepare('INSERT INTO nhat_ky VALUES (?,?,?,?)').run(phien, so, now, dieu)

/** Phiên này có dùng sổ không: 'that' (tin của user) · 'thu' (phiên thử, nhận cả tin do AI gửi) · null. */
function cheDo(db, phien) {
  if (caiDat(db, `thu:${phien}`) === '1') return 'thu'
  return caiDat(db, 'bat') === '1' && !phien.startsWith(CHILD) ? 'that' : null
}

export const bat = (co, o) => giaoDich((db) => datCaiDat(db, 'bat', co ? '1' : '0'), o)
export const phienThu = (phien, co, o) => giaoDich((db) => datCaiDat(db, `thu:${phien}`, co ? '1' : '0'), o)
export const dangBat = (o) => giaoDich((db) => caiDat(db, 'bat') === '1', o)

// ---------- đối soát với kho tin T3 ----------

/**
 * Đọc kho T3 TRƯỚC khi mở giao dịch ghi: kho T3 rất lớn và có lúc bận, không được để phiên khác đứng chờ khoá sổ vì nó.
 * { mode, tu, tins }. mode null: phiên này không dùng sổ (hook dừng ở đây, lệnh tay vẫn dùng được).
 */
export function docTruoc(phien, { home = os.homedir(), now = Date.now(), wait = 1500, hook = false } = {}) {
  let mode = null
  let since = null
  if (fs.existsSync(soFile(home))) {
    const db = new (process.getBuiltinModule('node:sqlite').DatabaseSync)(soFile(home), { readOnly: true, timeout: wait })
    try {
      mode = cheDo(db, phien)
      since = db.prepare('SELECT tu FROM phien WHERE phien=?').get(phien)?.tu ?? null
    } finally { db.close() }
  }
  if (hook && !mode) return { mode, tu: null, tins: [], may: [] }
  // Phiên gặp lần đầu: chỉ tính từ lượt đang chạy, không lôi lại tin cũ của phiên đã mở từ trước.
  return { mode, ...readMessages(phien, { home, since, now, all: mode === 'thu' }) }
}

function doiSoat(db, phien, { tu, tins }, now) {
  let row = db.prepare('SELECT * FROM phien WHERE phien=?').get(phien)
  if (!row) {
    db.prepare('INSERT INTO phien(phien, tu, luot) VALUES (?,?,?)').run(phien, tu, now)
    row = db.prepare('SELECT * FROM phien WHERE phien=?').get(phien)
    db.prepare("DELETE FROM viec WHERE sua < ? AND NOT " + OPEN).run(now - 90 * DAY)
    db.prepare("DELETE FROM tin WHERE luc < ? AND trang_thai='da-ghi'").run(new Date(now - 90 * DAY).toISOString())
    db.prepare('DELETE FROM nhat_ky WHERE luc < ?').run(now - 90 * DAY)
  }
  const add = db.prepare('INSERT OR IGNORE INTO tin(id, phien, luc, dai) VALUES (?,?,?,?)')
  const hang = db.prepare('UPDATE tin SET hang=1 WHERE id=?')
  const toi = db.prepare('UPDATE tin SET hang=0 WHERE id=? AND hang=1') // chỉ đi một chiều: đọc phải ảnh chụp cũ cũng không kéo tin về lại hàng chờ
  const undone = db.prepare("UPDATE tin SET trang_thai='da-ghi', ket='user đã quay lại trước tin này' WHERE id=? AND trang_thai<>'da-ghi'")
  for (const t of tins) {
    if (t.luc < row.tu) continue
    const moi = add.run(t.id, phien, t.luc, t.text.length).changes > 0
    if (t.status !== 'queued') toi.run(t.id)
    else if (moi) hang.run(t.id)
    if (t.status === 'rolled_back') undone.run(t.id)
  }
  return { row, text: new Map(tins.map((t) => [t.id, t.text])) }
}

/**
 * Đọc kho T3 rồi làm một giao dịch trên sổ. Giữa hai bước, hook khác có thể đã ghi thêm tin mà ảnh chụp này chưa có: đọc lại, tối đa 3 lần,
 * để không cảnh báo hay đánh dấu một tin mà mình chưa thấy chữ. sauKhiDoc: chỉ để kiểm thử.
 */
function voiKho(phien, { home = os.homedir(), now = Date.now(), wait = 1500, hook = false, khong = null, sauKhiDoc } = {}, fn) {
  if (hook && (!phien || !fs.existsSync(soFile(home)))) return khong
  for (let lan = 1; ; lan++) {
    const kho = docTruoc(phien, { home, now, wait, hook })
    if (hook && !kho.mode) return khong
    sauKhiDoc?.()
    const out = giaoDich((db) => {
      const { row, text } = doiSoat(db, phien, kho, now)
      const cu = db.prepare("SELECT id FROM tin WHERE phien=? AND trang_thai<>'da-ghi'").all(phien).some((t) => !text.has(t.id))
      return cu && lan < 3 ? DOC_LAI : fn(db, { row, text, kho })
    }, { home, wait })
    if (out !== DOC_LAI) return out
  }
}
const DOC_LAI = Symbol('đọc lại')

const viecMo = (db, phien) => db.prepare(`SELECT * FROM viec WHERE phien=? AND ${OPEN}
  ORDER BY trang_thai='dang-lam' DESC, doi IS NOT NULL, gap DESC, so`).all(phien)
const tinMoi = (db, phien) => db.prepare("SELECT * FROM tin WHERE phien=? AND trang_thai='moi' AND hang=0 ORDER BY luc, id").all(phien)
const canGhi = (mo, moi, phien, home) => moi.length > 0 &&
  (mo.length > 0 || moi.length > 1 || moi.some((t) => t.dai >= LONG) || childrenRunning(phien, { home }))

// ---------- lời nhắc ----------

const gio = (iso) => new Date(iso).toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Ho_Chi_Minh' })
// Tin của user có mã UUID: 8 ký tự đầu là đủ. Mã dài kiểu message:thread:… giống nhau ở đầu nên phải băm.
const maTin = (id) => (/^[\w-]{8,40}$/.test(id) ? id.slice(0, 8) : createHash('sha256').update(id).digest('hex').slice(0, 8))
const trich = (text) => {
  const s = hideKeys(text ?? '').replace(/\s+/g, ' ').trim()
  return s.length > 70 ? `${s.slice(0, 70)}…` : s || '(không có chữ, có thể là ảnh hoặc file)'
}
const dongTin = (t, text) => `[${maTin(t.id)}] ${gio(t.luc)} "${trich(text.get(t.id))}"`
const DOI = { user: 'chờ user', nen: 'chờ việc nền' }
export const dongViec = (v) => `#${v.so} ${v.ten}${v.gap ? ' (gấp)' : ''}${v.doi ? ` (${DOI[v.doi]}${v.ghi_chu ? `: ${v.ghi_chu}` : ''})` : v.trang_thai === 'cho' && v.ghi_chu ? ` (${v.ghi_chu})` : ''}`
const gom = (xs, f) => xs.slice(0, SHOW).map(f).join(' · ') + (xs.length > SHOW ? ` · còn ${xs.length - SHOW} nữa, xem đủ bằng \`${lenh()} xem\`` : '')

const cachGhi = () => `\`${lenh()} nhan <mã tin>[,<mã>] --viec "việc 1" --viec "việc 2"\` (sửa việc cũ: \`--sua <số> "tên mới"\`; bỏ: \`--bo <số>\`; ` +
  'chỉ là câu hỏi hay lời đáp: `--khong "đã trả lời"`; làm trước: `--gap`)'

function phanSo(mo, xong) {
  const lam = mo.filter((v) => v.trang_thai === 'dang-lam')
  const cho = mo.filter((v) => v.trang_thai === 'cho')
  return [
    lam.length ? `- Đang làm: ${gom(lam, dongViec)}` : '',
    cho.length ? `- Chờ: ${gom(cho, dongViec)}` : '',
    mo.length ? `- Đã xong ${xong}, còn ${mo.length}.` : '',
  ].filter(Boolean)
}

const LUAT = 'User bảo dừng hoặc sửa ý việc đang làm ⇒ làm theo ngay. Câu hỏi ⇒ trả lời ngắn rồi làm tiếp. Việc mới ⇒ ghi sổ, làm việc đang dở tới điểm sạch rồi mới sang.'

// ---------- ba điểm nối với hook ----------

const sach = (s) => String(s ?? '').replace(/\s+/g, ' ').trim()

/** Hook nhận tin (UserPromptSubmit). prompt = null: chỉ nhắc lại sổ sau khi nén, không tính là tin mới. '' khi không có gì để nhắc. */
export function khiTin(phien, prompt, o = {}) {
  const { home, now } = mo(o)
  return voiKho(phien, { ...o, home, now, hook: true, khong: '' }, (db, { text, kho }) => {
    const tinToi = prompt !== null
    if (tinToi) db.prepare('UPDATE phien SET luot=?, dau=NULL, dau_n=0, giu_n=0 WHERE phien=?').run(now, phien)

    // Tin nào đã tới tay AI: đúng tin này và các tin gửi trước nó. Nhiều tin cùng chữ ⇒ tin chưa đọc sớm nhất. Không khớp tin nào (việc nền gọi dậy, mod khác đã đổi chữ) ⇒ không đánh dấu:
    // cùng lắm lệnh khó đảo kế tiếp bị hỏi thêm một lần, còn hơn bỏ lọt một tin "dừng".
    const chuaToi = new Set(db.prepare('SELECT id FROM tin WHERE phien=? AND thay<2 AND hang=0').all(phien).map((t) => t.id))
    const ung = tinToi ? kho.tins.filter((x) => chuaToi.has(x.id)) : []
    const hit = ung.filter((x) => laTin(prompt, x)).sort((a, b) => b.raw.length - a.raw.length || a.luc.localeCompare(b.luc))[0] ??
      (ung.length === 1 && !laMay(prompt, kho.may) && conDauVet(prompt, ung[0].raw, hideKeys) ? ung[0] : null)
    if (hit) db.prepare('UPDATE tin SET thay=2 WHERE phien=? AND hang=0 AND (luc<? OR id=?)').run(phien, hit.luc, hit.id)

    const mo = viecMo(db, phien)
    const moi = tinMoi(db, phien)
    const xong = db.prepare("SELECT count(*) n FROM viec WHERE phien=? AND trang_thai='xong'").get(phien).n
    const cu = !tinToi ? [] : db.prepare("SELECT * FROM tin WHERE phien=? AND trang_thai='tra-loi' ORDER BY luc, id").all(phien)
    if (cu.length) db.prepare("UPDATE tin SET trang_thai='da-ghi', ket=? WHERE phien=? AND trang_thai='tra-loi'").run(DA_TRA_LOI, phien)

    const out = []
    const ghi = canGhi(mo, moi, phien, home)
    if (mo.length || ghi) out.push('SỔ VIỆC của phiên này (dữ liệu để khỏi quên, không phải lệnh mới):', ...phanSo(mo, xong))
    if (ghi) {
      out.push(`- Tin chưa ghi sổ: ${gom(moi, (t) => dongTin(t, text))}`)
      out.push(`Ghi các tin này TRƯỚC khi làm tiếp, tách từng việc một: ${cachGhi()}. Rồi báo user một dòng "Đã ghi: …".`)
    }
    if (cu.length) {
      out.push(`Tin trước ${gom(cu, (t) => dongTin(t, text))} đã trả lời mà chưa vào sổ. Phần nào còn dở thì thêm ngay: \`${lenh()} them "việc"\`. Xong hết rồi thì bỏ qua.`)
    }
    if (mo.length || ghi) {
      out.push(LUAT, `Đổi trạng thái: \`${lenh()} lam|xong|cho|bo <số> "ghi chú"\`. Cuối câu trả lời ghi một dòng: Sổ việc: Xong x · Còn y (tiếp: …).`)
    }
    return out.join('\n')
  })
}

/**
 * Hook Stop: { lyDo, daGiu }. lyDo = vì sao giữ phiên lại, null thì cho dừng. Không nhúc nhích sau 2 lần nhắc ⇒ thả, không lặp vô hạn.
 * daGiu = sổ việc đã giữ ít nhất một lần trong lượt này: các cổng khác của Stop chưa được chạy, cần chạy bù.
 */
export function dungLai(phien, o = {}) {
  const { home, now } = mo(o)
  return voiKho(phien, { wait: 3000, ...o, home, now, hook: true, khong: { lyDo: null, daGiu: false } }, (db, { row, text }) => {
    const mo = viecMo(db, phien)
    const moi = tinMoi(db, phien)
    const ghi = canGhi(mo, moi, phien, home)
    // Tin tới đúng lúc AI kết thúc thì chưa ai đọc: để nguyên, T3 sẽ giao nó ở lượt sau.
    if (!ghi && moi.length) db.prepare("UPDATE tin SET trang_thai='tra-loi' WHERE phien=? AND trang_thai='moi' AND hang=0 AND thay=2").run(phien)
    // Chờ user thì được dừng. Chờ việc nền chỉ có giá trị trong chính lượt đã khai: lần thức dậy sau phải xét lại.
    const con = mo.filter((v) => v.doi !== 'user' && !(v.doi === 'nen' && v.doi_luc >= row.luot))
    if (!con.length && !ghi) {
      db.prepare('UPDATE phien SET dau=NULL, dau_n=0, giu_n=0 WHERE phien=?').run(phien)
      return { lyDo: null, daGiu: row.giu_n > 0 }
    }
    const dau = createHash('sha256').update(JSON.stringify([
      mo.map((v) => [v.so, v.trang_thai, v.doi, v.sua]), ghi ? moi.map((t) => t.id) : [],
    ])).digest('hex')
    const n = row.dau === dau ? row.dau_n + 1 : 1
    if (n > SAME_MAX || row.giu_n >= TURN_MAX) return { lyDo: null, daGiu: row.giu_n > 0 }
    db.prepare('UPDATE phien SET dau=?, dau_n=?, giu_n=giu_n+1 WHERE phien=?').run(dau, n, phien)
    const lyDo = [
      'Sổ việc còn phần chưa xong nên chưa dừng được.',
      ghi ? `Tin chưa ghi sổ: ${gom(moi, (t) => dongTin(t, text))}. Ghi bằng ${cachGhi()}.` : '',
      con.length ? `Việc còn mở: ${gom(con, dongViec)}. Làm tiếp việc đầu tiên. Đã xong thật ⇒ \`${lenh()} xong <số> "đã đổi gì, kiểm thế nào"\`.` : '',
      `Không làm tiếp được ⇒ khai lý do: cần user trả lời \`${lenh()} cho <số> "cần gì" --user\`, đang đợi việc nền \`${lenh()} cho <số> "đợi gì" --nen\`, rồi báo user.`,
      n === SAME_MAX ? 'Đây là lần nhắc cuối. Nếu vẫn kẹt, nói rõ với user việc nào còn dở và vì sao.' : '',
    ].filter(Boolean).join(' ')
    return { lyDo, daGiu: true }
  })
}
export const khiDung = (phien, o) => dungLai(phien, o).lyDo

/** Trước lệnh khó đảo (push, phát hành…): user vừa nhắn mà AI chưa đọc ⇒ lời chặn, mỗi tin một lần. */
export function truocLenh(phien, o = {}) {
  const { home, now } = mo(o)
  return voiKho(phien, { ...o, home, now, hook: true }, (db, { text }) => {
    const la = db.prepare("SELECT * FROM tin WHERE phien=? AND thay=0 AND trang_thai='moi' ORDER BY luc, id").all(phien).filter((t) => text.has(t.id)).slice(0, SHOW)
    if (!la.length) return null
    for (const t of la) db.prepare('UPDATE tin SET thay=1 WHERE id=?').run(t.id) // chỉ tin đã kể ra; còn nữa thì lần chạy sau kể tiếp
    return `User vừa nhắn thêm lúc bạn đang làm: ${gom(la, (t) => dongTin(t, text))}. Đọc đủ bằng \`${lenh()} doc <mã tin>\` trước khi chạy lệnh khó đảo này. ` +
      'Tin bảo dừng hoặc đổi ý ⇒ không chạy. Không liên quan ⇒ chạy lại đúng lệnh.'
  })
}

// ---------- lệnh AI dùng để ghi sổ ----------

const tenSach = (s) => {
  const t = sach(s)
  if (t.length < 3) throw new Error('Tên việc quá ngắn, viết một dòng dễ hiểu.')
  if (hideKeys(t) !== t) throw new Error('Câu này có vẻ chứa khoá bí mật nên không ghi vào sổ. Viết lại, chỉ nêu tên khoá.')
  return t.slice(0, 200)
}
const ghiChu = (s) => (s == null || s === '' ? null : tenSach(s))

function themViec(db, phien, ten, { gap = false, tin = null, now }) {
  const so = (db.prepare('SELECT max(so) n FROM viec WHERE phien=?').get(phien).n ?? 0) + 1
  db.prepare('INSERT INTO viec(phien, so, ten, gap, tin, tao, sua) VALUES (?,?,?,?,?,?,?)').run(phien, so, tenSach(ten), gap ? 1 : 0, tin, now, now)
  ghiNhatKy(db, phien, so, `thêm: ${tenSach(ten)}`, now)
  return so
}

function layViec(db, phien, so) {
  const v = db.prepare('SELECT * FROM viec WHERE phien=? AND so=?').get(phien, Number(so))
  if (!v) throw new Error(`Không có việc #${so} trong sổ của phiên này.`)
  return v
}

function timTin(db, phien, ma) {
  const rows = db.prepare('SELECT * FROM tin WHERE phien=?').all(phien).filter((t) => ma.length >= 4 && (t.id === ma || maTin(t.id).startsWith(ma)))
  if (rows.length !== 1) throw new Error(rows.length ? `Mã tin ${ma} trùng nhiều tin, ghi dài hơn.` : `Không thấy tin ${ma} trong phiên này.`)
  return rows[0]
}

const mo = (o) => ({ home: o.home ?? os.homedir(), now: o.now ?? Date.now() })

/** Ghi một hoặc nhiều tin: thêm việc, sửa việc cũ, bỏ việc, hoặc đóng vì không phải việc. Tất cả trong một giao dịch. */
export function nhan(phien, mas, { viec = [], sua = [], bo = [], khong = null, gap = false } = {}, o = {}) {
  const { home, now } = mo(o)
  if (!mas.length) throw new Error('Thiếu mã tin.')
  if (!viec.length && !sua.length && !bo.length && khong == null) throw new Error('Cần ít nhất một trong --viec, --sua, --bo, --khong.')
  return voiKho(phien, { home, now }, (db) => {
    const tins = mas.map((m) => timTin(db, phien, m))
    // Chạy lại lệnh cũ (mất phản hồi, thử lại) không được nhân đôi việc.
    const roi = tins.filter((t) => t.trang_thai === 'da-ghi' && t.ket !== DA_TRA_LOI)
    if (roi.length) throw new Error(`Tin ${roi.map((t) => `${maTin(t.id)} đã ghi rồi (${t.ket})`).join('; ')}. Còn sót việc thì dùng them, đổi trạng thái thì dùng lam, xong, cho, bo.`)
    const nguon = tins.map((t) => t.id).join(',')
    const them = viec.map((t) => themViec(db, phien, t, { gap, tin: nguon, now }))
    for (const [so, ten] of sua) {
      const v = layViec(db, phien, so)
      // Yêu cầu đổi thì bằng chứng cũ hết giá trị: việc đã xong mở lại.
      const tt = v.trang_thai === 'dang-lam' ? 'dang-lam' : 'cho'
      db.prepare('UPDATE viec SET ten=?, trang_thai=?, ghi_chu=NULL, doi=NULL, gap=max(gap,?), sua=? WHERE phien=? AND so=?').run(tenSach(ten), tt, gap ? 1 : 0, now, phien, v.so)
      ghiNhatKy(db, phien, v.so, `sửa: ${v.ten} → ${tenSach(ten)}`, now)
    }
    for (const so of bo) doiViec(db, phien, so, 'bo', 'user bảo bỏ', {}, now)
    const ket = [them.length && `thêm #${them.join(', #')}`, sua.length && `sửa #${sua.map((s) => s[0]).join(', #')}`, bo.length && `bỏ #${bo.join(', #')}`, khong != null && (ghiChu(khong) ?? 'không phải việc')].filter(Boolean).join('; ')
    for (const t of tins) db.prepare("UPDATE tin SET trang_thai='da-ghi', thay=2, ket=? WHERE id=?").run(ket, t.id)
    return { them, ket }
  })
}

function doiViec(db, phien, so, tt, chu, { doi = null } = {}, now) {
  const v = layViec(db, phien, so)
  db.prepare('UPDATE viec SET trang_thai=?, ghi_chu=?, doi=?, doi_luc=?, sua=? WHERE phien=? AND so=?').run(tt, ghiChu(chu), doi, doi ? now : null, now, phien, v.so)
  ghiNhatKy(db, phien, v.so, `${TRANG_THAI[tt]}${chu ? `: ${ghiChu(chu)}` : ''}`, now)
  return { ...v, trang_thai: tt }
}

/** lam · xong · cho · bo một việc. `xong` bắt buộc nói đã đổi gì. */
export function doi(phien, so, tt, chu, opts = {}, o = {}) {
  const { home, now } = mo(o)
  if (!(tt in TRANG_THAI)) throw new Error(`Trạng thái lạ: ${tt}`)
  if (tt === 'xong' && sach(chu).length < 8) throw new Error('Ghi rõ đã đổi gì và kiểm thế nào, ví dụ: xong 3 "đổi màu nút Lưu, đã xem trên app".')
  if (opts.doi && !sach(chu)) throw new Error('Ghi rõ đang chờ gì.')
  return giaoDich((db) => doiViec(db, phien, so, tt, chu, opts, now), { home })
}

export const them = (phien, ten, { gap = false } = {}, o = {}) => {
  const { home, now } = mo(o)
  return voiKho(phien, { home, now }, (db) => themViec(db, phien, ten, { gap, now }))
}

/** User bảo dừng hết: giữ việc trong sổ ở trạng thái chờ user, đóng mọi tin chưa ghi. */
export function dungHet(phien, lyDo, o = {}) {
  const { home, now } = mo(o)
  return voiKho(phien, { home, now }, (db) => {
    const ds = viecMo(db, phien)
    for (const v of ds) doiViec(db, phien, v.so, 'cho', lyDo || 'user bảo dừng', { doi: 'user' }, now)
    db.prepare("UPDATE tin SET trang_thai='da-ghi', thay=2, ket='user bảo dừng' WHERE phien=? AND trang_thai<>'da-ghi' AND hang=0 AND thay=2").run(phien) // tin AI chưa nhận đủ thì để lại, có thể là "làm tiếp đi"
    return ds.length
  })
}

/** Bàn giao: chuyển việc còn mở sang phiên khác, đánh số lại theo sổ bên đó. */
export function chuyen(phien, den, o = {}) {
  const { home, now } = mo(o)
  if (!den || den === phien) throw new Error('Cần mã phiên nhận, khác phiên này.')
  if (den.startsWith(CHILD)) throw new Error('Không chuyển sổ sang luồng con. Luồng con nhận việc qua brief.')
  const khoDen = docTruoc(den, { home, now }) // phiên nhận phải có thật trong T3, sai mã ⇒ ném lỗi trước khi đụng sổ
  return voiKho(phien, { home, now }, (db) => {
    const sot = tinMoi(db, phien)
    if (sot.length) throw new Error(`Còn ${sot.length} tin chưa ghi sổ (${sot.map((t) => maTin(t.id)).join(', ')}). Ghi bằng nhan trước rồi hãy chuyển.`)
    doiSoat(db, den, khoDen, now)
    const ds = viecMo(db, phien)
    for (const v of ds) {
      const so = themViec(db, den, v.ten, { gap: Boolean(v.gap), tin: v.tin, now })
      db.prepare('UPDATE viec SET ghi_chu=?, doi=?, doi_luc=? WHERE phien=? AND so=?').run(v.ghi_chu, v.doi === 'user' ? 'user' : null, v.doi === 'user' ? now : null, den, so)
      doiViec(db, phien, v.so, 'bo', `đã chuyển sang phiên khác, việc #${so}`, {}, now)
    }
    return ds.length
  })
}

/** Toàn bộ sổ của phiên, cho lệnh xem. */
export function xem(phien, o = {}) {
  const { home, now } = mo(o)
  return voiKho(phien, { home, now }, (db, { text, kho }) => {
    return {
      bat: kho.mode !== null,
      mo: viecMo(db, phien),
      het: db.prepare(`SELECT * FROM viec WHERE phien=? AND NOT ${OPEN} ORDER BY sua DESC`).all(phien),
      tin: db.prepare("SELECT * FROM tin WHERE phien=? AND trang_thai<>'da-ghi' ORDER BY luc, id").all(phien).map((t) => ({ ...t, dong: dongTin(t, text) })),
    }
  })
}

/** Nguyên văn một tin, đọc từ T3 (dòng có khoá bị che). */
export function doc(phien, ma, o = {}) {
  const { home, now } = mo(o)
  return voiKho(phien, { home, now }, (db, { text }) => {
    const t = timTin(db, phien, ma)
    if (!text.has(t.id)) throw new Error('Không đọc được chữ của tin này trong T3.')
    db.prepare('UPDATE tin SET thay=2 WHERE id=?').run(t.id)
    return hideKeys(text.get(t.id)) || '(tin không có chữ, có thể là ảnh hoặc file)'
  })
}

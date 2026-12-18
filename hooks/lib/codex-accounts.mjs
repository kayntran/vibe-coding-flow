// Nhiều tài khoản Codex trên một máy (chốt 0ufuusz3): mỗi tài khoản là một thư mục CODEX_HOME có auth.json
// (~/.codex, ~/.codex-2, ~/.codex-cong-ty…). Kit gọi Codex làm việc phụ (soát code, soát plan, tìm lỗi) ⇒ thử tài khoản
// chưa bị ghi là hết lượt; hết lượt ⇒ ghi lại tới lúc mở lại, báo một dòng, sang tài khoản kế. Chỉ áp cho lượt kit gọi,
// không đụng phiên Codex user đang chat (chốt ez3k9cjd). Không đọc nội dung auth.json, chỉ xem file có tồn tại.
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const DEFAULT_WAIT_MS = 60 * 60 * 1000
const MAX_WAIT_MS = 40 * 24 * 60 * 60 * 1000 // gói miễn phí có thể khoá cả tháng
const MIN_WAIT_MS = 60_000
const UNIT_MS = { d: 86_400_000, h: 3_600_000, m: 60_000, s: 1_000 }
// Một cụm "số + đơn vị": ngày, giờ, phút, giây (giây: "Resets in 30h20m57s" của Antigravity, "in 45s").
const UNIT = String.raw`d(?:ays?)?|h(?:ours?|rs?)?|m(?:in(?:ute)?s?)?|s(?:ec(?:ond)?s?)?`
// Các cụm nối bằng dấu phẩy, "and" hoặc khoảng trắng (mỗi cụm một dấu nối, không lặp lồng ⇒ không backtrack bùng nổ; "30m dan" không khớp).
const SPAN = String.raw`(?:\d+\s*(?:${UNIT})(?![a-z])(?:\s*,\s*(?:and\s+)?|\s+(?:and\s+)?)?)+`
// Mốc ISO 8601 có giờ: 2026-12-20T15:30:00Z, 2026-12-20T15:30:00+07:00 (không có múi ⇒ giờ máy).
const ISO = String.raw`\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?`
// Động từ báo giờ mở lại — mọi mốc giờ (ngày, ISO, giờ trần) chỉ nhận ngay sau cụm này, để mốc giờ trong dòng nhật ký thường không bị hiểu nhầm.
const REOPEN = String.raw`\b(?:try again|resets?|available again)`
// Múi giờ: "UTC", "GMT", "+07:00", "-0530", "GMT-0500", "UTC+7", "UTC+07:00" (có ranh giới cuối để không cắt "-10000" hay "UTCX").
const TZ = String.raw`(?:(?:UTC|GMT)(?:\s*[+-]\d{1,2}(?::?\d{2})?)?|[+-]\d{1,2}(?::?\d{2})?)(?![a-z\d:])`
// Tên múi giờ kit không quy đổi được, đứng ngay sau mốc giờ ("9:38 PM PST", "(America/New_York)") ⇒ bỏ mốc đó thay vì hiểu nhầm là giờ máy.
// Phân biệt hoa thường (viết tắt in hoa 2–5 chữ hoặc tên IANA Khu_vuc/Thanh_pho); UTC/GMT đã nằm trong TZ.
const UNKNOWN_TZ = /^\s*\(?(?:(?!(?:UTC|GMT)(?![A-Za-z]))[A-Z]{2,5}(?![A-Za-z])|[A-Z][A-Za-z_]+\/[A-Za-z_])/
// Ngày cụ thể "Dec 5th, 2026" + giờ tuỳ chọn ", 1:53 PM" / " at 13:53:05" + múi giờ tuỳ chọn (đặt \s* bên trong nhóm AM/PM để không tạo hai \s* kề nhau).
const DAY = String.raw`[A-Z][a-z]{2,8}\.?\s+\d{1,2}(?:st|nd|rd|th)?,?\s+\d{4}`
const DAY_TIME = String.raw`,?\s+(?:at\s+)?\d{1,2}:\d{2}(?::\d{2})?(?:\s*[AP]M)?`
// Giờ không kèm ngày: "9:38 PM", "21:38", "21:38:05", "9pm"; bắt buộc có :phút hoặc AM/PM ngay sau giờ (lookahead), để cụm như
// "resets 1/day" không chiếm chỗ của giờ thật phía sau. Múi giờ bắt buộc có khoảng trắng hoặc "(" đứng trước (tránh "09:00-10:00" ăn nhầm "-10:00").
const CLOCK_BODY = String.raw`(\d{1,2})(?=:\d{2}|\s*[AP]M(?![a-z]))(?::(\d{2}))?(?::(\d{2}))?(?:\s*([AP]M))?(?![a-z\d:])(?:(?:\s+\(?|\()(${TZ})\)?)?`
// Mẫu "chỉ một giá trị" (--den) so trên chuỗi đã trim, chỉ chấm cuối tuỳ chọn: không để hai \s* kề nhau ở đuôi (chuỗi dài khoảng trắng
// từng làm regex chạy cả chục giây).
const RE = {
  date: new RegExp(String.raw`${REOPEN}\s+(?:at|on)\s+(${DAY})(${DAY_TIME})?(?:(?:\s+\(?|\()(${TZ})\)?)?`, 'gi'), // 1 ngày · 2 giờ · 3 múi; duyệt mọi khớp
  // ISO chỉ nhận khi đứng một mình, ngay sau động từ mở lại, hoặc "until" ngay sau chữ hết lượt ("limit hit until …"):
  // mốc giờ trong dòng nhật ký ("failed at <ISO>", "Token valid until <ISO>") không phải giờ mở lại.
  iso: new RegExp(String.raw`${REOPEN}\s+(?:(?:at|on|until|after)\s+)?(${ISO})|\b(?:quota|limit|blocked|locked)(?:\s+(?:hit|reached|exceeded|exhausted))?\s+until\s+(${ISO})`, 'i'),
  isoAlone: new RegExp(String.raw`^(${ISO})\.?$`, 'i'),
  clock: new RegExp(String.raw`${REOPEN}(?:\s+at)?\s+${CLOCK_BODY}`, 'gi'), // duyệt mọi khớp: mốc đầu hỏng (múi lạ…) thì xét mốc sau
  clockAlone: new RegExp(String.raw`^(?:at\s+)?${CLOCK_BODY}\.?$`, 'i'),
  span: new RegExp(String.raw`${REOPEN}[^.\n]*?\bin\s+(${SPAN})`, 'i'),
  spanAlone: new RegExp(String.raw`^(?:in\s+)?(${SPAN})\.?$`, 'i'), // chỉ một khoảng thời gian: "30m", "2h15m", "1d 2h"
}
const clampWait = (ms) => Math.min(Math.max(ms, MIN_WAIT_MS), MAX_WAIT_MS)
function spanMs(text) {
  let ms = 0
  for (const [, n, u] of text.matchAll(/(\d+)\s*([dhms])/gi)) ms += Number(n) * UNIT_MS[u.toLowerCase()]
  return ms
}

/** "+07:00" / "-0530" / "GMT-0500" / "UTC+7" / "UTC" ⇒ độ lệch so với UTC (ms); không có múi ⇒ null (giờ máy); múi sai (> 14 giờ) ⇒ NaN. */
function offsetMs(tz) {
  if (!tz) return null
  const m = /([+-])(\d{1,2})(?::?(\d{2}))?$/.exec(tz)
  if (!m) return 0 // UTC / GMT
  if (Number(m[2]) > 14 || Number(m[3] ?? 0) > 59) return NaN
  return (m[1] === '-' ? -1 : 1) * (Number(m[2]) * 60 + Number(m[3] ?? 0)) * 60_000
}

/** Ngày cụ thể (khớp RE.date trong chuỗi src) ⇒ mốc ms: múi giờ ghi kèm ⇒ quy đổi; không múi ⇒ giờ máy; tên múi lạ ngay sau khi chưa có múi ⇒ NaN. */
function dateAt(m, src) {
  if (!m[3] && UNKNOWN_TZ.test(src.slice(m.index + m[0].length))) return NaN
  const text = `${m[1]}${m[2] ?? ''}`.replace(/(\d)(?:st|nd|rd|th)/i, '$1').replace(/,?\s+at\s+/i, ' ').replace(/\.(?=\s)/, '').trim()
  const off = offsetMs(m[3]?.toUpperCase())
  return off === null ? Date.parse(text) : Date.parse(`${text} UTC`) - off
}

/** Giờ không kèm ngày (khớp trong chuỗi src) ⇒ lần tới giờ đó (hôm nay theo giờ máy hoặc múi giờ ghi trong chuỗi; đã qua ⇒ ngày mai). Giờ sai ⇒ null. */
function nextClock(m, now, src = '') {
  if (!m[2] && !m[4]) return null // "try again at 9" không phút, không AM/PM ⇒ không phải giờ
  if (!m[5] && UNKNOWN_TZ.test(src.slice(m.index + m[0].length))) return null // "9:38 PM PST": không đoán là giờ máy (nhưng "-0800 (PST)" đã có múi rõ)
  let h = Number(m[1])
  const min = Number(m[2] ?? 0), sec = Number(m[3] ?? 0)
  if (m[4]) {
    if (h < 1 || h > 12) return null
    h = (h % 12) + (/^p/i.test(m[4]) ? 12 : 0)
  }
  if (h > 23 || min > 59 || sec > 59) return null
  const off = offsetMs(m[5]?.toUpperCase())
  if (Number.isNaN(off)) return null
  if (off === null) {
    const d = new Date(now)
    d.setHours(h, min, sec, 0)
    if (d.getTime() <= now) d.setDate(d.getDate() + 1)
    return d.getTime()
  }
  const d = new Date(now + off) // đồng hồ "tường" của múi giờ đó, đọc bằng getUTC*
  d.setUTCHours(h, min, sec, 0)
  if (d.getTime() - off <= now) d.setUTCDate(d.getUTCDate() + 1)
  return d.getTime() - off
}

export const statePath = (home = os.homedir()) => path.join(home, '.claude', 'cache', 'codex-het-luot.json')

/** Tên ngắn cho user: ~/.codex ⇒ "1", ~/.codex-2 ⇒ "2", ~/.codex-cong-ty ⇒ "cong-ty". */
export function label(dir) {
  const b = path.basename(dir)
  return b === '.codex' ? '1' : b.replace(/^\.codex-/, '')
}

/**
 * Danh sách tài khoản theo thứ tự thử: FLOW_CODEX_HOMES (cách nhau bằng path.delimiter) nếu có; không thì CODEX_HOME
 * hiện tại (hoặc ~/.codex) trước, rồi các ~/.codex-* có auth.json theo tên.
 */
export function listHomes({ env = process.env, home = os.homedir(), exists = fs.existsSync, readdir = fs.readdirSync } = {}) {
  const hasAuth = (d) => exists(path.join(d, 'auth.json'))
  if (env.FLOW_CODEX_HOMES) {
    return [...new Set(env.FLOW_CODEX_HOMES.split(path.delimiter).filter(Boolean).map((d) => path.resolve(d)))].filter(hasAuth)
  }
  const first = path.resolve(env.CODEX_HOME || path.join(home, '.codex'))
  let others = []
  try { others = readdir(home).filter((n) => /^\.codex(?:-[\w.-]+)?$/.test(n)).sort().map((n) => path.join(home, n)) } catch {}
  const all = [...new Set([first, ...others.map((d) => path.resolve(d))])]
  return all.filter((d, i) => (i === 0 && exists(d)) || hasAuth(d))
}

/**
 * Thời gian chờ tới lúc mở lại: "try again in 2 days 3 hours" / "in 45 minutes" / "in 1h 20m" / "Resets in 30h20m57s", ngày cụ thể
 * "try again at Dec 5th, 2026 1:53 PM" (giờ máy; có thể kèm giây và múi giờ "UTC", "GMT-0500", "UTC+07:00") [KIỂM 2026-11-08, Codex gói miễn phí], giờ không kèm ngày
 * "try again at 9:38 PM" / "Resets at 21:38" / "resets at 9pm (UTC)" / chỉ "21:38" (lần tới giờ đó, đã qua ⇒ ngày mai) [KIỂM 2026-12-18, Codex],
 * mốc ISO 8601 (một mình, sau try again/resets/available again, hoặc "<quota|limit…> until <ISO>"),
 * hoặc chỉ một khoảng thời gian ("30m", "2h15m", "1d 2h" — user/script truyền `--den`). Tối thiểu 1 phút, tối đa 40 ngày.
 * Không đọc được, hoặc mốc giờ kèm tên múi lạ ("9:38 PM PST", "(America/New_York)") ⇒ 1 giờ.
 */
export function waitMs(text, now = Date.now()) {
  const s = String(text ?? '')
  const alone = s.trim()
  const until = (t) => (Number.isFinite(t) && t > now ? clampWait(t - now) : null)
  for (const at of s.matchAll(RE.date)) {
    const fromDate = until(dateAt(at, s))
    if (fromDate) return fromDate
  }
  const iso = RE.isoAlone.exec(alone) ?? RE.iso.exec(s)
  const fromIso = iso && until(Date.parse(iso[1] ?? iso[2]))
  if (fromIso) return fromIso
  const clocks = [...[...s.matchAll(RE.clock)].map((m) => [m, s]), [RE.clockAlone.exec(alone), alone]]
  for (const [clock, src] of clocks) {
    const fromClock = clock && until(nextClock(clock, now, src) ?? NaN)
    if (fromClock) return fromClock
  }
  const m = RE.span.exec(s) ?? RE.spanAlone.exec(alone)
  return m ? clampWait(spanMs(m[1])) : DEFAULT_WAIT_MS
}

export function readState(file = statePath()) {
  try {
    const j = JSON.parse(fs.readFileSync(file, 'utf8'))
    return j && typeof j === 'object' && !Array.isArray(j) ? j : {}
  } catch { return {} }
}

// Đổi đúng một mục: đọc lại sổ ngay trước khi ghi (lượt Codex khác có thể vừa ghi tài khoản khác), ghi qua file tạm rồi rename.
/** Khoá sổ cho một thư mục tài khoản: đường dẫn tuyệt đối; Windows không phân biệt hoa thường ⇒ hạ chữ thường. Mọi nơi đọc/ghi sổ dùng hàm này. */
export const homeKey = (p, platform = process.platform) => (platform === 'win32' ? path.resolve(p).toLowerCase() : path.resolve(p))

// Windows: rename đè file đang bị tiến trình khác đọc/đè cùng lúc báo EPERM/EACCES/EBUSY thoáng qua ⇒ thử lại với nghỉ ngắn tăng dần.
const RENAME_BUSY = new Set(['EPERM', 'EACCES', 'EBUSY'])
const RENAME_TRIES = 20
const sleepSync = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms)
const isDir = (p) => { try { return fs.statSync(p).isDirectory() } catch { return false } }

/**
 * Ghi JSON nguyên tử: file tạm (tên có hậu tố ngẫu nhiên) cạnh đích rồi rename (người đọc không bao giờ thấy file viết dở).
 * Trên Windows rename bị khoá thoáng qua ⇒ thử lại tới 20 lần có jitter (~1,5 giây tối đa); đích là thư mục ⇒ hỏng ngay, không chờ.
 * Lỗi ⇒ dọn file tạm, ném lỗi. opts.platform / opts.rename chỉ để test.
 */
export function writeJsonAtomic(file, data, { platform = process.platform, rename = fs.renameSync } = {}) {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  const tmp = `${file}.${process.pid}.${Date.now()}.${crypto.randomBytes(4).toString('hex')}.tmp`
  try {
    fs.writeFileSync(tmp, `${JSON.stringify(data, null, 2)}\n`)
    for (let i = 1; ; i++) {
      try { rename(tmp, file); break } catch (e) {
        if (platform !== 'win32' || !RENAME_BUSY.has(e?.code) || i >= RENAME_TRIES || isDir(file)) throw e
        sleepSync(Math.min(10 * i, 80) + (crypto.randomBytes(1)[0] % 15))
      }
    }
  } catch (e) {
    try { fs.rmSync(tmp, { force: true, maxRetries: 3, retryDelay: 20 }) } catch {}
    throw e
  }
}

function updateState(file, dir, entry) {
  try {
    const state = readState(file)
    const k = homeKey(dir)
    const same = Object.keys(state).filter((x) => homeKey(x) === k)
    if (!entry && !same.length) return
    for (const x of same) delete state[x]
    if (entry) state[k] = entry
    writeJsonAtomic(file, state)
  } catch {} // không ghi được ⇒ lần sau thử lại từ đầu, không hỏng lượt gọi
}

/** Ghi tài khoản `dir` hết lượt tới giờ mở lại đọc từ `text` (dùng cả khi phiên Codex trong Paseo báo hết lượt). Trả mốc mở lại. */
export function markSpent(dir, text, { file = statePath(), now = Date.now() } = {}) {
  const until = now + waitMs(text, now)
  updateState(file, path.resolve(dir), { until, at: new Date(now).toISOString() })
  return until
}

// Hết lượt thật chỉ nằm ở dòng lỗi cuối của Codex ("ERROR: You've hit your usage limit…"), không phải ở prompt hay đầu ra lệnh
// mà Codex in lại trong nhật ký (prompt có chữ "usage limit" không được làm khoá tài khoản). "rate limit"/429 là nghẽn thoáng qua,
// Codex tự thử lại ⇒ không đổi tài khoản.
const QUOTA_STRICT = /usage[ _]limit|hit your (?:usage )?limit|quota (?:exceeded|exhausted|reached)|insufficient[ _]quota|out of (?:credits|usage)/i
const ERROR_LINE = /^\s*(?:ERROR|Error|error)\b|usage_limit_reached|insufficient_quota/
export function quotaText(r) {
  if (r.timedOut || r.error) return null
  const tail = `${r.stderr ?? ''}\n${String(r.stdout ?? '').slice(-2000)}`.replace(/\r/g, '').split('\n').slice(-40)
  const lines = tail.filter((l) => ERROR_LINE.test(l) && QUOTA_STRICT.test(l))
  return lines.length ? lines.join('\n') : null
}

/** Tài khoản còn lượt trước (giữ thứ tự), tài khoản đang hết lượt xếp sau theo giờ mở lại sớm nhất. */
export function order(homes, state, now = Date.now()) {
  const byKey = new Map(Object.entries(state ?? {}).map(([k, v]) => [homeKey(k), v]))
  const until = (d) => Number(byKey.get(homeKey(d))?.until ?? 0)
  const live = homes.filter((d) => until(d) <= now)
  const spent = homes.filter((d) => until(d) > now).sort((a, b) => until(a) - until(b))
  return { live, spent, list: [...live, ...spent] }
}

/**
 * runOnce(env) ⇒ { status, stdout, stderr, timedOut, error } (dạng runReviewer). ok(r) ⇒ lượt có kết quả dùng được.
 * Trả kết quả lượt cuối kèm `home`. Lỗi không phải hết lượt ⇒ dừng ngay, không đốt tài khoản khác.
 */
export async function runWithAccounts(runOnce, {
  env = process.env, home = os.homedir(), ok = (r) => r.status === 0, say = () => {}, now = () => Date.now(),
  file = statePath(home), homes = listHomes({ env, home }),
} = {}) {
  if (!homes.length) return { ...(await runOnce(env)), home: null }
  const { live, list: all } = order(homes, readState(file), now())
  // Còn tài khoản có lượt ⇒ chỉ thử các tài khoản đó; hết cả ⇒ thử đúng một tài khoản mở lại sớm nhất.
  const list = live.length ? live : all.slice(0, 1)
  if (!live.length) say(`Codex: mọi tài khoản đều đang hết lượt, vẫn thử tài khoản ${label(list[0])} (mở lại sớm nhất).`)
  let r
  for (let i = 0; i < list.length; i++) {
    const dir = list[i]
    r = await runOnce({ ...env, CODEX_HOME: dir })
    const quota = ok(r) ? null : quotaText(r)
    if (!quota) {
      updateState(file, dir, null)
      return { ...r, home: dir }
    }
    markSpent(dir, quota, { file, now: now() })
    const next = list[i + 1]
    say(next
      ? `Codex: tài khoản ${label(dir)} hết lượt ⇒ đã chuyển sang tài khoản ${label(next)}.`
      : `Codex: tài khoản ${label(dir)} cũng hết lượt — hết tài khoản Codex để thử.`)
  }
  return { ...r, home: list.at(-1), quota: true }
}

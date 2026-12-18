#!/usr/bin/env node
// khoa: lối vào khoá chung của máy cho Claude, Codex, Gemini. Máy có VaultDock ⇒ khoá ở VaultDock (AI xin bằng hub__request_secret,
// chạy lệnh bằng `vaultdock hub run -- <lệnh>`); máy chưa có hoặc VaultDock không nhận ⇒ rơi về kho-khoá (~/.claude/kho-khoa.env, dự phòng).
// VAULTDOCK_BIN=<đường dẫn> chỉ chỗ VaultDock; VAULTDOCK_BIN= (rỗng) ép dùng kho-khoá.
// Như AgentKit (chốt i0ggtaf3): khoá user dán vào chat không bị che hay chặn; hook chỉ nhắc AI không in giá trị ra câu trả lời.
//   prompt                      hook UserPromptSubmit (JSON stdin): tin có khoá hoặc nhắc tới khoá ⇒ thêm lời nhắc (không chặn)
//   luu <TÊN> -                 cất khoá, giá trị qua stdin (không đặt khoá trên dòng lệnh): VaultDock, lỗi ⇒ kho-khoá
//   ds [thư mục dự án]          TÊN khoá trong VaultDock, kho-khoá và .env của dự án (không in giá trị)
//   lay <TÊN> [thư mục dự án] [--as TÊN_ENV]  VaultDock đang chạy ⇒ không ghi file, chỉ cách chạy lệnh qua VaultDock; không thì chép khoá
//                               từ kho-khoá vào .env.local (nếu có) hoặc .env của dự án; trong repo git mà file đó chưa bị bỏ qua ⇒
//                               thêm vào .gitignore ở gốc repo
//   thay <TÊN> <TÊN_2>          khoá mới đang mang tên TÊN_2 thay cho TÊN trong kho-khoá (VaultDock: `luu <TÊN> -` ghi đè thẳng)
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { scanLine } from './lib/secrets.mjs'

const NAME_RE = /^[A-Za-z_][A-Za-z0-9_]*$/

export const vaultPath = (home = os.homedir()) => path.join(home, '.claude', 'kho-khoa.env')
const read = (f) => { try { return fs.readFileSync(f, 'utf8') } catch { return '' } }
const namesOf = (text) => text.split(/\r?\n/).map((l) => /^([A-Za-z_][A-Za-z0-9_]*)=/.exec(l)?.[1]).filter(Boolean)
const valueOf = (text, name) => text.split(/\r?\n/).find((l) => l.startsWith(`${name}=`))?.slice(name.length + 1)

// VaultDock: lệnh dạng mảng [chương trình, ...đối số đầu] (test truyền [node, vaultdock-giả]); null = máy không có.
// Chỉ tin chỗ cài của chính VaultDock, không tìm trên PATH (PATH có thể chứa node_modules/.bin của dự án ⇒ chạy nhầm chương trình
// cùng tên và đưa khoá cho nó): VAULTDOCK_BIN (đường dẫn tuyệt đối; rỗng ⇒ tắt), %LOCALAPPDATA%/Programs/VaultDock trên Windows,
// /Applications/VaultDock.app trên macOS. Linux hoặc chỗ cài khác ⇒ đặt VAULTDOCK_BIN. Chỉ kiểm file có mặt (nhanh, chạy được trong hook mỗi tin).
const isFile = (p) => { try { return fs.statSync(p).isFile() } catch { return false } }
export function vaultdockCmd(env = process.env, platform = process.platform) {
  const bins = env.VAULTDOCK_BIN !== undefined ? [env.VAULTDOCK_BIN]
    : platform === 'win32' ? (env.LOCALAPPDATA ? ['vaultdock.com', 'vaultdock.exe'].map((n) => path.join(env.LOCALAPPDATA, 'Programs', 'VaultDock', n)) : [])
      : platform === 'darwin' ? ['/Applications/VaultDock.app/Contents/MacOS/vaultdock'] : []
  const bin = bins.find((b) => b && path.isAbsolute(b) && isFile(b))
  return bin ? [bin] : null
}
const vdName = (vd) => (vd.length === 1 ? vd[0].replaceAll('\\', '/') : 'vaultdock')
const vdRun = (vd, args, input) => spawnSync(vd[0], [...vd.slice(1), ...args], { encoding: 'utf8', input, timeout: 15000, windowsHide: true })
// Một dòng lỗi của VaultDock để báo lại; dòng chứa bất kỳ đoạn 6 ký tự nào của khoá (hoặc cả khoá nếu ngắn hơn) ⇒ thay bằng câu cố định.
const vdWhy = (stderr, v) => {
  const line = (stderr || '').split(/\r?\n/).find((l) => l.trim()) ?? ''
  const bits = v.length <= 6 ? [v] : Array.from({ length: v.length - 5 }, (_, i) => v.slice(i, i + 6))
  return !line ? 'lỗi không rõ' : bits.some((b) => line.includes(b)) ? 'lỗi có chứa giá trị khoá, đã giấu' : line.slice(0, 160)
}
const vdNames = (vd) => {
  const r = vdRun(vd, ['hub', 'secret', 'list'])
  if (r.status !== 0) return null
  // Danh sách phải đủ: có mảng items, mục nào cũng có tên hợp lệ; thiếu ⇒ coi như VaultDock không trả lời (lay không chép ra file).
  try {
    const items = JSON.parse(r.stdout).items
    const names = Array.isArray(items) ? items.map((i) => i?.name) : null
    return names && names.every((n) => typeof n === 'string' && NAME_RE.test(n)) ? names : null
  } catch { return null }
}
const vdUse = (vd) => `chạy lệnh dự án bằng "${vdName(vd)} hub run -- <lệnh>" (VaultDock bơm khoá lúc chạy, không ghi file)`

// File chứa khoá chỉ chủ máy đọc/ghi (0600; Windows bỏ qua mode, thư mục user đã giới hạn quyền); file có sẵn cũng được siết lại.
function upsert(file, name, value) {
  const lines = read(file).split(/\r?\n/).filter((l) => l !== '')
  const at = lines.findIndex((l) => l.startsWith(`${name}=`))
  if (at >= 0) lines[at] = `${name}=${value}`
  else lines.push(`${name}=${value}`)
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, `${lines.join('\n')}\n`, { mode: 0o600 })
  try { fs.chmodSync(file, 0o600) } catch {}
}

const envFileOf = (dir) => (fs.existsSync(path.join(dir, '.env.local')) ? path.join(dir, '.env.local') : path.join(dir, '.env'))

// Gốc repo git chứa dir (đi ngược lên thư mục cha: dự án con trong monorepo vẫn được bảo vệ), không có ⇒ null.
function gitRoot(dir) {
  for (let d = path.resolve(dir); ; d = path.dirname(d)) {
    if (fs.existsSync(path.join(d, '.git'))) return d
    if (path.dirname(d) === d) return null
  }
}

// File .env vừa ghi khoá phải bị git bỏ qua; chưa ⇒ thêm vào .gitignore ở gốc repo (đường dẫn tương đối, dạng /).
function guardGit(dir, envFile) {
  const root = gitRoot(dir)
  if (!root) return ''
  const rel = path.relative(root, envFile).replaceAll('\\', '/')
  // Đã nằm trong git (commit hoặc add trước đó) ⇒ .gitignore không cứu được: báo để bỏ theo dõi trước khi commit tiếp.
  const tracked = spawnSync('git', ['-C', root, 'ls-files', '--error-unmatch', '--', rel], { encoding: 'utf8', windowsHide: true }).status === 0
  if (tracked) return ` ⚠ ${rel} đang nằm trong git: phải bỏ nó khỏi git (giữ file trên máy) trước lần commit sau, kẻo khoá lên GitHub.`
  const chk = spawnSync('git', ['-C', root, 'check-ignore', '-q', '--', rel], { encoding: 'utf8', windowsHide: true })
  if (chk.status === 0) return ''
  const ignoreFile = path.join(root, '.gitignore')
  const ignore = read(ignoreFile)
  const base = path.basename(envFile)
  const covered = !rel.includes('/') && ignore.split(/\r?\n/).map((l) => l.trim())
    .some((l) => l === base || l === '.env*' || l === '*.env' || (base !== '.env' && l === '.env.*'))
  if (covered) return ''
  const line = rel.includes('/') ? `/${rel}` : rel
  fs.writeFileSync(ignoreFile, `${ignore}${ignore === '' || ignore.endsWith('\n') ? '' : '\n'}${line}\n`)
  return ` Đã thêm ${line} vào .gitignore.`
}

// Tin có khoá hoặc nhắc tới khoá ⇒ nhắc AI không in giá trị ra câu trả lời (chốt i0ggtaf3, như AgentKit: không che, không chặn tin).
// Không bao giờ chép chữ trong tin hay giá trị khoá vào lời nhắc.
// Chỉ nhắc khi có khoá thật hoặc dấu hiệu đưa khoá: mẫu khoá đã biết (scanLine); "TÊN_KEY=giá trị dài" (cả DEEPSEEK_API_KEY=, CLIENT_SECRET=,
// "key: abc…"); cụm rõ nghĩa như "API key", "mật khẩu", "khoá bí mật". Chữ thường gặp ("khoá nút Lưu", "giới hạn token", "đọc .env") không tính.
const KEY_ASSIGN = /(?<![A-Za-z])(?:[A-Za-z0-9]+_)*(?:api_?key|key|secret|token|password|passwd|pwd)\s*[=:]\s*["']?[^\s"']{8,}/i
const KEY_PHRASE = /\bapi[ _-]?key\b|\bprivate key\b|\bsecret key\b|\baccess token\b|mật khẩu|khoá bí mật|khóa bí mật|khoá api|khóa api/i
const hasKey = (text) => {
  const t = text.normalize('NFC')
  return KEY_ASSIGN.test(t) || KEY_PHRASE.test(t) || t.split(/\r?\n/).some((l) => scanLine(l).length > 0)
}
// Máy không có VaultDock: lời nhắc cũ (kho-khoá).
export const REMINDER = 'Nhắc bảo mật: không viết giá trị khoá, token, mật khẩu, JWT hay private key ra câu trả lời, kể cả khi user vừa dán. ' +
  'Nói bằng tên (vd "đã lưu OPENAI_API_KEY") hoặc [đã che]. Cần dùng khoá cho lệnh thì đưa qua kho khoá ' +
  '(`node ~/.claude/hooks/khoa.mjs luu <TÊN> -` với giá trị qua stdin, rồi `lay <TÊN>`), chỉ báo thành công/thất bại.'
export const REMINDER_VAULTDOCK = 'Nhắc bảo mật: không viết giá trị khoá, token, mật khẩu, JWT hay private key ra câu trả lời, kể cả khi user vừa dán. ' +
  'Nói bằng tên (vd "đã lưu OPENAI_API_KEY") hoặc [đã che]. Máy có VaultDock: user dán khoá ⇒ cất bằng ' +
  '`node ~/.claude/hooks/khoa.mjs luu <TÊN> -` (giá trị qua stdin, tự vào VaultDock); cần dùng khoá ⇒ gọi hub__request_secret với tên khoá ' +
  'rồi chạy lệnh dự án bằng `vaultdock hub run -- <lệnh>`; không chép khoá ra .env (công cụ chỉ đọc .env ⇒ hub__write_env). Chỉ báo thành công/thất bại.'

export function promptHook(payload, { vd = vaultdockCmd() } = {}) {
  const text = typeof payload?.prompt === 'string' ? payload.prompt : ''
  if (!text || !hasKey(text)) return null
  return { hookSpecificOutput: { hookEventName: 'UserPromptSubmit', additionalContext: vd ? REMINDER_VAULTDOCK : REMINDER } }
}

/** Cất khoá `value` dưới tên `name` (ghi đè nếu đã có): VaultDock nếu máy có và nhận, không thì kho-khoá. Không in giá trị. */
export function luu(name, value, { vault = vaultPath(), vd = vaultdockCmd() } = {}) {
  if (!NAME_RE.test(name ?? '')) throw new Error(`tên "${name}" không hợp lệ: chỉ chữ, số và _`)
  const v = String(value ?? '').trim()
  if (!v || /[\r\n]/.test(v)) throw new Error('giá trị khoá rỗng hoặc nhiều dòng (đưa đúng một dòng qua stdin)')
  let why = ''
  if (vd) {
    const r = vdRun(vd, ['hub', 'secret', 'set', name], v)
    if (r.status === 0) return `Đã cất ${name} vào VaultDock. Dùng: gọi hub__request_secret với ${name}, ${vdUse(vd)}.`
    // Chỉ rơi về kho-khoá khi chắc chắn VaultDock chưa cất: không khởi động được, hoặc tự báo từ chối ("vaultdock: <mã>: …", thoát
    // bình thường). Hết giờ, bị ngắt, tràn bộ đệm… ⇒ không biết đã cất chưa: không ghi thêm bản khoá dạng chữ thường.
    const notStarted = ['ENOENT', 'EACCES', 'EPERM'].includes(r.error?.code)
    const refused = !r.error && !r.signal && r.status === 1 && /^vaultdock: [a-z_]+:/m.test(r.stderr || '')
    if (!notStarted && !refused) {
      throw new Error(`VaultDock không trả lời rõ, chưa biết đã cất ${name} chưa (chưa ghi vào kho-khoá). Chạy "khoa.mjs ds" xem có ${name} chưa rồi thử lại.`)
    }
    why = ` (VaultDock không nhận: ${notStarted ? `không chạy được (${r.error.code})` : vdWhy(r.stderr, v)})`
  }
  upsert(vault, name, v)
  return `Đã cất ${name} vào kho-khoá${why}. Chép vào dự án: "khoa.mjs lay ${name}".`
}

export function ds(dir, { vault = vaultPath(), vd = vaultdockCmd() } = {}) {
  const env = envFileOf(dir)
  const kho = namesOf(read(vault)).join(', ') || '(trống)'
  const local = `${env}: ${namesOf(read(env)).join(', ') || '(trống)'}`
  if (!vd) return `Kho chung: ${kho}\n${local}`
  const names = vdNames(vd)
  return `VaultDock: ${names ? names.join(', ') || '(trống)' : '(không đọc được: VaultDock chưa chạy?)'}\nKho-khoá (dự phòng): ${kho}\n${local}`
}

/** Máy có VaultDock ⇒ chỉ chép từ kho-khoá khi VaultDock trả danh sách và chắc chắn không giữ `name` (khoá VaultDock không nhận,
 * vd quá ngắn); còn lại không ghi file, trả cách dùng. Máy không có VaultDock ⇒ chép khoá `name` của kho-khoá vào .env dưới tên `as`. */
export function lay(name, dir, { vault = vaultPath(), as = name, vd = vaultdockCmd() } = {}) {
  for (const n of [name, as]) if (!NAME_RE.test(n ?? '')) throw new Error(`tên "${n}" không hợp lệ: chỉ chữ, số và _`)
  const value = valueOf(read(vault), name)
  if (vd) {
    const names = vdNames(vd)
    if (!names) {
      throw new Error(`VaultDock không trả lời (chưa chạy?): không chép ${name} ra file. Mở VaultDock rồi thử lại; ` +
        'cần dùng kho-khoá dự phòng thì chạy lại với VAULTDOCK_BIN= (rỗng).')
    }
    if (names.includes(name) || value === undefined) {
      // VaultDock giữ khoá theo đúng tên: không đổi tên lúc bơm, nên --as chỉ báo lại, không xin theo tên đích.
      const rename = as !== name ? ` Dự án đọc biến ${as}: cất khoá vào VaultDock dưới đúng tên ${as} (khoa.mjs luu ${as} -), đừng xin ${as} nếu đó là khoá khác.` : ''
      return `Máy có VaultDock: không chép ${name} ra file. Gọi hub__request_secret với ${name} (chưa có thì VaultDock hỏi user), ` +
        `rồi ${vdUse(vd)}. Công cụ chỉ đọc được .env ⇒ gọi hub__write_env (VaultDock hỏi user trước khi ghi).${rename}`
    }
  }
  if (value === undefined) throw new Error(`kho chung chưa có ${name}; chạy "khoa.mjs ds" để xem các tên đang có`)
  const env = envFileOf(dir)
  upsert(env, as, value)
  return `Đã chép ${name} từ kho chung vào ${env}${as !== name ? ` (tên ${as})` : ''}.${guardGit(dir, env)} Code đọc qua biến môi trường ${as}.`
}

/** Thay khoá trong kho: khoá đang ở tên `from` (vd TÊN_2) chuyển sang tên `to`, bỏ tên `from`. */
export function thay(to, from, { vault = vaultPath() } = {}) {
  for (const n of [to, from]) if (!NAME_RE.test(n ?? '')) throw new Error(`tên "${n}" không hợp lệ: chỉ chữ, số và _`)
  const text = read(vault)
  const value = valueOf(text, from)
  if (value === undefined) throw new Error(`kho chung chưa có ${from}`)
  fs.writeFileSync(vault, `${text.split(/\r?\n/).filter((l) => l !== '' && !l.startsWith(`${from}=`)).join('\n')}\n`, { mode: 0o600 })
  upsert(vault, to, value)
  return `Đã thay ${to} trong kho chung bằng khoá của ${from}. Dự án đang dùng ${to}: chạy "khoa.mjs lay ${to}" để chép bản mới.`
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [cmd, a, b] = process.argv.slice(2)
  try {
    if (cmd === 'prompt') {
      let payload = {}
      try { payload = JSON.parse(fs.readFileSync(0, 'utf8') || '{}') } catch {}
      const out = promptHook(payload)
      if (out) process.stdout.write(JSON.stringify(out))
    } else if (cmd === 'ds') console.log(ds(path.resolve(a ?? process.cwd())))
    else if (cmd === 'lay') {
      const rest = process.argv.slice(4)
      const i = rest.indexOf('--as')
      const as = i >= 0 ? rest[i + 1] : a
      const dir = rest.filter((x, j) => j !== i && j !== i + 1 || i < 0)[0]
      console.log(lay(a, path.resolve(dir ?? process.cwd()), { as }))
    } else if (cmd === 'thay') console.log(thay(a, b))
    else if (cmd === 'luu') {
      if (b !== '-') throw new Error('giá trị khoá đưa qua stdin: khoa.mjs luu <TÊN> - (không đặt khoá trên dòng lệnh)')
      console.log(luu(a, fs.readFileSync(0, 'utf8')))
    } else throw new Error('dùng: khoa.mjs prompt | ds [thư mục dự án] | luu <TÊN> - | lay <TÊN> [thư mục dự án] [--as TÊN_ENV] | thay <TÊN> <TÊN_MỚI_TRONG_KHO>')
  } catch (e) {
    process.stderr.write(`lỗi: ${e.message}\n`)
    process.exitCode = 1
  }
}

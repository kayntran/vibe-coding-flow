#!/usr/bin/env node
// flow-check: MỘT lệnh máy kiểm theo loại dự án (web / Go / Wails / extension + SAST chung). Spec: docs/specs/2026-10-11-flow-v7-nocode (AC-11, AC-43).
//   node hooks/flow-check.mjs [--dir <thư mục dự án>] [--json] [--checkers <file>] [--base <nhánh chính>]
//   ra bảng ĐẠT / KHÔNG / THIẾU / BỎ QUA + lời dặn sửa tiếng Việt. Exit 0 = đạt · 1 = có checker không đạt hoặc thiếu công cụ BẮT BUỘC · 2 = dùng sai / cấu hình hỏng.
//
// Danh sách checker nằm ở kit/checkers.json (mỗi checker { id, stack, title, cmd|internal, args, detect, requires, passOn, timeoutMs, hint, required, install, plan, quietSkip }).
// Đợt 2 (kiến trúc + chất lượng, hooks/lib/arch.mjs):
//   - `internal` gọi hàm của arch.mjs (arch-sync, arch-size). `plan` (đi với `cmd`) = tên hàm trong PLANNERS quyết định LẦN NÀY chạy gì: bỏ qua có lý do,
//     báo không đạt ngay (thiếu cấu hình), hay chạy một/nhiều lệnh với đối số tính từ docs/arch.json, git, baseline (depcruise, go-arch-lint, oasdiff, squawk, golangci-lint).
//   - `quietSkip: true` = không áp dụng (không có docs/arch.json / openapi / migration) thì KHÔNG hiện dòng BỎ QUA nào (bảng của dự án thường giữ nguyên).
//   - `base` = nhánh chính (--base, mặc định main rồi master): resolveBase() → { ref, sha, fork }; file đổi / bản cũ của openapi tính từ `fork` (điểm tách khỏi nhánh chính).
//     Không xác định được base ⇒ checker cần so thì BỎ QUA kèm lời dặn --base; arch-size xét toàn bộ file (không bỏ sót).
// Đợt 3 (hành trình người mới, docs/specs/2026-10-12-flow-v7-dot3 PLAN mục 5): `spec-codes` (SPEC đang mở ↔ app ↔ test, lib/spec-codes.mjs), `web-headers` (header bảo mật web,
//   lib/app-safety.mjs), `ui-rules` (máy kiểm giao diện hooks/ui-check.mjs qua plan `ui-check`: mã thoát 3 ⇒ THIẾU kèm lệnh cài;
//   stack web ⇒ chạy ở roots.web: gốc dự án, riêng Wails là frontend/ nên .claude/ui.json + Playwright nằm ở frontend/), `mv3-manifest` thêm quyền host rộng.
//   args có {kit} = thư mục kit/, {hooks} = thư mục hooks/. Checker nội bộ trả { status:'skip', quiet:true } khi không áp dụng + quietSkip ⇒ không hiện dòng nào.
// Đợt 3 lượt 2 (QA lượt 1): `exclusive: true` = checker tự bật app trên cổng cố định (axe, ui-rules) chạy NỐI TIẾP sau nhóm song song (tranh cổng ⇒ đỏ giả); planner `jscpd`
//   (CLI 5.x, bỏ node_modules/dist qua file cấu hình tạm) và `web-ext` (dự án WXT: lint bản build .output/chrome-mv3; chưa build ⇒ planner trả `missing`).
// Hợp đồng:
//   - THIẾU công cụ ⇒ status 'missing' kèm lệnh cài chính thức; KHÔNG cài ngầm, KHÔNG tính là đạt; chỉ chặn (exit 1) khi checker required.
//   - Mỗi checker chạy có timeout (Node, diệt cả cây tiến trình); trên Windows .cmd chạy qua runCommand của lib/clis.mjs (đối số lạ bị từ chối).
//   - Output của công cụ chỉ chép vài dòng đầu, bỏ mã màu; có dấu hiệu khoá bí mật ⇒ không in lại.
//   - Quét khoá trong bản build dùng lib/secrets.mjs (scanDir build:true).
// Đợt 4 (phát hành + chăm sóc, docs/specs/2026-10-13-flow-v7-dot4, AC-30): `stack` có thể là MẢNG (checker chạy một lần khi dự án có một trong các stack đó; `secret-build` phủ cả web lẫn extension);
//   extension quét bản build MỚI nhất (extensionBuilds: dist/, build/, .output/<trình duyệt>/) thay vì chỉ dist/; `log-secrets` (lib/log-scan.mjs) quét log bài thử (test-results/,
//   playwright-report/, *.log) tìm bí mật — `exclusive` để chạy SAU axe/ui-rules (hai checker này sinh ra log), không có log nào thì không hiện dòng.
// Mẫu web-public (React Router trên Cloudflare Workers, lớp phủ ở kit/templates/web-public): `seo-public` (e2e/seo.spec.ts qua Playwright: tắt JS + giả bot Facebook, thẻ SEO, sitemap, robots, 404 thật, header trên
//   phản hồi thật; chỉ áp dụng khi có react-router.config.*) và `web-headers` không báo đạt giả với trang dựng ở máy chủ (đọc header từ seo-public hoặc báo "chưa kiểm"; xem app-safety.ssrFramework);
//   PORT_BASE (wt-env) ⇒ PORT cho mọi checker tự bật app (appPort); depcruise bỏ import kiểu ./+types/* của react-router typegen (judgeDepcruise).
// Lượt 28/10: `tsc-build` không để rác trong dự án — planner `tsc-build` (chạy `tsc -b --noEmit`, TS cũ thì chạy lại `-b` trơn qua run.retry, rồi xoá file đầu ra mới sinh; xem ghi chú ở TSC_OUTPUT_RE).
//
// runCommand của lib/clis.mjs không có tuỳ chọn cwd ⇒ execIn() đổi cwd của tiến trình đúng lúc spawn (spawn chạy đồng bộ trong executor
// của Promise) rồi trả lại ngay; vì vậy chạy song song vẫn đúng thư mục. resolveBin của clis.mjs chỉ biết 6 CLI cố định ⇒ findTool() riêng ở đây.
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { extensionPermProblems, headerProblems, ssrFramework } from './lib/app-safety.mjs'
import { DEPCRUISE_PKGS, DEPCRUISE_WHERE, goArchLintRuns, depcruiseArgs, depcruiseConfigFile, loadArch, loadBaseline, newGoArchViolations, nodeEngineMessage, nodeEngineProblem, sizeCheck, syncCheck, usesTypeScript } from './lib/arch.mjs'
import { runCommand } from './lib/clis.mjs'
import { scanLogs } from './lib/log-scan.mjs'
import { BUILD_DIRS, extensionBuilds, scanDir, scanText } from './lib/secrets.mjs'
import { openSpecs, parseSpec, specProblems, traceCodes } from './lib/spec-codes.mjs'
import { COND_KEYS, STACKS, detect, findManifest, hasDep, matches, readPackageJson, roots } from './lib/stack.mjs'

const HOOKS_DIR = path.dirname(fileURLToPath(import.meta.url))
export const KIT_DIR = path.resolve(HOOKS_DIR, '..', 'kit')
export const DEFAULT_CHECKERS = path.join(KIT_DIR, 'checkers.json')
const KIT_SLASH = KIT_DIR.replace(/\\/g, '/') // dấu / để qua bộ lọc đối số của .cmd trên Windows
const HOOKS_SLASH = HOOKS_DIR.replace(/\\/g, '/') // {hooks} trong args = thư mục hooks/ của kit (cạnh kit/, không nằm trong kit/)

const DEFAULT_TIMEOUT_MS = 180_000
const MAX_TIMEOUT_MS = 900_000
const VERSION_TIMEOUT_MS = 15_000
const DETAIL_LINES = 8
const DETAIL_WIDTH = 200
const ADVICE_HEAD = 60
const ADVICE_REASON = 160
const ADVICE_WIDTH = 400
const STACK_LABEL = { web: 'web', extension: 'tiện ích trình duyệt', go: 'Go', wails: 'Wails' }

// --- kiểm cấu hình checkers.json ---------------------------------------------------------------------------------------------------

const ID_RE = /^[a-z][a-z0-9-]*$/
const isStr = (v) => typeof v === 'string' && v.trim() !== ''
const isStrArr = (v) => Array.isArray(v) && v.every((x) => typeof x === 'string')
const badRegex = (s) => { try { new RegExp(s); return false } catch { return true } }
// stack của checker: chuỗi, hoặc mảng chuỗi (checker áp dụng khi dự án có MỘT trong các stack đó, chạy một lần).
const stacksOf = (c) => [].concat(c.stack)

function condProblems(cond, p) {
  if (!cond || typeof cond !== 'object' || Array.isArray(cond)) return [`${p}: phải là object`]
  const out = []
  for (const [k, v] of Object.entries(cond)) {
    if (!COND_KEYS.includes(k)) out.push(`${p}: khoá lạ "${k}" (hợp lệ: ${COND_KEYS.join(', ')})`)
    else if (['files', 'deps', 'pkgKeys'].includes(k)) { if (!isStrArr(v) || !v.length) out.push(`${p}.${k}: phải là mảng chuỗi không rỗng`) }
    else if (k === 'grep') { if (!v || !isStr(v.file) || !isStr(v.re) || badRegex(v.re)) out.push(`${p}.grep: cần {file, re} với re là regex hợp lệ`) }
    else if (k === 'not') out.push(...condProblems(v, `${p}.not`))
    else if (!Array.isArray(v) || !v.length) out.push(`${p}.${k}: phải là mảng không rỗng`)
    else v.forEach((c, i) => out.push(...condProblems(c, `${p}.${k}[${i}]`)))
  }
  return out
}

// → mảng lỗi (rỗng = hợp lệ). Mỗi lỗi mở đầu bằng id của checker.
export function validateCheckers(obj) {
  if (!obj || !Array.isArray(obj.checkers) || !obj.checkers.length) return ['checkers: phải là mảng không rỗng']
  const out = []
  const seen = new Set()
  obj.checkers.forEach((c, i) => {
    if (!c || typeof c !== 'object') { out.push(`#${i}: không phải object`); return }
    const w = (m) => out.push(`${isStr(c.id) ? c.id : `#${i}`}: ${m}`)
    if (!isStr(c.id) || !ID_RE.test(c.id)) w('id phải là chữ thường, số, gạch ngang')
    else if (seen.has(c.id)) w('id trùng')
    else seen.add(c.id)
    if (!stacksOf(c).length || !stacksOf(c).every((s) => [...STACKS, 'all'].includes(s))) w(`stack phải là một trong ${[...STACKS, 'all'].join(', ')} (hoặc mảng các stack đó)`)
    if (!isStr(c.title)) w('thiếu title')
    if (!isStr(c.hint)) w('thiếu hint (lời dặn sửa)')
    if (typeof c.required !== 'boolean') w('required phải là true hoặc false')
    if ((c.cmd === undefined) === (c.internal === undefined)) w('cần đúng một trong cmd hoặc internal')
    if (c.internal !== undefined && !isStr(c.internal)) w('internal phải là chuỗi')
    if (c.plan !== undefined && (!isStr(c.plan) || c.cmd === undefined)) w('plan phải là chuỗi (tên trong PLANNERS) và chỉ đi với cmd')
    if (c.quietSkip !== undefined && typeof c.quietSkip !== 'boolean') w('quietSkip phải là true hoặc false')
    if (c.exclusive !== undefined && typeof c.exclusive !== 'boolean') w('exclusive phải là true hoặc false')
    if (c.cmd !== undefined) {
      if (!(isStr(c.cmd) || (isStrArr(c.cmd) && c.cmd.length && c.cmd.every(isStr)))) w('cmd phải là chuỗi hoặc mảng chuỗi')
      if (c.args !== undefined && !isStrArr(c.args)) w('args phải là mảng chuỗi')
      const inst = c.install
      if (!(isStr(inst) || (inst && typeof inst === 'object' && (isStr(inst.win32) || isStr(inst.posix))))) w('thiếu install (lệnh cài chính thức: chuỗi hoặc {win32, posix})')
    }
    if (c.detect !== undefined) out.push(...condProblems(c.detect, `${isStr(c.id) ? c.id : `#${i}`}: detect`))
    if (c.requires !== undefined && !(c.requires && isStrArr(c.requires.pkgs) && c.requires.pkgs.length && isStr(c.requires.install))) w('requires cần {pkgs:[…], install}')
    if (c.passOn !== undefined) {
      const p = c.passOn
      const okExit = p && Array.isArray(p.exit) && p.exit.length && p.exit.every(Number.isInteger)
      if (!p || typeof p !== 'object' || (p.exit !== undefined && !okExit) || (p.match !== undefined && (!isStr(p.match) || badRegex(p.match)))) w('passOn cần {exit:[số…], match?: regex hợp lệ}')
    }
    if (c.identify !== undefined && (!isStr(c.identify) || badRegex(c.identify))) w('identify phải là regex hợp lệ')
    if (c.timeoutMs !== undefined && !(Number.isInteger(c.timeoutMs) && c.timeoutMs > 0 && c.timeoutMs <= MAX_TIMEOUT_MS)) w(`timeoutMs phải là số nguyên 1..${MAX_TIMEOUT_MS}`)
    for (const k of ['skipWhy', 'docs']) if (c[k] !== undefined && !isStr(c[k])) w(`${k} phải là chuỗi`)
  })
  return out
}

// Đọc + kiểm kit/checkers.json (hoặc file khác). Không đọc/parse được ⇒ ném lỗi; sai cấu hình ⇒ errors[].
export function loadCheckers(file = DEFAULT_CHECKERS) {
  const obj = JSON.parse(fs.readFileSync(file, 'utf8').replace(/^﻿/, ''))
  return { checkers: Array.isArray(obj?.checkers) ? obj.checkers : [], errors: validateCheckers(obj) }
}

// --- tìm công cụ + chạy ----------------------------------------------------------------------------------------------------------------

function defaultExists(win) {
  return (p) => {
    try {
      if (!fs.statSync(p).isFile()) return false
      if (!win) fs.accessSync(p, fs.constants.X_OK)
      return true
    } catch {
      return false
    }
  }
}

function envGet(env, key, win) {
  if (env[key] !== undefined) return env[key]
  if (!win) return undefined
  const k = Object.keys(env).find((x) => x.toLowerCase() === key.toLowerCase())
  return k === undefined ? undefined : env[k]
}

// Thư mục cài hay bị thiếu trong PATH của hook/app mở từ GUI: `go install` (GOBIN, GOPATH/bin, ~/go/bin), cargo, Homebrew, npm global.
function extraDirs(P, win, env, home) {
  const dirs = []
  const add = (...parts) => { if (parts.every(Boolean)) dirs.push(P.join(...parts)) }
  const gobin = envGet(env, 'GOBIN', win)
  if (gobin) dirs.push(gobin)
  for (const g of (envGet(env, 'GOPATH', win) ?? '').split(win ? ';' : ':').filter(Boolean)) add(g, 'bin')
  add(home, 'go', 'bin')
  add(home, '.cargo', 'bin')
  add(home, '.local', 'bin')
  if (win) add(envGet(env, 'APPDATA', win), 'npm')
  else dirs.push('/opt/homebrew/bin', '/usr/local/bin')
  return dirs
}

// Đường dẫn tuyệt đối của file chạy được, hoặc null. Thứ tự: node_modules/.bin của thư mục chạy và các thư mục cha (như npm) → PATH → thư mục cài quen thuộc.
// Windows: chỉ nhận .exe/.com/.cmd/.bat theo PATHEXT (file sh không đuôi của npm không chạy được). `name` có dấu / hoặc \ ⇒ dùng thẳng nếu tồn tại.
export function findTool(name, o = {}) {
  const platform = o.platform ?? process.platform
  const win = platform === 'win32'
  const P = win ? path.win32 : path.posix
  const env = o.env ?? process.env
  const exists = o.exists ?? defaultExists(win)
  if (/[\\/]/.test(name)) return exists(name) ? name : null
  const exts = win
    ? (envGet(env, 'PATHEXT', win) || '.COM;.EXE;.BAT;.CMD').split(';').map((e) => e.trim().toLowerCase()).filter((e) => ['.exe', '.com', '.cmd', '.bat'].includes(e))
    : ['']
  const inDir = (dir) => {
    for (const e of exts) {
      const p = P.join(dir, name + e)
      if (exists(p)) return p
    }
    return null
  }
  for (let d = P.resolve(o.cwd ?? process.cwd()); ; ) {
    const hit = inDir(P.join(d, 'node_modules', '.bin'))
    if (hit) return hit
    const up = P.dirname(d)
    if (up === d) break
    d = up
  }
  const onPath = (envGet(env, 'PATH', win) ?? '').split(win ? ';' : ':').map((x) => x.trim().replace(/^"(.*)"$/, '$1')).filter(Boolean)
  for (const dir of [...onPath, ...extraDirs(P, win, env, o.home ?? os.homedir())]) {
    const hit = inDir(dir)
    if (hit) return hit
  }
  return null
}

// Chạy `file args…` với cwd = o.cwd bằng runCommand của lib/clis.mjs (xem ghi chú đầu file về cwd).
function execIn(file, args, o) {
  const prev = process.cwd()
  try {
    process.chdir(o.cwd)
    return runCommand(file, args, { timeoutMs: o.timeoutMs, env: o.env, platform: o.platform })
  } finally {
    process.chdir(prev)
  }
}

// --- rút gọn output ------------------------------------------------------------------------------------------------------------------

// Bỏ mã màu (CSI) và liên kết bấm được (OSC 8, vd squawk in kèm URL dù đã đặt NO_COLOR) để bảng chữ đọc được.
const clean = (s) => String(s ?? '').replace(/\u001b\][^\u0007\u001b]*(?:\u0007|\u001b\\)/g, '').replace(/\u001b\[[0-?]*[ -/]*[@-~]/g, '').replace(/﻿/g, '').replace(/\r/g, '')

// Vài dòng đầu của output, bỏ mã màu, cắt dòng dài. Có dấu hiệu khoá bí mật ⇒ không in lại gì cả.
function tail(text) {
  const lines = clean(text).split('\n').map((l) => l.trimEnd()).filter((l) => l.trim())
  if (!lines.length) return []
  if (scanText(lines.join('\n')).length) return ['(output có thể chứa khoá bí mật nên không in lại)']
  const cut = (l) => {
    if (l.length <= DETAIL_WIDTH) return l
    // Dòng có lời dặn "Cách sửa: …" (luật kiến trúc của kit): vì sao cấm + cách sửa là phần người dùng cần nhất ⇒ giữ nguyên (lời dặn tới ADVICE_WIDTH), vị trí lỗi giữ ADVICE_HEAD
    // ký tự đầu, phần giữa dài thì cắt — thay vì cắt mất lời dặn.
    const at = l.indexOf('Cách sửa:')
    if (at > 0) {
      const middle = at > ADVICE_HEAD + ADVICE_REASON ? `${l.slice(0, ADVICE_HEAD).trimEnd()}… ${l.slice(at - ADVICE_REASON, at)}` : l.slice(0, at)
      return `${middle}${l.slice(at, at + ADVICE_WIDTH)}${l.length > at + ADVICE_WIDTH ? '…' : ''}`
    }
    return `${l.slice(0, DETAIL_WIDTH - 1)}…`
  }
  const shown = lines.slice(0, DETAIL_LINES).map(cut)
  if (lines.length > DETAIL_LINES) shown.push(`… còn ${lines.length - DETAIL_LINES} dòng nữa`)
  return shown
}

// --- nhánh chính (base) + file đổi -------------------------------------------------------------------------------------------------------

const HEX = /^[0-9a-f]{7,64}$/i
const BASE_REF_RE = /^[A-Za-z0-9_][\w./@^~-]*$/ // không cho bắt đầu bằng "-" (git sẽ hiểu là cờ)
const DEFAULT_BASES = ['main', 'master', 'origin/main', 'origin/master']
const NO_BASE = 'Chưa tìm thấy nhánh chính (main hoặc master) để so sánh: truyền --base <tên nhánh chính> hoặc đặt tên nhánh chính là main.'

// Chạy git (đồng bộ). args là mảng, không qua shell. → { code, stdout, stderr }. Tiêm được bản giả: git(args, { cwd }).
function defaultGit(args, { cwd } = {}) {
  const env = { ...process.env }
  for (const k of ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE']) delete env[k] // đang chạy trong hook của git thì các biến này trỏ sai repo
  const r = spawnSync('git', ['-c', 'core.quotepath=off', ...args], { cwd, env, encoding: 'utf8', windowsHide: true, maxBuffer: 64 * 1024 * 1024, timeout: 60_000 })
  return { code: r.error ? null : r.status, stdout: r.stdout ?? '', stderr: r.stderr ?? '' }
}

// Nhánh chính để so: ref tự chọn (--base) hoặc main → master → origin/main → origin/master (nhánh nào không chung lịch sử với HEAD thì bỏ qua, thử tiếp). → { ref, sha, fork } | null.
// fork = điểm nhánh hiện tại tách khỏi nhánh chính (nhánh chính đã đi tiếp thì không bị tính là "mình xoá").
export function resolveBase(dir, { git = defaultGit, ref } = {}) {
  const at = { cwd: dir }
  const inside = git(['rev-parse', '--is-inside-work-tree'], at)
  if (inside.code !== 0 || inside.stdout.trim() !== 'true') return null
  for (const name of ref == null ? DEFAULT_BASES : [ref]) {
    if (typeof name !== 'string' || !BASE_REF_RE.test(name)) continue
    const tip = git(['rev-parse', '--verify', '--quiet', `${name}^{commit}`], at)
    const sha = tip.stdout.trim()
    if (tip.code !== 0 || !HEX.test(sha)) continue
    const mb = git(['merge-base', sha, 'HEAD'], at)
    const fork = mb.stdout.trim()
    if (mb.code === 0 && HEX.test(fork)) return { ref: name, sha, fork }
    // nhánh này có nhưng KHÔNG chung lịch sử với HEAD (merge-base thất bại) ⇒ không dùng được làm điểm so; thử nhánh kế tiếp (không dừng ở đây rồi coi như không có nhánh chính)
  }
  return null
}

// File (đường dẫn tính từ `dir`, dấu /) đổi so với điểm tách khỏi nhánh chính: đã commit + đã stage + sửa chưa stage + file mới chưa theo dõi. Bỏ file đã xoá. Không hỏi được git ⇒ null.
export function changedFiles(dir, base, git = defaultGit) {
  if (!base?.fork) return null
  const at = { cwd: dir }
  const diff = git(['diff', '--name-only', '-z', '--relative', '--no-renames', '--diff-filter=d', base.fork], at)
  const fresh = git(['ls-files', '--others', '--exclude-standard', '-z'], at)
  if (diff.code !== 0 || fresh.code !== 0) return null
  const list = (s) => s.split('\0').filter(Boolean)
  return [...new Set([...list(diff.stdout), ...list(fresh.stdout)])].map((p) => p.replace(/\\/g, '/'))
}

// --- checker nội bộ (không cần công cụ ngoài) ------------------------------------------------------------------------------------------

const SKIP_WALK = new Set(['node_modules', '.git'])

function hasBuildDir(dir, depth = 3) {
  let entries
  try { entries = fs.readdirSync(dir, { withFileTypes: true }) } catch { return false }
  for (const e of entries) {
    if (!e.isDirectory() || SKIP_WALK.has(e.name)) continue
    if (BUILD_DIRS.includes(e.name)) return true
    if (depth > 1 && hasBuildDir(path.join(dir, e.name), depth - 1)) return true
  }
  return false
}

const BROAD_HOSTS = ['<all_urls>', '*://*/*', 'http://*/*', 'https://*/*', 'file:///*']
const RISKY_PERMS = ['debugger', 'proxy', 'management', 'nativeMessaging', 'webRequestBlocking']
const CSP_SCRIPT_DIRECTIVES = ['script-src', 'script-src-elem', 'object-src', 'default-src']
const asArr = (v) => (Array.isArray(v) ? v.filter((x) => typeof x === 'string') : [])

// Kiểm MV3 của kit (manifest_version 3, quyền tối thiểu, không unsafe-eval, không nạp mã từ xa qua CSP) → mảng lời báo (rỗng = đạt).
export function mv3Problems(manifest) {
  const out = []
  if (manifest.manifest_version !== 3) out.push(`manifest_version phải là 3 (đang là ${manifest.manifest_version})`)
  const perms = [...new Set([...asArr(manifest.permissions), ...asArr(manifest.host_permissions)])]
  for (const p of perms) {
    if (BROAD_HOSTS.includes(p)) out.push(`quyền quá rộng: ${p} (chỉ xin đúng các trang cần dùng)`)
    else if (RISKY_PERMS.includes(p)) out.push(`quyền nhạy cảm: ${p} (bỏ nếu không thật cần)`)
  }
  const csp = manifest.content_security_policy
  const policies = typeof csp === 'string' ? [csp] : csp && typeof csp === 'object' ? Object.values(csp).filter((v) => typeof v === 'string') : []
  for (const policy of policies) {
    if (/'unsafe-eval'/.test(policy)) out.push("CSP có 'unsafe-eval' (không được chạy mã sinh từ chuỗi)")
    for (const directive of policy.split(';')) {
      const [name, ...sources] = directive.trim().split(/\s+/)
      if (!CSP_SCRIPT_DIRECTIVES.includes(name)) continue
      for (const s of sources) if (/^https?:\/\/(?!localhost\b|127\.0\.0\.1\b)/i.test(s)) out.push(`CSP cho tải mã từ xa: ${s} (${name})`)
    }
  }
  return out
}

// extensionPermProblems (lib/app-safety.mjs) nói lại mẫu host rộng mà mv3Problems đã báo ("quyền quá rộng: <mẫu> …", vd <all_urls>) ⇒ bỏ báo trùng, giữ mỗi mẫu một lần.
// Chỉ bỏ lời báo của CHÍNH manifest mà mv3Problems đã đọc (manifestRel); mẫu rộng ở file khác (vd wxt.config.ts) vẫn được nêu để biết sửa ở đâu.
function withoutRepeats(perms, reported, manifestRel) {
  const seen = reported.map((l) => /^quyền quá rộng: (\S+) /.exec(l)?.[1]).filter(Boolean)
  return perms.filter((p) => p.file !== manifestRel || !seen.some((pattern) => p.msg.includes(`(${pattern})`)))
}

const REMOTE_CODE = [
  [/<script\b[^>]*\bsrc\s*=\s*["']?https?:\/\//i, 'thẻ <script> tải mã từ xa'],
  [/\bimportScripts\s*\(\s*["'`]https?:\/\//, 'importScripts tải mã từ xa'],
  [/\bimport\s*\(\s*["'`]https?:\/\//, 'import() tải mã từ xa'],
  [/\bfrom\s+["']https?:\/\//, 'import từ URL từ xa'],
]
const CODE_FILE = /\.(?:html?|js|mjs|cjs|jsx|ts|tsx)$/i
// Thư mục mode development của WXT: dist/.-dev (outDirTemplate '.{{modeSuffix}}' của mẫu kit) và .output/<trình duyệt>-dev (mặc định WXT).
// `wxt` dev ghi vào đây script nạp từ http://localhost ⇒ tha riêng localhost; `wxt build --mode development` cũng ra đây và đóng gói được ⇒ URL khác vẫn bị bắt.
const isWxtDevDir = (name, rel) => name === '.-dev' || (/-dev$/.test(name) && (rel === '.output' || rel.endsWith('/.output')))
// Chỉ host đúng là localhost/127.0.0.1 (cổng tuỳ chọn); `localhost:3000@evil.com` là tên đăng nhập + host khác ⇒ không tha.
// Ranh giới không gồm tab/hết dòng: trình duyệt bỏ tab, xuống dòng trong URL nên "localhost<TAB>.evil.com" là host khác.
const LOCAL_URL = /https?:\/\/(?:localhost|127\.0\.0\.1)(?::\d+)?(?=[/"'` >?#])/gi

function remoteCodeProblems(root, { maxFiles = 3000, maxBytes = 2 * 1024 * 1024 } = {}) {
  const out = []
  let count = 0
  const walk = (dir, rel, dev) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      if (SKIP_WALK.has(e.name)) continue
      const r = rel ? `${rel}/${e.name}` : e.name
      if (e.isDirectory()) walk(path.join(dir, e.name), r, dev || isWxtDevDir(e.name, rel))
      else if (e.isFile() && CODE_FILE.test(e.name) && ++count <= maxFiles) {
        const f = path.join(dir, e.name)
        if (fs.statSync(f).size > maxBytes) continue
        fs.readFileSync(f, 'utf8').split(/\r?\n/).forEach((line, i) => {
          const text = dev ? line.replace(LOCAL_URL, '') : line
          for (const [re, what] of REMOTE_CODE) if (re.test(text)) out.push(`${r}:${i + 1} ${what}`)
        })
      }
    }
  }
  walk(root, '', false)
  return out
}

const ESLINT_CONFIG = /^(?:eslint\.config\.(?:js|mjs|cjs|ts|mts|cts)|\.eslintrc(?:\..+)?)$/

// Kết luận khi máy quét khoá có phát hiện (bản build, log bài thử). Chỉ có chỗ chưa quét được (quá lớn, không đọc được) ⇒ vẫn KHÔNG ĐẠT nhưng nói đúng chuyện, kèm
// unscanned: true cho cổng phát hành: chưa thấy khoá nào thì đừng bảo đi đổi khoá.
function secretVerdict(found, { where, hint, unscannedFix, prefix = '', notes = [] }) {
  const missed = found.filter((f) => f.unscanned)
  const real = found.filter((f) => !f.unscanned)
  // Khoá thật xếp trước; bảng chỉ in DETAIL_LINES dòng nên cắt sẵn, chừa chỗ cho ghi chú.
  const shown = [...real, ...missed].slice(0, DETAIL_LINES - notes.length)
  const detail = [...shown.map((f) => `${prefix}${f.file}${f.line ? `:${f.line}` : ''} ${f.name}${f.value ? ` (${f.value})` : ''}`), ...notes]
  if (real.length) return { status: 'fail', message: `${found.length} chỗ nghi lộ khoá hoặc không quét được trong ${where}`, detail, fix: hint }
  return { status: 'fail', unscanned: true, message: `chưa thấy khoá nào nhưng còn ${missed.length} chỗ chưa quét được trong ${where}`, detail, fix: `Không cần đổi khoá. ${unscannedFix}` }
}

export const INTERNALS = {
  // Bản build (dist/ build/ .next/ out/ .output/) không được lộ khoá bí mật. Chưa build ⇒ chưa kiểm được ⇒ 'missing', không phải đạt.
  // Extension (WXT, Plasmo, tự dựng): bản build ở dist/, build/ hoặc .output/<trình duyệt>/ — có thể có vài nơi cùng lúc (bản cũ còn sót) ⇒ quét bản MỚI nhất, nói rõ bản cũ nào bị bỏ qua.
  // Extension thuần chưa có bước build: chính thư mục chứa manifest.json là thứ đem đóng gói ⇒ quét thư mục đó. Chưa có gì để quét ⇒ rơi xuống nhánh chung bên dưới (THIẾU + dặn build).
  'secret-scan-build': async ({ dir, checker, ctx }) => {
    const verdict = (found, where, more) => secretVerdict(found, { where, hint: checker.hint, unscannedFix: 'File quá lớn: chia nhỏ hoặc bỏ khỏi bản build; không đọc được: sửa quyền đọc. Rồi kiểm lại.', ...more })
    if (ctx?.stacks?.includes('extension')) {
      const builds = extensionBuilds(dir)
      const shipDir = builds.length ? null : findManifest(dir)?.dir
      if (builds.length || shipDir) {
        const rel = builds.length ? builds[0].rel : path.relative(dir, shipDir).split(path.sep).join('/') || '.'
        const where = builds.length ? `bản build mới nhất (${rel})` : `thư mục extension (${rel}, chưa có bản build riêng)`
        const found = scanDir(builds.length ? path.join(dir, ...rel.split('/')) : shipDir)
        const notes = builds.length > 1 ? [`bỏ qua bản build cũ hơn (không quét): ${builds.slice(1).map((b) => b.rel).join(', ')}`] : []
        if (!found.length) return { status: 'pass', message: `${where} không lộ khoá bí mật`, detail: notes }
        return verdict(found, where, { prefix: rel === '.' ? '' : `${rel}/`, notes })
      }
    }
    if (!hasBuildDir(dir)) return { status: 'missing', message: 'Chưa có thư mục build (dist/, build/, .next/, out/, .output/) để quét khoá', fix: 'Chạy lệnh build của dự án (vd npm run build) rồi chạy lại.' }
    const found = scanDir(dir, { build: true })
    if (!found.length) return { status: 'pass', message: 'bản build không lộ khoá bí mật' }
    return verdict(found, 'bản build')
  },

  // AC-30: log bài thử (test-results/, playwright-report/, *.log — lib/log-scan.mjs) không được chứa thứ giống bí mật. Không có log nào ⇒ không áp dụng (quiet), không phải "đạt giả".
  'log-scan': async ({ dir, checker }) => {
    const r = scanLogs(dir)
    if (!r.files && !r.findings.length) return { status: 'skip', quiet: true, message: 'chưa có log bài thử (test-results/, playwright-report/, *.log) để quét' }
    if (!r.findings.length) return { status: 'pass', message: `${r.files} file log bài thử (${r.sources.join(', ')}) không lộ bí mật` }
    return secretVerdict(r.findings, { where: 'log bài thử', hint: checker.hint, unscannedFix: 'File log quá lớn hoặc quá nhiều: xoá log cũ, cho bài thử ghi ít lại; không đọc được: sửa quyền đọc. Rồi chạy lại.' })
  },

  // Thêm extensionPermProblems (lib/app-safety.mjs): host_permissions phủ mọi trang. Luôn kiểm cả wxt.config.* ở gốc dự án bên cạnh manifest (build cũ không che cấu hình mới); chưa có manifest.json mà wxt.config.* đã khai quyền rộng ⇒ báo luôn, không đợi build.
  'mv3-manifest': async ({ dir, root, checker }) => {
    const m = findManifest(root) ?? findManifest(dir)
    const failWith = (base, perms) => {
      const detail = [...base, ...perms.map((p) => `${p.file}: ${p.msg}`)]
      return { status: 'fail', message: `${detail.length} điểm chưa đạt chuẩn MV3`, detail: detail.slice(0, 20), fix: perms.length ? joinFixes([...perms.map((p) => p.fix), checker.hint]) : checker.hint }
    }
    if (!m) {
      const early = extensionPermProblems(root)
      if (early.length) return failWith([], early)
      return { status: 'missing', message: 'Không thấy manifest.json (có manifest_version) để kiểm', fix: 'Build extension rồi chạy lại, hoặc đặt manifest.json ở gốc dự án hay thư mục public/.' }
    }
    const base = [...mv3Problems(m.manifest), ...remoteCodeProblems(m.dir)]
    // Quét từ gốc dự án (không chỉ thư mục chứa manifest): wxt.config.* nằm ở gốc, manifest build cũ (.output/chrome-mv3, public/) không được che quyền rộng mới khai trong đó.
    const perms = withoutRepeats(extensionPermProblems(dir), base, path.relative(dir, m.file).split(path.sep).join('/'))
    if (!base.length && !perms.length) return { status: 'pass', message: 'manifest đạt chuẩn MV3 của kit' }
    return failWith(base, perms)
  },

  // Web: file header bảo mật (CSP, nosniff, Referrer-Policy, chống nhúng) — lib/app-safety.mjs headerProblems. Desktop (Wails) và extension không chạy qua máy chủ web ⇒ không đòi.
  // App dựng trang ở máy chủ (ssrFramework): file header chỉ áp cho file tĩnh, không chứng minh header của trang ⇒ KHÔNG bao giờ đạt chỉ nhờ file. Đạt khi seo-public (chạy trước, xem
  // PLANNERS) đã đọc header từ phản hồi thật (ctx.live.headers) và đủ; chưa có bằng chứng đó ⇒ BỎ QUA kèm "chưa kiểm" (không phải đạt).
  'web-headers': async ({ root, checker, ctx }) => {
    if (ctx.stacks?.some((s) => s === 'wails' || s === 'extension')) return { status: 'skip', quiet: true, message: 'app desktop hoặc extension không chạy qua máy chủ web nên không cần file header' }
    const problems = headerProblems(root)
    if (problems.length) return { status: 'fail', message: `${problems.length} chỗ thiếu hoặc sai header bảo mật cho web`, detail: problems.map((p) => `${p.file}: ${p.msg}`), fix: joinFixes(problems.map((p) => p.fix)) || checker.hint }
    const ssr = ssrFramework(root)
    if (!ssr) return { status: 'pass', message: 'đủ header bảo mật (CSP, nosniff, Referrer-Policy, chống nhúng)' }
    const live = ctx.live?.headers
    if (live === true) return { status: 'pass', message: `đủ header bảo mật trên phản hồi thật của trang dựng ở máy chủ (${ssr}; đọc bởi seo-public) và trong file cho file tĩnh` }
    if (live === false) return { status: 'fail', message: `phản hồi thật của trang dựng ở máy chủ (${ssr}) THIẾU header bảo mật`, detail: ctx.live.detail ?? [], fix: 'Đặt header (CSP có nonce, nosniff, chống nhúng, Referrer-Policy) trong CODE máy chủ cho mọi phản hồi, không chỉ trong file _headers (file đó chỉ áp cho file tĩnh); chi tiết ở dòng seo-public.' }
    return { status: 'skip', message: `chưa kiểm header của trang dựng ở máy chủ (${ssr}): file header chỉ áp cho file tĩnh nên không chứng minh được; header chỉ được tính khi đọc từ phản hồi thật (checker seo-public, hoặc test Playwright đọc header của trang)` }
  },

  // SPEC đang mở (docs/specs/*/SPEC.md chưa "Trạng thái: xong") ↔ app ↔ test (lib/spec-codes.mjs). Không có SPEC mở ⇒ không hiện dòng nào. SPEC kiểu cũ (chưa có phần "Bạn duyệt" hay "Bản chốt") chỉ được nhắc, không chặn.
  'spec-codes': async ({ dir, checker }) => {
    const open = openSpecs(dir)
    if (!open.length) return { status: 'skip', quiet: true, message: 'không có SPEC đang làm' }
    const show = (f) => path.relative(dir, f).replace(/\\/g, '/')
    const problems = []
    const old = []
    const fresh = []
    for (const file of open) {
      const text = fs.readFileSync(file, 'utf8')
      if (!parseSpec(text).hasApproval) { old.push(show(file)); continue }
      fresh.push(file)
      for (const p of specProblems(text)) problems.push({ line: `${show(file)}: ${p.msg}`, fix: p.fix })
    }
    if (!fresh.length) return { status: 'skip', message: `SPEC đang làm (${old.join(', ')}) là kiểu cũ, chưa có phần "Bạn duyệt" hay "Bản chốt", nên chưa kiểm mã S-nn / P-nn. Chỉ nhắc, không chặn; SPEC mới viết theo mẫu skill flow-spec.` }
    const notes = old.map((f) => `${f}: SPEC kiểu cũ (chưa có phần "Bạn duyệt" hay "Bản chốt") nên chưa kiểm mã S-nn / P-nn. Chỉ nhắc, không chặn.`)
    for (const p of traceCodes(dir, fresh).problems) problems.push({ line: p.msg, fix: p.fix })
    if (!problems.length) return { status: 'pass', message: `mã trong ${fresh.length} SPEC đang làm khớp app và test`, detail: notes }
    return { status: 'fail', message: `${problems.length} chỗ SPEC đang làm chưa khớp app hoặc test`, detail: [...problems.map((p) => p.line), ...notes], fix: joinFixes(problems.map((p) => p.fix)) || checker.hint }
  },

  // @shadcn/lint là plugin ESLint: luật chạy trong bước `eslint`; ở đây chỉ kiểm plugin đã được bật trong cấu hình.
  'shadcn-lint': async ({ root, checker }) => {
    const pkg = readPackageJson(root)
    let text = pkg && Object.hasOwn(pkg, 'eslintConfig') ? JSON.stringify(pkg.eslintConfig) : ''
    for (const f of fs.readdirSync(root)) if (ESLINT_CONFIG.test(f)) text += `\n${fs.readFileSync(path.join(root, f), 'utf8')}`
    if (text.includes('@shadcn/lint')) return { status: 'pass', message: 'luật shadcn đã bật trong ESLint (chạy ở bước eslint)' }
    return { status: 'fail', message: 'Đã cài @shadcn/lint nhưng cấu hình ESLint chưa bật plugin', fix: checker.hint }
  },

  // docs/arch.json ↔ thư mục thật ↔ Codemap (hooks/lib/arch.mjs syncCheck). arch.json hỏng ⇒ KHÔNG ĐẠT kèm cách sửa, không bao giờ bỏ qua.
  'arch-sync': async ({ dir, checker, ctx }) => {
    const { arch, errors } = loadArch(dir)
    if (!arch) return archBroken(errors, checker, ctx)
    const r = syncCheck(dir)
    if (r.ok) return { status: 'pass', message: r.notes.length ? r.notes.join(' ') : 'docs/arch.json, thư mục code và Codemap khớp nhau' }
    return { status: 'fail', message: `${r.problems.length} chỗ lệch giữa docs/arch.json, thư mục code và Codemap`, detail: r.problems.map((p) => p.msg), fix: joinFixes(r.problems.map((p) => p.fix)) || checker.hint }
  },

  // Trần dòng của file (sizeCheck). Mốc docs/arch-baseline.json có file được miễn (size có mục) và hỏi được git ⇒ chỉ file đổi so với nhánh chính; còn lại xét toàn bộ
  // (không bỏ sót). Mốc rỗng (size {}) không miễn file nào nên xét như dự án chưa có mốc.
  'arch-size': async ({ dir, checker, ctx }) => {
    const { arch, errors } = loadArch(dir)
    if (!arch) return archBroken(errors, checker, ctx)
    const size = loadBaseline(dir)?.size
    const changed = size && typeof size === 'object' && Object.values(size).some(Number.isInteger) ? ctx.changed() : null
    const r = sizeCheck(dir, changed ? { changedOnly: changed } : {})
    if (r.ok) return { status: 'pass', message: changed ? `file đổi so với ${ctx.getBase().ref} đều trong trần dòng` : 'mọi file code trong trần dòng' }
    return { status: 'fail', message: `${r.problems.length} file vượt trần dòng`, detail: r.problems.map((p) => p.msg), fix: joinFixes(r.problems.map((p) => p.fix)) || checker.hint }
  },

  // Nguồn design token bắt buộc (từ khởi tạo, tiếp quản tới lúc sửa UI) và kiểm màu gõ cứng trong CSS/SCSS mới sửa.
  'ui-token-source': async ({ dir, root, checker, ctx }) => {
    const SKIP_DIRS = new Set(['node_modules', '.git', 'dist', 'build', 'out', '.next', '.nuxt', '.output', '.vite', 'coverage', 'test-results', 'playwright-report', '.claude', '.t3', 'e2e', 'fixtures'])
    const UI_SOURCE_RE = /\.(?:tsx|jsx|vue|svelte|css|scss)$/i
    const CSS_FILE_RE = /\.(?:css|scss)$/i
    const TEST_FILE_RE = /\.(?:test|spec|stories)\.[^/]+$|\.d\.ts$/i
    const TOKEN_FILE_RE = /(?:^|\/)(?:tokens?|design[-_]?tokens?|theme|variables)(?:\.[^/]+)*\.(?:css|scss|sass|less|ts|js|mjs|json)$/i
    const HARD_COLOR_RE = /#[0-9a-fA-F]{3,8}\b|\b(?:rgba?|hsla?|oklch)\s*\(/i
    const allFiles = []
    const walkUi = (cur, depth = 0) => {
      if (depth > 8 || allFiles.length >= 2000) return
      let entries
      try { entries = fs.readdirSync(cur, { withFileTypes: true }) } catch { return }
      for (const e of entries) {
        if (allFiles.length >= 2000) break
        if (e.isDirectory()) {
          if (!SKIP_DIRS.has(e.name)) walkUi(path.join(cur, e.name), depth + 1)
          continue
        }
        if (!e.isFile()) continue
        const abs = path.join(cur, e.name)
        const relRoot = path.relative(root, abs).replace(/\\/g, '/')
        if (TEST_FILE_RE.test(relRoot)) continue
        allFiles.push({ abs, rel: relRoot, relDir: path.relative(dir, abs).replace(/\\/g, '/') })
      }
    }
    walkUi(root)
    const uiFiles = allFiles.filter((f) => UI_SOURCE_RE.test(f.rel))
    if (!uiFiles.length) return { status: 'skip', quiet: true, message: 'chưa có file giao diện' }

    const cssFiles = uiFiles.filter((f) => CSS_FILE_RE.test(f.rel))
    const varNames = new Set()
    let hasThemeDirective = false
    for (const f of cssFiles) {
      let text = ''
      try { text = fs.readFileSync(f.abs, 'utf8') } catch { continue }
      if (/@theme\b/.test(text)) hasThemeDirective = true
      for (const m of text.matchAll(/--([a-z][a-z0-9-]{2,})\s*:/gi)) {
        varNames.add(m[1].toLowerCase())
        if (varNames.size >= 3) break
      }
    }
    const hasTailwindTheme = ['tailwind.config.js', 'tailwind.config.ts', 'tailwind.config.mjs', 'tailwind.config.cjs']
      .flatMap((n) => [path.join(root, n), path.join(dir, n)])
      .some((p) => {
        try { return /\b(?:theme|colors)\b/.test(fs.readFileSync(p, 'utf8')) } catch { return false }
      })
    const hasTokenFile = allFiles.some((f) => TOKEN_FILE_RE.test(f.rel))
    if (!hasTokenFile && !hasThemeDirective && !hasTailwindTheme && varNames.size < 3) {
      return { status: 'fail', message: 'Dự án có file giao diện nhưng chưa có nguồn design token (tokens.css / biến CSS / theme)', fix: checker.hint }
    }

    const base = ctx.getBase()
    const changed = base ? ctx.changed() : null
    const emptyDiffWithBase = Boolean(base && Array.isArray(changed) && changed.length === 0)
    const changedSet = changed && changed.length ? new Set(changed) : null
    const styleFiles = emptyDiffWithBase ? [] : cssFiles.filter((f) => !TOKEN_FILE_RE.test(f.rel) && (!changedSet || changedSet.has(f.relDir)))
    const hits = []
    for (const f of styleFiles) {
      let raw = ''
      try { raw = fs.readFileSync(f.abs, 'utf8') } catch { continue }
      // Bỏ comment, url(...) và khai báo biến CSS (--ten: ...) nhưng giữ nguyên số dòng để báo chính xác.
      const keepLines = (m) => m.replace(/[^\n]/g, ' ')
      const cleanCss = raw
        .replace(/\/\*[\s\S]*?\*\//g, keepLines)
        .replace(/url\((?:[^)(]|\([^)(]*\))*\)/gi, 'url()')
        .replace(/--[a-zA-Z0-9_-]+\s*:[^;{}]+/g, keepLines)
      const lines = cleanCss.split(/\r?\n/)
      for (let i = 0; i < lines.length; i++) {
        if (HARD_COLOR_RE.test(lines[i])) {
          hits.push(`${f.relDir}:${i + 1} ${raw.split(/\r?\n/)[i]?.trim() ?? ''}`)
          if (hits.length >= 20) break
        }
      }
      if (hits.length >= 20) break
    }
    if (hits.length) {
      return { status: 'fail', message: `${hits.length} chỗ dùng màu gõ cứng trong CSS thay cho design token`, detail: hits, fix: checker.hint }
    }
    return {
      status: 'pass',
      message: emptyDiffWithBase
        ? `có nguồn design token; không có file CSS nào đổi so với ${base.ref}`
        : changedSet
          ? `có nguồn design token; ${styleFiles.length} file CSS mới sửa không gõ cứng màu`
          : `có nguồn design token; ${cssFiles.length} file CSS đạt`,
    }
  },
}

const ARCH_FIX = 'Sửa docs/arch.json theo từng dòng báo lỗi (mỗi luật forbidden cần "reason" và "fix"); chưa có file thì chạy: node ~/.claude/hooks/arch.mjs init --stack web|go|extension|wails --dir <thư mục dự án>'
// Bốn checker đọc docs/arch.json (arch-sync, arch-size, depcruise, go-arch-lint). File hỏng ⇒ báo MỘT lần ở checker đầu tiên trong lần chạy (ctx.archOwner);
// các checker kia BỎ QUA kèm lý do, không lặp cùng khối lỗi bốn lần. Chạy riêng một checker (không có owner nào khác) thì nó tự báo.
const ARCH_CHECKS = new Set(['arch-sync', 'arch-size', 'depcruise', 'go-arch-lint'])
const archBroken = (errors, checker, ctx) => (ctx?.archOwner && ctx.archOwner !== checker?.id
  ? { status: 'skip', message: `docs/arch.json chưa dùng được — lỗi đã báo ở dòng ${ctx.archOwner}` }
  : { status: 'fail', message: `docs/arch.json chưa dùng được (${errors.length} lỗi)`, detail: errors, fix: ARCH_FIX })
const planBroken = (errors, checker, ctx) => { const b = archBroken(errors, checker, ctx); return b.status === 'skip' ? { skip: b.message } : { fail: b } }
const GEN_FIX = 'Chạy: node ~/.claude/hooks/arch.mjs gen --dir <thư mục dự án> rồi chạy lại.'

// Các lời dặn giống nhau gộp một; tối đa 3 cách sửa khác nhau.
function joinFixes(fixes) {
  const uniq = [...new Set(fixes.filter(Boolean))]
  return `${uniq.slice(0, 3).join('  |  ')}${uniq.length > 3 ? `  |  (còn ${uniq.length - 3} cách sửa khác, xem từng dòng báo)` : ''}`
}

// --- planner: quyết định LẦN NÀY chạy gì (checker có `plan`) -------------------------------------------------------------------------------
// planner({ dir, root, checker, ctx }) → null (chạy như cấu hình: c.args ở root)
//   | { skip, quiet? }       không chạy (quiet ⇒ không hiện dòng BỎ QUA)
//   | { fail: {message, detail?, fix?} }   không đạt ngay (vd chưa sinh cấu hình)
//   | { missing: {message, fix?} }         chưa kiểm được vì thiếu điều kiện (vd chưa build) ⇒ THIẾU, không chạy công cụ
//   | { runs: [{ args, cwd?, label?, judge?, retry? }], toolDirs?, cleanup? }   chạy lần lượt; judge(r, out) → {status,message,detail?,fix?} thay cho luật mã thoát;
//     retry = { when: RegExp, args, onRetry? } chạy lại với args khác nếu output lần đầu khớp `when` (onRetry() gọi ngay trước lần chạy lại); cleanup() chạy sau cùng, kể cả khi lỗi / quá giờ
// ctx.getBase() → { ref, sha, fork }|null · ctx.changed() → string[]|null · ctx.git(args, {cwd}) → {code,stdout,stderr}.

export const OPENAPI_FILES = ['openapi.yaml', 'openapi.yml', 'openapi.json', 'docs/openapi.yaml', 'docs/openapi.yml', 'docs/openapi.json', 'api/openapi.yaml', 'api/openapi.yml', 'api/openapi.json']
const MIGRATION_RE = /(?:^|\/)migrations\/[^/]+\.sql$/i
const WALK_SKIP = new Set(['node_modules', '.git', 'vendor', 'dist', 'build', 'target', '.next', '.venv'])
const isFile = (p) => { try { return fs.statSync(p).isFile() } catch { return false } }
const lf = (s) => String(s).replace(/\r\n/g, '\n')

// Dự án có thư mục migrations/ chứa file .sql không (duyệt có giới hạn, bỏ thư mục nặng).
function hasMigrations(dir, depth = 6, budget = { dirs: 3000 }) {
  let entries
  try { entries = fs.readdirSync(dir, { withFileTypes: true }) } catch { return false }
  for (const e of entries) {
    if (!e.isDirectory() || WALK_SKIP.has(e.name) || budget.dirs-- <= 0) continue
    const sub = path.join(dir, e.name)
    if (e.name === 'migrations') {
      try { if (fs.readdirSync(sub).some((f) => /\.sql$/i.test(f))) return true } catch { /* không đọc được thì coi như không có */ }
    }
    if (depth > 1 && hasMigrations(sub, depth - 1, budget)) return true
  }
  return false
}

// squawk là linter Postgres: migration của D1 (SQLite, công thức cloudflare-d1) báo lỗi cú pháp `AUTOINCREMENT` và `prefer-bigint-over-int` mà không thể chiều ⇒ bỏ qua.
// Migration là của D1 khi nó nằm trong thư mục migration của một `d1_databases` khai ở wrangler.toml|json|jsonc cùng thư mục hoặc thư mục cha (mặc định `migrations`, hoặc `migrations_dir`;
// tính cả [env.*]). Không đọc được wrangler / không thấy d1_databases ⇒ không chắc ⇒ KHÔNG bỏ qua (Supabase `supabase/migrations/` và Postgres tự dựng giữ nguyên hành vi).
const WRANGLER_FILES = ['wrangler.toml', 'wrangler.json', 'wrangler.jsonc']
const D1_DEFAULT_MIGRATIONS = 'migrations'
const stripJsonc = (text) => text
  .replace(/"(?:\\.|[^"\\])*"|\/\/[^\n]*|\/\*[\s\S]*?\*\//g, (m) => (m[0] === '"' ? m : ''))
  .replace(/"(?:\\.|[^"\\])*"|,(?=\s*[}\]])/g, (m) => (m[0] === '"' ? m : ''))

function d1DirsFromJson(text) {
  let cfg
  try { cfg = JSON.parse(stripJsonc(text.replace(/^\uFEFF/, ''))) } catch { return [] }
  const dirs = []
  const scan = (o) => {
    for (const db of Array.isArray(o?.d1_databases) ? o.d1_databases : []) dirs.push(typeof db?.migrations_dir === 'string' ? db.migrations_dir : D1_DEFAULT_MIGRATIONS)
    for (const env of Object.values(o?.env && typeof o.env === 'object' ? o.env : {})) scan(env)
  }
  scan(cfg)
  return dirs
}

// wrangler.toml không có bộ đọc TOML trong kit: nhận `[[d1_databases]]` / `[[env.<tên>.d1_databases]]` (mỗi bảng một D1) và dạng `d1_databases = [ {…} ]`; bảng/mảng nào không khai migrations_dir ⇒ mặc định.
function d1DirsFromToml(text) {
  const clean = text.split(/\r?\n/).map((l) => l.replace(/^(\s*)#.*$/, '$1').replace(/\s#[^"']*$/, '')).join('\n')
  const dirOf = /^\s*migrations_dir\s*=\s*(?:"([^"\n]*)"|'([^'\n]*)')/m
  const dirs = []
  for (const block of clean.split(/^(?=\s*\[)/m)) {
    if (/^\s*\[\[\s*(?:env\.[^\].\s]+\.)?d1_databases\s*\]\]/.test(block)) dirs.push(dirOf.exec(block)?.slice(1).find((x) => x !== undefined) ?? D1_DEFAULT_MIGRATIONS)
    else if (/^\s*d1_databases\s*=\s*\[/m.test(block)) {
      const found = [...block.matchAll(/migrations_dir\s*=\s*(?:"([^"\n]*)"|'([^'\n]*)')/g)].map((m) => m[1] ?? m[2])
      dirs.push(...(found.length ? found : [D1_DEFAULT_MIGRATIONS]))
    }
  }
  return dirs
}

// Các thư mục migration D1 (tương đối so với thư mục chứa wrangler) khai trong file wrangler này; file không có / hỏng / không có D1 ⇒ [].
function d1MigrationDirs(file) {
  let text
  try { text = fs.readFileSync(file, 'utf8') } catch { return [] }
  return file.endsWith('.toml') ? d1DirsFromToml(text) : d1DirsFromJson(text)
}

// Migration `f` (đường dẫn tương đối so với dir) có nằm trong thư mục migration của một D1 khai ở wrangler của thư mục cha nó (hoặc cha của cha…) không.
function isD1Migration(dir, f, cache) {
  const migDir = f.split('/').slice(0, -1)
  for (let i = migDir.length - 1; i >= 0; i--) {
    const cfgDir = migDir.slice(0, i)
    for (const name of WRANGLER_FILES) {
      const file = path.join(dir, ...cfgDir, name)
      if (!cache.has(file)) cache.set(file, d1MigrationDirs(file))
      if (cache.get(file).some((d) => path.posix.join(...cfgDir, d.replace(/\\/g, '/')).replace(/\/+$/, '') === migDir.join('/'))) return true
    }
  }
  return false
}

// squawk mặc định đỏ cả migration an toàn (thêm cột) vì đòi `set lock_timeout`, `set statement_timeout`, `IF NOT EXISTS`: đó là luật hình thức, không phải khoá bảng/mất dữ liệu.
// Bỏ đúng ba luật đó; giữ nguyên mọi luật nguy hiểm (ban-drop-column, adding-required-field, require-concurrent-index-creation, change-column-type…). Mỗi luật một cờ riêng
// (không gộp bằng dấu phẩy: bộ lọc đối số của .cmd trên Windows không nhận dấu phẩy).
const SQUAWK_EXCLUDE = ['require-lock-timeout', 'require-statement-timeout', 'prefer-robust-stmts'].map((r) => `--exclude=${r}`)

const GAL_KIND = { ArchWarningsDeps: 'import không được phép', ArchWarningsNotMatched: 'file chưa thuộc module nào', ArchWarningsDeepScan: 'gọi sâu qua module khác' }
const prettyViolation = (key) => { const [kind, ...rest] = key.split(' | '); return `${GAL_KIND[kind] ?? kind}: ${rest.join(' · ')}` }

// Đọc output --json của go-arch-lint → { count: số vi phạm kiến trúc, errors: lỗi cấu hình/chạy (ExecutionWarnings) } hoặc null nếu không phải kết quả đọc được.
function parseGoArch(text) {
  try {
    const j = JSON.parse(clean(text).trim())
    const payload = j?.Payload ?? j
    if (!payload || typeof payload !== 'object') return null
    const count = Object.entries(payload).reduce((n, [k, v]) => (/^ArchWarnings/i.test(k) && Array.isArray(v) ? n + v.length : n), 0)
    const errors = (Array.isArray(payload.ExecutionWarnings) ? payload.ExecutionWarnings : []).map((w) => String(w?.Text ?? '').trim()).filter(Boolean)
    return { count, errors }
  } catch { return null }
}

// go-arch-lint thoát khác 0 vì có vi phạm: chỉ vi phạm KHÔNG có trong mốc (docs/arch-baseline.json) mới tính.
// Không đọc được kết quả hoặc công cụ từ chối cấu hình ⇒ không đạt (không đoán là "toàn vi phạm cũ").
function judgeGoArch(dir, r, out, hint) {
  const text = r.stdout?.trim() ? r.stdout : r.stderr
  const fresh = newGoArchViolations(dir, text)
  if (fresh.length) return { status: 'fail', message: `${fresh.length} vi phạm hướng phụ thuộc mới`, detail: tail(fresh.map(prettyViolation).join('\n')), fix: hint }
  if (r.code === 0) return { status: 'pass', message: '' }
  const parsed = parseGoArch(text)
  if (parsed?.errors.length) return { status: 'fail', message: `go-arch-lint không đọc được cấu hình (${parsed.errors.length} lỗi)`, detail: tail(parsed.errors.join('\n')), fix: `Cấu hình .go-arch-lint.yml bị công cụ từ chối: sửa docs/arch.json rồi chạy lại node ~/.claude/hooks/arch.mjs gen (file do kit sinh thì xoá file cũ trước khi gen).` }
  if (parsed && parsed.count > 0) return { status: 'pass', message: `${parsed.count} vi phạm cũ đã chốt trong docs/arch-baseline.json (không tính)` }
  return { status: 'fail', message: `go-arch-lint báo lỗi (mã thoát ${r.code}) nhưng không đọc được vi phạm nào`, detail: tail(out), fix: hint }
}

// dependency-cruiser tự thoát với "Your node version (x) is not supported" khi Node của máy ngoài "engines" của nó: đó là máy chưa đủ điều kiện (THIẾU), không phải code sai.
// Ngoài ra giữ luật mã thoát mặc định (0 = đạt).
// depcruise cài global không thấy TypeScript của dự án ⇒ in "0 modules cruised" (hoặc cảnh báo missing-typescript-transpiler) mà vẫn thoát 0: dự án có .ts/.tsx mà không file nào được đọc
// thì KHÔNG phải "không có vi phạm" ⇒ THIẾU (kèm cách cài đúng chỗ), tuyệt đối không tính ĐẠT.
const TS_FIX = `Cài dependency-cruiser và typescript NGAY TRONG dự án (không cài global; ${DEPCRUISE_WHERE}): pnpm add -D ${DEPCRUISE_PKGS} (hoặc npm i -D ${DEPCRUISE_PKGS}), rồi chạy lại flow check. (depcruise 18 chỉ đọc được typescript dưới 7: gõ trơn "typescript" sẽ kéo bản 7 mà nó không đọc được.)`

// React Router chế độ framework: `react-router typegen` sinh kiểu của từng route vào .react-router/types và tsconfig (rootDirs) cho TypeScript thấy chúng như file nằm cạnh route
// (`import type { Route } from './+types/home'`). dependency-cruiser KHÔNG đọc rootDirs nên báo các import đó "không tìm thấy". tsc-build đã kiểm chúng (import sai ⇒ tsc đỏ) ⇒ bỏ đúng loại
// báo cáo này (chỉ khi .react-router/types có thật, tức dự án đã chạy typegen); mọi vi phạm khác giữ nguyên. Dòng báo = `  error not-to-unresolvable: <file> → ./+types/<route>`
// kèm các dòng lời dặn thụt vào.
const TYPEGEN_IMPORT = /^\s*(?:error|warn|info) not-to-unresolvable: \S+ → \.\/\+types\/\S+\s*$/
const VIOLATION_LINE = /^\s{1,3}(?:error|warn|info) \S+: /

function withoutTypegenImports(out) {
  const lines = out.split('\n')
  const kept = []
  let dropped = 0
  for (let i = 0; i < lines.length; i++) {
    if (!TYPEGEN_IMPORT.test(lines[i])) { kept.push(lines[i]); continue }
    dropped++
    while (i + 1 < lines.length && /^\s{4,}\S/.test(lines[i + 1])) i++ // lời dặn của luật (thụt sâu hơn dòng báo)
  }
  return { rest: kept.join('\n'), dropped, remaining: kept.filter((l) => VIOLATION_LINE.test(l)).length }
}

function judgeDepcruise(checker, { ts = false, typegen = false } = {}) {
  return (r, out) => {
    const engine = r.code === 0 ? null : nodeEngineProblem(out)
    if (engine) return { status: 'missing', message: nodeEngineMessage(engine.version), fix: 'Cài Node 22, Node 24 LTS (tải ở nodejs.org, hoặc dùng fnm/nvm) hoặc Node 26 trở lên, mở lại cửa sổ dòng lệnh rồi chạy lại flow check.' }
    if (r.code === 0 && ts && (/\(0 modules\b/.test(out) || /missing-typescript-transpiler/i.test(out))) return { status: 'missing', message: 'dependency-cruiser không đọc được file TypeScript của dự án (không thấy typescript đi kèm), nên chưa kiểm được ranh giới module', fix: TS_FIX }
    if (r.code === 0) return { status: 'pass', message: '' }
    const typed = typegen ? withoutTypegenImports(out) : null
    if (typed?.dropped && !typed.remaining) return { status: 'pass', message: '', detail: [`bỏ ${typed.dropped} import kiểu ./+types/* do react-router typegen sinh (dependency-cruiser không đọc rootDirs; tsc-build đã kiểm chúng)`] }
    return { status: 'fail', message: `depcruise báo lỗi (mã thoát ${r.code})`, fix: checker.hint, detail: tail(typed?.dropped ? typed.rest : out) }
  }
}

// ui-check (hooks/ui-check.mjs) thoát: 0 đạt · 1 có lỗi giao diện chặn · 2 không chạy được (cấu hình sai, app không lên) · 3 thiếu Playwright/trình duyệt của dự án.
// Mốc docs/ui-baseline.json do chính ui-check xử lý. Exit 3 ⇒ THIẾU (kèm các lệnh cài ui-check in ra), không tính đạt.
const UI_INSTALL = 'npm i -D playwright rồi npx playwright install chromium (dùng pnpm/yarn nếu dự án dùng)'
function judgeUiCheck(checker) {
  return (r, out) => {
    if (r.code === 0) return { status: 'pass', message: '' }
    if (r.code === 3) {
      const lines = out.split('\n')
      const at = lines.findIndex((l) => /bằng:\s*$/.test(l))
      const cmds = at < 0 ? [] : lines.slice(at + 1).filter((l) => /^\s+\S/.test(l)).map((l) => l.trim())
      return { status: 'missing', message: 'Chưa có Playwright (công cụ mở app thử như người dùng) trong dự án nên chưa kiểm được giao diện', fix: `Cài: ${cmds.length ? cmds.join(' && ') : UI_INSTALL}` }
    }
    if (r.code === 2) return { status: 'fail', message: 'Máy kiểm giao diện chưa chạy được (cấu hình .claude/ui.json chưa đúng hoặc app không mở lên)', detail: tail(out), fix: 'Làm theo dòng báo ở trên (thường là sửa .claude/ui.json hoặc lệnh start/url cho đúng app), rồi chạy lại flow check.' }
    const n = /Giao diện còn (\d+) lỗi chặn/.exec(out)?.[1]
    if (r.code === 1) return { status: 'fail', message: n ? `${n} lỗi giao diện chặn` : 'giao diện còn lỗi chặn', detail: tail(out), fix: checker.hint }
    return { status: 'fail', message: `ui-check báo lỗi lạ (mã thoát ${r.code})`, detail: tail(out), fix: checker.hint }
  }
}

// jscpd 5.x không còn cờ --gitignore (exit 2 "unexpected argument") và chỉ tôn trọng .gitignore khi thư mục là repo git ⇒ node_modules/dist phải bỏ rõ ràng. Mẫu glob (dấu *) và danh sách
// (dấu phẩy) trên dòng lệnh bị bộ lọc .cmd của Windows từ chối (jscpd cài bằng npm là shim .cmd) ⇒ ghi vào file cấu hình tạm rồi truyền --config (đường dẫn dùng dấu /).
export const JSCPD_IGNORE = ['**/node_modules/**', '**/dist/**']
const WXT_CONFIG_RE = /^wxt\.config\.(?:ts|js|mjs|mts)$/
const WXT_BUILD_DIRS = ['.output/chrome-mv3', '.output/firefox-mv3'] // WXT không đặt manifest.json ở gốc dự án mà build ra đây

// web-ext lint (bộ kiểm của Firefox) báo 2 lỗi mà bản Chrome-only không thể và không cần sửa: service_worker không kèm background.scripts (BACKGROUND_SERVICE_WORKER_NOFALLBACK)
// và thiếu id add-on (ADDON_ID_REQUIRED). Manifest chưa khai browser_specific_settings.gecko (không nhắm Firefox) ⇒ bỏ 2 mã đó (nói rõ đã bỏ); lỗi khác vẫn KHÔNG ĐẠT.
// Output không phải JSON đọc được ⇒ theo mã thoát như mọi checker khác (không đạt giả).
const FIREFOX_ONLY_CODES = ['BACKGROUND_SERVICE_WORKER_NOFALLBACK', 'ADDON_ID_REQUIRED']
function judgeWebExt(checker, manifestDir) {
  return (r, out) => {
    const byExit = () => (r.code === 0 ? { status: 'pass', message: '' } : { status: 'fail', message: `web-ext báo lỗi (mã thoát ${r.code})`, detail: tail(out), fix: checker.hint })
    const text = String(r.stdout ?? '')
    let report = null
    try { report = JSON.parse(text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1)) } catch { /* không phải JSON */ }
    if (!Array.isArray(report?.errors) || !report.errors.length) return byExit()
    const manifest = findManifest(manifestDir)?.manifest
    const forFirefox = Boolean(manifest?.browser_specific_settings?.gecko ?? manifest?.applications?.gecko)
    const real = forFirefox ? report.errors : report.errors.filter((e) => !FIREFOX_ONLY_CODES.includes(e?.code))
    const skipped = report.errors.length - real.length
    if (!real.length) return { status: 'pass', message: '', detail: [`bỏ ${skipped} lỗi chỉ của Firefox (${FIREFOX_ONLY_CODES.join(', ')}) vì manifest không khai browser_specific_settings.gecko (bản Chrome)`] }
    const line = (e) => `${e?.code ?? 'lỗi'}: ${String(e?.message ?? '').replace(/\s+/g, ' ')}${e?.file ? ` (${e.file}${e.line ? `:${e.line}` : ''})` : ''}`
    return { status: 'fail', message: `web-ext lint báo ${real.length} lỗi`, detail: tail(real.map(line).join('\n')), fix: checker.hint }
  }
}

// tsc -b (dự án nhiều tsconfig, composite) ghi .js/.d.ts cạnh từng .ts/.tsx cùng *.tsbuildinfo vào dự án đang kiểm ⇒ ESLint rồi báo hàng trăm "lỗi" trên rác đó. Kiểm kiểu không cần đầu ra:
// chạy `tsc -b --noEmit` (TS ≥ 5.6: không ghi .js/.d.ts, chỉ còn *.tsbuildinfo vì composite cấm --incremental false, TS6379); TS cũ từ chối bằng TS5094 ⇒ chạy lại `tsc -b` trơn.
// Cả hai đường đều dọn sau cùng (cleanup chạy cả khi lỗi / quá giờ): xoá file ĐẦU RA của trình biên dịch mà trước lần chạy git chưa từng thấy (chưa theo dõi, không bị .gitignore).
// Không đụng file đã theo dõi, file đã có sẵn (kể cả chưa theo dõi), file mới không phải đầu ra. Không hỏi được git (không phải repo, git lỗi) ⇒ không có mốc để so ⇒ KHÔNG xoá gì.
// "Đầu ra" = có file nguồn sinh ra nó nằm cạnh (a.js ← a.ts/a.tsx, b.mjs ← b.mts, x.js.map ← x.ts, tsconfig.app.tsbuildinfo ← tsconfig.app.json): file .js/.mjs người dùng hay phiên
// khác tạo đúng lúc tsc chạy không có nguồn như thế ⇒ giữ.
// Giới hạn: đầu ra rơi vào chỗ .gitignore (outDir, node_modules/.tmp) thì git không kể nên để nguyên (ESLint/git đều không thấy); thư mục rỗng tsc tạo ra (outDir) cũng để nguyên.
// Checker này `exclusive`: chạy SAU nhóm song song, nên không linter nào thấy file ghi dở và việc dọn không xoá nhầm file của checker khác.
const TSC_OUTPUT_RE = /\.(?:[cm]?js|jsx|d\.[cm]?ts|map|tsbuildinfo)$/i
const TSC_NOEMIT_REFUSED = /TS5094/
// Đuôi đầu ra → đuôi các file nguồn cùng tên gốc có thể sinh ra nó (xét theo thứ tự: .d.mts trước .mjs, .d.ts trước .js)
const TSC_SOURCES = [
  [/\.tsbuildinfo$/i, ['.json']],
  [/\.d\.mts$/i, ['.mts']],
  [/\.d\.cts$/i, ['.cts']],
  [/\.d\.ts$/i, ['.ts', '.tsx']],
  [/\.mjs$/i, ['.mts']],
  [/\.cjs$/i, ['.cts']],
  [/\.jsx?$/i, ['.ts', '.tsx']],
]

// rel (tính từ root, dấu /) là đầu ra của tsc: có file nguồn tương ứng nằm cạnh; x.js.map xét như x.js.
function hasTscSource(root, rel) {
  const out = rel.replace(/\.map$/i, '')
  const hit = TSC_SOURCES.find(([re]) => re.test(out))
  if (!hit) return false
  const base = out.replace(hit[0], '')
  return hit[1].some((ext) => fs.existsSync(path.join(root, ...`${base}${ext}`.split('/'))))
}

// Các file chưa theo dõi và không bị .gitignore (đường dẫn tính từ `root`, dấu /); không hỏi được git ⇒ null.
function untrackedFiles(ctx, root) {
  const r = ctx.git(['ls-files', '--others', '--exclude-standard', '-z'], { cwd: root })
  return r.code === 0 ? new Set(String(r.stdout).split('\0').filter(Boolean)) : null
}

// --- cổng của app mà checker tự bật (axe, ui-rules, seo-public) ----------------------------------------------------------------------------

// Chromium từ chối mở các cổng này (ERR_UNSAFE_PORT): trang không mở được dù server đã lên. wt-env.mjs có thể cấp PORT_BASE đúng 6000 (X11) hay 5060 (SIP).
const UNSAFE_PORTS = new Set([1, 7, 9, 11, 13, 15, 17, 19, 20, 21, 22, 23, 25, 37, 42, 43, 53, 69, 77, 79, 87, 95, 101, 102, 103, 104, 109, 110, 111, 113, 115, 117, 119, 123, 135, 137, 139, 143, 161, 179, 389, 427, 465, 512, 513, 514, 515, 526, 530, 531, 532, 540, 548, 554, 556, 563, 587, 601, 636, 989, 990, 993, 995, 1719, 1720, 1723, 2049, 3659, 4045, 4190, 5060, 5061, 6000, 6566, 6665, 6666, 6667, 6668, 6669, 6679, 6697, 10080])
const PORT_WINDOW = 20 // wt-env.mjs cấp mỗi worktree một cửa sổ 20 cổng bắt đầu từ PORT_BASE

// Cổng để bật app: PORT nếu đã đặt; không thì cổng đầu tiên mở được bằng trình duyệt trong cửa sổ PORT_BASE (wt-env.mjs alloc); không có gì ⇒ null (app dùng cổng mặc định của nó).
export function appPort(env = {}) {
  const valid = (v) => { const n = Number(v); return Number.isInteger(n) && n >= 1 && n <= 65535 ? n : null }
  const given = valid(env.PORT)
  if (given) return given
  const base = valid(env.PORT_BASE)
  if (!base) return null
  for (let p = base; p < base + PORT_WINDOW && p <= 65535; p++) if (!UNSAFE_PORTS.has(p)) return p
  return null
}

// --- seo-public: SEO + header của trang công khai (mẫu web-public) ---------------------------------------------------------------------------
// `playwright test --grep=seo --reporter=json` chạy e2e/seo.spec.ts của app: tắt JavaScript, giả bot Facebook, đọc thẻ title/mô tả/canonical/og:*, sitemap.xml, robots.txt,
// đường dẫn lạ phải 404, header (CSP có nonce, nosniff, chống nhúng) trên phản hồi thật; bật app trên cổng appPort(). Báo cáo JSON ⇒ từng ca đạt/không đạt; ca có chữ "header" ở tên
// cho biết header trên phản hồi thật đạt hay không ⇒ ctx.live.headers (web-headers đọc, chạy sau).
const SEO_NONE = 'Không có ca thử seo nào chạy (Playwright không tìm thấy test có chữ "seo" trong tên)'

// Báo cáo JSON của Playwright nằm cuối stdout; trước nó có thể có dòng log khác (kể cả log dạng JSON) ⇒ thử từng dấu "{" đứng đầu dòng,
// lấy khối đầu tiên parse được và có `suites`. Không tìm được ⇒ null (judge báo không đạt, không bao giờ đạt giả).
export function playwrightReport(text) {
  const s = String(text ?? '')
  const b = s.lastIndexOf('}')
  if (b < 0) return null
  for (let a = s.indexOf('{'); a >= 0 && a < b; a = s.indexOf('{', a + 1)) {
    if (a > 0 && s[a - 1] !== '\n') continue
    try {
      const j = JSON.parse(s.slice(a, b + 1))
      if (j && Array.isArray(j.suites)) return j
    } catch { /* thử dấu "{" đầu dòng kế tiếp */ }
  }
  return null
}

const specsOf = (suites) => (suites ?? []).flatMap((s) => [...(s.specs ?? []), ...specsOf(s.suites)])
const firstError = (spec) => {
  const res = (spec.tests ?? []).flatMap((t) => t.results ?? []).find((x) => x.error || x.errors?.length)
  return clean(res?.error?.message ?? res?.errors?.[0]?.message ?? '').split('\n').map((l) => l.trim()).filter(Boolean).slice(0, 2).join(' · ')
}

function judgeSeoPublic(checker, ctx) {
  return (r, out) => {
    const report = playwrightReport(r.stdout)
    if (!report) {
      // Playwright không in được báo cáo (app không lên, cấu hình hỏng…): theo mã thoát, không bao giờ đạt giả.
      return r.code === 0 ? { status: 'fail', message: 'Playwright thoát 0 nhưng không có báo cáo đọc được nên không biết ca nào đạt', fix: checker.hint } : { status: 'fail', message: `Playwright báo lỗi (mã thoát ${r.code}) trước khi có kết quả ca thử (thường: app không lên được ở bản build)`, detail: tail(out), fix: checker.hint }
    }
    const specs = specsOf(report.suites)
    const bad = specs.filter((s) => !s.ok)
    const header = specs.filter((s) => /header/i.test(s.title))
    if (header.length) ctx.live = { ...ctx.live, headers: header.every((s) => s.ok), detail: header.filter((s) => !s.ok).map((s) => `${s.title}: ${firstError(s)}`) }
    if (!specs.length) return { status: 'fail', message: SEO_NONE, fix: checker.hint }
    if (!bad.length) return { status: 'pass', message: `${specs.length} ca seo đạt (tắt JS, giả bot Facebook): thẻ title/mô tả/canonical/og, sitemap.xml, robots.txt, 404 thật, header` }
    return { status: 'fail', message: `${bad.length}/${specs.length} ca seo không đạt`, detail: bad.map((s) => `${s.title}: ${firstError(s)}`), fix: checker.hint }
  }
}

export const PLANNERS = {
  'ui-check': ({ checker }) => ({ runs: [{ args: checker.args ?? [], judge: judgeUiCheck(checker) }] }),

  'seo-public': ({ checker, ctx }) => ({ runs: [{ args: checker.args ?? [], judge: judgeSeoPublic(checker, ctx) }] }),

  'tsc-build': ({ root, checker, ctx }) => {
    const args = checker.args ?? []
    const before = untrackedFiles(ctx, root)
    // Chỉ khi đã phải chạy `-b` trơn (TS cũ) tsc mới ghi .js/.d.ts; với `--noEmit` nó chỉ ghi *.tsbuildinfo ⇒ chỉ dọn đúng loại đó, để cặp .ts/.js
    // mà người dùng hay phiên khác tạo đúng lúc đang kiểm không bao giờ bị đụng (còn nguy cơ ấy chỉ ở TS cũ).
    let emitted = !args.includes('--noEmit')
    const cleanup = () => {
      const after = before && untrackedFiles(ctx, root)
      if (!after) return
      for (const rel of after) {
        if (before.has(rel) || !TSC_OUTPUT_RE.test(rel) || !hasTscSource(root, rel)) continue
        if (!emitted && !/\.tsbuildinfo$/i.test(rel)) continue
        try { fs.unlinkSync(path.join(root, ...rel.split('/'))) } catch { /* không xoá được (đang bị khoá…) thì thôi, file khác vẫn phải được dọn */ }
      }
    }
    const retry = { when: TSC_NOEMIT_REFUSED, args: args.filter((a) => a !== '--noEmit'), onRetry: () => (emitted = true) }
    return { runs: [{ args, retry }], cleanup }
  },

  // --config thay cho .jscpd.json của dự án ⇒ gộp cấu hình có sẵn của dự án (nếu đọc được) với danh sách bỏ của kit, không làm mất ignore riêng của dự án.
  jscpd: ({ root, checker }) => {
    let own = {}
    try {
      const j = JSON.parse(fs.readFileSync(path.join(root, '.jscpd.json'), 'utf8').replace(/^﻿/, ''))
      if (j && typeof j === 'object' && !Array.isArray(j)) own = j
    } catch { /* không có hoặc không đọc được ⇒ chỉ dùng danh sách của kit */ }
    const ignore = [...new Set([...(Array.isArray(own.ignore) ? own.ignore.filter((x) => typeof x === 'string') : []), ...JSCPD_IGNORE])]
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'flow-check-jscpd-'))
    const cfg = path.join(tmp, 'jscpd.json')
    // xoá từng file rồi thư mục (xem ghi chú ở planner oasdiff)
    const cleanup = () => { try { fs.unlinkSync(cfg) } catch { /* chưa ghi được thì không có gì để xoá */ } fs.rmdirSync(tmp) }
    try { fs.writeFileSync(cfg, JSON.stringify({ ...own, ignore })) } catch (e) { cleanup(); throw e }
    return { runs: [{ args: ['--config', cfg.replace(/\\/g, '/'), ...(checker.args ?? [])] }], cleanup }
  },

  // web-ext lint cần thư mục có manifest.json (output JSON để lọc 2 lỗi chỉ của Firefox, xem judgeWebExt). Dự án WXT (có wxt.config.*) không có manifest ở gốc:
  // manifest nằm ở thư mục build ngoài .output (vd outDir "dist" của mẫu kit) ⇒ lint ngay đó; còn dùng .output/chrome-mv3 ⇒ --source-dir đúng thư mục đó, chạy từ gốc dự án;
  // chưa build ⇒ THIẾU, không để web-ext báo đỏ giả.
  'web-ext': ({ dir, root, checker }) => {
    const args = checker.args ?? []
    const lint = (manifestDir, patch = {}) => ({ runs: [{ args, judge: judgeWebExt(checker, manifestDir), ...patch }] })
    let names = []
    try { names = fs.readdirSync(dir) } catch { /* không đọc được thư mục thì để chạy theo cấu hình */ }
    if (!names.some((f) => WXT_CONFIG_RE.test(f))) return lint(root)
    const underOutput = path.relative(dir, root).split(path.sep).includes('.output')
    if (isFile(path.join(root, 'manifest.json')) && !underOutput) return lint(root)
    const build = WXT_BUILD_DIRS.find((rel) => isFile(path.join(dir, ...rel.split('/'), 'manifest.json')))
    if (!build) return { missing: { message: 'Chưa có bản build của extension (WXT build ra thư mục dist/ hoặc .output/chrome-mv3) nên chưa kiểm được', fix: 'Chạy lệnh build của dự án (vd npm run build) rồi chạy lại.' } }
    return { ...lint(path.join(dir, build), { args: [...args, '--source-dir', build], cwd: dir }), toolDirs: [dir] }
  },

  // depcruise --config .dependency-cruiser.mjs (dự án còn .cjs cũ: .cjs) [--ignore-known <mốc>] --output-type err-long -- <root…>, chạy ở gốc dự án
  // (đối số do arch.mjs dựng từ docs/arch.json; root đứng sau `--`).
  depcruise: ({ dir, checker, ctx }) => {
    const { arch, errors } = loadArch(dir)
    if (!arch) return planBroken(errors, checker, ctx)
    const plan = depcruiseArgs(dir, { ignoreKnown: loadBaseline(dir) !== null })
    if (!plan) return { skip: 'docs/arch.json không có phần web hay tiện ích trình duyệt', quiet: true }
    const cfg = depcruiseConfigFile(dir)
    if (!isFile(path.join(dir, cfg))) return { fail: { message: `Chưa có ${cfg} (cấu hình sinh từ docs/arch.json)`, fix: GEN_FIX } }
    const rt = roots(dir)
    const typegen = fs.existsSync(path.join(dir, '.react-router', 'types'))
    return { runs: [{ args: plan.args, cwd: plan.cwd, judge: judgeDepcruise(checker, { ts: usesTypeScript(dir), typegen }) }], toolDirs: [...new Set([rt.web, rt.extension].filter(Boolean))], install: `npm i -D ${DEPCRUISE_PKGS} (${DEPCRUISE_WHERE})` }
  },

  // go-arch-lint check --json cho từng phần Go; vi phạm cũ trong docs/arch-baseline.json không tính.
  'go-arch-lint': ({ dir, checker, ctx }) => {
    const { arch, errors } = loadArch(dir)
    if (!arch) return planBroken(errors, checker, ctx)
    const lint = goArchLintRuns(dir)
    if (!lint.length) return { skip: 'docs/arch.json không có phần Go nào có miền', quiet: true }
    const ungen = lint.find((r) => !r.exists)
    if (ungen) return { fail: { message: `Chưa có ${ungen.file} (cấu hình sinh từ docs/arch.json)`, fix: GEN_FIX } }
    return { runs: lint.map((r) => ({ label: lint.length > 1 ? r.part : undefined, args: r.args, cwd: r.cwd, judge: (res, out) => judgeGoArch(dir, res, out, checker.hint) })) }
  },

  // golangci-lint: có mốc go.newFromRev trong docs/arch-baseline.json ⇒ thêm --new-from-rev=<commit> (lỗi cũ lúc chốt mốc không tính). Không có mốc ⇒ như cũ.
  'golangci-baseline': ({ dir, checker }) => {
    const rev = loadBaseline(dir)?.go?.newFromRev
    if (typeof rev !== 'string' || !HEX.test(rev)) return null
    // option trước, `--`, rồi mới tới đích quét (./...): đích bắt đầu từ './...' trở đi trong args của checker
    const base = checker.args ?? []
    const at = base.indexOf('./...')
    const head = at < 0 ? base : base.slice(0, at)
    return { runs: [{ args: [...head, `--new-from-rev=${rev}`, ...(at < 0 ? [] : ['--', ...base.slice(at)])] }] }
  },

  // oasdiff breaking --fail-on ERR <bản ở nhánh chính (file tạm)> <bản hiện tại>, mỗi file openapi đổi một lệnh. Không đổi / file mới / chưa có nhánh chính ⇒ bỏ qua có lý do.
  oasdiff: ({ dir, ctx }) => {
    const files = OPENAPI_FILES.filter((f) => isFile(path.join(dir, f)))
    if (!files.length) return { skip: 'dự án không có file openapi', quiet: true }
    const base = ctx.getBase()
    if (!base) return { skip: NO_BASE }
    const runs = []
    const notes = []
    let tmp = null
    // Xoá từng file rồi thư mục: Node trên Windows có lúc để rmSync lặng lẽ không xoá được đường dẫn có chữ có dấu (vd tên người dùng tiếng Việt) mà không báo lỗi.
    const cleanup = () => {
      if (!tmp) return
      for (const f of fs.readdirSync(tmp)) fs.unlinkSync(path.join(tmp, f))
      fs.rmdirSync(tmp)
    }
    try {
      for (const f of files) {
        const old = ctx.git(['show', `${base.fork}:./${f}`], { cwd: dir })
        if (old.code !== 0) { notes.push(`${f} là file mới, chưa có ở ${base.ref} nên chưa có gì để so`); continue }
        if (lf(old.stdout) === lf(fs.readFileSync(path.join(dir, f), 'utf8'))) { notes.push(`${f} không đổi so với ${base.ref}`); continue }
        tmp ??= fs.mkdtempSync(path.join(os.tmpdir(), 'flow-check-oas-'))
        const oldFile = path.join(tmp, `${base.ref.replace(/[^\w.-]/g, '_')}-${runs.length}${path.extname(f)}`)
        fs.writeFileSync(oldFile, old.stdout)
        runs.push({ label: files.length > 1 ? f : undefined, args: ['breaking', '--fail-on', 'ERR', '--', oldFile, f], cwd: dir, alias: [[oldFile, `${base.ref}:${f}`]] })
      }
    } catch (e) { cleanup(); throw e }
    return runs.length ? { runs, cleanup } : { skip: notes.join('; ') }
  },

  // squawk <các file migration .sql đổi so với nhánh chính, trừ migration của D1>.
  squawk: ({ dir, ctx }) => {
    if (!hasMigrations(dir)) return { skip: 'dự án không có migration SQL', quiet: true }
    const base = ctx.getBase()
    if (!base) return { skip: NO_BASE }
    const changed = ctx.changed()
    if (!changed) return { skip: 'Không hỏi được git file nào đã đổi nên chưa kiểm migration.' }
    const files = changed.filter((f) => MIGRATION_RE.test(f) && isFile(path.join(dir, f))).sort()
    const cache = new Map()
    const postgres = files.filter((f) => !isD1Migration(dir, f, cache))
    if (files.length && !postgres.length) return { skip: 'migration D1/SQLite (wrangler có d1_databases), không phải Postgres nên squawk không áp dụng' }
    return postgres.length ? { runs: [{ args: [...SQUAWK_EXCLUDE, '--', ...postgres] }] } : { skip: `không có migration SQL nào đổi so với ${base.ref}` }
  },

  // ui-token: có git base + diff ⇒ chỉ quét file UI đổi; có base mà diff rỗng ⇒ bỏ qua (tránh đỏ ở main của dự án cũ); chưa có base ⇒ quét `.`.
  'ui-token': ({ dir, root, ctx }) => {
    const base = ctx.getBase()
    const changed = base ? ctx.changed() : null
    if (changed === null) return null
    if (changed.length === 0) return { skip: `không có file giao diện nào đổi so với ${base.ref}` }
    const relRoot = path.relative(dir, root).replace(/\\/g, '/')
    const underRoot = (f) => !relRoot || relRoot === '.' || f === relRoot || f.startsWith(`${relRoot}/`)
    const UI_AST_RE = /\.(?:tsx|jsx|ts|js|mjs|cjs|mts|cts)$/i
    const files = changed
      .filter((f) => underRoot(f) && UI_AST_RE.test(f) && isFile(path.join(dir, f)))
      .sort()
    if (!files.length) return { skip: `không có file giao diện nào đổi so với ${base.ref}` }
    const chunks = []
    for (let i = 0; i < files.length; i += 100) chunks.push(files.slice(i, i + 100))
    return {
      runs: chunks.map((chunk, i) => ({
        label: chunks.length > 1 ? `nhóm ${i + 1}` : undefined,
        args: ['scan', '--config', '{kit}/rules/ui/sgconfig.yml', '--', ...chunk],
        cwd: dir,
      })),
    }
  },
}

// --- chạy checker ----------------------------------------------------------------------------------------------------------------------

// install: chuỗi, hoặc {win32, posix, darwin?}; darwin (Mac) nếu có thì thắng posix.
const installText = (inst, platform) => (typeof inst === 'string' ? inst : platform === 'win32' ? inst.win32 ?? inst.posix : (platform === 'darwin' ? inst.darwin : undefined) ?? inst.posix ?? inst.win32)

async function mapPool(items, limit, fn) {
  const out = new Array(items.length)
  let next = 0
  const worker = async () => { for (let i = next++; i < items.length; i = next++) out[i] = await fn(items[i], i) }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker))
  return out
}

// Tìm công cụ của checker trong các ứng viên `cmd`; có `identify` thì --version phải khớp (vd `sg` của hệ điều hành không phải ast-grep).
async function resolveTool(c, cwd, ctx) {
  for (const name of [].concat(c.cmd)) {
    const file = ctx.which(name, { cwd, env: ctx.env, platform: ctx.platform })
    if (!file) continue
    if (c.identify) {
      const v = await ctx.exec(file, ['--version'], { cwd, timeoutMs: VERSION_TIMEOUT_MS, env: ctx.env, platform: ctx.platform })
      if (!new RegExp(c.identify, 'i').test(clean(`${v.stdout}\n${v.stderr}`))) continue
    }
    return { name, file }
  }
  return null
}

// Chạy MỘT lệnh của checker → { status, message, fix?, detail? }. Lệnh không chạy được / quá giờ / mã thoát lạ ⇒ không bao giờ pass im lặng.
async function execRun(c, tool, run, root, ctx) {
  const timeoutMs = c.timeoutMs ?? DEFAULT_TIMEOUT_MS
  const call = (list) => ctx.exec(tool.file, list.map((a) => a.replaceAll('{kit}', KIT_SLASH).replaceAll('{hooks}', HOOKS_SLASH)), { cwd: run.cwd ?? root, timeoutMs, env: ctx.env, platform: ctx.platform })
  let r = await call(run.args)
  // run.retry = { when: RegExp, args }: công cụ bản cũ từ chối cờ (vd tsc < 5.6 không nhận `-b --noEmit`) ⇒ chạy lại với đối số khác. Chỉ khi lệnh đầu chạy được (không lỗi, không quá giờ) mà output khớp `when`.
  if (run.retry && !r.error && !r.timedOut && run.retry.when.test(clean(`${r.stdout}\n${r.stderr}`))) {
    run.retry.onRetry?.()
    r = await call(run.retry.args)
  }
  if (r.error) {
    if (r.error.code === 'ENOENT') return { status: 'missing', message: `Chưa cài ${tool.name}`, fix: `Cài: ${installText(c.install, ctx.platform)}` }
    if (r.error.code === 'EUNSAFE') return { status: 'fail', message: `Không chạy được ${tool.name}: ${r.error.message}`, fix: 'Đường dẫn có dấu cách hoặc ký tự lạ nên không chạy được qua shim .cmd: cài bản .exe của công cụ (không qua npm) hoặc dùng đường dẫn không có dấu cách.' }
    return { status: 'fail', message: `Không chạy được ${tool.name}: ${r.error.message}`, fix: c.hint }
  }
  if (r.timedOut) return { status: 'fail', message: `Quá thời gian ${Math.round(timeoutMs / 1000)} giây, đã dừng ${tool.name}`, fix: c.hint }
  let out = clean(`${r.stdout}\n${r.stderr}`)
  for (const [from, to] of run.alias ?? []) out = out.replaceAll(from, to) // vd đường dẫn file tạm của bản cũ ⇒ "main:openapi.yaml" cho dễ đọc
  if (run.judge) return run.judge(r, out)
  const exitOk = (c.passOn?.exit ?? [0]).includes(r.code)
  const matchOk = !c.passOn?.match || new RegExp(c.passOn.match, 'i').test(out)
  if (exitOk && matchOk) return { status: 'pass', message: '' }
  return {
    status: 'fail',
    message: exitOk ? `${tool.name} chạy xong nhưng không thấy dòng xác nhận đạt` : `${tool.name} báo lỗi (mã thoát ${r.code})`,
    fix: c.hint,
    detail: tail(out),
  }
}

// Gộp kết quả của nhiều lệnh (vd mỗi phần Go / mỗi file openapi một lệnh): có lệnh không đạt ⇒ không đạt, ghi rõ lệnh nào.
function mergeOutcomes(runs, outcomes, c) {
  if (outcomes.length === 1) return outcomes[0]
  const tag = (i) => (runs[i].label ? `[${runs[i].label}] ` : '')
  const bad = outcomes.map((o, i) => ({ o, i })).filter(({ o }) => o.status !== 'pass')
  if (!bad.length) return { status: 'pass', message: outcomes.map((o) => o.message).filter(Boolean).join('; ') }
  return {
    status: 'fail',
    message: bad.map(({ o, i }) => `${tag(i)}${o.message}`).join(' · '),
    detail: bad.flatMap(({ o, i }) => (o.detail ?? []).map((d) => `${tag(i)}${d}`)).slice(0, DETAIL_LINES * 2),
    fix: [...new Set(bad.map(({ o }) => o.fix).filter(Boolean))].join('  |  ') || c.hint,
  }
}

async function runOne(c, root, ctx) {
  const t0 = Date.now()
  const res = (patch) => ({ id: c.id, title: c.title, stack: c.stack, required: c.required, status: 'skip', message: '', fix: null, detail: [], ...patch, ms: Date.now() - t0 })
  let cleanup = null
  try {
    if (!matches(c.detect, root)) return c.quietSkip ? null : res({ status: 'skip', message: c.skipWhy ?? 'không áp dụng cho dự án này' })

    let plan = null
    if (c.plan) {
      const planner = ctx.planners[c.plan]
      if (!planner) return res({ status: 'fail', message: `bộ lập kế hoạch "${c.plan}" không tồn tại`, fix: 'Cập nhật kit (hooks/flow-check.mjs).' })
      plan = await planner({ dir: ctx.dir, root, checker: c, ctx })
      cleanup = plan?.cleanup ?? null
      if (plan?.skip) return plan.quiet ? null : res({ status: 'skip', message: plan.skip })
      if (plan?.fail) return res({ status: 'fail', message: plan.fail.message, detail: plan.fail.detail ? tail(plan.fail.detail.join('\n')) : [], fix: plan.fail.fix ?? c.hint })
      if (plan?.missing) return res({ status: 'missing', message: plan.missing.message, fix: plan.missing.fix ?? c.hint })
    }

    const missing = []
    const fixes = []
    let tool = null
    if (c.cmd !== undefined) {
      // Thư mục planner chỉ định (vd frontend/ của Wails) TRƯỚC, rồi gốc dự án: findTool đi từ thư mục đó lên node_modules/.bin của các thư mục cha rồi mới tới PATH, nên bản cài
      // trong dự án thắng bản global (bản global không thấy typescript của dự án).
      for (const where of [...new Set([...(plan?.toolDirs ?? []), root])]) {
        tool = await resolveTool(c, where, ctx)
        if (tool) break
      }
      if (!tool) {
        missing.push([].concat(c.cmd)[0])
        fixes.push(`Cài: ${plan?.install ?? installText(c.install, ctx.platform)}${c.docs ? ` (${c.docs})` : ''}`)
      }
    }
    if (c.requires) {
      const pkg = readPackageJson(root)
      const lacking = c.requires.pkgs.filter((p) => !hasDep(pkg, [p]))
      if (lacking.length) {
        missing.push(...lacking)
        fixes.push(`Cài: ${c.requires.install}`)
      }
    }
    if (missing.length) return res({ status: 'missing', message: `Chưa cài ${missing.join(', ')}`, fix: [...new Set(fixes)].join('  |  ') })

    if (c.internal) {
      const fn = ctx.internals[c.internal]
      if (!fn) return res({ status: 'fail', message: `checker nội bộ "${c.internal}" không tồn tại`, fix: 'Cập nhật kit (hooks/flow-check.mjs).' })
      const r = await fn({ dir: ctx.dir, root, checker: c, ctx })
      if (r.quiet && c.quietSkip) return null // checker nội bộ tự thấy không áp dụng (vd không có SPEC đang làm) ⇒ không hiện dòng BỎ QUA
      return res({ ...r, detail: r.detail ? tail(r.detail.join('\n')) : [] })
    }

    const runs = plan?.runs ?? [{ args: c.args ?? [] }]
    const outcomes = []
    for (const run of runs) {
      const o = await execRun(c, tool, run, root, ctx)
      if (o.status === 'missing') return res(o)
      outcomes.push(o)
    }
    return res(mergeOutcomes(runs, outcomes, c))
  } catch (e) {
    return res({ status: 'fail', message: `Không chạy được: ${e.message}`, fix: c.hint })
  } finally {
    try { cleanup?.() } catch { /* dọn file tạm không được thì thôi, không làm đổi kết quả */ }
  }
}

// Chạy mọi checker áp dụng cho dự án. Checker có stack 'all' luôn chạy ở gốc; còn lại chỉ khi stack có mặt, chạy ở root của stack (xem lib/stack.mjs roots).
// deps tiêm để test: which(name,{cwd,env,platform}) → đường dẫn|null · exec(file,args,{cwd,timeoutMs,env,platform}) → {code,stdout,stderr,timedOut,error} · internals · planners ·
// git(args,{cwd}) → {code,stdout,stderr} · concurrency. base = nhánh chính để so (mặc định main rồi master; xem resolveBase). Checker `quietSkip` không áp dụng ⇒ không có dòng nào trong results.
export async function runChecks({ dir, checkers, env, platform, which, exec, internals, planners, git, base, concurrency = 4 } = {}) {
  const abs = path.resolve(dir)
  const stacks = detect(abs)
  const rt = roots(abs)
  const gitFn = git ?? defaultGit
  const memo = {}
  // Checker tự bật app (axe, ui-rules, seo-public) dùng biến PORT. Chưa đặt PORT mà có PORT_BASE (wt-env.mjs alloc, cửa sổ 20 cổng của worktree) ⇒ bật app trên cổng đó, không dùng cổng mặc định.
  const baseEnv = env ?? { ...process.env, NO_COLOR: '1' }
  const port = baseEnv.PORT ? null : appPort(baseEnv)
  const ctx = {
    dir: abs,
    stacks,
    env: port ? { ...baseEnv, PORT: String(port) } : baseEnv,
    platform: platform ?? process.platform,
    which: which ?? ((name, o) => findTool(name, o)),
    exec: exec ?? execIn,
    internals: { ...INTERNALS, ...internals },
    planners: { ...PLANNERS, ...planners },
    git: (args, o = {}) => gitFn(args, { cwd: o.cwd ?? abs }),
    getBase: () => (memo.base !== undefined ? memo.base : (memo.base = resolveBase(abs, { git: gitFn, ref: base ?? undefined }))),
    changed: () => (memo.changed !== undefined ? memo.changed : (memo.changed = changedFiles(abs, ctx.getBase(), gitFn))),
  }
  const applies = (c) => stacksOf(c).some((s) => s === 'all' || stacks.includes(s))
  const items = checkers.filter(applies)
  ctx.archOwner = items.find((c) => ARCH_CHECKS.has(c.internal ?? c.plan))?.id
  // Chạy ở root của stack đầu tiên (theo thứ tự khai trong checker) mà dự án có; 'all' ⇒ gốc dự án.
  const rootOf = (c) => (stacksOf(c).includes('all') ? abs : rt[stacksOf(c).find((s) => stacks.includes(s))])
  const runItem = (c) => runOne(c, rootOf(c), ctx)
  // Checker `exclusive` (tự bật app trên cổng cố định: axe qua webServer của Playwright, ui-check bật dev server) chạy NỐI TIẾP từng cái SAU nhóm song song: hai cái cùng cổng
  // mà chạy chồng thì tắt server của nhau ⇒ đỏ giả. Kết quả vẫn xếp theo thứ tự trong checkers.json.
  const done = new Array(items.length)
  const parallel = items.map((c, i) => i).filter((i) => !items[i].exclusive)
  await mapPool(parallel, concurrency, async (i) => { done[i] = await runItem(items[i]) })
  for (let i = 0; i < items.length; i++) if (items[i].exclusive) done[i] = await runItem(items[i])
  const results = done.filter(Boolean)
  const count = (s) => results.filter((r) => r.status === s).length
  const summary = { pass: count('pass'), fail: count('fail'), missing: count('missing'), skip: count('skip'), missingRequired: results.filter((r) => r.status === 'missing' && r.required).length }
  return { dir: abs, stacks, results, summary, ok: summary.fail === 0 && summary.missingRequired === 0 }
}

export const exitCode = (report) => (report.ok ? 0 : 1)

// --- bảng chữ ---------------------------------------------------------------------------------------------------------------------------

const LABEL = { pass: 'ĐẠT', fail: 'KHÔNG', missing: 'THIẾU', skip: 'BỎ QUA' }

export function formatReport(report) {
  const { summary: s } = report
  const lines = [
    `flow-check — ${report.dir}`,
    `Loại dự án: ${report.stacks.map((x) => STACK_LABEL[x] ?? x).join(', ') || 'chưa nhận ra (chỉ chạy kiểm chung)'}`,
    '',
  ]
  for (const r of report.results) {
    const head = `${LABEL[r.status].padEnd(7)} ${r.id.padEnd(16)} ${r.title}`
    if (r.status === 'skip') { lines.push(`${head} — ${r.message}`); continue }
    lines.push(r.status === 'missing' && r.required ? `${head} (bắt buộc)` : head)
    if (r.status === 'pass') { for (const d of r.detail) lines.push(`          | ${d}`); continue } // đạt nhưng có ghi chú (vd SPEC kiểu cũ chỉ nhắc)
    if (r.message) lines.push(`          ! ${r.message}`)
    for (const d of r.detail) lines.push(`          | ${d}`)
    if (r.fix) lines.push(`          -> ${r.fix}`)
  }
  const parts = [`${s.pass} đạt`, `${s.fail} không đạt`, `${s.missing} thiếu công cụ${s.missing ? ` (${s.missingRequired} bắt buộc)` : ''}`, `${s.skip} bỏ qua`]
  lines.push('', `Kết quả: ${report.ok ? 'ĐẠT' : 'KHÔNG ĐẠT'} — ${parts.join(' · ')}`)
  return `${lines.join('\n')}\n`
}

// --- CLI -------------------------------------------------------------------------------------------------------------------------------

const USAGE = `flow-check.mjs — máy kiểm theo loại dự án
  --dir <thư mục>      dự án cần kiểm (mặc định: thư mục hiện tại)
  --json               in JSON thay cho bảng
  --checkers <file>    dùng danh sách checker khác (mặc định kit/checkers.json)
  --base <nhánh>       nhánh chính để so file đổi / openapi / migration (mặc định: main, không có thì master)
exit: 0 đạt · 1 không đạt hoặc thiếu công cụ bắt buộc · 2 dùng sai / cấu hình hỏng`

function parseArgs(argv) {
  const o = { dir: process.cwd(), json: false, checkers: DEFAULT_CHECKERS, help: false }
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (a === '--json') o.json = true
    else if (a === '-h' || a === '--help') o.help = true
    else if (a === '--dir' || a === '--checkers' || a === '--base') {
      const v = argv[++i]
      if (!v || v.startsWith('--')) return { usage: `${a} cần một giá trị` }
      if (a === '--dir') o.dir = v
      else if (a === '--base') o.base = v
      else o.checkers = v
    } else return { usage: `cờ lạ ${a}` }
  }
  return o
}

// deps tiêm để test: { stdout, stderr, which, exec, internals, planners, git, env, platform }. Trả mã thoát.
export async function main(argv = process.argv.slice(2), deps = {}) {
  const out = deps.stdout ?? process.stdout
  const err = deps.stderr ?? process.stderr
  const o = parseArgs(argv)
  if (o.usage) { err.write(`flow-check: ${o.usage}\n${USAGE}\n`); return 2 }
  if (o.help) { out.write(`${USAGE}\n`); return 0 }
  const dir = path.resolve(o.dir)
  if (!fs.existsSync(dir) || !fs.statSync(dir).isDirectory()) { err.write(`flow-check: không thấy thư mục dự án: ${dir}\n`); return 2 }
  let loaded
  try {
    loaded = loadCheckers(o.checkers)
  } catch (e) {
    err.write(`flow-check: không đọc được ${o.checkers} (${e.message})\n`)
    return 2
  }
  if (loaded.errors.length) {
    err.write(`flow-check: ${o.checkers} không hợp lệ:\n${loaded.errors.map((e) => `  - ${e}`).join('\n')}\n`)
    return 2
  }
  if (o.base !== undefined && !resolveBase(dir, { git: deps.git, ref: o.base })) {
    err.write(`flow-check: --base ${o.base}: không thấy nhánh này trong repo git của dự án (hoặc nó không có điểm chung với nhánh đang đứng). Kiểm tên nhánh bằng: git branch --list\n`)
    return 2
  }
  const report = await runChecks({ dir, checkers: loaded.checkers, which: deps.which, exec: deps.exec, internals: deps.internals, planners: deps.planners, git: deps.git, base: o.base, env: deps.env, platform: deps.platform })
  out.write(o.json ? `${JSON.stringify(report, null, 2)}\n` : formatReport(report))
  return exitCode(report)
}

if (process.argv[1] && fs.realpathSync(process.argv[1]) === fs.realpathSync(fileURLToPath(import.meta.url))) {
  main().then((code) => { process.exitCode = code })
}

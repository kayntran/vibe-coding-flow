// don: dọn thư mục có kiểm tra trước, thay cho lệnh xoá đệ quy (bị flow-gate + mod chan-nguy-hiem chặn, và làm app bật hộp hỏi) [psic].
//   node ~/.claude/hooks/don.mjs <đường dẫn>…     mỗi đường dẫn in một dòng "đã dọn" / "từ chối: lý do"; có từ chối ⇒ exit 1.
//   node ~/.claude/hooks/don.mjs --quet [--thu] [--ngay <n>] [--tu <mốc ms>]   quét đồ tạm cũ không ai đụng (xem cuối file) [12e1].
//   node ~/.claude/hooks/don.mjs --chay "lệnh"   giữ dữ liệu lỗi tới khi thử lại đạt hoặc 7 ngày không hoạt động.
//   node ~/.claude/hooks/don.mjs --worktrees [repo] [--thu] [--tuoi <phut>] [--tat-ca]   tự dọn worktree phụ sạch đã gộp trong .claude/worktrees và ~/.t3/worktrees (mặc định ≥ 30 phút không hoạt động; giữ file .env/DB bị ignore).
// Chỉ dọn 4 loại, còn lại từ chối:
//   1. Bên trong thư mục tạm: thư mục tạm hệ thống, <ổ đĩa>:\tmp, /tmp (không phải chính thư mục tạm), và không chứa repo git độc lập.
//   2. Thư mục build trong một git repo (BUILD_NAMES) mà git đang bỏ qua (.gitignore) và không theo dõi file nào trong đó.
//   3. Worktree phụ đã gộp sạch (nhận cả cherry-pick và squash-merge): không còn thay đổi code chưa commit (bỏ qua rác tạm AI theo danh sách cho phép trong .claude/, *.tsbuildinfo), không khoá, không file nhạy cảm, tự dừng tiến trình build/dev thừa giữ khoá trên Windows khi cần.
//   4. Bản sao làm việc còn sót: <repo>/.claude/worktrees/<tên> mà git đã gỡ khỏi danh sách worktree, không còn .git, git không theo dõi.
//   (1.) Thư mục nhà là repo git thì thư mục tạm bên trong nó vẫn tính là thư mục tạm.
// Không bao giờ dọn: gốc ổ đĩa, thư mục người dùng, thư mục đang đứng hoặc thư mục cha của nó, đường dẫn có ký tự đại diện.
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

export const BUILD_NAMES = new Set(['dist', 'build', 'out', '.next', '.nuxt', '.output', '.astro', '.turbo', '.cache', '.vite', 'node_modules', 'coverage', 'target', '__pycache__', 'test-results', 'playwright-report'])
const WORKTREE_IGNORE_DIRS = new Set([...BUILD_NAMES, '.parcel-cache', '.svelte-kit', '.pytest_cache', '.mypy_cache', '.ruff_cache', '.gradle'])
const WORKTREE_IGNORE_FILES = new Set(['.ds_store', 'thumbs.db', '.eslintcache', '.stylelintcache'])
const WORKTREE_SCAN_SKIP = new Set(['.git', 'node_modules'])

const AMBIGUOUS_NAMES = new Set(['dist', 'build', 'out', 'target', 'coverage', '.output'])
const PROJECT_FILES = ['package.json', 'go.mod', 'Cargo.toml', 'pyproject.toml', 'pom.xml', 'build.gradle', 'composer.json']
const SAFE_CLAUDE_UNTRACKED_DIRS = /^(?:shots(?:-[^/]+)?|xem(?:-thu)?(?:-[^/]+)?|mobbin-refs|tmp|cache|evidence)$/i
const SAFE_CLAUDE_UNTRACKED_FILES = /\.(?:png|jpe?g|webp|gif|log|tsbuildinfo)$/i
const SAFE_KILL_PROCS = new Set([
  'node.exe', 'esbuild.exe', 'vite.exe', 'tsx.exe', 'tsc.exe', 'vitest.exe', 'playwright.exe',
  'go.exe', 'gopls.exe', 'cargo.exe', 'rustc.exe', 'rust-analyzer.exe',
  'python.exe', 'python3.exe', 'uvicorn.exe', 'bun.exe', 'deno.exe',
  'workerd.exe', 'wrangler.exe', 'chrome.exe', 'msedge.exe', 'chromium.exe',
])
const PROTECTED_CMD_RE = /(?:claude-code|@anthropic-ai|codex|antigravity|t3-code|vaultdock|don\.mjs|so-chot-mcp|mcp-server)/i

const WIN = process.platform === 'win32'
const low = (p) => (WIN ? p.toLowerCase() : p)
const native = (p) => (WIN ? p.replace(/^\/([a-zA-Z])(?=\/|$)/, '$1:') : p)
const real = (p) => { try { return fs.realpathSync.native(p) } catch { return path.resolve(p) } }
const under = (root, p) => low(p).startsWith(low(root).replace(/[\\/]+$/, '') + path.sep)
const same = (a, b) => low(path.resolve(a)) === low(path.resolve(b))

function gitExec(dir, ...args) {
  return spawnSync('git', ['-C', dir, '-c', 'core.longpaths=true', ...args], { encoding: 'utf8', maxBuffer: 1 << 26, timeout: 120000, windowsHide: true })
}

function git(dir, ...args) {
  const r = gitExec(dir, ...args)
  return r.status === 0 ? r.stdout : null
}

function tempRoots(env = process.env) {
  const roots = [os.tmpdir(), env.TEMP, env.TMP, WIN ? null : '/tmp'].filter(Boolean)
  if (WIN) for (const c of 'cdefgh') roots.push(`${c}:\\tmp`)
  return [...new Set(roots.map(real))]
}

// Đường dẫn này là worktree phụ của repo nào? Trả { common, gitDir, branch, locked } hoặc null. Hỏi từ chính thư mục đó nên repo nào cũng được.
function linkedWorktree(target) {
  const out = git(target, 'rev-parse', '--show-toplevel', '--git-dir', '--git-common-dir')
  if (!out) return null
  const [top, gd, cd] = out.split(/\r?\n/)
  if (!top || !same(real(top), target)) return null
  const gitDir = path.resolve(target, gd)
  const common = path.resolve(target, cd)
  if (same(gitDir, common)) return null
  const branch = (git(target, 'symbolic-ref', '--short', '-q', 'HEAD') ?? '').trim() || null
  return { common, gitDir, branch, locked: fs.existsSync(path.join(gitDir, 'locked')) }
}

function mainBranchOf(commonDir) {
  const hasBranch = (b) => git(commonDir, 'show-ref', '--verify', '--quiet', `refs/heads/${b}`) !== null
  const remoteHead = (git(commonDir, 'symbolic-ref', '--short', '-q', 'refs/remotes/origin/HEAD') ?? '').trim().replace(/^origin\//, '')
  const known = remoteHead && hasBranch(remoteHead)
  if (!known && hasBranch('main') && hasBranch('master')) return { error: 'repo có cả main lẫn master, không biết chắc nhánh chính là nhánh nào' }
  const main = known ? remoteHead : ['main', 'master'].find(hasBranch)
  return main ? { main } : { error: 'repo không có nhánh main/master để đối chiếu' }
}

function allCherryPicked(dir, base, head = 'HEAD') {
  const out = git(dir, 'cherry', base, head)
  if (out === null) return false
  const lines = out.split(/\r?\n/).map((l) => l.trim()).filter(Boolean)
  return lines.length > 0 && lines.every((l) => l.startsWith('- '))
}

const SAFE_MERGE_ATTRS = new Set(['unspecified', 'set', 'unset', 'text', 'binary'])

function hasCustomMergeDriver(dir, mb, base, head) {
  const customDrivers = new Set()
  const driverOut = git(dir, 'config', '--get-regexp', '^merge\\..+\\.driver$')
  if (driverOut) {
    for (const line of driverOut.split(/\r?\n/)) {
      const key = line.split(/\s+/)[0] || ''
      const m = /^merge\.(.+)\.driver$/i.exec(key)
      if (m) customDrivers.add(m[1])
    }
  }
  if (customDrivers.has('text') || customDrivers.has('binary')) return true
  const def = (git(dir, 'config', '--get', 'merge.default') ?? '').trim()
  if (def && (customDrivers.has(def) || (def !== 'text' && def !== 'binary'))) return true
  const diffOut = git(dir, 'diff', '--name-only', '--no-renames', '-z', mb, head)
  if (diffOut === null) return true
  const files = diffOut.split('\0').filter(Boolean)
  if (files.length === 0) return false
  const input = files.join('\0') + '\0'
  for (const rev of [base, head, mb]) {
    const r = spawnSync('git', ['-C', dir, '-c', 'core.longpaths=true', 'check-attr', `--source=${rev}`, '-z', '--stdin', 'merge'], {
      input,
      encoding: 'utf8',
      maxBuffer: 1 << 26,
      timeout: 30000,
      windowsHide: true,
    })
    if (r.status !== 0) return true
    const parts = (r.stdout || '').split('\0')
    for (let i = 0; i + 2 < parts.length; i += 3) {
      const val = (parts[i + 2] || '').trim()
      if (!SAFE_MERGE_ATTRS.has(val) || customDrivers.has(val)) return true
    }
  }
  return false
}

function isSquashMerged(dir, base, head = 'HEAD') {
  const mb = (git(dir, 'merge-base', base, head) ?? '').trim()
  if (!mb) return false
  const mbTree = (git(dir, 'rev-parse', `${mb}^{tree}`) ?? '').trim()
  const headTree = (git(dir, 'rev-parse', `${head}^{tree}`) ?? '').trim()
  const mainTree = (git(dir, 'rev-parse', `${base}^{tree}`) ?? '').trim()
  if (!mbTree || !headTree || !mainTree || headTree === mbTree) return false
  if (hasCustomMergeDriver(dir, mb, base, head)) return false
  const out = git(dir, '-c', 'merge.renormalize=false', 'merge-tree', '--write-tree', base, head)
  if (!out) return false
  return out.split(/\r?\n/)[0].trim() === mainTree
}

function isSafeUntrackedFile(target, rel) {
  const clean = rel.replace(/^\/+|\/+$/g, '')
  if (!clean) return false
  const parts = clean.split('/')
  const base = parts[parts.length - 1].toLowerCase()
  if (isSensitiveDataFile(base)) return false
  if (parts[0].toLowerCase() === '.claude') {
    if (parts.length >= 3 && SAFE_CLAUDE_UNTRACKED_DIRS.test(parts[1])) return SAFE_CLAUDE_UNTRACKED_FILES.test(base)
    if (parts.length === 2 && SAFE_CLAUDE_UNTRACKED_FILES.test(parts[1])) return true
    return false
  }
  return WORKTREE_IGNORE_FILES.has(base) || /\.tsbuildinfo$/i.test(base)
}

function checkWorktree(target, wt) {
  if (wt.locked) return { error: 'worktree đang bị khoá (phiên khác đang dùng)' }
  const status = git(target, '--no-optional-locks', 'status', '--porcelain', '-z', '-uall')
  if (status === null) return { error: 'không đọc được trạng thái worktree' }
  const safeUntracked = []
  for (const entry of status.split('\0')) {
    if (!entry) continue
    if (!entry.startsWith('?? ')) return { error: 'worktree còn thay đổi chưa commit' }
    const rel = entry.slice(3).replace(/\\/g, '/')
    if (!isSafeUntrackedFile(target, rel)) return { error: 'worktree còn thay đổi chưa commit' }
    safeUntracked.push(rel)
  }
  const found = mainBranchOf(wt.common)
  if (found.error) return { error: found.error }
  const { main } = found
  const merged =
    spawnSync('git', ['-C', target, 'merge-base', '--is-ancestor', 'HEAD', main], { windowsHide: true }).status === 0 ||
    spawnSync('git', ['-C', target, 'diff', '--quiet', main, 'HEAD', '--'], { windowsHide: true }).status === 0 ||
    allCherryPicked(target, main, 'HEAD') ||
    isSquashMerged(target, main, 'HEAD')
  if (!merged) return { error: `nhánh ${wt.branch ?? '(không tên)'} còn commit chưa gộp vào ${main}` }
  // git status bỏ qua phần bị ignore: repo hoặc worktree lồng trong đó (vd .claude/worktrees) sẽ mất cùng khi gỡ.
  const inner = fs.readdirSync(target, { withFileTypes: true }).filter((e) => e.isDirectory() && e.name !== '.git' && e.name !== 'node_modules')
  if (inner.some((e) => holdsRepo(path.join(target, e.name)))) return { error: 'trong worktree có repo hoặc worktree lồng bên trong' }
  const extraIgnored = nonBuildIgnored(target)
  if (extraIgnored === null) return { error: 'không kiểm được file bị .gitignore trong worktree' }
  if (extraIgnored.length > 0) return { error: `worktree còn file bị .gitignore ngoài thư mục build (${extraIgnored.slice(0, 3).join(', ')})` }
  return { error: null, safeUntracked }
}

// Có repo git độc lập ở bất kỳ cấp nào bên trong không (có thể còn commit chưa đẩy lên)? Không đi vào node_modules; đọc lỗi thì coi như có để từ chối.
function holdsRepo(dir) {
  let entries
  try { entries = fs.readdirSync(dir, { withFileTypes: true }) } catch { return true }
  if (entries.some((e) => e.name === '.git')) return true
  const has = (n) => entries.some((e) => e.name === n)
  if (has('HEAD') && has('objects') && has('refs')) return true // repo bare
  return entries.some((e) => e.isDirectory() && e.name !== 'node_modules' && holdsRepo(path.join(dir, e.name)))
}

function gitAbove(dir) {
  for (let d = dir; ; d = path.dirname(d)) {
    if (fs.existsSync(path.join(d, '.git'))) return true
    if (path.dirname(d) === d) return false
  }
}

// Loại dọn cho `raw`: { kind: 'temp' | 'build' | 'missing' } hoặc { kind: 'worktree', common, gitDir, safeUntracked } hoặc { refuse: lý do }.
export function classify(raw, { cwd = process.cwd(), temps = tempRoots(), expectedCommon = null } = {}) {
  if (typeof raw !== 'string' || !raw.trim()) return { refuse: 'đường dẫn trống' }
  if (/[*?$`]|%[^%]+%/.test(raw)) return { refuse: 'đường dẫn có ký tự đại diện hoặc biến, không biết chắc trỏ đi đâu' }
  const abs = path.resolve(cwd, native(raw))
  if (!fs.existsSync(abs)) return { kind: 'missing', target: abs }
  if (fs.lstatSync(abs).isSymbolicLink()) return { refuse: 'đây là liên kết tắt, không phải thư mục thật' }
  const target = real(abs)
  if (!fs.statSync(target).isDirectory()) return { refuse: 'không phải thư mục (xoá một file thì không cần lệnh này)' }
  if (same(path.parse(target).root, target)) return { refuse: 'đây là gốc ổ đĩa' }
  const home = real(os.homedir())
  if (same(home, target) || under(target, home)) return { refuse: 'đây là thư mục người dùng hoặc thư mục cha của nó' }
  const here = real(cwd)
  if (same(here, target) || under(target, here)) return { refuse: 'đang đứng trong thư mục này' }
  if (path.basename(target).toLowerCase() === '.git' || /[\\/]\.git[\\/]/.test(target)) return { refuse: 'đây là dữ liệu git' }

  const wt = linkedWorktree(target)
  if (wt) {
    if (expectedCommon && !same(real(wt.common), real(expectedCommon))) {
      return { refuse: 'worktree này thuộc repo git khác, không thuộc repo đang quét' }
    }
    const chk = checkWorktree(target, wt)
    return chk.error ? { refuse: chk.error } : { kind: 'worktree', target, common: wt.common, gitDir: wt.gitDir, safeUntracked: chk.safeUntracked }
  }
  if (holdsRepo(target)) return { refuse: 'trong này có repo git độc lập, có thể còn commit chưa đẩy lên', code: 'repo' }
  const parent = path.dirname(target)
  const top = (git(parent, 'rev-parse', '--show-toplevel') ?? '').trim()
  // Có .git ở thư mục cha mà git báo lỗi (repo hỏng, khác chủ sở hữu) ⇒ không suy ra là "không có repo".
  if (!top && gitAbove(parent)) return { refuse: 'thư mục này nằm trong một repo mà git đang báo lỗi' }
  // Bản sao làm việc git đã gỡ khỏi danh sách nhưng còn sót file (<repo>/.claude/worktrees/<tên>, không còn .git, git không theo dõi).
  if (top && path.basename(parent).toLowerCase() === 'worktrees' && path.basename(path.dirname(parent)).toLowerCase() === '.claude' && same(real(top), path.dirname(path.dirname(parent)))) {
    const listed = git(top, 'worktree', 'list', '--porcelain')
    const tracked = git(parent, 'ls-files', '--', path.basename(target))
    if (listed === null || tracked === null) return { refuse: 'không kiểm được git về bản sao làm việc này' }
    if (listed.split(/\r?\n/).some((l) => l.startsWith('worktree ') && same(real(l.slice(9)), target))) return { refuse: 'git vẫn ghi đây là worktree nhưng không mở được' }
    if (tracked.trim()) return { refuse: 'git đang theo dõi file trong thư mục này, xoá đi sẽ mất dữ liệu của dự án' }
    return { kind: 'leftover', target }
  }
  // Thư mục con của một repo nằm TRONG thư mục tạm thì xét như trong dự án; repo bọc ngoài thư mục tạm (vd thư mục nhà là repo) không tính.
  for (const root of temps) {
    if (top && (under(root, real(top)) || same(root, real(top)))) continue
    if (under(root, target)) return { kind: 'temp', target }
    if (same(root, target)) return { refuse: 'đây là chính thư mục tạm, chỉ dọn được thứ bên trong' }
  }
  const name = path.basename(target).toLowerCase()
  if (BUILD_NAMES.has(name)) {
    if (!top) return { refuse: 'thư mục build này không nằm trong git repo nên không kiểm được có tạo lại được không' }
    // Tên dễ trùng thư mục code (src/target, scripts/build): chỉ tin khi nằm ngay gốc dự án hoặc cạnh file khai báo dự án.
    if (AMBIGUOUS_NAMES.has(name) && !same(real(top), parent) && !PROJECT_FILES.some((f) => fs.existsSync(path.join(parent, f)))) {
      return { refuse: 'tên giống thư mục build nhưng không nằm ở gốc dự án, có thể là thư mục code' }
    }
    const tracked = git(parent, 'ls-files', '--', path.basename(target))
    if (tracked === null) return { refuse: 'không kiểm được git có đang theo dõi thư mục này không' }
    if (tracked.trim()) return { refuse: 'git đang theo dõi file trong thư mục này, xoá đi sẽ mất dữ liệu của dự án' }
    // Không nằm trong .gitignore ⇒ có thể là code mới chưa commit dù tên giống thư mục build.
    if (spawnSync('git', ['-C', parent, 'check-ignore', '-q', path.basename(target)], { windowsHide: true }).status !== 0) {
      return { refuse: 'git không bỏ qua thư mục này nên có thể là code chưa commit, không phải kết quả build' }
    }
    return { kind: 'build', target }
  }
  return { refuse: 'không phải thư mục tạm, thư mục build hay worktree đã gộp' }
}

function normWinPath(p) {
  let raw = String(p || '').trim()
  if (!raw) return ''
  if (WIN || /^[a-zA-Z]:[\\/]|^\\\\|^\/\//.test(raw)) {
    raw = raw.replace(/^\\\\\?\\/, '').replace(/\//g, '\\')
    return path.win32.normalize(raw).replace(/[\\]+$/, '').toLowerCase()
  }
  return path.posix.normalize(raw.replace(/\\/g, '/')).replace(/\/+$/, '')
}

function isSameOrUnderPath(candidate, target) {
  const needle = normWinPath(target)
  const cand = normWinPath(candidate)
  if (!needle || !cand) return false
  const sep = WIN || /^[a-zA-Z]:|^\\\\/.test(needle) ? '\\' : '/'
  return cand === needle || cand.startsWith(needle + sep)
}

const ABS_PATH_RE = /^(?:[a-zA-Z]:[\\/]|\\\\|\/\/|\/[^/\s]+\/)/
function hasExternalPathArg(proc, target) {
  const raw = String(proc?.CommandLine || '')
  if (!raw.trim()) return false
  const tokens = extractCmdTokens(raw)
  const argStart = tokens.length > 0 && tokens[0].startsWith('-') && tokens[0].includes('=') ? 2 : 1
  for (let i = argStart; i < tokens.length; i++) {
    const tok = tokens[i]
    if (!ABS_PATH_RE.test(tok)) continue
    if (!isSameOrUnderPath(tok, target)) return true
  }
  return false
}

function stripOuterQuotes(s) {
  return (s.startsWith('"') && s.endsWith('"')) || (s.startsWith("'") && s.endsWith("'")) ? s.slice(1, -1) : s
}

function extractCmdTokens(text) {
  if (typeof text !== 'string' || !text.trim()) return []
  const rawTokens = []
  let cur = ''
  let quote = null
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]
    if (quote) {
      if (ch === quote) quote = null
      else cur += ch
    } else if (ch === '"' || ch === "'") {
      quote = ch
    } else if (/\s/.test(ch)) {
      if (cur) { rawTokens.push(cur); cur = '' }
    } else {
      cur += ch
    }
  }
  if (cur) rawTokens.push(cur)
  const out = []
  for (const tok of rawTokens) {
    out.push(tok)
    const eq = tok.indexOf('=')
    if (eq > 0 && tok.startsWith('-')) {
      out.push(stripOuterQuotes(tok.slice(eq + 1)))
    }
  }
  return out
}

export function matchesPathInText(text, target) {
  if (typeof text !== 'string' || !text) return false
  return extractCmdTokens(text).some((tok) => isSameOrUnderPath(tok, target))
}

export function selectHolderPids(procs, target, selfPid = process.pid) {
  if (!Array.isArray(procs)) return []
  const byPid = new Map()
  const childrenMap = new Map()
  for (const p of procs) {
    if (!p || !Number.isInteger(p.ProcessId)) continue
    byPid.set(p.ProcessId, p)
    if (Number.isInteger(p.ParentProcessId)) {
      if (!childrenMap.has(p.ParentProcessId)) childrenMap.set(p.ParentProcessId, [])
      childrenMap.get(p.ParentProcessId).push(p.ProcessId)
    }
  }
  const ancestors = new Set()
  let cur = selfPid
  for (let i = 0; i < 32 && Number.isInteger(cur) && !ancestors.has(cur); i++) {
    ancestors.add(cur)
    cur = byPid.get(cur)?.ParentProcessId
  }
  const isAllowlistedSafe = (p) => {
    if (!p || !Number.isInteger(p.ProcessId) || ancestors.has(p.ProcessId)) return false
    if (!SAFE_KILL_PROCS.has(String(p.Name || '').toLowerCase())) return false
    return !PROTECTED_CMD_RE.test(String(p.CommandLine || ''))
  }
  const directlyMatches = (p) => {
    if (isSameOrUnderPath(p.CurrentDirectory, target) || isSameOrUnderPath(p.ExecutablePath, target)) return true
    if (!matchesPathInText(p.CommandLine, target)) return false
    const cwd = typeof p.CurrentDirectory === 'string' ? p.CurrentDirectory.trim() : ''
    if (cwd && !isSameOrUnderPath(cwd, target)) return false
    return !hasExternalPathArg(p, target)
  }

  const queue = []
  const visited = new Set()
  for (const p of procs) {
    if (isAllowlistedSafe(p) && directlyMatches(p) && !visited.has(p.ProcessId)) {
      visited.add(p.ProcessId)
      queue.push(p.ProcessId)
    }
  }
  const selected = []
  while (queue.length > 0) {
    const pid = queue.shift()
    selected.push(pid)
    for (const childPid of childrenMap.get(pid) ?? []) {
      if (visited.has(childPid)) continue
      const ch = byPid.get(childPid)
      if (!isAllowlistedSafe(ch)) continue
      const chCwd = typeof ch.CurrentDirectory === 'string' ? ch.CurrentDirectory.trim() : ''
      if (!directlyMatches(ch)) {
        if (chCwd && !isSameOrUnderPath(chCwd, target)) continue
        if (!chCwd && hasExternalPathArg(ch, target)) continue
      }
      visited.add(childPid)
      queue.push(childPid)
    }
  }
  const selectedSet = new Set(selected)
  const ordered = []
  const emitted = new Set()
  const emitPostOrder = (pid, stack = new Set()) => {
    if (emitted.has(pid) || stack.has(pid)) return
    stack.add(pid)
    for (const childPid of childrenMap.get(pid) ?? []) {
      if (selectedSet.has(childPid)) emitPostOrder(childPid, stack)
    }
    stack.delete(pid)
    emitted.add(pid)
    ordered.push(pid)
  }
  for (const pid of selected) emitPostOrder(pid)
  return ordered
}

function stopWorktreeHolders(target) {
  if (!WIN) return 0
  const allowNames = [...SAFE_KILL_PROCS].map((n) => `'${n}'`).join(',')
  const psScript = `
[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)
$OutputEncoding = [Console]::OutputEncoding
$ErrorActionPreference = 'SilentlyContinue'
$cs = @'
using System;
using System.Runtime.InteropServices;
using System.Text;
public static class ProcCwd {
  [StructLayout(LayoutKind.Sequential)] struct PBI { public IntPtr R1, PebBase, R2, R3, Pid, R4; }
  [DllImport("kernel32.dll")] static extern IntPtr OpenProcess(uint acc, bool inh, int pid);
  [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr h);
  [DllImport("kernel32.dll")] static extern bool IsWow64Process(IntPtr h, out bool wow);
  [DllImport("kernel32.dll")] static extern bool ReadProcessMemory(IntPtr h, IntPtr addr, byte[] buf, int sz, out int read);
  [DllImport("ntdll.dll")] static extern int NtQueryInformationProcess(IntPtr h, int cls, ref PBI pbi, int len, out int ret);
  public static string GetCwd(int pid) {
    if (!Environment.Is64BitProcess) return null;
    IntPtr h = OpenProcess(0x0410, false, pid);
    if (h == IntPtr.Zero) return null;
    try {
      bool wow;
      if (IsWow64Process(h, out wow) && wow) return null;
      PBI pbi = new PBI(); int ret;
      if (NtQueryInformationProcess(h, 0, ref pbi, Marshal.SizeOf(pbi), out ret) != 0) return null;
      byte[] b = new byte[8]; int rd;
      if (!ReadProcessMemory(h, IntPtr.Add(pbi.PebBase, 0x20), b, 8, out rd)) return null;
      IntPtr pp = new IntPtr(BitConverter.ToInt64(b, 0));
      byte[] us = new byte[16];
      if (!ReadProcessMemory(h, IntPtr.Add(pp, 0x38), us, 16, out rd)) return null;
      ushort len = BitConverter.ToUInt16(us, 0);
      IntPtr bufPtr = new IntPtr(BitConverter.ToInt64(us, 8));
      if (len == 0 || len > 4096 || (len % 2) != 0 || bufPtr == IntPtr.Zero) return null;
      byte[] str = new byte[len];
      if (!ReadProcessMemory(h, bufPtr, str, len, out rd)) return null;
      return Encoding.Unicode.GetString(str);
    } catch { return null; } finally { CloseHandle(h); }
  }
}
'@
Add-Type -TypeDefinition $cs
$allow = @(${allowNames})
Get-CimInstance Win32_Process | ForEach-Object {
  $n = if ($_.Name) { $_.Name.ToLowerInvariant() } else { '' }
  $cwd = if ($allow -contains $n) { [ProcCwd]::GetCwd([int]$_.ProcessId) } else { $null }
  [pscustomobject]@{
    ProcessId = [int]$_.ProcessId
    ParentProcessId = [int]$_.ParentProcessId
    Name = $_.Name
    ExecutablePath = $_.ExecutablePath
    CommandLine = $_.CommandLine
    CurrentDirectory = $cwd
  }
} | ConvertTo-Json -Compress
`
  const encoded = Buffer.from(psScript, 'utf16le').toString('base64')
  const r = spawnSync('powershell', ['-NoProfile', '-NonInteractive', '-EncodedCommand', encoded], { encoding: 'utf8', maxBuffer: 1 << 25, timeout: 15000, windowsHide: true })
  if (r.status !== 0 || !r.stdout?.trim()) return 0
  let parsed
  try { parsed = JSON.parse(r.stdout) } catch { return 0 }
  const procs = Array.isArray(parsed) ? parsed : [parsed]
  const pids = selectHolderPids(procs, target, process.pid)
  let stopped = 0
  for (const pid of pids) {
    const tk = spawnSync('taskkill', ['/PID', String(pid), '/F'], { windowsHide: true, timeout: 5000 })
    if (tk.status === 0) { stopped++; continue }
    try { process.kill(pid); stopped++ } catch { /* tiến trình đã tự thoát */ }
  }
  if (stopped > 0) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 300)
  return stopped
}

const isWorktreeLocked = (c) => Boolean(c.gitDir && fs.existsSync(path.join(c.gitDir, 'locked')))
const isGitSafetyRefusal = (stderr) => /(?:'[^']*'\s+is locked\b|cannot remove a locked\b|contains modified or untracked files\b)/i.test(stderr || '')

function cleanSafeUntrackedFiles(target, safeUntracked) {
  const realTarget = real(target)
  const dirs = new Set()
  for (const rel of safeUntracked) {
    if (!isSafeUntrackedFile(realTarget, rel)) continue
    const abs = path.join(realTarget, rel)
    try { fs.rmSync(abs, { force: true }) } catch { /* sẽ được removeWorktreeDir xử lý tiếp */ }
    for (let d = path.dirname(abs); under(realTarget, d); d = path.dirname(d)) dirs.add(d)
  }
  for (const d of [...dirs].sort((a, b) => b.length - a.length)) {
    try { fs.rmdirSync(d) } catch { /* còn file khác hoặc đang khoá */ }
  }
}

function isEmptyDirTree(dir) {
  let entries
  try { entries = fs.readdirSync(dir, { withFileTypes: true }) } catch { return false }
  for (const e of entries) {
    if (e.isSymbolicLink() || !e.isDirectory()) return false
    if (!isEmptyDirTree(path.join(dir, e.name))) return false
  }
  return true
}

export function removeWorktreeDir(c, raw, { killHolders = WIN, gitRun = gitExec } = {}) {
  if (isWorktreeLocked(c)) return { ok: false, line: `từ chối: ${raw} — worktree đang bị khoá (phiên khác đang dùng)` }
  if (c.safeUntracked?.length > 0) {
    const wtPre = linkedWorktree(c.target)
    if (!wtPre) return { ok: false, line: `từ chối: ${raw} — không đọc được thông tin worktree` }
    const chkPre = checkWorktree(c.target, wtPre)
    if (chkPre.error) return { ok: false, line: `từ chối: ${raw} — ${chkPre.error}` }
    cleanSafeUntrackedFiles(c.target, chkPre.safeUntracked)
  }

  const r1 = gitRun(c.common, 'worktree', 'remove', c.target)
  if (r1.status === 0 && !fs.existsSync(c.target)) {
    git(c.common, 'worktree', 'prune')
    return { ok: true, line: `đã dọn worktree: ${raw}` }
  }
  if (isWorktreeLocked(c)) return { ok: false, line: `từ chối: ${raw} — worktree đang bị khoá (phiên khác đang dùng)` }
  const firstErr = (r1.stderr || '').trim().split(/\r?\n/)[0]
  if (isGitSafetyRefusal(r1.stderr)) return { ok: false, line: `từ chối: ${raw} — ${firstErr}` }

  if (killHolders && WIN && fs.existsSync(c.target)) {
    stopWorktreeHolders(c.target)
    if (!fs.existsSync(c.target)) {
      git(c.common, 'worktree', 'prune')
      return { ok: true, line: `đã dọn worktree: ${raw}` }
    }
    if (isWorktreeLocked(c)) return { ok: false, line: `từ chối: ${raw} — worktree đang bị khoá (phiên khác đang dùng)` }
    const wtMid = linkedWorktree(c.target)
    if (wtMid) {
      const chkMid = checkWorktree(c.target, wtMid)
      if (chkMid.error) return { ok: false, line: `từ chối: ${raw} — ${chkMid.error}` }
      if (chkMid.safeUntracked.length > 0) cleanSafeUntrackedFiles(c.target, chkMid.safeUntracked)
      const r2 = gitRun(c.common, 'worktree', 'remove', c.target)
      if (r2.status === 0 && !fs.existsSync(c.target)) {
        git(c.common, 'worktree', 'prune')
        return { ok: true, line: `đã dọn worktree: ${raw}` }
      }
      if (isWorktreeLocked(c)) return { ok: false, line: `từ chối: ${raw} — worktree đang bị khoá (phiên khác đang dùng)` }
      if (isGitSafetyRefusal(r2.stderr)) return { ok: false, line: `từ chối: ${raw} — ${(r2.stderr || '').trim().split(/\r?\n/)[0]}` }
    }
  }

  let errMsg = ''
  if (fs.existsSync(c.target)) {
    if (isWorktreeLocked(c)) return { ok: false, line: `từ chối: ${raw} — worktree đang bị khoá (phiên khác đang dùng)` }
    const wtBefore = linkedWorktree(c.target)
    if (wtBefore) {
      const chkBefore = checkWorktree(c.target, wtBefore)
      if (chkBefore.error) return { ok: false, line: `từ chối: ${raw} — ${chkBefore.error}` }
    } else if (!isEmptyDirTree(c.target)) {
      return { ok: false, line: `từ chối: ${raw} — ${firstErr || 'mất metadata git của worktree trong lúc gỡ và thư mục vẫn còn file bên trong'}` }
    }
    const trash = `${c.target}.don-rac-${process.pid}`
    try {
      fs.renameSync(c.target, trash)
      const rollback = (reason) => {
        try { fs.renameSync(trash, c.target) } catch { return { ok: false, line: `từ chối: ${raw} — ${reason} (đang ở ${trash})` } }
        return { ok: false, line: `từ chối: ${raw} — ${reason}` }
      }
      if (isWorktreeLocked(c)) return rollback('worktree đang bị khoá (phiên khác đang dùng)')
      if (wtBefore) {
        const chkAfter = checkWorktree(trash, { ...wtBefore, locked: isWorktreeLocked(c) })
        if (chkAfter.error) return rollback(chkAfter.error)
      } else if (!isEmptyDirTree(trash)) {
        return rollback('mất metadata git của worktree trong lúc gỡ và thư mục vẫn còn file bên trong')
      }
      fs.rmSync(trash, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 })
      git(c.common, 'worktree', 'prune')
      return { ok: true, line: `đã dọn worktree: ${raw}` }
    } catch (e) {
      errMsg = e?.code ?? e?.message ?? ''
    }
  }
  const detail = firstErr || errMsg || 'git không gỡ được worktree này'
  return { ok: false, line: `từ chối: ${raw} — ${detail}` }
}

export function don(raw, opts = {}) {
  const c = classify(raw, opts)
  if (c.refuse) return { ok: false, line: `từ chối: ${raw} — ${c.refuse}` }
  if (c.kind === 'missing') return { ok: true, line: `không có sẵn: ${raw}` }
  if (c.kind === 'worktree') return removeWorktreeDir(c, raw, opts)
  fs.rmSync(c.target, { recursive: true, force: true, maxRetries: 3, retryDelay: 200 })
  return { ok: true, line: `đã dọn: ${raw}` }
}

const TEST_DIR = /^flow-test-[a-f0-9]{20}-[a-zA-Z0-9]{6}$/
const FAILED = '.flow-failed'
const RUNNING = '.flow-running'

function testId(dir) {
  const st = fs.lstatSync(dir, { bigint: true })
  if (!st.isDirectory() || st.isSymbolicLink() || !same(fs.realpathSync.native(dir), dir)) return null
  if (process.getuid && st.uid !== BigInt(process.getuid())) return null
  return `${st.dev}:${st.ino}:${st.birthtimeNs}`
}

// Chỉ nhận thư mục có dấu khớp đúng lần tạo. Dấu không chứa lệnh, đường dẫn hay dữ liệu của người dùng.
function readTestMark(dir, name) {
  const file = path.join(dir, name)
  const st = fs.lstatSync(file)
  return st.isFile() && st.size < 256 ? fs.readFileSync(file, 'utf8') : ''
}

function abandonedTest(dir, id) {
  const [owner, pid] = readTestMark(dir, RUNNING).split('\n')
  if (owner !== id || !/^[1-9]\d*$/.test(pid)) return false
  try { process.kill(Number(pid), 0); return false } catch (e) { return e.code === 'ESRCH' }
}

function failedTests(parent, prefix = 'flow-test-', includeAbandoned = false) {
  let names
  try { names = fs.readdirSync(parent) } catch { return [] }
  const found = []
  for (const name of names) {
    if (!name.startsWith(prefix) || !TEST_DIR.test(name)) continue
    const dir = path.join(parent, name)
    try {
      const id = testId(dir)
      if (!id) continue
      try {
        if (readTestMark(dir, FAILED) === id) found.push({ dir, id })
      } catch (e) {
        // Bị tắt đột ngột: chỉ lượt quét sau 7 ngày mới được dọn, và phải chắc chắn tiến trình đã dừng.
        if (includeAbandoned && e.code === 'ENOENT' && abandonedTest(dir, id)) found.push({ dir, id })
      }
    } catch { /* không có dấu hoàn tất, đang chạy hoặc không đọc được */ }
  }
  return found
}

function cleanFailed({ dir, id }, cutoff, cwd, dry = false, stamp = touchedAt) {
  if (same(dir, cwd) || under(dir, cwd)) return 'đang đứng trong thư mục này'
  const safe = p => {
    try { return testId(p) === id && !holdsRepo(p) } catch { return false }
  }
  if (!safe(dir)) return 'đã đổi đích, chứa repo hoặc không đọc được'
  return dry ? null : removeOld(dir, cutoff, stamp, safe)
}

export async function withTestTemp(run, { root = os.tmpdir(), cwd = process.cwd(), command, failureLog, warn = console.warn } = {}) {
  const parent = fs.realpathSync.native(root)
  const here = real(cwd)
  const key = createHash('sha256').update(JSON.stringify([low(here), command])).digest('hex').slice(0, 20)
  const prefix = `flow-test-${key}-`
  // Chụp trước khi chạy: một lượt thành công không được dọn lỗi vừa phát sinh ở lượt song song.
  const previous = command ? failedTests(parent, prefix) : []
  const started = Date.now()
  const dir = fs.mkdtempSync(path.join(parent, prefix))
  const original = testId(dir)
  if (!original) throw new Error(`Không xác định được thư mục tạm: ${dir}`)
  fs.writeFileSync(path.join(dir, RUNNING), `${original}\n${process.pid}`, { flag: 'wx', mode: 0o600 })
  let passed = false
  try {
    const code = await run({ ...process.env, TEMP: dir, TMP: dir, TMPDIR: dir, FLOW_TMP: dir })
    passed = code === 0 || (!command && code === undefined)
    return code
  } finally {
    try {
      if (testId(dir) !== original) {
        warn(`Giữ thư mục tạm đã đổi đích: ${dir}`)
      } else if (!passed) {
        warn(`Giữ dữ liệu thử lỗi: ${dir}`)
        if (failureLog) {
          try { fs.copyFileSync(failureLog, path.join(dir, 'flow-test.log'), fs.constants.COPYFILE_EXCL) }
          catch (e) { warn(`Không sao chép được log vào ${dir} (${e.code})`) }
        }
        fs.writeFileSync(path.join(dir, FAILED), original, { flag: 'wx', mode: 0o600 })
        fs.unlinkSync(path.join(dir, RUNNING))
      } else if (holdsRepo(dir)) {
        warn(`Giữ thư mục tạm có repo hoặc không đọc được: ${dir}`)
      } else {
        fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 200 })
      }
    } catch (e) {
      if (e.code !== 'ENOENT') warn(`Chưa ${passed ? 'dọn' : 'ghi dấu hoặc sao chép log'} được ${dir} (${e.code ?? 'lỗi'})`)
    }
    if (passed) for (const item of previous) {
      try {
        const why = cleanFailed(item, started, here)
        if (why) warn(`Giữ ${item.dir}: ${why}`)
      } catch (e) {
        if (e.code !== 'ENOENT') warn(`Chưa dọn được ${item.dir} (${e.code})`)
      }
    }
  }
}

// ---------- quét đồ tạm cũ [12e1] ----------
//   node ~/.claude/hooks/don.mjs --quet [--thu] [--ngay <n>] [--tu <mốc ms>]
// Mỗi mục NGAY DƯỚI thư mục tạm của AI (<ổ đĩa>:\tmp) mà suốt <n> ngày (mặc định 7) không có gì bên trong được sửa ⇒ dọn; --thu chỉ liệt kê.
// --tu: chỉ xét mục tạo ra từ mốc đó (lượt tự quét luôn dùng: đồ có sẵn từ trước khi bật là của user, không tự dọn). Không --tu = user bảo dọn cả đồ cũ.
// Không quét thư mục tạm hệ thống (của mọi app khác, hệ điều hành tự lo) và /tmp trên macOS/Linux (tự xoá khi khởi động lại).
// Giữ lại và chỉ kể: bản sao code (worktree), thư mục có repo git còn thứ chưa đẩy lên, liên kết tắt, thứ đang bị tiến trình khác giữ.
const DAY = 86400000

export function sweepRoots() {
  if (!WIN) return []
  return [...'cdefgh'].map((c) => `${c}:\\tmp`).filter((p) => { try { return fs.statSync(p).isDirectory() } catch { return false } })
}

// Lần cuối một mục bị đụng tới: mới nhất trong sửa nội dung, tạo ra, đổi tên/chuyển chỗ. Chỉ nhìn giờ sửa thì đồ vừa giải nén hay vừa chuyển vào
// (giờ sửa giữ nguyên từ nguồn) bị coi là cũ. renamed = chính lượt quét vừa đổi tên mục này ⇒ bỏ qua giờ đổi tên của nó.
const touchedAt = (st, renamed = false) => Math.max(st.mtimeMs, st.birthtimeMs, renamed ? 0 : st.ctimeMs)

// Lần đụng mới nhất và tổng dung lượng của `p`. Gặp thứ bị đụng sau `cutoff` ⇒ fresh và dừng ngay, không đi hết cây.
function scan(p, cutoff, stamp, acc = { newest: 0, bytes: 0, fresh: false, skippedBuild: false }, renamed = false, skipDirs = null, depth = 0) {
  let st
  try { st = fs.lstatSync(p) } catch { return acc }
  const at = stamp(st, renamed)
  if (at > acc.newest) acc.newest = at
  if (at > cutoff) { acc.fresh = true; return acc }
  if (st.isSymbolicLink() || !st.isDirectory()) { acc.bytes += st.size; return acc }
  if (depth > 0 && skipDirs && skipDirs.has(path.basename(p).toLowerCase())) { acc.skippedBuild = true; return acc }
  let entries
  try { entries = fs.readdirSync(p) } catch { return acc }
  for (const e of entries) {
    scan(path.join(p, e), cutoff, stamp, acc, false, skipDirs, depth + 1)
    if (acc.fresh) return acc
  }
  return acc
}

// Gốc của MỌI repo git nằm trong `dir` (kể cả chính nó và repo lồng trong repo khác: thư mục bị repo ngoài bỏ qua vẫn có thể là một repo
// còn commit chưa đẩy). Không đi vào node_modules và ruột .git.
function repoRoots(dir, out = []) {
  let entries
  try { entries = fs.readdirSync(dir, { withFileTypes: true }) } catch { return out }
  const has = (n) => entries.some((e) => e.name === n)
  if (has('.git') || (has('HEAD') && has('objects') && has('refs'))) out.push(dir)
  for (const e of entries) if (e.isDirectory() && e.name !== 'node_modules' && e.name !== '.git') repoRoots(path.join(dir, e.name), out)
  return out
}

// Nơi đẩy lên nằm trên mạng (https, ssh, git, hoặc dạng user@máy:đường). Đường dẫn trên máy hay file:// không tính: nó có thể đã mất hoặc cũng là đồ tạm.
const isNetUrl = (u) => /^(https?|ssh|git):\/\//i.test(u) || /^[\w.-]+@[\w.-]+:/.test(u)

// null khi MỌI repo trong `dir` chỉ là bản tải về nguyên vẹn: có nơi đẩy lên trên mạng, không commit nào chưa đẩy, không file sửa dở hay file mới, không stash.
// Ngược lại trả lý do giữ. Không hỏi được git ⇒ giữ.
function repoKeepReason(dir) {
  const roots = repoRoots(dir)
  if (roots.length === 0) return 'không đọc được hết bên trong nên không biết có repo git nào' // classify coi thư mục không đọc được là "có repo"
  for (const r of roots) {
    let dotGit
    try { dotGit = fs.statSync(path.join(r, '.git')) } catch { return 'có repo git dạng kho trần (bare), không kiểm được đã đẩy lên chưa' }
    if (!dotGit.isDirectory()) return 'có bản sao code (worktree hoặc submodule) của một dự án bên trong'
    const urls = (git(r, 'config', '--get-regexp', '^remote\\..*\\.url$') ?? '').split(/\r?\n/).map((l) => l.replace(/^\S+\s+/, '').trim()).filter(Boolean)
    if (!urls.some(isNetUrl)) return 'có repo git chỉ nằm trên máy này (chưa có nơi đẩy lên trên mạng)'
    const dirty = git(r, 'status', '--porcelain') // tính cả file mới chưa đưa vào git: việc làm dở chỉ có ở máy này
    if (dirty === null) return 'có repo git không đọc được'
    if (dirty.trim()) return 'có repo git còn file sửa dở hoặc file mới chưa lưu vào git'
    const ahead = git(r, 'log', 'HEAD', '--branches', '--not', '--remotes', '-1', '--format=%h')
    if (ahead === null) return 'có repo git không đọc được lịch sử'
    if (ahead.trim()) return 'có repo git còn commit chưa đẩy lên'
    if ((git(r, 'stash', 'list') ?? 'x').trim()) return 'có repo git còn thay đổi cất tạm (stash)'
  }
  return null
}

// Xoá thư mục cũ `p` theo cách không làm mất gì khi nó đang được dùng: ĐỔI TÊN trước (Windows từ chối ngay nếu có tiến trình đang đứng trong đó
// hoặc đang mở file bên trong ⇒ chưa mất gì), soi lại bản đã đổi tên xem có gì vừa được ghi trong lúc kiểm không (có ⇒ trả tên cũ), rồi mới xoá.
function removeOld(p, cutoff, stamp, safe = null) {
  const from = safe ? p : real(p)
  const trash = `${from}.don-rac-${process.pid}`
  try { fs.renameSync(from, trash) } catch (e) { return `đang được dùng (${e?.code ?? e?.message ?? e})` }
  if ((safe && !safe(trash)) || scan(trash, cutoff, stamp, undefined, true).fresh) {
    try { fs.renameSync(trash, from) } catch { return `vừa có thứ được ghi bên trong; đang nằm ở tên tạm ${trash}` }
    return 'vừa có thứ được ghi bên trong'
  }
  fs.rmSync(trash, { recursive: true, force: true, maxRetries: 3, retryDelay: 200 })
  return null
}

// Lý do giữ thư mục cũ `p`, hoặc null khi dọn được (và đã dọn, trừ khi dry).
function sweepDir(p, { dry, cwd, temps, cutoff, stamp }) {
  const c = classify(p, { cwd, temps })
  if (c.kind === 'worktree') return 'bản sao code (worktree) đã gộp — không thuộc diện tự quét, dọn theo skill flow-worktree'
  if (c.refuse) {
    if (c.code !== 'repo') return c.refuse
    const why = repoKeepReason(p)
    if (why) return why
  } else if (c.kind !== 'temp') return 'không phải đồ tạm'
  return dry ? null : removeOld(p, cutoff, stamp)
}

// → { removed: [{path, bytes, newest}], kept: [{path, bytes, newest, why}], fresh: số mục còn mới, bytes: tổng dung lượng dọn được }
// stamp: cách tính lần đụng cuối (mặc định touchedAt; test thay để dựng đồ "cũ" bằng cách chỉnh giờ sửa).
// since (ms): chỉ xét mục được TẠO RA từ mốc này trở đi; mục có từ trước (hoặc không đọc được giờ tạo) không bao giờ đụng, đếm vào `before`.
// Lượt tự quét của hook mở phiên luôn truyền mốc = lúc bật tính năng: đồ có sẵn trên máy trước đó là của user, user bảo mới dọn.
// Mốc hợp lệ không thể sớm hơn ngày tính năng ra đời: mốc 0, rỗng, rất nhỏ (biến rỗng khi ghép lệnh, đồng hồ máy chạy lùi) mà được nhận
// thì thành quét không mốc ⇒ mất đồ có sẵn. since = 0 chỉ có nghĩa "không truyền mốc" khi gọi hàm; dòng lệnh có --tu thì phải là mốc thật.
export const SINCE_FLOOR = Date.UTC(2026, 10, 25)
const SINCE_ERR = 'mốc --tu phải là số mili giây của một thời điểm từ 2026-11-25 trở đi'
export function quet({ days = 7, dry = false, roots = sweepRoots(), testRoot, now = Date.now(), cwd = process.cwd(), stamp = touchedAt, since = 0 } = {}) {
  if (!Number.isFinite(days) || days < 1) throw new Error('số ngày phải từ 1 trở lên')
  if (since !== 0 && !(Number.isFinite(since) && since >= SINCE_FLOOR)) throw new Error(SINCE_ERR)
  const cutoff = now - days * DAY
  const res = { removed: [], kept: [], fresh: 0, before: 0, bytes: 0 }
  for (const root of roots) {
    let entries
    try { entries = fs.readdirSync(root, { withFileTypes: true }) } catch { continue }
    for (const e of entries) {
      if (TEST_DIR.test(e.name)) continue // kể cả khi TEMP trùng ổ:\tmp, chỉ dọn lượt thử có dấu bên dưới
      const p = path.join(root, e.name)
      if (since > 0) {
        let born = 0
        try { born = fs.lstatSync(p).birthtimeMs } catch { /* không đọc được ⇒ coi như có từ trước */ }
        if (!(born >= since)) { res.before++; continue }
      }
      const s = scan(p, cutoff, stamp)
      if (s.fresh) { res.fresh++; continue }
      let why
      try {
        if (e.isSymbolicLink()) why = 'liên kết tắt, không tự dọn'
        else if (e.isDirectory()) why = sweepDir(p, { dry, cwd, temps: [real(root)], cutoff, stamp })
        else { if (!dry) fs.rmSync(p, { force: true }); why = null }
      } catch (err) {
        why = `đang được dùng hoặc không xoá được (${err?.code ?? err?.message ?? err})`
      }
      const item = { path: p, bytes: s.bytes, newest: s.newest }
      if (why) res.kept.push({ ...item, why })
      else { res.removed.push(item); res.bytes += s.bytes }
    }
  }
  if (testRoot) {
    const expiry = Math.min(cutoff, now - 7 * DAY)
    for (const item of failedTests(real(testRoot), 'flow-test-', true)) {
      const p = item.dir
      try {
        if (since && !(fs.lstatSync(p).birthtimeMs >= since)) { res.before++; continue }
        const s = scan(p, expiry, stamp)
        if (s.fresh) { res.fresh++; continue }
        const why = cleanFailed(item, expiry, real(cwd), dry, stamp)
        const entry = { path: p, bytes: s.bytes, newest: s.newest }
        if (why) res.kept.push({ ...entry, why })
        else { res.removed.push(entry); res.bytes += s.bytes }
      } catch (e) {
        if (e.code !== 'ENOENT') res.kept.push({ path: p, bytes: 0, why: e.code ?? 'không dọn được' })
      }
    }
  }
  return res
}

const size = (b) => (b >= 1 << 30 ? `${(b / (1 << 30)).toFixed(1)} GB` : `${Math.round(b / (1 << 20))} MB`)

function cliQuet(args) {
  const dry = args.includes('--thu')
  const i = args.indexOf('--ngay')
  const days = i >= 0 ? Number(args[i + 1]) : 7
  const j = args.indexOf('--tu')
  // Có --tu thì giá trị phải là dãy chữ số: '' / '0' / ' ' mà qua Number() đều ra 0, tức "không mốc" ⇒ ép thành NaN để quet() từ chối.
  const since = j >= 0 ? (/^\d+$/.test(args[j + 1] ?? '') && Number(args[j + 1]) >= SINCE_FLOOR ? Number(args[j + 1]) : Number.NaN) : 0
  let r
  try { r = quet({ days, dry, since, testRoot: os.tmpdir() }) } catch (e) { console.error(`Dùng: node ~/.claude/hooks/don.mjs --quet [--thu] [--ngay <n ≥ 1>] [--tu <mốc ms>] — ${e.message}`); process.exitCode = 2; return }
  const verb = dry ? 'sẽ dọn' : 'đã dọn'
  for (const x of r.removed) console.log(`${verb}: ${x.path} — ${size(x.bytes)} — sửa lần cuối ${new Date(x.newest).toISOString().slice(0, 10)}`)
  for (const x of r.kept) console.log(`giữ: ${x.path} — ${size(x.bytes)} — ${x.why}`)
  const sum = `${verb} ${r.removed.length} mục (${size(r.bytes)}); giữ ${r.kept.length} mục cũ; ${r.fresh} mục sửa trong ${days} ngày gần đây không đụng` +
    (since > 0 ? `; ${r.before} mục có từ trước khi bật tự dọn không đụng` : '')
  console.log(`Tổng: ${sum}.`)
  if (dry) return
  try {
    const dir = path.join(os.homedir(), '.claude', 'logs')
    fs.mkdirSync(dir, { recursive: true })
    fs.appendFileSync(path.join(dir, 'don-quet.log'), `${new Date().toISOString()} ${sum}\n`)
  } catch { /* không ghi được nhật ký thì thôi: việc dọn đã xong */ }
}

function parseWorktreeList(raw) {
  const out = []
  for (const block of String(raw ?? '').trim().split(/\r?\n\r?\n/)) {
    const entry = { path: '', branch: null, locked: false, bare: false, prunable: false }
    for (const line of block.split(/\r?\n/)) {
      if (line.startsWith('worktree ')) entry.path = line.slice(9).trim()
      else if (line.startsWith('branch ')) entry.branch = line.slice(7).trim().replace(/^refs\/heads\//, '')
      else if (line === 'locked' || line.startsWith('locked ')) entry.locked = true
      else if (line === 'bare') entry.bare = true
      else if (line === 'prunable' || line.startsWith('prunable ')) entry.prunable = true
    }
    if (entry.path) out.push(entry)
  }
  return out
}

const GIT_META_ACTIVE = ['HEAD', 'index', 'ORIG_HEAD', 'MERGE_HEAD', 'CHERRY_PICK_HEAD', 'REBASE_HEAD', 'logs/HEAD']

function gitMetaFresh(gitDir, cutoff, stamp) {
  if (!gitDir || !Number.isFinite(cutoff)) return false
  for (const rel of GIT_META_ACTIVE) {
    try {
      const st = fs.lstatSync(path.join(gitDir, rel))
      if (stamp(st) > cutoff) return true
    } catch { /* file trạng thái không tồn tại thì bỏ qua */ }
  }
  return false
}

function isSafeIgnoredPath(target, rel) {
  const isDir = rel.endsWith('/')
  const clean = rel.replace(/\/+$/, '')
  if (!clean) return true
  const parts = clean.split('/')
  const base = parts[parts.length - 1].toLowerCase()
  if (!isDir && isSensitiveDataFile(base)) return false
  if (parts[0].toLowerCase() === '.claude') {
    if (parts.length === 1 && isDir) return true
    if (isDir) return SAFE_CLAUDE_UNTRACKED_DIRS.test(parts[1])
    return isSafeUntrackedFile(target, clean)
  }
  if (isDir) {
    if (!WORKTREE_IGNORE_DIRS.has(base)) return false
    if (parts.length > 1 && AMBIGUOUS_NAMES.has(base)) {
      const parentDir = path.join(target, ...parts.slice(0, -1))
      if (!PROJECT_FILES.some((f) => fs.existsSync(path.join(parentDir, f)))) return false
    }
    return true
  }
  return WORKTREE_IGNORE_FILES.has(base) || /\.tsbuildinfo$/i.test(base)
}

function findUnsafeInsideClaude(target, absDir, relPrefix) {
  let entries
  try { entries = fs.readdirSync(absDir, { withFileTypes: true }) } catch { return relPrefix }
  for (const e of entries) {
    if (e.name === '.git') continue
    const childRel = `${relPrefix}/${e.name}`
    const full = path.join(absDir, e.name)
    if (e.isDirectory()) {
      const hit = findUnsafeInsideClaude(target, full, childRel)
      if (hit) return hit
    } else if (!isSafeUntrackedFile(target, childRel)) {
      return childRel
    }
  }
  return null
}

const SENSITIVE_ENV_EXAMPLE = /^\.env\.(?:example|sample|template)$/i
function isSensitiveDataFile(name) {
  const lowName = name.toLowerCase()
  if ((lowName === '.env' || lowName.startsWith('.env.') || lowName === '.envrc') && !SENSITIVE_ENV_EXAMPLE.test(lowName)) return true
  if (lowName === '.dev.vars' || /^credentials.*\.json$/.test(lowName) || /^id_(?:rsa|ed25519|ecdsa|dsa)$/.test(lowName)) return true
  return /\.(?:sqlite3?(?:-wal|-shm|-journal)?|db(?:-wal|-shm|-journal)?|pem|key|p12|pfx)$/.test(lowName)
}

// Tìm file nhạy cảm (.env*, .dev.vars, credentials*.json, *.sqlite*, *.db*, *.pem, *.key, id_*) bên trong thư mục build/node_modules bị .gitignore (không đi qua symlink/junction).
// Không đọc được thư mục ⇒ trả chính relPrefix (fail-closed, giữ worktree để không mất dữ liệu).
function findSensitiveInside(absDir, relPrefix) {
  let st
  try { st = fs.lstatSync(absDir) } catch { return relPrefix }
  if (st.isSymbolicLink() || !st.isDirectory()) return null
  let entries
  try { entries = fs.readdirSync(absDir, { withFileTypes: true }) } catch { return relPrefix }
  for (const e of entries) {
    if (e.isSymbolicLink()) continue
    const childRel = `${relPrefix}/${e.name}`
    if (e.isDirectory()) {
      const hit = findSensitiveInside(path.join(absDir, e.name), childRel)
      if (hit) return hit
    } else if (isSensitiveDataFile(e.name)) {
      return childRel
    }
  }
  return null
}

// Trả danh sách file/thư mục bị .gitignore KHÔNG nằm trong nhóm build/tạm an toàn (vd .env, SQLite DB thử); null nếu không hỏi được git.
function nonBuildIgnored(target) {
  const out = git(target, '--no-optional-locks', 'status', '--porcelain', '--ignored=matching')
  if (out === null) return null
  const keep = []
  for (const line of out.split(/\r?\n/)) {
    if (!line.startsWith('!! ')) continue
    const rel = line.slice(3).trim().replace(/^"(.*)"$/, '$1').replace(/\\/g, '/')
    if (!rel) continue
    if (isSafeIgnoredPath(target, rel)) {
      if (rel.endsWith('/')) {
        const clean = rel.replace(/\/+$/, '')
        const parts = clean.split('/')
        const full = path.join(target, clean)
        const hit = parts[0].toLowerCase() === '.claude'
          ? findUnsafeInsideClaude(target, full, clean)
          : findSensitiveInside(full, clean)
        if (hit) keep.push(hit)
      }
      continue
    }
    keep.push(rel)
  }
  return keep
}

// Tự dọn các worktree phụ sạch đã gộp vào nhánh chính và quá `minAgeMin` phút không hoạt động (mặc định 30 phút, quét `.claude/worktrees` và `~/.t3/worktrees` trừ khi `all: true`).
// Luôn bỏ qua main checkout; giữ nguyên worktree đang khoá, còn thay đổi, còn file bị .gitignore ngoài build (.env/DB), chưa gộp, vừa hoạt động, có repo lồng hoặc đang đứng bên trong.
export function sweepWorktrees(repoDir, { dry = false, minAgeMin = 30, all = false, cwd = process.cwd(), now = Date.now(), stamp = touchedAt, t3Root = path.join(os.homedir(), '.t3', 'worktrees') } = {}) {
  if (!Number.isFinite(minAgeMin) || minAgeMin < 0) throw new Error('số phút --tuoi phải từ 0 trở lên')
  const topRaw = (git(repoDir, 'rev-parse', '--show-toplevel') ?? '').trim()
  if (!topRaw) throw new Error('không phải thư mục git repo')
  const listRaw = git(topRaw, 'worktree', 'list', '--porcelain')
  if (listRaw === null) throw new Error('không đọc được danh sách worktree')
  const entries = parseWorktreeList(listRaw)
  const mainTop = real(native(entries[0]?.path ?? topRaw))
  const mainCommon = real(path.resolve(mainTop, (git(mainTop, 'rev-parse', '--git-common-dir') ?? '.git').trim()))
  const wtRootRaw = path.join(mainTop, '.claude', 'worktrees')
  const wtRoot = real(wtRootRaw)
  const t3Managed = t3Root ? real(t3Root) : null
  const cutoff = minAgeMin > 0 ? now - minAgeMin * 60_000 : Number.POSITIVE_INFINITY
  const removed = []
  const kept = []
  let bytes = 0
  const seen = new Set()

  for (const e of entries.slice(1)) {
    const abs = path.resolve(native(e.path))
    if (!fs.existsSync(abs)) continue
    const p = real(abs)
    seen.add(low(p))
    const isManaged = under(wtRoot, p) || (t3Managed !== null && under(t3Managed, p))
    if (!all && !isManaged) {
      kept.push({ path: p, branch: e.branch, bytes: null, why: 'worktree ngoài .claude/worktrees và ~/.t3/worktrees (dùng --tat-ca hoặc chỉ định thẳng đường dẫn nếu muốn dọn)' })
      continue
    }
    const c = classify(p, { cwd, expectedCommon: mainCommon })
    if (c.refuse) { kept.push({ path: p, branch: e.branch, bytes: null, why: c.refuse }); continue }
    if (c.kind !== 'worktree') { kept.push({ path: p, branch: e.branch, bytes: null, why: 'không phải worktree phụ an toàn để dọn' }); continue }
    const wtMeta = linkedWorktree(p)
    if (minAgeMin > 0 && gitMetaFresh(wtMeta?.gitDir, cutoff, stamp)) {
      kept.push({ path: p, branch: e.branch, bytes: null, why: `vừa hoạt động trong ${minAgeMin} phút gần đây (có thể còn phiên đang dùng)` })
      continue
    }
    const st = scan(p, minAgeMin > 0 ? cutoff : Number.POSITIVE_INFINITY, stamp, undefined, false, WORKTREE_SCAN_SKIP)
    if (minAgeMin > 0 && st.fresh) {
      kept.push({ path: p, branch: e.branch, bytes: null, why: `vừa hoạt động trong ${minAgeMin} phút gần đây (có thể còn phiên đang dùng)` })
      continue
    }
    if (dry) { removed.push({ path: p, branch: e.branch, bytes: st.bytes, skippedBuild: st.skippedBuild, branchDeleted: false }); bytes += st.bytes; continue }
    const r = don(p, { cwd, expectedCommon: mainCommon })
    if (!r.ok) { kept.push({ path: p, branch: e.branch, bytes: null, why: r.line }); continue }
    let branchDeleted = false
    if (e.branch && e.branch !== 'main' && e.branch !== 'master') {
      branchDeleted = git(mainTop, 'branch', '-d', e.branch) !== null
      if (!branchDeleted) {
        const ref = mainBranchOf(mainTop).main
        if (ref && (allCherryPicked(mainTop, ref, e.branch) || isSquashMerged(mainTop, ref, e.branch))) {
          branchDeleted = git(mainTop, 'branch', '-D', e.branch) !== null
        }
      }
    }
    removed.push({ path: p, branch: e.branch, bytes: st.bytes, skippedBuild: st.skippedBuild, branchDeleted })
    bytes += st.bytes
  }

  if (fs.existsSync(wtRoot)) {
    let subs = []
    try { subs = fs.readdirSync(wtRoot, { withFileTypes: true }) } catch { /* bỏ qua nếu không đọc được */ }
    for (const sub of subs) {
      if (!sub.isDirectory()) continue
      const p = real(path.join(wtRoot, sub.name))
      if (seen.has(low(p))) continue
      const c = classify(p, { cwd })
      if (c.kind !== 'leftover') {
        if (c.refuse) kept.push({ path: p, branch: null, bytes: null, why: c.refuse })
        continue
      }
      const st = scan(p, minAgeMin > 0 ? cutoff : Number.POSITIVE_INFINITY, stamp, undefined, false, WORKTREE_SCAN_SKIP)
      if (minAgeMin > 0 && st.fresh) {
        kept.push({ path: p, branch: null, bytes: null, why: `vừa hoạt động trong ${minAgeMin} phút gần đây (có thể còn phiên đang dùng)` })
        continue
      }
      if (dry) { removed.push({ path: p, branch: null, bytes: st.bytes, skippedBuild: st.skippedBuild, branchDeleted: false, leftover: true }); bytes += st.bytes; continue }
      const r = don(p, { cwd })
      if (!r.ok) { kept.push({ path: p, branch: null, bytes: null, why: r.line }); continue }
      removed.push({ path: p, branch: null, bytes: st.bytes, skippedBuild: st.skippedBuild, branchDeleted: false, leftover: true })
      bytes += st.bytes
    }
  }

  if (!dry) git(mainTop, 'worktree', 'prune')
  return { removed, kept, bytes }
}

function cliWorktrees(args) {
  let dry = false
  let all = false
  let minAgeMin = 30
  let repoDir = null
  for (let i = 0; i < args.length; i++) {
    const a = args[i]
    if (a === '--thu') dry = true
    else if (a === '--tat-ca') all = true
    else if (a === '--tuoi') {
      const raw = args[++i]
      if (!/^\d+(?:\.\d+)?$/.test(raw ?? '')) {
        console.error('Dùng: node ~/.claude/hooks/don.mjs --worktrees [repo] [--thu] [--tuoi <phut >= 0>] [--tat-ca]')
        process.exitCode = 2
        return
      }
      minAgeMin = Number(raw)
    } else if (a.startsWith('--')) {
      console.error(`Dùng: node ~/.claude/hooks/don.mjs --worktrees [repo] [--thu] [--tuoi <phut >= 0>] [--tat-ca] — cờ lạ ${a}`)
      process.exitCode = 2
      return
    } else if (repoDir === null) repoDir = a
    else {
      console.error('Dùng: node ~/.claude/hooks/don.mjs --worktrees [repo] [--thu] [--tuoi <phut >= 0>] [--tat-ca]')
      process.exitCode = 2
      return
    }
  }
  let r
  try { r = sweepWorktrees(repoDir ?? process.cwd(), { dry, minAgeMin, all }) }
  catch (e) { console.error(`Lỗi: ${e?.message ?? e}`); process.exitCode = 2; return }
  const verb = dry ? 'sẽ dọn worktree' : 'đã dọn worktree'
  for (const x of r.removed) {
    const br = x.branch ? ` (nhánh ${x.branch}${x.branchDeleted ? ', đã xoá nhánh' : ''})` : x.leftover ? ' (thư mục sót)' : ''
    console.log(`${verb}: ${x.path} — ${size(x.bytes)}${x.skippedBuild ? '+' : ''}${br}`)
  }
  for (const x of r.kept) {
    const sz = x.bytes == null ? '' : ` — ${size(x.bytes)}`
    console.log(`giữ: ${x.path}${sz} — ${x.why}`)
  }
  const anySkipped = r.removed.some((x) => x.skippedBuild)
  console.log(`Tổng: ${verb} ${r.removed.length} mục (${size(r.bytes)}${anySkipped ? '+' : ''}); giữ ${r.kept.length} mục.`)
  const outsideCount = r.kept.filter((x) => x.why.includes('ngoài .claude/worktrees')).length
  if (!all && outsideCount > 0) {
    console.log(`Gợi ý: có ${outsideCount} worktree ngoài .claude/worktrees và ~/.t3/worktrees; xem trước bằng --thu --tat-ca hoặc dọn bằng --tat-ca.`)
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2)
  if (args.length === 0) {
    console.error('Dùng: node ~/.claude/hooks/don.mjs <đường dẫn>…   |   --chay "lệnh"   |   --quet [--thu] [--ngay <n>] [--tu <mốc ms>]   |   --worktrees [repo] [--thu] [--tuoi <phut>]')
    process.exitCode = 2
  }
  if (args[0] === '--chay') {
    const [, cmd] = args
    if (!cmd?.trim() || args.length !== 2) { console.error('Dùng: don.mjs --chay "lệnh"'); process.exitCode = 2 }
    else process.exitCode = await withTestTemp((env) => {
      const r = spawnSync(cmd, { env, shell: true, windowsHide: true, stdio: 'inherit' })
      if (r.error) console.error(r.error.message)
      return r.status ?? 1
    }, { command: cmd })
    args.length = 0
  } else if (args[0] === '--quet') {
    cliQuet(args.slice(1))
    args.length = 0
  } else if (args[0] === '--worktrees') {
    cliWorktrees(args.slice(1))
    args.length = 0
  }
  for (const a of args) {
    let r
    try { r = don(a) } catch (e) { r = { ok: false, line: `từ chối: ${a} — ${e?.message ?? e}` } }
    console.log(r.line)
    if (!r.ok) process.exitCode = 1
  }
}

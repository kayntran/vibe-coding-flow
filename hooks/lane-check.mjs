#!/usr/bin/env node
// lane-check.mjs — kiểm bảng làn trong PLAN.md trước/sau khi chạy worker song song.
// Công cụ CLI (không phải hook): lỗi nội bộ/đầu vào không phân tích được ⇒ stderr + exit 2, không fail-open.
//
//   node lane-check.mjs plan <PLAN.md> [--repo <dir>]
//   node lane-check.mjs ready <PLAN.md> [claim|start|done|verified|fail|reopen <lane> <taskId>] [--claim <id>]
//   node lane-check.mjs audit <PLAN.md> <lane> [--branch <b>] [--base main] [--worktree <path>] [--repo <dir>] [--plan-orig <PLAN gốc>]
//     (so commit `base...branch` + thay đổi chưa commit ở worktree đang checkout nhánh đó; --plan-orig: <PLAN.md> là bản chép trước lượt,
//      PLAN gốc trong worktree bị sửa ⇒ luôn OUTSIDE — worker-run dùng để worker không tự nới phạm vi)
//   node lane-check.mjs conflicts [--base <b>] [--repo <dir>] <branch1> <branch2> [...]
//   node lane-check.mjs soi [--base main] [--files a,b] [--repo <dir>]
//     (soi phiên/worktree khác trước khi tách và trước khi gộp: nhánh, việc gần nhất, lúc đụng gần nhất, file đang đổi, đã gộp sạch chưa;
//      file trùng với việc của mình (base...HEAD + chưa commit + --files) ⇒ CHONG. Chỉ đọc, git status không giữ khoá index của phiên khác)
//
// Exit: 0 sạch · 1 có phát hiện (OVERLAP/HOT/BAD_DEP/CYCLE/OUTSIDE/CONFLICT/CHONG) · 2 không chạy được (đầu vào/git hỏng).
// Bảng làn: header đúng tên cột `lane`, `files`, `depends_on` (bắt buộc); `worker`, `ops`, `accept` tuỳ chọn; cột khác bỏ qua.
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'

class Fail extends Error {}
const fail = (msg) => { throw new Fail(msg) }

const MAX_WAVE = 4
const REQUIRED_COLS = ['lane', 'files', 'depends_on']
const DEFAULT_HOT = [
  ...['pnpm-lock.yaml', 'package-lock.json', 'yarn.lock', 'bun.lock*', 'go.sum', 'Cargo.lock', 'poetry.lock', 'uv.lock'].map((f) => `**/${f}`),
  'supabase/migrations/**', '**/migrations/**',
  'package.json', 'pnpm-workspace.yaml', 'tsconfig*.json', 'go.mod', 'wrangler.toml',
]

// ---------- git ----------

const GIT_ENV = (() => {
  const e = { ...process.env }
  for (const k of ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE', 'GIT_PREFIX']) delete e[k]
  return e
})()

function git(cwd, args) {
  const r = spawnSync('git', ['-C', cwd, ...args], { encoding: 'utf8', env: GIT_ENV, maxBuffer: 1 << 28, windowsHide: true })
  if (r.error) fail(`không chạy được git: ${r.error.message}`)
  return r
}

function gitOk(cwd, args) {
  const r = git(cwd, args)
  if (r.status !== 0) fail(`git ${args.join(' ')} lỗi (exit ${r.status}): ${(r.stderr || '').trim()}`)
  return r.stdout
}

function repoRoot(dir) {
  const r = git(dir, ['rev-parse', '--show-toplevel'])
  if (r.status !== 0) fail(`"${dir}" không nằm trong git repo (truyền --repo <dir>): ${(r.stderr || '').trim()}`)
  return r.stdout.trim()
}

// ---------- tham số ----------

function parseArgs(argv, valueOpts) {
  const pos = []
  const opts = {}
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (!a.startsWith('--')) { pos.push(a); continue }
    const eq = a.indexOf('=')
    const name = eq > 0 ? a.slice(2, eq) : a.slice(2)
    if (!valueOpts.includes(name)) fail(`tuỳ chọn lạ: ${a}`)
    const v = eq > 0 ? a.slice(eq + 1) : argv[++i]
    if (v === undefined || v === '') fail(`--${name} thiếu giá trị`)
    opts[name] = v
  }
  return { pos, opts }
}

// ---------- glob ----------

// `**/` = 0+ thư mục, `**` = mọi thứ kể cả `/`, `*` = trong một đoạn đường dẫn, `?` = một ký tự trong đoạn.
function globToRegex(g) {
  let re = ''
  for (let i = 0; i < g.length;) {
    const c = g[i]
    if (c === '*') {
      if (g[i + 1] === '*') {
        if (g[i + 2] === '/') { re += '(?:.*/)?'; i += 3 } else { re += '.*'; i += 2 }
      } else { re += '[^/]*'; i++ }
    } else if (c === '?') { re += '[^/]'; i++ } else { re += c.replace(/[.+^${}()|[\]\\]/g, '\\$&'); i++ }
  }
  return new RegExp(`^${re}$`)
}

// prefix = phần tĩnh của glob tính tới thư mục chứa ký tự đại diện đầu tiên (glob không có ký tự đại diện: cả đường dẫn).
// probe = đường dẫn đại diện để thử khớp glob khác (chỉ dùng cho glob chưa khớp file nào).
function makeGlob(raw) {
  let src = raw.replace(/\\/g, '/').replace(/^\.\//, '').replace(/^\/+/, '')
  if (src.endsWith('/')) src += '**'
  const w = src.search(/[*?]/)
  const wild = w >= 0
  const prefix = wild ? src.slice(0, w).slice(0, src.slice(0, w).lastIndexOf('/') + 1) : src
  return { src, re: globToRegex(src), wild, prefix, probe: wild ? `${prefix}x` : src }
}

// Hai tiền tố có lồng nhau không (a/ ⊂ a/b/, a/b ⊂ a/b/c.ts; a/b KHÔNG lồng a/bc/).
function nest(p, q) {
  const [s, l] = p.length <= q.length ? [p, q] : [q, p]
  if (s === '' || l === s) return true
  return l.startsWith(s.endsWith('/') ? s : `${s}/`)
}

const longer = (p, q) => (p.length >= q.length ? p : q)

// ---------- bảng làn ----------

function splitRow(line) {
  let s = line.trim().replace(/\\\|/g, '\u0000')
  if (s.startsWith('|')) s = s.slice(1)
  if (s.endsWith('|')) s = s.slice(0, -1)
  return s.split('|').map((c) => c.replace(/\u0000/g, '|').trim())
}

const isSeparator = (cells) => cells.length > 0 && cells.every((c) => /^:?-+:?$/.test(c))
const normHeader = (h) => h.replace(/`/g, '').trim().toLowerCase().replace(/[\s-]+/g, '_')
const stripTicks = (s) => s.replace(/^`+|`+$/g, '').trim()

function splitList(cell) {
  return cell.split(',').map(stripTicks).filter((s) => s && s !== '-')
}

function parsePlan(file) {
  let text
  try { text = fs.readFileSync(file, 'utf8') } catch (e) { fail(`không đọc được ${file}: ${e.message}`) }
  const lines = text.replace(/^﻿/, '').split(/\r?\n/)
  let firstMissing = null
  for (let i = 0; i < lines.length - 1; i++) {
    if (!lines[i].trim().startsWith('|') || !lines[i + 1].trim().startsWith('|')) continue
    const header = splitRow(lines[i]).map(normHeader)
    if (!header.includes('lane') || !isSeparator(splitRow(lines[i + 1]))) continue
    const missing = REQUIRED_COLS.filter((c) => !header.includes(c))
    if (missing.length) { firstMissing ??= { missing, header }; continue }
    return readLanes(lines, i, header, file)
  }
  if (firstMissing) {
    fail(`bảng làn trong ${file} thiếu cột: ${firstMissing.missing.join(', ')} (header có: ${firstMissing.header.join(', ')}; bắt buộc: ${REQUIRED_COLS.join(', ')})`)
  }
  fail(`không thấy bảng làn trong ${file} (cần bảng Markdown có cột ${REQUIRED_COLS.join(', ')})`)
}

function readLanes(lines, headerIdx, header, file) {
  const lanes = []
  const seen = new Set()
  for (let j = headerIdx + 2; j < lines.length && lines[j].trim().startsWith('|'); j++) {
    const cells = splitRow(lines[j])
    if (cells.every((c) => c === '')) continue
    if (cells.length > header.length) {
      fail(`${file}:${j + 1}: dòng có ${cells.length} cột nhưng header có ${header.length} (ký tự | trong ô phải viết \\|)`)
    }
    const rec = {}
    header.forEach((h, k) => { if (!(h in rec)) rec[h] = cells[k] ?? '' })
    const name = stripTicks(rec.lane)
    if (!name) fail(`${file}:${j + 1}: ô lane trống`)
    if (seen.has(name)) fail(`${file}:${j + 1}: làn "${name}" khai báo hai lần`)
    seen.add(name)
    const accept = stripTicks(rec.accept ?? '')
    lanes.push({
      name,
      worker: stripTicks(rec.worker ?? ''),
      ops: rec.ops ?? '',
      files: splitList(rec.files),
      deps: [...new Set(splitList(rec.depends_on))],
      accept: accept === '-' ? '' : accept,
    })
  }
  if (!lanes.length) fail(`bảng làn trong ${file} không có dòng dữ liệu`)
  return lanes
}

// ---------- plan ----------

function loadHot(repo) {
  const f = path.join(repo, '.claude', 'flow.json')
  if (!fs.existsSync(f)) return DEFAULT_HOT
  let j
  try { j = JSON.parse(fs.readFileSync(f, 'utf8')) } catch (e) { fail(`${f} không phải JSON hợp lệ: ${e.message}`) }
  if (j.hot === undefined) return DEFAULT_HOT
  if (!Array.isArray(j.hot) || j.hot.some((x) => typeof x !== 'string')) fail(`${f}: "hot" phải là mảng chuỗi glob`)
  return [...DEFAULT_HOT, ...j.hot]
}

function findCycles(lanes, byName) {
  const state = new Map()
  const stack = []
  const cycles = new Map()
  const dfs = (n) => {
    state.set(n, 1)
    stack.push(n)
    for (const d of byName.get(n).deps) {
      if (!byName.has(d)) continue
      if (state.get(d) === 1) {
        const cyc = stack.slice(stack.indexOf(d))
        cycles.set([...cyc].sort().join(','), [...cyc, d])
      } else if (!state.has(d)) dfs(d)
    }
    stack.pop()
    state.set(n, 2)
  }
  for (const l of lanes) if (!state.has(l.name)) dfs(l.name)
  return [...cycles.values()]
}

function dependencyErrors(lanes, byName) {
  const errors = []
  for (const l of lanes) for (const d of l.deps) {
    if (!byName.has(d)) errors.push(`BAD_DEP ${l.name} depends_on unknown lane ${d}`)
  }
  for (const c of findCycles(lanes, byName)) errors.push(`CYCLE ${c.join(' -> ')}`)
  return errors
}

async function cmdReady(argv) {
  const { pos, opts } = parseArgs(argv, ['claim'])
  const [file, action, lane, id] = pos
  if (![1, 4].includes(pos.length) || (opts.claim && action !== 'start')) fail(USAGE)
  const plan = fs.realpathSync.native(file)
  const root = repoRoot(path.dirname(plan))
  const common = gitOk(root, ['rev-parse', '--path-format=absolute', '--git-common-dir']).trim()
  const { ready } = await import('./lib/lane-ready.mjs')
  return ready(common, sameKey(path.relative(root, plan)), () => {
    const lanes = parsePlan(plan)
    if (action === 'claim' || action === 'start') {
      // cmdPlan gắn danh sách file khớp glob. Không để trạng thái thư mục đổi dấu vân tay của hàng đợi.
      const check = cmdPlan([plan], lanes.map(lane => ({ ...lane })))
      if (check.code) fail(check.lines.join('\n'))
    }
    const errors = dependencyErrors(lanes, new Map(lanes.map(l => [l.name, l])))
    if (errors.length) fail(errors.join('\n'))
    return lanes
  }, { action, lane, id, claim: opts.claim }, Date.now, { thread: process.env.FLOW_TMP ? undefined : process.env.T3CODE_THREAD_ID })
}

function cmdPlan(argv, parsed) {
  const { pos, opts } = parseArgs(argv, ['repo'])
  if (pos.length !== 1) fail('cú pháp: plan <PLAN.md> [--repo <dir>]')
  const planFile = path.resolve(pos[0])
  const lanes = parsed ?? parsePlan(planFile)
  const repo = repoRoot(opts.repo ? path.resolve(opts.repo) : path.dirname(planFile))
  const tracked = gitOk(repo, ['ls-files', '-z']).split('\0').filter(Boolean)
  const hot = loadHot(repo).map(makeGlob)

  const order = new Map(lanes.map((l, i) => [l.name, i]))
  const byName = new Map(lanes.map((l) => [l.name, l]))
  const byOrder = (set) => [...set].sort((a, b) => order.get(a) - order.get(b))

  for (const l of lanes) {
    l.globs = l.files.map(makeGlob)
    l.existing = new Set()
    l.fresh = []
    for (const g of l.globs) {
      const hits = tracked.filter((f) => g.re.test(f))
      if (hits.length) hits.forEach((f) => l.existing.add(f))
      else l.fresh.push(g)
    }
  }

  const errors = []
  const warns = []

  // OVERLAP: file có sẵn thuộc >=2 làn; glob chưa khớp file nào so tiền tố tĩnh với mọi glob của làn khác.
  const overlaps = new Map()
  const addOverlap = (p, ...ls) => {
    if (!overlaps.has(p)) overlaps.set(p, new Set())
    ls.forEach((x) => overlaps.get(p).add(x))
  }
  const fileLanes = new Map()
  for (const l of lanes) for (const f of l.existing) {
    if (!fileLanes.has(f)) fileLanes.set(f, new Set())
    fileLanes.get(f).add(l.name)
  }
  for (const [f, ls] of fileLanes) if (ls.size > 1) addOverlap(f, ...ls)
  for (const x of lanes) for (const y of lanes) {
    if (x === y) continue
    for (const u of x.fresh) for (const g of y.globs) {
      if (nest(u.prefix, g.prefix)) addOverlap(longer(u.prefix, g.prefix) || '(toàn repo)', x.name, y.name)
    }
  }
  for (const p of [...overlaps.keys()].sort()) errors.push(`OVERLAP ${p} lanes: ${byOrder(overlaps.get(p)).join(' ')}`)

  // HOT: mỗi file ghi nhận vào MỌI mẫu nóng khớp; mẫu có >=2 làn chạm vào ⇒ lỗi.
  // Hai mẫu cho cùng tập làn + cùng tập file (vd supabase/migrations/** và **/migrations/**) chỉ in một dòng, mẫu đứng trước thắng.
  const hotHits = new Map()
  const touch = (h, lane, ex) => {
    if (!hotHits.has(h.src)) hotHits.set(h.src, new Map())
    const m = hotHits.get(h.src)
    if (!m.has(lane)) m.set(lane, new Set())
    m.get(lane).add(ex)
  }
  for (const l of lanes) {
    for (const f of l.existing) for (const h of hot) if (h.re.test(f)) touch(h, l.name, f)
    for (const u of l.fresh) for (const h of hot) if (h.re.test(u.probe)) touch(h, l.name, u.src)
  }
  const hotSeen = new Set()
  for (const h of hot) {
    const m = hotHits.get(h.src)
    if (!m || m.size < 2) continue
    const ls = byOrder(m.keys()).join(' ')
    const ex = [...new Set([...m.values()].flatMap((s) => [...s]))].sort()
    const key = `${ls}|${ex.join('\n')}`
    if (hotSeen.has(key)) continue
    hotSeen.add(key)
    errors.push(`HOT ${h.src} lanes: ${ls} (file nóng; vd: ${ex.slice(0, 4).join(', ')}${ex.length > 4 ? ', …' : ''})`)
  }

  // depends_on: làn không tồn tại, vòng.
  const issues = dependencyErrors(lanes, byName)
  errors.push(...issues)

  // Wave = 1 + wave lớn nhất của các làn nó phụ thuộc.
  const out = []
  let waveCount = 0
  if (!issues.length) {
    const memo = new Map()
    const waveOf = (n) => {
      if (!memo.has(n)) memo.set(n, 1 + Math.max(0, ...byName.get(n).deps.map(waveOf)))
      return memo.get(n)
    }
    const waves = new Map()
    for (const l of lanes) {
      const w = waveOf(l.name)
      if (!waves.has(w)) waves.set(w, [])
      waves.get(w).push(l)
    }
    waveCount = waves.size
    for (const w of [...waves.keys()].sort((a, b) => a - b)) {
      const ls = waves.get(w)
      out.push(`wave ${w}: ${ls.map((l) => l.name).join(', ')}`)
      for (const l of ls) {
        const worker = l.worker ? ` [${l.worker}]` : ''
        out.push(`  ${l.name}${worker} ops: ${l.ops || '-'} (${l.existing.size} file có sẵn, ${l.fresh.length} glob mới)`)
      }
      if (ls.length > MAX_WAVE) warns.push(`WARN wave ${w} có ${ls.length} làn (> ${MAX_WAVE}): ${ls.map((l) => l.name).join(', ')}`)
    }
  }
  for (const l of lanes) if (!l.accept) warns.push(`WARN lane ${l.name} thiếu accept`)

  out.push(...errors, ...warns)
  out.push(errors.length
    ? `FAIL: ${errors.length} lỗi, ${warns.length} cảnh báo`
    : `OK: ${lanes.length} làn, ${waveCount} wave, ${warns.length} cảnh báo`)
  return { lines: out, code: errors.length ? 1 : 0 }
}

// ---------- audit ----------

// Worktree đang checkout `branch` (HEAD = chính repo); không có thì null.
function worktreeOf(repo, branch) {
  if (branch === 'HEAD') return repo
  const want = branch.replace(/^refs\/heads\//, '')
  for (const block of gitOk(repo, ['worktree', 'list', '--porcelain']).split(/\r?\n\r?\n/)) {
    let wt = null
    let br = null
    let prunable = false
    for (const ln of block.split(/\r?\n/)) {
      if (ln.startsWith('worktree ')) wt = ln.slice('worktree '.length)
      else if (ln.startsWith('branch ')) br = ln.slice('branch '.length).replace(/^refs\/heads\//, '')
      else if (ln.startsWith('prunable')) prunable = true
    }
    if (wt && br === want && !prunable && fs.existsSync(wt)) return wt
  }
  return null
}

// Đường dẫn thật (giải liên kết/junction); file đã xoá ⇒ giải thư mục cha rồi ghép tên.
function realish(p) {
  try { return fs.realpathSync.native(p) } catch {
    const dir = path.dirname(p)
    return dir === p ? p : path.join(realish(dir), path.basename(p))
  }
}

// Đường dẫn `abs` tính từ gốc repo của `wt` (dấu /), so theo từng thành phần đường dẫn (thư mục tên "..docs" vẫn ở trong repo); thử cả dạng nguyên văn lẫn
// đường dẫn thật (bí danh/junction trỏ vào worktree); nằm ngoài repo ⇒ null.
function relInRepo(wt, abs) {
  const root = repoRoot(wt)
  for (const [r, a] of [[root, abs], [realish(root), realish(abs)]]) {
    const rel = path.relative(r, a).replace(/\\/g, '/')
    if (rel && rel !== '..' && !rel.startsWith('../') && !path.isAbsolute(rel)) return rel
  }
  return null
}

// Đường dẫn đổi chưa commit: staged + unstaged + untracked (từng file). --no-renames để đổi tên lộ cả hai đầu. excludeAbs = null ⇒ không bỏ file nào.
function uncommittedPaths(wt, excludeAbs) {
  const root = repoRoot(wt)
  const skip = excludeAbs ? relInRepo(wt, excludeAbs) : null
  return gitOk(root, ['status', '--porcelain', '--untracked-files=all', '--no-renames', '-z'])
    .split('\0').filter(Boolean).map((e) => e.slice(3)).filter((f) => f !== skip)
}

function cmdAudit(argv) {
  const { pos, opts } = parseArgs(argv, ['repo', 'branch', 'base', 'worktree', 'plan-orig'])
  if (pos.length !== 2) fail('cú pháp: audit <PLAN.md> <lane> [--branch <b>] [--base main] [--worktree <path>] [--repo <dir>] [--plan-orig <PLAN gốc>]')
  const planFile = path.resolve(pos[0])
  const lanes = parsePlan(planFile)
  const lane = lanes.find((l) => l.name === pos[1])
  if (!lane) fail(`không có làn "${pos[1]}" trong ${planFile} (có: ${lanes.map((l) => l.name).join(', ')})`)
  const repo = repoRoot(opts.repo ? path.resolve(opts.repo) : path.dirname(planFile))
  const base = opts.base ?? 'main'
  const branch = opts.branch ?? 'HEAD'
  // --no-renames: đổi tên ra ngoài scope vẫn lộ đường dẫn mới (và đường dẫn cũ bị xoá).
  const committed = gitOk(repo, ['diff', '--name-only', '--no-renames', '-z', `${base}...${branch}`]).split('\0').filter(Boolean)
  // Thay đổi chưa commit nằm ở worktree đang checkout nhánh (--worktree ghi đè); PLAN.md không tính là sản phẩm của worker.
  // --plan-orig <PLAN gốc>: <PLAN.md> là BẢN CHÉP lấy trước lượt (worker không với tới), còn PLAN gốc nằm trong worktree ⇒ worker có thể đã sửa nó để nới phạm vi.
  // Khi đó PLAN gốc KHÔNG được miễn: mọi thay đổi của nó (đã commit hoặc chưa) luôn là OUTSIDE, kể cả khi glob của làn khớp.
  const wt = opts.worktree ? path.resolve(opts.worktree) : worktreeOf(repo, branch)
  const orig = opts['plan-orig'] ? path.resolve(opts['plan-orig']) : null
  const dirty = wt ? uncommittedPaths(wt, orig ? null : planFile) : []
  const changed = [...new Set([...committed, ...dirty])]
  const globs = lane.files.map(makeGlob)
  const guard = orig ? relInRepo(wt ?? repo, orig) : null
  const same = (f) => (process.platform === 'win32' ? f.toLowerCase() === guard?.toLowerCase() : f === guard)
  const outside = changed.filter((f) => (guard && same(f)) || !globs.some((g) => g.re.test(f)))
  const lines = outside.map((f) => `OUTSIDE ${f}`)
  if (!wt) lines.push(`WARN không tìm thấy worktree của nhánh ${branch}: chỉ so commit, bỏ qua thay đổi chưa commit (truyền --worktree <path>)`)
  const scope = `${base}...${branch}${wt ? ' + chưa commit' : ''}`
  lines.push(outside.length
    ? `FAIL audit lane ${lane.name}: ${outside.length}/${changed.length} file ngoài scope (${scope})`
    : `OK audit lane ${lane.name}: ${changed.length} file đổi, đều trong scope (${scope})`)
  return { lines, code: outside.length ? 1 : 0 }
}

// ---------- conflicts ----------

function cmdConflicts(argv) {
  const { pos: branches, opts } = parseArgs(argv, ['repo', 'base'])
  const repo = repoRoot(opts.repo ? path.resolve(opts.repo) : process.cwd())
  const nodes = opts.base ? [opts.base, ...branches] : [...branches]
  if (nodes.length < 2) fail('cú pháp: conflicts [--base <b>] [--repo <dir>] <branch1> <branch2> [...] (cần ít nhất 2 nhánh, hoặc 1 nhánh + --base)')
  if (new Set(nodes).size !== nodes.length) fail('tên nhánh bị lặp')
  for (const n of nodes) {
    const r = git(repo, ['rev-parse', '--verify', '--quiet', `${n}^{commit}`])
    if (r.status !== 0) fail(`nhánh/ref không tồn tại: ${n}`)
  }

  const lines = []
  const degree = new Map(branches.map((b) => [b, 0]))
  let conflicts = 0
  for (let i = 0; i < nodes.length; i++) for (let j = i + 1; j < nodes.length; j++) {
    const [x, y] = [nodes[i], nodes[j]]
    const r = git(repo, ['merge-tree', '--write-tree', '--name-only', '--no-messages', '-z', x, y])
    if (r.status === 0) continue
    const [tree, ...files] = r.stdout.split('\0')
    if (r.status !== 1 || !/^[0-9a-f]{40,64}$/.test(tree)) {
      fail(`git merge-tree ${x} ${y} lỗi (exit ${r.status}): ${(r.stderr || r.stdout || '').trim()}`)
    }
    conflicts++
    lines.push(`CONFLICT ${x} ${y}: ${[...new Set(files.filter(Boolean))].join(', ')}`)
    for (const n of [x, y]) if (degree.has(n)) degree.set(n, degree.get(n) + 1)
  }
  // Nhánh không xung đột trước (sort ổn định: giữ thứ tự nhập khi bằng nhau).
  const ordered = [...branches].sort((a, b) => degree.get(a) - degree.get(b))
  lines.push(`merge order: ${ordered.join(', ')}`)
  lines.push(conflicts ? `FAIL: ${conflicts} cặp xung đột` : `OK: không xung đột (${nodes.length} nhánh)`)
  return { lines, code: conflicts ? 1 : 0 }
}

// ---------- soi ----------

const IDLE_MS = 7 * 86_400_000 // đứng yên quá mốc này ⇒ coi là bỏ dở: chồng file chỉ báo CU (không chặn), xét tiếp quản theo flow-worktree
const sameKey = (f) => (process.platform === 'win32' ? f.toLowerCase() : f)
const ago = (ms) => (ms < 3600_000 ? `${Math.max(1, Math.round(ms / 60_000))} phút` : ms < 48 * 3600_000 ? `${Math.round(ms / 3600_000)} giờ` : `${Math.round(ms / 86_400_000)} ngày`)

function worktreeList(repo) {
  const out = []
  for (const block of gitOk(repo, ['worktree', 'list', '--porcelain']).split(/\r?\n\r?\n/)) {
    const w = { path: null, branch: null, locked: false, prunable: false }
    for (const ln of block.split(/\r?\n/)) {
      if (ln.startsWith('worktree ')) w.path = ln.slice('worktree '.length)
      else if (ln.startsWith('branch ')) w.branch = ln.slice('branch '.length).replace(/^refs\/heads\//, '')
      else if (ln.startsWith('locked')) w.locked = true
      else if (ln.startsWith('prunable')) w.prunable = true
    }
    if (w.path && !w.prunable && fs.existsSync(w.path)) out.push(w)
  }
  return out
}

// File đang đổi của một worktree: commit base...HEAD + chưa commit (--no-optional-locks: không ghi lại index của phiên đang chạy).
function worktreeChanges(wt, base) {
  const committed = git(wt, ['diff', '--name-only', '--no-renames', '-z', `${base}...HEAD`])
  const dirty = git(wt, ['--no-optional-locks', 'status', '--porcelain', '--untracked-files=all', '--no-renames', '-z'])
  if (dirty.status !== 0) return { files: [], uncommitted: [], noBase: true, err: (dirty.stderr || '').trim().split('\n')[0] || `exit ${dirty.status}` }
  const uncommitted = dirty.stdout.split('\0').filter(Boolean).map((e) => e.slice(3))
  return { files: [...new Set([...(committed.status === 0 ? committed.stdout.split('\0').filter(Boolean) : []), ...uncommitted])], uncommitted, noBase: committed.status !== 0 }
}

function cmdSoi(argv) {
  const { pos, opts } = parseArgs(argv, ['repo', 'base', 'files'])
  if (pos.length) fail('cú pháp: soi [--base main] [--files a,b] [--repo <dir>]')
  const me = repoRoot(opts.repo ? path.resolve(opts.repo) : process.cwd())
  const base = opts.base ?? 'main'
  if (git(me, ['rev-parse', '--verify', '--quiet', `${base}^{commit}`]).status !== 0) fail(`nhánh/ref không tồn tại: ${base}`)
  const meKey = sameKey(realish(me))
  const wts = worktreeList(me)
  const mine = worktreeChanges(me, base)
  if (mine.err) fail(`git status ở ${me} lỗi: ${mine.err}`)
  const extra = (opts.files ?? '').split(',').map((f) => f.trim().replace(/\\/g, '/').replace(/^\.\//, '')).filter(Boolean)
  const mineSet = new Set([...mine.files, ...extra].map(sameKey))
  const myBranch = wts.find((w) => sameKey(realish(w.path)) === meKey)?.branch ?? 'tách rời'
  const lines = [`soi: ${me} [${myBranch}] — việc của mình: ${mineSet.size} file (${base}...HEAD + chưa commit${extra.length ? ' + --files' : ''})`]
  let overlapFiles = 0
  let overlapWts = 0
  let staleFiles = 0
  let others = 0
  const now = Date.now()
  for (const w of wts) {
    if (sameKey(realish(w.path)) === meKey) continue
    others++
    const ch = worktreeChanges(w.path, base)
    if (ch.err) { lines.push(`${w.path} [${w.branch ?? 'tách rời'}] — WARN không đọc được trạng thái git (${ch.err}): soi tay hoặc bỏ qua`); continue }
    const subject = git(w.path, ['log', '-1', '--format=%ct%x09%s']).stdout.trim()
    const [ct, ...rest] = subject.split('\t')
    let touched = (Number(ct) || 0) * 1000
    for (const f of ch.uncommitted.slice(0, 200)) {
      try { touched = Math.max(touched, fs.statSync(path.join(w.path, f)).mtimeMs) } catch { /* file đã xoá */ }
    }
    const merged = w.branch !== base && !ch.uncommitted.length && git(w.path, ['merge-base', '--is-ancestor', 'HEAD', base]).status === 0
    const idle = touched > 0 && now - touched > IDLE_MS
    const tags = [w.locked ? 'locked' : '', idle ? 'đứng yên lâu' : '', merged ? 'đã gộp sạch vào ' + base + ' (dọn được theo flow-worktree mục 5)' : '', ch.noBase ? `không so được với ${base}` : ''].filter(Boolean)
    lines.push(`${w.path} [${w.branch ?? 'tách rời'}] — "${rest.join('\t').slice(0, 80)}" — đụng ${touched ? `${ago(now - touched)} trước` : '?'} — ${ch.files.length} file đổi${tags.length ? ` — ${tags.join('; ')}` : ''}`)
    const hit = merged ? [] : ch.files.filter((f) => mineSet.has(sameKey(f)))
    if (hit.length && idle) staleFiles += hit.length
    else if (hit.length) { overlapWts++; overlapFiles += hit.length }
    for (const f of hit) lines.push(`  ${idle ? 'CU' : 'CHONG'} ${f}`)
  }
  const stale = staleFiles ? `; ${staleFiles} file chồng với worktree đứng yên > 7 ngày (CU: không chặn, xem có bỏ dở để tiếp quản/dọn)` : ''
  lines.push(overlapFiles
    ? `FAIL: ${overlapFiles} file chồng với ${overlapWts} worktree — một chủ cho phần chung (skill flow-worktree mục 2)${stale}`
    : `OK: ${others} worktree khác, không chồng file với việc đang làm${stale}`)
  return { lines, code: overlapFiles ? 1 : 0 }
}

// ---------- main ----------

const USAGE = `lane-check.mjs — kiểm làn song song
  plan <PLAN.md> [--repo <dir>]
  ready <PLAN.md> [claim|start|done|verified|fail|reopen <lane> <taskId>] [--claim <id>]
    claim <lane> <id> trước giao, start <lane> <taskId> --claim <id> sau giao
    done chờ kiểm, verified mở phụ thuộc, reopen sau khi đã dừng hoặc lỗi
  audit <PLAN.md> <lane> [--branch <b>] [--base main] [--worktree <path>] [--repo <dir>] [--plan-orig <PLAN gốc>]
  conflicts [--base <b>] [--repo <dir>] <branch1> <branch2> [...]
  soi [--base main] [--files a,b] [--repo <dir>]`

function main(argv) {
  const [cmd, ...rest] = argv
  if (cmd === '-h' || cmd === '--help' || cmd === 'help') return { lines: [USAGE], code: 0 }
  if (cmd === 'plan') return cmdPlan(rest)
  if (cmd === 'ready') return cmdReady(rest)
  if (cmd === 'audit') return cmdAudit(rest)
  if (cmd === 'conflicts') return cmdConflicts(rest)
  if (cmd === 'soi') return cmdSoi(rest)
  return fail(`lệnh không hợp lệ: ${cmd ?? '(trống)'}\n${USAGE}`)
}

try {
  const { lines, code } = await main(process.argv.slice(2))
  process.stdout.write(`${lines.join('\n')}\n`)
  process.exitCode = code
} catch (e) {
  process.stderr.write(`lane-check: ${e instanceof Fail ? e.message : e.stack || e}\n`)
  process.exitCode = 2
}

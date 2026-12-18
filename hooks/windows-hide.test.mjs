// Gác windowsHide: mọi tiến trình con (spawn/spawnSync/execFile/execFileSync/exec/execSync/fork) trong install.mjs, install.test.mjs và
// hooks/**/*.mjs phải có windowsHide: true. Thiếu nó, hook/test chạy từ T3 Code (tiến trình không có console) trên Windows bật cửa sổ
// terminal đen lên màn hình đang làm việc của user — mỗi lời gọi git/node một cửa sổ.
// Bộ quét đọc mã thật: bỏ comment, chuỗi, template literal (giữ mã trong ${…}) và regex; chỉ xét tên lấy từ node:child_process (import,
// import * as, require/await import, bí danh run = spawnSync, deps.x ?? spawnSync, promisify(execFile)). Đối số tuỳ chọn đạt khi là object có
// windowsHide: true đứng SAU mọi ...spread chưa rõ (…opts có thể ghi đè), hoặc biến trong phạm vi đã gán object như thế / x.windowsHide = true.
// Ca cố ý cần hiện cửa sổ (vd mở app GUI cho user xem): ghi `// windowsHide-ok: <lý do>` trên dòng gọi hoặc dòng ngay trên.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const NAMES = ['spawn', 'spawnSync', 'execFile', 'execFileSync', 'exec', 'execSync', 'fork']
const CP = /^(?:node:)?child_process$/
const FROM = String.raw`['"](?:node:)?child_process['"]`
const REGEX_AFTER_WORD = new Set(['return', 'typeof', 'instanceof', 'in', 'of', 'new', 'delete', 'void', 'throw', 'case', 'do', 'else', 'yield', 'await'])
const esc = (s) => s.replace(/\$/g, '\\$')

/** Cùng độ dài với src: comment, nội dung chuỗi/template/regex thành dấu cách (giữ xuống dòng); chuỗi 'node:child_process' giữ nguyên. */
function mask(src) {
  const out = src.split('')
  const n = src.length
  const blank = (a, b) => { for (let k = a; k < b; k++) if (out[k] !== '\n' && out[k] !== '\r') out[k] = ' ' }
  const tpl = [] // độ sâu { lúc vào ${ của từng template đang mở
  let depth = 0
  let prev = '' // '' đầu tệp · 'v' vừa xong một giá trị · 'w' từ khoá đứng trước biểu thức · 'p<ký tự>' dấu câu
  let i = 0
  const template = (from) => {
    for (let k = from; k < n; k++) {
      if (src[k] === '\\') { k++; continue }
      if (src[k] === '`') { blank(from, k); prev = 'v'; return k + 1 }
      if (src[k] === '$' && src[k + 1] === '{') { blank(from, k); tpl.push(depth++); prev = ''; return k + 2 }
    }
    blank(from, n)
    return n
  }
  while (i < n) {
    const c = src[i]
    if (/\s/.test(c)) { i++; continue }
    if (c === '/' && src[i + 1] === '/') { let k = i; while (k < n && src[k] !== '\n') k++; blank(i, k); i = k; continue }
    if (c === '/' && src[i + 1] === '*') { const e = src.indexOf('*/', i + 2); const k = e < 0 ? n : e + 2; blank(i, k); i = k; continue }
    if (c === '"' || c === "'") {
      let k = i + 1
      while (k < n && src[k] !== c && src[k] !== '\n') k += src[k] === '\\' ? 2 : 1
      if (!CP.test(src.slice(i + 1, k))) blank(i + 1, k)
      i = k + 1; prev = 'v'; continue
    }
    if (c === '`') { i = template(i + 1); continue }
    if (c === '/' && (prev === '' || prev === 'w' || (prev[0] === 'p' && !')]}'.includes(prev[1])))) {
      let k = i + 1
      let cls = false
      for (; k < n && src[k] !== '\n'; k++) {
        if (src[k] === '\\') { k++; continue }
        if (cls) { if (src[k] === ']') cls = false } else if (src[k] === '[') cls = true
        else if (src[k] === '/') break
      }
      blank(i + 1, k)
      k++
      while (k < n && /[a-z]/i.test(src[k])) k++
      i = k; prev = 'v'; continue
    }
    if (/[\p{ID_Start}$_]/u.test(c)) {
      let k = i + 1
      while (k < n && /[\p{ID_Continue}$‌‍]/u.test(src[k])) k++
      prev = REGEX_AFTER_WORD.has(src.slice(i, k)) && src[i - 1] !== '.' ? 'w' : 'v'
      i = k; continue
    }
    if (/\d/.test(c) || (c === '.' && /\d/.test(src[i + 1] ?? ''))) { let k = i + 1; while (k < n && /[\w.]/.test(src[k])) k++; i = k; prev = 'v'; continue }
    if (c === '{') depth++
    if (c === '}') {
      if (tpl.length && tpl.at(-1) === depth - 1) { tpl.pop(); depth--; i = template(i + 1); continue }
      depth--
    }
    prev = 'p' + c; i++
  }
  return out.join('')
}

function close(code, open) {
  let d = 0
  for (let k = open; k < code.length; k++) {
    const c = code[k]
    if (c === '(' || c === '[' || c === '{') d++
    else if ((c === ')' || c === ']' || c === '}') && --d === 0) return k
  }
  return code.length
}
function trim(code, a, b) {
  while (a < b && /\s/.test(code[a])) a++
  while (b > a && /\s/.test(code[b - 1])) b--
  return { text: code.slice(a, b), at: a }
}
/** Tách [a, b) theo dấu phẩy cấp ngoài cùng → [{ text, at }]. */
function split(code, a, b) {
  const parts = []
  let d = 0
  let s = a
  for (let k = a; k < b; k++) {
    const c = code[k]
    if (c === '(' || c === '[' || c === '{') d++
    else if (c === ')' || c === ']' || c === '}') d--
    else if (c === ',' && d === 0) { parts.push(trim(code, s, k)); s = k + 1 }
  }
  parts.push(trim(code, s, b))
  return parts.filter((p) => p.text)
}
function blocks(code) {
  const st = []
  const res = []
  for (let k = 0; k < code.length; k++) {
    if (code[k] === '{') st.push(k)
    else if (code[k] === '}' && st.length) res.push([st.pop(), k])
  }
  return res
}
/** Khối { } nhỏ nhất chứa pos, bỏ qua mẫu destructuring tham số ({ run = spawnSync } = {}) ⇒ phạm vi của khai báo. */
function scopeOf(code, bl, pos) {
  let best = null
  for (const [a, b] of bl) {
    if (a < pos && pos < b && (!best || a > best[0]) && !/^\s*[=),]/.test(code.slice(b + 1, b + 40))) best = [a, b]
  }
  return best ?? [-1, code.length]
}
const within = ([a, b], pos) => a < pos && pos < b

function ternary(code, a, b) {
  let d = 0
  let q = -1
  let nest = 0
  for (let k = a; k < b; k++) {
    const c = code[k]
    if (c === '(' || c === '[' || c === '{') d++
    else if (c === ')' || c === ']' || c === '}') d--
    else if (d === 0 && c === '?' && code[k + 1] !== '.' && code[k + 1] !== '?' && code[k - 1] !== '?') { if (q < 0) q = k; else nest++ }
    else if (d === 0 && c === ':' && q >= 0) { if (nest) nest--; else return { yes: trim(code, q + 1, k), no: trim(code, k + 1, b) } }
  }
  return null
}

/** Biểu thức tuỳ chọn → 'hide' (chắc chắn windowsHide: true) · 'none' (object đã biết, không đụng windowsHide) · 'unknown'. */
function kind(code, bl, { text, at }, depth = 6) {
  if (depth <= 0 || !text) return 'unknown'
  const end = at + text.length - 1
  if (text[0] === '(' && close(code, at) === end) return kind(code, bl, trim(code, at + 1, end), depth - 1)
  const t = ternary(code, at, end + 1)
  if (t) {
    const a = kind(code, bl, t.yes, depth - 1)
    return a === kind(code, bl, t.no, depth - 1) ? a : 'unknown'
  }
  if (text[0] === '{' && close(code, at) === end) {
    const props = split(code, at + 1, end)
    for (let k = props.length - 1; k >= 0; k--) { // thuộc tính đứng sau thắng
      const p = props[k]
      const m = /^windowsHide\s*:/.exec(p.text)
      if (m) return p.text.slice(m[0].length).trim() === 'true' ? 'hide' : 'unknown'
      if (/^(?:windowsHide$|\[)/.test(p.text)) return 'unknown'
      if (p.text.startsWith('...')) {
        const r = kind(code, bl, trim(code, p.at + 3, p.at + p.text.length), depth - 1)
        if (r !== 'none') return r
      }
    }
    return 'none'
  }
  if (/^[\w$]+$/.test(text)) return refKind(code, bl, text, at, depth - 1)
  return 'unknown'
}
/** Biến tuỳ chọn: lần gán gần nhất trong phạm vi + mọi lần sửa nó trước chỗ dùng. */
function refKind(code, bl, name, at, depth) {
  let decl = null
  for (const m of code.slice(0, at).matchAll(new RegExp(String.raw`(?<![\w$.])${esc(name)}\s*=(?![=>])`, 'g'))) {
    if (within(scopeOf(code, bl, m.index), at)) decl = m
  }
  const start = decl ? decl.index : 0
  const between = code.slice(start, at)
  const sets = [...between.matchAll(new RegExp(String.raw`(?<![\w$.])${esc(name)}\s*\.\s*windowsHide\s*=(?!=)\s*([\w$]*)`, 'g'))]
  const lastSet = sets.at(-1)
  if (lastSet) {
    // Chỉ tin gán `o.windowsHide = true` khi nó chạy ở phạm vi bao phủ điểm gọi (không nằm trong nhánh `if (cond) { o.windowsHide = true }`).
    if (lastSet[1] !== 'true') return 'unknown'
    if (within(scopeOf(code, bl, start + lastSet.index), at)) return 'hide'
  }
  if (new RegExp(String.raw`Object\.assign\s*\(\s*${esc(name)}(?![\w$])|(?<![\w$.])${esc(name)}\s*\[[^\]]*\]\s*=(?!=)`).test(between)) return 'unknown'
  if (!decl) return 'unknown'
  let k = decl.index + decl[0].length
  while (/\s/.test(code[k])) k++
  let e = k
  for (let d = 0; e < code.length; e++) {
    const c = code[e]
    if (c === '(' || c === '[' || c === '{') d++
    else if (c === ')' || c === ']' || c === '}') { if (--d < 0) break }
    else if (d === 0 && (c === ';' || c === ',' || c === '\n')) break
  }
  return kind(code, bl, trim(code, k, e), depth)
}

/** → { calls: số lời gọi đã xét, issues: [{ line, name, why, text }] } */
function scan(src) {
  const code = mask(src)
  const bl = blocks(code)
  const names = [] // { id, name, from?, scope? }
  const ns = new Set()
  const spans = [] // chỗ chỉ khai báo tên (import, bí danh) — không tính là "truyền như giá trị"
  const list = (s, sep) => {
    for (const part of s.split(',')) {
      const [a, b] = part.split(sep).map((x) => x.trim())
      if (NAMES.includes(a)) names.push({ id: b || a, name: a })
    }
  }
  const each = (re, fn) => { for (const m of code.matchAll(new RegExp(re, 'g'))) { spans.push([m.index, m.index + m[0].length]); fn(m) } }
  each(String.raw`\bimport\s*(?:([\w$]+)\s*,\s*)?\{([^}]*)\}\s*from\s*${FROM}`, (m) => { list(m[2], /\s+as\s+/); if (m[1]) ns.add(m[1]) })
  each(String.raw`\bimport\s+([\w$]+)\s*(?:,\s*\{[^}]*\})?\s*from\s*${FROM}`, (m) => ns.add(m[1]))
  each(String.raw`\bimport\s*\*\s*as\s+([\w$]+)\s*from\s*${FROM}`, (m) => ns.add(m[1]))
  each(String.raw`\b(?:const|let|var)\s*\{([^}]*)\}\s*=\s*(?:await\s+import|require)\s*\(\s*${FROM}\s*\)`, (m) => list(m[1], ':'))
  each(String.raw`\b(?:const|let|var)\s+([\w$]+)\s*=\s*(?:await\s+import|require)\s*\(\s*${FROM}\s*\)`, (m) => ns.add(m[1]))
  // Destructure / bí danh từ namespace `cp` (vd `const { spawnSync } = cp`, `const f = cp.spawnSync`, `promisify(cp.execFile)`).
  for (const s of ns) {
    each(String.raw`\b(?:const|let|var)\s*\{([^}]*)\}\s*=\s*${esc(s)}(?![\w$])`, (m) => {
      const sc = scopeOf(code, bl, m.index)
      for (const part of m[1].split(',')) {
        const [a, b] = part.split(':').map((x) => x.trim())
        if (NAMES.includes(a)) names.push({ id: b || a, name: a, from: m.index, scope: sc })
      }
    })
    each(String.raw`(?<![\w$.])([\w$]+)\s*=\s*(?:(?:[\w$]+\.)?promisify\s*\(\s*|[\w$.]+\s*(?:\?\?|\|\|)\s*)?${esc(s)}\s*\.\s*(${NAMES.join('|')})(?![\w$])(?!\s*\()`, (m) => {
      names.push({ id: m[1], name: m[2], from: m.index, scope: scopeOf(code, bl, m.index) })
    })
  }
  // Bí danh, chỉ trong phạm vi khai báo: run = spawnSync (tham số mặc định) · const spawn = deps.spawn ?? spawnSync · promisify(execFile).
  for (let k = 0; k < names.length; k++) {
    const re = new RegExp(String.raw`(?<![\w$.])([\w$]+)\s*=\s*(?:(?:[\w$]+\.)?promisify\s*\(\s*|[\w$.]+\s*(?:\?\?|\|\|)\s*)?${esc(names[k].id)}(?![\w$])(?!\s*\()`, 'g')
    for (const m of code.matchAll(re)) {
      if (names[k].scope && (m.index < names[k].from || !within(names[k].scope, m.index))) continue
      if (spans.some(([x]) => x === m.index)) continue
      spans.push([m.index, m.index + m[0].length])
      names.push({ id: m[1], name: names[k].name, from: m.index, scope: scopeOf(code, bl, m.index) })
    }
  }
  const lines = src.split('\n')
  const lineOf = (pos) => code.slice(0, pos).split('\n').length
  const exempt = (line) => /windowsHide-ok:\s*\S.{3,}/.test(`${lines[line - 1]}\n${lines[line - 2] ?? ''}`)
  const issues = []
  const report = (pos, name, why) => {
    const line = lineOf(pos)
    if (!exempt(line)) issues.push({ line, name, why, text: lines[line - 1].trim().slice(0, 140) })
  }
  const calls = []
  const isPropKey = (idx, len) => {
    if (!/^\s*:(?!:)/.test(code.slice(idx + len, idx + len + 4))) return false
    const prev = code.slice(0, idx).trimEnd().slice(-1)
    return prev === '{' || prev === ','
  }
  for (const b of names) {
    for (const m of code.matchAll(new RegExp(String.raw`(?<![\w$.])${esc(b.id)}(?![\w$])`, 'g'))) {
      if (b.scope && (m.index < b.from || !within(b.scope, m.index))) continue
      if (calls.some((c) => c.at === m.index)) continue
      const after = /^\s*(\(?)/.exec(code.slice(m.index + b.id.length))
      if (after[1]) {
        if (/\bfunction\s*$/.test(code.slice(Math.max(0, m.index - 20), m.index))) continue
        calls.push({ at: m.index, open: m.index + b.id.length + after[0].length - 1, name: b.name })
      } else if (!b.scope && !spans.some(([x, y]) => x <= m.index && m.index < y) && !isPropKey(m.index, b.id.length)) {
        report(m.index, b.name, 'truyền như giá trị — bên nhận phải tự thêm windowsHide: true')
      }
    }
  }
  for (const s of ns) {
    for (const m of code.matchAll(new RegExp(String.raw`(?<![\w$.])${esc(s)}\s*\??\.\s*(${NAMES.join('|')})(?![\w$])`, 'g'))) {
      const end = m.index + m[0].length
      const after = /^\s*(\(?)/.exec(code.slice(end))
      if (after[1]) calls.push({ at: m.index, open: end + after[0].length - 1, name: m[1] })
      else if (!spans.some(([x, y]) => x <= m.index && m.index < y)) report(m.index, m[1], 'truyền như giá trị — bên nhận phải tự thêm windowsHide: true')
    }
  }
  // Gọi nội tuyến: (await import('node:child_process')).spawnSync(...) / require('child_process').spawnSync(...)
  for (const m of code.matchAll(new RegExp(String.raw`(?:await\s+import|require)\s*\(\s*${FROM}\s*\)\s*\)?\s*\??\.\s*(${NAMES.join('|')})\s*\(`, 'g'))) {
    calls.push({ at: m.index, open: m.index + m[0].length - 1, name: m[1] })
  }
  for (const c of calls) {
    const args = split(code, c.open + 1, close(code, c.open))
    if (!args.slice(1).some((a) => kind(code, bl, a) === 'hide')) report(c.at, c.name, 'thiếu windowsHide: true')
  }
  return { calls: calls.length, issues: issues.sort((a, b) => a.line - b.line) }
}

const lines = (src) => scan(src).issues.map((x) => x.line)

test('bộ quét bắt đúng dòng thiếu windowsHide: true (mẫu dương tính)', () => {
  const src = [
    "import { spawnSync, spawn, execSync, exec as run, execFile } from 'node:child_process'", // 1
    "import cp from 'child_process'", // 2
    "import { promisify } from 'node:util'", // 3
    "spawnSync('git', ['status'])", // 4 không có tuỳ chọn
    "spawn('x', [], { stdio: 'ignore' })", // 5
    "execSync('dir')", // 6
    'run("ls", (e) => {})', // 7 tên đổi qua as
    "cp.execFile('a', [], {})", // 8 import mặc định
    'const opts = load()', // 9
    "spawnSync('a', [], { windowsHide: true, ...opts })", // 10 …opts đứng sau có thể ghi đè
    "spawnSync('a', [], { windowsHide: false })", // 11
    'function f(deps) { const go = deps.spawn ?? spawnSync; return go("a", []) }', // 12 bí danh
    'const p = promisify(execFile); p("a", [])', // 13
    'export const pass = (x) => x({ spawnSync })', // 14 truyền như giá trị
    "const o = { cwd: '/' }; spawnSync('a', [], o)", // 15 biến tuỳ chọn không có windowsHide
    'const s = `${spawnSync("a").stdout}`', // 16 mã thật trong ${…}
    "spawnSync('a', [], {", // 17 nhiều dòng
    "  cwd: '/',", // 18
    '})', // 19
    '// windowsHide-ok:', // 20 miễn trừ thiếu lý do ⇒ vẫn báo
    "spawnSync('a', [])", // 21
    "const o2 = { windowsHide: true }; o2.windowsHide = false; spawnSync('a', [], o2)", // 22 bị sửa lại thành false
  ].join('\n')
  assert.deepEqual(lines(src), [4, 5, 6, 7, 8, 10, 11, 12, 13, 14, 15, 16, 17, 21, 22])
  const why = scan(src).issues.find((x) => x.line === 14).why
  assert.match(why, /truyền như giá trị/)
  const dyn = [
    "async function g() {", // 1
    "  const { spawn: sp } = await import('node:child_process')", // 2
    "  sp('a')", // 3
    "  ;(await import('node:child_process')).spawnSync('a')", // 4
    "}", // 5
    "const c2 = require('child_process')", // 6
    "c2.spawnSync('a')", // 7
    "const { execFile: ef } = c2; ef('a', [])", // 8
    "const f2 = c2.spawn; f2('a', [])", // 9
    "pass(c2.execSync)", // 10
    "const o3 = { cwd: '/' }; if (x) { o3.windowsHide = true } c2.spawnSync('a', [], o3)", // 11 nhánh điều kiện không bảo đảm
    "import { spawnSync as ss } from 'node:child_process'", // 12
    "const fn = ok ? ss : other", // 13 toán tử 3 ngôi không phải key object
  ].join('\n')
  assert.deepEqual(lines(dyn), [3, 4, 7, 8, 9, 10, 11, 13])
})

test('bộ quét không báo oan: có windowsHide: true, comment, chuỗi, regex, hàm không lấy từ child_process (mẫu âm tính)', () => {
  const src = [
    "import { spawnSync, spawn } from 'node:child_process'",
    "spawnSync('a', [], { windowsHide: true })",
    "export const run = (args, opts = {}) => spawnSync('a', args, { encoding: 'utf8', ...opts, windowsHide: true })",
    "const base = { cwd: '/', windowsHide: true }; spawnSync('a', [], base)",
    "const o = { cwd: '/' }; o.windowsHide = true; spawnSync('a', [], o)",
    "const extra = {}; spawnSync('a', [], { windowsHide: true, ...extra })",
    "const i = 1; spawnSync('a', [], { windowsHide: true, ...(i ? {} : { input: 'x' }) })",
    "spawn('a', [], process.platform === 'win32' ? { windowsHide: true } : { windowsHide: true, detached: true })",
    "// spawnSync('git', ['status'])",
    "/* spawn('x') */",
    "const s1 = 'spawnSync(\"a\")'",
    "const s2 = `spawnSync('a') ${'spawn(\"b\")'}`",
    'const re = /spawnSync\\(/g',
    "const n = 4 / 2; const m = n / 2 // spawnSync('a')",
    "const obj = { spawn: (x) => x }; obj.spawn('a')",
    "function f({ env = {}, run = spawnSync } = {}) { return run('a', [], { env, windowsHide: true }) }",
    '// windowsHide-ok: mở app GUI cho user nhìn thấy, ẩn cửa sổ thì app khởi động ẩn',
    "spawn('notepad.exe', [])",
  ].join('\n')
  assert.deepEqual(scan(src).issues, [])
  assert.equal(scan(src).calls, 9, 'vẫn thấy đủ lời gọi thật')
  // Không import từ child_process ⇒ spawn/exec chỉ là tên thường (mock, regex.exec…).
  assert.deepEqual(scan("const spawn = () => 0\nspawn('a')\n/x/.exec('y')\n").issues, [])
  assert.equal(scan("const exec = () => 0\nexec('a')\n").calls, 0)
})

test('bộ tách mã giữ nguyên vị trí và tách đúng chuỗi/template/regex', () => {
  const src = "const a = 'x(' + `y${(1)}{` + /[/(]/.source // z(\nf()"
  const code = mask(src)
  assert.equal(code.length, src.length)
  assert.equal(code.split('\n').length, src.split('\n').length)
  assert.doesNotMatch(code, /[xyz]/)
  assert.match(code, /\$\{\(1\)\}/)
  assert.match(code, /\nf\(\)$/)
})

const walk = (d) => fs.readdirSync(d, { withFileTypes: true })
  .flatMap((e) => (e.isDirectory() ? (e.name === 'node_modules' ? [] : walk(path.join(d, e.name))) : [path.join(d, e.name)]))
const FILES = [path.join(ROOT, 'install.mjs'), path.join(ROOT, 'install.test.mjs'), ...walk(path.join(ROOT, 'hooks')).filter((f) => f.endsWith('.mjs'))]
const rel = (f) => path.relative(ROOT, f).replaceAll('\\', '/')

test('kit: mọi lời gọi tiến trình con có windowsHide: true', () => {
  let calls = 0
  const bad = []
  const broken = []
  for (const f of FILES) {
    const src = fs.readFileSync(f, 'utf8')
    const code = mask(src)
    const cnt = (c) => code.split(c).length - 1
    if (cnt('{') !== cnt('}') || cnt('(') !== cnt(')') || cnt('[') !== cnt(']')) broken.push(rel(f)) // bộ tách hiểu sai chuỗi/regex
    const r = scan(src)
    calls += r.calls
    for (const x of r.issues) bad.push(`${rel(f)}:${x.line} ${x.name} — ${x.why}\n    ${x.text}`)
  }
  assert.deepEqual(broken, [], 'bộ tách mã lệch ngoặc ở các file này — sửa mask() trước khi tin kết quả quét')
  assert.ok(FILES.length > 100 && calls > 200, `quét quá ít (${FILES.length} file, ${calls} lời gọi) — bộ quét hỏng âm thầm?`)
  assert.ok(scan(fs.readFileSync(path.join(ROOT, 'hooks', 'flow-gate.mjs'), 'utf8')).calls >= 5, 'flow-gate.mjs phải thấy ≥ 5 lời gọi')
  assert.deepEqual(bad, [], `Thiếu windowsHide: true (Windows bật cửa sổ terminal lên màn hình user):\n${bad.join('\n')}`)
})

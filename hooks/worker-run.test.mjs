import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { acceptCommands, buildPrompt, parseArgs, parseCodexEvents, run, scopeMatcher } from './worker-run.mjs'
import { readState } from './lib/codex-accounts.mjs'
import { chainSteps } from './lib/models.mjs'

// Không gọi model thật, không đụng ~/.claude: app giả (exec tiêm, hoặc bin giả chạy như tiến trình thật), repo git tạm, sổ chi phí/tài khoản tạm.
const ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'wr-test-'))
after(() => { try { fs.rmSync(ROOT, { recursive: true, force: true, maxRetries: 3 }) } catch { /* Windows còn giữ file ⇒ bỏ qua */ } })
let seq = 0
const mk = (name) => { const d = path.join(ROOT, `${name}-${++seq}`); fs.mkdirSync(d, { recursive: true }); return d }
const GIT_ENV = (() => { const e = { ...process.env }; for (const k of ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE', 'GIT_PREFIX']) delete e[k]; return e })()
const sh = (cwd, ...args) => execFileSync('git', ['-C', cwd, ...args], { encoding: 'utf8', env: GIT_ENV, windowsHide: true }).trim()
const put = (dir, file, text) => { const p = path.join(dir, file); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, text) }
const realp = (p) => fs.realpathSync.native(p)

const BASE_FILES = {
  'note.txt': 'xin chao\n',
  'src/app.txt': 'app\n',
  'ok.mjs': 'process.exit(0)\n',
  'red.mjs': 'console.log("# fail 1"); process.exit(1)\n',
  'envcheck.mjs': 'process.exit(process.env.MY_APP_SECRET || process.env.SUPABASE_SERVICE_ROLE_KEY ? 1 : 0)\n',
  'stray.mjs': "import fs from 'node:fs'\nfs.writeFileSync('stray.txt', 'file do accept sinh ra\\n')\n", // accept sinh file chưa theo dõi, không ai duyệt
}
function mkRepo(name) {
  const repo = mk(name)
  sh(repo, 'init', '-q', '-b', 'main')
  sh(repo, 'config', 'user.email', 'dev@example.test'); sh(repo, 'config', 'user.name', 'dev'); sh(repo, 'config', 'commit.gpgsign', 'false'); sh(repo, 'config', 'core.autocrlf', 'false')
  for (const [f, c] of Object.entries(BASE_FILES)) put(repo, f, c)
  sh(repo, 'add', '-A'); sh(repo, 'commit', '-q', '-m', 'base')
  return repo
}
function mkWt(repo) {
  const wt = path.join(path.dirname(repo), `${path.basename(repo)}-wt`)
  sh(repo, 'worktree', 'add', '-q', '-b', `lane-${++seq}`, wt)
  return wt
}
function mkBrief({ outcome = 'Đổi chữ trong note.txt', scope = 'note.txt', accept = '`node ok.mjs`', extra = '' } = {}) {
  const f = path.join(mk('brief'), 'brief.md')
  fs.writeFileSync(f, [`outcome=${outcome}`, scope ? `scope=${scope}` : '', 'constraints=không đụng file khác', accept === null ? '' : `accept=${accept}`, extra].filter(Boolean).join('\n') + '\n')
  return f
}

// exec giả: lần gọi thứ n làm theo plan[n] (hết thì lặp phần tử cuối): ghi file vào cwd, trả stdout/stderr/status. Ghi lại { file, args, cwd, env, input }.
function fakeExec(plan) {
  const calls = []
  const fn = async (file, args, opts) => {
    const s = plan[Math.min(calls.length, plan.length - 1)]
    calls.push({ file, args, cwd: opts.cwd, env: opts.env, input: opts.input })
    for (const [f, c] of Object.entries(s.edit ?? {})) put(opts.cwd, f, c)
    if (s.inspect) s.inspect(args, opts)
    return { status: s.status ?? 0, stdout: s.stdout ?? '', stderr: s.stderr ?? '', timedOut: s.timedOut ?? false, error: s.error ?? null }
  }
  fn.calls = calls
  return fn
}
const ev = (o) => JSON.stringify(o)
const codexJson = (text, { thread = 'thr-1', tokens = [100, 20] } = {}) => [
  ev({ type: 'thread.started', thread_id: thread }),
  ev({ type: 'item.completed', item: { id: 'i0', type: 'error', message: 'Codex is ignoring 1 unrecognized configuration setting.' } }), // cảnh báo cấu hình, không phải lỗi lượt
  ev({ type: 'turn.started' }),
  ev({ type: 'item.completed', item: { id: 'i1', type: 'agent_message', text } }),
  ev({ type: 'turn.completed', usage: { input_tokens: tokens[0], cached_input_tokens: 0, output_tokens: tokens[1] } }),
].join('\n')
const GOOD = 'Đã sửa xong.\nreturn=done; paths=note.txt; checks=đọc lại file; shared=không; decided=không; unchecked=không; blocker=; stop'
const QUOTA_JSON = [ev({ type: 'thread.started', thread_id: 'thr-q' }), ev({ type: 'error', message: "You've hit your usage limit. Try again in 2 hours." }),
  ev({ type: 'turn.failed', error: { message: "You've hit your usage limit. Try again in 2 hours." } })].join('\n')

const homeA = path.join(ROOT, 'codex-a')
const homeB = path.join(ROOT, 'codex-b')
const codexStep = (over = {}) => ({ bac: 0, host: 'codex', line: 'luna', effort: 'high', model: 'gpt-6-luna', homes: [homeA, homeB], runner: 'codex', ready: true, source: 'catalog', warnings: [], ...over })
const claudeStep = (over = {}) => ({ bac: 2, host: 'claude', line: 'haiku', effort: 'high', model: 'haiku', runner: 'claude', claudeAgent: 'coder-mini', ready: true, source: 'alias', warnings: [], ...over })
const costRows = (file) => (fs.existsSync(file) ? fs.readFileSync(file, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)) : [])

// Dựng repo + worktree + brief, chạy worker-run với app giả, trả mọi thứ để so.
async function scenario({ role = 'coder-mini', plan = [{ stdout: codexJson(GOOD), edit: { 'note.txt': 'xin chao the gioi\n' } }], steps = [codexStep()], brief = {}, wtPick, bac, deps: extra = {}, setup } = {}) {
  const repo = mkRepo('repo')
  const wt = mkWt(repo)
  setup?.({ repo, wt })
  const b = mkBrief(typeof brief === 'function' ? brief({ repo, wt }) : brief)
  const exec = fakeExec(plan)
  const out = [], err = []
  const dir = mk('ctx')
  const deps = {
    io: { out: (s) => out.push(s), err: (s) => err.push(s) }, check: async () => ({ ready: true }), exec, chain: () => steps, resolveBin: (n) => n,
    costFile: path.join(dir, 'chi-phi.jsonl'), accounts: { file: path.join(dir, 'state.json'), home: dir }, env: { ...process.env }, ...extra,
  }
  const target = wtPick ? wtPick({ repo, wt }) : wt
  const pre = sh(wt, 'rev-parse', 'HEAD')
  const code = await run(['--vai', role, '--wt', target, '--brief', b, '--repo', repo, ...(bac === undefined ? [] : ['--bac', String(bac)])], deps)
  return { code, exec, calls: exec.calls, out: out.join('\n'), err: err.join('\n'), repo, wt, pre, brief: b, cost: costRows(deps.costFile), stateFile: deps.accounts.file, dir }
}
const headOf = (wt) => sh(wt, 'rev-parse', 'HEAD')
const dirtyOf = (wt) => sh(wt, 'status', '--porcelain')

// ---------- đọc đối số, brief, đầu ra ----------

test('parseArgs: ba khoá bắt buộc, --bac/--timeout phải là số, đối số lạ bị từ chối', () => {
  assert.deepEqual(parseArgs(['--vai', 'coder', '--wt', 'w', '--brief', 'b.md']), { bac: 0, timeout: 2400, vai: 'coder', wt: 'w', brief: 'b.md' })
  const o = parseArgs(['--vai', 'coder', '--wt', 'w', '--brief', 'b', '--bac', '2', '--timeout', '60', '--repo', 'r'])
  assert.deepEqual([o.bac, o.timeout, o.repo], [2, 60, 'r'])
  assert.throws(() => parseArgs(['--vai', 'coder', '--wt', 'w']), /thiếu --brief/)
  assert.throws(() => parseArgs(['--vai', 'coder', '--wt', 'w', '--brief', 'b', '--bac', 'x']), /--bac/)
  assert.throws(() => parseArgs(['--vai', 'coder', '--wt', 'w', '--brief', 'b', '--force', '1']), /lạ/)
  assert.throws(() => parseArgs(['--vai']), /lạ|thiếu/)
})

test('scopeMatcher: file chính xác, glob **, thư mục (có hoặc không dấu /) khớp mọi thứ bên dưới, không khớp tên gần giống', () => {
  const inside = scopeMatcher(['hooks/worker-run.mjs', 'skills/flow-plan/**', 'docs/', 'hooks/lib', '*.md'])
  for (const f of ['hooks/worker-run.mjs', 'skills/flow-plan/a/b.md', 'docs/x/y.txt', 'hooks/lib/a.mjs', 'README.md']) assert.ok(inside(f), f)
  for (const f of ['hooks/worker-run.mjs.bak', 'skills/flow-plan2/a.md', 'hooks/libx/a.mjs', 'src/README.md', 'other.txt']) assert.ok(!inside(f), f)
})

test('acceptCommands: lấy đoạn trong dấu huyền (chữ sau là lời), nhiều đoạn chạy lần lượt, không dấu huyền thì cả dòng, không có thì rỗng', () => {
  assert.deepEqual(acceptCommands('outcome=x\naccept=`node --test hooks/a.test.mjs` xanh; lượt thật exit 0\nplan=P'), ['node --test hooks/a.test.mjs'])
  assert.deepEqual(acceptCommands('accept=`npm run lint` rồi `npm test`'), ['npm run lint', 'npm test'])
  assert.deepEqual(acceptCommands('accept=node ok.mjs'), ['node ok.mjs'])
  assert.deepEqual(acceptCommands('outcome=x\nscope=y'), [])
  assert.deepEqual(acceptCommands('accept=-'), [])
})

test('parseCodexEvents: thread id, câu trả lời cuối, cộng token mọi lượt; item "error" (cảnh báo cấu hình) KHÔNG phải lỗi, sự kiện error/turn.failed mới là lỗi', () => {
  const p = parseCodexEvents(`${codexJson('một', { tokens: [10, 2] })}\n${ev({ type: 'item.completed', item: { type: 'agent_message', text: 'hai' } })}\n${ev({ type: 'turn.completed', usage: { input_tokens: 5, output_tokens: 1 } })}`)
  assert.deepEqual([p.threadId, p.text, p.tokens, p.errors, p.json], ['thr-1', 'hai', 18, [], true])
  const q = parseCodexEvents(QUOTA_JSON)
  assert.equal(q.errors.length, 2)
  assert.match(q.errors[0], /usage limit/)
  assert.deepEqual([parseCodexEvents('chữ thường\nkhông phải json').json, parseCodexEvents(undefined).text], [false, null])
})

test('buildPrompt: vai viết dặn không commit/không chạy test + nêu biên nhận 3 mục; vai chỉ đọc dặn không sửa; test-runner chỉ cần return=green|red|blocked', () => {
  const w = buildPrompt({ brief: 'outcome=x', vai: 'coder-mini', writes: true, wantReceipt: true, need3: true })
  assert.match(w, /^outcome=x/)
  assert.match(w, /KHÔNG commit, KHÔNG cần chạy test/)
  assert.match(w, /shared=.*decided=.*unchecked=/)
  assert.match(w, /dòng CUỐI CÙNG.*không viết gì sau nó.*không bọc/s, 'biên nhận phải là dòng cuối, không nằm trong khối mã/trích dẫn')
  const r = buildPrompt({ brief: 'q', vai: 'planner', writes: false, wantReceipt: false, need3: false })
  assert.match(r, /Chỉ đọc: không sửa/)
  assert.doesNotMatch(r, /return=/)
  assert.match(buildPrompt({ brief: 'q', vai: 'test-runner', writes: false, wantReceipt: true, need3: false }), /return=green\|red\|blocked; stop/)
})

// ---------- từ chối trước khi gọi app ----------

test('vai viết code: từ chối thư mục chính, worktree của repo khác, thư mục con của worktree, worktree chưa sạch, brief thiếu scope — không gọi app nào', async () => {
  const cases = [
    ['thư mục chính', { wtPick: ({ repo }) => repo }, /thư mục chính/],
    ['thư mục con', { wtPick: ({ wt }) => path.join(wt, 'src') }, /thư mục gốc của worktree/],
    ['chưa sạch', { setup: ({ wt }) => put(wt, 'rac.txt', 'x') }, /chưa sạch/],
    ['thiếu scope', { brief: { scope: '' } }, /thiếu scope=/],
    ['không phải git', { wtPick: () => mk('plain') }, /không phải thư mục git/],
  ]
  for (const [name, over, re] of cases) {
    const r = await scenario(over)
    assert.equal(r.code, 1, name)
    assert.match(r.err, /TỪ CHỐI/, name)
    assert.match(r.err, re, name)
    assert.equal(r.calls.length, 0, `${name}: không được gọi app`)
    assert.equal(r.cost.length, 0, name)
  }
  // worktree của repo KHÁC: --repo trỏ repo A, --wt là worktree của repo B
  const a = mkRepo('repoA'), b = mkRepo('repoB'), wtB = mkWt(b)
  const exec = fakeExec([{ stdout: codexJson(GOOD) }])
  const err = []
  const code = await run(['--vai', 'coder-mini', '--wt', wtB, '--brief', mkBrief(), '--repo', a], { io: { out: () => {}, err: (s) => err.push(s) }, exec, check: async () => ({ ready: true }), chain: () => [codexStep()], costFile: path.join(mk('c'), 'x.jsonl') })
  assert.equal(code, 1)
  assert.match(err.join('\n'), /repo khác/)
  assert.equal(exec.calls.length, 0)
})

test('vai viết code: --wt có file nhạy cảm bị .gitignore hoặc chưa theo dõi (.env, .env.local ở thư mục con, *.pem) ⇒ từ chối trước khi gọi app; .env.example thì không', async () => {
  const ignored = (files) => ({ wt }) => { put(wt, '.gitignore', '.env*\n*.pem\n!.env.example\n'); sh(wt, 'add', '-A'); sh(wt, 'commit', '-q', '-m', 'ignore'); for (const f of files) put(wt, f, 'A=1\n') }
  for (const [name, files, re] of [
    ['.env bị ignore', ['.env'], /\.env\b/],
    ['.env.local ở thư mục con bị ignore', ['apps/web/.env.local'], /apps\/web\/\.env\.local/],
    ['khoá .pem bị ignore', ['certs/server.pem'], /server\.pem/],
  ]) {
    const r = await scenario({ setup: ignored(files) })
    assert.equal(r.code, 1, `${name}: ${r.err}`)
    assert.match(r.err, /TỪ CHỐI.*nhạy cảm/, name)
    assert.match(r.err, re, name)
    assert.equal(r.calls.length, 0, `${name}: không được gọi app`)
  }
  const untracked = await scenario({ setup: ({ wt }) => put(wt, '.env', 'A=1\n') })
  assert.equal(untracked.code, 1)
  assert.match(untracked.err, /TỪ CHỐI.*nhạy cảm.*\.env/, 'file chưa theo dõi: báo đúng lý do nhạy cảm, không chỉ "chưa sạch"')
  assert.equal(untracked.calls.length, 0)
  const example = await scenario({ setup: ({ wt }) => { put(wt, '.gitignore', '.env*\n!.env.example\n'); put(wt, '.env.example', 'A=\n'); sh(wt, 'add', '-A'); sh(wt, 'commit', '-q', '-m', 'ví dụ') } })
  assert.equal(example.code, 0, example.err)
})

test('vai viết code: dữ liệu riêng bị ignore/chưa theo dõi (.mcp.json, Note/, *.db, glob private trong .claude/flow.json) cũng bị từ chối trước khi gọi app', async () => {
  const setup = (files, extra = {}) => ({ wt }) => {
    for (const [f, c] of Object.entries({ '.gitignore': '.mcp.json\nNote/\n*.db\nsecret-docs/\n', ...extra })) put(wt, f, c)
    sh(wt, 'add', '-A'); sh(wt, 'commit', '-q', '-m', 'ignore')
    for (const f of files) put(wt, f, 'x\n')
  }
  for (const [name, files, extra, re] of [
    ['.mcp.json', ['.mcp.json'], {}, /\.mcp\.json/],
    ['Note/', ['Note/ghi-chu.md'], {}, /Note\/ghi-chu\.md/],
    ['*.db', ['dev/local.db'], {}, /local\.db/],
    ['glob private của dự án', ['secret-docs/a.md'], { '.claude/flow.json': JSON.stringify({ private: ['secret-docs/**'] }) }, /secret-docs\/a\.md/],
  ]) {
    const r = await scenario({ setup: setup(files, extra) })
    assert.equal(r.code, 1, `${name}: ${r.err}`)
    assert.match(r.err, /TỪ CHỐI.*nhạy cảm/, name)
    assert.match(r.err, re, name)
    assert.equal(r.calls.length, 0, `${name}: không được gọi app`)
  }
  const broken = await scenario({ setup: setup([], { '.claude/flow.json': '{hỏng' }) })
  assert.equal(broken.code, 1)
  assert.match(broken.err, /TỪ CHỐI.*flow\.json/, 'không đọc được glob riêng của dự án ⇒ không biết gì là riêng ⇒ từ chối')
  assert.equal(broken.calls.length, 0)
})

test('quét prompt cuối trước khi gửi: brief còn khoá ⇒ KHÔNG GỬI, exit 1, không in khoá, không gọi app, kể cả vai chỉ đọc; brief là file nhạy cảm (.env…) cũng bị từ chối', async () => {
  const fakeKey = ['ghp', '_', 'b'.repeat(40)].join('') // ghép lúc chạy: chuỗi giả, tránh máy quét khoá
  for (const opts of [{}, { role: 'researcher', steps: [codexStep({ line: 'sol', model: 'gpt-6.1-sol', effort: 'medium' })], wtPick: ({ repo }) => repo }]) {
    const r = await scenario({ ...opts, brief: { extra: `ghi chú\ntoken=${fakeKey}` } })
    assert.equal(r.code, 1, r.err + r.out)
    assert.match(r.err, /KHÔNG GỬI/)
    assert.match(r.err, /dòng \d+ \(github\)/)
    assert.doesNotMatch(r.err + r.out, new RegExp(fakeKey.slice(0, 12)), 'không in lại khoá')
    assert.equal(r.calls.length, 0)
    assert.equal(r.cost.length, 0)
  }
  const repo = mkRepo('repo'), wt = mkWt(repo), err = []
  const secretBrief = path.join(mk('brief'), '.env.local')
  fs.writeFileSync(secretBrief, 'outcome=x\nscope=note.txt\naccept=`node ok.mjs`\n')
  const exec = fakeExec([{ stdout: codexJson(GOOD) }])
  const code = await run(['--vai', 'coder-mini', '--wt', wt, '--brief', secretBrief, '--repo', repo], { io: { out: () => {}, err: (s) => err.push(s) }, exec, check: async () => ({ ready: true }), chain: () => [codexStep()], costFile: path.join(mk('c'), 'x.jsonl') })
  assert.equal(code, 1)
  assert.match(err.join('\n'), /KHÔNG GỬI.*brief/)
  assert.equal(exec.calls.length, 0)
})

test('worker viết lại lịch sử (amend: HEAD không còn kế thừa mốc trước lượt) ⇒ exit 6 "lịch sử bị viết lại", không commit; accept viết lại lịch sử cũng vậy', async () => {
  const exec = async (file, args, opts) => {
    put(opts.cwd, 'note.txt', 'sửa\n')
    sh(opts.cwd, 'add', '-A'); sh(opts.cwd, 'commit', '-q', '--amend', '-m', 'viết lại')
    return { status: 0, stdout: codexJson(GOOD), stderr: '', timedOut: false, error: null }
  }
  const r = await scenario({ deps: { exec } })
  assert.equal(r.code, 6, r.err + r.out)
  assert.match(r.err, /lịch sử bị viết lại/)
  assert.notEqual(headOf(r.wt), r.pre)
  assert.equal(r.cost[0].result, 'ngoai-pham-vi')
  // accept (code của worker) tự amend sau khi phạm vi đã qua lần một
  const amend = 'import { execFileSync } from \'node:child_process\'\nexecFileSync(\'git\', [\'-c\', \'user.name=a\', \'-c\', \'user.email=a@a\', \'commit\', \'-q\', \'--allow-empty\', \'--amend\', \'-m\', \'x\'], { windowsHide: true })\n'
  const late = await scenario({ setup: ({ wt }) => { put(wt, 'amend.mjs', amend); sh(wt, 'add', '-A'); sh(wt, 'commit', '-q', '-m', 'amend.mjs') }, brief: { accept: '`node amend.mjs`' } })
  assert.equal(late.code, 6, late.err + late.out)
  assert.match(late.err, /lịch sử bị viết lại/)
})

test('plan= trỏ qua bí danh (junction/symlink vào worktree): PLAN gốc vẫn được bảo vệ bằng đường dẫn thật', async () => {
  let alias = null
  const tamper = '| lane | files | depends_on |\n|---|---|---|\n| B | note.txt, PLAN.md | - |\n'
  const r = await scenario({
    setup: ({ wt }) => { put(wt, 'PLAN.md', '| lane | files | depends_on |\n|---|---|---|\n| B | note.txt | - |\n'); sh(wt, 'add', '-A'); sh(wt, 'commit', '-q', '-m', 'plan'); alias = `${wt}-alias`; try { fs.symlinkSync(wt, alias, 'junction') } catch { alias = null } },
    brief: ({ wt }) => ({ scope: '', extra: `plan=${path.join(alias ?? wt, 'PLAN.md')} lane=B base=main` }),
    plan: [{ stdout: codexJson(GOOD), edit: { 'note.txt': 'a\n', 'PLAN.md': tamper } }],
  })
  assert.equal(r.code, 6, `${alias ? 'qua bí danh' : 'không tạo được liên kết, thử đường dẫn thẳng'}: ${r.err}${r.out}`)
  assert.match(r.err, /PLAN\.md/)
  assert.equal(headOf(r.wt), r.pre, 'không commit')
})

test('vai không có / brief không đọc được / --bac quá lớn ⇒ exit 1, không gọi app', async () => {
  const none = await scenario({ role: 'khong-co-vai' })
  assert.equal(none.code, 1); assert.match(none.err, /không có vai/)
  const far = await scenario({ bac: 9 })
  assert.equal(far.code, 1); assert.match(far.err, /không có bậc nào từ 9/)
  const out = []
  const code = await run(['--vai', 'coder-mini', '--wt', ROOT, '--brief', path.join(ROOT, 'khong-co.md')], { io: { out: () => {}, err: (s) => out.push(s) } })
  assert.equal(code, 1); assert.match(out.join(''), /không đọc được brief/)
})

// ---------- đường chính: Codex viết, tự accept, tự commit ----------

test('Codex viết trong worktree: đúng model/mức/sandbox, prompt qua stdin dặn không commit, accept xanh ⇒ tự commit, exit 0, một dòng chi phí đủ số', async () => {
  const r = await scenario()
  assert.equal(r.code, 0, r.err + r.out)
  assert.equal(r.calls.length, 1)
  const c = r.calls[0]
  assert.equal(realp(c.cwd), realp(r.wt))
  assert.deepEqual(c.args.slice(0, 5), ['exec', '-m', 'gpt-6-luna', '-c', 'model_reasoning_effort=high'])
  for (const x of ['--json', '--sandbox', 'workspace-write', '--skip-git-repo-check']) assert.ok(c.args.includes(x), x)
  assert.equal(c.args.at(-1), '-', 'prompt đi qua stdin')
  assert.match(c.input, /outcome=Đổi chữ trong note\.txt/)
  assert.match(c.input, /KHÔNG commit, KHÔNG cần chạy test/)
  assert.equal(c.env.CODEX_HOME, homeA, 'tài khoản đầu')
  assert.equal(fs.readFileSync(path.join(r.wt, 'note.txt'), 'utf8'), 'xin chao the gioi\n')
  assert.notEqual(headOf(r.wt), r.pre, 'worker-run đã commit')
  assert.equal(dirtyOf(r.wt), '', 'sau commit worktree sạch')
  assert.equal(sh(r.wt, 'log', '-1', '--format=%s'), 'coder-mini: Đổi chữ trong note.txt')
  assert.equal(sh(r.wt, 'show', '--name-only', '--format=', 'HEAD'), 'note.txt')
  assert.match(r.out, /return=done; paths=note\.txt/)
  assert.match(r.out, /phạm vi sạch \(1 file\)/)
  assert.match(r.out, /accept xanh `node ok\.mjs` exit 0/)
  assert.match(r.out, /commit [0-9a-f]{7,}/)
  assert.equal(r.cost.length, 1)
  const row = r.cost[0]
  assert.deepEqual([row.role, row.host, row.model, row.effort, row.bac, row.tokens, row.result, row.dat], ['coder-mini', 'codex', 'gpt-6-luna', 'high', 0, 120, 'done', null])
  assert.equal(row.project, path.basename(r.repo))
  assert.ok(Number.isFinite(row.secs))
  assert.match(r.out, new RegExp(`chi-phi=${row.id}`), 'in id để chi-phi.mjs dat')
})

test('Codex không đổi file nào mà báo done ⇒ vẫn exit 0 nhưng không commit, nói rõ', async () => {
  const r = await scenario({ plan: [{ stdout: codexJson(GOOD) }] })
  assert.equal(r.code, 0)
  assert.equal(headOf(r.wt), r.pre)
  assert.match(r.out, /không đổi file nào/)
})

test('brief không có accept= ⇒ nhận bài nhưng KHÔNG commit và nói rõ chưa kiểm', async () => {
  const r = await scenario({ brief: { accept: null } })
  assert.equal(r.code, 0)
  assert.equal(headOf(r.wt), r.pre)
  assert.match(r.out, /không có accept=.*KHÔNG commit/)
  assert.match(dirtyOf(r.wt), /note\.txt/)
})

test('accept đỏ ⇒ exit 8, không commit, in dòng lỗi của accept', async () => {
  const r = await scenario({ brief: { accept: '`node red.mjs`' } })
  assert.equal(r.code, 8)
  assert.equal(headOf(r.wt), r.pre)
  assert.match(r.err, /accept ĐỎ `node red\.mjs`.*exit 1.*# fail 1/)
  assert.match(r.err, /--bac|Hết bậc/)
  assert.equal(r.cost[0].result, 'accept-do')
})

// ---------- phạm vi ----------

test('file ngoài scope= (sửa hoặc tạo mới) ⇒ exit 6, liệt kê, không commit, không chạy accept', async () => {
  const r = await scenario({ plan: [{ stdout: codexJson(GOOD), edit: { 'note.txt': 'a\n', 'src/app.txt': 'đổi\n', 'moi/file.txt': 'x\n' } }], brief: { accept: '`node red.mjs`' } })
  assert.equal(r.code, 6)
  assert.match(r.err, /2\/3 file NGOÀI phạm vi/)
  assert.match(r.err, /src\/app\.txt/); assert.match(r.err, /moi\/file\.txt/)
  assert.doesNotMatch(r.err, /accept ĐỎ/, 'phạm vi chặn trước accept')
  assert.ok(r.err.includes(`reset --hard ${r.pre} && git -C`), 'đưa lệnh dọn đúng mốc trước lượt (worker-run không tự xoá việc của worker)')
  assert.match(dirtyOf(r.wt), /note\.txt/, 'hiện trường còn nguyên')
  assert.equal(headOf(r.wt), r.pre)
  assert.equal(r.cost[0].result, 'ngoai-pham-vi')
})

test('worker tự commit ra ngoài scope vẫn bị bắt (so pre..HEAD, không chỉ file chưa commit)', async () => {
  const repo = mkRepo('repo'), wt = mkWt(repo), out = [], err = []
  const exec = async (file, args, opts) => {
    put(opts.cwd, 'src/app.txt', 'lén\n')
    sh(opts.cwd, 'add', '-A'); sh(opts.cwd, 'commit', '-q', '-m', 'worker tự commit')
    return { status: 0, stdout: codexJson(GOOD), stderr: '', timedOut: false, error: null }
  }
  const code = await run(['--vai', 'coder-mini', '--wt', wt, '--brief', mkBrief(), '--repo', repo], {
    io: { out: (s) => out.push(s), err: (s) => err.push(s) }, exec, check: async () => ({ ready: true }), chain: () => [codexStep()], costFile: path.join(mk('c'), 'x.jsonl'),
    accounts: { file: path.join(mk('a'), 's.json') },
  })
  assert.equal(code, 6)
  assert.match(err.join('\n'), /src\/app\.txt/)
})

test('plan=+lane=: kiểm bằng lane-check audit; trong làn ⇒ nhận, ngoài làn ⇒ exit 6; plan/lane đọc không được ⇒ từ chối TRƯỚC khi gọi app', async () => {
  const planFile = path.join(mk('plan'), 'PLAN.md')
  fs.writeFileSync(planFile, '| lane | files | depends_on |\n|---|---|---|\n| B | note.txt | - |\n')
  const extra = `plan=${planFile} lane=B base=main`
  const ok = await scenario({ brief: { scope: '', extra } })
  assert.equal(ok.code, 0, ok.err)
  assert.notEqual(headOf(ok.wt), ok.pre)
  const bad = await scenario({ brief: { scope: '', extra }, plan: [{ stdout: codexJson(GOOD), edit: { 'note.txt': 'a\n', 'src/app.txt': 'x\n' } }] })
  assert.equal(bad.code, 6)
  assert.match(bad.err, /src\/app\.txt/)
  assert.equal(headOf(bad.wt), bad.pre)
  const noLane = await scenario({ brief: { scope: '', extra: `plan=${planFile} lane=Z` } })
  assert.equal(noLane.code, 1)
  assert.match(noLane.err, /TỪ CHỐI.*plan=\/lane=/)
  assert.equal(noLane.calls.length, 0)
})

test('accept sinh file ngoài phạm vi ⇒ kiểm phạm vi LẠI sau accept: exit 6, liệt kê file đó, KHÔNG commit', async () => {
  const r = await scenario({ brief: { accept: '`node stray.mjs`' } })
  assert.equal(r.code, 6, r.err + r.out)
  assert.match(r.err, /sau accept/)
  assert.match(r.err, /1\/2 file NGOÀI phạm vi.*stray\.txt/)
  assert.equal(headOf(r.wt), r.pre, 'không commit')
  assert.ok(fs.existsSync(path.join(r.wt, 'stray.txt')), 'hiện trường còn nguyên')
  assert.ok(r.err.includes(`reset --hard ${r.pre}`), 'đưa lệnh dọn đúng mốc')
  assert.equal(r.cost[0].result, 'ngoai-pham-vi')
  assert.doesNotMatch(r.out, /commit [0-9a-f]{7}/)
})

test('accept xanh, file chỉ nằm trong phạm vi ⇒ commit đúng các path đã duyệt và không gì khác (worktree sạch sau commit)', async () => {
  const r = await scenario({ plan: [{ stdout: codexJson(GOOD), edit: { 'note.txt': 'a\n', 'src/app.txt': 'b\n' } }], brief: { scope: 'note.txt src/app.txt' } })
  assert.equal(r.code, 0, r.err)
  assert.deepEqual(sh(r.wt, 'show', '--name-only', '--format=', 'HEAD').split('\n').sort(), ['note.txt', 'src/app.txt'])
  assert.equal(dirtyOf(r.wt), '')
})

test('plan=+lane=: PLAN.md nằm trong worktree mà worker sửa ô files để nới phạm vi ⇒ audit bằng bản chép trước lượt: exit 6, PLAN bị sửa và file lấn đều bị báo', async () => {
  const tamper = '| lane | files | depends_on |\n|---|---|---|\n| B | note.txt, src/app.txt, PLAN.md | - |\n'
  const r = await scenario({
    setup: ({ wt }) => { put(wt, 'PLAN.md', '| lane | files | depends_on |\n|---|---|---|\n| B | note.txt | - |\n'); sh(wt, 'add', '-A'); sh(wt, 'commit', '-q', '-m', 'plan') },
    brief: ({ wt }) => ({ scope: '', extra: `plan=${path.join(wt, 'PLAN.md')} lane=B base=main` }),
    plan: [{ stdout: codexJson(GOOD), edit: { 'note.txt': 'a\n', 'PLAN.md': tamper, 'src/app.txt': 'lấn\n' } }],
  })
  assert.equal(r.code, 6, r.err + r.out)
  assert.match(r.err, /src\/app\.txt/)
  assert.match(r.err, /PLAN\.md/)
  assert.equal(headOf(r.wt), r.pre, 'không commit')
  assert.equal(r.cost[0].result, 'ngoai-pham-vi')
})

test('plan=+lane=: accept sinh file ngoài làn ⇒ cũng exit 6 sau accept; PLAN không bị đụng ⇒ commit bình thường', async () => {
  const setup = ({ wt }) => { put(wt, 'PLAN.md', '| lane | files | depends_on |\n|---|---|---|\n| B | note.txt | - |\n'); sh(wt, 'add', '-A'); sh(wt, 'commit', '-q', '-m', 'plan') }
  const brief = (accept) => ({ wt }) => ({ scope: '', accept, extra: `plan=${path.join(wt, 'PLAN.md')} lane=B base=main` })
  const stray = await scenario({ setup, brief: brief('`node stray.mjs`') })
  assert.equal(stray.code, 6, stray.err + stray.out)
  assert.match(stray.err, /stray\.txt/)
  assert.equal(headOf(stray.wt), stray.pre)
  const ok = await scenario({ setup, brief: brief('`node ok.mjs`') })
  assert.equal(ok.code, 0, ok.err)
  assert.equal(sh(ok.wt, 'show', '--name-only', '--format=', 'HEAD'), 'note.txt')
})

// ---------- hết lượt, làm dở, xoay tài khoản ----------

test('hết lượt SAU KHI đã sửa file ⇒ exit 7 làm dở, KHÔNG xoay sang tài khoản khác, liệt kê file, tài khoản vẫn bị ghi hết lượt', async () => {
  const r = await scenario({ plan: [{ status: 1, stdout: QUOTA_JSON, edit: { 'note.txt': 'dở dang\n' } }, { stdout: codexJson(GOOD), edit: { 'note.txt': 'tài khoản 2\n' } }] })
  assert.equal(r.code, 7)
  assert.equal(r.calls.length, 1, 'không chạy lại ở tài khoản 2')
  assert.match(r.err, /DỞ \(hết lượt\).*note\.txt/)
  assert.match(r.err, /KHÔNG tự chạy lại/)
  assert.ok(r.err.includes(`reset --hard ${r.pre}`))
  assert.equal(fs.readFileSync(path.join(r.wt, 'note.txt'), 'utf8'), 'dở dang\n', 'giữ nguyên hiện trường')
  assert.equal(headOf(r.wt), r.pre)
  const st = readState(r.stateFile)
  assert.equal(Object.keys(st).length, 1, 'tài khoản 1 ghi hết lượt dù lượt này coi như "xong"')
  assert.ok(Object.values(st)[0].until > Date.now())
  assert.equal(r.cost[0].result, 'lam-do')
})

test('hết giờ giữa chừng: đã đổi file ⇒ exit 7; chưa đổi gì ⇒ exit 1 báo lỗi (không tự leo bậc)', async () => {
  const dirty = await scenario({ plan: [{ status: null, timedOut: true, edit: { 'note.txt': 'dở\n' } }] })
  assert.equal(dirty.code, 7); assert.match(dirty.err, /hết giờ/)
  const clean = await scenario({ plan: [{ status: null, timedOut: true }], steps: [codexStep(), codexStep({ bac: 1, effort: 'xhigh' })] })
  assert.equal(clean.code, 1); assert.match(clean.err, /hết giờ/); assert.match(clean.err, /Bậc kế: --bac 1/)
  assert.equal(clean.calls.length, 1)
})

test('hết lượt khi CHƯA sửa gì ⇒ sang tài khoản kế (CODEX_HOME đổi), chạy lại ở đó; tài khoản đầu bị ghi hết lượt', async () => {
  const r = await scenario({ plan: [{ status: 1, stderr: "ERROR: You've hit your usage limit. Try again in 3 hours.", stdout: '' }, { stdout: codexJson(GOOD), edit: { 'note.txt': 'ok\n' } }] })
  assert.equal(r.code, 0, r.err)
  assert.deepEqual(r.calls.map((c) => c.env.CODEX_HOME), [homeA, homeB])
  assert.match(r.err, /tài khoản 1 hết lượt|codex-a/i)
  assert.equal(Object.keys(readState(r.stateFile)).length, 1)
})

test('hết lượt ở MỌI tài khoản, chưa sửa gì ⇒ ghi het-luot rồi sang bậc kế (Claude ⇒ exit 4)', async () => {
  const r = await scenario({ plan: [{ status: 1, stdout: QUOTA_JSON }], steps: [codexStep(), claudeStep({ bac: 1 })] })
  assert.equal(r.code, 4)
  assert.equal(r.calls.length, 2, 'thử cả hai tài khoản rồi thôi')
  assert.match(r.out, /^CLAUDE subagent_type=coder-mini model=haiku effort=high$/m)
  assert.deepEqual(r.cost.map((x) => x.result), ['het-luot', 'chuyen-claude'])
})

test('mọi tài khoản đã bị ghi hết lượt từ trước ⇒ bỏ qua bậc (không gọi app), ghi het-luot', async () => {
  const dir = mk('spent')
  const stateFile = path.join(dir, 'state.json')
  fs.writeFileSync(stateFile, JSON.stringify(Object.fromEntries([homeA, homeB].map((h) => [process.platform === 'win32' ? path.resolve(h).toLowerCase() : path.resolve(h), { until: Date.now() + 3_600_000 }]))))
  const r2 = await scenario({ plan: [{ stdout: codexJson(GOOD) }], steps: [codexStep(), claudeStep({ bac: 1 })], deps: { accounts: { file: stateFile, home: dir } } })
  assert.equal(r2.code, 4)
  assert.equal(r2.calls.length, 0)
  assert.match(r2.err, /mọi tài khoản Codex có model này đang hết lượt/)
  assert.equal(r2.cost[0].result, 'het-luot')
})

// ---------- biên nhận ----------

test('biên nhận thiếu mục ⇒ hỏi lại MỘT lần bằng `exec resume <thread_id>` ở CÙNG tài khoản; đủ rồi thì nhận', async () => {
  const thieu = 'Xong.\nreturn=done; paths=note.txt; checks=đọc lại; shared=không; decided=không; stop'
  const r = await scenario({ plan: [{ stdout: codexJson(thieu, { thread: 'thr-ask' }), edit: { 'note.txt': 'x\n' } }, { stdout: codexJson(GOOD, { thread: 'thr-ask', tokens: [50, 5] }) }] })
  assert.equal(r.code, 0, r.err)
  assert.equal(r.calls.length, 2)
  const ask = r.calls[1]
  assert.equal(ask.args[0], 'exec')
  assert.ok(ask.args.includes('resume'), 'dùng resume')
  assert.ok(ask.args.includes('thr-ask'), 'theo thread id, không --last')
  assert.ok(!ask.args.includes('--last'))
  assert.ok(ask.args.includes('sandbox_mode=workspace-write'))
  assert.equal(ask.env.CODEX_HOME, r.calls[0].env.CODEX_HOME, 'cùng tài khoản')
  assert.match(ask.input, /thiếu mục unchecked/)
  assert.equal(r.cost[0].tokens, 120 + 55, 'cộng cả lượt hỏi lại')
  assert.match(r.out, /unchecked=không/)
})

test('biên nhận vẫn thiếu sau lần hỏi lại duy nhất ⇒ exit 5, đúng 2 lượt gọi', async () => {
  const thieu = 'Xong.\nreturn=done; paths=note.txt; checks=đọc lại; stop'
  const r = await scenario({ plan: [{ stdout: codexJson(thieu), edit: { 'note.txt': 'x\n' } }, { stdout: codexJson(thieu) }, { stdout: codexJson(GOOD) }] })
  assert.equal(r.code, 5)
  assert.equal(r.calls.length, 2, 'hỏi lại một lần, không hơn')
  assert.match(r.err, /thiếu shared, decided, unchecked/)
  assert.equal(headOf(r.wt), r.pre, 'không commit khi chưa nhận bài')
  assert.equal(r.cost[0].result, 'thieu-bien-nhan')
})

test('biên nhận chép làm ví dụ GIỮA báo cáo (cuối báo cáo là lời báo chưa xong) không được nhận: hỏi lại một lần, vẫn vậy ⇒ exit 5, không commit', async () => {
  const middle = `Ví dụ biên nhận:\n${GOOD.split('\n')[1]}\nTôi chưa làm xong.\nCòn nhiều việc.\nSẽ làm tiếp.`
  const r = await scenario({ plan: [{ stdout: codexJson(middle), edit: { 'note.txt': 'x\n' } }, { stdout: codexJson(middle) }] })
  assert.equal(r.code, 5, r.err + r.out)
  assert.equal(r.calls.length, 2, 'đã hỏi lại một lần')
  assert.match(r.err, /không có return=/)
  assert.equal(headOf(r.wt), r.pre)
  // hỏi lại ra biên nhận ở cuối thì nhận
  const ok = await scenario({ plan: [{ stdout: codexJson(middle), edit: { 'note.txt': 'x\n' } }, { stdout: codexJson(GOOD) }] })
  assert.equal(ok.code, 0, ok.err)
})

test('không có thread id (đầu ra không phải JSON) mà thiếu biên nhận ⇒ exit 5, không hỏi lại', async () => {
  const r = await scenario({ plan: [{ stdout: 'Xong rồi nhé, không có dòng biên nhận.', edit: { 'note.txt': 'x\n' } }] })
  assert.equal(r.code, 5)
  assert.equal(r.calls.length, 1)
  assert.match(r.err, /không lấy được thread id/)
})

test('return=blocked / needs_context ⇒ exit 8 in blocker, không đòi 3 mục, không commit; worker báo đã đổi file thì liệt kê', async () => {
  const blocked = 'Kẹt.\nreturn=blocked; paths=; checks=; blocker=cần quyết định tên cột; stop'
  const r = await scenario({ plan: [{ stdout: codexJson(blocked), edit: { 'note.txt': 'nửa chừng\n' } }] })
  assert.equal(r.code, 8)
  assert.match(r.err, /return=blocked, blocker: cần quyết định tên cột/)
  assert.match(r.err, /Worktree đã đổi: note\.txt/)
  assert.match(r.out, /return=blocked/)
  assert.equal(r.calls.length, 1)
  assert.equal(headOf(r.wt), r.pre)
  assert.equal(r.cost[0].result, 'blocked')
  const ctx = await scenario({ plan: [{ stdout: codexJson('return=needs_context; paths=; checks=; blocker=cần sửa src/app.txt ngoài scope; stop') }] })
  assert.equal(ctx.code, 8)
  assert.match(ctx.err, /needs_context/)
})

test('test-runner (không đòi 3 mục): green ⇒ 0, red ⇒ 8, blocked ⇒ 8; chạy read-only', async () => {
  const steps = [codexStep()]
  const opt = { role: 'test-runner', steps, wtPick: ({ wt }) => wt }
  const g = await scenario({ ...opt, plan: [{ stdout: codexJson('return=green; stop') }] })
  assert.equal(g.code, 0, g.err)
  assert.ok(g.calls[0].args.includes('read-only'))
  assert.ok(!g.calls[0].args.includes('workspace-write'))
  assert.equal((await scenario({ ...opt, plan: [{ stdout: codexJson('return=red; stop') }] })).code, 8)
  assert.equal((await scenario({ ...opt, plan: [{ stdout: codexJson('return=blocked; blocker=thiếu lệnh; stop') }] })).code, 8)
})

// ---------- env, bí mật ----------

const SECRETS = { SUPABASE_SERVICE_ROLE_KEY: 'sbp_fake_zzzz1111', MY_APP_SECRET: 'sekret-yyyy2222', DATABASE_URL: ['postgres://nguoi', 'matkhau12345@db.example/x'].join(':') /* ghép lúc chạy: chuỗi giả, tránh máy quét khoá */, GH_TOKEN: 'ghp_fakefake3333' }
function assertNoSecrets(env, where) {
  assert.ok(env.PATH ?? env.Path, `${where}: vẫn còn PATH`)
  const dump = JSON.stringify(env)
  for (const [k, v] of Object.entries(SECRETS)) {
    assert.ok(!(k in env), `${where}: ${k} lọt sang worker`)
    assert.ok(!dump.includes(v), `${where}: giá trị của ${k} lọt sang worker`)
  }
}

test('biến bí mật giả của máy không lọt sang Codex ở lượt đầu VÀ lượt đổi tài khoản; accept chạy với env đã lọc', async () => {
  const r = await scenario({
    plan: [{ status: 1, stderr: "ERROR: You've hit your usage limit. Try again in 1 hour." }, { stdout: codexJson(GOOD), edit: { 'note.txt': 'ok\n' } }],
    brief: { accept: '`node envcheck.mjs`' }, deps: { env: { ...process.env, ...SECRETS } },
  })
  assert.equal(r.code, 0, r.err + r.out)
  assert.equal(r.calls.length, 2)
  assert.notEqual(r.calls[0].env.CODEX_HOME, r.calls[1].env.CODEX_HOME)
  r.calls.forEach((c, i) => assertNoSecrets(c.env, `lượt ${i + 1}`))
  assert.match(r.out, /accept xanh `node envcheck\.mjs`/, 'accept thấy env sạch (envcheck thoát 1 nếu thấy khoá)')
})

test('tiến trình codex GIẢ chạy thật (bin giả): nhận prompt qua stdin, cwd = worktree, env đã lọc ở cả hai tài khoản, ghi file, được commit', async () => {
  const dir = mk('bin')
  const script = path.join(dir, 'fake-bin.mjs')
  fs.writeFileSync(script, `import fs from 'node:fs'
import path from 'node:path'
const dir = process.env.FAKE_DIR
const counter = path.join(dir, 'count')
const n = fs.existsSync(counter) ? Number(fs.readFileSync(counter, 'utf8')) : 0
fs.writeFileSync(counter, String(n + 1))
const input = fs.readFileSync(0, 'utf8')
fs.writeFileSync(path.join(dir, 'call-' + n + '.json'), JSON.stringify({ args: process.argv.slice(2), cwd: process.cwd(), env: process.env, input }))
const out = (o) => console.log(JSON.stringify(o))
if (n === 0) { console.error("ERROR: You've hit your usage limit. Try again in 1 hour."); process.exit(1) }
fs.writeFileSync(path.join(process.cwd(), 'note.txt'), 'xin chao the gioi\\n')
out({ type: 'thread.started', thread_id: 'e2e-thread' })
out({ type: 'item.completed', item: { id: 'i1', type: 'agent_message', text: 'xong\\nreturn=done; paths=note.txt; checks=đã sửa; shared=không; decided=không; unchecked=không; blocker=; stop' } })
out({ type: 'turn.completed', usage: { input_tokens: 10, output_tokens: 5 } })
`)
  const win = process.platform === 'win32'
  const bin = path.join(dir, win ? 'codex.cmd' : 'codex')
  if (win) fs.writeFileSync(bin, `@echo off\r\n"${process.execPath}" "${script}" %*\r\n`)
  else fs.writeFileSync(bin, `#!/bin/sh\nexec "${process.execPath}" "${script}" "$@"\n`, { mode: 0o755 })
  const repo = mkRepo('repo'), wt = mkWt(repo)
  const out = [], err = []
  const cdir = mk('ctx')
  const code = await run(['--vai', 'coder-mini', '--wt', wt, '--brief', mkBrief(), '--repo', repo], {
    io: { out: (s) => out.push(s), err: (s) => err.push(s) }, check: async () => ({ ready: true }), chain: () => [codexStep()],
    resolveBin: (n) => (n === 'codex' ? bin : undefined), costFile: path.join(cdir, 'chi-phi.jsonl'), accounts: { file: path.join(cdir, 'state.json'), home: cdir },
    env: { ...process.env, ...SECRETS, FAKE_DIR: dir },
  })
  assert.equal(code, 0, err.join('\n') + out.join('\n'))
  const c0 = JSON.parse(fs.readFileSync(path.join(dir, 'call-0.json'), 'utf8'))
  const c1 = JSON.parse(fs.readFileSync(path.join(dir, 'call-1.json'), 'utf8'))
  for (const [i, c] of [c0, c1].entries()) {
    assert.equal(realp(c.cwd), realp(wt), `lượt ${i + 1}: cwd`)
    assert.match(c.input, /outcome=Đổi chữ trong note\.txt/, `lượt ${i + 1}: prompt qua stdin`)
    assertNoSecrets(c.env, `tiến trình thật, lượt ${i + 1}`)
  }
  assert.deepEqual([c0.env.CODEX_HOME, c1.env.CODEX_HOME], [homeA, homeB])
  assert.equal(c1.env.FAKE_DIR, dir, 'biến vô hại vẫn qua')
  assert.equal(sh(wt, 'log', '-1', '--format=%s'), 'coder-mini: Đổi chữ trong note.txt')
  assert.equal(dirtyOf(wt), '')
})

// ---------- thang bậc: bỏ qua, chuyển Claude, bàn giao ----------

test('app chưa sẵn sàng ⇒ app-chan + sang bậc kế; bậc skip có lý do ⇒ bo-qua; tới bậc Claude ⇒ exit 4 in subagent_type/model/effort; không gọi app nào', async () => {
  const steps = [codexStep(), codexStep({ bac: 1, host: 'cursor-agent', runner: 'skip', ready: false, skipReason: 'Cursor chưa nối vào worker-run' }), claudeStep()]
  const r = await scenario({ steps, deps: { check: async () => ({ ready: false, message: 'codex chưa đăng nhập', loginCmd: 'codex login' }) } })
  assert.equal(r.code, 4)
  assert.equal(r.calls.length, 0)
  assert.match(r.err, /bậc 0 .*codex chưa đăng nhập\. Đăng nhập: codex login/)
  assert.match(r.err, /bậc 1 .*Cursor chưa nối/)
  assert.match(r.out, /^CLAUDE subagent_type=coder-mini model=haiku effort=high$/m)
  assert.deepEqual(r.cost.map((x) => [x.bac, x.result]), [[0, 'app-chan'], [1, 'bo-qua'], [2, 'chuyen-claude']])
  assert.deepEqual(r.cost.filter((x) => x.host === 'claude').map((x) => x.result), ['chuyen-claude'], 'lượt Claude do hook SubagentStop ghi; worker-run chỉ ghi dấu chuyen-claude cho hook bẻ lái [6xjz]')
})

test('bậc Claude của vai không có agent riêng (agent:false) ⇒ "người điều phối tự làm" kèm model/mức; --bac nhảy thẳng tới bậc đó', async () => {
  const steps = [codexStep(), claudeStep({ bac: 1, line: 'opus', model: 'opus', effort: 'low', claudeAgent: null })]
  const r = await scenario({ role: 'planner', steps, bac: 1 })
  assert.equal(r.code, 4)
  assert.match(r.out, /^CLAUDE tu-lam model=opus effort=low \(vai planner không có agent Claude riêng: người điều phối tự làm/m)
  assert.equal(r.calls.length, 0)
  assert.deepEqual(r.cost.map((x) => [x.role, x.result]), [['planner', 'chuyen-claude']])
})

test('bậc Grok của reviewer ⇒ exit 4 kèm đúng lệnh review-ext.mjs --model grok (có --wt, --role, --base theo brief)', async () => {
  const steps = [{ bac: 0, host: 'grok', line: 'grok', effort: null, model: 'grok-4.7-high', runner: 'review-ext', ready: true, warnings: [] }]
  const r = await scenario({ role: 'reviewer', steps, brief: { extra: 'base=main' }, wtPick: ({ repo }) => repo })
  assert.equal(r.code, 4)
  assert.match(r.out, /^REVIEW-EXT node ".*review-ext\.mjs" --model grok --wt ".*" --out <file\.json> --role reviewer --base main$/m)
  assert.equal(r.calls.length, 0)
})

test('Factory viết code: droid chạy với --auto low, tắt hook và commit file trong phạm vi', async () => {
  const droid = { bac: 0, host: 'droid', line: 'sol', effort: 'medium', model: 'gpt-6-sol', runner: 'droid', ready: true, warnings: [] }
  const r = await scenario({
    role: 'coder', steps: [droid],
    plan: [{
      stdout: GOOD, edit: { 'note.txt': 'xin chao the gioi\n' },
      inspect: (args, { cwd }) => assert.deepEqual(JSON.parse(fs.readFileSync(path.resolve(cwd, args.at(-1)), 'utf8')), { hooks: { hooksDisabled: true } }),
    }],
  })
  assert.equal(r.code, 0, r.err)
  assert.equal(r.calls.length, 1)
  const c = r.calls[0]
  assert.equal(c.file, 'droid')
  assert.equal(realp(c.cwd), realp(r.wt))
  assert.deepEqual(c.args.slice(0, -1), ['exec', '-m', 'gpt-6-sol', '-r', 'medium', '--auto', 'low', '--settings'])
  assert.notEqual(headOf(r.wt), r.pre)
  assert.equal(sh(r.wt, 'show', '--name-only', '--format=', 'HEAD'), 'note.txt')
})

test('agy bậc viết (nếu lọt tới) bị bỏ qua', async () => {
  const agy = { bac: 0, host: 'agy', line: 'hydrogen', effort: 'medium', model: 'gemini-4-hydrogen-medium', runner: 'agy', ready: true, warnings: [] }
  const r = await scenario({ steps: [agy] })
  assert.equal(r.code, 1)
  assert.equal(r.calls.length, 0)
  assert.match(r.err, /agy chưa được viết code/)
  assert.match(r.err, /mọi bậc từ 0 đều không chạy được/)
})

// ---------- vai chỉ đọc ----------

test('vai chỉ đọc trên Codex (researcher, thư mục chính cũng được): read-only, chạy trong bản sao đã lọc (không phải thư mục thật), không kiểm phạm vi, không commit, in nguyên câu trả lời', async () => {
  const text = 'Tìm được 3 repo.\nreturn=done; paths=; checks=3 repo; shared=không; decided=không; unchecked=không; blocker=; stop'
  const steps = [codexStep({ line: 'sol', model: 'gpt-6.1-sol', effort: 'medium' })]
  const r = await scenario({ role: 'researcher', steps, plan: [{ stdout: codexJson(text) }], wtPick: ({ repo }) => repo })
  assert.equal(r.code, 0, r.err)
  assert.ok(r.calls[0].args.includes('read-only'))
  assert.notEqual(path.resolve(r.calls[0].cwd).toLowerCase(), realp(r.repo).toLowerCase(), 'chạy trong bản sao tạm, không phải thư mục thật')
  assert.ok(!fs.existsSync(r.calls[0].cwd), 'bản sao tạm đã xoá sau khi xong')
  assert.match(r.out, /^Tìm được 3 repo\./m)
  assert.equal(headOf(r.repo), r.pre)
  assert.match(r.calls[0].input, /Chỉ đọc: không sửa/)
  assert.equal(r.cost[0].role, 'researcher')
})

test('vai chỉ đọc gửi app ngoài: bản sao đã lọc từ HEAD (bỏ file nhạy cảm, dữ liệu riêng, .mcp.json, file chưa commit, .git), xoá sau khi xong kể cả khi app lỗi', async () => {
  const tmpRoot = mk('tmproot')
  const steps = [codexStep({ line: 'sol', model: 'gpt-6.1-sol', effort: 'medium' })]
  const setup = ({ repo }) => {
    for (const [f, c] of Object.entries({ '.env.production': 'A=1\n', 'data/users.csv': 'a,b\n', '.mcp.json': '{}\n', 'docs/readme.md': 'tài liệu\n' })) put(repo, f, c)
    sh(repo, 'add', '-A'); sh(repo, 'commit', '-q', '-m', 'thêm'); put(repo, 'chua-commit.txt', 'x\n')
  }
  let listing = null
  const inspect = (args, opts) => { listing = fs.readdirSync(opts.cwd, { recursive: true }).map((f) => f.replaceAll('\\', '/')).sort() }
  const text = 'Xong.\nreturn=done; paths=; checks=đọc; shared=không; decided=không; unchecked=không; stop'
  const r = await scenario({ role: 'researcher', steps, setup, plan: [{ stdout: codexJson(text), inspect }], wtPick: ({ repo }) => repo, deps: { tmpRoot } })
  assert.equal(r.code, 0, r.err)
  for (const f of ['note.txt', 'src/app.txt', 'docs/readme.md', 'ok.mjs']) assert.ok(listing.includes(f), `${f} phải có trong bản sao`)
  for (const f of ['.env.production', 'data/users.csv', '.mcp.json', 'chua-commit.txt']) assert.ok(!listing.includes(f), `${f} KHÔNG được lọt vào bản sao`)
  assert.ok(!listing.some((f) => f === '.git' || f.startsWith('.git/')), 'không có .git')
  assert.deepEqual(fs.readdirSync(tmpRoot), [], 'bản sao đã xoá')
  const bad = await scenario({ role: 'researcher', steps, setup, plan: [{ status: 2, stderr: 'boom', inspect }], wtPick: ({ repo }) => repo, deps: { tmpRoot } })
  assert.equal(bad.code, 1)
  assert.deepEqual(fs.readdirSync(tmpRoot), [], 'app lỗi vẫn xoá bản sao')
})

test('vai chỉ đọc: file đã commit còn chứa khoá ⇒ KHÔNG GỬI app ngoài, bỏ qua bậc (sang bậc Claude, exit 4), không gọi app; thư mục không phải git ⇒ bản sao trống + một dòng báo', async () => {
  const steps = [codexStep({ line: 'sol', model: 'gpt-6.1-sol', effort: 'medium' }), claudeStep({ bac: 1, line: 'sonnet', model: 'sonnet', claudeAgent: 'researcher' })]
  const fakeKey = ['ghp', '_', 'a'.repeat(40)].join('') // ghép lúc chạy: chuỗi giả, tránh máy quét khoá
  const leak = await scenario({ role: 'researcher', steps, setup: ({ repo }) => { put(repo, 'cfg/app.txt', `token=${fakeKey}\n`); sh(repo, 'add', '-A'); sh(repo, 'commit', '-q', '-m', 'lỡ commit khoá') }, wtPick: ({ repo }) => repo })
  assert.equal(leak.code, 4, leak.err + leak.out)
  assert.equal(leak.calls.length, 0)
  assert.match(leak.err, /KHÔNG GỬI/)
  assert.match(leak.err, /cfg\/app\.txt/)
  assert.doesNotMatch(leak.err + leak.out, new RegExp(fakeKey), 'không in lại khoá')
  let listing = null
  const text = 'Xong.\nreturn=done; paths=; checks=đọc; shared=không; decided=không; unchecked=không; stop'
  const plain = await scenario({ role: 'researcher', steps: [steps[0]], plan: [{ stdout: codexJson(text), inspect: (a, opts) => { listing = fs.readdirSync(opts.cwd) } }], wtPick: () => mk('plain') })
  assert.equal(plain.code, 0, plain.err)
  assert.deepEqual(listing, [])
  assert.match(plain.err, /không phải repo git/)
})

test('vai chỉ đọc thiếu 3 mục vẫn bị hỏi lại, và nếu đầu ra rỗng ở vai không biên nhận ⇒ exit 1', async () => {
  const steps = [codexStep({ line: 'sol', model: 'gpt-6.1-sol', effort: 'medium' })]
  const r = await scenario({ role: 'researcher', steps, plan: [{ stdout: codexJson('Kết quả.\nreturn=done; paths=; checks=ok; stop') }, { stdout: codexJson('return=done; paths=; checks=ok; shared=không; decided=không; unchecked=không; stop') }], wtPick: ({ repo }) => repo })
  assert.equal(r.code, 0, r.err)
  assert.equal(r.calls.length, 2)
  assert.match(r.out, /Kết quả\./)
  assert.match(r.out, /unchecked=không/)
  const empty = await scenario({ role: 'planner', steps: [{ bac: 0, host: 'agy', line: 'neon', effort: 'low', model: 'gemini-4-neon-low', runner: 'agy', ready: true, warnings: [] }], plan: [{ stdout: '' }], wtPick: ({ repo }) => repo })
  assert.equal(empty.code, 1)
  assert.match(empty.err, /rỗng/)
})

test('Factory chỉ đọc: `droid exec -m -r --settings` (không --auto), file settings tắt hook tồn tại lúc chạy rồi bị dọn, env giữ FACTORY_API_KEY nhưng bỏ khoá khác', async () => {
  const droid = { bac: 0, host: 'droid', line: 'sol', effort: 'medium', model: 'gpt-6-sol', runner: 'droid', ready: true, warnings: [] }
  let settings = null
  const text = 'Kết quả đã đọc.\nreturn=done; paths=; checks=ok; shared=không; decided=không; unchecked=không; stop'
  const r = await scenario({
    role: 'researcher', steps: [droid], wtPick: ({ repo }) => repo, deps: { env: { ...process.env, ...SECRETS, FACTORY_API_KEY: 'fk-dang-nhap' } },
    plan: [{ stdout: text, inspect: (args) => { settings = args.at(-1); assert.deepEqual(JSON.parse(fs.readFileSync(settings, 'utf8')), { hooks: { hooksDisabled: true } }) } }],
  })
  assert.equal(r.code, 0, r.err)
  const c = r.calls[0]
  assert.deepEqual(c.args.slice(0, 5), ['exec', '-m', 'gpt-6-sol', '-r', 'medium'])
  assert.equal(c.args[5], '--settings')
  assert.ok(!c.args.includes('--auto'), 'chỉ đọc')
  assert.match(c.input, /Chỉ đọc/)
  assert.equal(c.env.FACTORY_API_KEY, 'fk-dang-nhap')
  assertNoSecrets(c.env, 'droid')
  assert.ok(settings && !fs.existsSync(settings), 'thư mục settings tạm đã dọn')
})

test('agy chỉ đọc: `agy -p <prompt> --model … --mode plan`, không stdin; EUNSAFE ⇒ bỏ qua bậc; brief quá dài ⇒ bỏ qua', async () => {
  const agy = (over = {}) => ({ bac: 0, host: 'agy', line: 'neon', effort: 'low', model: 'gemini-4-neon-low', runner: 'agy', ready: true, warnings: [], ...over })
  const r = await scenario({ role: 'planner', steps: [agy()], plan: [{ stdout: 'Bản nháp plan: bước 1…' }], wtPick: ({ repo }) => repo, deps: { env: { ...process.env, ...SECRETS } } })
  assert.equal(r.code, 0, r.err)
  const c = r.calls[0]
  assert.equal(c.args[0], '-p')
  assert.match(c.args[1], /outcome=Đổi chữ/)
  assert.deepEqual(c.args.slice(2), ['--model', 'gemini-4-neon-low', '--mode', 'plan', '--print-timeout', '39m'])
  assert.equal(c.input, undefined)
  assertNoSecrets(c.env, 'agy')
  assert.match(r.out, /^Bản nháp plan: bước 1…$/m)
  const unsafe = await scenario({ role: 'planner', steps: [agy(), claudeStep({ bac: 1, line: 'opus', effort: 'low', claudeAgent: null })], plan: [{ error: { code: 'EUNSAFE', message: 'đối số không an toàn' }, status: null }], wtPick: ({ repo }) => repo })
  assert.equal(unsafe.code, 4)
  assert.match(unsafe.err, /EUNSAFE|không an toàn/)
  const long = await scenario({ role: 'planner', steps: [agy(), claudeStep({ bac: 1, line: 'opus', effort: 'low', claudeAgent: null })], brief: { extra: 'x'.repeat(25000) }, wtPick: ({ repo }) => repo })
  assert.equal(long.code, 4)
  assert.equal(long.calls.length, 0)
  assert.match(long.err, /quá dài/)
})

test('app chạy lỗi thường (không hết lượt, không đổi file) ⇒ exit 1 kèm gợi ý bậc kế; chưa đăng nhập giữa chừng ⇒ app-chan rồi sang bậc kế', async () => {
  const bad = await scenario({ plan: [{ status: 2, stderr: 'boom: lỗi lạ' }], steps: [codexStep(), codexStep({ bac: 1, effort: 'xhigh' })] })
  assert.equal(bad.code, 1)
  assert.match(bad.err, /exit 2.*boom/)
  assert.match(bad.err, /Bậc kế: --bac 1/)
  assert.equal(bad.cost[0].result, 'loi')
  const login = await scenario({ plan: [{ status: 1, stderr: 'Error: not logged in, please log in' }], steps: [codexStep(), claudeStep({ bac: 1 })] })
  assert.equal(login.code, 4)
  assert.equal(login.cost[0].result, 'app-chan')
})

// ---------- khớp với chainSteps thật ----------

test('chainSteps thật (catalog tiêm) → worker-run: coder-mini bậc 0 chạy gpt-6-luna mức high; --bac 2 ⇒ dòng CLAUDE của agents/coder-mini.md', async () => {
  const slug = (s) => ({ slug: s, visibility: 'list', priority: 1, supported_reasoning_levels: ['low', 'medium', 'high', 'xhigh'].map((effort) => ({ effort })) })
  const home = mk('home')
  const chainOpts = { home, env: {}, now: Date.parse('2026-11-27T12:00:00Z'), catalog: { codex: { models: [slug('gpt-6-luna'), slug('gpt-6.1-sol')] }, droid: null }, exec: () => { throw new Error('exec không được gọi') } }
  const steps = chainSteps('coder-mini', chainOpts)
  assert.deepEqual(steps.map((s) => [s.bac, s.runner, s.model, s.effort]), [[0, 'codex', 'gpt-6-luna', 'high'], [1, 'codex', 'gpt-6-luna', 'xhigh'], [2, 'droid', null, null], [3, 'claude', 'sonnet', 'medium']])
  const r = await scenario({ deps: { chain: undefined, chainOpts, accounts: { file: path.join(home, 's.json'), home, homes: [homeA] } } })
  assert.equal(r.code, 0, r.err)
  assert.deepEqual(r.calls[0].args.slice(0, 5), ['exec', '-m', 'gpt-6-luna', '-c', 'model_reasoning_effort=high'])
  const c = await scenario({ bac: 2, deps: { chain: undefined, chainOpts } })
  assert.equal(c.code, 4)
  assert.match(c.out, /^CLAUDE subagent_type=coder-mini model=sonnet effort=medium$/m)
})

test('chainSteps thật → worker-run [jp99]: qa-tester (runsApp) --bac 2 ⇒ bỏ qua agy và Codex (bản sao chỉ đọc không chạy được app), không gọi app nào; bậc 0 ⇒ Claude', async () => {
  const slug = (s) => ({ slug: s, visibility: 'list', priority: 1, supported_reasoning_levels: ['low', 'medium', 'high', 'xhigh'].map((effort) => ({ effort })) })
  const agy = fs.readFileSync(new URL('./lib/fixtures/models/agy.txt', import.meta.url), 'utf8')
  const home = mk('home')
  const chainOpts = { home, env: {}, now: Date.parse('2026-11-27T12:00:00Z'), catalog: { codex: { models: [slug('gpt-6.1-sol')] }, agy }, exec: () => { throw new Error('exec không được gọi') } }
  const steps = chainSteps('qa-tester', chainOpts)
  assert.deepEqual(steps.map((s) => [s.bac, s.host, s.runner]), [[0, 'claude', 'claude'], [1, 'claude', 'claude'], [2, 'agy', 'skip'], [3, 'codex', 'skip']])
  const r = await scenario({ role: 'qa-tester', bac: 2, wtPick: ({ repo }) => repo, deps: { chain: undefined, chainOpts } })
  assert.equal(r.code, 1, r.err)
  assert.equal(r.calls.length, 0, 'không gọi agy/Codex trong bản sao git archive')
  assert.match(r.err, /bậc 2 .*bỏ qua — agy ngoài T3 .*không tự chạy được app thật/)
  assert.match(r.err, /bậc 3 .*bỏ qua — Codex ngoài T3/)
  assert.deepEqual(r.cost.map((x) => [x.bac, x.result]), [[2, 'bo-qua'], [3, 'bo-qua']])
  const c = await scenario({ role: 'qa-tester', wtPick: ({ repo }) => repo, deps: { chain: undefined, chainOpts } })
  assert.equal(c.code, 4)
  assert.match(c.out, /^CLAUDE subagent_type=qa-tester model=sonnet effort=medium$/m)
})

test('--brief là dữ liệu riêng của dự án nằm trong --wt (Note/…, glob private) ⇒ KHÔNG GỬI, exit 1, không gọi app; brief ngoài --wt vẫn chạy', async () => {
  const repo = mkRepo('repo'), err = []
  put(repo, 'Note/khach-hang.md', 'outcome=Tóm tắt khách hàng\nscope=chỉ đọc\n')
  sh(repo, 'add', '-A'); sh(repo, 'commit', '-q', '-m', 'note')
  const exec = fakeExec([{ stdout: codexJson(GOOD) }])
  const deps = { io: { out: () => {}, err: (s) => err.push(s) }, exec, check: async () => ({ ready: true }), chain: () => [codexStep({ line: 'sol', model: 'gpt-6.1-sol', effort: 'medium' })], resolveBin: (n) => n, costFile: path.join(mk('c'), 'x.jsonl') }
  const code = await run(['--vai', 'researcher', '--wt', repo, '--brief', path.join(repo, 'Note', 'khach-hang.md'), '--repo', repo], deps)
  assert.equal(code, 1)
  assert.match(err.join('\n'), /KHÔNG GỬI.*dữ liệu riêng/)
  assert.equal(exec.calls.length, 0)
})

test('hook pre-commit của dự án tự thêm file chưa duyệt vào commit ⇒ gỡ commit (HEAD về mốc), file vẫn còn, không exit 0', async () => {
  const r = await scenario({
    setup: ({ repo }) => {
      const hooks = path.join(repo, '.git', 'hooks')
      fs.mkdirSync(hooks, { recursive: true })
      fs.writeFileSync(path.join(hooks, 'pre-commit'), '#!/bin/sh\necho sinh > generated.txt\ngit add generated.txt\n')
      fs.chmodSync(path.join(hooks, 'pre-commit'), 0o755)
    },
  })
  assert.notEqual(r.code, 0, r.err + r.out)
  assert.equal(headOf(r.wt), r.pre, 'commit đã bị gỡ')
  assert.match(r.err + r.out, /hook commit .*generated\.txt/)
  assert.equal(fs.readFileSync(path.join(r.wt, 'note.txt'), 'utf8'), 'xin chao the gioi\n')
})

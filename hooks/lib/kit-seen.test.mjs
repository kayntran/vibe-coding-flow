// Phiên đang mở nhận luật kit mới ở lượt kế (lib/kit-seen.mjs + reply-vietnamese.mjs + session-start.mjs + agy-hook pre-invocation).
// Kit giả và HOME giả trong thư mục tạm: không đọc/ghi ~/.claude thật.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { changedFiles, keyOf, kitSnapshot, markSession, seenDir, turnNotice } from './kit-seen.mjs'

const HOOKS = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

function fixture() {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'kit-seen-'))
  const root = path.join(base, 'kit')
  const home = path.join(base, 'home')
  for (const [rel, body] of [['CLAUDE.md', '# luật v1\n'], ['rules/ui-style.md', 'ui v1\n'], ['skills/flow-qa/SKILL.md', 'qa v1\n'], ['skills/flow-fix/SKILL.md', 'fix v1\n']]) {
    fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true })
    fs.writeFileSync(path.join(root, rel), body)
  }
  fs.mkdirSync(home, { recursive: true })
  return { base, root, home, dir: seenDir(home) }
}
// Đổi nội dung + đẩy giờ sửa đi 5 s (ổ đĩa có độ phân giải giờ thô vẫn thấy khác).
const bump = (root, rel, body) => {
  const f = path.join(root, rel)
  fs.writeFileSync(f, body)
  const t = new Date(Date.now() + 5000)
  fs.utimesSync(f, t, t)
}

test('kitSnapshot: chỉ CLAUDE.md, rules/*.md, skills/*/SKILL.md; keyOf băm id, id lạ ⇒ null', () => {
  const fx = fixture()
  fs.writeFileSync(path.join(fx.root, 'rules', 'ghi-chu.txt'), 'x')
  fs.mkdirSync(path.join(fx.root, 'skills', 'rong'))
  assert.deepEqual(Object.keys(kitSnapshot(fx.root)), ['CLAUDE.md', 'rules/ui-style.md', 'skills/flow-fix/SKILL.md', 'skills/flow-qa/SKILL.md'])
  assert.match(keyOf('a1b2-c3'), /^[0-9a-f]{32}$/)
  assert.ok(!keyOf('a1b2-c3').includes('a1b2'))
  for (const bad of [undefined, null, '', '   ', 42, 'x'.repeat(300)]) assert.equal(keyOf(bad), null)
  assert.deepEqual(changedFiles({ a: '1', 'skills/flow-x/SKILL.md': '1' }, { a: '2' }), ['a', 'skill flow-x (đã bỏ)'])
})

test('hai phiên độc lập: phiên mới có mốc thì im; kit đổi ⇒ mỗi phiên được nhắc đúng một lần, nêu đúng file đổi', () => {
  const fx = fixture()
  const o = { root: fx.root, dir: fx.dir }
  assert.equal(markSession('phien-A', o), true)
  assert.equal(markSession('phien-B', o), true)
  assert.equal(turnNotice('phien-A', o), '', 'phiên mới vừa nạp luật: không nhắc dư')
  assert.equal(turnNotice('phien-B', o), '')
  bump(fx.root, 'skills/flow-qa/SKILL.md', 'qa v2 dài hơn\n')
  bump(fx.root, 'CLAUDE.md', '# luật v2\n')
  fs.rmSync(path.join(fx.root, 'skills', 'flow-fix'), { recursive: true })
  const a = turnNotice('phien-A', o)
  assert.match(a, /Kit Flow vừa đổi trong lúc phiên đang mở: CLAUDE\.md, skill flow-qa, skill flow-fix \(đã bỏ\)\./)
  assert.match(a, /đọc lại đúng các file đó/)
  assert.match(a, /không khởi động lại phiên, không tự nhắn ai/)
  assert.doesNotMatch(a, /rules\/ui-style/, 'file không đổi thì không nêu')
  assert.equal(turnNotice('phien-A', o), '', 'không lặp ở lượt sau')
  assert.match(turnNotice('phien-B', o), /skill flow-qa/, 'phiên B có mốc riêng, vẫn được nhắc')
  assert.equal(turnNotice('phien-B', o), '')
  bump(fx.root, 'rules/ui-style.md', 'ui v3\n')
  assert.match(turnNotice('phien-A', o), /: rules\/ui-style\.md\./, 'đổi lần nữa ⇒ nhắc lần nữa, chỉ file mới đổi')
})

test('phiên mở trước khi có cơ chế (chưa có mốc) ⇒ nhắc đọc luật hiện hành MỘT lần; luồng con T3 mới ⇒ chỉ ghi mốc', () => {
  const fx = fixture()
  const o = { root: fx.root, dir: fx.dir }
  const first = turnNotice('phien-cu', o)
  assert.match(first, /phiên này mở trước khi có mốc bản kit/)
  assert.ok(first.includes(`${fx.root.replaceAll('\\', '/')}/CLAUDE.md`))
  assert.equal(turnNotice('phien-cu', o), '')
  assert.equal(turnNotice('con-t3', { ...o, fresh: true }), '')
  bump(fx.root, 'skills/flow-fix/SKILL.md', 'fix v2\n')
  assert.match(turnNotice('con-t3', { ...o, fresh: true }), /skill flow-fix/, 'luồng con vẫn nhận khi kit đổi sau đó')
})

test('lỗi cache: không ghi được ⇒ im lặng mọi lượt (không nhắc lặp); mốc hỏng ⇒ nhắc một lần rồi tự lành; thiếu id ⇒ im', () => {
  const fx = fixture()
  const blocked = path.join(fx.base, 'la-file')
  fs.writeFileSync(blocked, 'chặn mkdir')
  const o = { root: fx.root, dir: path.join(blocked, 'kit-seen') }
  for (let i = 0; i < 3; i++) assert.equal(turnNotice('phien-X', o), '')
  assert.equal(markSession('phien-X', o), false)
  const ok = { root: fx.root, dir: fx.dir }
  assert.equal(turnNotice(undefined, ok), '')
  fs.mkdirSync(fx.dir, { recursive: true })
  fs.writeFileSync(path.join(fx.dir, `${keyOf('phien-H')}.json`), '{hỏng')
  assert.match(turnNotice('phien-H', ok), /mở trước khi có mốc/)
  assert.equal(turnNotice('phien-H', ok), '')
})

test('markSession dọn mốc quá 30 ngày, giữ mốc mới', () => {
  const fx = fixture()
  const o = { root: fx.root, dir: fx.dir }
  markSession('cu', o)
  const old = path.join(fx.dir, `${keyOf('cu')}.json`)
  const t = new Date(Date.now() - 31 * 86_400_000)
  fs.utimesSync(old, t, t)
  markSession('moi', o)
  assert.equal(fs.existsSync(old), false)
  assert.equal(fs.existsSync(path.join(fx.dir, `${keyOf('moi')}.json`)), true)
})

// ---------- hook thật: Claude/Codex (UserPromptSubmit + SessionStart), agy (PreInvocation) ----------

const envFor = (fx, extra = {}) => {
  const env = { ...process.env, HOME: fx.home, USERPROFILE: fx.home, FLOW_KIT_ROOT: fx.root, FLOW_UPDATES: 'off', FLOW_MODELS: 'off', FLOW_KIT_PULL: 'off', ...extra }
  delete env.PASEO_AGENT_ID
  if (!('T3CODE_THREAD_ID' in extra)) delete env.T3CODE_THREAD_ID
  return env
}
const run = (script, args, input, env) => spawnSync(process.execPath, [path.join(HOOKS, script), ...args], { input: JSON.stringify(input), encoding: 'utf8', env, windowsHide: true, timeout: 30000 })
const prompt = (fx, input, extra) => JSON.parse(run('reply-vietnamese.mjs', [], input, envFor(fx, extra)).stdout).hookSpecificOutput.additionalContext

test('reply-vietnamese + session-start: phiên mới im, đổi kit ⇒ nhắc một lần, vẫn giữ câu tiếng Việt và lời dặn T3 con; không ghi prompt', () => {
  const fx = fixture()
  const ss = run('session-start.mjs', [], { session_id: 'sess-1', source: 'startup', cwd: fx.base }, envFor(fx))
  assert.equal(ss.status, 0, ss.stderr)
  const t0 = Date.now()
  assert.equal(prompt(fx, { session_id: 'sess-1', prompt: 'bí mật abc123' }), 'Trả lời user bằng tiếng Việt (cả AskUserQuestion); code, tên file, lệnh, chữ trên UI giữ nguyên.')
  assert.ok(Date.now() - t0 < 5000)
  bump(fx.root, 'skills/flow-qa/SKILL.md', 'qa v2\n')
  const ctx = prompt(fx, { session_id: 'sess-1', prompt: 'tiếp' })
  assert.match(ctx, /^Trả lời user bằng tiếng Việt[\s\S]*\nKit Flow vừa đổi trong lúc phiên đang mở: skill flow-qa\./)
  assert.doesNotMatch(prompt(fx, { session_id: 'sess-1', prompt: 'tiếp' }), /Kit Flow/)
  // phiên cũ (không có SessionStart với mốc) ⇒ một lần
  assert.match(prompt(fx, { session_id: 'sess-cu', prompt: 'x' }), /mở trước khi có mốc/)
  assert.doesNotMatch(prompt(fx, { session_id: 'sess-cu', prompt: 'x' }), /Kit Flow/)
  // luồng con T3 mới nhận brief: lời dặn việc được giao, không nhắc "phiên cũ"
  const brief = '[T3 Code: the agent in T3 thread "mcp:x" sent this message, not the user.]\n\nlàm việc X'
  const child = prompt(fx, { session_id: 'sess-con', prompt: brief }, { T3CODE_THREAD_ID: 'thread:delegated-task:z' })
  assert.match(child, /Bạn là luồng con trong T3 Code/)
  assert.doesNotMatch(child, /Kit Flow/)
  // không lưu prompt hay id thô vào cache
  for (const f of fs.readdirSync(fx.dir)) {
    const body = fs.readFileSync(path.join(fx.dir, f), 'utf8')
    assert.doesNotMatch(body, /bí mật|abc123|sess-/)
    assert.doesNotMatch(f, /sess/)
  }
  // stdin hỏng / không có session_id ⇒ vẫn trả câu tiếng Việt, exit 0
  const broken = spawnSync(process.execPath, [path.join(HOOKS, 'reply-vietnamese.mjs')], { input: '{hỏng', encoding: 'utf8', env: envFor(fx), windowsHide: true })
  assert.equal(broken.status, 0)
  assert.match(JSON.parse(broken.stdout).hookSpecificOutput.additionalContext, /^Trả lời user bằng tiếng Việt[^\n]*$/)
})

test('agy pre-invocation: chỉ đầu lượt (invocationNum 0), đúng khuôn injectSteps; SessionStart của agy ghi mốc theo conversationId', () => {
  const fx = fixture()
  const env = envFor(fx)
  const ss = run('agy-hook.mjs', ['session-start'], { conversationId: 'conv-1', workspacePaths: [fx.base] }, env)
  assert.equal(ss.status, 0, ss.stderr)
  const pre = (n) => JSON.parse(run('agy-hook.mjs', ['pre-invocation'], { conversationId: 'conv-1', invocationNum: n, initialNumSteps: 3 }, env).stdout)
  assert.deepEqual(pre(0), {})
  bump(fx.root, 'CLAUDE.md', '# luật v2\n')
  assert.deepEqual(pre(2), {}, 'lần gọi model giữa lượt: không chèn')
  const out = pre(0)
  assert.deepEqual(Object.keys(out), ['injectSteps'])
  assert.match(out.injectSteps[0].systemMessage.systemMessage, /Kit Flow vừa đổi[\s\S]*CLAUDE\.md/)
  assert.deepEqual(pre(0), {}, 'không lặp')
  const bad = spawnSync(process.execPath, [path.join(HOOKS, 'agy-hook.mjs'), 'pre-invocation'], { input: '{hỏng', encoding: 'utf8', env, windowsHide: true })
  assert.deepEqual(JSON.parse(bad.stdout), {})
})

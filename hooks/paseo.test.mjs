import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { codexProvider, codexProviders, inPaseo, pick, providerId } from './paseo.mjs'
import { parseDroidHelp } from './lib/models.mjs'

function world() {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'paseo-'))
  fs.mkdirSync(path.join(home, '.paseo'))
  fs.writeFileSync(path.join(home, '.paseo', 'config.json'), JSON.stringify({
    agents: { providers: {
      claude: { env: { CLAUDE_CODE_OAUTH_TOKEN: 'x' } },
      'codex-b': { extends: 'codex', label: 'Codex B', env: { CODEX_HOME: path.join(home, '.codex-2') } },
      'codex-tat': { extends: 'codex', enabled: false, env: { CODEX_HOME: path.join(home, '.codex-3') } },
    } },
  }))
  return { home, state: path.join(home, 'state.json') }
}

test('inPaseo theo PASEO_AGENT_ID', () => {
  assert.equal(inPaseo({ PASEO_AGENT_ID: 'a' }), true)
  assert.equal(inPaseo({}), false)
})

test('codexProviders: "codex" là ~/.codex, mục extends codex có CODEX_HOME là tài khoản khác, mục tắt bị bỏ', () => {
  const w = world()
  assert.deepEqual(codexProviders({ home: w.home, env: {} }), [
    { id: 'codex', home: path.join(w.home, '.codex') },
    { id: 'codex-b', home: path.join(w.home, '.codex-2') },
  ])
})

test('codexProvider: tài khoản 1 đang hết lượt ⇒ chọn provider của tài khoản 2; qua giờ ⇒ lại tài khoản 1', () => {
  const w = world()
  fs.writeFileSync(w.state, JSON.stringify({ [path.join(w.home, '.codex').toUpperCase()]: { until: 5000 } }))
  assert.deepEqual(codexProvider({ home: w.home, env: {}, file: w.state, now: 1000 }), { id: 'codex-b', account: '2' })
  assert.deepEqual(codexProvider({ home: w.home, env: {}, file: w.state, now: 9000 }), { id: 'codex', account: '1' })
})

test('codexProviders: provider codex bị tắt thì bỏ; CODEX_HOME dạng ~ được mở rộng; tương đối thì bỏ; không còn gì ⇒ báo lỗi rõ', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'paseo-'))
  fs.mkdirSync(path.join(home, '.paseo'))
  const cfg = (providers) => fs.writeFileSync(path.join(home, '.paseo', 'config.json'), JSON.stringify({ agents: { providers } }))
  cfg({ codex: { enabled: false }, 'codex-b': { extends: 'codex', env: { CODEX_HOME: '~/.codex-2' } }, 'codex-c': { extends: 'codex', env: { CODEX_HOME: 'rel/dir' } } })
  assert.deepEqual(codexProviders({ home, env: {} }), [{ id: 'codex-b', home: path.join(home, '.codex-2') }])
  cfg({ codex: { enabled: false } })
  assert.throws(() => codexProvider({ home, env: {}, file: path.join(home, 's.json') }), /không có provider Codex/)
})

test('providerId bỏ phần model: "codex-b/gpt-x" ⇒ "codex-b" (đúng chuỗi pick in ra dùng cho het-luot)', () => {
  assert.equal(providerId('codex-b/gpt-x'), 'codex-b')
  assert.equal(providerId('codex'), 'codex')
})

test('pick Codex trên Windows ⇒ viaPaseo:false (chạy ngầm qua CLI, chốt 8338); máy khác ⇒ phiên Paseo', () => {
  const w = world()
  assert.equal(pick('reviewer', { home: w.home, env: {}, platform: 'win32' }).viaPaseo, false)
  assert.equal(pick('reviewer', { home: w.home, env: {}, platform: 'darwin' }).viaPaseo, true)
  assert.equal(pick('coder', { home: w.home, env: {}, platform: 'win32' }).viaPaseo, false, 'coder cũng dùng Codex')
  assert.equal(pick('ui', { home: w.home, env: {}, platform: 'win32' }).viaPaseo, true, 'Claude vẫn chạy thành phiên Paseo')
})

test('pick Codex thiếu hạng mạnh (máy chỉ có gpt-6-luna) ⇒ hạ hạng trong Codex + lời báo; KHÔNG BAO GIỜ nhận id của Factory (provider "codex/<id>" chỉ chạy được Codex)', () => {
  const w = world()
  const fixtures = path.join(path.dirname(fileURLToPath(import.meta.url)), 'lib', 'fixtures', 'models')
  fs.mkdirSync(path.join(w.home, '.codex'), { recursive: true })
  fs.writeFileSync(path.join(w.home, '.codex', 'models_cache.json'), JSON.stringify({ ...JSON.parse(fs.readFileSync(path.join(fixtures, 'codex.json'), 'utf8')), fetched_at: new Date().toISOString() }))
  // Factory có gpt-6-sol trong cache: nếu pick lỡ bật allowFallbackHost thì id này sẽ lọt ra.
  fs.mkdirSync(path.join(w.home, '.claude', 'cache'), { recursive: true })
  const droid = parseDroidHelp(fs.readFileSync(path.join(fixtures, 'droid-help.txt'), 'utf8'))
  fs.writeFileSync(path.join(w.home, '.claude', 'cache', 'models.json'), JSON.stringify({ hosts: { droid: { fetchedAt: Date.now(), entries: droid } } }))
  for (const platform of ['darwin', 'win32']) {
    const r = pick('reviewer', { home: w.home, env: {}, platform })
    assert.ok(!/gpt-6-sol|droid|latest/.test(JSON.stringify(r)), `${platform}: ${JSON.stringify(r)}`)
    if (platform === 'darwin') assert.match(r.provider, /^codex\/gpt-6-luna$/)
    assert.ok(r.warnings.some((w) => /hạng mạnh/.test(w) && /gpt-6-luna/.test(w)), `${platform}: ${r.warnings}`)
  }
})

test('pick Codex 2 tài khoản (danh sách model khác nhau): provider nào thì model của tài khoản đó — codex ⇒ luna của tk 1, tk 1 hết lượt ⇒ codex-b ⇒ gpt-6.2-sol của tk 2; không bao giờ chéo', () => {
  const w = world()
  const fixtures = path.join(path.dirname(fileURLToPath(import.meta.url)), 'lib', 'fixtures', 'models')
  for (const [dir, file] of [['.codex', 'codex.json'], ['.codex-2', 'codex-2.json']]) {
    fs.mkdirSync(path.join(w.home, dir), { recursive: true })
    fs.writeFileSync(path.join(w.home, dir, 'auth.json'), '{}')
    fs.writeFileSync(path.join(w.home, dir, 'models_cache.json'), JSON.stringify({ ...JSON.parse(fs.readFileSync(path.join(fixtures, file), 'utf8')), fetched_at: new Date().toISOString() }))
  }
  const one = pick('reviewer', { home: w.home, env: {}, platform: 'darwin' })
  assert.equal(one.provider, 'codex/gpt-6-luna')
  assert.ok(one.warnings.some((x) => /Tài khoản Codex 2 có gpt-6\.2-sol/.test(x)), String(one.warnings))
  const state = path.join(w.home, '.claude', 'cache', 'codex-het-luot.json')
  fs.mkdirSync(path.dirname(state), { recursive: true })
  const k = path.join(w.home, '.codex')
  fs.writeFileSync(state, JSON.stringify({ [k]: { until: Date.now() + 3600000 }, [k.toLowerCase()]: { until: Date.now() + 3600000 } }))
  const two = pick('reviewer', { home: w.home, env: {}, platform: 'darwin' })
  assert.equal(two.provider, 'codex-b/gpt-6.2-sol')
  assert.equal(two.account, '2')
})

test('pick theo chain (bảng vai v3): app đầu tiên Paseo chạy được thắng — vai chain chỉ Claude (code-reviewer) luôn ra Claude kể cả trên Windows; --host ghi đè', () => {
  const w = world()
  const cr = pick('code-reviewer', { home: w.home, env: {}, platform: 'win32' })
  assert.deepEqual([cr.viaPaseo, cr.provider, cr.modelLine], [true, 'claude', 'sonnet'])
  assert.equal(pick('recon', { home: w.home, env: {}, platform: 'darwin' }).provider.split('/')[0], 'codex', 'bỏ qua agy, chọn Codex trước Claude')
  assert.equal(pick('coder', { home: w.home, env: {}, platform: 'darwin' }).provider.split('/')[0], 'codex', 'chain của coder bắt đầu bằng Codex')
  assert.equal(pick('coder', { home: w.home, env: {}, platform: 'darwin', host: 'claude' }).provider, 'claude')
})

test('pick: reviewer mặc định Codex, coder chọn Claude bằng --host có tên dòng và tệp agent, vai lạ báo lỗi', () => {
  const w = world()
  const rev = pick('reviewer', { home: w.home, env: {}, platform: 'linux' })
  assert.match(rev.provider, /^codex(\/|$)/)
  assert.equal(rev.modeId, 'auto')
  const coder = pick('coder', { home: w.home, env: {}, platform: 'linux', host: 'claude' })
  assert.equal(coder.provider, 'claude')
  assert.equal(coder.modelLine, 'sonnet')
  assert.ok(coder.agentFile.endsWith(path.join('agents', 'coder.md')))
  assert.throws(() => pick('khong-co', { home: w.home, env: {} }), /không có vai/)
})

// ---------- tach (chốt goky) ----------
import { tachTarget, tachHook } from './paseo.mjs'

const ID = '034eeaeb-6680-4d8f-9aff-b349942d5dc0'
const resp = [{ type: 'text', text: JSON.stringify({ agentId: ID, status: 'running' }) }]
const hookIn = (tool_input = {}, tool_response = resp, tool_name = 'mcp__paseo__create_agent') => ({ tool_name, tool_input, tool_response })

test('tachTarget: create_agent thường ⇒ tách; lấy agentId cả khi response là chuỗi JSON lồng', () => {
  assert.deepEqual(tachTarget(hookIn({ title: 'x' })), { agentId: ID, serverId: undefined })
  assert.equal(tachTarget(hookIn({}, JSON.stringify(resp))).agentId, ID)
})

test('tachTarget: giữ làm con khi background, nhãn flow.giu-con, tool khác, hoặc không có agentId', () => {
  assert.equal(tachTarget(hookIn({ background: true })), null)
  assert.equal(tachTarget(hookIn({ labels: { 'flow.giu-con': '1' } })), null)
  assert.equal(tachTarget(hookIn({}, resp, 'mcp__paseo__send_agent_prompt')), null)
  assert.equal(tachTarget(hookIn({}, [{ type: 'text', text: 'lỗi' }])), null)
})

test('tachHook: gọi đúng `agent detach <id>` bằng PASEO_CLI, báo lại cho AI', () => {
  const calls = []
  const out = tachHook({ stdin: JSON.stringify(hookIn()), env: { PASEO_CLI: 'pc' }, run: (c, a) => { calls.push([c, ...a]); return { status: 0 } } })
  assert.deepEqual(calls, [['pc', 'agent', 'detach', ID]])
  assert.match(JSON.parse(out).hookSpecificOutput.additionalContext, /Đã tự tách/)
})

test('tachHook: máy khác (serverId) ⇒ không chạy lệnh, nhắc tách tay; lệnh lỗi ⇒ nhắc chạy tay; stdin hỏng ⇒ im', () => {
  const calls = []
  const run = (c, a) => { calls.push(a); return { status: 1, stderr: 'mất kết nối' } }
  assert.match(tachHook({ stdin: JSON.stringify(hookIn({ serverId: 'srv_x' })), env: {}, run }), /máy khác/)
  assert.equal(calls.length, 0)
  assert.match(tachHook({ stdin: JSON.stringify(hookIn()), env: {}, run }), /Chưa tách được.*mất kết nối/)
  assert.equal(tachHook({ stdin: '{hỏng', env: {}, run }), '')
})

test('tachMinh: phiên con (có parent-agent-id) tự tách; phiên thường, giữ con, ngoài Paseo, lệnh lỗi ⇒ im', async () => {
  const { tachMinh } = await import('./paseo.mjs')
  const fake = (labels, lsStatus = 0) => {
    const calls = []
    const run = (c, a) => { calls.push(a.join(' ')); return a[1] === 'ls' ? { status: lsStatus, stdout: JSON.stringify([{ id: 'me', labels }, { id: 'khac', labels: {} }]) } : { status: 0 } }
    return { calls, run }
  }
  let f = fake({ 'paseo.parent-agent-id': 'cha' })
  assert.match(JSON.parse(tachMinh({ env: { PASEO_AGENT_ID: 'me' }, run: f.run })).hookSpecificOutput.additionalContext, /tự tách/)
  assert.deepEqual(f.calls, ['agent ls --json', 'agent detach me'])
  f = fake({}); assert.equal(tachMinh({ env: { PASEO_AGENT_ID: 'me' }, run: f.run }), ''); assert.deepEqual(f.calls, ['agent ls --json'])
  f = fake({ 'paseo.parent-agent-id': 'cha', 'flow.giu-con': '1' }); assert.equal(tachMinh({ env: { PASEO_AGENT_ID: 'me' }, run: f.run }), '')
  f = fake({ 'paseo.parent-agent-id': 'cha' }); assert.equal(tachMinh({ env: {}, run: f.run }), ''); assert.equal(f.calls.length, 0)
  f = fake({ 'paseo.parent-agent-id': 'cha' }, 1); assert.equal(tachMinh({ env: { PASEO_AGENT_ID: 'me' }, run: f.run }), '')
})

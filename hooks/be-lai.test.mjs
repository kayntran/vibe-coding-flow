// Test cho lớp bẻ lái worker [6xjz]: node --test ~/.claude/hooks/be-lai.test.mjs
// HOME/USERPROFILE giả trong os.tmpdir (be-lai.local.json, chi-phi.jsonl), FLOW_BE_LAI_LOG trỏ vào đó: không đụng ~/.claude thật.
import { after, describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { briefReason, report, shareLine } from './lib/be-lai.mjs'
import { summary } from './lib/chi-phi.mjs'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const DISPATCH = path.join(HERE, 'flow-dispatch.mjs')
const CLI = path.join(HERE, 'be-lai.mjs')
const roots = []
after(() => { for (const r of roots) fs.rmSync(r, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }) })

function fixture({ local, cost = [] } = {}) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'be-lai-')))
  roots.push(root)
  const home = path.join(root, 'home')
  fs.mkdirSync(path.join(home, '.claude'), { recursive: true })
  if (local !== undefined) fs.writeFileSync(path.join(home, '.claude', 'be-lai.local.json'), typeof local === 'string' ? local : JSON.stringify(local))
  const costFile = path.join(home, '.claude', 'chi-phi.jsonl')
  fs.writeFileSync(costFile, cost.map((r) => JSON.stringify(r)).join('\n') + (cost.length ? '\n' : ''))
  const env = { ...process.env, HOME: home, USERPROFILE: home, FLOW_BE_LAI_LOG: path.join(root, 'be-lai.log'), FLOW_DISPATCH_LOG: path.join(root, 'fd.log') }
  delete env.FLOW_BE_LAI
  delete env.T3CODE_THREAD_ID // test chạy trong T3 không được đổi lời nhắc
  delete env.PASEO_AGENT_ID
  return { root, home, costFile, env, logFile: env.FLOW_BE_LAI_LOG }
}

function agent(fx, subagent_type, prompt) {
  const r = spawnSync(process.execPath, [DISPATCH, 'agent'], {
    input: JSON.stringify({ cwd: fx.root, tool_name: 'Agent', tool_input: { subagent_type, prompt } }), encoding: 'utf8', env: fx.env, windowsHide: true,
  })
  assert.equal(r.status, 0, r.stderr)
  return r.stdout.trim() ? JSON.parse(r.stdout).hookSpecificOutput : null
}
const logRows = (fx) => { try { return fs.readFileSync(fx.logFile, 'utf8').trim().split('\n').map((l) => JSON.parse(l)) } catch { return [] } }
const ago = (min) => new Date(Date.now() - min * 60000).toISOString()

describe('nhắc lúc giao việc (giai đoạn 1)', () => {
  test('vai bảng giao AI ngoài, brief không lý do ⇒ chỉ nhắc kèm lệnh worker-run đúng vai, không deny; ghi sổ "nhac"', () => {
    for (const role of ['coder-lite', 'coder-mini', 'test-runner', 'researcher', 'recon', 'debugger']) {
      const fx = fixture()
      const out = agent(fx, role, 'làm việc X')
      assert.equal(out.permissionDecision, undefined)
      assert.match(out.additionalContext, new RegExp(`worker-run\\.mjs --vai ${role} --wt`))
      assert.match(out.additionalContext, /dùng-claude: <lý do>/)
      assert.deepEqual(logRows(fx).map((x) => [x.role, x.action]), [[role, 'nhac']])
    }
  })

  test('trong T3 Code [445w] ⇒ nhắc lệnh t3.mjs giao + delegate_task thay cho worker-run', () => {
    const fx = fixture()
    fx.env.T3CODE_THREAD_ID = 'mcp:abc'
    const out = agent(fx, 'coder-lite', 'làm việc X')
    assert.match(out.additionalContext, /t3\.mjs giao coder-lite --lan <n>[\s\S]*delegate_task/)
    assert.doesNotMatch(out.additionalContext, /worker-run\.mjs --vai/)
  })

  test('luồng con T3 (delegate_task) ⇒ không nhắc giao tiếp', () => {
    const fx = fixture()
    fx.env.T3CODE_THREAD_ID = 'thread:delegated-task:command%3Ax'
    assert.equal(agent(fx, 'coder-lite', 'làm việc X'), null)
  })

  test('vai bảng giao chính Claude (ui, qa-tester, code-reviewer, explore) và agent ngoài bảng ⇒ không nhắc, không ghi sổ', () => {
    const fx = fixture()
    assert.equal(agent(fx, 'ui', 'dựng màn'), null)
    assert.equal(agent(fx, 'code-reviewer', 'soát'), null)
    assert.equal(agent(fx, 'Explore', 'tìm file'), null)
    assert.equal(agent(fx, 'general-purpose', 'tìm file'), null)
    const qa = agent(fx, 'qa-tester', 'thử app port=5173')
    assert.equal(qa, null)
    assert.deepEqual(logRows(fx), [])
  })

  test('brief có dòng `dùng-claude: <lý do>` ⇒ qua êm; lý do vào be-lai.log và sổ chi phí (dòng event, summary không tính là lượt)', () => {
    const fx = fixture()
    assert.equal(agent(fx, 'coder-lite', 'việc X\n- **dùng-claude:** Codex sai 2 lần ở bài này\nscope=a'), null)
    assert.deepEqual(logRows(fx).map((x) => [x.action, x.lyDo]), [['qua-ly-do', 'Codex sai 2 lần ở bài này']])
    const cost = fs.readFileSync(fx.costFile, 'utf8').trim().split('\n').map((l) => JSON.parse(l))
    assert.deepEqual(cost.map((x) => [x.event, x.role, x.lyDo]), [['dung-claude', 'coder-lite', 'Codex sai 2 lần ở bài này']])
    assert.deepEqual(summary({ file: fx.costFile }), [])
    assert.equal(briefReason('dung-claude= cần đọc ảnh'), 'cần đọc ảnh')
    assert.equal(briefReason('không có dòng nào'), '')
  })

  test('worker-run vừa trả exit 4 cho đúng vai (≤3 giờ) ⇒ qua êm; dấu quá 3 giờ hoặc của vai khác ⇒ vẫn nhắc', () => {
    const fx = fixture({ cost: [{ id: 'a', t: ago(30), role: 'researcher', host: 'claude', result: 'chuyen-claude' }, { id: 'b', t: ago(300), role: 'recon', host: 'claude', result: 'chuyen-claude' }] })
    assert.equal(agent(fx, 'researcher', 'tìm repo'), null)
    assert.match(agent(fx, 'recon', 'đọc').additionalContext, /--vai recon/)
    assert.match(agent(fx, 'debugger', 'đọc log').additionalContext, /--vai debugger/)
    assert.deepEqual(logRows(fx).map((x) => x.action), ['qua-exit4', 'nhac', 'nhac'])
  })

  test('coder được giao cho Codex ⇒ nhắc chạy đúng vai; có lý do hoặc vừa nhận exit 4 cho coder ⇒ qua', () => {
    const fx = fixture()
    const out = agent(fx, 'coder', 'sửa nút')
    assert.match(out.additionalContext, /Bảng chia việc \[41pq\] giao vai `coder` cho Codex/)
    assert.match(out.additionalContext, /--vai coder --wt/)
    assert.equal(agent(fx, 'coder', 'dùng-claude: migration bảng tiền\nscope=db'), null)
    fs.appendFileSync(fx.costFile, JSON.stringify({ id: 'a', t: ago(5), role: 'coder', host: 'claude', result: 'chuyen-claude' }) + '\n')
    assert.equal(agent(fx, 'coder', 'sửa nút'), null)
    assert.deepEqual(logRows(fx).map((x) => [x.action, x.role, x.goiY]), [
      ['nhac', 'coder', 'coder'], ['qua-ly-do', 'coder', undefined], ['qua-exit4', 'coder', undefined],
    ])
  })

  test('nhắc bẻ lái gộp với nhắc làn cũ (lane= thiếu plan=) trong cùng additionalContext', () => {
    const fx = fixture()
    const out = agent(fx, 'coder-lite', 'lane=A làm việc')
    assert.match(out.additionalContext, /--vai coder-lite/)
    assert.match(out.additionalContext, /thiếu đường dẫn tới kế hoạch/)
  })
})

describe('công tắc', () => {
  test('chan (giai đoạn 2) ⇒ deny cùng thông điệp, sổ ghi "chan"; vai miễn vẫn qua', () => {
    const fx = fixture({ local: { beLai: 'chan', models: { x: 1 } } })
    const out = agent(fx, 'coder-lite', 'việc')
    assert.equal(out.permissionDecision, 'deny')
    assert.match(out.permissionDecisionReason, /--vai coder-lite/)
    assert.equal(agent(fx, 'ui', 'màn'), null)
    assert.equal(agent(fx, 'coder-lite', 'dùng-claude: cần xem ảnh'), null)
    assert.deepEqual(logRows(fx).map((x) => x.action), ['chan', 'qua-ly-do'])
  })

  test('tat ⇒ không nhắc, không ghi; flow.local.json hỏng ⇒ coi như nhac (mặc định)', () => {
    const off = fixture({ local: { beLai: 'tat' } })
    assert.equal(agent(off, 'coder-lite', 'việc'), null)
    assert.deepEqual(logRows(off), [])
    const bad = fixture({ local: '{hỏng' })
    assert.match(agent(bad, 'coder-lite', 'việc').additionalContext, /--vai coder-lite/)
  })

  test('CLI nhac|chan|tat ghi khoá beLai, giữ các khoá khác; xem in chế độ + bảng; lệnh sai ⇒ exit 2', () => {
    const fx = fixture({ local: { khac: { giu: 1 } } })
    const cli = (...a) => spawnSync(process.execPath, [CLI, ...a], { encoding: 'utf8', env: fx.env, windowsHide: true })
    assert.equal(cli('tat').status, 0)
    const data = JSON.parse(fs.readFileSync(path.join(fx.home, '.claude', 'be-lai.local.json'), 'utf8'))
    assert.equal(data.beLai, 'tat')
    assert.equal(data.khac.giu, 1)
    assert.match(cli('xem').stdout, /Chế độ: tắt/)
    assert.equal(cli('bat').status, 2)
  })
})

describe('báo cáo', () => {
  test('shareLine: chỉ lượt thật trong 24 giờ (bỏ event, chuyen-claude, bo-qua, lượt cũ), làm tròn %', () => {
    const fx = fixture()
    const rows = [
      { id: '1', t: ago(10), host: 'claude', result: 'done' }, { id: '2', t: ago(20), host: 'claude', result: 'done' },
      { id: '3', t: ago(30), host: 'codex', result: 'xong' }, { id: '4', t: ago(40), host: 'agy', result: 'xong' },
      { id: '5', t: ago(50), host: 'codex', result: 'bo-qua' }, { id: '6', t: ago(60), host: 'claude', result: 'chuyen-claude' },
      { id: '7', t: ago(60 * 30), host: 'claude', result: 'done' }, { event: 'dung-claude', id: '8', t: ago(5), role: 'x' }, { event: 'dat', id: '1', dat: true },
    ]
    fs.writeFileSync(fx.costFile, rows.map((r) => JSON.stringify(r)).join('\n') + '\nhỏng\n')
    assert.equal(shareLine({ costFile: fx.costFile }), '24 giờ qua (máy này): Claude 50% · Codex 25% · Gemini 25% lượt worker (4 lượt).')
    fs.writeFileSync(fx.costFile, '')
    assert.equal(shareLine({ costFile: fx.costFile }), '')
  })

  test('report: đếm nhắc, nghe theo (≤1 giờ sau có lượt AI ngoài cùng vai), qua bằng lý do', () => {
    const fx = fixture()
    fs.writeFileSync(fx.logFile, [
      { t: ago(120), role: 'coder-lite', action: 'nhac' }, { t: ago(100), role: 'coder-lite', action: 'nhac' },
      { t: ago(90), role: 'coder-lite', action: 'qua-ly-do', lyDo: 'cần ảnh' },
    ].map((r) => JSON.stringify(r)).join('\n') + '\n')
    fs.writeFileSync(fx.costFile, JSON.stringify({ id: 'x', t: ago(95), role: 'coder-lite', host: 'codex', result: 'xong' }) + '\n')
    const [g] = report({ logFile: fx.logFile, costFile: fx.costFile })
    assert.deepEqual({ ...g }, { role: 'coder-lite', nhac: 2, ngheTheo: 2, lyDo: 1, exit4: 0, lyDoGan: ['cần ảnh'] })
  })
})

test('lý do có khoá bí mật ⇒ che trước khi ghi sổ (be-lai.log lẫn chi-phi.jsonl)', () => {
  const fx = fixture()
  const key = 'sk-ant-api03-' + 'A'.repeat(40)
  assert.equal(agent(fx, 'recon', `dùng-claude: thử khoá ${key} hỏng`), null)
  const all = fs.readFileSync(fx.logFile, 'utf8') + fs.readFileSync(fx.costFile, 'utf8')
  assert.doesNotMatch(all, /AAAAAAAAAA/)
  assert.match(all, /thử khoá \[đã che\] hỏng/)
  const two = `dùng-claude: ${'AKIA' + 'QWERTYUIOPASDFGH'} và ${'AKIA' + 'ZXCVBNMLKJHGFDSA'}`
  assert.equal(briefReason(two), '[đã che] và [đã che]')
})

test('report: lượt AI ngoài ở dự án khác không tính là nghe theo; CLI gặp file công tắc sai dạng ⇒ báo lỗi, không báo thành công', () => {
  const fx = fixture({ local: '[]' })
  fs.writeFileSync(fx.logFile, JSON.stringify({ t: ago(60), project: 'A', role: 'recon', action: 'nhac' }) + '\n')
  fs.writeFileSync(fx.costFile, JSON.stringify({ id: 'x', t: ago(50), project: 'B', role: 'recon', host: 'agy', result: 'xong' }) + '\n')
  assert.equal(report({ logFile: fx.logFile, costFile: fx.costFile })[0].ngheTheo, 0)
  const r = spawnSync(process.execPath, [CLI, 'tat'], { encoding: 'utf8', env: fx.env, windowsHide: true })
  assert.equal(r.status, 1)
  assert.match(r.stderr, /phải là một đối tượng JSON/)
})

test('report: nhắc coder tính nghe theo khi có lượt coder; lượt AI ngoài không chạy (app-chan, bo-qua) không tính', () => {
  const fx = fixture()
  fs.writeFileSync(fx.logFile, [
    { t: ago(120), role: 'coder', goiY: 'coder', action: 'nhac' }, { t: ago(110), role: 'researcher', goiY: 'researcher', action: 'nhac' },
  ].map((r) => JSON.stringify(r)).join('\n') + '\n')
  fs.writeFileSync(fx.costFile, [
    { id: 'x', t: ago(100), role: 'coder', host: 'codex', result: 'xong' },
    { id: 'y', t: ago(105), role: 'researcher', host: 'codex', result: 'app-chan' },
    { id: 'z', t: ago(104), role: 'researcher', host: 'agy', result: 'bo-qua' },
  ].map((r) => JSON.stringify(r)).join('\n') + '\n')
  const by = Object.fromEntries(report({ logFile: fx.logFile, costFile: fx.costFile }).map((g) => [g.role, g.ngheTheo]))
  assert.deepEqual(by, { coder: 1, researcher: 0 })
})

test('session-start in dòng tỉ lệ lượt worker từ chi-phi.jsonl; chế độ tat ⇒ không in', () => {
  const fx = fixture({ cost: [{ id: '1', t: ago(10), host: 'codex', result: 'xong' }] })
  const run = (env) => spawnSync(process.execPath, [path.join(HERE, 'session-start.mjs')], { input: JSON.stringify({ cwd: fx.root }), encoding: 'utf8', env: { ...fx.env, FLOW_MODELS: 'off', FLOW_DON: 'off', ...env }, windowsHide: true })
  assert.match(run({}).stdout, /24 giờ qua \(máy này\): Claude 0% · Codex 100% · Gemini 0% lượt worker \(1 lượt\)/)
  assert.doesNotMatch(run({ FLOW_BE_LAI: 'tat' }).stdout, /24 giờ qua/)
})

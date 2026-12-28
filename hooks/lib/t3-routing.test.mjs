import { test } from 'node:test'
import assert from 'node:assert/strict'
import os from 'node:os'
import path from 'node:path'
import fs from 'node:fs'
import { dispatch } from '../t3.mjs'
import { sampleActivity } from './t3-activity.mjs'
import { transaction, report, finishTask } from './t3-ledger.mjs'

const now = Date.now()
const opts = {
  now,
  roles: { roles: { coder: { chain: ['codex:sol', 'droid:hydrogen', 'claude:sonnet'] } } },
  steps: [
    { bac: 0, host: 'codex', line: 'astra', model: 'gpt-6.3-astra', effort: 'medium' },
    { bac: 2, host: 'droid', line: 'sol', model: 'gpt-6.1-sol', effort: 'medium' },
    { bac: 3, host: 'claude', line: 'sonnet', model: 'sonnet', effort: 'medium' },
  ],
}
const providers = [
  { id: 'cx', driver: 'codex' },
  { id: 'g1', driver: 'antigravity' },
  { id: 'g2', driver: 'antigravity' },
  { id: 'cl', driver: 'claudeAgent' },
  { id: 'factory', driver: 'acpRegistry' },
]
function fixture(t) {
  const home = fs.mkdtempSync(path.join(process.env.FLOW_TMP || os.tmpdir(), 'flow-routing-'))
  t.after(() => fs.rmSync(home, { recursive: true, force: true }))
  const dir = path.join(home, '.t3')
  for (const k of ['caches', 'userdata']) fs.mkdirSync(path.join(dir, k), { recursive: true })
  fs.writeFileSync(path.join(dir, 'userdata', 'settings.json'), JSON.stringify({ providerInstances: providers }))
  function set(id, slugs, used = 10, hours = 90) {
    const p = providers.find((x) => x.id === id)
    const week = {
      id: p.driver === 'codex' ? 'secondary' : 'gemini-weekly',
      kind: 'weekly',
      usedPercent: used,
      resetsAt: new Date(now + hours * 3600000).toISOString(),
    }
    fs.writeFileSync(
      path.join(dir, 'caches', id + '.json'),
      JSON.stringify({
        driver: p.driver,
        instanceId: id,
        models: slugs.map((slug) => ({ slug })),
        usageLimits: { checkedAt: new Date(now).toISOString(), windows: [week] },
      }),
    )
  }
  set('cx', ['gpt-6-luna', 'gpt-6.3-astra'])
  set('g1', ['gemini-4-hydrogen', 'gemini-helium'], 50, 72)
  set('g2', ['gemini-4-hydrogen', 'gemini-helium'], 45, 72)
  set('factory', ['deepseek-v4.1-flash-1214', 'minimax-m3.1-flash'])
  const pick = (extra = {}) => dispatch('coder', { ...opts, home, ...extra })
  return { pick, home, set }
}
const sql = { skip: !process.getBuiltinModule?.('node:sqlite') }

test('Helium Login: UI làn 2 giữ Sonnet, ưu tiên tp99 thay tài khoản còn 11%, cả khi mẫu vừa cũ', sql, (t) => {
  const { home } = fixture(t)
  const accounts = ['tp99', 'low', 'tp88'].map((id) => ({ id, driver: 'claudeAgent', fallback: id === 'tp88' }))
  const write = (id, left, hours, age) => {
    const window = (id, kind, usedPercent, hours) => ({
      id,
      kind,
      usedPercent,
      resetsAt: new Date(now + hours * 3600000).toISOString(),
    })
    const windows = [window('seven_day', 'weekly', 100 - left, hours)]
    if (id === 'tp88') windows.push(window('five_hour', 'session', 10, 4))
    fs.writeFileSync(
      path.join(home, '.t3', 'caches', id + '.json'),
      JSON.stringify({
        instanceId: id,
        driver: 'claudeAgent',
        usageLimits: { checkedAt: new Date(now - age * 60000).toISOString(), windows },
      }),
    )
  }
  const select = (role, extra = {}) =>
    dispatch(role, {
      home,
      now,
      lan: 2,
      providers: accounts,
      roles: {},
      steps: [{ host: 'claude', line: 'sonnet', model: 'sonnet', effort: 'medium', bac: 0 }],
      ...extra,
    })
  for (const age of [0, 18]) {
    write('low', 11, 107, age)
    write('tp99', 56, 56, age)
    write('tp88', 93, 161, age)
    for (const role of ['ui', 'qa-tester', 'code-reviewer', 'coder-lite', 'architect']) {
      const r = select(role)
      assert.equal(r.chinhSach, role === 'coder-lite' ? 'tiet-kiem' : 'doi-chieu')
      assert.deepEqual(r.buoc.map(s => s.target.providerInstanceId), ['tp99', 'tp88', 'low'])
      assert.deepEqual(r.buoc[0].target, {
        providerInstanceId: 'tp99',
        model: 'claude-sonnet-5-6',
        options: { effort: 'medium' },
      })
    }
    assert.equal(select('ui', { mode: 'cu' }).buoc[0].target.providerInstanceId, 'tp99')
    assert.equal(select('ui', { boQua: ['tp99'] }).buoc[0].target.providerInstanceId, 'tp88')
  }
  write('tp99', 56, 56, 0)
  write('tp88', 93, 95, 0)
  assert.equal(select('ui').buoc[0].target.providerInstanceId, 'tp88')
  const first = select('ui', { key: 'parallel.design' })
  assert.equal(first.buoc[0].target.providerInstanceId, 'tp88')
  assert.equal(select('ui').buoc[0].target.providerInstanceId, 'tp99')
  transaction(db => finishTask(db, first.ma, 'huy', now, home), {home,now})
  assert.equal(select('ui').buoc[0].target.providerInstanceId, 'tp88')
  assert.equal(select('ui', { spent: { tp88: { until: now + 60000 } } }).buoc[0].target.providerInstanceId, 'tp99')
})

test('đối chiếu không đổi đích giao, tiết kiệm dùng rõ ID Standard, bậc thử lại cùng thang', sql, (t) => {
  const { pick, home } = fixture(t)
  const shadow = pick()
  assert.equal(shadow.buoc[0].target.model, 'gpt-6.3-astra')
  assert.equal(shadow.deXuat.target.model, 'gpt-6-luna')
  assert.equal(pick({ mode: 'cu' }).deXuat, undefined)
  const current = pick({ mode: 'tiet-kiem' })
  assert.deepEqual(current.buoc[0].target, {
    providerInstanceId: 'cx',
    model: 'gpt-6-luna',
    options: { reasoningEffort: 'high' },
  })
  assert.equal(pick({ mode: 'tiet-kiem', bac: 1 }).buoc[0].target.model, 'gemini-helium')
  assert.ok(!current.buoc.some((b) => b.target.providerInstanceId === 'factory'))
  const groups = transaction((db) => report(db, now), { home, now }).groups
  assert.equal(
    groups.reduce((n, x) => n + x.previews, 0),
    3,
  )
  assert.ok(groups.every((g) => g.passed === 0 && g.measured === 0))
})

test('hai lần giao song song tránh dồn tải và chống nhận trùng', sql, (t) => {
  const { pick, home } = fixture(t)
  const a = pick({ lan: 2, key: 'f.a' })
  assert.equal(a.deXuat.target.providerInstanceId, 'g2')
  assert.equal(a.buoc[0].target.providerInstanceId, 'g2')
  assert.throws(() => pick({ lan: 2, key: 'f.a' }), /giữ chỗ/)
  const b = pick({ lan: 2, key: 'f.b' })
  assert.equal(b.deXuat.target.providerInstanceId, 'g1')
  assert.equal(b.buoc[0].target.providerInstanceId, 'g1')
  transaction((db) => finishTask(db, a.ma, 'huy', now, home), { home, now })
  assert.equal(pick({ lan: 2, key: 'f.a' }).deXuat.target.providerInstanceId, 'g2')
})

test('đủ 100% thì chặn ngay, qua reset dùng lại, không lấy model của tài khoản khác', sql, (t) => {
  const { pick, set } = fixture(t)
  set('cx', ['gpt-6-luna', 'gpt-6.3-astra'], 100, 0.1)
  set('g1', ['gemini-4-helium'])
  set('g2', ['gemini-4-hydrogen'])
  const plan = pick()
  assert.equal(plan.buoc[0].target.model, 'gemini-4-hydrogen')
  assert.equal(plan.deXuat.target.providerInstanceId, 'g1')
  assert.equal(plan.deXuat.target.model, 'gemini-4-helium')
  assert.equal(pick({ now: now + 400000 }).buoc[0].target.providerInstanceId, 'cx')
})

test('lấy mẫu theo hoạt động, không thêm quyết định hoặc đọc lại mỗi lệnh', sql, async (t) => {
  const { home } = fixture(t)
  assert.equal(await sampleActivity({ home, now }), true)
  assert.equal(await sampleActivity({ home, now: now + 299999 }), false)
  assert.equal(await sampleActivity({ home, now: now + 300000 }), true)
  assert.equal(transaction((db) => report(db, now), { home, now }).groups.length, 0)
})

test('đối chiếu chỉ sửa mã DeepSeek cũ khi có bản 1214, không tự thêm MiniMax', sql, (t) => {
  const { home } = fixture(t)
  const r = dispatch('test-runner', {
    home,
    now,
    mode: 'doi-chieu',
    roles: {},
    steps: [{ host: 'droid', bac: 0, line: 'deepseekflash', model: 'deepseek-v4.1-flash', effort: 'low' }],
  })
  assert.deepEqual(
    r.buoc.map((b) => b.target.model),
    ['deepseek-v4.1-flash-1214'],
  )
})

test('không truyền cờ: việc nhỏ chạy tiết kiệm, việc lớn chỉ đề xuất, giữ đúng chế độ trong sổ', sql, (t) => {
  const { home } = fixture(t)
  const route = (role, extra = {}) => dispatch(role, { ...opts, home, ...extra })
  for (const role of ['coder-lite', 'recon', 'coder-mini', 'test-runner']) {
    const plan = route(role, { key: 'qa.' + role })
    assert.equal(plan.chinhSach, 'tiet-kiem', role)
    assert.deepEqual(plan.buoc[0].target, plan.deXuat.target)
    assert.equal(plan.buoc[0].target.model, 'gpt-6-luna')
    transaction((db) => finishTask(db, plan.ma, 'huy', now, home), { home, now })
  }
  for (const role of ['coder', 'researcher', 'debugger', 'reviewer', 'architect', 'ui', 'qa-tester', 'future-role']) {
    const plan = route(role)
    assert.equal(plan.chinhSach, 'doi-chieu', role)
    assert.equal(plan.buoc[0].target.model, 'gpt-6.3-astra')
  }
  assert.equal(route('coder-lite', { lan: 2 }).buoc[0].target.model, 'gemini-helium')
  assert.equal(route('coder-lite', { mode: 'doi-chieu' }).buoc[0].target.model, 'gpt-6.3-astra')
  assert.equal(route('coder-mini', { mode: 'cu' }).chinhSach, undefined)
  const recent = transaction((db) => report(db, now, home), { home, now }).recent
  assert.equal(recent.length, 4)
  assert.ok(recent.every((r) => r.mode === 'tiet-kiem' && r.model === 'gpt-6-luna'))
})

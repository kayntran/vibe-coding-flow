import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { budgetFor, budgetPolicy, readBudgets, usageReport } from './t3-budget.mjs'

const now = Date.parse('2026-12-27T09:00Z')
const after = (hours) => new Date(now + hours * 3600000).toISOString()
const win = (id, kind, usedPercent, hours) => ({ id, kind, usedPercent, resetsAt: after(hours) })

function load(t, driver, windows, age = 0) {
  const home = fs.mkdtempSync(path.join(process.env.FLOW_TMP || os.tmpdir(), 'flow-quota-'))
  t.after(() => fs.rmSync(home, { recursive: true, force: true }))
  const dir = path.join(home, '.t3', 'caches')
  fs.mkdirSync(dir, { recursive: true })
  const p = { id: 'a', driver }
  fs.writeFileSync(
    path.join(dir, 'a.json'),
    JSON.stringify({
      instanceId: p.id,
      driver,
      checkedAt: after(0),
      auth: { email: 'private@example.org' },
      usageLimits: { checkedAt: after(-age), windows },
    }),
  )
  const budgets = readBudgets([p], { home, now })
  const report = usageReport([p], budgets, now)
  assert.doesNotMatch(JSON.stringify(report), /private@/)
  return budgets.get('a')
}

test('dữ liệu cũ, tương lai, sai phần trăm và đã reset không chặn giao', (t) => {
  for (const age of [2, -1]) {
    const b = load(t, 'codex', [win('primary', 'weekly', 100, 30)], age)
    assert.equal(budgetFor(b, 'gpt-6-luna').week, null)
  }
  const b = load(t, 'codex', [
    win('secondary', 'weekly', 100, -1),
    win('primary', 'session', null, 4),
    win('primary', 'session', 123, 4),
  ])
  assert.equal(budgetFor(b, 'gpt-6-luna').until, 0)
})

test('tách nhóm Gemini và 3p, Claude chung và từng họ, lấy mốc chặn muộn nhất', (t) => {
  const ag = load(t, 'antigravity', [win('gemini-5h', 'session', 40, 2), win('3p-weekly', 'weekly', 100, 90)])
  assert.equal(budgetFor(ag, 'gemini-helium').until, 0)
  assert.equal(budgetFor(ag, 'gemini-helium').session, 60)
  const cl = load(t, 'claudeAgent', [
    win('seven_day', 'weekly', 12, 12),
    win('seven_day_fable', 'weekly', 100, 14),
    win('seven_day_opus', 'weekly', 100, 10),
  ])
  assert.equal(budgetFor(cl, 'claude-sonnet-5-6').week, 88)
  assert.equal(budgetFor(cl, 'claude-opus-5-6').until, Date.parse(after(10)))
  const co = load(t, 'codex', [win('secondary', 'weekly', 100, 120), win('primary', 'session', 100, 2)])
  assert.equal(budgetFor(co, 'gpt-6-luna').until, Date.parse(after(120)))
})

test('mọi chế độ cùng xét dự phòng khi còn dư tuần và phiên, không chiếm hai lượt', (t) => {
  const live = [{ id: 'a' }, { id: 'b', fallback: true }]
  const model = { model: 'claude-sonnet-5-6' }
  const make = (week, hours, session) =>
    load(t, 'claudeAgent', [win('seven_day', 'weekly', 100 - week, hours), win('five_hour', 'session', 100 - session, 3)])
  const b = new Map([
    ['a', make(11, 128, 95)],
    ['b', make(87, 14, 53)],
  ])
  assert.equal(budgetPolicy(b).choose(live, model).length, 2)
  const trial = budgetPolicy(b, { checkEconomyModels: true })
  assert.equal(trial.order(trial.choose(live, model), model)[0].id, 'b')
  assert.equal(budgetPolicy(b, { busy: new Map([['b', 1]]) }).choose(live, model).length, 1)
  for (const [left, hours, short, expected] of [
    [20, 14, 45, false],
    [10, 5, 31, true],
    [30, 2, 30, false],
    [87, 25, 60, false],
    [5, 2, 52, false],
  ]) {
    b.set('b', make(left, hours, short))
    assert.equal(trial.info(live[1], model.model).openReserve, expected)
  }
})

test('nhịp ngày và số việc đang chạy chỉ hạ ưu tiên, không khóa oan', (t) => {
  const b = load(t, 'codex', [win('primary', 'weekly', 40, 84)])
  const current = budgetFor(b, 'gpt-6-luna')
  const rapid = budgetFor(b, 'gpt-6-luna', { previous: new Map([['primary:' + Date.parse(after(84)), 81]]) })
  assert.equal(current.score, 10)
  assert.equal(rapid.rapid, true)
  assert.equal(rapid.until, 0)
  assert.ok(rapid.score < current.score)
  assert.ok(budgetFor(b, 'gpt-6-luna', { busy: 1 }).score < current.score)
})

test('giới hạn chung cũ không bị che bởi tuần Sonnet mới, dữ liệu cũ không khóa hay mở dự phòng', (t) => {
  const budget = load(t, 'claudeAgent', [win('seven_day_sonnet', 'weekly', 5, 12), win('five_hour', 'session', 20, 2)])
  const stale = load(t, 'claudeAgent', [win('seven_day', 'weekly', 89, 107)], 1)
  budget.hints = stale.hints
  const info = budgetFor(budget, 'claude-sonnet-5-6')
  assert.equal(info.protect, true)
  assert.equal(info.openReserve, false)
  assert.equal(info.until, 0)
  assert.equal(info.weeklyHint, true)
  const session = load(t, 'claudeAgent', [win('five_hour', 'session', 100, 1)], 1)
  const held = budgetFor(session, 'claude-sonnet-5-6')
  assert.equal(held.sessionHint, true)
  assert.equal(held.session, null)
  assert.equal(held.until, 0)
  for (const [age, reset] of [
    [25, 90],
    [1, -0.1],
    [-1, 90],
  ]) {
    const out = load(t, 'claudeAgent', [win('seven_day', 'weekly', 98, reset)], age)
    assert.equal(budgetFor(out, 'claude-sonnet-5-6').weeklyHint, false)
  }
})

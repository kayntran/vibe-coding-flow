import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { readBudgets, usageReport } from './t3-budget.mjs'
import { transaction, report } from './t3-ledger.mjs'
import { codexSpent } from './t3-codex.mjs'
import { dispatch, hetLuot } from '../t3.mjs'
import { readT3State, t3StatePath } from './t3.mjs'

const sqlite = process.getBuiltinModule?.('node:sqlite')
const opt = { skip: !sqlite }

test('15:25 và 15:35: giảm tải 5h trước nhịp ngày, giữ đủ căn cứ dù reset lệch 1 giây', opt, t => {
  const { options, measure, app } = setup(t)
  measure('a','primary',-1,34,9600)
  measure('b','primary',-11,23,140)
  measure('b','primary',-1,61,140)
  measure('b','secondary',-1,14,9610)
  app.exec("UPDATE quota_samples SET resets_at=resets_at+1000 WHERE used=23")
  transaction(db => db.prepare("INSERT INTO samples VALUES('a','primary',?,?,99)").run(now+9600*minute,now-3600000), options)
  const plan = dispatch('coder',{ ...options,key:'historical',spent:{} })
  assert.equal(plan.buoc[0].target.providerInstanceId,'a')
  assert.equal(plan.clientRequestId,plan.ma)
  transaction(db => {
    const info = JSON.parse(db.prepare('SELECT candidates FROM dispatch_meta WHERE id=?').get(plan.ma).candidates)
    const fast = info.find(x=>x.account==='b')
    assert.equal(fast.draining,true)
    assert.equal(fast.sessionMinutes,9)
    assert.equal(fast.until,0)
    assert.equal(fast.windows.length,2)
    assert.ok(fast.windows.every(w=>w.source==='flow-monitor' && w.at===now-minute && w.reset>now))
    assert.equal(report(db,now,options.home).recent[0].selected.rapid,true)
  },options)
})

test('không dự báo qua reset hoặc lấy số đo tương lai', opt, t=>{
  const {measure,budgets}=setup(t)
  measure('b','primary',-10,1,-3)
  measure('b','primary',-1,40,135)
  measure('b','secondary',-1,7,9000)
  measure('b','primary',1,95,135)
  const w=budgets().get('b').windows.find(s=>s.kind==='session')
  assert.equal(w.trend,null)
  assert.equal(w.left,60)
})
const now = Date.parse('2026-12-27T14:41:26Z'),
  minute = 60000
const iso = (m) => new Date(now + m * minute).toISOString()
const providers = [
  { id: 'a', driver: 'codex' },
  { id: 'b', driver: 'codex' },
  { id: 'factory', driver: 'acpRegistry' },
]
const steps = [
  { host: 'codex', model: 'gpt-6.2-sol', line: 'sol', bac: 0, effort: 'medium' },
  { host: 'droid', model: 'gpt-6.1-sol', line: 'sol', bac: 2 },
]
const blocked = { until: now + 2 * 86400000, at: iso(-60) }

function setup(t) {
  const home = fs.mkdtempSync(path.join(process.env.FLOW_TMP || os.tmpdir(), 'flow-live-usage-'))
  const dir = path.join(home, '.t3', 'caches')
  const data = path.join(home, '.t3', 'userdata')
  const fm = path.join(home, 'AppData', 'Local', 'FlowMonitor')
  for (const d of [dir, data, fm]) fs.mkdirSync(d, { recursive: true })
  const app = new sqlite.DatabaseSync(path.join(fm, 'flow-monitor.db'))
  const db = new sqlite.DatabaseSync(path.join(data, 'statev2.sqlite'))
  t.after(() => {
    app.close()
    db.close()
    fs.rmSync(home, { recursive: true, force: true })
  })
  app.exec('CREATE TABLE quota_samples(account_id,window_id,at,used,resets_at,PRIMARY KEY(account_id,window_id,at))')
  db.exec(`CREATE TABLE orchestration_v2_projection_provider_threads(provider_thread_id,driver,provider_instance_id);
    CREATE TABLE orchestration_v2_projection_provider_turns(provider_thread_id,status,started_at,completed_at,payload_json);
    INSERT INTO orchestration_v2_projection_provider_threads VALUES(1,'codex','a'),(2,'codex','b')`)
  function turn(start, end, status = 'completed', model = 'gpt-6.3-astra') {
    db.prepare('INSERT INTO orchestration_v2_projection_provider_turns VALUES (1,?,?,?,?)').run(
      status,
      iso(start),
      iso(end),
      JSON.stringify({ model, turnTokenUsage: { outputTokens: 200 } }),
    )
  }
  function measure(account, id, at, used, reset) {
    app.prepare('INSERT INTO quota_samples VALUES(?,?,?,?,?)').run(account, id, now + at * minute, used, now + reset * minute)
  }
  function cache(id, age, used) {
    fs.writeFileSync(
      path.join(dir, id + '.json'),
      JSON.stringify({
        instanceId: id,
        driver: 'codex',
        usageLimits: {
          checkedAt: iso(-age),
          windows: [
            { id: 'primary', kind: 'session', usedPercent: used, resetsAt: iso(142) },
            { id: 'secondary', kind: 'weekly', usedPercent: 32, resetsAt: iso(5000) },
          ],
        },
      }),
    )
  }
  const options = { home, now, providers, steps, roles: {} }
  const budgets = () => readBudgets(providers, options)
  const plan = (spent = {}) => dispatch('security-reviewer', { ...options, spent }).buoc
  return { turn, measure, cache, budgets, plan, options, app }
}

test('21h41: dấu cũ A bị bác bằng lượt chạy thật mới hơn, B hết 5h dù còn 68% tuần', opt, (t) => {
  const { turn, measure, cache, plan, options } = setup(t)
  turn(-10, -3)
  cache('b', 6, 70)
  measure('b', 'primary', -1, 100, 142)
  measure('b', 'secondary', -1, 32, 5000)
  const steps = plan({ a: blocked, b: { at: iso(-1), until: now + 3600000 } })
  assert.deepEqual(
    steps.map((s) => s.target.providerInstanceId),
    ['a', 'factory'],
  )
  assert.equal(steps[0].target.model, 'gpt-6.2-sol')
  assert.equal(hetLuot('b', options).code, 0)
  assert.equal(readT3State(t3StatePath(options.home)).b.until, Date.parse(iso(142)))
})

test('bằng chứng cũ, lỗi mới hơn, model khác, DB thiếu bảng không được mở nhầm', opt, (t) => {
  const { turn, plan, options, budgets } = setup(t)
  const state = { a: blocked }
  turn(-90, -30)
  assert.equal(plan(state)[0].target.providerInstanceId, 'b')
  turn(-20, -10)
  assert.equal(plan(state)[0].target.providerInstanceId, 'a')
  const one = { 'a|gpt-6.2-sol': blocked }
  assert.deepEqual(codexSpent(one, budgets(), options), one)
  turn(-5, -3, 'failed')
  assert.deepEqual(codexSpent(state, budgets(), options), state)
  assert.deepEqual(codexSpent(state, budgets(), { ...options, home: path.join(options.home, 'missing') }), state)
})

test('hai Codex còn lượt đều đứng trước Factory, số tuần dương không tự xóa dấu hết lượt', opt, (t) => {
  const { plan, measure } = setup(t)
  measure('a', 'primary', -1, 19, 5000)
  assert.deepEqual(
    plan().map((s) => s.target.providerInstanceId),
    ['a', 'b', 'factory'],
  )
  assert.deepEqual(
    plan({ a: blocked }).map((s) => s.target.providerInstanceId),
    ['b', 'factory'],
  )
})

test('ưu tiên số mới từng cửa sổ, tách giờ đo, không lấy số cũ nếu kho ứng dụng bận', opt, (t) => {
  const { cache, measure, budgets, app } = setup(t)
  cache('b', 5, 25)
  measure('b', 'primary', -8, 100, 142)
  measure('b', 'secondary', -1, 40, 5000)
  measure('a', 'primary', -16, 100, 2500)
  const rows = usageReport(providers, budgets(), now)
  assert.deepEqual(
    rows[1].windows.map((w) => [w.source, w.remaining, w.measuredAt]),
    [
      ['t3', 75, iso(-5)],
      ['flow-monitor', 60, iso(-1)],
    ],
  )
  assert.deepEqual(rows[0].windows, [])
  app.exec('BEGIN EXCLUSIVE')
  assert.deepEqual(
    budgets()
      .get('b')
      .windows.map((w) => w.source),
    ['t3', 't3'],
  )
  app.exec('ROLLBACK')
})

test('Monitor có cả hai cửa sổ, không cần cache T3; bỏ số tương lai và đã reset', opt, (t) => {
  const { measure, budgets } = setup(t)
  measure('a', 'primary', -3, 100, 100)
  measure('a', 'secondary', -3, 25, 5000)
  measure('a', 'primary', 5, 50, 120)
  measure('b', 'primary', -3, 100, -1)
  assert.deepEqual(
    budgets()
      .get('a')
      .windows.map((w) => [w.kind, w.left]),
    [
      ['session', 0],
      ['weekly', 75],
    ],
  )
  assert.equal(budgets().get('b').windows.length, 0)
})

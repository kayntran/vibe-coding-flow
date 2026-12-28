import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { giao } from '../t3.mjs'
import { recordGeminiLogin } from './t3-gemini.mjs'

const providers = ['a', 'b', 'c', 'd'].map(id => ({ id, name: id, driver: 'antigravity' }))
const codex = { id: 'cx', name: 'cx', driver: 'codex' }
const agy = { host: 'agy', line: 'hydrogen', model: 'gemini-4-hydrogen-high', effort: 'high', bac: 0 }
const sol = { host: 'codex', line: 'sol', model: 'gpt-6.2-sol', bac: 0 }
const route = (opts = {}) => giao('demo', { roles: {}, steps: [agy, sol], providers: [...providers, codex], spent: {}, ...opts }).buoc
const ids = steps => steps.map(s => s.target.providerInstanceId)

test('Gemini: lỗi khởi động hai lần vẫn còn hai target cùng model trước Codex', () => {
  const steps = route()
  assert.deepEqual(ids(steps), ['a', 'b', 'c', 'd', 'cx'])
  for (const s of steps.slice(0, 4)) {
    assert.equal(s.target.model, 'gemini-4-hydrogen')
    assert.deepEqual(s.target.options, { thought_level: 'high' })
  }
  assert.deepEqual(ids(route({ boQua: ['a', 'b'] })), ['c', 'd', 'cx'])
  assert.deepEqual(ids(route({ boQua: ['a', 'b', 'c', 'd'] })), ['cx'])
})

test('khi xen hãng, 4 làn chẵn hoặc lẻ dùng đủ 4 Gemini; khi chỉ còn Gemini xoay liên tiếp', () => {
  for (const steps of [[sol, agy], [agy, sol]]) {
    const picked = Array.from({ length: 8 }, (_, i) => ids(route({ steps, lan: i + 1 }))[0])
    assert.equal(picked.filter(id => id === 'cx').length, 4)
    assert.equal(new Set(picked.filter(id => id !== 'cx')).size, 4)
  }
  for (const spent of [{}, { cx: { until: Date.now() + 3600000 } }]) {
    const opts = spent.cx ? { spent } : { steps: [agy] }
    assert.equal(new Set([1, 2, 3, 4].map(lan => ids(route({ ...opts, lan }))[0])).size, 4)
  }
  const mixedCache = providers.map((p, i) => ({ ...p, login: i % 2 ? 'authenticated' : 'unknown' }))
  assert.deepEqual([1, 2, 3, 4].map(lan => ids(route({ providers: mixedCache, lan }))[0]), ['b', 'd', 'a', 'c'])
})

function fixture(t) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'gemini-flow-'))
  t.after(() => fs.rmSync(home, { recursive: true, force: true }))
  const dir = path.join(home, '.t3')
  fs.mkdirSync(path.join(dir, 'userdata'), { recursive: true })
  fs.mkdirSync(path.join(dir, 'caches'))
  const settings = { providerInstances: [...providers, codex, { id: 'off', driver: 'antigravity', enabled: false }] }
  fs.writeFileSync(path.join(dir, 'userdata', 'settings.json'), JSON.stringify(settings))
  const cache = (id, status, at = Date.now()) => fs.writeFileSync(path.join(dir, 'caches', id + '.json'), JSON.stringify({
    instanceId: id, driver: 'antigravity', auth: { status, email: 'private@example.test' }, checkedAt: new Date(at).toISOString(),
  }))
  const run = (...args) => spawnSync(process.execPath, [fileURLToPath(new URL('../t3.mjs', import.meta.url)), ...args], {
    env: { ...process.env, USERPROFILE: home, HOME: home, CI: '1' }, windowsHide: true, encoding: 'utf8',
  })
  const plan = (now = Date.now()) => ids(giao('demo', { home, now, roles: {}, steps: [agy, sol] }).buoc)
  return { home, run, cache, plan }
}

test('đọc đúng từng cache, lỗi login độc lập với hạn mức, tự hồi sau 10 phút', t => {
  const { home, cache, plan } = fixture(t)
  const now = Date.now()
  cache('a', 'unauthenticated', now)
  cache('b', 'authenticated', now)
  cache('c', 'authenticated', now)
  cache('d', 'unauthenticated', now - 3600000)
  assert.deepEqual(plan(now), ['b', 'c', 'd', 'cx'])
  for (const id of ['b', 'c']) recordGeminiLogin(providers, id, true, { home, now })
  assert.deepEqual(plan(now), ['d', 'cx'])
  assert.deepEqual(plan(now + 600000), ['b', 'c', 'd', 'cx'])
  cache('a', 'authenticated', now)
  assert.deepEqual(plan(now), ['a', 'd', 'cx'])
  assert.ok(!fs.existsSync(path.join(home, '.claude', 'cache', 't3-het-luot.json')))
})

test('CLI: hai lỗi liên tiếp, phục hồi riêng, không lộ email, không khóa cả hãng', t => {
  const { run, cache, plan } = fixture(t)
  for (const p of providers) cache(p.id, 'authenticated')
  for (const id of ['a', 'b']) assert.equal(run('loi-login', id).status, 0)
  assert.deepEqual(plan(), ['c', 'd', 'cx'])
  const status = run('trang-thai')
  assert.match(status.stdout, /Gemini đang bật: 4/)
  assert.doesNotMatch(status.stdout, /private@example|đều sẵn sàng/)
  assert.equal(run('da-login', 'a').status, 0)
  assert.deepEqual(plan(), ['a', 'c', 'd', 'cx'])
  assert.notEqual(run('loi-login', 'cx').status, 0)
  assert.notEqual(run('loi-login', 'off').status, 0)
  assert.equal(run('giao', 'coder', '--bo-qua', 'a,,b').status, 2)
})

test('lọc đăng nhập và hạn mức theo model, không loại tài khoản gắn fallback', () => {
  const pool = providers.map(p => ({ ...p, fallback: p.id === 'd' }))
  const spent = { 'b|gemini-4-hydrogen': { until: Date.now() + 3600000 } }
  assert.deepEqual(ids(route({ providers: pool, spent, boQua: ['a'] })), ['c', 'd'])
  assert.deepEqual(ids(route({ providers: pool, spent, boQua: ['a', 'c'] })), ['d'])
  assert.deepEqual(route({ providers: pool.map(p => ({ ...p, login: 'signedOut' })) }), [])
})

const sqlite = process.getBuiltinModule?.('node:sqlite')
test('Google đòi xác minh dù T3 báo đã login: chỉ loại ID lỗi, mở lại khi thành công hoặc da-login', { skip: !sqlite }, t => {
  const { home, cache, plan, run } = fixture(t)
  const now = Date.now()
  for (const p of providers) cache(p.id, 'authenticated', now - 1000)
  const db = new sqlite.DatabaseSync(path.join(home, '.t3', 'userdata', 'statev2.sqlite'))
  try {
    db.exec(`
      CREATE TABLE orchestration_v2_projection_provider_threads(provider_thread_id,driver,provider_instance_id);
      CREATE TABLE orchestration_v2_projection_provider_turns(provider_thread_id,thread_id,provider_turn_id,status,completed_at);
      CREATE TABLE orchestration_v2_projection_turn_items(thread_id,provider_turn_id,type,payload_json);
    `)
    const turn = db.prepare('INSERT INTO orchestration_v2_projection_provider_turns VALUES (?,?,?,?,?)')
    for (const id of ['a', 'b', 'c']) {
      db.prepare('INSERT INTO orchestration_v2_projection_provider_threads VALUES (?,?,?)').run(id, 'antigravity', id)
      turn.run(id, id, id, 'failed', new Date(now - 2000).toISOString())
      const payload = { failure: { code: id === 'c' ? 'NETWORK_ERROR' : 'VALIDATION_REQUIRED', verificationUrl: 'private-url' } }
      db.prepare('INSERT INTO orchestration_v2_projection_turn_items VALUES (?,?,?,?)').run(id, id, 'error', JSON.stringify(payload))
    }
    assert.deepEqual(plan(now), ['c', 'd', 'cx'])
    const st = run('trang-thai').stdout
    assert.match(st, /Google yêu cầu xác minh/)
    assert.doesNotMatch(st, /private-url/)
    assert.deepEqual(plan(now + 86400000), ['a', 'b', 'c', 'd', 'cx'])
    turn.run('a', 'a', 'ok', 'completed', new Date(now - 500).toISOString())
    assert.deepEqual(plan(now), ['a', 'c', 'd', 'cx'])
    cache('b', 'unauthenticated', now - 100)
    recordGeminiLogin(providers, 'b', false, { home, now })
    assert.deepEqual(plan(now).sort(), ['a', 'b', 'c', 'cx', 'd'])
  } finally {
    db.close()
  }
})

test('T3 thiếu schema và cache hỏng không làm mất các ứng viên Gemini', t => {
  const { home, plan } = fixture(t)
  fs.writeFileSync(path.join(home, '.t3', 'userdata', 'statev2.sqlite'), 'invalid')
  fs.writeFileSync(path.join(home, '.t3', 'caches', 'a.json'), '{')
  assert.deepEqual(plan(), ['a', 'b', 'c', 'd', 'cx'])
})

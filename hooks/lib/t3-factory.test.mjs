import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { doctorStatus, checkFactory, factoryStatus } from './t3-factory.mjs'
import { trangThai } from '../t3.mjs'

const id = 'acpRegistry_factory_droid'
const providers = [{ id, driver: 'acpRegistry' }, { id: 'factory_other', driver: 'acpRegistry' }]
const response = (status, detail = '') => ({
  code: 0,
  stdout: JSON.stringify({ results: [
    { id: 'auth.credentials', status: 'pass' },
    { id: 'auth.tokenExpiry', status: 'pass' },
    { id: 'auth.workosRefresh', status: 'pass' },
    { id: 'auth.verify', status, detail },
  ] }),
})

function fixture(t) {
  const home = fs.mkdtempSync(path.join(process.env.FLOW_TMP || os.tmpdir(), 'flow-factory-'))
  t.after(() => fs.rmSync(home, { recursive: true, force: true }))
  const write = (name, obj) => {
    const filename = path.join(home, '.t3', name)
    fs.mkdirSync(path.dirname(filename), { recursive: true })
    fs.writeFileSync(filename, JSON.stringify(obj))
  }
  const settings = (more = {}) => write('userdata/settings.json', {
    providerInstances: { [id]: { config: { agentId: 'factory-droid', distribution: 'auto', ...more } } },
  })
  settings()
  write('caches/' + id + '.json', { instanceId: id, driver: 'acpRegistry', version: '1.42.0',
    status: 'warning', modelsRetained: true, auth: { status: 'authenticated' } })
  write('tools/factory-droid/1.42.0/npm/node_modules/droid/node_modules/@factory/cli-win32-x64/bin/droid.exe', {})
  return { home, platform: 'win32', now: Date.now(), settings }
}

test('Droid: còn phiên lưu nhưng auth.verify cảnh báo, phân biệt mạng với đăng xuất', () => {
  assert.equal(doctorStatus(response('warn', 'no usable credentials found (not logged in)')), 'signedOut')
  assert.equal(doctorStatus(response('warn', 'Session has already ended.')), 'signedOut')
  assert.equal(doctorStatus(response('warn', 'ENOTFOUND')), 'unknown')
  assert.equal(doctorStatus({ timedOut: true }), 'unknown')
  assert.equal(doctorStatus({ stdout: 'bad' }), 'unknown')
  assert.equal(doctorStatus(response('pass')), 'authenticated')
})

test('T3 giữ danh sách cũ: kiểm đúng Droid, không lộ nội dung, tự hồi sau đăng nhập', async t => {
  const opts = fixture(t)
  let calls = 0
  opts.run = async (exe, args, { env }) => {
    calls++
    assert.ok(exe.endsWith('droid.exe') && exe.includes('1.42.0'))
    assert.deepEqual(args, ['doctor', '--checks', 'auth', '--json'])
    assert.equal(env.NO_OPEN_BROWSER, '1')
    return response('warn', 'not logged in private@example.test')
  }
  const [a,b] = await Promise.all([checkFactory(providers, opts), checkFactory(providers, opts)])
  assert.equal(calls, 1)
  assert.equal(a[0].factoryStatus, 'signedOut')
  assert.deepEqual(a, b)
  assert.equal(a[1], providers[1])
  const out = trangThai({ providers: a, file: path.join(opts.home, 'empty') }).out
  assert.match(out, /đăng nhập lại Droid/)
  assert.doesNotMatch(out, /private@/)
  assert.doesNotMatch(fs.readFileSync(path.join(opts.home, '.claude/cache/t3-factory-check.json'), 'utf8'), /private@/)
  opts.run = async () => response('pass')
  assert.equal(await factoryStatus(providers, { ...opts, fresh: true }), 'authenticated')
  assert.equal(await factoryStatus(providers, { ...opts, now: opts.now + 61000 }), 'authenticated')
})

test('không chẩn đoán nhầm tài khoản tùy chỉnh hoặc mất mạng thành lỗi đăng nhập', async t => {
  const opts = fixture(t)
  opts.run = async () => ({ timedOut: true })
  assert.equal(await factoryStatus(providers, opts), 'unconfirmed')
  opts.settings({ env: {} })
  assert.equal(await factoryStatus(providers, opts), null)
  assert.equal(await factoryStatus(providers.slice(1), opts), null)
})

import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { ready, queueNotice } from './lane-ready.mjs'

test('nhắc đúng phiên sau 5 phút, không nhắc lặp, không lộ tên việc hay nhắc việc đã giao', async t => {
  const { dir } = setup(t)
  const thread = 'mcp:example'
  const at = Date.now()
  const run = request => ready(dir, 'private-plan', () => [{ name: 'internal-name', deps: [] }], request, () => at, { thread, home:dir })
  await run({})
  assert.equal(queueNotice(thread,dir,at+299999),null)
  assert.equal(queueNotice('other',dir,at+300000),null)
  const notice = queueNotice(thread,dir,at+300000)
  assert.match(notice,/Còn 1 làn/)
  assert.doesNotMatch(notice,/internal-name/)
  assert.equal(queueNotice(thread,dir,at+301000),null)
  assert.equal((await run({ action:'start',lane:'internal-name',id:'node:delegated-task:command%3Atest' })).code,0)
  assert.equal(queueNotice(thread,dir,at+600001),null)
})

function setup(t) {
  const dir = fs.mkdtempSync(path.join(process.env.FLOW_TMP || os.tmpdir(), 'lane-ready-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const lanes = [{ name: 'A', deps: [], accept: 'private text' }, { name: 'B', deps: [] }, { name: 'C', deps: ['A', 'B'] }]
  const run = (now, action, lane, id) => ready(dir, 'PLAN.md', () => lanes, { action, lane, id }, () => now)
  return { dir, lanes, run }
}

test('nhắc sau 5 phút từ khi đủ tất cả phụ thuộc, đọc lại không đặt lại giờ', async t => {
  const { run } = setup(t)
  await run(0)
  assert.doesNotMatch((await run(299999)).lines.join(), /WARN/)
  assert.match((await run(300000, 'start', 'A', 't1')).lines.join(), /WARN B/)
  await run(310000, 'verified', 'A', 't1')
  await run(320000, 'start', 'B', 't2')
  assert.match((await run(330000)).lines.join(), /WAITING C <- B/)
  assert.match((await run(340000, 'verified', 'B', 't2')).lines.join(), /READY C/)
  assert.doesNotMatch((await run(639999)).lines.join(), /WARN/)
  assert.match((await run(640000)).lines.join(), /WARN C/)
})

test('lỗi, dừng và giao lại, kết quả muộn không ghi đè chủ mới', async t => {
  const { run } = setup(t)
  await run(1, 'start', 'A', 'old')
  assert.equal((await run(2, 'start', 'B', 'old')).code, 1)
  assert.match((await run(3, 'fail', 'A', 'old')).lines.join(), /FAILED A old/)
  assert.equal((await run(4, 'start', 'A', 'new')).code, 1)
  assert.equal((await run(5, 'reopen', 'A', 'old')).code, 0)
  assert.equal((await run(6, 'start', 'A', 'new')).code, 0)
  assert.equal((await run(7, 'verified', 'A', 'old')).code, 1)
  assert.match((await run(8, 'reopen', 'A', 'new')).lines.join(), /READY A/)
})

test('không lưu nội dung PLAN, bảng đổi khi đang chạy và sổ hỏng đều chặn giao', async t => {
  const { dir, run, lanes } = setup(t)
  await run(1, 'start', 'A', 't1')
  const root = path.join(dir, 'flow-lanes')
  const file = path.join(root, fs.readdirSync(root)[0], 'state.json')
  assert.doesNotMatch(fs.readFileSync(file, 'utf8'), /private text/)
  lanes[0].accept = 'changed'
  await assert.rejects(run(2), /Bảng làn đã đổi/)
  fs.writeFileSync(file, '{')
  await assert.rejects(run(3), /Không đọc được/)
  assert.equal(fs.readFileSync(file, 'utf8'), '{')
})

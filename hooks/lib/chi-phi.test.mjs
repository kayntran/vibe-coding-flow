import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { Worker } from 'node:worker_threads'
import { appendCost, markDone, summary } from './chi-phi.mjs'

function fixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'chi-phi-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  return { dir, file: path.join(dir, '.claude', 'chi-phi.jsonl') }
}

const entry = { role: 'coder', model: 'sol', host: 'codex', bac: 1, tokens: 100, secs: 3, result: 'ok' }

test('ghi đủ trường, mỗi lượt có mã riêng và bắt đầu chưa đánh dấu', (t) => {
  const opts = fixture(t)
  const id = appendCost({ ...entry, project: 'kit', effort: 'high', dat: true }, opts)
  const other = appendCost(entry, opts)
  const rows = fs.readFileSync(opts.file, 'utf8').trimEnd().split('\n').map(JSON.parse)
  assert.ok(id)
  assert.ok(other)
  assert.notEqual(id, other)
  assert.equal(rows.length, 2)
  const { t: stamp, ...row } = rows[0]
  assert.ok(Number.isFinite(Date.parse(stamp)))
  assert.deepEqual(row, { id, ...entry, project: 'kit', effort: 'high', dat: null })
})

test('tổng hợp theo vai và model, dùng lần đánh dấu cuối và bỏ qua số thiếu', (t) => {
  const opts = fixture(t)
  const first = appendCost(entry, opts)
  const second = appendCost({ ...entry, host: 'khác', tokens: 300, bac: 3 }, opts)
  appendCost({ ...entry, tokens: null, bac: null }, opts)
  appendCost({ ...entry, role: 'reviewer', tokens: null }, opts)
  appendCost({ ...entry, model: 'astra', tokens: 0 }, opts)
  assert.equal(markDone(first, true, opts), first)
  assert.equal(markDone(second, true, opts), second)
  assert.equal(markDone(second, false, opts), second)
  assert.equal(markDone('không-tồn-tại', true, opts), null)
  assert.equal(markDone(first, 'khong', opts), null)
  assert.deepEqual(summary(opts), [
    { role: 'coder', model: 'sol', viec: 3, dat: 1, tokTB: 200, tokMoiViecDat: 400, bacTB: 2 },
    { role: 'reviewer', model: 'sol', viec: 1, dat: 0, tokTB: null, tokMoiViecDat: null, bacTB: 1 },
    { role: 'coder', model: 'astra', viec: 1, dat: 0, tokTB: 0, tokMoiViecDat: null, bacTB: 1 },
  ])
})

test('lọc từ ngày ghi lượt và bỏ qua dòng JSONL hỏng', (t) => {
  const opts = fixture(t)
  fs.mkdirSync(path.dirname(opts.file))
  const oldRun = { ...entry, id: 'cu', t: '2026-11-26T23:59:59.999Z', dat: null }
  const newRun = { ...entry, id: 'moi', t: '2026-11-27T00:00:00.000Z', dat: null }
  fs.writeFileSync(opts.file, `${JSON.stringify(oldRun)}\n{hỏng\n${JSON.stringify(newRun)}\n`)
  markDone('cu', true, opts)
  markDone('moi', true, opts)
  assert.equal(summary(opts)[0].viec, 2)
  assert.deepEqual(summary({ ...opts, since: '2026-11-27' }), [
    { role: 'coder', model: 'sol', viec: 1, dat: 1, tokTB: 100, tokMoiViecDat: 100, bacTB: 1 },
  ])
  assert.deepEqual(summary({ ...opts, since: '2026-11-28' }), [])
})

test('trả null khi ghi hỏng và trả bảng rỗng khi không đọc được sổ', (t) => {
  const { dir, file } = fixture(t)
  assert.deepEqual(summary({ file }), [])
  assert.equal(appendCost(entry, { file: dir }), null)
  assert.equal(markDone('ma', true, { file: dir }), null)
  assert.equal(appendCost({ ...entry, tokens: 1n }, { file }), null)
  assert.deepEqual(summary({ file: dir }), [])
})

test('ghi đồng thời từ nhiều luồng giữ đủ các dòng', async (t) => {
  const opts = fixture(t)
  const script = `import { appendCost, markDone } from ${JSON.stringify(new URL('./chi-phi.mjs', import.meta.url).href)}
    import { workerData } from 'node:worker_threads'
    for (let i = 0; i < 25; i++) {
      const id = appendCost(${JSON.stringify(entry)}, workerData)
      if (!id || !markDone(id, true, workerData)) throw new Error('Không ghi được lượt chạy')
    }`
  const url = new URL(`data:text/javascript,${encodeURIComponent(script)}`)
  await Promise.all(Array.from({ length: 4 }, () => new Promise((resolve, reject) => {
    const worker = new Worker(url, { workerData: opts })
    worker.on('error', reject)
    worker.on('exit', (code) => code === 0 ? resolve() : reject(new Error(`Luồng ghi thoát với mã ${code}`)))
  })))
  assert.equal(fs.readFileSync(opts.file, 'utf8').trimEnd().split('\n').map(JSON.parse).length, 200)
  assert.deepEqual(summary(opts), [
    { role: 'coder', model: 'sol', viec: 100, dat: 100, tokTB: 100, tokMoiViecDat: 100, bacTB: 1 },
  ])
})

test('gộp số đo có sẵn với các lượt trong sổ', (t) => {
  const opts = fixture(t)
  opts.measurements = fileURLToPath(new URL('../../kit/evals/chi-phi-2026-11-27.jsonl', import.meta.url))
  const measured = summary({ ...opts, since: '2026-11-27' })
  assert.equal(measured.reduce((total, row) => total + row.viec, 0), 98) // 129 lượt đo, 31 lượt app bị chặn/bỏ qua/hết lượt không tính
  assert.equal(measured.reduce((total, row) => total + row.dat, 0), 90)
  const sample = { ...entry, model: 'composer-2.5', role: 'coder-lite' }
  const id = appendCost(sample, opts)
  assert.equal(markDone(id, true, opts), id)
  const rows = summary(opts)
  assert.equal(rows.reduce((total, row) => total + row.viec, 0), 99)
  assert.equal(rows.find((row) => row.model === sample.model && row.role === sample.role).dat, 4)
  assert.deepEqual(summary({ ...opts, since: '2999-01-01' }), [])
})

test('lượt app bị chặn, bỏ qua, hết lượt không tính là việc (model chưa làm gì)', (t) => {
  const opts = fixture(t)
  for (const result of ['app-chan', 'bo-qua', 'het-luot']) appendCost({ ...entry, result }, opts)
  appendCost({ ...entry, result: 'blocked' }, opts) // worker có chạy và báo kẹt ⇒ vẫn là một việc trượt
  assert.equal(summary(opts).length, 1)
  assert.equal(summary(opts)[0].viec, 1)
})

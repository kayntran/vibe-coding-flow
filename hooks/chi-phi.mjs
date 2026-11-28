#!/usr/bin/env node
// Ghi lượt chạy, đánh dấu kết quả hoặc xem chi phí theo vai và model.
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { appendCost, markDone, summary } from './lib/chi-phi.mjs'

const measurements = fileURLToPath(new URL('../kit/evals/chi-phi-2026-11-27.jsonl', import.meta.url))
const format = new Intl.NumberFormat('vi-VN', { maximumFractionDigits: 1 })
const number = (value) => value == null ? '—' : format.format(value)

function run([command, ...args]) {
  if (command === 'ghi' && args.length === 1) {
    let entry
    try { entry = JSON.parse(args[0]) } catch { return fail('Dữ liệu ghi phải là JSON hợp lệ.', 2) }
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return fail('Dữ liệu ghi phải là một đối tượng JSON.', 2)
    const id = appendCost(entry)
    if (!id) return fail('Không ghi được lượt chạy.')
    console.log(id)
    return 0
  }
  if (command === 'dat' && args.length === 2 && ['co', 'khong'].includes(args[1])) {
    const id = markDone(args[0], args[1] === 'co')
    if (!id) return fail('Không tìm thấy lượt chạy hoặc không ghi được kết quả.')
    console.log(id)
    return 0
  }
  if (command === 'xem') {
    let values
    try {
      ({ values } = parseArgs({ args, options: { json: { type: 'boolean' }, tu: { type: 'string' } } }))
    } catch { return fail('Cách dùng: xem [--json] [--tu <ngày>]', 2) }
    if (values.tu !== undefined && !Number.isFinite(Date.parse(values.tu))) return fail('Ngày không hợp lệ. Dùng YYYY-MM-DD.', 2)
    const rows = summary({ since: values.tu, measurements })
    if (values.json) console.log(JSON.stringify(rows, null, 2))
    else printTable(rows)
    return 0
  }
  return fail('Cách dùng: ghi <json> | dat <id> co|khong | xem [--json] [--tu <ngày>]', 2)
}

function printTable(rows) {
  if (!rows.length) {
    console.log('Chưa có số liệu chi phí.')
    return
  }
  const table = rows.map((row) => ({
    'Vai': row.role ?? '—', 'Model': row.model ?? '—',
    'Việc': number(row.viec), 'Đạt': number(row.dat),
    'Token TB': number(row.tokTB), 'Token/việc đạt': number(row.tokMoiViecDat),
    'Bậc TB': number(row.bacTB),
  }))
  console.table(table, Object.keys(table[0]))
}

function fail(message, code = 1) {
  console.error(message)
  return code
}

process.exitCode = run(process.argv.slice(2))

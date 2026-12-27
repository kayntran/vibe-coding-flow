// Một sổ cho mỗi đường dẫn PLAN trong git-common-dir, dùng chung giữa các worktree.
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { readState, writeJsonAtomic } from './codex-accounts.mjs'
import { observeTask } from './t3-ledger.mjs'
import { withLock, saveRegistry } from '../wt-env.mjs'

const hash = value => createHash('sha256').update(value).digest('hex')
const validId = id => typeof id === 'string' && /^[a-zA-Z0-9_.:%-]{1,1024}$/.test(id)
const idle = status => status === 'READY' || status === 'WAITING'
const states = ['READY', 'WAITING', 'CLAIMED', 'RUNNING', 'DONE', 'VERIFIED', 'FAILED']
const threadFile = (home, thread) => path.join(home, '.claude', 'cache', 't3-ready', hash(thread) + '.json')

// Chỉ phiên chính đã mở hàng đợi nhận lời nhắc. Không đưa nội dung PLAN vào hook.
export function queueNotice(thread, home = os.homedir(), now = Date.now()) {
  if (!thread || thread.startsWith('thread:delegated-task:')) return null
  const pointer = threadFile(home, thread)
  const { file, warned = 0 } = readState(pointer)
  if (typeof file !== 'string' || path.basename(file) !== 'state.json' || now - warned < 300000) return null
  const { rows } = readState(file)
  if (!Array.isArray(rows)) return null
  const count = rows.filter(r => r?.status === 'READY' && now - r.since >= 300000).length
  if (!count || rows.filter(r => ['RUNNING', 'CLAIMED'].includes(r?.status)).length >= 4) return null
  writeJsonAtomic(pointer, { file, warned: now })
  return `Còn ${count} làn sẵn sàng từ 5 phút. Kiểm lane-check.mjs ready với PLAN hiện tại và giao phần độc lập nếu còn chỗ.`
}

function load(file, signature, count) {
  if (fs.existsSync(file)) {
    let data
    try { data = JSON.parse(fs.readFileSync(file, 'utf8')) } catch { throw new Error(`Không đọc được sổ làn ${file}`) }
    const rows = data?.rows
    if (!Array.isArray(rows) || !rows.length || !rows.every(r => states.includes(r?.status) &&
      Number.isSafeInteger(r.since) && (idle(r.status) ? r.id === undefined : validId(r.id))) ||
      (data.signature === signature && rows.length !== count)) throw new Error(`Sổ làn sai dạng: ${file}`)
    if (data.signature === signature) return rows
    if (rows.some(r => ['CLAIMED', 'RUNNING', 'DONE'].includes(r.status))) {
      throw new Error('Bảng làn đã đổi khi còn việc. Dùng PLAN cũ để kết thúc hoặc dừng và reopen trước.')
    }
  }
  return Array.from({ length: count }, () => ({ status: 'WAITING', since: 0 }))
}

function change(rows, i, { action, id, claim }, now) {
  if (i < 0) return 'Không có làn này'
  if (!validId(id)) return 'Cần mã hợp lệ'
  const row = rows[i]
  const free = row.status === 'READY'
  const owner = row.id === id
  const next = new Map([
    ['claim', free && 'CLAIMED'],
    ['start', (claim ? row.status === 'CLAIMED' && row.id === claim : free) && 'RUNNING'],
    ['done', owner && row.status === 'RUNNING' && 'DONE'],
    ['verified', owner && ['RUNNING', 'DONE'].includes(row.status) && 'VERIFIED'],
    ['fail', owner && ['RUNNING', 'DONE'].includes(row.status) && 'FAILED'],
    ['reopen', owner && ['CLAIMED', 'RUNNING', 'DONE', 'FAILED'].includes(row.status) && 'READY'],
  ]).get(action)
  if (!next) return 'Sai lệnh, trạng thái hoặc mã chủ làn'
  if (rows.some((r, j) => i !== j && r.id === id)) return 'Mã đã thuộc làn khác'
  rows[i] = next === 'READY' ? { status: next, since: now } : { status: next, since: now, id }
}

export async function ready(common, key, readPlan, request = {}, clock = Date.now, { thread, home = os.homedir() } = {}) {
  const dir = path.join(common, 'flow-lanes', hash(key))
  const file = path.join(dir, 'state.json')
  return withLock(dir, assertOwner => {
    const lanes = readPlan()
    // Chỉ lưu dấu vân tay của bảng và trạng thái theo thứ tự dòng, bỏ nội dung PLAN.
    const signature = hash(JSON.stringify(lanes))
    const rows = load(file, signature, lanes.length)
    const index = new Map(lanes.map((l, i) => [l.name, i]))
    const now = clock()
    function refresh() {
      return lanes.map(({ deps }, i) => {
        const missing = deps.filter(d => rows[index.get(d)].status !== 'VERIFIED')
        const status = missing.length ? 'WAITING' : 'READY'
        if (idle(rows[i].status) && rows[i].status !== status) rows[i] = { status, since: now }
        return missing
      })
    }
    const before = refresh()
    if (thread && !thread.startsWith('thread:delegated-task:')) {
      const pointer = threadFile(home, thread)
      if (readState(pointer).file !== file) writeJsonAtomic(pointer, { file })
    }
    const error = request.action && change(rows, index.get(request.lane) ?? -1, request, now)
    const missing = request.action && !error ? refresh() : before
    saveRegistry(file, { signature, rows }, assertOwner)
    const lines = error ? [`FAIL ${error}`] : []
    rows.forEach(({ status, since, id }, i) => {
      const name = lanes[i].name
      let display = status
      if (status === 'RUNNING' && /^(node|thread):delegated-task:/.test(id)) {
        const task = observeTask(id.replace(/^node:/, 'thread:'), home)
        display = task?.started ? 'RUNNING' : 'SENT'
        if (['completed','failed','interrupted','cancelled'].includes(task?.status)) display = 'NEEDS_REVIEW'
      }
      lines.push(`${display} ${name}${id ? ' ' + id : ''}${missing[i].length ? ' <- ' + missing[i].join(', ') : ''}`)
      if (display === 'SENT' && now - since >= 300000) lines.push(`WARN ${name} đã gửi từ 5 phút, chưa xác nhận bắt đầu`)
      if (status === 'READY' && now - since >= 300_000) lines.push(`WARN ${name} sẵn sàng đã ${Math.floor((now - since) / 60_000)} phút`)
    })
    return { lines, code: error ? 1 : 0 }
  })
}

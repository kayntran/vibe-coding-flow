// Bẻ lái worker theo bảng chia việc [6xjz]: lúc captain gọi Agent cho một vai mà bảng giao AI ngoài (chain bậc 0 không phải claude), nhắc chạy qua worker-run.
// Giai đoạn 1 = 'nhac' (mặc định, chỉ additionalContext) · giai đoạn 2 = 'chan' (deny cùng thông điệp, chỉ bật khi user gật) · 'tat' = tắt hẳn.
// Chế độ lưu ở file riêng ~/.claude/be-lai.local.json khoá "beLai" (giữ khi cập nhật kit, không tranh ghi với flow.local.json của models.mjs); env FLOW_BE_LAI ghi đè (test).
// Qua êm: brief có dòng `dùng-claude: <lý do>` (lý do ghi vào sổ chi phí) · worker-run vừa trả exit 4 cho vai đó (sổ chi phí có result 'chuyen-claude' ≤ 3 giờ)
// · vai mà bảng giao chính Claude (ui, qa-tester, code-reviewer, explore). coder đứng sau Codex/Hydrogen như mọi vai khác [41pq] (bỏ luật riêng [vb2x]).
// Mọi lần nhắc/qua ghi một dòng JSON vào hooks/be-lai.log để đếm nhắc oan (`node ~/.claude/hooks/be-lai.mjs xem`).
import { randomUUID } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { scanLine } from './secrets.mjs'
import { t3Session } from './t3.mjs'

const HERE = path.dirname(fileURLToPath(import.meta.url))
export const MODES = ['tat', 'nhac', 'chan']
const HOUR = 3600 * 1000
const EXIT4_WINDOW = 3 * HOUR
const TAIL = 512 * 1024 // chỉ đọc từng này byte cuối sổ chi phí
const APP_NAME = { claude: 'Claude', codex: 'Codex', agy: 'Gemini', droid: 'Factory', 'cursor-agent': 'Cursor', grok: 'Grok', qodercli: 'Qoder' }
const REASON_RE = /^[ \t>*_-]*d[uù]ng-claude[ \t*_]*[:=][ \t*_]*(\S.*?)[ \t*_]*$/imu

const homeOf = (o) => o.home ?? os.homedir()
const localFile = (o) => path.join(homeOf(o), '.claude', 'be-lai.local.json')
export const costFile = (o = {}) => o.costFile ?? path.join(homeOf(o), '.claude', 'chi-phi.jsonl')
export const logFile = (o = {}) => o.logFile ?? process.env.FLOW_BE_LAI_LOG ?? path.join(HERE, '..', 'be-lai.log')

export function getMode(o = {}) {
  const env = (o.env ?? process.env).FLOW_BE_LAI
  if (MODES.includes(env)) return env
  try {
    const m = JSON.parse(fs.readFileSync(localFile(o), 'utf8'))?.beLai
    return MODES.includes(m) ? m : 'nhac'
  } catch { return 'nhac' }
}

export function setMode(mode, o = {}) {
  if (!MODES.includes(mode)) throw new Error(`Chế độ phải là ${MODES.join('|')}.`)
  const f = localFile(o)
  let data = {}
  try { data = JSON.parse(fs.readFileSync(f, 'utf8')) } catch (e) { if (e.code !== 'ENOENT') throw new Error(`Không đọc được ${f}: ${e.message}`) }
  if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error(`${f} phải là một đối tượng JSON — sửa hoặc xoá file rồi chạy lại.`)
  data.beLai = mode
  fs.mkdirSync(path.dirname(f), { recursive: true })
  const tmp = `${f}.${process.pid}.tmp`
  fs.writeFileSync(tmp, `${JSON.stringify(data, null, 2)}\n`)
  fs.renameSync(tmp, f)
}

// Đọc các dòng JSON ở đuôi file (dòng đầu có thể bị cắt dở ⇒ bỏ). Lỗi ⇒ [].
export function tailRows(file, bytes = TAIL) {
  let fd
  try {
    fd = fs.openSync(file, 'r')
    const size = fs.fstatSync(fd).size
    const start = Math.max(0, size - bytes)
    const buf = Buffer.alloc(size - start)
    fs.readSync(fd, buf, 0, buf.length, start)
    const lines = buf.toString('utf8').split('\n')
    if (start > 0) lines.shift()
    return lines.flatMap((l) => { try { const r = JSON.parse(l); return r && typeof r === 'object' ? [r] : [] } catch { return [] } })
  } catch { return [] } finally { if (fd !== undefined) try { fs.closeSync(fd) } catch {} }
}

const appOf = (step) => String(step).split(':')[0]
const lineOf = (step) => String(step).split(':')[1] ?? ''
const label = (step) => `${APP_NAME[appOf(step)] ?? appOf(step)} ${lineOf(step)}`.trim()

// Lý do dùng Claude lấy từ brief; khoá bí mật lỡ dán vào bị che trước khi ghi sổ; cắt ≤200 ký tự.
export function briefReason(prompt) {
  let r = (String(prompt).normalize('NFC').match(REASON_RE)?.[1] ?? '').trim()
  // scanLine trả mỗi mẫu một khớp ⇒ lặp tới khi sạch (hai khoá cùng loại trên một dòng); vẫn còn sau 20 vòng ⇒ bỏ hẳn lý do.
  for (let i = 0; i < 20; i++) {
    const hits = scanLine(r)
    if (!hits.length) return r.slice(0, 200)
    for (const h of hits.sort((a, b) => b.index - a.index)) r = `${r.slice(0, h.index)}[đã che]${r.slice(h.end)}`
  }
  return scanLine(r).length ? '[đã che]' : r.slice(0, 200)
}

// role = vai trong kit/roles.json (đã khớp), reg = registry. -> { action, role, text?, reason? } hoặc null (vai không thuộc diện).
// action: 'nhac' (cần nhắc) · 'qua-ly-do' · 'qua-exit4'. Không ghi gì (xem record).
export function judge(role, prompt, reg, o = {}) {
  const r = reg.roles?.[role]
  const chain = Array.isArray(r?.chain) ? r.chain : []
  if (!chain.length) return null
  if (appOf(chain[0]) === 'claude') return null // bảng giao chính Claude: ui, qa-tester, code-reviewer, explore
  const t3 = o.t3 ?? t3Session()
  if (t3.child) return null // luồng con T3 tự làm việc được giao, không giao tiếp cho ai
  const reason = briefReason(prompt)
  if (reason.length >= 3) return { action: 'qua-ly-do', role, reason }
  const now = o.now ?? Date.now()
  const hit = tailRows(costFile(o)).some((x) => x.role === role && x.result === 'chuyen-claude' && now - Date.parse(x.t) <= EXIT4_WINDOW && Date.parse(x.t) <= now + 60000)
  if (hit) return { action: 'qua-exit4', role }
  const run = (vai) => `node ~/.claude/hooks/worker-run.mjs --vai ${vai} --wt <worktree> --brief <file>`
  // Trong T3 Code [445w]: giao bằng delegate_task (luồng con xem được), target lấy từ t3.mjs giao; ngoài T3 giữ worker-run.
  const how = t3.inT3
    ? `Trong T3: \`node ~/.claude/hooks/t3.mjs giao ${role} --lan <n>\` rồi gọi mcp__t3-code__delegate_task với buoc[0].target theo flow-t3. Gemini lỗi đăng nhập ⇒ loi-login riêng ID đó, lấy lại danh sách với --bo-qua các ID đã lỗi, thử tài khoản cùng model trước. `
    : `Lệnh: ${run(role)} (AI ngoài hỏng thì worker-run tự leo bậc và trả exit 4 khi tới lượt Claude). `
  const text = `Bảng chia việc [41pq] giao vai \`${role}\` cho ${label(chain[0])}, không phải Claude — để dành lượt Claude. ${how}` +
    'Cần Claude vì lý do khác ⇒ thêm dòng `dùng-claude: <lý do>` vào brief.'
  return { action: 'nhac', role, goiY: role, text }
}

// Ghi sổ: mọi quyết định vào be-lai.log; lý do dùng Claude thêm vào sổ chi phí (dòng event, summary bỏ qua). Lỗi ghi ⇒ bỏ qua.
export function record(v, { project = null, mode = 'nhac', ...o } = {}) {
  const t = new Date(o.now ?? Date.now()).toISOString()
  const append = (file, row) => { try { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.appendFileSync(file, `${JSON.stringify(row)}\n`, { mode: 0o600 }) } catch {} } // 0600 như lib/chi-phi
  append(logFile(o), { t, project, role: v.role, action: v.action === 'nhac' && mode === 'chan' ? 'chan' : v.action, ...(v.goiY ? { goiY: v.goiY } : {}), ...(v.reason ? { lyDo: v.reason } : {}) })
  if (v.action === 'qua-ly-do') append(costFile(o), { event: 'dung-claude', id: randomUUID(), t, project, role: v.role, lyDo: v.reason })
}

// Một dòng tỉ lệ lượt worker theo app trong 24 giờ qua (lượt thật: bỏ dòng event, bỏ lượt không chạy). Không có lượt nào ⇒ ''.
const NOT_RUN = new Set(['app-chan', 'bo-qua', 'het-luot', 'chuyen-claude'])
export function shareLine(o = {}) {
  const now = o.now ?? Date.now()
  const count = new Map()
  let total = 0
  for (const x of tailRows(costFile(o))) {
    if (x.event || typeof x.id !== 'string' || NOT_RUN.has(x.result)) continue
    const t = Date.parse(x.t)
    if (!(now - t <= 24 * HOUR && t <= now + 60000)) continue
    const app = APP_NAME[x.host] ?? String(x.host ?? '?')
    count.set(app, (count.get(app) ?? 0) + 1)
    total++
  }
  if (!total) return ''
  const order = ['Claude', 'Codex', 'Gemini']
  const apps = [...new Set([...order, ...[...count.keys()].sort()])].filter((a) => count.has(a) || order.includes(a))
  const parts = apps.map((a) => `${a} ${Math.round((100 * (count.get(a) ?? 0)) / total)}%`)
  return `24 giờ qua (máy này): ${parts.join(' · ')} lượt worker (${total} lượt).`
}

// Tổng kết sổ nhắc để quyết giai đoạn 2: theo vai → số nhắc, số "nghe theo" (sau nhắc ≤60 phút có lượt AI ngoài cùng vai), số qua bằng lý do (+ lý do gần nhất).
export function report(o = {}) {
  const since = o.since ?? 0
  const log = tailRows(logFile(o), 4 << 20).filter((x) => Date.parse(x.t) >= since)
  const cost = tailRows(costFile(o), 4 << 20).filter((x) => !x.event && x.host && x.host !== 'claude' && !NOT_RUN.has(x.result)) // chỉ lượt AI ngoài chạy thật
  const by = new Map()
  for (const x of log) {
    const g = by.get(x.role) ?? { role: x.role, nhac: 0, ngheTheo: 0, lyDo: 0, exit4: 0, lyDoGan: [] }
    by.set(x.role, g)
    if (x.action === 'nhac' || x.action === 'chan') {
      g.nhac++
      const t = Date.parse(x.t)
      const want = x.goiY ?? x.role // sổ cũ (trước [41pq]): coder bị nhắc chuyển coder-lite ⇒ "nghe theo" = có lượt coder-lite
      if (cost.some((c) => c.role === want && (!x.project || !c.project || c.project === x.project) && Date.parse(c.t) >= t && Date.parse(c.t) - t <= HOUR)) g.ngheTheo++
    } else if (x.action === 'qua-ly-do') { g.lyDo++; g.lyDoGan = [...g.lyDoGan, x.lyDo].slice(-3) }
    else if (x.action === 'qua-exit4') g.exit4++
  }
  return [...by.values()]
}

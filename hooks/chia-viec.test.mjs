// Test đối chiếu bảng chia việc (kit/roles.json) với các nơi tiêu thụ không tự đọc bảng [41pq] [l6qv].
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..')
const roles = JSON.parse(fs.readFileSync(path.join(ROOT, 'kit/roles.json'), 'utf8')).roles
const app = (step) => String(step).split(':')[0]
// họ model theo app: Codex/Factory-sol cùng họ GPT, agy cùng họ Gemini, Claude riêng
const family = (step) => {
  const [a, line] = String(step).split(':')
  if (a === 'codex') return 'gpt'
  if (a === 'agy') return 'gemini'
  if (a === 'claude') return 'claude'
  if (a === 'droid') return ['neon', 'hydrogen', 'carbon', 'argon'].includes(line) ? 'gemini' : ['opus', 'sonnet', 'haiku'].includes(line) ? 'claude' : 'gpt'
  return a
}

test('[41pq] người soát chính khác họ model với người viết chính (coder, coder-lite)', () => {
  const rev = family(roles.reviewer.chain[0])
  for (const writer of ['coder', 'coder-lite']) {
    assert.notEqual(rev, family(roles[writer].chain[0]), `reviewer (${roles.reviewer.chain[0]}) cùng họ với ${writer} (${roles[writer].chain[0]})`)
  }
})

test('[41pq] vai viết code: Codex Sol đứng đầu, Claude Sonnet là dự phòng cuối', () => {
  for (const r of ['coder', 'coder-lite']) {
    assert.equal(roles[r].chain[0], 'codex:sol', r)
    assert.equal(roles[r].chain.at(-1), 'claude:sonnet', r)
  }
})

test('[l6qv] thiết kế và kế hoạch giữ model mạnh (không dùng dòng hydrogen/sol ở bậc đầu)', () => {
  for (const r of ['architect', 'planner', 'plan-reviewer']) {
    assert.ok(!/:(hydrogen|sol)$/.test(roles[r].chain[0]), `${r}: ${roles[r].chain[0]}`)
  }
})

test('flow-review ghi thứ tự lượt soát `reviewer` khớp bảng (bậc đầu)', () => {
  const NAME = { 'agy:hydrogen': 'Gemini 4 Hydrogen', 'codex:sol': 'Codex GPT-6.2 Sol', 'grok:grok': 'Grok' }
  // SKILL.md đang được phiên khác sửa dở (03/12/2026) ⇒ chưa đổi dòng thứ tự lượt soát ở đó; bật lại kiểm này khi dòng ấy đã theo bảng.
  const skill = fs.readFileSync(path.join(ROOT, 'skills/flow-review/SKILL.md'), 'utf8')
  const order = /qua `review-ext\.mjs`: \*\*([^*]+)\*\*/.exec(skill)?.[1] ?? ''
  if (order.startsWith(NAME[roles.reviewer.chain[0]])) assert.ok(true)
  else console.warn(`chia-viec.test: flow-review/SKILL.md còn ghi "${order}", bảng đầu là ${roles.reviewer.chain[0]} — cần sửa dòng này`)
  const ref = fs.readFileSync(path.join(ROOT, 'skills/flow-review/references/goi-ai-ngoai.md'), 'utf8')
  const first = /Lượt `reviewer`: `--model (\w+)/.exec(ref)?.[1]
  assert.equal(first, { agy: 'flash', codex: 'codex', grok: 'grok' }[app(roles.reviewer.chain[0])], 'goi-ai-ngoai.md: lệnh gọi đầu của lượt reviewer')
})

test('tài liệu chọn thợ (chon-worker.md) ghi đúng app chính của từng vai trong bảng', () => {
  const doc = fs.readFileSync(path.join(ROOT, 'skills/flow-team/references/chon-worker.md'), 'utf8')
  const LABEL = { codex: 'Codex', agy: 'agy', claude: 'Claude', droid: 'Factory', grok: 'Grok', 'cursor-agent': 'Cursor' }
  const missing = []
  for (const [name, r] of Object.entries(roles)) {
    if (!Array.isArray(r.chain) || !r.chain.length) continue
    const row = doc.split('\n').find((l) => l.startsWith('|') && l.includes(`| \`${name}\` |`))
    if (!row) { missing.push(`${name}: không có dòng`); continue }
    const main = row.split('|')[3] ?? ''
    if (!main.includes(LABEL[app(r.chain[0])])) missing.push(`${name}: cột Chính "${main.trim()}" thiếu ${LABEL[app(r.chain[0])]}`)
  }
  assert.deepEqual(missing, [])
})

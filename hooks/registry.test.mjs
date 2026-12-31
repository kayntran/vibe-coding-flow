// Test đối chiếu registry vai (kit/roles.json) ↔ agent thật (agents/*.md) — PLAN đợt 1, soát plan mục 2:
// vai mới (vd coder-mini) phải có mặt ở cả hai nơi, nếu không sẽ lọt cổng receipt/audit/gateLane.
// Bảng vai v3: models suy từ chain bởi loadRoles(), nên mọi so sánh dùng bảng đã suy (không đọc JSON thô).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { CLI_NAMES } from './lib/clis.mjs'
import { FLASH_LINES, loadRoles } from './lib/models.mjs'

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..')
const registry = loadRoles()
const roles = registry.roles
const agents = Object.fromEntries(fs.readdirSync(path.join(ROOT, 'agents')).filter((f) => f.endsWith('.md')).map((f) => {
  const fm = /^---\r?\n([\s\S]*?)\r?\n---/.exec(fs.readFileSync(path.join(ROOT, 'agents', f), 'utf8'))?.[1] ?? ''
  const get = (k) => new RegExp(`^${k}:\\s*(.+)$`, 'm').exec(fm)?.[1].trim()
  return [get('name'), { file: f, model: get('model'), effort: get('effort'), tools: (get('tools') ?? '').split(/,\s*/) }]
}))
// Vai đã khai trong bảng nhưng file agents/<vai>.md do làn khác của PLAN sua-kit-theo-bang thêm (làn C: agents/ui.md).
// Gỡ tên khỏi danh sách này khi file vào main.
const AGENT_FILE_PENDING = new Set()

test('mỗi agent có vai trong roles.json và ngược lại (trừ vai agent:false như plan-reviewer)', () => {
  for (const name of Object.keys(agents)) assert.ok(roles[name], `agents/${agents[name].file} chưa có vai "${name}" trong kit/roles.json`)
  for (const [name, r] of Object.entries(roles)) {
    if (r.agent === false || AGENT_FILE_PENDING.has(name)) continue
    assert.ok(agents[name], `vai "${name}" trong kit/roles.json chưa có agents/${name}.md`)
  }
})

test('model của agent = dòng Claude trong roles.json, ghi bằng tên dòng (không ghim số phiên bản)', () => {
  for (const [name, a] of Object.entries(agents)) {
    assert.match(a.model ?? '', /^(opus|sonnet|haiku)$/, `${name}: model "${a.model}" phải là tên dòng`)
    assert.ok(registry.hosts.claude.lines.includes(a.model), `${name}: "${a.model}" không nằm trong hosts.claude.lines`)
    assert.equal(a.model, roles[name].models.claude.line, `${name}: agent và roles.json lệch dòng model`)
  }
})

// hook SubagentStop ghi chi phí bằng effort trong frontmatter của agent ⇒ phải là mức "start" của nhóm effortGroups mà dòng model của vai thuộc về
test('effort của agent = mức start của nhóm effort (effortGroups) của dòng Claude, khớp roles[vai].models.claude.effort', () => {
  for (const [name, a] of Object.entries(agents)) {
    const group = Object.values(registry.effortGroups).find((g) => g.lines.includes(roles[name].models.claude.line))
    assert.ok(group, `${name}: dòng ${roles[name].models.claude.line} không thuộc nhóm effort nào`)
    assert.equal(a.effort, group.start, `${name}: agents/${a.file} ghi effort "${a.effort}", mức start của nhóm là "${group.start}"`)
    assert.equal(a.effort, roles[name].models.claude.effort, `${name}: agent và roles.json lệch mức effort`)
  }
})

test('mọi host trong roles.json là CLI của kit (CLI_NAMES); mọi chain khai "app:dòng" hợp lệ, dòng có trong tiers của host, trong một nhóm effort hoặc là dòng Flash của Factory; Codex còn Factory làm dự phòng', () => {
  for (const host of Object.keys(registry.hosts)) assert.ok(CLI_NAMES.includes(host), `host "${host}" không có trong CLI_NAMES (hooks/lib/clis.mjs)`)
  const grouped = new Set(Object.values(registry.effortGroups).flatMap((g) => g.lines))
  for (const [name, r] of Object.entries(roles)) {
    assert.ok(Array.isArray(r.chain) && r.chain.length > 0, `${name}: thiếu chain`)
    for (const step of [...r.chain, ...(r.advisor ? [r.advisor] : [])]) {
      const [host, line] = step.split(':')
      assert.ok(registry.hosts[host], `${name}: host "${host}" chưa khai trong hosts`)
      const known = host === 'claude' ? registry.hosts.claude.lines : Object.values(registry.hosts[host].tiers).flat()
      const flash = host === 'droid' && FLASH_LINES.includes(line)
      assert.ok(known.includes(line) || grouped.has(line) || flash, `${name}: dòng "${line}" của ${host} không có trong tiers/lines của host lẫn effortGroups`)
    }
    assert.deepEqual(Object.keys(r.models), [...new Set(r.chain.map((s) => s.split(':')[0]))], `${name}: models phải suy từ chain, mỗi app một lần`)
  }
  assert.equal(registry.hosts.codex.fallbackHost, 'droid')
  // Flash có hạng ⇒ máy thiếu Flash tự rơi sang model khác cùng hạng; phải để ngoài bảng hạng để bỏ hẳn bước đó [c7st].
  for (const l of FLASH_LINES) assert.ok(!Object.values(registry.hosts.droid.tiers).flat().includes(l), `${l} không được nằm trong hosts.droid.tiers`)
})

test('writesCode khớp quyền sửa file của agent (vai không viết code thì không có Edit)', () => {
  for (const [name, a] of Object.entries(agents)) {
    assert.equal(a.tools.includes('Edit'), roles[name].writesCode, `${name}: tools có Edit = ${a.tools.includes('Edit')} nhưng writesCode = ${roles[name].writesCode}`)
  }
})

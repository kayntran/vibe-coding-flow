// Giữ điểm vào CLAUDE.md ngắn và đủ cụm bắt buộc (AC-10; học repository-harness: trần byte + cụm phải có mặt).
// Bản cho Codex sinh từ chính file này nên cũng phải dưới trần 24 KiB của hostgen (kiểm ở hostgen.test.mjs).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..')
const text = fs.readFileSync(path.join(ROOT, 'CLAUDE.md'), 'utf8')

test('CLAUDE.md ngắn: ≤ 110 dòng, ≤ 12 KiB', () => {
  const lines = text.split(/\r?\n/).length
  const bytes = Buffer.byteLength(text, 'utf8')
  assert.ok(lines <= 110, `${lines} dòng — chuyển chi tiết sang skill, giữ điểm vào ngắn`)
  assert.ok(bytes <= 12 * 1024, `${bytes} byte`)
})

test('CLAUDE.md có đủ cụm bắt buộc', () => {
  for (const must of [
    'tiếng Việt', '## Cách trao đổi', '## Phong cách UI', '## Nguyên tắc', '**Định tuyến**',
    'flow-spec', 'flow-impact', 'flow-qa', 'flow-review', 'flow-merge', 'flow-team', 'flow-worktree', 'flow-architecture',
    'flow-feature', 'flow-bugfix', 'flow-release', 'flow-health', 'flow-publish', 'flow-maintain', 'flow-scale', 'flow-system-design', 'flow-sessions', 'flow-devin',
    'flow-business', 'flow-stack', 'nền công nghệ đầu dự án',
    'sổ chốt', 'models.mjs', 'cli-check.mjs', 'updates.mjs', 'bản xem', 'không lách',
  ]) assert.ok(text.includes(must), `thiếu "${must}"`)
})

// [f232] Một AI ngoài hỏng không được làm phiên bỏ hết AI ngoài: luật phải bảo sang AI kế tiếp còn dùng được trước worker native.
test('luật gọi AI ngoài: hỏng ⇒ sang AI kế tiếp, hết sạch mới worker native (cả researcher)', () => {
  const flat = text.replace(/\s+/g, ' ')
  assert.match(flat, /cli-check\.mjs[^.]*chưa sẵn sàng[^.]*sang AI ngoài kế còn dùng được[^.]*hết sạch mới worker native/)
  assert.doesNotMatch(flat, /chưa sẵn sàng ⇒ dùng worker native/)
  const researcher = fs.readFileSync(path.join(ROOT, 'agents', 'researcher.md'), 'utf8').replace(/\s+/g, ' ')
  assert.doesNotMatch(researcher, /chưa sẵn sàng \([^)]*\) thì bỏ/)
  assert.match(researcher, /dùng CLI còn lại/)
})

test('luật phong cách UI tách ra rules/ui-style.md, nạp theo file giao diện, CLAUDE.md trỏ tới', () => {
  const rule = fs.readFileSync(path.join(ROOT, 'rules', 'ui-style.md'), 'utf8').replaceAll('\r\n', '\n')
  assert.match(rule, /^---\npaths:\n(?: {2}- ".+"\n)+---\n/)
  assert.match(rule, /\*\*\/\*\.\{tsx,jsx,vue,svelte/)
  for (const must of ['Mỗi màn hình một việc chính', 'Nhãn 1–3 chữ', 'Bắt buộc có chữ rõ', 'màn hình trống', 'Phản hồi bằng trạng thái', 'Lỗi một dòng'])
    assert.ok(rule.includes(must), must)
  assert.ok(text.includes('~/.claude/rules/ui-style.md'))
  assert.ok(text.includes('bắt buộc có chữ rõ'))
})

test('khối AGENTS cho Codex từ CLAUDE.md + rules/ thật vẫn dưới trần 24 KiB và có luật UI', async () => {
  const { codexAgentsBlock } = await import('./lib/hostgen.mjs')
  const dir = path.join(ROOT, 'rules')
  const rules = fs.readdirSync(dir).filter((f) => f.endsWith('.md')).sort().map((f) => fs.readFileSync(path.join(dir, f), 'utf8'))
  const block = codexAgentsBlock(text, rules)
  assert.ok(block.includes('Mỗi màn hình một việc chính'))
})

test('CLAUDE.md không ghi cứng số phiên bản model (dùng tên dòng + models.mjs)', () => {
  assert.doesNotMatch(text, /gpt-\d|claude-(opus|sonnet|haiku)-\d|gemini-\d/i)
})

test('luật tư duy sản phẩm và tận dụng repo có sẵn còn đủ ở CLAUDE.md, review-brief.md và kit/evals/', () => {
  for (const must of ['đảo góc nhìn', 'người nhận', 'phần chưa kiểm', 'Tận dụng trước khi tự viết', 'kho.mjs tim', 'chi-hoc']) {
    assert.ok(text.includes(must), `CLAUDE.md thiếu "${must}"`)
  }
  const brief = fs.readFileSync(path.join(ROOT, 'workers', 'review-brief.md'), 'utf8')
  assert.match(brief, /0\. Tư duy sản phẩm/)
  assert.match(brief, /8\. Tận dụng/)
  for (const file of ['product-thinking.json', 'prior-art-reuse.json']) {
    const data = JSON.parse(fs.readFileSync(path.join(ROOT, 'kit', 'evals', file), 'utf8'))
    assert.ok(Array.isArray(data.cases) && data.cases.length >= 4, `${file} cần ≥ 4 tình huống`)
    for (const c of data.cases) {
      assert.ok(c.id && c.prompt && Array.isArray(c.must_do) && c.must_do.length > 0 && Array.isArray(c.must_not) && c.must_not.length > 0, `${file} thiếu trường ở ${c.id}`)
    }
  }
  const pa = JSON.parse(fs.readFileSync(path.join(ROOT, 'kit', 'evals', 'prior-art-reuse.json'), 'utf8'))
  assert.ok(pa.cases.some((c) => /50 dòng|gói rác/i.test(`${c.name} ${c.prompt}`)), 'prior-art-reuse.json phải có ca chiều ngược lại chống kéo gói rác')
})

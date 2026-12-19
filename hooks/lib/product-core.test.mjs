import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { parseProductCore, readProductCore } from './product-core.mjs'

function makeRepo(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'product-core-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  return dir
}

test('parseProductCore: đọc loi_san_pham khi da-duyet, cắt trần 160 ký tự, lọc ký tự điều khiển', () => {
  const ok = `---\nten_app: RunToTalk\nloi_san_pham: "Hai người khác ngôn ngữ họp và nghe hiểu nhau trực tiếp bằng giọng thật"\ntrang_thai: da-duyet\n---\n# Body\n`
  assert.equal(parseProductCore(ok), 'Hai người khác ngôn ngữ họp và nghe hiểu nhau trực tiếp bằng giọng thật')
  const comment = `---\nloi_san_pham: Giữ tồn kho đúng sau mọi đơn bán # chú thích\ntrang_thai: da-duyet\n---\n`
  assert.equal(parseProductCore(comment), 'Giữ tồn kho đúng sau mọi đơn bán')
  const quotedComment = `---\nloi_san_pham: "Giữ giọng thật #1" # ghi chú cuối dòng\ntrang_thai: da-duyet\n---\n`
  assert.equal(parseProductCore(quotedComment), 'Giữ giọng thật #1')
  const folded = `---\nloi_san_pham: >\n  Hai người khác ngôn ngữ\n  họp và nghe hiểu nhau bằng giọng thật\ntrang_thai: da-duyet\n---\n`
  assert.equal(parseProductCore(folded), 'Hai người khác ngôn ngữ họp và nghe hiểu nhau bằng giọng thật')
  const emptyBlock = `---\nloi_san_pham: >\ntrang_thai: da-duyet\n---\n`
  assert.equal(parseProductCore(emptyBlock), null)
  const long = `---\nloi_san_pham: ${'a'.repeat(200)}\ntrang_thai: da-duyet\n---\n`
  assert.equal(parseProductCore(long).length, 160)
  assert.ok(parseProductCore(long).endsWith('…'))
  const ctrl = `---\nloi_san_pham: "Giữ\u0007giọng\u001bthật"\ntrang_thai: da-duyet\n---\n`
  assert.equal(parseProductCore(ctrl), 'Giữ giọng thật')
})

test('parseProductCore: bỏ qua bản nháp, dự án cũ thiếu trường, hoặc placeholder', () => {
  assert.equal(parseProductCore(`---\nloi_san_pham: abc\ntrang_thai: nhap\n---\n`), null)
  assert.equal(parseProductCore(`---\nten_app: Cu\ntrang_thai: da-duyet\n---\nloi_san_pham: khong duoc doc tu than\n`), null)
  assert.equal(parseProductCore(`---\nloi_san_pham: <1 câu>\ntrang_thai: da-duyet\n---\n`), null)
  assert.equal(parseProductCore(`---\nloi_san_pham: —\ntrang_thai: da-duyet\n---\n`), null)
})

test('readProductCore: đọc từ docs/BUSINESS.md, bỏ qua thiếu file và junction ra ngoài docs', (t) => {
  const repo = makeRepo(t)
  assert.equal(readProductCore(repo), null)
  fs.mkdirSync(path.join(repo, 'docs'), { recursive: true })
  fs.writeFileSync(path.join(repo, 'docs', 'BUSINESS.md'), `---\nloi_san_pham: Khách đặt lịch và nhận xác nhận trong 30 giây\ntrang_thai: da-duyet\n---\n`)
  assert.equal(readProductCore(repo), 'Khách đặt lịch và nhận xác nhận trong 30 giây')

  // Junction trỏ ra ngoài repo ⇒ phải bỏ qua
  const outside = makeRepo(t)
  fs.writeFileSync(path.join(outside, 'BUSINESS.md'), `---\nloi_san_pham: bi-mat-ngoai-repo\ntrang_thai: da-duyet\n---\n`)
  const repo2 = makeRepo(t)
  fs.symlinkSync(outside, path.join(repo2, 'docs'), 'junction')
  assert.equal(readProductCore(repo2), null)
})

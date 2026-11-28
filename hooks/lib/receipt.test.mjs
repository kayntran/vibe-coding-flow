// Test cho lib/receipt.mjs: node --test hooks/lib/receipt.test.mjs
import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { RECEIPT3_KEYS, parseReceipt, receipt3Roles } from './receipt.mjs'

const FULL = 'return=done; paths=a.ts, b.ts; checks=pass 3/3; shared=không; decided=chọn Map thay mảng; unchecked=chưa chạy trên Windows; blocker=; stop'

describe('parseReceipt: đọc biên nhận', () => {
  test('đủ mục ⇒ return, fields, missing rỗng', () => {
    const r = parseReceipt(FULL, { need3: true })
    assert.equal(r.return, 'done')
    assert.deepEqual(r.fields, {
      paths: 'a.ts, b.ts', checks: 'pass 3/3', shared: 'không', decided: 'chọn Map thay mảng', unchecked: 'chưa chạy trên Windows', blocker: '',
    })
    assert.deepEqual(r.missing, [])
  })

  test('không có biên nhận / không phải chuỗi ⇒ return null; need3 thì thiếu cả ba mục', () => {
    for (const text of ['Xong rồi.', '', undefined, null, 42, 'return=unknown; stop', 'return=donezo; stop', 'return=; stop', 'return=DONE; stop']) {
      assert.deepEqual(parseReceipt(text), { return: null, fields: {}, missing: [] }, String(text))
      assert.deepEqual(parseReceipt(text, { need3: true }).missing, RECEIPT3_KEYS, String(text))
    }
  })

  test('đủ sáu giá trị return= hợp lệ', () => {
    for (const v of ['done', 'done_with_concerns', 'needs_context', 'blocked', 'green', 'red']) assert.equal(parseReceipt(`return=${v}; stop`).return, v)
  })

  test('không need3 ⇒ missing luôn rỗng dù thiếu mục', () => {
    assert.deepEqual(parseReceipt('return=done; paths=a; stop').missing, [])
  })

  test('need3: thiếu mục nào báo mục đó, theo thứ tự shared, decided, unchecked', () => {
    assert.deepEqual(parseReceipt('return=done; paths=a; checks=ok; blocker=; stop', { need3: true }).missing, ['shared', 'decided', 'unchecked'])
    assert.deepEqual(parseReceipt('return=done; shared=không; unchecked=không; stop', { need3: true }).missing, ['decided'])
    assert.deepEqual(parseReceipt('return=done_with_concerns; decided=x; stop', { need3: true }).missing, ['shared', 'unchecked'])
  })

  test('"không" là giá trị hợp lệ; để trống, chấm lửng, dấu hỏi, nguyên chỗ trống mẫu <…> thì thiếu', () => {
    assert.deepEqual(parseReceipt('return=done; shared=không; decided=không; unchecked=không; stop', { need3: true }).missing, [])
    assert.deepEqual(parseReceipt('return=done; shared=không có; decided=none; unchecked=n/a; stop', { need3: true }).missing, [])
    for (const blank of ['', ' ', '…', '...', '?', '-', '<đã đổi gì dùng chung>', '<…>', '`…`', '**…**']) {
      const r = parseReceipt(`return=done; shared=${blank}; decided=không; unchecked=không; stop`, { need3: true })
      assert.deepEqual(r.missing, ['shared'], `shared="${blank}"`)
    }
    // chỗ trống ở mục cuối cùng, sát "; stop"
    assert.deepEqual(parseReceipt('return=done; shared=không; decided=không; unchecked=; stop', { need3: true }).missing, ['unchecked'])
    assert.deepEqual(parseReceipt('return=done; shared=không; decided=không; unchecked=', { need3: true }).missing, ['unchecked'])
  })

  test('chữ có dấu < > nhưng không phải chỗ trống nguyên mẫu thì vẫn là nội dung', () => {
    assert.deepEqual(parseReceipt('return=done; shared=thêm prop <Button size>; decided=không; unchecked=không; stop', { need3: true }).missing, [])
  })

  test('needs_context / blocked ⇒ không đòi 3 mục (worker đã dừng)', () => {
    assert.deepEqual(parseReceipt('return=needs_context; paths=x.js; blocker=cần sửa x.js ngoài scope; stop', { need3: true }).missing, [])
    assert.deepEqual(parseReceipt('return=blocked; blocker=thiếu quyền; stop', { need3: true }).missing, [])
    assert.equal(parseReceipt('return=blocked; blocker=thiếu quyền; stop', { need3: true }).fields.blocker, 'thiếu quyền')
  })

  test('chỉ biên nhận CUỐI tính: mẫu lời dặn ở đầu báo cáo không che mục thiếu', () => {
    const text = 'Mẫu: return=done; shared=a; decided=b; unchecked=c; stop\nLàm xong.\nreturn=done; paths=a.ts; checks=ok; blocker=; stop'
    assert.deepEqual(parseReceipt(text, { need3: true }).missing, ['shared', 'decided', 'unchecked'])
  })

  test('biên nhận phải là dòng không rỗng CUỐI CÙNG: đoạn trích giữa báo cáo, hoặc còn dù chỉ một dòng chữ phía sau ⇒ không phải biên nhận', () => {
    const none = { return: null, fields: {}, missing: [...RECEIPT3_KEYS] }
    const middle = `Ví dụ biên nhận:\n${FULL}\nTôi chưa làm xong.\nCòn nhiều việc.\nSẽ làm tiếp.`
    assert.deepEqual(parseReceipt(middle, { need3: true }), none)
    assert.equal(parseReceipt(middle).return, null)
    // chỉ MỘT dòng báo chưa xong sau biên nhận mẫu cũng đủ để không nhận
    assert.deepEqual(parseReceipt(`${FULL}\nPhần bảo vệ chưa làm xong.`, { need3: true }), none)
    // dòng rỗng cuối thì không đếm
    assert.equal(parseReceipt(`Xong.\n${FULL}\n\n  \n`, { need3: true }).return, 'done')
    // biên nhận tách nhiều dòng: dòng cuối của khối phải là dòng cuối báo cáo
    const split = 'Xong.\nreturn=done; paths=a.ts\nshared=không\ndecided=chọn A\nunchecked=không; stop'
    assert.deepEqual(parseReceipt(split, { need3: true }).missing, [])
    assert.equal(parseReceipt(`${split}\nCảm ơn.`, { need3: true }).return, null)
    // bản trích ở giữa, biên nhận thật ở cuối ⇒ lấy bản cuối
    assert.equal(parseReceipt(`${FULL}\nSửa nốt.\nreturn=blocked; blocker=thiếu quyền; stop`).return, 'blocked')
  })

  test('dòng nằm trong khối ``` hoặc trích dẫn > không phải biên nhận', () => {
    const none = { return: null, fields: {}, missing: [...RECEIPT3_KEYS] }
    const fence = '```'
    assert.deepEqual(parseReceipt(`Mẫu:\n${fence}\n${FULL}\n${fence}`, { need3: true }), none)
    assert.deepEqual(parseReceipt(`Mẫu:\n~~~\n${FULL}\n~~~`, { need3: true }), none)
    assert.deepEqual(parseReceipt(`Mẫu:\n${fence}\n${FULL}`, { need3: true }), none, 'khối mã chưa đóng')
    assert.deepEqual(parseReceipt(`> Mẫu\n> ${FULL}`, { need3: true }), none)
    assert.deepEqual(parseReceipt(`Ghi chú\n  >${FULL}`, { need3: true }), none)
    // khối mã đã đóng rồi biên nhận thật ở cuối ⇒ nhận biên nhận cuối
    const ok = parseReceipt(`Ví dụ:\n${fence}\n${FULL}\n${fence}\nreturn=done; paths=b.ts; shared=không; decided=không; unchecked=không; stop`, { need3: true })
    assert.equal(ok.fields.paths, 'b.ts')
    // trích dẫn xong rồi biên nhận thật ở cuối
    assert.equal(parseReceipt(`> ${FULL}\n${FULL}`, { need3: true }).return, 'done')
  })

  test('dấu ; trong giá trị không cắt mục; chỉ khoá đã biết mới mở mục mới', () => {
    const r = parseReceipt('return=done; checks=ok; 3 xanh; 0 đỏ; shared=thêm export X; decided=dùng a; b; unchecked=không; stop', { need3: true })
    assert.equal(r.fields.checks, 'ok; 3 xanh; 0 đỏ')
    assert.equal(r.fields.decided, 'dùng a; b')
    assert.deepEqual(r.missing, [])
  })

  test('bọc markdown (backtick, in đậm), chữ thừa trước và sau biên nhận', () => {
    const r = parseReceipt('Cảm ơn.\nBáo cáo: `return=done; paths=a.ts; shared=không; decided=không; unchecked=không; blocker=; stop`', { need3: true })
    assert.deepEqual(r.missing, [])
    assert.equal(r.fields.unchecked, 'không')
    assert.equal(r.fields.blocker, '')
    const tail = parseReceipt('return=done; shared=không; decided=không; unchecked=không; stop. Cảm ơn bạn!', { need3: true })
    assert.equal(tail.fields.unchecked, 'không')
    const bold = parseReceipt('return=done; shared=**không**; decided="không"; unchecked=_không_; stop', { need3: true })
    assert.deepEqual(bold.fields, { shared: 'không', decided: 'không', unchecked: 'không' })
  })

  test('mục tách nhiều dòng: dòng liền sau mở bằng khoá thì nhận, câu thường thì không', () => {
    const text = 'return=done; paths=a.ts\nshared=không\ndecided=chọn A\nunchecked=không; stop'
    assert.deepEqual(parseReceipt(text, { need3: true }), {
      return: 'done', fields: { paths: 'a.ts', shared: 'không', decided: 'chọn A', unchecked: 'không' }, missing: [],
    })
    const loose = parseReceipt('return=done; paths=a.ts; shared=không; decided=không; unchecked=\nXong hết rồi nhé.', { need3: true })
    assert.equal(loose.return, null, 'còn câu thường SAU biên nhận ⇒ không phải biên nhận ở cuối')
    assert.deepEqual(parseReceipt('Xong hết rồi nhé.\nreturn=done; paths=a.ts; shared=không; decided=không; unchecked=', { need3: true }).missing, ['unchecked'])
  })

  test('mục lạ (findings=…) nằm giữa không làm mất mục kế bên', () => {
    const r = parseReceipt('return=done; findings=3; shared=không; decided=không; unchecked=không; blocker=; stop', { need3: true })
    assert.deepEqual(r.missing, [])
  })
})

describe('receipt3Roles: vai đòi biên nhận 3 mục', () => {
  test('bảng chưa có cờ receipt3 ⇒ mọi vai receipt:true trừ test-runner', () => {
    const reg = { roles: { coder: { receipt: true }, recon: { receipt: true }, 'test-runner': { receipt: true }, 'plan-reviewer': { receipt: false } } }
    assert.deepEqual([...receipt3Roles(reg)].sort(), ['coder', 'recon'])
  })

  test('bảng đã khai receipt3 ở bất kỳ vai nào ⇒ chỉ vai receipt3:true (và receipt:true)', () => {
    const reg = { roles: { coder: { receipt: true, receipt3: true }, recon: { receipt: true, receipt3: false }, 'test-runner': { receipt: true }, x: { receipt: false, receipt3: true } } }
    assert.deepEqual([...receipt3Roles(reg)], ['coder'])
  })

  test('registry hỏng/thiếu ⇒ tập rỗng, không ném', () => {
    for (const reg of [undefined, null, {}, { roles: null }]) assert.equal(receipt3Roles(reg).size, 0)
  })

  test('kit/roles.json thật: coder có, test-runner không, vai không đòi receipt không', () => {
    const file = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'kit', 'roles.json')
    const set = receipt3Roles(JSON.parse(fs.readFileSync(file, 'utf8')))
    for (const role of ['coder', 'coder-lite', 'coder-mini', 'recon', 'researcher', 'debugger', 'qa-tester', 'code-reviewer']) assert.ok(set.has(role), role)
    for (const role of ['test-runner', 'plan-reviewer', 'security-reviewer', 'sensitive-reviewer']) assert.ok(!set.has(role), role)
  })
})

// Sổ việc [spme]: luật của sổ trên kho tin T3 giả. Hook thật: hooks/so-viec-hook.test.mjs.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import * as so from './so-viec.mjs'
import { hideKeys } from './so-viec-che.mjs'
import { chay, doiSo } from '../so-viec.mjs'
import { T, may } from './fixtures/t3-gia.mjs'

const trichToiAI = (ds) => `${ds.map((_, i) => `[assistant-quote-${i + 1}]`).join(' ')}\n\n<assistant_citations>\nThe following citations refer to earlier assistant responses.\n${
  JSON.stringify(ds.map(([text, comment], i) => ({ id: `assistant-quote-${i + 1}`, citation: { version: 1, text, comment, start: 0 } })), null, 2)}\n</assistant_citations>`

test('tắt mặc định: không nhắc, không giữ phiên, không chặn lệnh', (t) => {
  const m = may(t, { bat: false })
  m.nhanTin('aaaa0001', 'làm A', 0); m.nhanTin('bbbb0002', 'làm B', 1)
  assert.equal(so.khiTin(T, 'làm B', m.o(1)), '')
  assert.equal(so.khiDung(T, m.o(2)), null)
  assert.equal(so.truocLenh(T, m.o(2)), null)
})

test('một tin ngắn lẻ loi: không tốn thêm bước, nhắc lại đúng một lần khi tin sau tới', (t) => {
  const m = may(t)
  m.nhanTin('aaaa0001', 'đang tới đâu?', 0)
  assert.equal(so.khiTin(T, 'đang tới đâu?', m.o(0)), '')
  assert.equal(so.khiDung(T, m.o(1)), null)
  m.nhanTin('bbbb0002', 'ok', 5, { run: 'r2' })
  const n = so.khiTin(T, 'ok', m.o(5))
  assert.match(n, /Tin trước \[aaaa0001\].*đang tới đâu/)
  assert.equal(so.khiDung(T, m.o(6)), null)
  m.nhanTin('cccc0003', 'tốt', 9, { run: 'r3' })
  assert.doesNotMatch(so.khiTin(T, 'tốt', m.o(9)), /aaaa0001/)
})

test('nhắn B lúc A đang dở: cả hai phải vào sổ, chưa ghi thì chưa được dừng', (t) => {
  const m = may(t)
  m.nhanTin('aaaa0001', 'sửa nút lưu', 0)
  assert.equal(so.khiTin(T, 'sửa nút lưu', m.o(0)), '')
  m.nhanTin('bbbb0002', 'thêm trang báo cáo', 2)
  const n = so.khiTin(T, 'thêm trang báo cáo', m.o(2))
  assert.match(n, /\[aaaa0001\].*sửa nút lưu/)
  assert.match(n, /\[bbbb0002\].*thêm trang báo cáo/)
  assert.match(so.khiDung(T, m.o(3)), /Tin chưa ghi sổ/)
  assert.deepEqual(so.nhan(T, ['aaaa', 'bbbb'], { viec: ['Sửa nút Lưu', 'Thêm trang báo cáo'] }, m.o(3)).them, [1, 2])
  so.doi(T, 1, 'dang-lam', null, {}, m.o(3))
  assert.match(so.khiDung(T, m.o(4)), /Việc còn mở: #1 Sửa nút Lưu · #2 Thêm trang báo cáo/)
  so.doi(T, 1, 'xong', 'đổi màu nút, đã xem trên app', {}, m.o(5))
  assert.match(so.khiDung(T, m.o(6)), /Việc còn mở: #2/)
  so.doi(T, 2, 'xong', 'thêm trang, test đạt', {}, m.o(7))
  assert.equal(so.khiDung(T, m.o(8)), null)
})

test('hook sót tin: lần dừng vẫn đối soát ra từ kho T3', (t) => {
  const m = may(t)
  m.nhanTin('aaaa0001', 'làm A', 0)
  so.khiTin(T, 'làm A', m.o(0))
  m.nhanTin('bbbb0002', 'làm B', 1) // không gọi khiTin: Codex có lúc không chạy hook cho tin chèn
  assert.match(so.khiDung(T, m.o(2)), /bbbb0002/)
})

test('không nhúc nhích ⇒ giữ tối đa 2 lần rồi thả; có tiến triển thì giữ tiếp nhưng không quá 8 lần một lượt', (t) => {
  const m = may(t)
  m.nhanTin('aaaa0001', 'a', 0)
  so.khiTin(T, 'a', m.o(0))
  so.them(T, 'việc kẹt', {}, m.o(0))
  so.nhan(T, ['aaaa'], { khong: 'đáp' }, m.o(0))
  assert.ok(so.khiDung(T, m.o(1)))
  assert.match(so.khiDung(T, m.o(2)), /lần nhắc cuối/)
  assert.equal(so.khiDung(T, m.o(3)), null)
  let giu = 0
  for (let i = 0; i < 20; i++) { so.doi(T, 1, 'cho', `ghi chú ${i}`, {}, m.o(4 + i)); if (so.khiDung(T, m.o(4 + i))) giu++ }
  assert.equal(giu, 6)
  m.nhanTin('bbbb0002', 'tiếp đi', 40, { run: 'r2' })
  so.khiTin(T, 'tiếp đi', m.o(40))
  assert.ok(so.khiDung(T, m.o(41)), 'lượt mới đếm lại')
})

test('chờ user thì được dừng; chờ việc nền chỉ có giá trị trong lượt đã khai', (t) => {
  const m = may(t)
  m.nhanTin('aaaa0001', 'x', 0)
  so.khiTin(T, 'x', m.o(0))
  so.nhan(T, ['aaaa'], { viec: ['việc một', 'việc hai'] }, m.o(0))
  so.doi(T, 1, 'cho', 'chọn màu nào', { doi: 'user' }, m.o(1))
  so.doi(T, 2, 'cho', 'đợi test chạy', { doi: 'nen' }, m.o(1))
  assert.equal(so.khiDung(T, m.o(2)), null)
  const n = so.khiTin(T, 'Delegated task done', m.o(5)) // việc nền gọi dậy
  assert.match(n, /chờ user: chọn màu nào/)
  assert.match(so.khiDung(T, m.o(6)), /#2 việc hai/)
})

test('tin dài một mình vẫn phải ghi; tin máy và tin đang xếp hàng không tính', (t) => {
  const m = may(t)
  m.nhanTin('aaaa0001', 'làm giúp tôi '.repeat(40), 0)
  assert.match(so.khiTin(T, 'làm giúp tôi', m.o(0)), /Tin chưa ghi sổ/)
  so.nhan(T, ['aaaa'], { viec: ['việc'] }, m.o(0)); so.doi(T, 1, 'xong', 'đã làm xong', {}, m.o(1))
  m.nhanTin('may00001', 'Delegated task … completed', 2, { by: 'agent' })
  m.nhanTin('hang0001', 'để sau hãy làm', 2, { run: 'r9', status: 'queued' })
  assert.equal(so.khiTin(T, 'Delegated task', m.o(2)), '')
  assert.equal(so.khiDung(T, m.o(3)), null)
  m.luot('r9', 'running')
  so.them(T, 'việc khác', {}, m.o(4))
  assert.match(so.khiTin(T, 'để sau hãy làm', m.o(4)), /hang0001/)
})

test('user quay lại trước một tin ⇒ tin đó không còn đòi ghi', (t) => {
  const m = may(t)
  m.nhanTin('aaaa0001', 'a', 0); m.nhanTin('bbbb0002', 'b', 1, { run: 'r2' })
  m.luot('r1', 'completed')
  so.khiTin(T, 'b', m.o(1))
  m.luot('r2', 'rolled_back')
  assert.equal(so.khiDung(T, m.o(2)), null)
})

test('bật giữa chừng: tính cả tin mở đầu lượt đang chạy, không lôi tin của lượt cũ', (t) => {
  const m = may(t)
  m.nhanTin('cu000001', 'chuyện hôm qua', -600, { run: 'r0', status: 'completed' })
  m.nhanTin('aaaa0001', 'việc A đang làm', -90)
  m.nhanTin('bbbb0002', 'thêm việc B', 0)
  const n = so.khiTin(T, 'thêm việc B', m.o(0))
  assert.match(n, /aaaa0001/); assert.match(n, /bbbb0002/); assert.doesNotMatch(n, /cu000001/)
})

test('sửa ý: việc đã xong mở lại, bằng chứng cũ bị bỏ; bỏ việc; làm gấp chen lên trước', (t) => {
  const m = may(t)
  m.nhanTin('aaaa0001', 'a', 0); m.nhanTin('bbbb0002', 'b', 1); m.nhanTin('cccc0003', 'c', 2)
  so.khiTin(T, 'c', m.o(2))
  so.nhan(T, ['aaaa'], { viec: ['nút xanh', 'việc thường', 'việc bỏ'] }, m.o(2))
  so.doi(T, 1, 'xong', 'đã đổi sang xanh', {}, m.o(3))
  so.nhan(T, ['bbbb'], { sua: [['1', 'nút đỏ']], bo: ['3'] }, m.o(4))
  so.nhan(T, ['cccc'], { viec: ['việc gấp'], gap: true }, m.o(5))
  const s = so.xem(T, m.o(6))
  assert.deepEqual(s.mo.map((v) => [v.so, v.ten, v.ghi_chu]), [[4, 'việc gấp', null], [1, 'nút đỏ', null], [2, 'việc thường', null]])
  assert.deepEqual(s.het.map((v) => [v.so, v.trang_thai]), [[3, 'bo']])
  assert.equal(s.tin.length, 0)
})

test('dừng hết: việc giữ trong sổ chờ user, phiên được dừng ngay', (t) => {
  const m = may(t)
  m.nhanTin('aaaa0001', 'a', 0)
  so.khiTin(T, 'a', m.o(0))
  so.nhan(T, ['aaaa'], { viec: ['v1', 'việc 2'].map((x) => x + ' dài') }, m.o(0))
  m.nhanTin('bbbb0002', 'dừng hết', 1)
  so.khiTin(T, 'dừng hết', m.o(1))
  assert.equal(so.dungHet(T, '', m.o(1)), 2)
  assert.equal(so.khiDung(T, m.o(2)), null)
  assert.equal(so.xem(T, m.o(2)).mo.length, 2)
})

test('lệnh khó đảo: tin chưa tới tay AI ⇒ chặn đúng một lần', (t) => {
  const m = may(t)
  m.nhanTin('aaaa0001', 'đẩy lên đi', 0)
  so.khiTin(T, 'đẩy lên đi', m.o(0))
  assert.equal(so.truocLenh(T, m.o(1)), null)
  m.nhanTin('bbbb0002', 'khoan, dừng đã', 2)
  assert.match(so.truocLenh(T, m.o(2)), /khoan, dừng đã/)
  assert.equal(so.truocLenh(T, m.o(3)), null)
})

test('đọc tin này không tính là đã đọc tin đến sau nó', (t) => {
  const m = may(t)
  m.nhanTin('aaaa0001', 'làm A nhé', 0); m.nhanTin('bbbb0002', 'dừng', 1)
  so.khiTin(T, 'làm A nhé', m.o(1))
  assert.match(so.truocLenh(T, m.o(2)), /bbbb0002/)
})

test('khoá: không nằm trong lời nhắc, không nằm trong file sổ; tên việc chứa khoá bị từ chối', (t) => {
  const m = may(t)
  const mk = 'Qw8zPl2mXk9rTn4vBs7y'
  m.nhanTin('aaaa0001', `mật khẩu là ${mk}\nsửa trang đăng nhập`, 0); m.nhanTin('bbbb0002', 'b', 1)
  const n = so.khiTin(T, 'b', m.o(1)) + so.khiDung(T, m.o(1)) + so.doc(T, 'aaaa', m.o(1))
  assert.ok(!n.includes(mk)); assert.match(n, /sửa trang đăng nhập/)
  const gh = `ghp_${'a1B2'.repeat(10)}`
  assert.throws(() => so.nhan(T, ['aaaa'], { viec: [`dùng ${gh}`] }, m.o(1)), /khoá bí mật/)
  so.nhan(T, ['aaaa', 'bbbb'], { viec: ['sửa đăng nhập'] }, m.o(1))
  assert.ok(!fs.readFileSync(so.soFile(m.home)).includes(mk))
  assert.equal(hideKeys('sửa màn đổi mật khẩu cho đẹp'), 'sửa màn đổi mật khẩu cho đẹp')
})

test('tin trích dẫn của T3: đọc ra ý kiến và câu được trích, không bị coi là khoá hay tin dài', (t) => {
  const m = may(t)
  const q = new URLSearchParams({ text: 'chỉ còn quyền dùng Luna (nhỏ)', start: '0', prefix: 'x'.repeat(300), comment: 'là sao?' })
  m.nhanTin('aaaa0001', `[Assistant quote](t3-citation://v1/aaf5/message%3Amsg_011CiZXKhKo3pN1Si2xsPuVA?${q})`, 0)
  assert.equal(so.khiTin(T, '[assistant-quote-1]', m.o(0)), '')
  assert.equal(so.doc(T, 'aaaa', m.o(0)), 'là sao? (về câu "chỉ còn quyền dùng Luna (nhỏ)")')
  assert.equal(hideKeys('xem msg_011CiZXKhKo3pN1Si2xsPuVA nhé'), 'xem [đã ẩn] nhé')
})

test('lỗi giữa chừng thì sổ giữ nguyên; xong phải nói đã đổi gì; mã tin sai báo rõ', (t) => {
  const m = may(t)
  m.nhanTin('aaaa0001', 'a', 0)
  so.khiTin(T, 'a', m.o(0))
  assert.throws(() => so.nhan(T, ['aaaa'], { viec: ['việc đúng'], sua: [['9', 'không có']] }, m.o(0)), /Không có việc #9/)
  assert.equal(so.xem(T, m.o(0)).mo.length, 0)
  so.nhan(T, ['aaaa'], { viec: ['việc đúng'] }, m.o(0))
  assert.throws(() => so.doi(T, 1, 'xong', 'ok', {}, m.o(0)), /đã đổi gì/)
  assert.throws(() => so.nhan(T, ['zzzz'], { khong: '' }, m.o(0)), /Không thấy tin/)
})

test('bàn giao: việc mở sang phiên nhận, phiên lạ thì không mất việc', (t) => {
  const m = may(t); const B = '22222222-aaaa-4bbb-8ccc-000000000002'
  m.nhanTin('aaaa0001', 'a', 0)
  so.khiTin(T, 'a', m.o(0)); so.nhan(T, ['aaaa'], { viec: ['việc một', 'việc hai'] }, m.o(0))
  assert.throws(() => so.chuyen(T, B, m.o(1)), /Không thấy phiên/)
  assert.throws(() => so.chuyen(T, 'thread:delegated-task:x', m.o(1)), /luồng con/)
  assert.equal(so.xem(T, m.o(1)).mo.length, 2)
  m.phien(B)
  assert.equal(so.chuyen(T, B, m.o(1)), 2)
  assert.equal(so.xem(T, m.o(1)).mo.length, 0)
  assert.deepEqual(so.xem(B, m.o(1)).mo.map((v) => v.ten), ['việc một', 'việc hai'])
})

test('luồng con không dùng sổ, trừ phiên được đánh dấu thử (nhận tin do AI gửi, bỏ thông báo xong việc)', (t) => {
  const m = may(t, { bat: false }); const C = 'thread:delegated-task:thu'
  m.phien(C)
  m.nhanTin('cccc0001', 'việc 1', 0, { by: 'agent', thread: C }); m.nhanTin('cccc0002', 'việc 2', 1, { by: 'agent', thread: C })
  m.nhanTin('cccc0003', 'xong', 1, { by: 'agent', thread: C, them: { delegatedCompletion: { taskIds: [] } } })
  so.bat(true, m.o(0))
  assert.equal(so.khiTin(C, 'việc 2', m.o(1)), '')
  so.phienThu(C, true, m.o(1))
  const n = so.khiTin(C, 'việc 2', m.o(1))
  assert.match(n, /cccc0001/); assert.match(n, /cccc0002/); assert.doesNotMatch(n, /cccc0003/)
})

test('nhắc lại sau khi nén không tính là tin mới', (t) => {
  const m = may(t)
  m.nhanTin('aaaa0001', 'a', 0)
  so.khiTin(T, 'a', m.o(0)); so.nhan(T, ['aaaa'], { viec: ['việc nền dài'] }, m.o(0))
  so.doi(T, 1, 'cho', 'đợi build', { doi: 'nen' }, m.o(1))
  assert.match(so.khiTin(T, null, m.o(2)), /việc nền dài/)
  assert.equal(so.khiDung(T, m.o(3)), null)
})

test('lệnh: đọc đối số, in sổ', (t) => {
  const m = may(t)
  m.nhanTin('aaaa0001', 'a', 0); m.nhanTin('bbbb0002', 'b', 1)
  const env = { T3CODE_THREAD_ID: T }
  const c = (...a) => chay(a, { env, ...m.o(2) })
  assert.match(c('nhan', 'aaaa,bbbb', '--viec', 'Việc "một"', '--viec', 'Việc hai'), /thêm #1, #2/)
  c('lam', '1'); c('cho', '2', 'chọn màu', '--user')
  assert.equal(c('xem'), 'Đang làm:\n  #1 Việc "một"\nĐang đợi:\n  #2 Việc hai (chờ user: chọn màu)\nXong 0 · Còn 2')
  c('xong', '1', 'đã làm và chạy test')
  assert.match(c('xem', '--het'), /xong: #1 Việc "một" — đã làm và chạy test\nXong 1 · Còn 1/)
  assert.throws(() => doiSo(['--viec']), /thiếu giá trị/)
  assert.throws(() => chay(['xem'], { env: {}, ...m.o(2) }), /chỉ chạy trong phiên T3/)
})

// ---------- soát lượt 1 ----------

test('việc nền gọi dậy hoặc chữ tin bị mod khác đổi: tin user chưa tới tay AI vẫn chặn được lệnh khó đảo', (t) => {
  const m = may(t)
  m.nhanTin('aaaa0001', 'đẩy lên đi', 0)
  so.khiTin(T, 'đẩy lên đi', m.o(0))
  m.nhanTin('bbbb0002', 'khoan, dừng đã', 1)
  so.khiTin(T, 'Delegated task … [completed]', m.o(1))
  assert.match(so.truocLenh(T, m.o(2)), /khoan, dừng đã/)
})

test('tin trích dẫn đã tới tay AI thì không chặn oan', (t) => {
  const m = may(t)
  m.nhanTin('aaaa0001', `[Assistant quote](t3-citation://v1/a/b?${new URLSearchParams({ text: 'bản này đã ổn', comment: 'đẩy lên' })})`, 0)
  so.khiTin(T, trichToiAI([['bản này đã ổn', 'đẩy lên']]), m.o(0))
  assert.equal(so.truocLenh(T, m.o(1)), null)
})

test('lượt mới thì đếm lại số lần nhắc, dù sổ chưa đổi gì', (t) => {
  const m = may(t)
  m.nhanTin('aaaa0001', 'a', 0)
  so.khiTin(T, 'a', m.o(0)); so.nhan(T, ['aaaa'], { viec: ['việc kẹt'] }, m.o(0))
  assert.ok(so.khiDung(T, m.o(1))); assert.ok(so.khiDung(T, m.o(1))); assert.equal(so.khiDung(T, m.o(1)), null)
  so.khiTin(T, 'việc nền xong', m.o(5))
  assert.match(so.khiDung(T, m.o(6)), /việc kẹt/)
})

test('bàn giao: giữ câu đang chờ user; còn tin chưa ghi thì chưa cho chuyển', (t) => {
  const m = may(t); const B = '22222222-aaaa-4bbb-8ccc-000000000002'; m.phien(B)
  m.nhanTin('aaaa0001', 'a', 0)
  so.khiTin(T, 'a', m.o(0)); so.nhan(T, ['aaaa'], { viec: ['chọn màu nút'] }, m.o(0))
  so.doi(T, 1, 'cho', 'xanh hay đỏ', { doi: 'user' }, m.o(0))
  m.nhanTin('bbbb0002', 'thêm việc nữa', 1)
  assert.throws(() => so.chuyen(T, B, m.o(1)), /chưa ghi sổ/)
  so.nhan(T, ['bbbb'], { viec: ['việc nữa'] }, m.o(1))
  assert.equal(so.chuyen(T, B, m.o(2)), 2)
  assert.deepEqual(so.xem(B, m.o(2)).mo.map((v) => [v.ten, v.doi, v.ghi_chu]), [['việc nữa', null, null], ['chọn màu nút', 'user', 'xanh hay đỏ']])
})

test('bật sổ trên phiên có tin cũ không gắn lượt nào: không lôi tin cũ', (t) => {
  const m = may(t)
  const ins = m.db.prepare("INSERT INTO orchestration_v2_projection_messages VALUES (?,?,NULL,'user',?,?)")
  for (const [id, phut] of [['cu000001', -900], ['aaaa0001', 0]]) ins.run(id, T, new Date(m.o(phut).now).toISOString(), JSON.stringify({ text: 'tin ' + id, createdBy: 'user' }))
  so.khiTin(T, 'x', m.o(0))
  assert.deepEqual(so.xem(T, m.o(0)).tin.map((x) => x.id), ['aaaa0001'])
})

test('tin tới đúng lúc AI kết thúc: chưa tới tay AI thì không bị coi là đã trả lời', (t) => {
  const m = may(t)
  m.nhanTin('aaaa0001', 'đang tới đâu?', 0)
  so.khiTin(T, 'đang tới đâu?', m.o(0)); assert.equal(so.khiDung(T, m.o(1)), null)
  m.nhanTin('bbbb0002', 'khoan', 2, { run: 'r2' })
  so.khiDung(T, m.o(2))
  assert.ok(so.xem(T, m.o(2)).tin.some((x) => x.id === 'bbbb0002' && x.trang_thai === 'moi'))
  assert.match(so.truocLenh(T, m.o(3)), /khoan/)
})

test('hai tin cùng mili giây hoặc cùng chữ đầu: chỉ tin tới tay AI được đánh dấu đã đọc', (t) => {
  const m = may(t); const dau = 'sửa giúp tôi màn báo cáo doanh thu theo tháng của cửa hàng số '
  m.nhanTin('aaaa0001', dau + 'một', 0); m.nhanTin('bbbb0002', dau + 'hai, mà khoan đẩy', 0)
  so.khiTin(T, dau + 'một', m.o(0))
  assert.match(so.truocLenh(T, m.o(1)), /bbbb0002/)
  m.nhanTin('cccc0003', 'ok', 2); m.nhanTin('dddd0004', 'ok', 3)
  so.khiTin(T, 'ok', m.o(3))
  const n = so.truocLenh(T, m.o(3)); assert.match(n, /dddd0004/); assert.doesNotMatch(n, /cccc0003/)
})

test('mật khẩu ngắn viết trong tên việc hay ghi chú cũng bị từ chối', (t) => {
  const m = may(t)
  m.nhanTin('aaaa0001', 'a', 0); so.khiTin(T, 'a', m.o(0))
  assert.throws(() => so.nhan(T, ['aaaa'], { viec: ['vào admin, mật khẩu là meo12345'] }, m.o(0)), /khoá bí mật/)
  assert.throws(() => so.nhan(T, ['aaaa'], { khong: 'password: meo12345' }, m.o(0)), /khoá bí mật/)
  so.nhan(T, ['aaaa'], { viec: ['sửa màn đổi mật khẩu'] }, m.o(0))
  assert.throws(() => so.doi(T, 1, 'xong', 'đổi token = meo12345 rồi', {}, m.o(0)), /khoá bí mật/)
})

test('bật giữa lượt đang chạy lâu, tin mới nhất lại đang xếp hàng: vẫn lấy tin mở đầu lượt', (t) => {
  const m = may(t)
  m.nhanTin('aaaa0001', 'việc A đang làm', -15)
  m.nhanTin('hang0001', 'để sau', 0, { run: 'r9', status: 'queued' })
  so.khiTin(T, null, m.o(0))
  assert.deepEqual(so.xem(T, m.o(0)).tin.map((x) => [x.id, x.hang]), [['aaaa0001', 0], ['hang0001', 1]])
})

test('ghi lại cùng một tin không nhân đôi việc', (t) => {
  const m = may(t)
  m.nhanTin('aaaa0001', 'a', 0); so.khiTin(T, 'a', m.o(0))
  so.nhan(T, ['aaaa'], { viec: ['việc một'] }, m.o(0))
  assert.throws(() => so.nhan(T, ['aaaa'], { viec: ['việc một'] }, m.o(0)), /đã ghi rồi/)
  assert.equal(so.xem(T, m.o(0)).mo.length, 1)
})

test('một phiên khác giữ khoá sổ lúc đọc kho T3 không kéo dài: phần đọc T3 nằm ngoài giao dịch', (t) => {
  const m = may(t)
  m.nhanTin('aaaa0001', 'a', 0); so.khiTin(T, 'a', m.o(0))
  const khoa = new (process.getBuiltinModule('node:sqlite').DatabaseSync)(so.soFile(m.home))
  try {
    khoa.exec('BEGIN IMMEDIATE')
    assert.equal(so.docTruoc(T, m.o(1)).tins.length, 1) // đọc được trong khi người khác đang ghi
  } finally { khoa.close() }
})

test('mã tin dài giống nhau ở đầu vẫn rút gọn thành mã riêng', (t) => {
  const m = may(t)
  m.nhanTin('message:thread:cung-mot-phien:ordinal:1', 'một', 0); m.nhanTin('message:thread:cung-mot-phien:ordinal:2', 'hai', 1)
  const ma = [...so.khiTin(T, 'hai', m.o(1)).matchAll(/\[(\w{8})\]/g)].map((x) => x[1])
  assert.equal(new Set(ma).size, 2)
  so.nhan(T, [ma[0]], { viec: ['việc một'] }, m.o(1))
  assert.equal(so.xem(T, m.o(1)).tin.length, 1)
})

// ---------- soát lượt 2 ----------

test('mới cảnh báo trước lệnh khó đảo chưa phải là đã đọc: AI dừng luôn thì tin vẫn còn trong sổ', (t) => {
  const m = may(t)
  m.nhanTin('aaaa0001', 'đẩy lên đi', 0)
  so.khiTin(T, 'đẩy lên đi', m.o(0)); so.nhan(T, ['aaaa'], { khong: 'đáp' }, m.o(0))
  m.nhanTin('bbbb0002', 'khoan đẩy', 1)
  assert.match(so.truocLenh(T, m.o(1)), /khoan đẩy/)
  assert.equal(so.khiDung(T, m.o(2)), null)
  assert.ok(so.xem(T, m.o(2)).tin.some((x) => x.id === 'bbbb0002' && x.trang_thai === 'moi'))
  so.khiTin(T, 'khoan đẩy', m.o(3)); so.khiDung(T, m.o(4))
  assert.equal(so.xem(T, m.o(4)).tin.find((x) => x.id === 'bbbb0002').trang_thai, 'tra-loi')
})

test('hai tin trích cùng một câu, khác ý kiến: phân biệt được tin nào tới tay AI', (t) => {
  const m = may(t); const cau = 'bản "này" đã ổn'
  const tin = (y) => `[Assistant quote](t3-citation://v1/a/b?${new URLSearchParams({ text: cau, comment: y })})`
  m.nhanTin('aaaa0001', tin('khoan đẩy'), 0); m.nhanTin('bbbb0002', tin('đẩy lên'), 0)
  so.khiTin(T, trichToiAI([[cau, 'đẩy lên']]), m.o(0))
  const n = so.truocLenh(T, m.o(1)); assert.match(n, /khoan đẩy/); assert.doesNotMatch(n, /bbbb0002/)
})

test('mật khẩu ba chữ số có nhãn rõ cũng bị giấu', () => {
  assert.equal(hideKeys('mật khẩu là 123'), '[dòng có khoá, đã ẩn]')
  assert.equal(hideKeys('mật khẩu là gì'), 'mật khẩu là gì')
})

test('hook khác ghi tin vào sổ ngay sau lúc đọc kho: đọc lại, không cảnh báo bằng tin trống', (t) => {
  const m = may(t)
  m.nhanTin('aaaa0001', 'a', 0); so.khiTin(T, 'a', m.o(0)); so.nhan(T, ['aaaa'], { khong: 'đáp' }, m.o(0))
  let lan = 0
  const chen = () => { if (lan++ === 0) { m.nhanTin('bbbb0002', 'khoan đẩy', 1); so.xem(T, m.o(1)) } }
  assert.match(so.truocLenh(T, { ...m.o(1), sauKhiDoc: chen }), /khoan đẩy/)
  assert.equal(lan, 2)
})

test('ảnh không chữ, tin bị che khoá: tới tay AI thì tính là đã tới, câu hỏi ngắn lượt sau không bị đòi ghi sổ', (t) => {
  const m = may(t)
  for (const [i, chu, prompt] of [[1, '', '[Image #1]'], [2, 'khoá đây Zx9Qw8zPl2mXk9rTn4vBs7yA', 'khoá đây [🔑 khóa #1]']]) {
    m.nhanTin('anh0000' + i, chu, i * 10, { run: 'a' + i })
    so.khiTin(T, prompt, m.o(i * 10)); assert.equal(so.khiDung(T, m.o(i * 10 + 1)), null)
    m.nhanTin('hoi0000' + i, 'tới đâu rồi ' + i, i * 10 + 2, { run: 'b' + i })
    assert.doesNotMatch(so.khiTin(T, 'tới đâu rồi ' + i, m.o(i * 10 + 2)), /chưa ghi sổ/)
    assert.equal(so.khiDung(T, m.o(i * 10 + 3)), null)
  }
})

test('ảnh tới lúc việc nền gọi dậy: chưa tới tay AI thì không đánh dấu nhầm', (t) => {
  const m = may(t)
  m.nhanTin('anh00001', '', 0)
  m.nhanTin('may00001', 'Delegated task x [completed]: xong', 0, { by: 'agent' })
  so.khiTin(T, 'Delegated task x [completed]: xong', m.o(0))
  so.khiTin(T, '<task-notification>xong</task-notification>', m.o(0))
  assert.match(so.truocLenh(T, m.o(1)), /ảnh hoặc file/)
})

// ---------- soát lượt 3 ----------

test('ý kiến ngắn nằm lọt trong câu trích hay trong ý kiến dài hơn: không ghép nhầm', (t) => {
  const m = may(t); const cau = 'đã đẩy lên main, ok hết'
  const tin = (y) => `[Assistant quote](t3-citation://v1/a/b?${new URLSearchParams({ text: cau, comment: y })})`
  m.nhanTin('aaaa0001', tin('ok'), 0); m.nhanTin('bbbb0002', tin('ok nhưng khoan đẩy'), 1)
  so.khiTin(T, trichToiAI([[cau, 'ok nhưng khoan đẩy']]), m.o(1))
  assert.equal(so.xem(T, m.o(1)).tin.find((x) => x.id === 'bbbb0002').thay, 2)
  const n = may(t)
  n.nhanTin('aaaa0001', tin('ok'), 0); n.nhanTin('bbbb0002', tin('ok nhưng khoan đẩy'), 0)
  so.khiTin(T, trichToiAI([[cau, 'ok']]), n.o(0))
  assert.match(so.truocLenh(T, n.o(1)), /khoan đẩy/)
})

test('dừng hết không đóng tin mới chỉ cảnh báo mà AI chưa nhận đủ', (t) => {
  const m = may(t)
  m.nhanTin('aaaa0001', 'a', 0); so.khiTin(T, 'a', m.o(0)); so.nhan(T, ['aaaa'], { viec: ['việc một'] }, m.o(0))
  m.nhanTin('bbbb0002', 'dừng '.repeat(30) + 'rồi làm tiếp việc hai', 1)
  so.truocLenh(T, m.o(1)); so.dungHet(T, 'user bảo dừng', m.o(1))
  assert.match(so.khiDung(T, m.o(2)), /bbbb0002/)
})

test('mật khẩu ba chữ cái có nhãn rõ cũng bị giấu', () => {
  for (const s of ['mật khẩu là abc', 'password: xyz', 'pin = 12']) assert.equal(hideKeys(s), '[dòng có khoá, đã ẩn]', s)
})

test('hai tin cùng chờ mà không khớp chữ tin nào: không đoán bừa là ảnh', (t) => {
  const m = may(t)
  m.nhanTin('anh00001', '', 0); m.nhanTin('chu00001', 'khoan đẩy nhé', 1)
  so.khiTin(T, 'chữ lạ do mod khác đổi', m.o(1))
  assert.match(so.truocLenh(T, m.o(2)), /anh00001.*chu00001/)
})

// ---------- soát lượt 4 ----------

const guiAnh = (ma) => `[Attached image "${ma}.jpg" is saved at: C:\\Users\\a\\.t3\\userdata\\attachments\\${ma}.jpg]`
const kemAnh = (ma) => ({ them: { attachments: [{ type: 'image', id: ma, name: 'IMG.jpg' }] } })

test('một ảnh đang chờ mà tin khác tới: không coi là đã thấy ảnh', (t) => {
  const m = may(t)
  m.nhanTin('anh00001', '', 0, kemAnh('ma-anh-1'))
  so.khiTin(T, 'chữ lạ do mod khác đổi', m.o(0))
  assert.match(so.truocLenh(T, m.o(1)), /anh00001/)
})

test('hai ảnh gửi liền: nhận ra đúng từng ảnh theo mã, tới đủ thì không cảnh báo thừa', (t) => {
  const m = may(t)
  m.nhanTin('anh00001', '', 0, kemAnh('ma-anh-1')); m.nhanTin('anh00002', '', 0, kemAnh('ma-anh-2'))
  so.khiTin(T, guiAnh('ma-anh-1'), m.o(0))
  assert.deepEqual(so.xem(T, m.o(0)).tin.map((x) => [x.id, x.thay]), [['anh00001', 2], ['anh00002', 0]])
  so.khiTin(T, guiAnh('ma-anh-2'), m.o(0))
  assert.ok(!so.truocLenh(T, m.o(1)))
})

test('T3 ghi "Resumed thread" mang tên user khi mở lại phiên: không phải tin của user', (t) => {
  const m = may(t)
  m.nhanTin('mo000001', '', 0, { them: { notification: { source: { kind: 'system' }, summary: 'Resumed thread' }, attachments: [] } })
  assert.equal(so.xem(T, m.o(0)).tin.length, 0)
})

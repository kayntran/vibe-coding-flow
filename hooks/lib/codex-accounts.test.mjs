import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { homeKey, label, listHomes, markSpent, order, quotaText, readState, runWithAccounts, waitMs, writeJsonAtomic } from './codex-accounts.mjs'

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'codex-acc-'))
function world(n = 2) {
  const home = tmp()
  const dirs = ['.codex', '.codex-2', '.codex-3'].slice(0, n)
  for (const d of [...dirs, '.codex-empty']) fs.mkdirSync(path.join(home, d))
  for (const d of dirs) fs.writeFileSync(path.join(home, d, 'auth.json'), '{}')
  const [a, b, c] = dirs.map((d) => path.join(home, d))
  return { home, a, b, c, file: path.join(home, 'state.json') }
}
const QUOTA = { status: 1, stdout: '', stderr: "user\nlàm gì đó\nERROR: You've hit your usage limit. Try again in 2 hours 30 minutes." }
const OK = { status: 0, stdout: 'xong', stderr: '' }

test('listHomes: tài khoản đang dùng trước, rồi ~/.codex-* có auth.json; thư mục không đăng nhập bị bỏ', () => {
  const w = world()
  assert.deepEqual(listHomes({ env: {}, home: w.home }), [w.a, w.b])
  assert.deepEqual(listHomes({ env: { CODEX_HOME: w.b }, home: w.home }), [w.b, w.a])
  assert.deepEqual(listHomes({ env: { FLOW_CODEX_HOMES: [w.b, path.join(w.home, '.codex-empty')].join(path.delimiter) }, home: w.home }), [w.b])
  assert.equal(label(w.a), '1')
  assert.equal(label(w.b), '2')
})

test('waitMs đọc giờ mở lại, không đọc được ⇒ 1 giờ', () => {
  assert.equal(waitMs('try again in 2 hours 30 minutes'), 2.5 * 3600_000)
  assert.equal(waitMs('Usage limit reached. Try again in 3 days.'), 3 * 86_400_000)
  assert.equal(waitMs('usage limit'), 3600_000)
  const now = new Date(2026, 10, 8, 15, 0).getTime()
  const msg = "You've hit your usage limit. Upgrade to Plus to continue using Codex, or try again at Dec 5th, 2026 1:53 PM."
  assert.equal(waitMs(msg, now), new Date(2026, 11, 5, 13, 53).getTime() - now, 'ngày mở lại cụ thể (giờ máy)')
  assert.equal(waitMs('try again at Jan 1st, 2020 1:00 PM', now), 3600_000, 'ngày đã qua ⇒ 1 giờ')
  assert.equal(waitMs('Try again at Dec 5th, 2026 1:53 PM UTC.', now), Date.UTC(2026, 11, 5, 13, 53) - now, 'có múi giờ ⇒ theo múi giờ đó')
})

test('homeKey: Windows không phân biệt hoa thường (sổ ghi C:/Users/admin vẫn khớp C:\\Users\\Admin), máy khác giữ nguyên', () => {
  assert.equal(homeKey('C:/Users/admin/.codex-2', 'win32'), homeKey('C:\\Users\\Admin\\.codex-2', 'win32'))
  assert.notEqual(homeKey('/home/A/.codex', 'linux'), homeKey('/home/a/.codex', 'linux'))
  const w = world()
  const now = 1000
  markSpent(w.a.toUpperCase(), 'ERROR: usage limit', { file: w.file, now })
  if (process.platform === 'win32') {
    assert.equal(order([w.a, w.b], readState(w.file), now).live[0], w.b, 'mục ghi bằng chữ hoa vẫn được nhận')
    assert.equal(Object.keys(readState(w.file)).length, 1)
  }
})

test('markSpent: ghi tài khoản hết lượt tới ngày mở lại; giữ mục tài khoản khác', () => {
  const w = world()
  fs.writeFileSync(w.file, JSON.stringify({ [w.b]: { until: 1 } }))
  const now = new Date(2026, 10, 8, 15, 0).getTime()
  const until = markSpent(w.a, 'ERROR: try again at Dec 5th, 2026 1:53 PM', { file: w.file, now })
  assert.equal(until, new Date(2026, 11, 5, 13, 53).getTime())
  assert.equal(readState(w.file)[homeKey(w.a)].until, until)
  assert.ok(readState(w.file)[w.b])
})

test('quotaText: chỉ dòng lỗi cuối của Codex; chữ "usage limit" trong prompt/nhật ký hay 429 thoáng qua không tính', () => {
  assert.match(quotaText(QUOTA), /usage limit/)
  assert.equal(quotaText({ status: 1, stdout: '', stderr: 'user\nsửa QUOTA_RE cho "usage limit"\nERROR: stream disconnected' }), null)
  assert.equal(quotaText({ status: 1, stdout: '', stderr: 'ERROR: rate limit exceeded, retrying (429 Too Many Requests)' }), null)
  assert.equal(quotaText({ ...QUOTA, timedOut: true }), null)
})

test('hết lượt ⇒ sang tài khoản kế, báo một dòng, nhớ tài khoản đã hết; lần sau dùng thẳng tài khoản còn lượt', async () => {
  const w = world()
  const calls = []
  const say = []
  const run = async (env) => { calls.push(env.CODEX_HOME); return env.CODEX_HOME === w.a ? QUOTA : OK }
  const r = await runWithAccounts(run, { env: {}, home: w.home, file: w.file, say: (s) => say.push(s), now: () => 1000 })
  assert.equal(r.status, 0)
  assert.equal(r.home, w.b)
  assert.deepEqual(calls, [w.a, w.b])
  assert.deepEqual(say, ['Codex: tài khoản 1 hết lượt ⇒ đã chuyển sang tài khoản 2.'])
  assert.equal(readState(w.file)[homeKey(w.a)].until, 1000 + 2.5 * 3600_000)

  calls.length = 0
  await runWithAccounts(run, { env: {}, home: w.home, file: w.file, now: () => 2000 })
  assert.deepEqual(calls, [w.b], 'tài khoản 1 còn trong giờ hết lượt ⇒ không thử lại')

  calls.length = 0
  await runWithAccounts(async (env) => { calls.push(env.CODEX_HOME); return OK }, { env: {}, home: w.home, file: w.file, now: () => 1000 + 3 * 3600_000 })
  assert.deepEqual(calls, [w.a], 'qua giờ mở lại ⇒ tài khoản 1 dùng lại, sổ được xoá')
  assert.equal(readState(w.file)[homeKey(w.a)], undefined)
})

test('tài khoản còn lượt duy nhất cũng hết ⇒ không gọi thêm vào tài khoản đã biết là hết lượt', async () => {
  const w = world(3)
  fs.writeFileSync(w.file, JSON.stringify({ [w.b]: { until: 9e15 }, [w.c]: { until: 9e15 } }))
  const calls = []
  const say = []
  const r = await runWithAccounts(async (env) => { calls.push(env.CODEX_HOME); return QUOTA }, { env: {}, home: w.home, file: w.file, say: (s) => say.push(s) })
  assert.deepEqual(calls, [w.a])
  assert.equal(r.quota, true)
  assert.match(say.at(-1), /tài khoản 1 cũng hết lượt/)
  assert.ok(readState(w.file)[w.b], 'mục của tài khoản khác giữ nguyên khi ghi sổ')
})

test('lỗi khác hết lượt ⇒ dừng ngay, không đốt tài khoản khác', async () => {
  const w = world()
  const calls = []
  const r = await runWithAccounts(async (env) => { calls.push(env.CODEX_HOME); return { status: 1, stdout: '', stderr: 'ERROR: ECONNRESET' } },
    { env: {}, home: w.home, file: w.file })
  assert.equal(r.status, 1)
  assert.deepEqual(calls, [w.a])
})

test('mọi tài khoản hết lượt ⇒ báo hết, kết quả đánh dấu quota; ok() riêng: exit 0 mà không ra kết quả vẫn xét dòng lỗi', async () => {
  const w = world()
  const say = []
  const r = await runWithAccounts(async () => ({ ...QUOTA, status: 0 }), { env: {}, home: w.home, file: w.file, ok: (x) => x.stdout === 'xong', say: (s) => say.push(s) })
  assert.equal(r.quota, true)
  assert.match(say.at(-1), /tài khoản 2 cũng hết lượt/)
  assert.equal(order([w.a, w.b], readState(w.file), Date.now()).live.length, 0)
  const again = []
  await runWithAccounts(async (env) => { again.push(env.CODEX_HOME); return OK }, { env: {}, home: w.home, file: w.file, say: (s) => again.push(s) })
  assert.equal(again.filter((x) => !x.startsWith('Codex:')).length, 1, 'hết cả ⇒ chỉ thử một tài khoản mở lại sớm nhất')
})

test('không có tài khoản nào ⇒ chạy một lần với env sẵn có', async () => {
  const home = tmp()
  const r = await runWithAccounts(async (env) => ({ ...OK, seen: env.CODEX_HOME }), { env: { X: '1' }, home, file: path.join(home, 's.json') })
  assert.equal(r.home, null)
  assert.equal(r.seen, undefined)
})

test('waitMs [jp99]: đơn vị giây (Antigravity "Resets in 30h20m57s", "in 45s" vẫn tối thiểu 1 phút)', () => {
  assert.equal(waitMs('You have reached the quota for this model. Resets in 30h20m57s.'), (30 * 3600 + 20 * 60 + 57) * 1000)
  assert.equal(waitMs('try again in 45s'), 60_000, 'dưới 1 phút ⇒ 1 phút')
  assert.equal(waitMs('Try again in 1 minute 30 seconds'), 90_000)
  assert.equal(waitMs('resets in 2 hrs 10 secs'), 2 * 3600_000 + 10_000)
  assert.equal(waitMs('Usage limit. Try again in 2 days.'), 2 * 86_400_000, 'ca cũ giữ nguyên')
})

test('waitMs [jp99]: mốc ISO 8601 một mình hoặc sau at/until/resets; mốc đã qua hay mốc giờ nhật ký không tính', () => {
  const now = Date.UTC(2026, 11, 18, 0, 0)
  assert.equal(waitMs('2026-12-20T15:30:00Z', now), Date.UTC(2026, 11, 20, 15, 30) - now)
  assert.equal(waitMs('2026-12-20T15:30:00+07:00', now), Date.UTC(2026, 11, 20, 8, 30) - now)
  assert.equal(waitMs('Quota reached, resets at 2026-12-20T15:30:00Z.', now), Date.UTC(2026, 11, 20, 15, 30) - now)
  assert.equal(waitMs('limit hit until 2026-12-19T00:00:00Z', now), 86_400_000)
  assert.equal(waitMs('2026-12-20T15:30:00', now), new Date(2026, 11, 20, 15, 30).getTime() - now, 'không có múi ⇒ giờ máy')
  assert.equal(waitMs('2026-12-01T00:00:00Z', now), 3600_000, 'mốc đã qua ⇒ 1 giờ')
  assert.equal(waitMs('2026-12-18T00:00:30Z', now), 60_000, 'sát giờ ⇒ tối thiểu 1 phút')
  assert.equal(waitMs('2026-12-17T23:59:00Z ERROR: usage limit. Try again in 2 hours.', now), 2 * 3600_000, 'mốc giờ đầu dòng nhật ký không phải giờ mở lại')
  assert.equal(waitMs('2027-12-20T15:30:00Z', now), 40 * 86_400_000, 'tối đa 40 ngày')
})

test('waitMs [jp99]: chỉ một khoảng thời gian (--den của user/script): "30m", "2h15m", "30h20m57s", "1d 2h"', () => {
  assert.equal(waitMs('30m'), 30 * 60_000)
  assert.equal(waitMs('2h15m'), (2 * 60 + 15) * 60_000)
  assert.equal(waitMs('30h20m57s'), (30 * 3600 + 20 * 60 + 57) * 1000)
  assert.equal(waitMs('1d 2h'), 26 * 3600_000)
  assert.equal(waitMs(' in 45 minutes '), 45 * 60_000)
  assert.equal(waitMs('0m'), 60_000)
  assert.equal(waitMs('90d'), 40 * 86_400_000)
  assert.equal(waitMs('ERROR: 5 sessions open'), 3600_000, 'số kèm chữ trong câu lỗi không phải khoảng thời gian')
  assert.equal(waitMs('try again in 2 months'), 3600_000, '"months" không phải phút')
})

test('waitMs [jp99]: giờ không kèm ngày ("try again at 9:38 PM", "Resets at 21:38", "resets at 9pm (UTC)") ⇒ lần tới giờ đó, đã qua ⇒ ngày mai', () => {
  const now = new Date(2026, 11, 18, 19, 14).getTime() // 19:14 giờ máy
  const at = (h, m, s = 0, dayPlus = 0) => new Date(2026, 11, 18 + dayPlus, h, m, s).getTime() - now
  assert.equal(waitMs("ERROR: You've hit your usage limit. Upgrade to Pro, or try again at 9:38 PM.", now), at(21, 38), 'lỗi thật của Codex 18/12')
  assert.equal(waitMs('Resets at 21:38', now), at(21, 38))
  assert.equal(waitMs('Resets at 21:38:30.', now), at(21, 38, 30))
  assert.equal(waitMs('usage limit, try again 9:38 pm', now), at(21, 38), 'không có "at", chữ thường')
  assert.equal(waitMs('Try again at 6:00 AM', now), at(6, 0, 0, 1), 'giờ đã qua hôm nay ⇒ ngày mai')
  assert.equal(waitMs('Resets at 19:14', now), at(19, 14, 0, 1), 'đúng bằng giờ hiện tại ⇒ ngày mai')
  assert.equal(waitMs('try again at 12:30 AM', now), at(0, 30, 0, 1), '12 AM = 0 giờ')
  assert.equal(waitMs('try again at 12:30 PM', now), at(12, 30, 0, 1), '12 PM = 12 giờ')
  const u = Date.UTC(2026, 11, 18, 12, 14) // 12:14 UTC
  assert.equal(waitMs('resets at 9pm (UTC)', u), Date.UTC(2026, 11, 18, 21, 0) - u, 'múi giờ ghi trong chuỗi')
  assert.equal(waitMs('Resets at 10:00 UTC', u), Date.UTC(2026, 11, 19, 10, 0) - u, 'đã qua theo UTC ⇒ ngày mai theo UTC')
  assert.equal(waitMs('Resets at 21:38 +07:00', u), Date.UTC(2026, 11, 18, 14, 38) - u, 'múi +07:00')
  assert.equal(waitMs('Resets at 01:00 (GMT-0500)', u), Date.UTC(2026, 11, 19, 6, 0) - u, 'GMT-0500: 01:00 hôm nay đã qua ⇒ 01:00 ngày mai giờ -05')
  assert.equal(waitMs('try again at 9:00 PM UTC+7', u), Date.UTC(2026, 11, 18, 14, 0) - u, 'UTC+7')
  assert.equal(waitMs('Resets at 13:00 +25:00', u), 3600_000, 'múi sai ⇒ không đoán, 1 giờ')
  assert.equal(waitMs('21:38', now), at(21, 38), '--den chỉ giờ')
  assert.equal(waitMs('9:38 PM', now), at(21, 38))
  assert.equal(waitMs('try again at 9', now), 3600_000, 'không phút, không AM/PM ⇒ không phải giờ')
  assert.equal(waitMs('try again at 25:00', now), 3600_000, 'giờ sai ⇒ 1 giờ')
  assert.equal(waitMs('try again at 13:00 PM', now), 3600_000, '13 PM sai ⇒ 1 giờ')
  assert.equal(waitMs('Try again in 2 hours.', now), 2 * 3600_000, 'khoảng thời gian không bị nhánh giờ bắt nhầm')
})

test('waitMs [jp99]: mốc ISO trong dòng nhật ký thường ("failed at <ISO>", "valid until <ISO>") không phải giờ mở lại', () => {
  const now = Date.UTC(2026, 11, 18, 0, 0)
  assert.equal(waitMs('ERROR: failed at 2026-12-18T12:00:05Z: usage limit. Try again in 3 hours.', now), 3 * 3600_000)
  assert.equal(waitMs('Token valid until 2026-12-25T00:00:00Z. Usage limit hit. Try again in 2 hours.', now), 2 * 3600_000)
  assert.equal(waitMs('started after 2026-12-19T00:00:00Z, usage limit', now), 3600_000)
  assert.equal(waitMs('Try again after 2026-12-19T00:00:00Z', now), 86_400_000)
  assert.equal(waitMs('Available again on 2026-12-19T00:00:00Z', now), 86_400_000)
  assert.equal(waitMs('quota exceeded until 2026-12-19T00:00:00Z', now), 86_400_000)
  assert.equal(waitMs('account blocked until 2026-12-19T06:00:00Z', now), 30 * 3600_000)
})

test('waitMs [jp99]: dấu nối khoảng thời gian chỉ là phẩy / "and" / khoảng trắng; ngày-giờ cụ thể nhận cả giây', () => {
  assert.equal(waitMs('30m dan'), 3600_000, '"dan" không phải dấu nối')
  assert.equal(waitMs('30m nd'), 3600_000)
  assert.equal(waitMs('2 hours and 30 minutes'), 2.5 * 3600_000)
  assert.equal(waitMs('try again in 2 hours, and 30 minutes'), 2.5 * 3600_000)
  assert.equal(waitMs('1d, 2h, 3m'), (26 * 60 + 3) * 60_000)
  assert.equal(waitMs(`30m${' '.repeat(5000)}x`), 3600_000, 'chuỗi dài khoảng trắng không làm treo regex')
  const now = Date.UTC(2026, 11, 18, 0, 0)
  assert.equal(waitMs('Try again at Dec 20th, 2026 1:53:45 PM UTC.', now), Date.UTC(2026, 11, 20, 13, 53, 45) - now)
  assert.equal(waitMs('try again at Dec 20th, 2026 1:53 PM UTC', now), Date.UTC(2026, 11, 20, 13, 53) - now, 'không giây vẫn như cũ')
})

test('waitMs: ngày cụ thể nhận độ lệch sau GMT/UTC thay vì cắt cụt ở GMT/UTC', () => {
  const now = Date.UTC(2026, 11, 18, 0, 0)
  assert.equal(waitMs('Try again at Dec 20th, 2026 1:53 PM GMT-0500', now), Date.UTC(2026, 11, 20, 18, 53) - now)
  assert.equal(waitMs('try again at Dec 20th, 2026 1:53 PM UTC+07:00.', now), Date.UTC(2026, 11, 20, 6, 53) - now)
  assert.equal(waitMs('Resets on Dec 20, 2026 13:53 (UTC+7)', now), Date.UTC(2026, 11, 20, 6, 53) - now, 'múi trong ngoặc, không phút')
  assert.equal(waitMs('Try again at Dec 20th, 2026 1:53 PM +05:30', now), Date.UTC(2026, 11, 20, 8, 23) - now)
  assert.equal(waitMs('Try again at Dec 20th, 2026 1:53 PM GMT+25:00', now), 3600_000, 'múi sai ⇒ không đoán, 1 giờ')
})

test('waitMs: giờ trần bắt buộc :phút hoặc AM/PM (cụm "resets 1/day" không chiếm chỗ); tên múi lạ ⇒ không coi là giờ máy', () => {
  const now = new Date(2026, 11, 18, 19, 14).getTime()
  const at = (h, m) => new Date(2026, 11, 18, h, m).getTime() - now
  assert.equal(waitMs('You hit limit (resets 1/day). Try again at 9:38 PM.', now), at(21, 38))
  assert.equal(waitMs('Resets 2x daily. Resets at 21:38', now), at(21, 38))
  assert.equal(waitMs('Resets at 9:38 PM PST', now), 3600_000, 'PST không quy đổi được ⇒ 1 giờ, không lấy giờ máy')
  assert.equal(waitMs('resets at 21:38 (America/New_York)', now), 3600_000)
  assert.equal(waitMs('Try again at Dec 20th, 2026 1:53 PM EST', now), 3600_000, 'ngày cụ thể kèm múi lạ cũng vậy')
  assert.equal(waitMs('Resets at 9:38 PM PST, or try again at 21:40', now), at(21, 40), 'mốc sau đọc được thì dùng mốc sau')
  assert.equal(waitMs('try again at 9:38 PM. Upgrade to Pro', now), at(21, 38), 'chữ in hoa ở câu sau không phải múi')
})

test('waitMs: không loại nhầm múi số kèm nhãn (PST/ICT), không ăn nhầm 09:00-10:00 / -10000 / UTCX, và không ReDoS', () => {
  const nowUtc = Date.UTC(2026, 11, 18, 0, 0)
  assert.equal(waitMs('Try again at Dec 20th, 2026 1:53 PM -0800 (PST)', nowUtc), Date.UTC(2026, 11, 20, 21, 53) - nowUtc)
  assert.equal(waitMs('Try again at Dec 20th, 2026 1:53 PM +07:00 (ICT)', nowUtc), Date.UTC(2026, 11, 20, 6, 53) - nowUtc)
  assert.equal(waitMs('Try again on Dec 20th, 2026 UTC', nowUtc), Date.UTC(2026, 11, 20, 0, 0) - nowUtc)
  assert.equal(waitMs('Try again at Dec 20, 2026 1:53 PM PST, or try again at Dec 20, 2026 21:53 UTC', nowUtc), Date.UTC(2026, 11, 20, 21, 53) - nowUtc)
  const nowLocal = new Date(2026, 11, 18, 8, 0).getTime()
  const local9 = new Date(2026, 11, 18, 9, 0).getTime() - nowLocal
  assert.equal(waitMs('Resets at 9:38 PM +07:00 (Asia/Ho_Chi_Minh)', nowUtc), Date.UTC(2026, 11, 18, 14, 38) - nowUtc)
  assert.equal(waitMs('Resets at 09:00-10:00', nowLocal), local9, 'khoảng 09:00-10:00 không bị hiểu -10:00 là UTC-10')
  assert.equal(waitMs('Resets at 09:00 -10000', nowLocal), local9, 'ranh giới TZ không cắt -1000 từ -10000')
  assert.equal(waitMs('Resets at 09:00 UTCX', nowLocal), 3600_000, 'UTCX là tên múi lạ ⇒ mặc định 1 giờ, không cắt UTC')
  const t0 = Date.now()
  assert.equal(waitMs('21:38' + ' '.repeat(50_000) + '!', nowLocal), 3600_000)
  assert.equal(waitMs('try again at Dec 20, 2026 13:53' + ' '.repeat(50_000) + '!', nowUtc), Date.parse('Dec 20, 2026 13:53') - nowUtc)
  assert.ok(Date.now() - t0 < 500, 'không backtracking bậc 2 trên chuỗi 50k khoảng trắng')
})

test('writeJsonAtomic [jp99]: tên file tạm có hậu tố ngẫu nhiên; Windows rename bị khoá thoáng qua (EPERM/EACCES/EBUSY) ⇒ thử lại rồi thành công', () => {
  const d = tmp()
  const f = path.join(d, 's.json')
  const seen = []
  let fails = 2
  const flaky = (from, to) => {
    seen.push(path.basename(from))
    if (fails-- > 0) throw Object.assign(new Error('EPERM: operation not permitted, rename'), { code: fails ? 'EPERM' : 'EBUSY' })
    fs.renameSync(from, to)
  }
  writeJsonAtomic(f, { a: 1 }, { platform: 'win32', rename: flaky })
  assert.deepEqual(readState(f), { a: 1 })
  assert.equal(seen.length, 3, 'hai lần khoá thoáng qua + một lần thành công')
  assert.match(seen[0], /^s\.json\.\d+\.\d+\.[0-9a-f]{8}\.tmp$/)
  assert.deepEqual(fs.readdirSync(d), ['s.json'])

  let calls = 0
  const always = () => { calls++; throw Object.assign(new Error('EACCES'), { code: 'EACCES' }) }
  assert.throws(() => writeJsonAtomic(f, { b: 2 }, { platform: 'win32', rename: always }), /EACCES/)
  assert.equal(calls, 20, 'khoá mãi ⇒ dừng sau 20 lần, ném lỗi')
  assert.deepEqual(fs.readdirSync(d), ['s.json'], 'file tạm đã dọn')

  calls = 0
  assert.throws(() => writeJsonAtomic(f, { b: 2 }, { platform: 'linux', rename: always }), /EACCES/)
  assert.equal(calls, 1, 'ngoài Windows không thử lại')
  calls = 0
  const other = () => { calls++; throw Object.assign(new Error('ENOSPC'), { code: 'ENOSPC' }) }
  assert.throws(() => writeJsonAtomic(f, { b: 2 }, { platform: 'win32', rename: other }), /ENOSPC/)
  assert.equal(calls, 1, 'lỗi khác khoá ⇒ không thử lại')
  assert.deepEqual(readState(f), { a: 1 })
})

test('writeJsonAtomic [jp99]: đích là thư mục ⇒ hỏng ngay, không chờ thử lại (Windows báo EPERM)', () => {
  const d = tmp()
  const dirAsFile = path.join(d, 'la-thu-muc')
  fs.mkdirSync(dirAsFile)
  let calls = 0
  const eperm = () => { calls++; throw Object.assign(new Error('EPERM'), { code: 'EPERM' }) }
  const t0 = Date.now()
  assert.throws(() => writeJsonAtomic(dirAsFile, { x: 1 }, { platform: 'win32', rename: eperm }), /EPERM/)
  assert.equal(calls, 1)
  assert.ok(Date.now() - t0 < 200, 'không ngủ chờ')
  assert.deepEqual(fs.readdirSync(d), ['la-thu-muc'])
})

test('writeJsonAtomic [jp99]: nhiều tiến trình cùng ghi và đọc một sổ ⇒ không tiến trình nào lỗi (EPERM trên Windows), sổ luôn là JSON hợp lệ', { timeout: 60_000 }, async () => {
  const d = tmp()
  const f = path.join(d, 'sổ.json')
  const lib = new URL('./codex-accounts.mjs', import.meta.url).href
  const script = `
    const { writeJsonAtomic, readState } = await import(${JSON.stringify(lib)})
    const [file, id] = process.argv.slice(1)
    for (let i = 0; i < 60; i++) {
      writeJsonAtomic(file, { id, i, pad: 'x'.repeat(2000) })
      const s = readState(file)
      if (typeof s.i !== 'number') throw new Error('đọc ra sổ hỏng: ' + JSON.stringify(s).slice(0, 80))
    }`
  const { spawn } = await import('node:child_process')
  const runs = Array.from({ length: 6 }, (_, id) => new Promise((resolve) => {
    const p = spawn(process.execPath, ['--input-type=module', '-e', script, f, String(id)], { stdio: ['ignore', 'ignore', 'pipe'], windowsHide: true })
    let err = ''
    p.stderr.on('data', (b) => { err += b })
    p.on('close', (code) => resolve({ code, err }))
  }))
  for (const r of await Promise.all(runs)) assert.equal(r.code, 0, r.err)
  assert.equal(typeof readState(f).i, 'number')
  assert.deepEqual(fs.readdirSync(d), ['sổ.json'], 'không sót file tạm')
})

test('writeJsonAtomic: ghi qua file tạm rồi rename, không để sót file tạm; lỗi ⇒ ném và dọn file tạm', () => {
  const d = tmp()
  const f = path.join(d, 'sub', 's.json')
  writeJsonAtomic(f, { a: 1 })
  writeJsonAtomic(f, { b: 2 })
  assert.deepEqual(readState(f), { b: 2 })
  assert.deepEqual(fs.readdirSync(path.dirname(f)), ['s.json'])
  const dirAsFile = path.join(d, 'la-thu-muc')
  fs.mkdirSync(dirAsFile)
  assert.throws(() => writeJsonAtomic(dirAsFile, { x: 1 }))
  assert.deepEqual(fs.readdirSync(d).sort(), ['la-thu-muc', 'sub'])
})

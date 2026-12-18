// T3 Code [445w][c2sg]: nhận diện phiên, đọc tài khoản AI của T3, chia làn Codex ⇄ Gemini và xoay tài khoản.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { clearT3Spent, laneTargets, listT3Spent, markT3Spent, readT3State, spentUntil, t3Providers, t3Session, t3StatePath } from './t3.mjs'
import { conLai, conLuot, giao, hetLuot, trangThai } from '../t3.mjs'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

test('t3Session: T3CODE_THREAD_ID ⇒ trong T3; id luồng con delegate_task ⇒ child; Paseo thắng', () => {
  assert.deepEqual(t3Session({}), { inT3: false, child: false, threadId: '' })
  assert.equal(t3Session({ T3CODE_THREAD_ID: 'mcp:abc' }).inT3, true)
  assert.equal(t3Session({ T3CODE_THREAD_ID: 'mcp:abc' }).child, false)
  assert.equal(t3Session({ T3CODE_THREAD_ID: 'thread:delegated-task:command%3Ax' }).child, true)
  assert.equal(t3Session({ T3CODE_THREAD_ID: 'mcp:abc', PASEO_AGENT_ID: 'p1' }).inT3, false)
})

test('t3Providers: bỏ tài khoản tắt; file hỏng ⇒ []', () => {
  const read = () => JSON.stringify({ providerInstances: { codex: { driver: 'codex', displayName: 'A' }, grok: { driver: 'grok', enabled: false }, antigravity: { driver: 'antigravity', displayName: 'g1', enabled: true } } })
  assert.deepEqual(t3Providers({ home: '/h', read }).map((p) => p.id), ['codex', 'antigravity'])
  assert.deepEqual(t3Providers({ home: '/h', read: () => '{' }), [])
})

test('t3Providers: tài khoản dự phòng của T3 (fallbackModelSelection) không chia làn, trừ khi là tài khoản duy nhất cùng loại', () => {
  const s = (fb) => () => JSON.stringify({ fallbackModelSelection: { instanceId: fb, model: 'm' }, providerInstances: { claudeAgent: { driver: 'claudeAgent' }, claudeAgent_acc3: { driver: 'claudeAgent' }, codex: { driver: 'codex' } } })
  assert.deepEqual(t3Providers({ home: '/h', read: s('claudeAgent_acc3') }).map((p) => p.id), ['claudeAgent', 'codex'])
  assert.deepEqual(t3Providers({ home: '/h', read: s('codex') }).map((p) => p.id), ['claudeAgent', 'claudeAgent_acc3', 'codex'])
})

const P = [
  { id: 'codex', driver: 'codex', name: 'avony' },
  { id: 'ag1', driver: 'antigravity', name: 'g1' }, { id: 'ag2', driver: 'antigravity', name: 'g2' }, { id: 'ag3', driver: 'antigravity', name: 'g3' },
  { id: 'cl1', driver: 'claudeAgent', name: 'c1' },
  { id: 'acpRegistry_factory_droid', driver: 'acpRegistry', name: 'f' },
]
const CODER = [
  { bac: 0, host: 'codex', line: 'sol', effort: 'medium', model: 'gpt-6.2-sol', runner: 'codex' },
  { bac: 1, host: 'codex', line: 'sol', effort: 'xhigh', model: 'gpt-6.2-sol', runner: 'codex' },
  { bac: 2, host: 'droid', line: 'sol', effort: 'medium', model: 'gpt-6.1-sol', runner: 'skip' }, // máy thiếu hydrogen cho droid
  { bac: 3, host: 'claude', line: 'sonnet', effort: 'medium', model: 'sonnet', runner: 'claude' },
]
const ids = (r) => r.map((b) => `${b.target.providerInstanceId}:${b.target.model}`)

test('coder: làn lẻ Codex trước, làn chẵn Gemini Hydrogen trước (bảng xin droid:hydrogen ⇒ Antigravity), Claude luôn cuối, bỏ bậc trùng', () => {
  const w = { droid: 'hydrogen' }
  assert.deepEqual(ids(laneTargets(CODER, P, 1, w)), ['codex:gpt-6.2-sol', 'ag1:gemini-4-hydrogen', 'cl1:claude-sonnet'])
  assert.deepEqual(ids(laneTargets(CODER, P, 2, w)), ['ag2:gemini-4-hydrogen', 'codex:gpt-6.2-sol', 'cl1:claude-sonnet'])
  assert.deepEqual(ids(laneTargets(CODER, P, 4, w)), ['ag1:gemini-4-hydrogen', 'codex:gpt-6.2-sol', 'cl1:claude-sonnet']) // xoay 3 tài khoản
  const first = laneTargets(CODER, P, 1, w)[0]
  assert.deepEqual(first.target.options, { reasoningEffort: 'medium' })
  assert.match(laneTargets(CODER, P, 1, w)[2].note, /orchestrator_capabilities/)
})

test('không có dòng bảng xin ⇒ Factory dòng khác qua acpRegistry; thiếu tài khoản T3 ⇒ bỏ bước đó', () => {
  assert.deepEqual(ids(laneTargets(CODER, P, 1)), ['codex:gpt-6.2-sol', 'acpRegistry_factory_droid:gpt-6.1-sol', 'cl1:claude-sonnet'])
  assert.deepEqual(ids(laneTargets(CODER, P.filter((p) => p.driver !== 'codex'), 1, { droid: 'hydrogen' })), ['ag1:gemini-4-hydrogen', 'cl1:claude-sonnet'])
})

test('mức suy nghĩ đúng khoá của từng nhà cung cấp; bậc skip không phải droid (grok) bị bỏ', () => {
  const steps = [
    { bac: 0, host: 'agy', line: 'hydrogen', effort: 'medium', model: 'gemini-4-hydrogen-medium', runner: 'agy' },
    { bac: 3, host: 'grok', line: 'grok', effort: null, model: 'grok-4.7', runner: 'skip' },
  ]
  const r = laneTargets(steps, P, 1)
  assert.deepEqual(r.map((b) => b.target), [{ providerInstanceId: 'ag1', model: 'gemini-4-hydrogen', options: { thought_level: 'medium' } }])
})

test('giao(): dùng dòng bảng xin của vai và --bac bỏ bậc đầu', () => {
  const roles = { roles: { coder: { chain: ['codex:sol', 'droid:hydrogen', 'claude:sonnet'] } } }
  const r = giao('coder', { lan: 1, bac: 2, roles, steps: CODER, providers: P })
  assert.deepEqual(ids(r.buoc), ['ag1:gemini-4-hydrogen', 'cl1:claude-sonnet'])
})

test('soát [Gemini]: Codex chưa có model ⇒ bỏ; agy bậc skip (giới hạn CLI) vẫn giao trong T3; vai chính Claude giữ thứ tự bảng', () => {
  const noModel = [{ bac: 0, host: 'codex', line: 'sol', effort: 'medium', model: null, runner: 'codex' }, ...CODER.slice(3)]
  assert.deepEqual(ids(laneTargets(noModel, P, 1)), ['cl1:claude-sonnet'])
  const agyWrite = [{ bac: 0, host: 'agy', line: 'hydrogen', effort: 'medium', model: 'gemini-4-hydrogen-medium', runner: 'skip' }]
  assert.deepEqual(ids(laneTargets(agyWrite, P, 1)), ['ag1:gemini-4-hydrogen'])
  const explore = [
    { bac: 0, host: 'claude', line: 'haiku', effort: 'high', model: 'haiku', runner: 'claude' },
    { bac: 2, host: 'agy', line: 'hydrogen', effort: 'medium', model: 'gemini-4-hydrogen-medium', runner: 'agy' },
  ]
  assert.deepEqual(ids(laneTargets(explore, P, 1)), ['cl1:claude-haiku', 'ag1:gemini-4-hydrogen'])
  assert.deepEqual(ids(laneTargets(explore, P, 2)), ['cl1:claude-haiku', 'ag2:gemini-4-hydrogen'])
})

test('reply-vietnamese: luồng con T3 nhận brief "[T3 Code: the agent…" ⇒ thêm lời dặn việc được giao; phiên chính hoặc tin thường ⇒ không', () => {
  const hook = fileURLToPath(new URL('../reply-vietnamese.mjs', import.meta.url))
  const run = (id, prompt) => {
    const env = { ...process.env, T3CODE_THREAD_ID: id }
    delete env.PASEO_AGENT_ID
    const r = spawnSync(process.execPath, [hook], { input: JSON.stringify({ prompt }), encoding: 'utf8', env })
    return JSON.parse(r.stdout).hookSpecificOutput.additionalContext
  }
  const brief = '[T3 Code: the agent in T3 thread "mcp:x" sent this message, not the user.]\n\nlàm việc X'
  assert.match(run('thread:delegated-task:a', brief), /Bạn là luồng con trong T3 Code[\s\S]*KHÔNG gộp, push/)
  assert.doesNotMatch(run('thread:delegated-task:a', 'tin thường'), /luồng con/)
  assert.doesNotMatch(run('mcp:x', brief), /luồng con/)
  assert.match(run('mcp:x', brief), /tiếng Việt/)
})

// ---------- Sổ hết lượt T3 + xoay làn theo tài khoản còn lượt [jp99] ----------

const tmpFile = () => path.join(fs.mkdtempSync(path.join(os.tmpdir(), 't3-het-luot-')), 't3-het-luot.json')
const NOW = Date.UTC(2026, 11, 18, 8, 0)
const H = 3600_000

test('sổ hết lượt: ghi nguyên tử, khoá "<id>" và "<id>|<model>", tự hồi khi tới giờ, dọn mục quá hạn khi ghi mới', () => {
  const file = tmpFile()
  assert.equal(t3StatePath('/h'), path.join('/h', '.claude', 'cache', 't3-het-luot.json'))
  assert.deepEqual(readT3State(file), {}, 'chưa có sổ ⇒ rỗng')
  const u1 = markT3Spent('ag1', { text: 'Resets in 2h', file, now: NOW })
  assert.equal(u1, NOW + 2 * H)
  const u2 = markT3Spent('codex', { model: 'gpt-6.2-sol', text: '30m', file, now: NOW })
  assert.equal(u2, NOW + 30 * 60_000)
  assert.deepEqual(Object.keys(readT3State(file)).sort(), ['ag1', 'codex|gpt-6.2-sol'])
  assert.equal(readT3State(file).ag1.why, 'Resets in 2h')
  assert.deepEqual(listT3Spent(readT3State(file), NOW).map((e) => [e.instanceId, e.model]), [['codex', 'gpt-6.2-sol'], ['ag1', null]], 'mở lại sớm nhất trước')
  assert.deepEqual(listT3Spent(readT3State(file), NOW + H).map((e) => e.key), ['ag1'], 'quá giờ ⇒ tự hồi')
  markT3Spent('ag2', { file, now: NOW + H })
  assert.deepEqual(Object.keys(readT3State(file)).sort(), ['ag1', 'ag2'], 'ghi mới dọn mục quá hạn; không --den ⇒ 1 giờ')
  assert.equal(readT3State(file).ag2.until, NOW + 2 * H)
  assert.deepEqual(fs.readdirSync(path.dirname(file)), ['t3-het-luot.json'], 'không sót file tạm')
  fs.writeFileSync(file, JSON.stringify({ ok: { until: NOW + H }, hong: 'x', thieu: {} }))
  assert.deepEqual(Object.keys(readT3State(file)), ['ok'], 'mục hỏng bị bỏ')
  fs.writeFileSync(file, '{')
  assert.deepEqual(readT3State(file), {}, 'sổ hỏng ⇒ rỗng')
  assert.throws(() => markT3Spent('', { file }), /instanceId/)
  assert.throws(() => markT3Spent('a|b', { file }), /instanceId/)
})

test('spentUntil: hết cả tài khoản ⇒ mọi model hết; hết riêng model ⇒ model khác cùng tài khoản vẫn sống; Claude khớp id đầy đủ theo dòng', () => {
  const st = { ag1: { until: NOW + H }, 'codex|gpt-6.2-sol': { until: NOW + 2 * H }, 'cl1|claude-sonnet-5-5': { until: NOW + 3 * H }, cu: { until: NOW - 1 } }
  assert.equal(spentUntil(st, 'ag1', 'gemini-4-hydrogen', NOW), NOW + H)
  assert.equal(spentUntil(st, 'ag1', null, NOW), NOW + H)
  assert.equal(spentUntil(st, 'codex', 'gpt-6.2-sol', NOW), NOW + 2 * H)
  assert.equal(spentUntil(st, 'codex', 'gpt-6-luna', NOW), 0, 'model khác cùng tài khoản vẫn sống')
  assert.equal(spentUntil(st, 'codex', null, NOW), 0, 'cả tài khoản không bị ghi')
  assert.equal(spentUntil(st, 'cl1', 'claude-sonnet', NOW, { pickLatest: true }), NOW + 3 * H)
  assert.equal(spentUntil(st, 'cl1', 'claude-sonnet', NOW), 0, 'không phải mẫu dòng ⇒ phải trùng hẳn')
  assert.equal(spentUntil(st, 'cu', null, NOW), 0, 'mục quá hạn bỏ qua')
  assert.equal(spentUntil({ ...st, 'ag1|gemini-4-hydrogen': { until: NOW + 5 * H } }, 'ag1', 'gemini-4-hydrogen', NOW), NOW + 5 * H, 'lấy mốc muộn nhất')
})

test('clearT3Spent: có model ⇒ chỉ mục model; không ⇒ cả tài khoản và mọi model của nó; tài khoản khác giữ nguyên', () => {
  const file = tmpFile()
  for (const [id, model] of [['codex', null], ['codex', 'gpt-6.2-sol'], ['codex', 'gpt-6-luna'], ['ag1', null]]) markT3Spent(id, { model, file, now: NOW })
  assert.equal(clearT3Spent('codex', { model: 'gpt-6-luna', file, now: NOW }), 1)
  assert.deepEqual(Object.keys(readT3State(file)).sort(), ['ag1', 'codex', 'codex|gpt-6.2-sol'])
  assert.equal(clearT3Spent('codex', { file, now: NOW }), 2)
  assert.deepEqual(Object.keys(readT3State(file)), ['ag1'])
  assert.equal(clearT3Spent('khong-co', { file, now: NOW }), 0)
})

test('laneTargets không truyền sổ ⇒ y hệt trước (không đọc đĩa); sổ rỗng ⇒ cũng y hệt', () => {
  const w = { droid: 'hydrogen' }
  for (const lane of [1, 2, 3, 4]) {
    assert.deepEqual(laneTargets(CODER, P, lane, w, { spent: {}, now: NOW }), laneTargets(CODER, P, lane, w))
    assert.deepEqual(laneTargets(CODER, P, lane, w, {}), laneTargets(CODER, P, lane, w))
  }
  assert.deepEqual(laneTargets(CODER, P, 2, w)[0].others, ['ag1', 'ag3'])
})

test('laneTargets: xoay làn chỉ trong tài khoản còn lượt; others chỉ liệt kê tài khoản còn lượt', () => {
  const w = { droid: 'hydrogen' }
  const spent = { ag2: { until: NOW + H } }
  const r2 = laneTargets(CODER, P, 2, w, { spent, now: NOW })
  assert.deepEqual(ids(r2), ['ag3:gemini-4-hydrogen', 'codex:gpt-6.2-sol', 'cl1:claude-sonnet'], 'làn 2 xoay trong [ag1, ag3]')
  assert.deepEqual(r2[0].others, ['ag1'])
  assert.equal(r2[0].spentUntil, undefined)
  assert.deepEqual(ids(laneTargets(CODER, P, 1, w, { spent, now: NOW })).slice(0, 2), ['codex:gpt-6.2-sol', 'ag1:gemini-4-hydrogen'])
  const solo = laneTargets(CODER, P, 2, w, { spent: { ag1: { until: NOW + H }, ag2: { until: NOW + H } }, now: NOW })
  assert.equal(solo[0].target.providerInstanceId, 'ag3')
  assert.equal(solo[0].others, undefined, 'còn một tài khoản sống ⇒ không có others')
  assert.deepEqual(ids(laneTargets(CODER, P, 2, w, { spent, now: NOW + H })), ids(laneTargets(CODER, P, 2, w)), 'tới giờ ⇒ tự hồi')
})

test('laneTargets: bước hết sạch tài khoản xuống sau mọi bước còn chạy được (kể cả Claude), mở lại sớm nhất trước, kèm spentUntil', () => {
  const w = { droid: 'hydrogen' }
  const spent = { codex: { until: NOW + 2 * H }, ag1: { until: NOW + 3 * H }, ag2: { until: NOW + H }, ag3: { until: NOW + 5 * H } }
  const r = laneTargets(CODER, P, 1, w, { spent, now: NOW })
  assert.deepEqual(ids(r), ['cl1:claude-sonnet', 'ag2:gemini-4-hydrogen', 'codex:gpt-6.2-sol'])
  assert.equal(r[0].spentUntil, undefined)
  assert.equal(r[1].spentUntil, new Date(NOW + H).toISOString(), 'tài khoản Gemini mở lại sớm nhất')
  assert.equal(r[2].spentUntil, new Date(NOW + 2 * H).toISOString())
  assert.equal(r[1].others, undefined)
  const onlyModel = laneTargets(CODER, P, 1, w, { spent: { 'codex|gpt-6.2-sol': { until: NOW + H } }, now: NOW })
  assert.deepEqual(ids(onlyModel), ['ag1:gemini-4-hydrogen', 'cl1:claude-sonnet', 'codex:gpt-6.2-sol'], 'hết riêng model Sol ⇒ bước Sol xuống cuối')
  const all = laneTargets(CODER, P, 1, w, { spent: { ...spent, cl1: { until: NOW + 4 * H } }, now: NOW })
  assert.deepEqual(all.map((b) => b.spentUntil), [NOW + H, NOW + 2 * H, NOW + 4 * H].map((t) => new Date(t).toISOString()), 'hết cả ⇒ vẫn trả bước, sắp theo giờ mở lại')
})

test('t3Providers withFallback: giữ tài khoản dự phòng kèm fallback:true (mặc định vẫn bỏ như cũ); duy nhất cùng loại ⇒ tài khoản thường', () => {
  const s = (fb) => () => JSON.stringify({ fallbackModelSelection: { instanceId: fb, model: 'm' }, providerInstances: { claudeAgent: { driver: 'claudeAgent' }, claudeAgent_acc3: { driver: 'claudeAgent' }, codex: { driver: 'codex' } } })
  assert.deepEqual(t3Providers({ home: '/h', read: s('claudeAgent_acc3'), withFallback: true }).map((p) => [p.id, Boolean(p.fallback)]),
    [['claudeAgent', false], ['claudeAgent_acc3', true], ['codex', false]])
  assert.deepEqual(t3Providers({ home: '/h', read: s('codex'), withFallback: true }).map((p) => [p.id, Boolean(p.fallback)]),
    [['claudeAgent', false], ['claudeAgent_acc3', false], ['codex', false]])
})

test('laneTargets: tài khoản dự phòng không vào vòng xoay khi tài khoản chính còn lượt; chính hết sạch ⇒ mở dự phòng thay vì kẹt', () => {
  const PF = [...P, { id: 'cl2', driver: 'claudeAgent', name: 'tp88', fallback: true }]
  const live = laneTargets(CODER, PF, 2, { droid: 'hydrogen' }, { spent: {}, now: NOW })
  assert.deepEqual(ids(live), ['ag2:gemini-4-hydrogen', 'codex:gpt-6.2-sol', 'cl1:claude-sonnet'])
  assert.equal(live[2].others, undefined, 'dự phòng không nằm trong others')
  assert.deepEqual(ids(laneTargets(CODER, PF, 2, { droid: 'hydrogen' })), ids(live), 'không có sổ ⇒ không bao giờ dùng dự phòng')
  const r = laneTargets(CODER, PF, 1, { droid: 'hydrogen' }, { spent: { cl1: { until: NOW + H } }, now: NOW })
  assert.deepEqual(ids(r).at(-1), 'cl2:claude-sonnet')
  assert.equal(r.at(-1).fallback, true)
  assert.match(r.at(-1).label, /tp88, dự phòng/)
  assert.equal(r.at(-1).spentUntil, undefined)
  const both = laneTargets(CODER, PF, 1, { droid: 'hydrogen' }, { spent: { cl1: { until: NOW + 2 * H }, cl2: { until: NOW + H } }, now: NOW })
  assert.equal(both.at(-1).target.providerInstanceId, 'cl2', 'cả hai hết ⇒ tài khoản mở lại sớm nhất')
  assert.equal(both.at(-1).spentUntil, new Date(NOW + H).toISOString())
})

test('giao(): đọc sổ tiêm vào (spent/now) và truyền xuống laneTargets', () => {
  const roles = { roles: { coder: { chain: ['codex:sol', 'droid:hydrogen', 'claude:sonnet'] } } }
  const r = giao('coder', { lan: 1, roles, steps: CODER, providers: P, spent: { codex: { until: NOW + H } }, now: NOW })
  assert.deepEqual(ids(r.buoc), ['ag1:gemini-4-hydrogen', 'cl1:claude-sonnet', 'codex:gpt-6.2-sol'])
  assert.equal(r.buoc[2].spentUntil, new Date(NOW + H).toISOString())
  const file = tmpFile()
  markT3Spent('ag1', { file, now: NOW })
  assert.deepEqual(ids(giao('coder', { lan: 2, roles, steps: CODER, providers: P, file, now: NOW }).buoc)[0], 'ag3:gemini-4-hydrogen', 'đọc sổ từ file: làn 2 xoay trong [ag2, ag3]')
})

test('CLI het-luot / con-luot / trang-thai: ghi, báo giờ mở lại, chặn id lạ, mở lại', () => {
  const file = tmpFile()
  assert.match(trangThai({ file, now: NOW }).out, /đều sẵn sàng/)
  const bad = hetLuot('khong-co', { file, now: NOW, providers: P })
  assert.equal(bad.code, 2)
  assert.match(bad.err, /không có tài khoản "khong-co"|Không có tài khoản "khong-co"/)
  const ok = hetLuot('codex', { model: 'gpt-6.2-sol', den: 'ERROR: usage limit. Try again in 2 hours 5 minutes.', file, now: NOW, providers: P })
  assert.equal(ok.code, 0)
  assert.match(ok.out, /codex · gpt-6\.2-sol hết lượt tới .*còn 2 giờ 5 phút/)
  hetLuot('ag1', { den: '30m', file, now: NOW, providers: [] })
  const st = trangThai({ file, now: NOW }).out
  assert.match(st, /Đang hết lượt \(2\)/)
  assert.ok(st.indexOf('ag1 (cả tài khoản): còn 30 phút') < st.indexOf('codex · gpt-6.2-sol: còn 2 giờ 5 phút'), st)
  assert.match(conLuot('codex', { model: 'gpt-6.2-sol', file, now: NOW }).out, /Đã mở lại codex · gpt-6\.2-sol \(xoá 1 mục/)
  assert.match(conLuot('codex', { file, now: NOW }).out, /không có mục hết lượt/)
  hetLuot('ag1', { model: 'gemini-4-hydrogen', file, now: NOW, providers: P })
  assert.match(conLuot('ag1', { model: 'gemini-4-hydrogen', file, now: NOW }).out, /cả tài khoản ag1 vẫn đang hết lượt/)
  assert.match(trangThai({ file, now: NOW + H }).out, /đều sẵn sàng/, 'quá giờ ⇒ tự hồi')
  assert.equal(conLai(30 * H + 20 * 60_000 + 57_000), '1 ngày 6 giờ')
  assert.equal(conLai(45_000), '45 giây')
})

test('CLI chạy thật: lệnh sai ⇒ exit 2 kèm hướng dẫn; con-luot không nhận --den', () => {
  const cli = fileURLToPath(new URL('../t3.mjs', import.meta.url))
  const run = (...a) => spawnSync(process.execPath, [cli, ...a], { encoding: 'utf8', env: { ...process.env, CI: '1' } })
  const u = run('lam-gi')
  assert.equal(u.status, 2)
  assert.match(u.stderr, /het-luot <instanceId>[\s\S]*trang-thai/)
  assert.equal(run('het-luot').status, 2)
  assert.equal(run('con-luot', 'x', '--den', '30m').status, 2)
})

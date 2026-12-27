// T3 Code [445w][c2sg]: nhận diện phiên, đọc tài khoản AI của T3, chia làn Codex ⇄ Gemini và xoay tài khoản.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { clearT3Spent, laneTargets, listT3Spent, markT3Spent, normModel, readT3State, spentUntil, t3Key, t3Providers, t3Session, t3StatePath } from './t3.mjs'
import { conLai, conLuot, giao, hetLuot, parseFlags, trangThai } from '../t3.mjs'
import { chainSteps, loadRoles } from './models.mjs'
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
  assert.deepEqual(ids(laneTargets(CODER, P, 1, w)), ['codex:gpt-6.2-sol', 'ag1:gemini-4-hydrogen', 'cl1:claude-sonnet-5-6'])
  assert.deepEqual(ids(laneTargets(CODER, P, 2, w)), ['ag2:gemini-4-hydrogen', 'codex:gpt-6.2-sol', 'cl1:claude-sonnet-5-6'])
  assert.deepEqual(ids(laneTargets(CODER, P, 4, w)), ['ag1:gemini-4-hydrogen', 'codex:gpt-6.2-sol', 'cl1:claude-sonnet-5-6']) // xoay 3 tài khoản
  const first = laneTargets(CODER, P, 1, w)[0]
  assert.deepEqual(first.target.options, { reasoningEffort: 'medium' })
  assert.equal(laneTargets(CODER, P, 1, w)[2].note, undefined)
})

test('không có dòng bảng xin ⇒ Factory dòng khác qua acpRegistry; thiếu tài khoản T3 ⇒ bỏ bước đó', () => {
  assert.deepEqual(ids(laneTargets(CODER, P, 1)), ['codex:gpt-6.2-sol', 'acpRegistry_factory_droid:gpt-6.1-sol', 'cl1:claude-sonnet-5-6'])
  assert.deepEqual(ids(laneTargets(CODER, P.filter((p) => p.driver !== 'codex'), 1, { droid: 'hydrogen' })), ['ag1:gemini-4-hydrogen', 'cl1:claude-sonnet-5-6'])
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
  const r = giao('coder', { lan: 1, bac: 2, roles, steps: CODER, providers: P, spent: {} }) // spent tường minh: không đọc sổ thật của máy
  assert.deepEqual(ids(r.buoc), ['ag1:gemini-4-hydrogen', 'ag2:gemini-4-hydrogen', 'ag3:gemini-4-hydrogen', 'cl1:claude-sonnet-5-6'])
})

test('soát [Gemini]: Codex chưa có model ⇒ bỏ; agy bậc skip (giới hạn CLI) vẫn giao trong T3; vai chính Claude giữ thứ tự bảng', () => {
  const noModel = [{ bac: 0, host: 'codex', line: 'sol', effort: 'medium', model: null, runner: 'codex' }, ...CODER.slice(3)]
  assert.deepEqual(ids(laneTargets(noModel, P, 1)), ['cl1:claude-sonnet-5-6'])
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
    const r = spawnSync(process.execPath, [hook], { input: JSON.stringify({ prompt }), encoding: 'utf8', env, windowsHide: true })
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
  assert.deepEqual(ids(r2), ['ag3:gemini-4-hydrogen', 'codex:gpt-6.2-sol', 'cl1:claude-sonnet-5-6'], 'làn 2 xoay trong [ag1, ag3]')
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
  assert.deepEqual(ids(r), ['cl1:claude-sonnet-5-6', 'ag2:gemini-4-hydrogen', 'codex:gpt-6.2-sol'])
  assert.equal(r[0].spentUntil, undefined)
  assert.equal(r[1].spentUntil, new Date(NOW + H).toISOString(), 'tài khoản Gemini mở lại sớm nhất')
  assert.equal(r[2].spentUntil, new Date(NOW + 2 * H).toISOString())
  assert.equal(r[1].others, undefined)
  const onlyModel = laneTargets(CODER, P, 1, w, { spent: { 'codex|gpt-6.2-sol': { until: NOW + H } }, now: NOW })
  assert.deepEqual(ids(onlyModel), ['ag1:gemini-4-hydrogen', 'cl1:claude-sonnet-5-6', 'codex:gpt-6.2-sol'], 'hết riêng model Sol ⇒ bước Sol xuống cuối')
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
  assert.deepEqual(ids(live), ['ag2:gemini-4-hydrogen', 'codex:gpt-6.2-sol', 'cl1:claude-sonnet-5-6'])
  assert.equal(live[2].others, undefined, 'dự phòng không nằm trong others')
  assert.deepEqual(ids(laneTargets(CODER, PF, 2, { droid: 'hydrogen' })), ids(live), 'không có sổ ⇒ không bao giờ dùng dự phòng')
  const r = laneTargets(CODER, PF, 1, { droid: 'hydrogen' }, { spent: { cl1: { until: NOW + H } }, now: NOW })
  assert.deepEqual(ids(r).at(-1), 'cl2:claude-sonnet-5-6')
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
  assert.deepEqual(ids(r.buoc), ['ag1:gemini-4-hydrogen', 'ag2:gemini-4-hydrogen', 'ag3:gemini-4-hydrogen', 'cl1:claude-sonnet-5-6', 'codex:gpt-6.2-sol'])
  assert.equal(r.buoc.at(-1).spentUntil, new Date(NOW + H).toISOString())
  const file = tmpFile()
  markT3Spent('ag1', { file, now: NOW })
  for (const [lan, first] of [[2, 'ag2'], [4, 'ag3']]) {
    assert.equal(ids(giao('coder', { lan, roles, steps: CODER, providers: P, file, now: NOW }).buoc)[0], first + ':gemini-4-hydrogen', 'đọc sổ từ file: các làn chẵn xoay trong [ag2, ag3]')
  }
})

test('CLI het-luot / con-luot / trang-thai: ghi, báo giờ mở lại, chặn id lạ, mở lại', () => {
  const file = tmpFile()
  assert.match(trangThai({ file, now: NOW }).out, /Sổ hết lượt trống/)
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
  assert.match(trangThai({ file, now: NOW + H }).out, /Sổ hết lượt trống/, 'quá giờ ⇒ tự hồi')
  assert.equal(conLai(30 * H + 20 * 60_000 + 57_000), '1 ngày 6 giờ')
  assert.equal(conLai(45_000), '45 giây')
})

// CLI chạy thật với HOME giả (USERPROFILE trên Windows): không bao giờ đọc/ghi sổ hết lượt thật của máy (~/.claude/cache/t3-het-luot.json).
const CLI = fileURLToPath(new URL('../t3.mjs', import.meta.url))
function cliHome() {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 't3-cli-home-'))
  const run = (...a) => spawnSync(process.execPath, [CLI, ...a], { encoding: 'utf8', env: { ...process.env, HOME: home, USERPROFILE: home, CI: '1' }, windowsHide: true })
  return { home, run, file: t3StatePath(home) }
}

test('CLI chạy thật: lệnh sai ⇒ exit 2 kèm hướng dẫn; con-luot không nhận --den', () => {
  const { run, file } = cliHome()
  const u = run('lam-gi')
  assert.equal(u.status, 2)
  assert.match(u.stderr, /het-luot <instanceId>[\s\S]*trang-thai/)
  assert.equal(run('het-luot').status, 2)
  const den = run('con-luot', 'x', '--den', '30m')
  assert.equal(den.status, 2)
  assert.match(den.stderr, /con-luot không nhận --den/)
  assert.equal(fs.existsSync(file), false, 'lỗi cú pháp không ghi sổ')
})

test('CLI [jp99]: --den nhận giá trị bắt đầu bằng "-" (cả --den=…); mọi lỗi cú pháp ⇒ exit 2 + hướng dẫn, không rơi xuống exit 1', () => {
  const { run, file } = cliHome()
  const ok = run('het-luot', 'codex', '--model', 'GPT-6.2-Sol', '--den', "- ERROR: You've hit your usage limit. Try again in 2 hours.")
  assert.equal(ok.status, 0, ok.stderr)
  assert.match(ok.stdout, /codex · gpt-6\.2-sol hết lượt tới .*còn 2 giờ/)
  assert.match(ok.stdout, /Chạy lại t3\.mjs giao <vai> --lan <n> để lấy bước\/tài khoản kế/)
  assert.deepEqual(Object.keys(readT3State(file)), ['codex|gpt-6.2-sol'], 'model chuẩn hoá chữ thường')
  assert.equal(run('het-luot', 'ag1', '--den=-30m').status, 0, '--den=<giá trị bắt đầu bằng ->')
  const usageErr = (args, re) => {
    const r = run(...args)
    assert.equal(r.status, 2, `${args.join(' ')} ⇒ exit 2 (stderr: ${r.stderr})`)
    assert.match(r.stderr, re, args.join(' '))
    assert.match(r.stderr, /Dùng: t3\.mjs giao <vai>/, `${args.join(' ')} kèm hướng dẫn`)
  }
  usageErr(['giao', '--lan', '2', 'coder'], /giao cần <vai> ngay sau tên lệnh/)
  usageErr(['giao', 'coder', '--lan'], /--lan thiếu giá trị/)
  usageErr(['giao', 'coder', '--lan', 'hai'], /--lan ≥ 1/)
  usageErr(['giao', 'coder', '--lan', '0'], /--lan ≥ 1/)
  usageErr(['giao', 'coder', '--bac', '-1'], /--bac ≥ 0/)
  usageErr(['giao', 'coder', '--lan', '1', '--lan', '2'], /--lan ghi hai lần/)
  usageErr(['giao', 'coder', '--model', 'x'], /giao không nhận --model/)
  usageErr(['giao', 'coder', 'thua'], /tham số thừa thua/)
  usageErr(['giao', 'khong-co-vai'], /Không có vai "khong-co-vai"/)
  usageErr(['het-luot', '--model', 'x'], /het-luot cần <instanceId>/)
  usageErr(['het-luot', 'codex', '--den'], /--den thiếu giá trị/)
  usageErr(['het-luot', 'codex', '--model', '  '], /--model thiếu giá trị/)
  usageErr(['het-luot', 'codex', '-x'], /het-luot không nhận -x/)
  usageErr(['con-luot', 'codex', 'thua'], /tham số thừa/)
  usageErr(['trang-thai', 'thua'], /trang-thai không nhận tham số/)
  usageErr([], /Thiếu lệnh/)
  const st = run('trang-thai')
  assert.equal(st.status, 0)
  assert.match(st.stdout, /Đang hết lượt \(2\)/)
})

test('CLI: <instanceId> cắt khoảng trắng hai đầu; rỗng hay chứa "|" (dấu ngăn khoá sổ) ⇒ exit 2, không ghi sổ', () => {
  const { run, file } = cliHome()
  for (const [args, re] of [
    [['het-luot', '   '], /het-luot cần <instanceId>/],
    [['con-luot', ''], /con-luot cần <instanceId>/],
    [['het-luot', 'codex|gpt-6.2-sol', '--den', '30m'], /het-luot: <instanceId> không được chứa "\|"/],
    [['con-luot', ' a|b '], /con-luot: <instanceId> không được chứa "\|"/],
    [['giao', 'coder|x'], /giao: <vai> không được chứa "\|"/],
  ]) {
    const r = run(...args)
    assert.equal(r.status, 2, `${JSON.stringify(args)} ⇒ exit 2 (stderr: ${r.stderr})`)
    assert.match(r.stderr, re)
    assert.match(r.stderr, /Dùng: t3\.mjs giao <vai>/)
  }
  assert.equal(fs.existsSync(file), false, 'lỗi cú pháp không ghi sổ')
  assert.equal(run('het-luot', '  ag2  ', '--den', '30m').status, 0)
  assert.equal(run('con-luot', ' --model').status, 2, 'khoảng trắng trước dấu "-" vẫn bị chặn là cờ')
  assert.deepEqual(Object.keys(readT3State(file)), ['ag2'], 'ghi khoá đã cắt khoảng trắng')
  assert.match(run('con-luot', ' ag2\t').stdout, /Đã mở lại ag2 \(cả tài khoản\)/)
  assert.deepEqual(readT3State(file), {})
})

test('parseFlags: --ten giá trị / --ten=giá trị, giá trị bắt đầu bằng "-" giữ nguyên văn; tách tham số vị trí', () => {
  assert.deepEqual(parseFlags('het-luot', ['--den', '- limit', '--model=m'], ['den', 'model']), { pos: [], opts: { den: '- limit', model: 'm' } })
  assert.deepEqual(parseFlags('giao', ['x', '--lan', '-3'], ['lan']), { pos: ['x'], opts: { lan: '-3' } })
  assert.throws(() => parseFlags('giao', ['--lan='], ['lan']), /--lan thiếu giá trị/)
})

test('sổ hết lượt [jp99]: model chuẩn hoá (hoa/thường, khoảng trắng, hậu tố mức) ⇒ một model chỉ một khoá, ghi lại thay mục cũ khác cách viết', () => {
  assert.equal(normModel(' Gemini-4-Hydrogen-Medium '), 'gemini-4-hydrogen')
  assert.equal(normModel('gpt-6.2-sol'), 'gpt-6.2-sol')
  assert.equal(normModel('gpt-5.1-codex-max'), 'gpt-5.1-codex-max', '"-max" có thể là tên model thật ⇒ không cắt')
  assert.equal(normModel('  '), null)
  assert.equal(t3Key('ag1', 'Gemini-4-Hydrogen-XHIGH'), 'ag1|gemini-4-hydrogen')
  assert.equal(t3Key('ag1', ''), 'ag1')
  const file = tmpFile()
  fs.writeFileSync(file, JSON.stringify({ 'codex|GPT-6.2-Sol': { until: NOW + H }, 'ag1|Gemini-4-Hydrogen': { until: NOW + H } }))
  markT3Spent('codex', { model: 'gpt-6.2-sol', text: '3h', file, now: NOW })
  markT3Spent('ag1', { model: 'gemini-4-hydrogen-medium', text: '2h', file, now: NOW })
  markT3Spent('ag1', { model: 'GEMINI-4-HYDROGEN', text: '4h', file, now: NOW })
  assert.deepEqual(readT3State(file), {
    'codex|gpt-6.2-sol': { until: NOW + 3 * H, at: new Date(NOW).toISOString(), why: '3h' },
    'ag1|gemini-4-hydrogen': { until: NOW + 4 * H, at: new Date(NOW).toISOString(), why: '4h' },
  }, 'không bao giờ có hai khoá cùng model')
  assert.equal(spentUntil(readT3State(file), 'ag1', 'gemini-4-hydrogen', NOW), NOW + 4 * H, 'nhập kèm hậu tố mức vẫn khớp model của bước')
  assert.equal(spentUntil({ 'ag1|Gemini-4-Hydrogen-High': { until: NOW + H } }, 'ag1', 'gemini-4-hydrogen', NOW), NOW + H, 'sổ ghi tay khác cách viết vẫn khớp')
  assert.equal(clearT3Spent('ag1', { model: 'Gemini-4-Hydrogen-Low', file, now: NOW }), 1, 'con-luot khớp sau chuẩn hoá')
  assert.equal(hetLuot('cl1', { model: ' Claude-Sonnet-5-5 ', file, now: NOW, providers: [] }).code, 0)
  assert.ok(readT3State(file)['cl1|claude-sonnet-5-5'])
})

test('con-luot [jp99]: mẫu dòng Claude ⇄ id đầy đủ khớp hai chiều; model khác dòng hay model ngoài Claude không bị xoá nhầm', () => {
  const file = tmpFile()
  hetLuot('cl1', { model: 'claude-sonnet-5-5', file, now: NOW, providers: [] })
  assert.match(conLuot('cl1', { model: 'claude-sonnet', file, now: NOW }).out, /Đã mở lại cl1 · claude-sonnet \(xoá 1 mục/, 'id đầy đủ ⇒ mở bằng mẫu dòng')
  hetLuot('cl1', { model: 'claude-sonnet', file, now: NOW, providers: [] })
  assert.match(conLuot('cl1', { model: 'claude-sonnet-5-5', file, now: NOW }).out, /xoá 1 mục/, 'mẫu dòng ⇒ mở bằng id đầy đủ')
  assert.deepEqual(readT3State(file), {})
  for (const m of ['claude-opus-5-5', 'claude-sonnet-5-5', 'claude-sonnet']) markT3Spent('cl1', { model: m, file, now: NOW })
  markT3Spent('codex', { model: 'gpt-6.2-sol', file, now: NOW })
  assert.equal(clearT3Spent('cl1', { model: 'claude-sonnet', file, now: NOW }), 2)
  assert.deepEqual(Object.keys(readT3State(file)).sort(), ['cl1|claude-opus-5-5', 'codex|gpt-6.2-sol'], 'dòng opus và Codex giữ nguyên')
  assert.equal(clearT3Spent('codex', { model: 'gpt-6', file, now: NOW }), 0, 'model ngoài Claude không khớp tiền tố')
})

test('sổ hết lượt [jp99]: until phải là số hữu hạn (null, "", "123" bị bỏ); khoá hỏng "ag1|" hiểu là cả tài khoản', () => {
  const file = tmpFile()
  fs.writeFileSync(file, JSON.stringify({ a: { until: null }, b: { until: '' }, c: { until: String(NOW + H) }, d: { until: NOW + H }, 'ag1|': { until: NOW + 2 * H } }))
  assert.deepEqual(Object.keys(readT3State(file)).sort(), ['ag1|', 'd'])
  assert.deepEqual(listT3Spent(readT3State(file), NOW).map((e) => [e.instanceId, e.model]), [['d', null], ['ag1', null]])
  assert.equal(spentUntil(readT3State(file), 'ag1', 'gemini-4-hydrogen', NOW), NOW + 2 * H)
  assert.match(trangThai({ file, now: NOW }).out, /ag1 \(cả tài khoản\)/)
  assert.equal(spentUntil({ x: { until: null } }, 'x', null, NOW), 0)
})

test('giao qa-tester [jp99]: thang thật (runsApp ⇒ worker-run bỏ agy/Codex) vẫn ra đủ 3 bước trong T3: Claude Sonnet → Gemini Hydrogen → Codex Sol', () => {
  const slug = (s) => ({ slug: s, visibility: 'list', priority: 1, supported_reasoning_levels: ['low', 'medium', 'high', 'xhigh'].map((effort) => ({ effort })) })
  const agy = fs.readFileSync(new URL('./fixtures/models/agy.txt', import.meta.url), 'utf8')
  const roles = loadRoles()
  const steps = chainSteps('qa-tester', { roles, home: fs.mkdtempSync(path.join(os.tmpdir(), 't3-qa-')), env: {}, now: Date.parse('2026-11-27T12:00:00Z'), catalog: { codex: { models: [slug('gpt-6.1-sol')] }, agy }, exec: () => { throw new Error('exec không được gọi') } })
  assert.deepEqual(steps.filter((s) => s.host !== 'claude').map((s) => s.runner), ['skip', 'skip'], 'ngoài T3 worker-run bỏ qua')
  const r = giao('qa-tester', { roles, steps, providers: P, spent: {} })
  assert.deepEqual(ids(r.buoc), ['cl1:claude-sonnet-5-6', 'ag1:gemini-4-hydrogen', 'ag2:gemini-4-hydrogen', 'ag3:gemini-4-hydrogen', 'codex:gpt-6.1-sol'])
  assert.deepEqual(r.buoc.map((b) => b.target.options), [{ effort: 'medium' }, ...Array(3).fill({ thought_level: 'medium' }), { reasoningEffort: 'medium' }])
  assert.deepEqual(ids(giao('qa-tester', { lan: 2, roles, steps, providers: P, spent: {} }).buoc), ['cl1:claude-sonnet-5-6', 'ag2:gemini-4-hydrogen', 'ag1:gemini-4-hydrogen', 'ag3:gemini-4-hydrogen', 'codex:gpt-6.1-sol'], 'vai chính Claude giữ thứ tự bảng, chỉ xoay tài khoản')
  const codexSkip = [{ bac: 0, host: 'codex', line: 'sol', effort: 'medium', model: 'gpt-6.2-sol', runner: 'skip', skipReason: 'x' }]
  assert.deepEqual(ids(laneTargets(codexSkip, P, 1)), ['codex:gpt-6.2-sol'], 'stepTarget không xét runner skip của worker-run')
})

test('T3: mọi vai Claude dùng Sonnet 5.6, Factory Flash ở làn 2, thiếu Flash không gọi nhầm model', () => {
  const roles = loadRoles()
  const droid = fs.readFileSync(new URL('./fixtures/models/droid-help.txt', import.meta.url), 'utf8')
  const providers = [{ id: 'cl', driver: 'claudeAgent' }, { id: 'factory', driver: 'acpRegistry' }, { id: 'co', driver: 'codex' }]
  const catalog = { droid, codex: { models: [{ slug: 'gpt-6-luna', visibility: 'list' }] }, agy: null, grok: null }
  const targets = (vai, lan, cat = catalog) => {
    const steps = chainSteps(vai, { roles, catalog: cat, home: os.tmpdir(), env: {}, exec: () => { throw Error('offline') } })
    return giao(vai, { roles, providers, steps, lan, spent: {} }).buoc.map(b => b.target)
  }
  for (const [name, role] of Object.entries(roles.roles)) {
    if (!role.models.claude) continue
    assert.equal(targets(name, 1).find(t => t.providerInstanceId === 'cl')?.model, 'claude-sonnet-5-6', name)
  }
  for (const [name, expected] of [['coder-mini', 'glm-5.3-flash'], ['test-runner', 'deepseek-v4.1-flash']]) {
    assert.equal(targets(name, 1)[0].model, 'gpt-6-luna')
    assert.equal(targets(name, 2)[0].model, expected)
    assert.ok(!targets(name, 2, { ...catalog, droid: 'Available Models:\n  glm-5.4  GLM-5.4' }).some(t => t.providerInstanceId === 'factory'))
  }
  assert.equal(spentUntil({ 'cl|claude-sonnet': { until: 10 } }, 'cl', 'claude-sonnet-5-6', 1), 10)
})

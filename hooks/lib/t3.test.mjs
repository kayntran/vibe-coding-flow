// T3 Code [445w][c2sg]: nhận diện phiên, đọc tài khoản AI của T3, chia làn Codex ⇄ Gemini và xoay tài khoản.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { laneTargets, t3Providers, t3Session } from './t3.mjs'
import { giao } from '../t3.mjs'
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

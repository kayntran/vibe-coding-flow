// Test chế độ tiết kiệm T3 [c7st][jp99][d0gd]: dùng fixture tạm trong FLOW_TMP (không đụng ~/.t3 thật).
import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { economySteps } from './t3-economy.mjs'
import { laneTargets } from './t3.mjs'

const tmpRoot = fs.mkdtempSync(path.join(process.env.FLOW_TMP || os.tmpdir(), 't3-economy-'))
after(() => fs.rmSync(tmpRoot, { recursive: true, force: true }))

let seq = 0
function makeHome(caches = {}) {
  const home = path.join(tmpRoot, `h-${++seq}`)
  const dir = path.join(home, '.t3', 'caches')
  fs.mkdirSync(dir, { recursive: true })
  for (const [id, data] of Object.entries(caches)) {
    const file = path.join(dir, `${id}.json`)
    fs.writeFileSync(file, typeof data === 'string' ? data : JSON.stringify(data), 'utf8')
  }
  return home
}

const PROVIDERS = [
  { id: 'codex', driver: 'codex', name: 'avony' },
  { id: 'ag1', driver: 'antigravity', name: 'g1', login: 'authenticated' },
  { id: 'acpRegistry_factory_droid', driver: 'acpRegistry', name: 'f' },
  { id: 'cl1', driver: 'claudeAgent', name: 'c1' },
]

const CODER_STEPS = [
  { bac: 0, host: 'codex', line: 'astra', effort: 'medium', model: 'gpt-6.3-astra', runner: 'codex' },
  { bac: 1, host: 'codex', line: 'astra', effort: 'high', model: 'gpt-6.3-astra', runner: 'codex' },
  { bac: 2, host: 'droid', line: 'sol', effort: 'medium', model: 'gpt-6.1-sol', runner: 'droid' },
  { bac: 3, host: 'claude', line: 'sonnet', effort: 'medium', model: 'sonnet', runner: 'claude' },
]

const RECON_STEPS = [
  { bac: 0, host: 'agy', line: 'hydrogen', effort: 'medium', model: 'gemini-4-hydrogen-medium', runner: 'agy' },
  { bac: 1, host: 'agy', line: 'hydrogen', effort: 'xhigh', model: 'gemini-4-hydrogen-xhigh', runner: 'agy' },
  { bac: 2, host: 'codex', line: 'sol', effort: 'medium', model: 'gpt-6.2-sol', runner: 'codex' },
  { bac: 3, host: 'claude', line: 'sonnet', effort: 'medium', model: 'sonnet', runner: 'claude' },
]

const FULL_CACHES = {
  codex: { auth: { email: 'secret@example.com' }, models: [{ slug: 'gpt-6.3-astra' }, { slug: 'gpt-6-luna-fast' }, { slug: 'gpt-5.6-luna' }, { slug: 'gpt-6-luna' }] },
  ag1: { models: [{ slug: 'gemini-4-neon' }, { slug: 'gemini-helium' }, { slug: 'gemini-4-hydrogen' }] },
  acpRegistry_factory_droid: {
    models: [
      { slug: 'glm-5.3-flash-fast' },
      { slug: 'glm-5.3-flash' },
      { slug: 'deepseek-v4.1-flash-1017' },
      { slug: 'deepseek-v4.1-flash-1214' },
      { slug: 'deepseek-v4.1-flash-1214-fast' },
      { slug: 'minimax-m3.1-flash' },
    ],
  },
}

test('vai quan trọng / không liên quan và input rỗng trả nguyên tham chiếu steps', () => {
  const home = makeHome(FULL_CACHES)
  for (const vai of ['architect', 'planner', 'plan-reviewer', 'ui', 'qa-tester', 'debugger', 'reviewer', 'security-reviewer', 'sensitive-reviewer', 'code-reviewer', 'health', 'explore', 'la']) {
    assert.equal(economySteps(vai, CODER_STEPS, PROVIDERS, { home }), CODER_STEPS)
  }
  const empty = []
  assert.equal(economySteps('coder', empty, PROVIDERS, { home }), empty)
})

test('thiếu cache hoặc cache hỏng ⇒ giữ bậc cũ và trả cùng tham chiếu khi không đổi', () => {
  const homeMissing = makeHome({})
  assert.equal(economySteps('coder', CODER_STEPS, PROVIDERS, { home: homeMissing }), CODER_STEPS)

  const homeBad = makeHome({ codex: '{broken-json', ag1: { models: 'not-array' } })
  assert.equal(economySteps('recon', RECON_STEPS, PROVIDERS, { home: homeBad }), RECON_STEPS)

  // Bảo vệ path traversal: id chứa ".." hoặc "/" bị bỏ qua
  const unsafeProviders = [
    { id: '../outside', driver: 'codex', name: 'bad' },
    { id: 'ag1/../../etc', driver: 'antigravity', name: 'bad2' },
  ]
  assert.equal(economySteps('coder', CODER_STEPS, unsafeProviders, { home: makeHome(FULL_CACHES) }), CODER_STEPS)
})

test('coder, coder-lite, researcher: ưu tiên Luna Standard high + Gemini Helium high, bỏ -fast, giữ dự phòng và Claude Sonnet cuối', () => {
  const home = makeHome(FULL_CACHES)
  for (const vai of ['coder', 'coder-lite', 'researcher']) {
    const out = economySteps(vai, CODER_STEPS, PROVIDERS, { home })
    assert.notEqual(out, CODER_STEPS)
    assert.deepEqual(
      out.map((s) => `${s.host}:${s.line}:${s.effort}:${s.model}`),
      [
        'codex:luna:high:gpt-6-luna',
        'agy:helium:high:gemini-helium',
        'codex:astra:medium:gpt-6.3-astra',
        'droid:sol:medium:gpt-6.1-sol',
        'claude:sonnet:medium:sonnet',
      ],
    )
    assert.deepEqual(out.map((s) => s.bac), [0, 1, 2, 3, 4])
  }
})

test('recon: giữ agy đầu (Gemini Helium high) + codex thứ hai (Luna Standard high), giữ dự phòng và Sonnet cuối', () => {
  const home = makeHome(FULL_CACHES)
  const out = economySteps('recon', RECON_STEPS, PROVIDERS, { home })
  assert.deepEqual(
    out.map((s) => `${s.host}:${s.line}:${s.effort}:${s.model}`),
    [
      'agy:helium:high:gemini-helium',
      'codex:luna:high:gpt-6-luna',
      'agy:hydrogen:medium:gemini-4-hydrogen-medium',
      'codex:sol:medium:gpt-6.2-sol',
      'claude:sonnet:medium:sonnet',
    ],
  )
})

test('không thêm nhà trả phí ngoài role đã có; không đưa Opus', () => {
  const home = makeHome(FULL_CACHES)
  const noClaudeNoCodex = [
    { bac: 0, host: 'agy', line: 'hydrogen', effort: 'medium', model: 'gemini-4-hydrogen-medium', runner: 'agy' },
  ]
  const out = economySteps('recon', noClaudeNoCodex, PROVIDERS, { home })
  assert.deepEqual(
    out.map((s) => `${s.host}:${s.model}`),
    ['agy:gemini-helium', 'agy:gemini-4-hydrogen-medium'],
  )

  const withOpus = [
    { bac: 0, host: 'codex', line: 'sol', effort: 'medium', model: 'gpt-6.2-sol', runner: 'codex' },
    { bac: 1, host: 'claude', line: 'opus', effort: 'high', model: 'opus', runner: 'claude' },
  ]
  const outNoOpus = economySteps('researcher', withOpus, PROVIDERS, { home })
  assert.ok(outNoOpus.every((s) => s.line !== 'opus' && !/opus/i.test(String(s.model))))
  assert.equal(outNoOpus.at(-1).host, 'claude')
  assert.equal(outNoOpus.at(-1).line, 'sonnet')
})

test('coder-mini và test-runner: dùng Luna, GLM Flash / DeepSeek Flash 1214 đúng ID, thêm MiniMax M3.1 Flash nếu có mặt', () => {
  const home = makeHome(FULL_CACHES)
  const coderMini = [
    { bac: 0, host: 'codex', line: 'luna', effort: 'medium', model: 'gpt-6-luna', runner: 'codex' },
    { bac: 1, host: 'codex', line: 'luna', effort: 'xhigh', model: 'gpt-6-luna', runner: 'codex' },
    { bac: 2, host: 'droid', line: 'glmflash', effort: 'low', model: 'glm-5.3-flash', runner: 'droid' },
    { bac: 3, host: 'claude', line: 'sonnet', effort: 'medium', model: 'sonnet', runner: 'claude' },
  ]
  const outMini = economySteps('coder-mini', coderMini, PROVIDERS, { home })
  assert.deepEqual(
    outMini.map((s) => `${s.host}:${s.model}:${s.effort}`),
    [
      'codex:gpt-6-luna:medium',
      'droid:glm-5.3-flash:low',
      'droid:minimax-m3.1-flash:low',
      'claude:sonnet:medium',
    ],
  )

  const testRunner = [
    { bac: 0, host: 'codex', line: 'luna', effort: 'high', model: 'gpt-6-luna', runner: 'codex' },
    { bac: 1, host: 'codex', line: 'luna', effort: 'xhigh', model: 'gpt-6-luna', runner: 'codex' },
    { bac: 2, host: 'droid', line: 'deepseekflash', effort: 'low', model: 'deepseek-v4.1-flash', runner: 'droid' },
    { bac: 3, host: 'claude', line: 'sonnet', effort: 'medium', model: 'sonnet', runner: 'claude' },
  ]
  const outTest = economySteps('test-runner', testRunner, PROVIDERS, { home })
  assert.deepEqual(
    outTest.map((s) => `${s.host}:${s.model}:${s.effort}`),
    [
      'codex:gpt-6-luna:high',
      'droid:deepseek-v4.1-flash-1214:low',
      'droid:minimax-m3.1-flash:low',
      'claude:sonnet:medium',
    ],
  )

  // Không có MiniMax M3.1 Flash trong cache Factory ⇒ không thêm
  const homeNoMm = makeHome({
    codex: FULL_CACHES.codex,
    acpRegistry_factory_droid: { models: [{ slug: 'deepseek-v4.1-flash-1214' }] },
  })
  const outNoMm = economySteps('test-runner', testRunner, PROVIDERS, { home: homeNoMm })
  assert.deepEqual(
    outNoMm.map((s) => `${s.host}:${s.model}`),
    ['codex:gpt-6-luna', 'droid:deepseek-v4.1-flash-1214', 'claude:sonnet'],
  )
})

test('tương thích laneTargets(steps, providers, lane, {}) hiện tại', () => {
  const home = makeHome(FULL_CACHES)
  const testRunner = [
    { bac: 0, host: 'codex', line: 'luna', effort: 'high', model: 'gpt-6-luna', runner: 'codex' },
    { bac: 1, host: 'droid', line: 'deepseekflash', effort: 'low', model: 'deepseek-v4.1-flash', runner: 'droid' },
    { bac: 2, host: 'claude', line: 'sonnet', effort: 'medium', model: 'sonnet', runner: 'claude' },
  ]
  const eco = economySteps('test-runner', testRunner, PROVIDERS, { home })
  const lane1 = laneTargets(eco, PROVIDERS, 1, {})
  const lane2 = laneTargets(eco, PROVIDERS, 2, {})
  assert.deepEqual(lane1.map((b) => `${b.target.providerInstanceId}:${b.target.model}`), [
    'codex:gpt-6-luna',
    'acpRegistry_factory_droid:deepseek-v4.1-flash-1214',
    'acpRegistry_factory_droid:minimax-m3.1-flash',
    'cl1:claude-sonnet-5-6',
  ])
  assert.deepEqual(lane2.map((b) => `${b.target.providerInstanceId}:${b.target.model}`), [
    'acpRegistry_factory_droid:deepseek-v4.1-flash-1214',
    'codex:gpt-6-luna',
    'acpRegistry_factory_droid:minimax-m3.1-flash',
    'cl1:claude-sonnet-5-6',
  ])

  const coderEco = economySteps('coder', CODER_STEPS, PROVIDERS, { home })
  const coderLane1 = laneTargets(coderEco, PROVIDERS, 1, {})
  assert.equal(coderLane1[0].target.providerInstanceId, 'codex')
  assert.equal(coderLane1[0].target.model, 'gpt-6-luna')
  assert.deepEqual(coderLane1[0].target.options, { reasoningEffort: 'high' })
  assert.equal(coderLane1.at(-1).target.model, 'claude-sonnet-5-6')
})

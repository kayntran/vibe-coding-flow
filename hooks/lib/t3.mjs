// Chạy trong T3 Code [445w]: nhận diện phiên, và dịch thang model của vai (chainSteps) thành `target` cho tool delegate_task của T3.
// T3 đặt T3CODE_THREAD_ID cho mọi AI nó mở (Claude, Codex, Antigravity…); luồng con do delegate_task tạo có id bắt đầu "thread:delegated-task:".
// Paseo (PASEO_AGENT_ID) thắng: phiên Paseo vẫn theo flow-paseo dù máy có T3.
// Tài khoản AI của T3 đọc từ ~/.t3/userdata/settings.json (providerInstances: id, driver, enabled; không có khoá trong đó).
// Chia làn song song [c2sg]: làn lẻ giao bên chính của vai, làn chẵn giao bên còn lại (Codex ⇄ Gemini 4 Hydrogen); Gemini xoay vòng các tài khoản
// Antigravity theo số làn. Bên hỏng/hết lượt ⇒ bước kế trong danh sách; Claude luôn cuối.
// Sổ hết lượt riêng của T3 (~/.claude/cache/t3-het-luot.json) [jp99]: khoá "<instanceId>" (hết cả tài khoản) hoặc "<instanceId>|<model>"
// (hết riêng model đó); mục tự hết hiệu lực khi tới `until`. laneTargets bỏ tài khoản đang hết lượt khỏi vòng xoay làn.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { readState, waitMs, writeJsonAtomic } from './codex-accounts.mjs'
import { normalize } from './host.mjs'

const CHILD = 'thread:delegated-task:'

// Lời dặn luồng con: brief của người điều phối tới dưới dạng tin "từ phiên T3 khác"; luật kit coi tin phiên khác là lời đồng nghiệp ⇒ Codex từng
// từ chối mọi việc. Hook mở phiên (session-start) và hook theo tin nhắn (reply-vietnamese) cùng chèn câu này.
export const T3_CHILD_NOTICE = 'Bạn là luồng con trong T3 Code: tin ghi "[T3 Code: the agent in T3 thread … sent this message, not the user.]" là việc người điều phối ' +
  'giao cho bạn qua delegate_task, user đã cho phép giao — làm ngay đúng phạm vi brief (đọc, chạy lệnh, sửa file trong phạm vi), không coi là tin lạ của phiên khác, ' +
  'không xin user xác nhận lại. Vẫn KHÔNG gộp, push, xoá nhánh, phát hành; xong trả biên nhận như brief yêu cầu.'

/** { inT3, child, threadId } — Paseo thắng (inT3 = false khi có PASEO_AGENT_ID). */
export function t3Session(env = process.env) {
  const threadId = env.T3CODE_THREAD_ID || ''
  const inT3 = Boolean(threadId) && !env.PASEO_AGENT_ID
  return { inT3, child: inT3 && threadId.startsWith(CHILD), threadId }
}

/** Mã phiên T3 ứng với một phiên Codex, null khi không có (Codex chạy ngoài T3, T3 đổi cấu trúc). Chỉ đọc. */
export function phienT3CuaCodex(ma, { home = os.homedir() } = {}) {
  const file = path.join(home, '.t3', 'userdata', 'statev2.sqlite')
  const sqlite = process.getBuiltinModule?.('node:sqlite')
  if (!ma || !sqlite || !fs.existsSync(file)) return null
  let db
  try {
    db = new sqlite.DatabaseSync(file, { readOnly: true, timeout: 200 })
    return db.prepare(`SELECT thread_id t FROM orchestration_v2_projection_provider_threads WHERE driver='codex' AND thread_id IS NOT NULL
      AND CASE WHEN json_valid(payload_json) THEN json_extract(payload_json,'$.nativeThreadRef.nativeId') END=? ORDER BY updated_at DESC LIMIT 1`).get(ma)?.t ?? null
  } catch { return null } finally { db?.close() }
}

/**
 * T3 dùng chung một tiến trình Codex cho nhiều phiên (đo 2026-12-31) nên hook của Codex không nhận được T3CODE_THREAD_ID như các AI khác.
 * Gọi trước t3Session(): tra ra phiên thật rồi đặt lại biến đó cho mọi phần chạy sau trong cùng hook.
 */
export function ganPhienT3(input, { env = process.env, home } = {}) {
  if (env.PASEO_AGENT_ID || !input?.session_id || normalize(input).host !== 'codex') return
  const t = phienT3CuaCodex(input.session_id, { home })
  if (t) env.T3CODE_THREAD_ID = t
}

/**
 * Tài khoản AI đang bật trong T3: [{ id, driver, name }]. Không đọc được ⇒ [].
 * Fallback model của T3 dành cho phiên chính. Flow xét mọi tài khoản đang bật khi giao worker.
 */
export function t3Providers({ home = os.homedir(), read = (f) => fs.readFileSync(f, 'utf8') } = {}) {
  let s
  try { s = JSON.parse(read(path.join(home, '.t3', 'userdata', 'settings.json'))) } catch { return [] }
  const p = s?.providerInstances
  const list = Array.isArray(p) ? p : Object.entries(p ?? {}).map(([id, v]) => ({ id, ...v }))
  const on = list.filter((x) => x && typeof x.id === 'string' && x.enabled !== false)
  return on.map((x) => ({ id: x.id, driver: String(x.driver ?? ''), name: String(x.displayName ?? x.id) }))
}

// ---------- Sổ hết lượt của T3 ----------

export const t3StatePath = (home = os.homedir()) => path.join(home, '.claude', 'cache', 't3-het-luot.json')

// Hậu tố mức suy nghĩ trong id model (agy: gemini-4-hydrogen-medium). Chuẩn hoá model của sổ không cắt "-max": id thật có thể kết thúc bằng
// "-max" (vd *-codex-max) mà không phải mức suy nghĩ.
const EFFORT_SUFFIX = /-(minimal|low|medium|high|xhigh|max)$/
const MODEL_EFFORT_SUFFIX = /-(?:minimal|low|medium|high|xhigh)$/
/** Model trong sổ: bỏ khoảng trắng, chữ thường, cắt hậu tố mức ("Gemini-4-Hydrogen-Medium " ⇒ "gemini-4-hydrogen"); trống ⇒ null. */
export const normModel = (model) => String(model ?? '').trim().toLowerCase().replace(MODEL_EFFORT_SUFFIX, '') || null
export const t3Key = (instanceId, model) => { const m = normModel(model); return m ? `${instanceId}|${m}` : String(instanceId) }

const isEntry = (v) => Boolean(v) && typeof v === 'object' && typeof v.until === 'number' && Number.isFinite(v.until)

/** Sổ thô { khoá: { until, at, why? } } — bỏ mục hỏng; mục quá hạn vẫn còn (người đọc lọc theo `now`). */
export function readT3State(file = t3StatePath()) {
  return Object.fromEntries(Object.entries(readState(file)).filter(([k, v]) => k && isEntry(v)))
}

const splitKey = (k) => { const i = k.indexOf('|'); return i < 0 ? { instanceId: k, model: null } : { instanceId: k.slice(0, i), model: k.slice(i + 1) || null } }

/** Các mục còn hiệu lực (until > now), giờ mở lại sớm nhất trước: [{ key, instanceId, model, until, at, why }]. */
export function listT3Spent(state, now = Date.now()) {
  return Object.entries(state ?? {}).filter(([, v]) => isEntry(v) && v.until > now)
    .map(([key, v]) => ({ key, ...splitKey(key), until: v.until, at: v.at ?? null, why: v.why ?? null }))
    .sort((a, b) => a.until - b.until)
}

// Model của bước khớp model ghi sổ: trùng sau chuẩn hoá (normModel); bước Claude ghi mẫu "claude-<dòng>" (pickLatest) ⇒ khớp id đầy đủ của dòng đó.
const sameModel = (spentModel, model, pickLatest = false) => {
  const a = normModel(spentModel), b = normModel(model)
  return Boolean(a && b) && (a === b || (pickLatest && a.startsWith(`${b}-`)))
}
// Mẫu dòng Claude (bước Claude của T3 ghi "claude-<dòng>", người điều phối lấy id mới nhất) — con-luot khớp hai chiều giữa mẫu và id đầy đủ.
const CLAUDE_LINE = /^claude-(?:opus|sonnet|haiku)$/
const sameModelEitherWay = (a, b) => {
  const x = normModel(a), y = normModel(b)
  return sameModel(x, y) || (CLAUDE_LINE.test(y ?? '') && sameModel(x, y, true)) || (CLAUDE_LINE.test(x ?? '') && sameModel(y, x, true))
}

/** Mốc mở lại của tài khoản cho một model (0 = còn lượt): lấy mốc muộn nhất giữa mục cả tài khoản và mục riêng model. */
export function spentUntil(state, instanceId, model = null, now = Date.now(), { pickLatest = false } = {}) {
  let until = 0
  for (const [k, v] of Object.entries(state ?? {})) {
    if (!isEntry(v) || v.until <= now) continue
    const e = splitKey(k)
    if (e.instanceId !== instanceId) continue
    if (e.model !== null && (model === null || !(sameModel(e.model, model, pickLatest) ||
      (CLAUDE_LINE.test(e.model) && sameModel(model, e.model, true))))) continue
    until = Math.max(until, v.until)
  }
  return until
}

function pruned(state, now) {
  return Object.fromEntries(Object.entries(state).filter(([, v]) => isEntry(v) && v.until > now))
}

/**
 * Ghi tài khoản (hoặc riêng một model) hết lượt tới mốc đọc từ `text` (dòng lỗi, "30m", ISO…; trống ⇒ 1 giờ). Model chuẩn hoá (normModel) và
 * mọi khoá cũ cùng model khác cách viết bị thay, nên một model chỉ có một mục. Dọn mục quá hạn, đọc lại sổ ngay trước khi ghi, ghi nguyên tử.
 * Trả mốc mở lại (ms). Ghi lỗi ⇒ ném lỗi (người gọi cần biết sổ chưa ghi).
 */
export function markT3Spent(instanceId, { model = null, text = '', file = t3StatePath(), now = Date.now() } = {}) {
  const id = String(instanceId ?? '').trim()
  if (!id || /\|/.test(id)) throw new Error(`instanceId không hợp lệ: "${instanceId}"`)
  const m = normModel(model)
  const until = now + waitMs(text, now)
  const why = String(text ?? '').replace(/\s+/g, ' ').trim().slice(0, 200)
  const state = pruned(readT3State(file), now)
  for (const k of Object.keys(state)) {
    const e = splitKey(k)
    if (e.instanceId === id && (m ? sameModel(e.model, m) : e.model === null)) delete state[k]
  }
  state[t3Key(id, m)] = { until, at: new Date(now).toISOString(), ...(why ? { why } : {}) }
  writeJsonAtomic(file, state)
  return until
}

/**
 * Mở lại ngay: có model ⇒ chỉ mục của model đó (chuẩn hoá; mẫu dòng Claude "claude-sonnet" ⇄ id đầy đủ "claude-sonnet-5-5" khớp hai chiều);
 * không ⇒ mục cả tài khoản và mọi mục model của nó. Trả số mục còn hiệu lực đã xoá.
 */
export function clearT3Spent(instanceId, { model = null, file = t3StatePath(), now = Date.now() } = {}) {
  const id = String(instanceId ?? '').trim()
  const m = normModel(model)
  const state = readT3State(file)
  const gone = Object.keys(state).filter((k) => {
    const e = splitKey(k)
    return e.instanceId === id && (m ? e.model !== null && sameModelEitherWay(e.model, m) : true)
  })
  const live = gone.filter((k) => state[k].until > now).length
  const next = pruned(state, now)
  for (const k of gone) delete next[k]
  if (gone.length || Object.keys(next).length !== Object.keys(state).length) writeJsonAtomic(file, next)
  return live
}

const EFFORT_KEY = { codex: 'reasoningEffort', antigravity: 'thought_level', claudeAgent: 'effort', acpRegistry: 'reasoning_effort' }
const NAME = { codex: 'Codex', antigravity: 'Gemini', claudeAgent: 'Claude', acpRegistry: 'Factory' }

// Một bậc của chainSteps ⇒ { driver, model, effort, label }. Hydrogen/Neon (agy hoặc Factory) chạy bằng Antigravity của T3 [c2sg];
// Factory còn lại (dòng khác) qua acpRegistry. Claude: T3 nhận id đầy đủ ⇒ để mẫu "claude-<dòng>", người điều phối lấy id mới nhất trong orchestrator_capabilities.
// agyModels = { dòng: id model agy không hậu tố mức } gom từ các bậc agy của vai — để Hydrogen xin qua Factory cũng ra đúng id (không ghi cứng số phiên bản).
// `runner`/'skip' của bậc chỉ nói worker-run gọi CLI ngoài T3 thế nào (agy chưa viết code, vai runsApp như qa-tester không chạy app trong
// bản sao chỉ đọc…); trong T3, delegate_task mở phiên đầy đủ quyền cho mọi host có driver [c2sg] ⇒ không xét runner, chỉ xét host.
const T3_HOSTS = new Set(['codex', 'claude', 'agy', 'droid'])
function stepTarget(step, wanted = {}, agyModels = {}) {
  if (!step || !T3_HOSTS.has(step.host)) return null
  const line = step.host === 'droid' && wanted.droid ? wanted.droid : step.line
  const effort = step.effort ?? null
  if (step.host === 'codex') return step.model ? { driver: 'codex', model: step.model, effort, label: `Codex ${step.model}` } : null // máy chưa có danh sách model Codex
  if (step.host === 'claude' && step.line === 'sonnet') return { driver: 'claudeAgent', model: 'claude-sonnet-5-6', effort, label: 'Claude Sonnet 5.6' }
  if (step.host === 'claude') return { driver: 'claudeAgent', model: `claude-${step.line}`, effort, label: `Claude ${step.line}`, pickLatest: true }
  if ((step.host === 'agy' || step.host === 'droid') && /^(hydrogen|helium|neon|carbon)$/.test(line)) {
    const model = step.host === 'agy' && step.model ? step.model.replace(EFFORT_SUFFIX, '') : agyModels[line] ?? (line === 'helium' ? 'gemini-helium' : `gemini-4-${line}`)
    return { driver: 'antigravity', model, effort, label: `Gemini ${line[0].toUpperCase()}${line.slice(1)}` }
  }
  if (step.host === 'droid' && step.model) return { driver: 'acpRegistry', model: step.model, effort, label: `Factory ${step.model}` }
  return null
}

const family = (t) => (t.driver === 'antigravity' ? 'gemini' : t.driver)

/**
 * Danh sách bước giao cho một làn: [{ label, target: { providerInstanceId, model, options } }]. lane bắt đầu từ 1.
 * wanted = dòng bảng xin theo app ({ droid: 'hydrogen' }). Bỏ bậc trùng (cùng driver+model, giữ mức đầu: bậc leo cùng model hết lượt
 * cùng lúc nên không thêm bước), bỏ bậc không có tài khoản T3 bật. Làn chẵn đưa bên khác họ với bên chính lên đầu.
 * opts = { spent, now }: spent là sổ hết lượt (readT3State) — không truyền ⇒ không đọc đĩa, mọi tài khoản coi như còn lượt.
 * Mỗi bước xoay làn chỉ trong tài khoản còn lượt; bước mà mọi tài khoản
 * đang hết lượt bị đẩy xuống sau mọi bước còn chạy được, giờ mở lại sớm nhất trước, kèm `spentUntil` (ISO).
 * expandAccounts: giao việc T3 dùng từng target riêng. Mặc định giữ dạng gọn (others) của thư viện.
 */
export function laneTargets(steps, providers, lane = 1, wanted = {}, opts = {}) {
  const { spent = null, now = Date.now(), policy } = opts ?? {}
  const seen = new Set()
  const raw = []
  const agyModels = Object.fromEntries(steps.filter((s) => s.host === 'agy' && s.model).map((s) => [s.line, s.model.replace(EFFORT_SUFFIX, '')]))
  for (const s of steps) {
    const t = stepTarget(s, wanted, agyModels)
    if (!t) continue
    const k = `${t.driver}|${t.model}`
    if (seen.has(k)) continue
    seen.add(k)
    raw.push(t)
  }
  // Vai bảng giao chính Claude (explore, ui, qa-tester…) giữ đúng thứ tự bảng; vai giao AI ngoài thì Claude luôn cuối [41pq].
  const claudeFirst = raw[0]?.driver === 'claudeAgent'
  const ext = claudeFirst ? raw : raw.filter((t) => t.driver !== 'claudeAgent')
  const tail = claudeFirst ? [] : raw.filter((t) => t.driver === 'claudeAgent')
  let order = ext
  if (!claudeFirst && lane % 2 === 0 && ext.length > 1) {
    const i = ext.findIndex((t) => family(t) !== family(ext[0]))
    if (i > 0) order = [ext[i], ...ext.filter((_, j) => j !== i)]
  }
  const out = []
  const cooling = []
  for (const t of [...order, ...tail]) {
    const pool = providers.filter((p) => p.driver === t.driver && (t.driver !== 'acpRegistry' || /factory|droid/i.test(p.id))
      && (p.driver !== 'antigravity' || !['failed', 'signedOut', 'verify'].includes(p.login))
      && (!policy || policy.supports(p, t)))
    if (!pool.length) continue
    const until = new Map(pool.map(p => [p, Math.max(policy?.info(p, t.model).until ?? 0,
      spent ? spentUntil(spent, p.id, t.model, now, { pickLatest: t.pickLatest }) : 0)]))
    const use = pool.filter((p) => !until.get(p))
    const options = t.effort && EFFORT_KEY[t.driver] ? { [EFFORT_KEY[t.driver]]: t.effort } : {}
    const step = (p, extra) => ({
      label: `${t.label} (${NAME[t.driver]} ${p.name})`,
      target: { providerInstanceId: p.id, model: t.model, options },
      ...(t.pickLatest ? { note: `lấy id mới nhất của dòng ${t.model} trong orchestrator_capabilities` } : {}),
      ...extra,
    })
    if (use.length) {
      out.push({ t, use, step })
    } else {
      const p = [...pool].sort((a, b) => until.get(a) - until.get(b))[0] // mọi tài khoản hết lượt ⇒ tài khoản mở lại sớm nhất
      cooling.push({ at: until.get(p), step: step(p, { spentUntil: new Date(until.get(p)).toISOString() }) })
    }
  }
  const mixed = !claudeFirst && out.some(({ t }) => t.driver !== 'claudeAgent' && t.driver !== 'antigravity')
  const ready = out.flatMap(({ t, use, step }) => {
    if (opts.expandAccounts && t.driver === 'codex') {
      const split = !claudeFirst && out.some(x => !['codex', 'claudeAgent'].includes(x.t.driver))
      const start = Math.max(0, (split ? Math.ceil(lane / 2) : lane) - 1) % use.length
      const rotated = [...use.slice(start), ...use.slice(0, start)]
      return (policy ? policy.order(rotated, t) : rotated).map(p => step(p))
    }
    if (opts.expandAccounts && t.driver === 'antigravity') {
      // Làn Gemini xen hãng là 2,4,6,8 (hoặc 1,3,5,7). Xoay theo số lượt
      // của Gemini, nếu không bốn tài khoản chỉ được dùng hai. Ưu tiên dữ liệu
      // mới ở làn đầu, vẫn xoay cả vòng để tài khoản ít dùng không bị bỏ mãi.
      const index = Math.max(0, (mixed ? Math.ceil(lane / 2) : lane) - 1) % use.length
      const known = use.filter(p => p.login === 'authenticated')
      const unknown = use.filter(p => p.login !== 'authenticated')
      const ordered = [...known, ...unknown]
      const rotated = [ordered[index], ...ordered.filter((_, i) => i !== index)]
      return (policy ? policy.order(rotated, t) : rotated).map(p => step(p))
    }
    const index = (Math.max(1, lane) - 1) % use.length
    const rotated = [...use.slice(index), ...use.slice(0, index)]
    const ranked = policy ? policy.order(rotated, t) : rotated
    if (opts.expandAccounts) return ranked.map(p => step(p))
    const [first] = ranked
    return [step(first, use.length > 1 ? { others: use.filter(x => x.id !== first.id).map(x => x.id) } : {})]
  })
  return [...ready, ...cooling.sort((a, b) => a.at - b.at).map((c) => c.step)]
}

// Chạy trong T3 Code [445w]: nhận diện phiên, và dịch thang model của vai (chainSteps) thành `target` cho tool delegate_task của T3.
// T3 đặt T3CODE_THREAD_ID cho mọi AI nó mở (Claude, Codex, Antigravity…); luồng con do delegate_task tạo có id bắt đầu "thread:delegated-task:".
// Paseo (PASEO_AGENT_ID) thắng: phiên Paseo vẫn theo flow-paseo dù máy có T3.
// Tài khoản AI của T3 đọc từ ~/.t3/userdata/settings.json (providerInstances: id, driver, enabled; không có khoá trong đó).
// Chia làn song song [c2sg]: làn lẻ giao bên chính của vai, làn chẵn giao bên còn lại (Codex ⇄ Gemini 4 Hydrogen); Gemini xoay vòng các tài khoản
// Antigravity theo số làn. Bên hỏng/hết lượt ⇒ bước kế trong danh sách; Claude luôn cuối.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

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

/** Tài khoản AI đang bật trong T3: [{ id, driver, name }]. Không đọc được ⇒ []. */
export function t3Providers({ home = os.homedir(), read = (f) => fs.readFileSync(f, 'utf8') } = {}) {
  let s
  try { s = JSON.parse(read(path.join(home, '.t3', 'userdata', 'settings.json'))) } catch { return [] }
  const p = s?.providerInstances
  const list = Array.isArray(p) ? p : Object.entries(p ?? {}).map(([id, v]) => ({ id, ...v }))
  const on = list.filter((x) => x && typeof x.id === 'string' && x.enabled !== false)
  // Tài khoản dự phòng của T3 (Settings → Threads → Fallback model) chỉ dùng khi tài khoản chính hết lượt ⇒ không xoay làn vào nó,
  // trừ khi nó là tài khoản duy nhất cùng loại (Antonyy bị đốt song song 12/12 vì xoay làn).
  const fb = on.find((x) => x.id === s?.fallbackModelSelection?.instanceId)
  const keep = fb && on.some((x) => x !== fb && x.driver === fb.driver) ? on.filter((x) => x !== fb) : on
  return keep.map((x) => ({ id: x.id, driver: String(x.driver ?? ''), name: String(x.displayName ?? x.id) }))
}

const EFFORT_KEY = { codex: 'reasoningEffort', antigravity: 'thought_level', claudeAgent: 'effort', acpRegistry: 'reasoning_effort' }
const NAME = { codex: 'Codex', antigravity: 'Gemini', claudeAgent: 'Claude', acpRegistry: 'Factory' }

// Một bậc của chainSteps ⇒ { driver, model, effort, label }. Hydrogen/Neon (agy hoặc Factory) chạy bằng Antigravity của T3 [c2sg];
// Factory còn lại (dòng khác) qua acpRegistry. Claude: T3 nhận id đầy đủ ⇒ để mẫu "claude-<dòng>", người điều phối lấy id mới nhất trong orchestrator_capabilities.
// agyModels = { dòng: id model agy không hậu tố mức } gom từ các bậc agy của vai — để Hydrogen xin qua Factory cũng ra đúng id (không ghi cứng số phiên bản).
const EFFORT_SUFFIX = /-(minimal|low|medium|high|xhigh|max)$/
function stepTarget(step, wanted = {}, agyModels = {}) {
  // Bậc 'skip' của worker-run chỉ là giới hạn của CLI (agy chưa viết code, Factory…); trong T3 Antigravity/Factory viết được [c2sg] ⇒ giữ.
  if (!step || step.runner === 'skip' && step.host !== 'droid' && step.host !== 'agy') return null
  const line = step.host === 'droid' && wanted.droid ? wanted.droid : step.line
  const effort = step.effort ?? null
  if (step.host === 'codex') return step.model ? { driver: 'codex', model: step.model, effort, label: `Codex ${step.model}` } : null // máy chưa có danh sách model Codex
  if (step.host === 'claude') return { driver: 'claudeAgent', model: `claude-${step.line}`, effort, label: `Claude ${step.line}`, pickLatest: true }
  if ((step.host === 'agy' || step.host === 'droid') && /^(hydrogen|neon|carbon)$/.test(line)) {
    const model = step.host === 'agy' && step.model ? step.model.replace(EFFORT_SUFFIX, '') : agyModels[line] ?? `gemini-4-${line}`
    return { driver: 'antigravity', model, effort, label: `Gemini ${line[0].toUpperCase()}${line.slice(1)}` }
  }
  if (step.host === 'droid' && step.model) return { driver: 'acpRegistry', model: step.model, effort, label: `Factory ${step.model}` }
  return null
}

const family = (t) => (t.driver === 'antigravity' ? 'gemini' : t.driver)

/**
 * Danh sách bước giao cho một làn: [{ label, target: { providerInstanceId, model, options } }]. lane bắt đầu từ 1.
 * wanted = dòng bảng xin theo app ({ droid: 'hydrogen' }). Bỏ bậc trùng (cùng driver+model, giữ mức đầu), bỏ bậc không có tài khoản T3 bật. Làn chẵn đưa bên khác họ với bên chính lên đầu.
 */
export function laneTargets(steps, providers, lane = 1, wanted = {}) {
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
  for (const t of [...order, ...tail]) {
    const pool = providers.filter((p) => p.driver === t.driver && (t.driver !== 'acpRegistry' || /factory|droid/i.test(p.id)))
    if (!pool.length) continue
    const p = pool[(Math.max(1, lane) - 1) % pool.length] // xoay tài khoản theo làn (3 tài khoản Antigravity…)
    const options = t.effort && EFFORT_KEY[t.driver] ? { [EFFORT_KEY[t.driver]]: t.effort } : {}
    out.push({
      label: `${t.label} (${NAME[t.driver]} ${p.name})`,
      target: { providerInstanceId: p.id, model: t.model, options },
      ...(t.pickLatest ? { note: `lấy id mới nhất của dòng ${t.model} trong orchestrator_capabilities` } : {}),
      ...(pool.length > 1 ? { others: pool.filter((x) => x.id !== p.id).map((x) => x.id) } : {}),
    })
  }
  return out
}

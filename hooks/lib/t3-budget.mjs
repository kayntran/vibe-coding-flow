// Đọc Flow Monitor và T3 theo giờ đo của từng cửa sổ, không theo giờ cập nhật đăng nhập.
import os from 'node:os'
import path from 'node:path'
import { readState } from './codex-accounts.mjs'
import { monitorLimits } from './t3-monitor.mjs'

const HOUR = 3600000
const FRESH = HOUR / 4
const HINT_TTL = 24 * HOUR
const kinds = ['weekly', 'session', 'monthly']
const pct = x => Number.isFinite(x) && x >= 0 && x <= 100

function inferKind(driver, id, row, samples) {
  if (driver === 'claudeAgent') return id === 'five_hour' ? 'session' : /^seven_day(?:_|$)/.test(id) ? 'weekly' : null
  if (driver === 'antigravity') return id.endsWith('-5h') ? 'session' : id.endsWith('-weekly') ? 'weekly' : null
  if (driver !== 'codex') return null
  if (id === 'secondary' || (id === 'primary' && row.resets_at - row.at > 5 * HOUR)) return 'weekly'
  // Codex chỉ có primary có thể là gói tuần kể cả lúc còn dưới 5 giờ.
  return id === 'primary' && samples.get('secondary')?.at === row.at ? 'session' : null
}

export function readBudgets(providers, { home, now = Date.now(), monitorFile } = {}) {
  const monitor = monitorLimits({ home, file: monitorFile, now, freshMs: HINT_TTL })
  home ??= os.homedir()
  return new Map(providers.map(p => {
    const cache = /^[\w.-]+$/.test(p.id) ? readState(path.join(home, '.t3', 'caches', p.id + '.json')) : {}
    const match = cache.instanceId === p.id && cache.driver === p.driver
    const data = match && cache.usageLimits
    const at = Date.parse(data?.checkedAt)
    const windows = [], hints = []
    const source = new Map()
    for (const w of Array.isArray(data?.windows) ? data.windows : []) {
      if (w?.id) source.set(w.id, { w, measured: at, via: 't3' })
    }
    const samples = monitor.get(p.id)
    for (const [id, row] of samples ?? []) {
      const base = source.get(id)?.w
      if (!pct(row.used) || !Number.isSafeInteger(row.resets_at) || row.resets_at <= now) continue
      if (base && at <= now && pct(base.usedPercent) && Date.parse(base.resetsAt) > now &&
          (row.at < at || (row.at === at && base.usedPercent > row.used))) continue
      const kind = inferKind(p.driver, id, row, samples) ?? base?.kind
      const duration = base?.kind === kind && Number.isFinite(base?.windowDurationMins) && base.windowDurationMins > 0
        ? base.windowDurationMins : { weekly: 10080, session: 300, monthly: 44640 }[kind]
      if (!kinds.includes(kind) || row.resets_at - now > (duration + 15) * 60000) continue
      source.set(id, { w: { id, kind, usedPercent: row.used, resetsAt: new Date(row.resets_at).toISOString(), windowDurationMins: duration },
        measured: row.at, via: 'flow-monitor', hintOnly: !base && now - row.at > FRESH })
    }
    for (const { w, measured, via, hintOnly } of source.values()) {
      const fresh = measured <= now && now - measured <= FRESH
      const reset = Date.parse(w?.resetsAt)
      if (!kinds.includes(w?.kind) || !pct(w.usedPercent) || typeof w.id !== 'string' || !/^[\w.-]{1,100}$/.test(w.id) || !Number.isFinite(reset)) continue
      const hours = (reset - now) / HOUR
      const duration = Number.isFinite(w.windowDurationMins) && w.windowDurationMins > 0 ? w.windowDurationMins / 60 : { weekly: 168, session: 5, monthly: 744 }[w.kind]
      const valid = fresh && hours > 0 && hours <= duration + 0.25
      // Chỉ dùng số cũ trong cùng chu kỳ để giảm ưu tiên, không khóa tài khoản.
      if (!fresh && measured < now && now - measured <= HINT_TTL && hours > 0 && hours <= duration) {
        hints.push({ id: w.id, kind: w.kind, left: 100 - w.usedPercent, hours, duration, reset, at: measured, source: via })
      }
      if (hintOnly) continue
      const before = w.kind === 'session' && samples?.get(w.id)?.before
      const trend = before && Math.abs(before.resets_at-reset)<=60000 && measured-before.at>=60000
        ? { at: before.at, left: 100-before.used } : null
      windows.push({ id: w.id, kind: w.kind, left: 100 - w.usedPercent, reset, hours, duration, valid, at: measured, source: via, trend, age: now-measured })
    }
    const models = new Set((match && Array.isArray(cache.models) ? cache.models : []).map(x => x?.slug).filter(Boolean))
    const latest = Math.max(0, ...windows.map(w => w.at).filter(t => Number.isFinite(t) && t <= now))
    return [p.id, { at: latest || null, windows, hints, models, driver: p.driver }]
  }))
}

function applies(driver, id, model) {
  if (driver === 'antigravity') return id.startsWith(model.startsWith('gemini-') ? 'gemini-' : '3p-')
  if (driver === 'claudeAgent') return id === 'five_hour' || id === 'seven_day' ||
    ['sonnet', 'opus', 'fable', 'haiku'].some(line => model.startsWith('claude-' + line) && id === 'seven_day_' + line)
  if (driver === 'codex') return id === 'primary' || id === 'secondary'
  return false
}

export function budgetFor(budget, model, { busy = 0, previous = new Map() } = {}) {
  const windows = (budget?.windows ?? []).filter(w => w.valid && applies(budget.driver, w.id, model))
  const tightest = kind => windows.filter(w => w.kind === kind).sort((a, b) => a.left - b.left)[0]
  const week = tightest('weekly'), session = tightest('session')
  const until = Math.max(0, ...windows.filter(w => w.left === 0).map(w => w.reset))
  // Hiệu số quan sát được trong cùng chu kỳ, không ngoại suy khi chưa đủ 24 giờ.
  const baseline = week && previous.get(week.id + ':' + week.reset)
  const used = Number.isFinite(baseline) ? Math.max(0, baseline - week.left) : null
  const rapid = week?.hours > 24 && used >= 20
  const low = session?.left <= 15 || week?.left <= 5
  const hints = (budget?.hints ?? []).filter(w => applies(budget.driver, w.id, model))
  const hint = hints.filter(w => w.kind === 'weekly' && (!week || w.left < week.left)).sort((a,b) => a.left - b.left)[0]
  const sessionHint = hints.some(w => w.kind === 'session' && w.left <= 15)
  const pace = hint ?? week
  const surplus = pace ? pace.left - 100 * pace.hours / pace.duration : null
  const prior = session?.trend ?? previous.get('session:' + session?.id)
  const elapsed = prior && session ? (session.at - prior.at) / 60000 : 0
  const drop = prior && session ? prior.left - session.left : 0
  const rate = elapsed >= 1 && elapsed <= 15 && drop >= 2 ? drop / elapsed : null
  const sessionMinutes = rate ? Math.max(0, Math.floor(session.left / rate - (session.age ?? 0) / 60000)) : null
  // Mốc 45 phút là khoảng tránh dồn thêm việc, không phải lệnh khóa. Không ngoại suy qua reset.
  const draining = sessionMinutes !== null && sessionMinutes < Math.min(45, session.hours * 60)
  const scarce = low || sessionHint || Boolean(pace && pace.left <= 15 && surplus < 0)
  const risk = scarce ? 3 : draining || busy >= 2 ? 2 : rapid ? 1 : 0
  const protect = risk > 0
  // Hạ ưu tiên việc phụ khi vượt nhịp. Không giả định mức tiêu của một worker bằng số token cố định.
  const balance = hint ? Math.min(0, surplus) - 25 : surplus ?? -50
  const score = Math.round((balance - busy * 25 - (rapid ? 100 : 0) - (low || sessionHint ? 200 : 0)) * 100) / 100
  const evidence = w => ({ id:w.id, kind:w.kind, left:w.left, reset:w.reset, at:w.at, source:w.source })
  return { score, until, low, rapid, protect, weeklyHint: Boolean(hint), sessionHint, busy, used, week: week?.left ?? null, session: session?.left ?? null,
    risk, draining, sessionMinutes, baseline: prior ?? null, windows: windows.map(evidence), stale: hints.map(evidence) }
}

// Chỉ so tài khoản cùng model. Khi thiếu số liệu vẫn giữ thứ tự xoay làn làm tiêu chí hòa.
export function budgetPolicy(budgets, { busy = new Map(), previous = new Map(), checkEconomyModels = false } = {}) {
  const info = (p, model) => budgetFor(budgets.get(p.id), model, { busy: busy.get(p.id), previous: previous.get(p.id) })
  return {
    info,
    supports(p, t) {
      const models = budgets.get(p.id)?.models
      if (t.pickLatest) return true
      // Model mới của chế độ tiết kiệm phải có trên đúng tài khoản.
      if (checkEconomyModels && /^(gpt-[\d.]+-luna|gemini-.*helium|glm-|deepseek-|minimax-)/i.test(t.model)) {
        if (models?.size) return models.has(t.model)
        return ![...budgets.values()].some(b => b.driver === p.driver && b.models.has(t.model))
      }
      return true
    },
    order(list, t) {
      return [...list].sort((a, b) => {
        const left = info(a, t.model), right = info(b, t.model)
        return left.risk - right.risk || right.score - left.score
      })
    },
  }
}

export function usageReport(providers, budgets, now = Date.now()) {
  return providers.map(p => {
    const b = budgets.get(p.id)
    return {
      id: p.id, driver: p.driver, reserve: false, login: p.login,
      checkedAt: b?.at == null ? null : new Date(b.at).toISOString(),
      windows: (b?.windows ?? []).map(w => ({
        id: w.id, kind: w.kind, source: w.source, measuredAt: Number.isFinite(w.at) ? new Date(w.at).toISOString() : null,
        remaining: w.valid ? Math.round(w.left * 10) / 10 : null,
        reset: new Date(w.reset).toISOString(), state: w.valid ? 'fresh' : w.reset <= now ? 'expired' : 'unknown',
      })),
    }
  })
}

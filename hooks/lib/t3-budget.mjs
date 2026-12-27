// Đọc trực tiếp bản đo T3. Không dùng mtime hoặc checkedAt của trạng thái đăng nhập làm tuổi hạn mức.
import os from 'node:os'
import path from 'node:path'
import { readState } from './codex-accounts.mjs'

const HOUR = 3600000
const FRESH = HOUR / 4
const kinds = ['weekly', 'session', 'monthly']
const pct = x => Number.isFinite(x) && x >= 0 && x <= 100

export function readBudgets(providers, { home = os.homedir(), now = Date.now() } = {}) {
  return new Map(providers.map(p => {
    const cache = /^[\w.-]+$/.test(p.id) ? readState(path.join(home, '.t3', 'caches', p.id + '.json')) : {}
    const match = cache.instanceId === p.id && cache.driver === p.driver
    const data = match && cache.usageLimits
    const at = Date.parse(data?.checkedAt)
    const age = now - at
    const fresh = age >= 0 && age <= FRESH
    const windows = []
    for (const w of Array.isArray(data?.windows) ? data.windows : []) {
      const reset = Date.parse(w?.resetsAt)
      if (!kinds.includes(w?.kind) || !pct(w.usedPercent) || typeof w.id !== 'string' || !/^[\w.-]{1,100}$/.test(w.id) || !Number.isFinite(reset)) continue
      const hours = (reset - now) / HOUR
      const duration = Number.isFinite(w.windowDurationMins) && w.windowDurationMins > 0 ? w.windowDurationMins / 60 : { weekly: 168, session: 5, monthly: 744 }[w.kind]
      const valid = fresh && hours > 0 && hours <= duration + 0.25
      windows.push({ id: w.id, kind: w.kind, left: 100 - w.usedPercent, reset, hours, duration, valid })
    }
    const models = new Set((match && Array.isArray(cache.models) ? cache.models : []).map(x => x?.slug).filter(Boolean))
    return [p.id, { at: Number.isFinite(at) ? at : null, windows, models, driver: p.driver }]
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
  const surplus = week ? week.left - 100 * week.hours / week.duration : null
  // Hạ ưu tiên việc phụ khi vượt nhịp. Không giả định mức tiêu của một worker bằng số token cố định.
  const score = Math.round(((surplus ?? -50) - busy * 25 - (rapid ? 100 : 0) - (low ? 200 : 0)) * 100) / 100
  const openReserve = Boolean(week && session && week.hours <= 24 && week.left > (week.hours <= 6 ? 5 : 20) &&
    session.left > 30 && busy === 0 && surplus > 0)
  return { score, until, openReserve, low, rapid, busy, used, week: week?.left ?? null, session: session?.left ?? null }
}

// Chỉ so tài khoản cùng model. Khi thiếu số liệu vẫn giữ thứ tự xoay làn làm tiêu chí hòa.
export function budgetPolicy(budgets, { busy = new Map(), previous = new Map(), trial = false } = {}) {
  const info = (p, model) => budgetFor(budgets.get(p.id), model, { busy: busy.get(p.id), previous: previous.get(p.id) })
  return {
    info,
    supports(p, t) {
      const models = budgets.get(p.id)?.models
      if (t.pickLatest) return true
      // Model mới của chế độ tiết kiệm phải có trên đúng tài khoản.
      if (trial && /^(gpt-[\d.]+-luna|gemini-.*helium|glm-|deepseek-|minimax-)/i.test(t.model)) {
        if (models?.size) return models.has(t.model)
        return ![...budgets.values()].some(b => b.driver === p.driver && b.models.has(t.model))
      }
      return true
    },
    choose(live, t) {
      const regular = live.filter(p => !p.fallback)
      if (!regular.length) return live
      return trial ? live.filter(p => !p.fallback || info(p, t.model).openReserve) : regular
    },
    order(list, t) {
      if (!trial) return list
      return [...list].sort((a, b) => info(b, t.model).score - info(a, t.model).score)
    },
  }
}

export function usageReport(providers, budgets, now = Date.now()) {
  return providers.map(p => {
    const b = budgets.get(p.id)
    return {
      id: p.id, driver: p.driver, reserve: Boolean(p.fallback), login: p.login,
      checkedAt: b?.at == null ? null : new Date(b.at).toISOString(),
      windows: (b?.windows ?? []).map(w => ({
        id: w.id, kind: w.kind, remaining: w.valid ? Math.round(w.left * 10) / 10 : null,
        reset: new Date(w.reset).toISOString(), state: w.valid ? 'fresh' : w.reset <= now ? 'expired' : 'unknown',
      })),
    }
  })
}

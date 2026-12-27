// Chế độ tiết kiệm cho T3 Code [c7st][jp99][d0gd]: hạ bậc model của vai chạy đối chiếu dựa trên slug thật trong ~/.t3/caches/<id>.json.
// Chỉ đọc danh sách model.slug (không đọc auth/bí mật); thiếu cache thì giữ nguyên bậc cũ. Vai quan trọng/không liên quan trả nguyên tham chiếu steps.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const CORE_ROLES = new Set(['coder', 'coder-lite', 'recon', 'researcher'])
const MINI_ROLES = new Set(['coder-mini', 'test-runner'])

// Chỉ áp dụng cho vai có phạm vi hẹp. Vai mới hoặc việc khó tiếp tục đối chiếu.
export function defaultMode(role) {
  return MINI_ROLES.has(role) || role === 'coder-lite' || role === 'recon' ? 'tiet-kiem' : 'doi-chieu'
}

const safeId = (id) => typeof id === 'string' && /^[a-zA-Z0-9_-][a-zA-Z0-9_.-]*$/.test(id)
const isNotFast = (slug) => !/(^|-)fast($|-)/i.test(slug) && !/ultrafast/i.test(slug)

// So sánh phiên bản giảm dần (vd gpt-6-luna > gpt-5.6-luna) dựa trên các cụm số trong slug.
function cmpVersionDesc(a, b) {
  const nums = (s) => (s.match(/\d+(?:\.\d+)*/g) ?? []).flatMap((x) => x.split('.').map(Number))
  const va = nums(a)
  const vb = nums(b)
  const len = Math.max(va.length, vb.length)
  for (let i = 0; i < len; i++) {
    const d = (vb[i] ?? 0) - (va[i] ?? 0)
    if (d !== 0) return d
  }
  return a.localeCompare(b)
}

function readCacheSlugs(cachesDir, id) {
  if (!safeId(id)) return null
  const base = path.resolve(cachesDir)
  const file = path.resolve(base, `${id}.json`)
  if (!file.startsWith(base + path.sep)) return null
  let data
  try { data = JSON.parse(fs.readFileSync(file, 'utf8')) } catch { return null }
  if (!Array.isArray(data?.models) || (data.instanceId && data.instanceId !== id)) return null
  return data.models.map((m) => m?.slug).filter((s) => typeof s === 'string' && s.trim()).map((s) => s.trim())
}

function collectDriverSlugs(providers, cachesDir) {
  const byDriver = new Map()
  for (const p of Array.isArray(providers) ? providers : []) {
    if (!p || !p.driver || !p.id) continue
    if (p.driver === 'acpRegistry' && !/factory|droid/i.test(p.id)) continue
    if (p.driver === 'antigravity' && ['failed', 'signedOut', 'verify'].includes(p.login)) continue
    const slugs = readCacheSlugs(cachesDir, p.id)
    if (!slugs) continue
    let set = byDriver.get(p.driver)
    if (!set) { set = new Set(); byDriver.set(p.driver, set) }
    for (const s of slugs) set.add(s)
  }
  return byDriver
}

function pickSlug(slugs, re, prefer = null) {
  if (!slugs || !slugs.size) return null
  const matches = [...slugs].filter((s) => isNotFast(s) && re.test(s))
  if (!matches.length) return null
  if (prefer && matches.includes(prefer)) return prefer
  return matches.sort(cmpVersionDesc)[0]
}

const EFFORT_SUFFIX = /-(minimal|low|medium|high|xhigh|max)$/
const isOpus = (s) => s?.host === 'claude' && (s.line === 'opus' || /opus/i.test(String(s.model ?? '')))
const stepKey = (s) => `${s.host}|${s.line ?? ''}|${String(s.model ?? '').replace(EFFORT_SUFFIX, '')}`
const sameSteps = (a, b) => a.length === b.length && a.every((s, i) =>
  s.host === b[i].host && s.line === b[i].line && (s.effort ?? null) === (b[i].effort ?? null) && (s.model ?? null) === (b[i].model ?? null))

function finalizeSteps(out, orig) {
  const indexed = out.map((s, bac) => ({ ...s, bac }))
  return sameSteps(indexed, orig) ? orig : indexed
}

function appendClaudeAndFallbacks(primary, steps, seen) {
  const claude = []
  const fallbacks = []
  let hasSonnet = false
  for (const s of steps) {
    if (!s) continue
    if (s.host === 'claude') {
      if (isOpus(s)) continue
      if (s.line === 'sonnet') hasSonnet = true
      const k = stepKey(s)
      if (!seen.has(k)) { seen.add(k); claude.push(s) }
      continue
    }
    const k = stepKey(s)
    if (!seen.has(k)) { seen.add(k); fallbacks.push(s) }
  }
  // Nếu vai gốc có Claude nhưng chỉ có Opus (không có Sonnet), chuyển sang Sonnet ở cuối, không đưa Opus.
  if (!claude.length && steps.some((s) => s?.host === 'claude')) {
    const origClaude = steps.find((s) => s?.host === 'claude')
    claude.push({ ...origClaude, line: 'sonnet', model: 'sonnet', effort: origClaude.effort ?? 'medium' })
  } else if (!hasSonnet && claude.length) {
    for (let i = 0; i < claude.length; i++) {
      if (claude[i].line !== 'sonnet') claude[i] = { ...claude[i], line: 'sonnet', model: 'sonnet' }
    }
  }
  return [...primary, ...fallbacks, ...claude]
}

function coreEconomy(steps, byDriver) {
  const hasCodex = steps.some((s) => s?.host === 'codex')
  const hasGemini = steps.some((s) => s?.host === 'agy' || s?.host === 'droid')
  const luna = hasCodex ? pickSlug(byDriver.get('codex'), /^gpt-.*-luna$/i) : null
  const helium = hasGemini ? pickSlug(byDriver.get('antigravity'), /^gemini-.*helium$/i, 'gemini-helium') : null
  if (!luna && !helium) return steps

  const primary = []
  const seen = new Set()
  const addLuna = () => {
    if (!luna) return
    const s = { host: 'codex', line: 'luna', effort: 'high', model: luna, runner: 'codex' }
    seen.add(stepKey(s))
    primary.push(s)
  }
  const addHelium = () => {
    if (!helium) return
    const s = { host: 'agy', line: 'helium', effort: 'high', model: helium, runner: 'agy' }
    seen.add(stepKey(s))
    primary.push(s)
  }

  if (steps[0]?.host === 'agy') { addHelium(); addLuna() }
  else { addLuna(); addHelium() }

  return finalizeSteps(appendClaudeAndFallbacks(primary, steps, seen), steps)
}

function miniEconomy(vai, steps, byDriver) {
  const hasCodex = steps.some((s) => s?.host === 'codex')
  const hasDroid = steps.some((s) => s?.host === 'droid')
  const codexSlugs = byDriver.get('codex')
  const factorySlugs = byDriver.get('acpRegistry')

  const luna = hasCodex ? pickSlug(codexSlugs, /^gpt-.*-luna$/i) : null
  const glmFlash = hasDroid ? pickSlug(factorySlugs, /^glm-.*flash$/i) : null
  const dsFlash = hasDroid ? pickSlug(factorySlugs, /^deepseek-.*flash.*1214$/i) : null
  const mmFlash = hasDroid ? pickSlug(factorySlugs, /^minimax-.*m3\.1.*flash$/i, 'minimax-m3.1-flash') : null

  if (!luna && !glmFlash && !dsFlash && !mmFlash) return steps

  const origCodex = steps.find((s) => s?.host === 'codex')
  const origDroid = steps.find((s) => s?.host === 'droid')
  const primary = []
  const seen = new Set()

  if (luna) {
    const s = { host: 'codex', line: 'luna', effort: origCodex?.effort ?? 'high', model: luna, runner: 'codex' }
    seen.add(stepKey(s))
    primary.push(s)
  }

  if (hasDroid && (glmFlash || dsFlash || mmFlash)) {
    const effort = origDroid?.effort ?? 'low'
    const preferDs = vai === 'test-runner' || origDroid?.line === 'deepseekflash'
    const firstDroid = preferDs
      ? (dsFlash ? { line: 'deepseekflash', model: dsFlash } : glmFlash ? { line: 'glmflash', model: glmFlash } : null)
      : (glmFlash ? { line: 'glmflash', model: glmFlash } : dsFlash ? { line: 'deepseekflash', model: dsFlash } : null)
    if (firstDroid) {
      const s = { host: 'droid', line: firstDroid.line, effort, model: firstDroid.model, runner: 'droid' }
      seen.add(stepKey(s))
      primary.push(s)
    }
    if (mmFlash) {
      const s = { host: 'droid', line: 'minimaxflash', effort, model: mmFlash, runner: 'droid' }
      seen.add(stepKey(s))
      primary.push(s)
    }
    // Bỏ bậc droid cũ (vd deepseek-v4.1-flash chưa có -1214) đã được thay bằng ID thật từ cache.
    for (const s of steps) {
      if (s?.host === 'droid') seen.add(stepKey(s))
    }
  }

  if (!primary.length) return steps
  return finalizeSteps(appendClaudeAndFallbacks(primary, steps, seen), steps)
}

/**
 * Chuyển đổi steps (từ chainSteps) sang chế độ tiết kiệm dựa trên model slug thật trong ~/.t3/caches/<id>.json.
 * Trả cùng tham chiếu `steps` nếu vai không thuộc nhóm tiết kiệm hoặc không có thay đổi (vd thiếu cache).
 */
export function economySteps(vai, steps, providers, { home = os.homedir(), now: _now = Date.now() } = {}) {
  if (!Array.isArray(steps) || !steps.length) return steps
  const isCore = CORE_ROLES.has(vai)
  const isMini = MINI_ROLES.has(vai)
  if (!isCore && !isMini) return steps

  const cachesDir = path.join(home, '.t3', 'caches')
  const byDriver = collectDriverSlugs(providers, cachesDir)
  return isCore ? coreEconomy(steps, byDriver) : miniEconomy(vai, steps, byDriver)
}

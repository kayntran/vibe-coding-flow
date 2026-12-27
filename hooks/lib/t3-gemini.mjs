// T3 phân biệt tài khoản được bật và tài khoản đã đăng nhập. Chỉ đọc trạng thái,
// không ghi thông tin nhận dạng hay nội dung lỗi vào sổ. Mỗi instance một tệp
// để hai làn báo lỗi cùng lúc không ghi đè trạng thái của nhau.
import os from 'node:os'
import path from 'node:path'
import fs from 'node:fs'
import { readState, writeJsonAtomic } from './codex-accounts.mjs'

const LOGIN_BACKOFF = 10 * 60_000
const CACHE_TTL = 15 * 60_000
const VERIFY_TTL = 24 * 60 * 60_000
const safeId = id => /^[a-zA-Z0-9_-][a-zA-Z0-9_.-]*$/.test(id)
const note = (home, id) => path.join(home, '.claude', 'cache', 't3-login', Buffer.from(id).toString('hex') + '.json')

export function recordGeminiLogin(providers, id, failed, { home = os.homedir(), now = Date.now() } = {}) {
  if (!providers.some(p => p.driver === 'antigravity' && p.id === id)) {
    throw new Error('Không có tài khoản Gemini này đang bật trong T3.')
  }
  const until = failed ? now + LOGIN_BACKOFF : 0
  writeJsonAtomic(note(home, id), failed ? { until } : { until, clearedAt: now })
  return until
}

// T3 có thể báo authenticated trong lúc Google đòi xác minh. Chỉ lấy mã
// lỗi của lượt kết thúc gần nhất từng ID. Không lấy URL xác minh hay nội dung chat.
function verificationFailures(ids, home, now) {
  const file = path.join(home, '.t3', 'userdata', 'statev2.sqlite')
  const failed = new Map()
  if (!ids.length || !fs.existsSync(file)) return failed
  let db
  try {
    const sqlite = process.getBuiltinModule?.('node:sqlite')
    if (!sqlite) return failed
    db = new sqlite.DatabaseSync(file, { readOnly: true, timeout: 100 })
    const last = db.prepare(`SELECT t.completed_at, t.thread_id, t.provider_turn_id, t.status
      FROM orchestration_v2_projection_provider_threads p
      JOIN orchestration_v2_projection_provider_turns t USING(provider_thread_id)
      WHERE p.driver='antigravity' AND p.provider_instance_id=? AND t.status IN ('completed','failed')
        AND t.completed_at > ? AND t.completed_at <= ? ORDER BY t.completed_at DESC LIMIT 1`)
    const verify = db.prepare(`SELECT 1 FROM orchestration_v2_projection_turn_items
      WHERE thread_id=? AND type='error' AND provider_turn_id=?
        AND json_extract(payload_json,'$.failure.code')='VALIDATION_REQUIRED' LIMIT 1`)
    for (const id of ids) {
      const row = last.get(id, new Date(now - VERIFY_TTL).toISOString(), new Date(now).toISOString())
      if (row?.status === 'failed' && verify.get(row.thread_id, row.provider_turn_id)) failed.set(id, Date.parse(row.completed_at))
    }
  } catch {
    // T3 cũ, DB đang bận hoặc sai schema: vẫn dùng cache và lỗi đã ghi theo ID.
    return failed
  } finally {
    db?.close()
  }
  return failed
}

function geminiStatus(id, home, now, verificationAt) {
  const { until, clearedAt } = readState(note(home, id))
  const cleared = Number.isFinite(clearedAt) && clearedAt <= now ? clearedAt : 0
  if (verificationAt > cleared) return { login: 'verify', until: verificationAt + VERIFY_TTL }
  if (Number.isFinite(until) && until > now && until <= now + LOGIN_BACKOFF) return { login: 'failed', until }
  if (!safeId(id)) return { login: 'unknown' }
  const cache = readState(path.join(home, '.t3', 'caches', id + '.json'))
  const age = now - Date.parse(cache.checkedAt)
  if (cache.instanceId !== id || cache.driver !== 'antigravity' || !(age >= 0 && age <= CACHE_TTL)) return { login: 'unknown' }
  if (cache.auth?.status === 'authenticated') return { login: 'authenticated' }
  if (cleared > Date.parse(cache.checkedAt)) return { login: 'unknown' }
  if (['unauthenticated', 'signedOut', 'signed-out', 'logged-out'].includes(cache.auth?.status)) return { login: 'signedOut' }
  return { login: 'unknown' }
}

export function withGeminiLogin(providers, { home = os.homedir(), now = Date.now() } = {}) {
  const ids = providers.filter(p => p.driver === 'antigravity').map(p => p.id)
  const failed = verificationFailures(ids, home, now)
  return providers.map(p => p.driver === 'antigravity' ? { ...p, ...geminiStatus(p.id, home, now, failed.get(p.id)) } : p)
}

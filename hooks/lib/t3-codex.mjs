// Đối chiếu sổ hết lượt với kết quả thật sau thời điểm ghi. Chỉ đọc trạng thái,
// không lấy nội dung, không sửa/xóa dấu của phiên khác trên đĩa.
import os from 'node:os'
import path from 'node:path'
import { listT3Spent, normModel } from './t3.mjs'
import { budgetFor } from './t3-budget.mjs'

function recovered(entries, home, now) {
  const keys = new Set()
  if (!entries.length) return keys
  const sqlite = process.getBuiltinModule?.('node:sqlite')
  if (!sqlite) return keys
  try {
    const db = new sqlite.DatabaseSync(path.join(home, '.t3', 'userdata', 'statev2.sqlite'), { readOnly: true, timeout: 75 })
    try {
      db.exec('PRAGMA busy_timeout=75; PRAGMA query_only=ON; PRAGMA trusted_schema=OFF')
      const latest = db.prepare(`SELECT t.status, t.started_at, json_extract(t.payload_json,'$.model') model,
        json_extract(t.payload_json,'$.turnTokenUsage.outputTokens') tokens
        FROM orchestration_v2_projection_provider_threads p
        JOIN orchestration_v2_projection_provider_turns t USING(provider_thread_id)
        WHERE p.driver='codex' AND p.provider_instance_id=? AND t.status IN ('completed','failed')
          AND t.completed_at > ? AND t.completed_at <= ?
        ORDER BY t.completed_at DESC, t.status DESC LIMIT 1`)
      for (const e of entries) {
        const at = Date.parse(e.at)
        if (!(at < now)) continue
        const r = latest.get(e.instanceId, new Date(at).toISOString(), new Date(now).toISOString())
        if (r?.status !== 'completed' || !(r.tokens > 0) || !(Date.parse(r.started_at) > at)) continue
        if (!e.model || normModel(r.model) === e.model) keys.add(e.key)
      }
    } finally {
      db.close()
    }
  } catch {
    return new Set()
  }
  return keys
}

export function codexSpent(state, budgets, { home = os.homedir(), now = Date.now() } = {}) {
  const next = { ...state }
  const entries = listT3Spent(state, now).filter((e) => budgets.get(e.instanceId)?.driver === 'codex')
  for (const key of recovered(entries, home, now)) delete next[key]
  for (const [id, budget] of budgets) {
    if (budget.driver !== 'codex') continue
    const { until } = budgetFor(budget, '')
    if (!until) continue
    const mark = next[id]
    // Dấu không có --den dùng mốc tạm 1h. Khi có số đo đã cạn, dùng giờ reset thật.
    if (!mark?.why || mark.until < until) {
      next[id] = { until, at: new Date(budget.at).toISOString(), why: 'Hạn mức Codex đã cạn' }
    }
  }
  return next
}

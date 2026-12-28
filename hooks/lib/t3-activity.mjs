// Dùng sự kiện có sẵn của Flow. Không mở tiến trình, không gọi API, không đánh thức AI lúc rảnh.
import os from 'node:os'
import path from 'node:path'
import fs from 'node:fs'

// Tách hai phép đọc. Sổ hạn mức bị khóa không được làm mất nhắc việc.
export async function t3Activity(checkQueue, onError, sessionId) {
  const thread = process.env.T3CODE_THREAD_ID
  if (!thread || process.env.PASEO_AGENT_ID || process.env.FLOW_T3_MODE === 'cu') return null
  try {
    await sampleActivity()
  } catch (e) { onError('sample', e) }
  if (!checkQueue || thread.startsWith('thread:delegated-task:')) return null
  const notices = []
  try {
    const { deliveryNotice } = await import('./t3-ledger.mjs')
    notices.push(deliveryNotice(thread))
  } catch (e) { onError('delivery', e) }
  if (sessionId) {
    // Trong lượt dài có thể chưa có UserPromptSubmit mới. Chỉ dùng ID của chính hook gọi tới.
    const { turnNotice } = await import('./kit-seen.mjs')
    notices.push(turnNotice(sessionId, { fresh: true }))
  }
  try {
    const { queueNotice } = await import('./lane-ready.mjs')
    notices.push(queueNotice(thread))
  } catch (e) { onError('queue', e) }
  try {
    const { coordinatorNotice } = await import('./t3-coordinators.mjs')
    notices.push(coordinatorNotice(thread))
  } catch (e) { onError('coordinator', e) }
  return notices.filter(Boolean).join('\n') || null
}

export async function sampleActivity({ home = os.homedir(), now = Date.now() } = {}) {
  const marker = path.join(home, '.claude', 'cache', 't3-last-sample')
  const stamp = fs.statSync(marker, { throwIfNoEntry: false })?.mtimeMs
  if (stamp <= now && now - stamp < 300000) return false
  if (!fs.existsSync(path.join(home, '.t3', 'userdata', 'settings.json'))) return false
  const { t3Providers } = await import('./t3.mjs')
  const { readBudgets } = await import('./t3-budget.mjs')
  const { transaction, sample } = await import('./t3-ledger.mjs')
  const providers = t3Providers({ home })
  if (!providers.length) return false
  const budgets = readBudgets(providers, { home, now })
  transaction(db => sample(db, budgets, now), { home, now, background: true })
  fs.closeSync(fs.openSync(marker, 'a'))
  fs.utimesSync(marker, new Date(now), new Date(now))
  return true
}

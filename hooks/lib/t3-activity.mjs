// Dùng sự kiện có sẵn của Flow. Không mở tiến trình, không gọi API, không đánh thức AI lúc rảnh.
import os from 'node:os'
import path from 'node:path'
import fs from 'node:fs'

export async function sampleActivity({ home = os.homedir(), now = Date.now() } = {}) {
  const marker = path.join(home, '.claude', 'cache', 't3-last-sample')
  const stamp = fs.statSync(marker, { throwIfNoEntry: false })?.mtimeMs
  if (stamp <= now && now - stamp < 300000) return false
  if (!fs.existsSync(path.join(home, '.t3', 'userdata', 'settings.json'))) return false
  const { t3Providers } = await import('./t3.mjs')
  const { readBudgets } = await import('./t3-budget.mjs')
  const { transaction, sample } = await import('./t3-ledger.mjs')
  const providers = t3Providers({ home, withFallback: true })
  if (!providers.length) return false
  const budgets = readBudgets(providers, { home, now })
  transaction(db => sample(db, budgets, now), { home, now, background: true })
  fs.closeSync(fs.openSync(marker, 'a'))
  fs.utimesSync(marker, new Date(now), new Date(now))
  return true
}

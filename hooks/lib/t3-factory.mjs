// T3 có thể giữ auth=authenticated và modelsRetained=true sau khi WorkOS kết thúc phiên.
// Chỉ kiểm bản Droid do T3 cài mặc định. Không dùng kết quả CLI khác tài khoản.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { runCommand } from './clis.mjs'
import { readState, writeJsonAtomic } from './codex-accounts.mjs'
import { withLock } from '../wt-env.mjs'

const factoryId = 'acpRegistry_factory_droid'

export function doctorStatus(result) {
  if (result.error || result.timedOut) return 'unknown'
  let rows
  try { rows = JSON.parse(result.stdout).results } catch { return 'unknown' }
  if (!Array.isArray(rows)) return 'unknown'
  const verify = rows.find(row => row?.id === 'auth.verify')
  if (verify?.status === 'pass' && result.code === 0) return 'authenticated'
  if (rows.some(row => row?.id === 'auth.credentials' && row.status === 'fail') ||
      /no usable credentials|not logged in|invalid_grant|session has already ended/i.test(verify?.detail ?? '')) return 'signedOut'
  return 'unknown'
}

export async function factoryStatus(providers, {
  home = os.homedir(), platform = process.platform, now = Date.now(), run = runCommand, fresh = false,
} = {}) {
  if (!providers.some(p => p.id === factoryId && p.driver === 'acpRegistry')) return null
  const cache = readState(path.join(home, '.t3', 'caches', factoryId + '.json'))
  if (cache.instanceId !== factoryId || cache.driver !== 'acpRegistry') return null
  const suspect = cache.modelsRetained === true || cache.status === 'warning' || cache.auth?.status === 'unauthenticated'
  const settings = readState(path.join(home, '.t3', 'userdata', 'settings.json'))
  const items = settings.providerInstances
  const config = (Array.isArray(items) ? items.find(p => p?.id === factoryId) : items?.[factoryId])?.config
  if (config?.agentId !== 'factory-droid' || Object.keys(config).some(k => !['agentId', 'distribution', 'registryIconUrl'].includes(k))) return null
  if (platform !== 'win32' || !/^\d+\.\d+\.\d+$/.test(cache.version)) return null
  const exe = path.join(home, '.t3', 'tools', 'factory-droid', cache.version, 'npm', 'node_modules',
    'droid', 'node_modules', '@factory', 'cli-win32-x64', 'bin', 'droid.exe')
  if (!fs.existsSync(exe)) return null
  const file = path.join(home, '.claude', 'cache', 't3-factory-check.json')
  const unknown = suspect ? 'unconfirmed' : 'unknown'
  // Nhiều làn cùng chọn Factory chỉ nên có một lần kiểm tra / làm mới phiên.
  try {
    return await withLock(path.join(home, '.claude', 'cache', 't3-factory'), async assertOwner => {
      const last = readState(file)
      const age = now - last.at
      if (!fresh && last.version === cache.version && last.checkedAt === cache.checkedAt &&
          ['authenticated', 'signedOut'].includes(last.status) && age >= 0 && age < 60000) return last.status
      const result = await run(exe, ['doctor', '--checks', 'auth', '--json'], {
        timeoutMs: 4500, env: { ...process.env, NO_OPEN_BROWSER: '1', NO_COLOR: '1', CI: '1' },
      })
      const status = doctorStatus(result)
      assertOwner()
      if (status === 'unknown') {
        if (last.status) writeJsonAtomic(file, {})
        return unknown
      }
      writeJsonAtomic(file, { at: now, version: cache.version, checkedAt: cache.checkedAt, status })
      return status
    })
  } catch {
    // Mất khóa / không ghi được cache không đồng nghĩa đã đăng xuất.
    return unknown
  }
}

export async function checkFactory(providers, opts) {
  const status = await factoryStatus(providers, opts)
  return status ? providers.map(p => p.id === factoryId ? { ...p, factoryStatus: status } : p) : providers
}

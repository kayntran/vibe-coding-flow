// Cho phép (trust) hook của kit trong Codex [06pz]: Codex chỉ chạy hook đã được cho phép (hooks.state.<khoá>.trusted_hash trong
// config.toml của CODEX_HOME). Kit không tự tính hash (Codex băm bản chuẩn hoá TOML, đổi theo phiên bản) mà hỏi chính Codex qua
// `codex app-server`: `hooks/list` trả currentHash + trustStatus từng hook, `config/batchWrite` ghi hooks.state — đúng hai lệnh
// TUI của Codex dùng khi user bấm /hooks (codex-rs/tui/src/hooks_rpc.rs, đối chiếu 2026-12-03, codex-cli 0.173.0).
// Chỉ đụng hook của kit: nằm trong <CODEX_HOME>/hooks.json VÀ lệnh trỏ vào thư mục hooks của kit. Hook user đã tắt (enabled=false) để nguyên, chỉ báo.
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'

const NEEDS = new Set(['untrusted', 'modified'])
const sameFile = (a, b) => path.resolve(a).toLowerCase() === path.resolve(b).toLowerCase()

// Lệnh hook của Codex trên Windows là PowerShell -EncodedCommand (UTF-16LE base64) ⇒ giải ra để thấy đường dẫn script.
function decoded(command) {
  const m = /-EncodedCommand\s+([A-Za-z0-9+/=]+)/.exec(command ?? '')
  if (!m) return String(command ?? '')
  try { return Buffer.from(m[1], 'base64').toString('utf16le') } catch { return String(command) }
}

/** Từ kết quả hooks/list: hook của kit cần cho phép, và hook của kit user đã tắt. kitHooksDir = <kit>/hooks. */
export function pickKitHooks(listResult, { codexHome, kitHooksDir }) {
  const file = path.join(codexHome, 'hooks.json')
  const kit = `${String(kitHooksDir).replaceAll('\\', '/').replace(/\/+$/, '').toLowerCase()}/` // có "/" cuối: không nhận nhầm thư mục cùng tiền tố (hooks-custom/)
  const hooks = (listResult?.data ?? []).flatMap((d) => d?.hooks ?? [])
  const mine = hooks.filter((h) => h?.sourcePath && sameFile(h.sourcePath, file) &&
    decoded(h.command).replaceAll('\\', '/').toLowerCase().includes(kit))
  const seen = new Set()
  const uniq = mine.filter((h) => !seen.has(h.key) && seen.add(h.key))
  return {
    trust: uniq.filter((h) => NEEDS.has(h.trustStatus) && typeof h.currentHash === 'string' && h.currentHash.startsWith('sha256:')),
    disabled: uniq.filter((h) => h.enabled === false),
    total: uniq.length,
  }
}

/** Tham số config/batchWrite ghi trusted_hash cho các hook đã chọn (giống write_hook_trusts của TUI Codex). */
export function trustEdit(hooks) {
  return {
    edits: [{ keyPath: 'hooks.state', value: Object.fromEntries(hooks.map((h) => [h.key, { trusted_hash: h.currentHash }])), mergeStrategy: 'upsert' }],
    filePath: null,
    expectedVersion: null,
    reloadUserConfig: true,
  }
}

// Một phiên app-server JSON-RPC qua stdio (mỗi dòng một tin). Trả { call, close }.
function appServer(bin, env) {
  const win = process.platform === 'win32' && /\.(cmd|bat)$/i.test(bin)
  // .cmd trên Windows phải qua cmd.exe; đối số là hằng 'app-server' nên không có gì để chèn.
  const child = win
    ? spawn(process.env.ComSpec || 'cmd.exe', ['/d', '/s', '/c', `"${bin}" app-server`], { env, stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true, windowsVerbatimArguments: true })
    : spawn(bin, ['app-server'], { env, stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true })
  const wait = new Map()
  let buf = ''
  let id = 0
  let dead = null
  child.stdout.on('data', (d) => {
    buf += d
    let i
    while ((i = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, i)
      buf = buf.slice(i + 1)
      let m
      try { m = JSON.parse(line) } catch { continue }
      if (m?.id != null && wait.has(m.id)) { wait.get(m.id)(m); wait.delete(m.id) }
    }
  })
  const fail = (e) => { dead = e; for (const r of wait.values()) r({ error: { message: e.message } }); wait.clear() }
  child.on('error', fail)
  child.on('exit', () => fail(new Error('codex app-server đã thoát')))
  const send = (msg) => { try { child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', ...msg })}\n`) } catch {} }
  return {
    call(method, params) {
      if (dead) return Promise.resolve({ error: { message: dead.message } })
      return new Promise((resolve) => { const i = ++id; wait.set(i, resolve); send({ id: i, method, params }) })
    },
    notify(method) { send({ method }) },
    close() { try { child.kill() } catch {} },
  }
}

function withTimeout(promise, ms, what) {
  let t
  return Promise.race([promise, new Promise((_, rej) => { t = setTimeout(() => rej(new Error(`${what}: quá ${ms / 1000} giây`)), ms) })]).finally(() => clearTimeout(t))
}

/**
 * Cho phép hook của kit trong một CODEX_HOME. dryRun ⇒ chỉ đếm. Trả { trusted, already, disabled, total, backup }.
 * Ghi ⇒ cất config.toml thành config.toml.bak-vibe-flow-<stamp> trước.
 */
export async function trustKitHooks({ bin, codexHome, kitHooksDir, env = process.env, cwd = codexHome, dryRun = false, stamp = new Date().toISOString().replace(/\D/g, '').slice(0, 14), timeoutMs = 60000 }) {
  const srv = appServer(bin, { ...env, CODEX_HOME: codexHome })
  try {
    return await withTimeout((async () => {
      const init = await srv.call('initialize', { clientInfo: { name: 'vibe-flow', version: '1' } })
      if (init.error) throw new Error(`initialize: ${init.error.message}`)
      srv.notify('initialized')
      const list = await srv.call('hooks/list', { cwds: [cwd] })
      if (list.error) throw new Error(`hooks/list: ${list.error.message}`)
      const pick = pickKitHooks(list.result, { codexHome, kitHooksDir })
      const out = { trusted: 0, already: pick.total - pick.trust.length, disabled: pick.disabled.length, total: pick.total, backup: null }
      if (dryRun || !pick.trust.length) return { ...out, pending: pick.trust.length }
      const cfg = path.join(codexHome, 'config.toml')
      if (fs.existsSync(cfg)) {
        out.backup = `${cfg}.bak-vibe-flow-${stamp}`
        fs.copyFileSync(cfg, out.backup)
      }
      const w = await srv.call('config/batchWrite', trustEdit(pick.trust))
      if (w.error) throw new Error(`config/batchWrite: ${w.error.message}`)
      return { ...out, trusted: pick.trust.length, pending: 0 }
    })(), timeoutMs, 'codex app-server')
  } finally {
    srv.close()
  }
}

#!/usr/bin/env node
// Cho phép hook của kit trong mọi tài khoản Codex trên máy [06pz] (lib/codex-trust.mjs). install.mjs tự gọi sau khi ghi hooks.json.
//   node ~/.claude/hooks/codex-trust.mjs          cho phép hook của kit còn "chưa cho phép"/"đã đổi" (cất config.toml trước khi ghi)
//   node ~/.claude/hooks/codex-trust.mjs --xem    chỉ đếm, không ghi
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { resolveBin } from './lib/clis.mjs'
import { label, listHomes } from './lib/codex-accounts.mjs'
import { trustKitHooks } from './lib/codex-trust.mjs'

const HERE = path.dirname(fileURLToPath(import.meta.url))

export async function trustAll({ env = process.env, dryRun = false, log = console.log, homes = listHomes({ env }), bin = resolveBin('codex', { env }), kitHooksDir = HERE, quietMissing = false } = {}) {
  if (!bin) { if (!quietMissing) log('Codex: không thấy lệnh codex trên máy, bỏ qua.'); return 0 }
  let bad = 0
  for (const codexHome of homes) {
    const tag = `Codex tài khoản ${label(codexHome)}`
    try {
      const r = await trustKitHooks({ bin, codexHome, kitHooksDir, env, dryRun })
      if (!r.total) log(`${tag}: chưa có hook của kit (cài kit trước).`)
      else if (dryRun) log(`${tag}: ${r.total} hook của kit, ${r.pending} chưa cho phép.`)
      else log(`${tag}: ${r.trusted ? `đã cho phép ${r.trusted} hook của kit` : 'hook của kit đã được cho phép sẵn'}${r.backup ? ` (cất cấu hình cũ ở ${r.backup})` : ''}.`)
      if (r.disabled) log(`${tag}: ${r.disabled} hook của kit đang bị tắt trong Codex (/hooks) — lớp chặn tương ứng không chạy.`)
    } catch (e) {
      bad++
      log(`${tag}: chưa cho phép được hook (${e.message}).`)
    }
  }
  return bad ? 1 : 0
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2)
  if (args.some((a) => a !== '--xem')) { console.error('Dùng: codex-trust.mjs [--xem]'); process.exit(2) }
  process.exitCode = await trustAll({ dryRun: args.includes('--xem') })
}

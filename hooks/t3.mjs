#!/usr/bin/env node
// Giao việc cho AI phụ trong T3 Code [445w][c2sg] (skill flow-t3): in sẵn `target` cho delegate_task theo bảng chia việc, không đoán.
//   node ~/.claude/hooks/t3.mjs giao <vai> [--lan n] [--bac n]
//     --lan n   số thứ tự làn chạy song song (1, 2, 3…): làn lẻ = bên chính của vai, làn chẵn = bên còn lại (Codex ⇄ Gemini), tài khoản xoay theo làn
//     --bac n   bỏ n bậc đầu của thang (đã thử và hỏng)
// In JSON: { vai, lan, buoc: [{ label, target, note? }] } — gọi delegate_task với buoc[0].target, mặc định isolation "shared" (chỉ "worktree" khi sửa chồng file/build);
// bước đó lỗi / hết lượt / không gọi được ⇒ buoc[1]… (Claude luôn cuối).
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { chainSteps, loadRoles } from './lib/models.mjs'
import { laneTargets, t3Providers } from './lib/t3.mjs'

// Dòng bảng xin cho từng app (vd droid:hydrogen) — máy thiếu dòng đó thì chainSteps đã hạ xuống dòng khác, nhưng trong T3 Hydrogen chạy bằng Antigravity [c2sg].
const wantedLines = (vai, roles) => Object.fromEntries((roles.roles?.[vai]?.chain ?? []).map((e) => String(e).split(':')).filter(([a, l]) => a && l).reverse())

export function giao(vai, { lan = 1, bac = 0, roles = loadRoles(), steps = chainSteps(vai, { roles }), providers = t3Providers() } = {}) {
  const buoc = laneTargets(steps.filter((s) => s.bac >= bac), providers, lan, wantedLines(vai, roles))
  return { vai, lan, buoc }
}

function main(argv) {
  const [cmd, vai, ...rest] = argv
  if (cmd !== 'giao' || !vai) { console.error('Dùng: t3.mjs giao <vai> [--lan n] [--bac n]'); return 2 }
  const { values } = parseArgs({ args: rest, options: { lan: { type: 'string', default: '1' }, bac: { type: 'string', default: '0' } } })
  const lan = Number(values.lan), bac = Number(values.bac)
  if (!(Number.isInteger(lan) && lan >= 1) || !(Number.isInteger(bac) && bac >= 0)) { console.error('--lan ≥ 1, --bac ≥ 0 (số nguyên)'); return 2 }
  const r = giao(vai, { lan, bac })
  if (!r.buoc.length) { console.error(`Vai ${vai}: không có bước nào chạy được bằng tài khoản đang bật trong T3 (xem orchestrator_capabilities).`); return 1 }
  console.log(JSON.stringify(r, null, 2))
  return 0
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { process.exitCode = main(process.argv.slice(2)) } catch (e) { console.error(e.message); process.exitCode = 1 }
}

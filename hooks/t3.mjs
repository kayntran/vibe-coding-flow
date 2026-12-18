#!/usr/bin/env node
// Giao việc cho AI phụ trong T3 Code [445w][c2sg] (skill flow-t3): in sẵn `target` cho delegate_task theo bảng chia việc, không đoán.
//   node ~/.claude/hooks/t3.mjs giao <vai> [--lan n] [--bac n]
//     --lan n   số thứ tự làn chạy song song (1, 2, 3…): làn lẻ = bên chính của vai, làn chẵn = bên còn lại (Codex ⇄ Gemini), tài khoản xoay theo làn
//     --bac n   bỏ n bậc đầu của thang (đã thử và hỏng)
// In JSON: { vai, lan, buoc: [{ label, target, note?, others?, fallback?, spentUntil? }] } — gọi delegate_task với buoc[0].target, mặc định
// isolation "shared" (chỉ "worktree" khi sửa chồng file/build); bước đó lỗi / hết lượt / không gọi được ⇒ buoc[1]… (Claude luôn cuối).
// Bước có `spentUntil` = mọi tài khoản của bước đó đang hết lượt (đã xếp sau mọi bước chạy được).
// Sổ hết lượt [jp99] (~/.claude/cache/t3-het-luot.json, tự mở lại khi tới giờ):
//   node ~/.claude/hooks/t3.mjs het-luot <instanceId> [--model <id>] [--den "<dòng lỗi | 30m | 2h15m | ISO>"]   (không --den ⇒ 1 giờ)
//   node ~/.claude/hooks/t3.mjs con-luot <instanceId> [--model <id>]    (mở lại ngay; không --model ⇒ cả tài khoản và mọi model của nó)
//   node ~/.claude/hooks/t3.mjs trang-thai
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { chainSteps, loadRoles } from './lib/models.mjs'
import { clearT3Spent, laneTargets, listT3Spent, markT3Spent, readT3State, spentUntil, t3Providers, t3StatePath } from './lib/t3.mjs'

// Dòng bảng xin cho từng app (vd droid:hydrogen) — máy thiếu dòng đó thì chainSteps đã hạ xuống dòng khác, nhưng trong T3 Hydrogen chạy bằng Antigravity [c2sg].
const wantedLines = (vai, roles) => Object.fromEntries((roles.roles?.[vai]?.chain ?? []).map((e) => String(e).split(':')).filter(([a, l]) => a && l).reverse())

export function giao(vai, {
  lan = 1, bac = 0, roles = loadRoles(), steps = chainSteps(vai, { roles }), providers = t3Providers({ withFallback: true }),
  file = t3StatePath(), spent = readT3State(file), now = Date.now(),
} = {}) {
  const buoc = laneTargets(steps.filter((s) => s.bac >= bac), providers, lan, wantedLines(vai, roles), { spent, now })
  return { vai, lan, buoc }
}

const pad = (n) => String(n).padStart(2, '0')
/** Giờ máy dạng "15:30 20/12" (người điều phối đọc trên điện thoại). */
export const gio = (ms) => { const d = new Date(ms); return `${pad(d.getHours())}:${pad(d.getMinutes())} ${pad(d.getDate())}/${pad(d.getMonth() + 1)}` }
/** Khoảng còn lại dạng "1 ngày 6 giờ" / "2 giờ 5 phút" / "45 giây" (hai đơn vị lớn nhất). */
export function conLai(ms) {
  const parts = []
  let s = Math.max(0, Math.round(ms / 1000))
  for (const [n, u] of [[86_400, 'ngày'], [3_600, 'giờ'], [60, 'phút'], [1, 'giây']]) {
    if (s >= n) { parts.push(`${Math.floor(s / n)} ${u}`); s %= n }
  }
  return parts.slice(0, 2).join(' ') || '0 giây'
}
const who = (id, model) => (model ? `${id} · ${model}` : `${id} (cả tài khoản)`)

/** Trả { code, out, err } — thuần với file/now/providers tiêm vào (test). */
export function hetLuot(id, { model = null, den = '', file = t3StatePath(), now = Date.now(), providers = t3Providers({ withFallback: true }) } = {}) {
  if (providers.length && !providers.some((p) => p.id === id)) {
    return { code: 2, err: `Không có tài khoản "${id}" đang bật trong T3 (có: ${providers.map((p) => p.id).join(', ')}).` }
  }
  const until = markT3Spent(id, { model, text: den, file, now })
  const whole = model ? spentUntil(readT3State(file), id, null, now) : 0
  return {
    code: 0,
    out: `Đã ghi ${who(id, model)} hết lượt tới ${gio(until)} (còn ${conLai(until - now)}). Giao lại: t3.mjs giao <vai> --lan <n> để lấy bước kế.` +
      (whole ? `\nLưu ý: cả tài khoản ${id} cũng đang hết lượt tới ${gio(whole)}.` : ''),
  }
}

export function conLuot(id, { model = null, file = t3StatePath(), now = Date.now() } = {}) {
  const n = clearT3Spent(id, { model, file, now })
  const whole = model ? spentUntil(readT3State(file), id, null, now) : 0
  const head = n ? `Đã mở lại ${who(id, model)} (xoá ${n} mục hết lượt).` : `${who(id, model)}: không có mục hết lượt nào đang hiệu lực.`
  return { code: 0, out: head + (whole ? `\nLưu ý: cả tài khoản ${id} vẫn đang hết lượt tới ${gio(whole)} — chạy con-luot ${id} để mở cả tài khoản.` : '') }
}

export function trangThai({ file = t3StatePath(), now = Date.now() } = {}) {
  const list = listT3Spent(readT3State(file), now)
  if (!list.length) return { code: 0, out: 'Mọi tài khoản T3 đều sẵn sàng (sổ hết lượt trống).' }
  const lines = list.map((e) => `- ${who(e.instanceId, e.model)}: còn ${conLai(e.until - now)}, mở lại lúc ${gio(e.until)}${e.why ? ` — ${e.why.slice(0, 80)}` : ''}`)
  return { code: 0, out: [`Đang hết lượt (${list.length}):`, ...lines].join('\n') }
}

const USAGE = [
  'Dùng: t3.mjs giao <vai> [--lan n] [--bac n]',
  '      t3.mjs het-luot <instanceId> [--model <id>] [--den "<dòng lỗi | 30m | ISO>"]',
  '      t3.mjs con-luot <instanceId> [--model <id>]',
  '      t3.mjs trang-thai',
].join('\n')

function emit(r) {
  if (r.out) console.log(r.out)
  if (r.err) console.error(r.err)
  return r.code
}

function main(argv) {
  const [cmd, arg, ...rest] = argv
  if (cmd === 'trang-thai') return emit(trangThai())
  if ((cmd === 'het-luot' || cmd === 'con-luot') && arg && !arg.startsWith('-')) {
    const { values } = parseArgs({ args: rest, options: { model: { type: 'string' }, den: { type: 'string' } } })
    if (cmd === 'con-luot' && values.den !== undefined) { console.error('con-luot không nhận --den'); return 2 }
    const model = values.model?.trim() || null
    return emit(cmd === 'het-luot' ? hetLuot(arg, { model, den: values.den ?? '' }) : conLuot(arg, { model }))
  }
  if (cmd !== 'giao' || !arg) { console.error(USAGE); return 2 }
  const { values } = parseArgs({ args: rest, options: { lan: { type: 'string', default: '1' }, bac: { type: 'string', default: '0' } } })
  const lan = Number(values.lan), bac = Number(values.bac)
  if (!(Number.isInteger(lan) && lan >= 1) || !(Number.isInteger(bac) && bac >= 0)) { console.error('--lan ≥ 1, --bac ≥ 0 (số nguyên)'); return 2 }
  const r = giao(arg, { lan, bac })
  if (!r.buoc.length) { console.error(`Vai ${arg}: không có bước nào chạy được bằng tài khoản đang bật trong T3 (xem orchestrator_capabilities).`); return 1 }
  if (r.buoc[0].spentUntil) console.error(`Vai ${arg}: mọi bước đang hết lượt; bước đầu mở lại sớm nhất lúc ${gio(Date.parse(r.buoc[0].spentUntil))} (xem t3.mjs trang-thai).`)
  console.log(JSON.stringify(r, null, 2))
  return 0
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { process.exitCode = main(process.argv.slice(2)) } catch (e) { console.error(e.message); process.exitCode = 1 }
}

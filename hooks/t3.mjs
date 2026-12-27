#!/usr/bin/env node
// Giao việc cho AI phụ trong T3 Code [445w][c2sg] (skill flow-t3): in sẵn `target` cho delegate_task theo bảng chia việc, không đoán.
//   node ~/.claude/hooks/t3.mjs giao <vai> [--lan n] [--bac n] [--bo-qua id1,id2]
//     --lan n   số thứ tự làn chạy song song (1, 2, 3…): làn lẻ = bên chính của vai, làn chẵn = nhà khác theo vai (Codex, Gemini, Factory), tài khoản xoay theo làn
//     --bac n   bỏ n bậc đầu của thang (đã thử và hỏng)
// In JSON: { vai, lan, buoc: [{ label, target, note?, others?, fallback?, spentUntil? }] } — gọi delegate_task với buoc[0].target, mặc định
// isolation "shared" (chỉ "worktree" khi sửa chồng file/build). Lỗi đăng nhập Gemini ⇒ loi-login <id>, giao lại với --bo-qua.
// Bước có `spentUntil` = mọi tài khoản của bước đó đang hết lượt (đã xếp sau mọi bước chạy được).
// Sổ hết lượt [jp99] (~/.claude/cache/t3-het-luot.json, tự mở lại khi tới giờ):
//   node ~/.claude/hooks/t3.mjs het-luot <instanceId> [--model <id>] [--den "<dòng lỗi | 30m | 2h15m | 21:38 | ISO>"]   (không --den ⇒ 1 giờ)
//   node ~/.claude/hooks/t3.mjs con-luot <instanceId> [--model <id>]    (mở lại ngay; không --model ⇒ cả tài khoản và mọi model của nó)
//   node ~/.claude/hooks/t3.mjs trang-thai
// Sai cú pháp (thiếu/lạ/thừa tham số, cờ thiếu giá trị, <vai>/<instanceId> rỗng hay chứa "|") ⇒ in lỗi + hướng dẫn, thoát 2.
// <vai>/<instanceId> được cắt khoảng trắng hai đầu; giá trị cờ lấy nguyên văn, kể cả khi bắt đầu bằng "-".
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { chainSteps, loadRoles } from './lib/models.mjs'
import { recordGeminiLogin, withGeminiLogin } from './lib/t3-gemini.mjs'
import { clearT3Spent, laneTargets, listT3Spent, markT3Spent, normModel, readT3State, spentUntil, t3Providers, t3StatePath } from './lib/t3.mjs'

// Dòng bảng xin cho từng app (vd droid:hydrogen) — máy thiếu dòng đó thì chainSteps đã hạ xuống dòng khác, nhưng trong T3 Hydrogen chạy bằng Antigravity [c2sg].
const wantedLines = (vai, roles) => Object.fromEntries((roles.roles?.[vai]?.chain ?? []).map((e) => String(e).split(':')).filter(([a, l]) => a && l).reverse())

export function giao(vai, {
  lan = 1, bac = 0, roles = loadRoles(), steps = chainSteps(vai, { roles }), now = Date.now(), home,
  providers = withGeminiLogin(t3Providers({ home, withFallback: true }), { home, now }),
  file = t3StatePath(home), spent = readT3State(file), boQua = [],
} = {}) {
  const pool = providers.filter(p => !boQua.includes(p.id))
  const buoc = laneTargets(steps.filter((s) => s.bac >= bac), pool, lan, wantedLines(vai, roles), { spent, now, expandGemini: true })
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
  model = normModel(model)
  const until = markT3Spent(id, { model, text: den, file, now })
  const whole = model ? spentUntil(readT3State(file), id, null, now) : 0
  return {
    code: 0,
    out: `Đã ghi ${who(id, model)} hết lượt tới ${gio(until)} (còn ${conLai(until - now)}). Chạy lại t3.mjs giao <vai> --lan <n> để lấy bước/tài khoản kế.` +
      (whole ? `\nLưu ý: cả tài khoản ${id} cũng đang hết lượt tới ${gio(whole)}.` : ''),
  }
}

export function conLuot(id, { model = null, file = t3StatePath(), now = Date.now() } = {}) {
  model = normModel(model)
  const n = clearT3Spent(id, { model, file, now })
  const whole = model ? spentUntil(readT3State(file), id, null, now) : 0
  const head = n ? `Đã mở lại ${who(id, model)} (xoá ${n} mục hết lượt).` : `${who(id, model)}: không có mục hết lượt nào đang hiệu lực.`
  return { code: 0, out: head + (whole ? `\nLưu ý: cả tài khoản ${id} vẫn đang hết lượt tới ${gio(whole)} — chạy con-luot ${id} để mở cả tài khoản.` : '') }
}

export function trangThai({ file = t3StatePath(), now = Date.now(), providers = [] } = {}) {
  const list = listT3Spent(readT3State(file), now)
  const lines = list.map((e) => `- ${who(e.instanceId, e.model)}: còn ${conLai(e.until - now)}, mở lại lúc ${gio(e.until)}${e.why ? ` — ${e.why.slice(0, 80)}` : ''}`)
  const labels = { authenticated: 'đã đăng nhập', signedOut: 'cần đăng nhập', unknown: 'chưa rõ (thiếu dữ liệu mới)', verify: 'Google yêu cầu xác minh · xác minh xong dùng da-login' }
  const accounts = providers.filter(p => p.driver === 'antigravity')
  if (accounts.length) {
    lines.push(`Gemini đang bật: ${accounts.length} · Đăng nhập theo T3:`)
    for (const p of accounts) lines.push(`- ${p.id}: ${p.login === 'failed' ? 'lỗi đăng nhập, thử lại lúc ' + gio(p.until) : labels[p.login]}`)
  }
  return { code: 0, out: [list.length ? `Đang hết lượt (${list.length}):` : 'Sổ hết lượt trống.', ...lines].join('\n') }
}

const USAGE = [
  'Dùng: t3.mjs giao <vai> [--lan n] [--bac n] [--bo-qua id1,id2]',
  '      t3.mjs loi-login <instanceId> | da-login <instanceId> (Gemini)',
  '      t3.mjs het-luot <instanceId> [--model <id>] [--den "<dòng lỗi | 30m | 21:38 | ISO>"]',
  '      t3.mjs con-luot <instanceId> [--model <id>]',
  '      t3.mjs trang-thai',
].join('\n')

function emit(r) {
  if (r.out) console.log(r.out)
  if (r.err) console.error(r.err)
  return r.code
}

class UsageError extends Error {}
const usage = (msg) => { throw new UsageError(msg) }

/**
 * Cờ `--ten <giá trị>` hoặc `--ten=<giá trị>` trong `allowed`; giá trị lấy nguyên văn, kể cả khi bắt đầu bằng "-" (vd --den "- usage limit in 2h").
 * Cờ lạ, cờ lặp, cờ thiếu giá trị ⇒ UsageError. Trả { pos, opts }.
 */
export function parseFlags(cmd, argv, allowed) {
  const pos = []
  const opts = {}
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (!a.startsWith('-')) { pos.push(a); continue }
    const eq = a.indexOf('=')
    const name = a.startsWith('--') ? a.slice(2, eq > 0 ? eq : undefined) : ''
    if (!allowed.includes(name)) usage(`${cmd} không nhận ${a.slice(0, eq > 0 ? eq : undefined)}`)
    if (Object.hasOwn(opts, name)) usage(`--${name} ghi hai lần`)
    const v = eq > 0 ? a.slice(eq + 1) : argv[++i]
    if (v === undefined || !v.trim()) usage(`--${name} thiếu giá trị`)
    opts[name] = v
  }
  return { pos, opts }
}

const FLAGS = { giao: ['lan', 'bac', 'bo-qua'], 'het-luot': ['model', 'den'], 'con-luot': ['model'], 'loi-login': [], 'da-login': [] }

export function main(argv) {
  try {
    return run(argv)
  } catch (e) {
    if (!(e instanceof UsageError) && e?.code !== 'NO_ROLE') throw e // vai không có trong bảng cũng là tham số sai
    console.error(`${e.message}\n${USAGE}`)
    return 2
  }
}

function run(argv) {
  const [cmd, arg, ...rest] = argv
  if (cmd === 'trang-thai') {
    if (argv.length > 1) usage(`trang-thai không nhận tham số (thừa: ${argv.slice(1).join(' ')})`)
    return emit(trangThai({ providers: withGeminiLogin(t3Providers({ withFallback: true })) }))
  }
  if (!Object.hasOwn(FLAGS, cmd ?? '')) usage(cmd ? `Lệnh lạ: ${cmd}` : 'Thiếu lệnh')
  const id = arg?.trim() ?? ''
  const noun = cmd === 'giao' ? '<vai>' : '<instanceId>'
  if (!id || id.startsWith('-')) usage(`${cmd} cần ${noun} ngay sau tên lệnh`)
  // "|" là dấu ngăn instanceId|model trong khoá sổ hết lượt (t3Key): id chứa nó sẽ ghi/xoá nhầm mục.
  if (id.includes('|')) usage(`${cmd}: ${noun} không được chứa "|"`)
  const { pos, opts } = parseFlags(cmd, rest, FLAGS[cmd])
  if (pos.length) usage(`${cmd}: tham số thừa ${pos.join(' ')}`)
  if (cmd === 'het-luot') return emit(hetLuot(id, { model: opts.model ?? null, den: opts.den ?? '' }))
  if (cmd === 'con-luot') return emit(conLuot(id, { model: opts.model ?? null }))
  if (cmd === 'loi-login' || cmd === 'da-login') {
    const accounts = t3Providers({ withFallback: true })
    if (!accounts.some(p => p.driver === 'antigravity' && p.id === id)) usage('Không có tài khoản Gemini này đang bật trong T3.')
    const until = recordGeminiLogin(accounts, id, cmd === 'loi-login')
    console.log(until ? `Tạm bỏ ${id} tới ${gio(until)}. Chạy lại giao cùng vai và làn, thêm --bo-qua các ID đã lỗi.` : `Đã gỡ đánh dấu lỗi đăng nhập của ${id}.`)
    return 0
  }
  const lan = Number(opts.lan ?? 1), bac = Number(opts.bac ?? 0)
  if (!(Number.isInteger(lan) && lan >= 1) || !(Number.isInteger(bac) && bac >= 0)) usage('--lan ≥ 1, --bac ≥ 0 (số nguyên)')
  const boQua = opts['bo-qua']?.split(',').map(s => s.trim()) ?? []
  if (boQua.some(s => !s || s.includes('|'))) usage('--bo-qua cần các instanceId phân cách bằng dấu phẩy')
  const r = giao(id, { lan, bac, boQua })
  if (!r.buoc.length) { console.error(`Vai ${id}: không có bước nào chạy được bằng tài khoản đang bật trong T3 (xem orchestrator_capabilities).`); return 1 }
  if (r.buoc[0].spentUntil) console.error(`Vai ${id}: mọi bước đang hết lượt; bước đầu mở lại sớm nhất lúc ${gio(Date.parse(r.buoc[0].spentUntil))} (xem t3.mjs trang-thai).`)
  console.log(JSON.stringify(r, null, 2))
  return 0
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { process.exitCode = main(process.argv.slice(2)) } catch (e) { console.error(e.message); process.exitCode = 1 }
}

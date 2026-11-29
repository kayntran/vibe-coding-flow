// cli-check: kiểm CLI ngoài trước khi gọi (cài chưa, bản nào, đã đăng nhập chưa, vì sao không dùng được). Chỉ đọc: không login, không cài.
// Dùng: node ~/.claude/hooks/cli-check.mjs [claude codex cursor-agent agy grok devin …] [--json] [--fresh] [--timeout <giây ≤20>]
//   không nêu tên ⇒ kiểm cả 6. Mặc định in mỗi CLI một dòng "tên  phiên-bản  lý do [-> lệnh login hoặc lệnh cài]"; --json in object theo tên CLI.
//   --fresh bỏ qua cache 10 phút (dùng sau khi user vừa login/cài xong).
// Exit: 0 mọi CLI đã nêu sẵn sàng (ready) · 1 có CLI chưa sẵn sàng · 2 dùng sai (tên lạ, cờ lạ).
// Logic ở lib/clis.mjs (hợp đồng + bẫy đã kiểm).
// Codex: thêm mỗi tài khoản (~/.codex, ~/.codex-*) một dòng còn lượt/hết lượt tới giờ nào, đọc sổ hết lượt, không gọi Codex [f232].
//   Mọi tài khoản đều hết lượt ⇒ codex KHÔNG sẵn sàng (reason quota) ⇒ người gọi sang AI kế tiếp, không ngồi chờ.
import fs from 'node:fs'
import { fileURLToPath } from 'node:url'
import { CLI_NAMES, check, checkAll } from './lib/clis.mjs'
import { homeKey, label, listHomes, order, readState } from './lib/codex-accounts.mjs'

function usage(msg) {
  return { usage: `cli-check: ${msg} (dùng: cli-check.mjs [${CLI_NAMES.join('|')}…] [--json] [--fresh] [--timeout <giây>])` }
}

function parseArgs(argv) {
  const o = { names: [], json: false, fresh: false, timeoutMs: undefined }
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (a === '--json') o.json = true
    else if (a === '--fresh') o.fresh = true
    else if (a === '--timeout') {
      const sec = Number(argv[++i])
      if (!Number.isFinite(sec) || sec <= 0) return usage('--timeout cần số giây > 0')
      o.timeoutMs = sec * 1000
    } else if (a.startsWith('-')) return usage(`cờ lạ ${a}`)
    else if (!CLI_NAMES.includes(a)) return usage(`không có CLI "${a}"`)
    else o.names.push(a)
  }
  return o
}

const pad2 = (n) => String(n).padStart(2, '0')
const when = (ms) => { const d = new Date(ms); return `${pad2(d.getDate())}/${pad2(d.getMonth() + 1)} ${pad2(d.getHours())}:${pad2(d.getMinutes())}` }

/** Tài khoản Codex theo thứ tự thử: [{ dir, label, live, until }] (until = mốc mở lại khi đang hết lượt, không thì null). */
export function codexAccounts({ homes = listHomes(), state = readState(), now = Date.now() } = {}) {
  const { live, list } = order(homes, state, now)
  const byKey = new Map(Object.entries(state).map(([k, v]) => [homeKey(k), Number(v?.until ?? 0)]))
  return list.map((d) => (live.includes(d)
    ? { dir: d, label: label(d), live: true, until: null }
    : { dir: d, label: label(d), live: false, until: byKey.get(homeKey(d)) }))
}

/**
 * Gắn tài khoản vào kết quả codex. Tài khoản mặc định chưa đăng nhập ⇒ kiểm đăng nhập từng tài khoản (checkHome(dir), chỉ đọc),
 * còn tài khoản đăng nhập thì vẫn sẵn sàng. Mọi tài khoản đã đăng nhập đều hết lượt ⇒ không sẵn sàng (quota).
 */
export async function withAccounts(r, accounts, checkHome = async () => null) {
  if (!r?.installed || !accounts.length) return r
  let acc = accounts
  if (r.reason === 'not-logged-in') {
    const st = await Promise.all(acc.map((a) => checkHome(a.dir)))
    acc = acc.map((a, i) => ({ ...a, loggedIn: st[i]?.auth === 'ok' }))
    if (!acc.some((a) => a.loggedIn)) return r
    r = { ...r, auth: 'ok', reason: 'ok', message: 'sẵn sàng', ready: true, loginCmd: null }
  }
  if (!r.ready) return r
  if (acc.some((a) => a.live && a.loggedIn !== false)) return { ...r, accounts: acc }
  const soonest = Math.min(...acc.filter((a) => a.loggedIn !== false).map((a) => a.until))
  return { ...r, accounts: acc, ready: false, reason: 'quota', message: `codex hết lượt ở mọi tài khoản, mở lại sớm nhất ${when(soonest)}` }
}

const accState = (a) => (a.loggedIn === false ? 'chưa đăng nhập' : a.live ? 'còn lượt' : `hết lượt tới ${when(a.until)}`)

function line(r) {
  const hint = r.loginCmd ? ` -> ${r.loginCmd}` : r.installHint ? ` -> ${r.installHint}` : ''
  const head = `${r.name.padEnd(13)} ${(r.version ?? '-').padEnd(19)} ${r.message}${hint}`
  const acc = r.accounts ?? []
  if (acc.length < 2 && acc.every((a) => a.live && a.loggedIn !== false)) return head
  return [head, ...acc.map((a) => `  tài khoản ${a.label.padEnd(16)} ${accState(a)}`)].join('\n')
}

// deps tiêm để test: { checkAll, accounts, checkHome, stdout, stderr }. Tiêm checkAll mà không tiêm accounts ⇒ không đọc tài khoản máy thật. Trả mã thoát.
export async function main(argv = process.argv.slice(2), deps = {}) {
  const out = deps.stdout ?? process.stdout
  const errOut = deps.stderr ?? process.stderr
  const o = parseArgs(argv)
  if (o.usage) {
    errOut.write(`${o.usage}\n`)
    return 2
  }
  try {
    const results = await (deps.checkAll ?? checkAll)(o.names.length ? o.names : undefined, { fresh: o.fresh, timeoutMs: o.timeoutMs })
    if (results.codex) {
      const accounts = (deps.accounts ?? (deps.checkAll ? () => [] : codexAccounts))()
      const checkHome = deps.checkHome ?? ((dir) => check('codex', { env: { ...process.env, CODEX_HOME: dir }, cache: false, timeoutMs: o.timeoutMs }))
      results.codex = await withAccounts(results.codex, accounts, checkHome)
    }
    const list = Object.values(results)
    out.write(o.json ? `${JSON.stringify(results, null, 2)}\n` : `${list.map(line).join('\n')}\n`)
    return list.every((r) => r.ready) ? 0 : 1
  } catch (e) {
    errOut.write(`cli-check: ${e.message}\n`)
    return 1
  }
}

if (process.argv[1] && fs.realpathSync(process.argv[1]) === fs.realpathSync(fileURLToPath(import.meta.url))) {
  main().then((code) => { process.exitCode = code })
}

#!/usr/bin/env node
// xem-xa: cho user duyệt giao diện từ điện thoại/máy khác (chốt 0rcv, 3ras). Mở CÙNG LÚC hai link:
//   ts = Tailscale (https://<máy>.<tailnet>.ts.net:<cổng+10000>, chỉ máy trong tailnet của user vào được) — link chính;
//   cf = Cloudflare quick tunnel (ai có link là xem được) — chạy sẵn làm dự phòng khi máy xem chưa vào được Tailscale.
//   loai [thư mục]                in "web" | "wails" | "anh" — anh = app máy tính không phải Wails (Electron, Tauri, native): chỉ gửi ảnh
//   mo <cổng> [--khung RxC] [--khong-cf]
//                                 mở link tới app chạy ở localhost:<cổng>, in JSON { xem, ts, cf, cong, het, loi? }
//                                 (xem = khung 3 nút của link chính: ts nếu được, không thì cf). --khong-cf: chỉ Tailscale
//                                 (app có dữ liệu thật mà user chưa cho mở link công khai).
//                                 Đã mở cho cổng đó ⇒ in lại link cũ. --khung: cỡ nút "Máy tính" (Wails: cỡ cửa sổ app, vd 1280x800).
//                                 Tự tắt sau 2 giờ.
//   tat [<cổng>|--het]            tắt link của cổng đó (hoặc mọi link)
//   ds                            liệt kê link đang mở
// Cách chạy: một tiến trình nền (chay) dựng trạm trung chuyển trên cổng trống — /__xem là khung xem, mọi đường khác chuyển tới
// app với Host/Origin đổi về localhost (khung dev như Vite, Next không chặn tên lạ; không phải sửa cấu hình app), bỏ
// X-Frame-Options/frame-ancestors để khung xem nhúng được — rồi `tailscale serve --https=<cổng+10000>` và
// `cloudflared tunnel --url` cùng trỏ vào trạm.
// Link quick tunnel: ai có link là xem được, không hỗ trợ SSE (server-sent events). Trạng thái: <state>/xem-xa/<cổng>.json.
import { spawn, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import http from 'node:http'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'

const SELF = fileURLToPath(import.meta.url)
const HAN_MS = 2 * 60 * 60 * 1000
export const stateDir = (env = process.env) =>
  path.join(env.FLOW_STATE_DIR || path.join(os.homedir(), '.claude', 'state'), 'xem-xa')

// ---------- loại app ----------
export function loai(dir = process.cwd()) {
  const has = (p) => fs.existsSync(path.join(dir, p))
  if (has('wails.json')) return 'wails'
  if (has('src-tauri')) return 'anh'
  let pkg = {}
  try { pkg = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8')) } catch {}
  const deps = { ...pkg.dependencies, ...pkg.devDependencies }
  if (deps.electron || deps['@tauri-apps/api'] || deps['@tauri-apps/cli']) return 'anh'
  if (has('package.json') || has('index.html') || has('go.mod') || has('pyproject.toml') || has('requirements.txt')) return 'web'
  return 'anh'
}

// ---------- đổi header ----------
export function reqHeaders(headers, cong) {
  const h = { ...headers, host: `localhost:${cong}` }
  if (h.origin) h.origin = `http://localhost:${cong}`
  if (h.referer) h.referer = h.referer.replace(/^https?:\/\/[^/]+/, `http://localhost:${cong}`)
  return h
}

export function resHeaders(headers, cong) {
  const h = { ...headers }
  delete h['x-frame-options']
  for (const k of ['content-security-policy', 'content-security-policy-report-only']) {
    if (!h[k]) continue
    const v = String(h[k]).split(';').map((s) => s.trim()).filter((s) => s && !/^frame-ancestors\b/i.test(s)).join('; ')
    if (v) h[k] = v; else delete h[k]
  }
  if (h.location) h.location = String(h.location).replace(new RegExp(`^https?://(localhost|127\\.0\\.0\\.1):${cong}`), '')
  h['x-robots-tag'] = 'noindex, nofollow'
  return h
}

export const tunnelUrl = (text) => String(text).match(/https:\/\/[a-z0-9-]+\.trycloudflare\.com/)?.[0] ?? null

export function parseKhung(s) {
  const m = String(s ?? '').match(/^(\d{3,4})x(\d{3,4})$/)
  return m ? { w: +m[1], h: +m[2] } : null
}

// ---------- Tailscale ----------
const TS_BIN = ['tailscale', 'C:\\Program Files\\Tailscale\\tailscale.exe', '/Applications/Tailscale.app/Contents/MacOS/Tailscale']
let tsBin
function tsRun(args) {
  for (const b of tsBin ? [tsBin] : TS_BIN) {
    // 8 giây: Tailscale.app trên Mac gọi ngoài phiên đồ hoạ (vd qua SSH) treo hẳn ⇒ bỏ sớm, dùng Cloudflare
    const r = spawnSync(b, args, { encoding: 'utf8', windowsHide: true, timeout: 8000 })
    if (r.error) continue
    tsBin = b
    return r
  }
  return null
}
const tsJson = (args) => { const r = tsRun(args); try { return r?.status === 0 ? JSON.parse(r.stdout) : null } catch { return null } }

// tên máy có chứng chỉ HTTPS trong tailnet, hoặc null khi Tailscale chưa chạy/chưa bật HTTPS
export function tsFromStatus(j) {
  if (j?.BackendState !== 'Running' || j.Self?.Online === false) return null
  return j.CertDomains?.[0] ?? null
}

// cổng HTTPS cho Tailscale: cổng app + 10000 (dễ nhớ, không đụng dev server nghe 0.0.0.0); bỏ cổng đã có người dùng
export function tsPortFor(cong, serveCfg) {
  const used = new Set(Object.keys(serveCfg?.TCP ?? {}).map(Number))
  let p = cong + 10000 <= 65535 ? cong + 10000 : cong - 10000
  for (let i = 0; i < 20 && (used.has(p) || p === 443); i++) p = p + 1 > 65535 ? 1025 : p + 1
  return used.has(p) ? null : p
}

const tsOff = (p) => { if (p) tsRun(['serve', `--https=${p}`, 'off']) }

// gọi thử link một lần: lần đầu Tailscale phải xin chứng chỉ (vài giây) ⇒ user mở là chạy ngay
async function warm(url, ms = 50000) { // máy chưa từng xin chứng chỉ: lần đầu có thể >30 giây
  const end = Date.now() + ms
  while (Date.now() < end) {
    try { const r = await fetch(url, { signal: AbortSignal.timeout(10000) }); if (r.status < 500) return true } catch {}
    await sleep(1000)
  }
  return false
}

// ---------- khung xem ----------
export function khungHtml({ w = 1440, h = 900 } = {}) {
  const presets = [['Điện thoại', 390, 844], ['Máy tính bảng', 768, 1024], ['Máy tính', w, h]]
  return `<!doctype html><html lang="vi"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex"><title>Xem giao diện</title>
<style>
*{box-sizing:border-box}html,body{margin:0;height:100%;background:#1e1e1e;font:14px system-ui,sans-serif;color:#eee}
#bar{position:fixed;inset:0 0 auto 0;height:44px;display:flex;gap:4px;align-items:center;padding:0 6px;background:#111;z-index:1;overflow:hidden}
#bar button,#bar a{flex:none;border:0;border-radius:8px;padding:7px 9px;font-size:13px!important;background:#333;color:#eee;font:inherit;text-decoration:none;white-space:nowrap}
#bar button[aria-pressed=true]{background:#fff;color:#111}#bar .sp{flex:1}#size{opacity:.6;font-size:12px;white-space:nowrap}@media(max-width:480px){#size{display:none}}
#wrap{position:absolute;top:44px;left:0;right:0;bottom:0;overflow:hidden}
#box{margin:0 auto;overflow:hidden}iframe{border:0;background:#fff;transform-origin:0 0;display:block}
</style></head><body>
<div id="bar">${presets.map(([n], i) => `<button data-i="${i}">${n}</button>`).join('')}
<span class="sp"></span><span id="size"></span><button id="re" title="Tải lại">↻</button><a href="/" target="_blank" title="Mở riêng">↗</a></div>
<div id="wrap"><div id="box"><iframe id="f" src="/"></iframe></div></div>
<script>
const P=${JSON.stringify(presets)};const f=document.getElementById('f'),box=document.getElementById('box');
let cur=+(localStorage.xemXa??(innerWidth<600?0:2));
function fit(){const [,w]=P[cur];const aw=innerWidth,ah=innerHeight-44;const s=Math.min(1,aw/w);
const fh=Math.floor(ah/s);f.style.width=w+'px';f.style.height=fh+'px';f.style.transform='scale('+s+')';
box.style.width=Math.round(w*s)+'px';box.style.height=Math.round(fh*s)+'px';
document.getElementById('size').textContent=w+' · '+Math.round(s*100)+'%';
document.querySelectorAll('#bar button[data-i]').forEach(b=>b.setAttribute('aria-pressed',+b.dataset.i===cur))}
document.querySelectorAll('#bar button[data-i]').forEach(b=>b.onclick=()=>{cur=+b.dataset.i;localStorage.xemXa=cur;fit()});
document.getElementById('re').onclick=()=>{try{f.contentWindow.location.reload()}catch{f.src=f.src}};
addEventListener('resize',fit);fit();
</script></body></html>`
}

// ---------- trạm trung chuyển ----------
export function startProxy(cong, { khung, host = '127.0.0.1' } = {}) {
  const html = khungHtml(khung ?? undefined)
  const server = http.createServer((req, res) => {
    if (req.url === '/__xem' || req.url.startsWith('/__xem?')) {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'x-robots-tag': 'noindex' })
      return res.end(html)
    }
    const up = http.request({ host, port: cong, method: req.method, path: req.url, headers: reqHeaders(req.headers, cong) }, (r) => {
      res.writeHead(r.statusCode, r.statusMessage, resHeaders(r.headers, cong))
      r.pipe(res)
    })
    up.on('error', () => {
      if (!res.headersSent) res.writeHead(502, { 'content-type': 'text/plain; charset=utf-8' })
      res.end('App trên máy chính chưa chạy hoặc vừa tắt. Bảo AI bật lại rồi tải lại trang.')
    })
    req.pipe(up)
  })
  server.on('upgrade', (req, sock, head) => {
    const up = net.connect(cong, host, () => {
      const h = reqHeaders(req.headers, cong)
      const lines = [`${req.method} ${req.url} HTTP/1.1`, ...Object.entries(h).flatMap(([k, v]) => (Array.isArray(v) ? v : [v]).map((x) => `${k}: ${x}`))]
      up.write(lines.join('\r\n') + '\r\n\r\n')
      if (head?.length) up.write(head)
      up.pipe(sock); sock.pipe(up)
    })
    const end = () => { up.destroy(); sock.destroy() }
    // socket của http.Server để allowHalfOpen ⇒ một bên đóng thì đóng hẳn cả hai, không để nối treo
    for (const s of [up, sock]) { s.on('error', end); s.on('end', end); s.on('close', end) }
  })
  return new Promise((ok, fail) => {
    server.once('error', fail)
    server.listen(0, '127.0.0.1', () => ok(server))
  })
}

// ---------- tiến trình nền ----------
const fileOf = (cong, env) => path.join(stateDir(env), `${cong}.json`)
const alive = (pid) => { try { process.kill(pid, 0); return true } catch (e) { return e.code === 'EPERM' } }
function readState(cong, env = process.env) {
  try { return JSON.parse(fs.readFileSync(fileOf(cong, env), 'utf8')) } catch { return null }
}
function writeState(cong, s) {
  fs.mkdirSync(stateDir(), { recursive: true })
  fs.writeFileSync(fileOf(cong), JSON.stringify(s, null, 2))
}
function killPid(pid) {
  if (!pid || !alive(pid)) return
  if (process.platform === 'win32') spawnSync('taskkill', ['/PID', String(pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true })
  else try { process.kill(pid, 'SIGTERM') } catch {}
}

async function chay(cong, khung, { dungCf = true } = {}) {
  const host = await pickHost(cong)
  if (!host) throw new Error(`chưa có app nào chạy ở localhost:${cong}`)
  const proxy = await startProxy(cong, { khung, host })
  const pport = proxy.address().port
  const het = Date.now() + HAN_MS
  const state = { cong, pid: process.pid, proxy: pport, het: new Date(het).toISOString(), tsTry: true, cfTry: dungCf }
  writeState(cong, state)
  const save = (patch) => { Object.assign(state, patch); writeState(cong, state) }
  const log = fs.createWriteStream(path.join(stateDir(), `${cong}.log`))
  const coLink = () => (state.tsSan && state.ts) || (state.san && state.url)
  const xong = () => (!state.tsTry || state.tsSan || state.tsLoi) && (!state.cfTry || state.san || state.cfLoi)
  const stop = (code = 0) => { tsOff(state.tsPort); if (state.cfPid) killPid(state.cfPid); try { fs.rmSync(fileOf(cong)) } catch {} ; process.exit(code) }
  // không mở được link nào ⇒ để lại lý do trong file trạng thái cho `mo` đọc rồi thoát
  const hetLink = () => { if (xong() && !coLink()) { save({ loi: 'không mở được link nào' }); tsOff(state.tsPort); process.exit(1) } }

  // Tailscale
  const dns = tsFromStatus(tsJson(['status', '--json']))
  const tsPort = dns && tsPortFor(cong, tsJson(['serve', 'status', '--json']))
  if (!dns) save({ tsLoi: 'Tailscale trên máy này chưa chạy hoặc chưa bật HTTPS' })
  else if (!tsPort) save({ tsLoi: 'hết cổng Tailscale trống' })
  else {
    const r = tsRun(['serve', '--bg', `--https=${tsPort}`, `http://127.0.0.1:${pport}`])
    if (r?.status !== 0) save({ tsLoi: `tailscale serve lỗi: ${(r?.stderr || r?.stdout || '').trim().split('\n')[0]}` })
    else {
      save({ tsPort, ts: `https://${dns}:${tsPort}` })
      warm(`${state.ts}/__xem`).then((ok) => { save(ok ? { tsSan: true } : { tsLoi: 'link Tailscale không trả lời' }); hetLink() })
    }
  }

  // Cloudflare — chạy sẵn cùng lúc làm dự phòng
  // trycloudflare đôi khi từ chối lượt xin link ("failed to parse quick Tunnel ID") ⇒ thử lại tối đa 3 lần
  let lanCf = 0
  const moCf = () => {
    lanCf++
    const cf = spawn('cloudflared', ['tunnel', '--no-autoupdate', '--url', `http://127.0.0.1:${pport}`], { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true })
    save({ cfPid: cf.pid })
    const onOut = (b) => {
      log.write(b)
      const u = !state.url && tunnelUrl(b)
      if (u) save({ url: u })
      if (!state.san && /Registered tunnel connection/.test(b)) save({ san: true })
    }
    cf.stdout.on('data', onOut); cf.stderr.on('data', onOut)
    let loiChay = false
    cf.on('exit', () => {
      const daNoi = state.san
      save({ url: null, san: false, cfPid: null })
      if (!loiChay && !daNoi && lanCf < 3) return setTimeout(moCf, 3000)
      save({ cfLoi: daNoi ? 'link Cloudflare đã đứt' : 'Cloudflare không cấp link (thử 3 lần)' }); hetLink()
    })
    cf.on('error', (e) => { loiChay = true; log.write(`cloudflared: ${e.message}\n`); save({ cfPid: null, cfLoi: 'không chạy được cloudflared' }); hetLink() })
  }
  if (dungCf) moCf()
  hetLink()
  setTimeout(() => stop(0), HAN_MS)
  process.on('SIGTERM', () => stop(0)); process.on('SIGINT', () => stop(0))
}

// dev server có thể chỉ nghe IPv4 hoặc chỉ IPv6 (Vite trên Windows hay chỉ nghe ::1)
const listensOn = (cong, host) => new Promise((ok) => {
  const s = net.connect(cong, host, () => { s.destroy(); ok(true) })
  s.on('error', () => ok(false))
})
export async function pickHost(cong) {
  for (const h of ['127.0.0.1', '::1']) if (await listensOn(cong, h)) return h
  return null
}

const tsOk = (s) => !!(s?.ts && s.tsSan)
const cfOk = (s) => !!(s?.url && s.san && s.cfPid && alive(s.cfPid))

async function mo(cong, khung, { dungCf = true } = {}) {
  const old = readState(cong)
  if (old && alive(old.pid) && (tsOk(old) || cfOk(old)) && (dungCf ? cfOk(old) || old.cfLoi : !old.cfTry)) return old
  if (old) tat(cong)
  if (!(await pickHost(cong))) throw new Error(`chưa có app nào chạy ở localhost:${cong} — bật dev server trước`)
  const coCf = dungCf && spawnSync('cloudflared', ['--version'], { stdio: 'ignore', windowsHide: true }).status === 0
  const args = [SELF, 'chay', String(cong)]
  if (khung) args.push('--khung', `${khung.w}x${khung.h}`)
  if (!coCf) args.push('--khong-cf')
  spawn(process.execPath, args, { detached: true, stdio: 'ignore', windowsHide: true }).unref()
  let s = null
  for (let i = 0; i < 120; i++) {
    await sleep(500)
    s = readState(cong)
    if (!s) { if (i > 10) break; continue } // tiến trình nền chết trước khi kịp ghi trạng thái
    if (s.loi) break
    // chờ cloudflared báo đã nối; KHÔNG gọi thử link cf: hỏi tên quá sớm làm máy nhớ "không có tên này" vài phút
    if ((tsOk(s) || s.tsLoi) && (!s.cfTry || cfOk(s) || s.cfLoi)) break
  }
  if (!s || !(tsOk(s) || cfOk(s))) {
    tat(cong)
    const why = [s?.tsLoi, s?.cfLoi, dungCf && !coCf && 'máy chưa có cloudflared — cài: winget install Cloudflare.cloudflared (Mac: brew install cloudflared)']
    throw new Error(`không mở được link nào: ${why.filter(Boolean).join('; ') || `xem ${path.join(stateDir(), `${cong}.log`)}`}`)
  }
  if (cfOk(s)) await sleep(3000)
  if (dungCf && !coCf) s.cfLoi = 'máy chưa có cloudflared — cài: winget install Cloudflare.cloudflared (Mac: brew install cloudflared)'
  return s
}

function tat(cong) {
  const s = readState(cong)
  if (!s) return false
  killPid(s.cfPid); killPid(s.pid); tsOff(s.tsPort)
  try { fs.rmSync(fileOf(cong)) } catch {}
  return true
}

function ds() {
  let files = []
  try { files = fs.readdirSync(stateDir()).filter((f) => f.endsWith('.json')) } catch {}
  return files.map((f) => readState(f.replace(/\.json$/, ''))).filter(Boolean)
    .map((s) => (alive(s.pid) ? s : (tat(s.cong), null))).filter(Boolean)
}

// ---------- hook nhắc (chốt g83i) ----------
// PreToolUse AskUserQuestion + Stop: AI hỏi duyệt giao diện mà chưa có link xem từ xa ⇒ chặn một lần, nhắc chạy `mo`.
// Không khớp thì im lặng (không tốn token). Mỗi phiên chỉ nhắc một lần (app chỉ gửi ảnh như Electron hỏi lại là qua).
const UI = /giao diện|bản xem thử|bản demo|bố cục|\bUI\b/i
const CO_LINK = /\.ts\.net|trycloudflare\.com/i
// câu trích trong ngoặc kép/dấu code (kể lại "giao diện đã ổn chưa?") không phải đang hỏi ⇒ bỏ trước khi xét
export const hoiDuyetUi = (text) => String(text ?? '').replace(/```[\s\S]*?```|`[^`\n]*`|"[^"\n]*"|“[^”\n]*”/g, '…').split(/(?<=[.!?\n])/).some((c) => UI.test(c) && c.trim().endsWith('?'))
export const NHAC = 'Hỏi duyệt giao diện mà chưa có link xem từ xa. Chạy `node ~/.claude/hooks/xem-xa.mjs mo <cổng dev server>` '
  + '(Wails thêm --khung RxC; app có dữ liệu thật thêm --khong-cf) rồi hỏi lại kèm link ts, cf dự phòng. '
  + 'App chỉ gửi ảnh (`xem-xa.mjs loai` ra `anh`) hoặc không có app chạy ⇒ hỏi lại như cũ, sẽ không bị nhắc nữa.'

export function nhac(input, { coLinkMo = () => ds().length > 0, daNhac = () => false } = {}) {
  const ev = input?.hook_event_name
  let text
  if (ev === 'PreToolUse') text = (input.tool_input?.questions ?? []).map((q) => { const t = String(q?.question ?? '').trim(); return t.endsWith('?') ? t : `${t}?` }).join('\n')
  else if (ev === 'Stop') { if (input.stop_hook_active) return null; text = input.last_assistant_message }
  else return null
  if (!hoiDuyetUi(text) || CO_LINK.test(text) || daNhac() || coLinkMo()) return null
  return ev === 'PreToolUse'
    ? { hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: NHAC } }
    : { decision: 'block', reason: NHAC }
}

function hookNhac() {
  let input = {}
  try { input = JSON.parse(fs.readFileSync(0, 'utf8') || '{}') } catch { return }
  const mark = path.join(stateDir(), 'nhac', String(input.session_id || 'x').replace(/[^\w-]/g, '_'))
  const r = nhac(input, { daNhac: () => fs.existsSync(mark) })
  if (!r) return
  try { fs.mkdirSync(path.dirname(mark), { recursive: true }); fs.writeFileSync(mark, new Date().toISOString(), { flag: 'wx' }) } catch { return } // phiên song song: chỉ một bên nhắc
  console.log(JSON.stringify(r))
}

export function out(s) {
  const ts = tsOk(s) ? `${s.ts}/__xem` : null
  const cf = s.url && s.san ? `${s.url}/__xem` : null
  const loi = [!ts && s.tsLoi, !cf && s.cfLoi].filter(Boolean)
  return { xem: ts || cf, ts, cf, cong: s.cong, het: s.het, ...(loi.length ? { loi: loi.join('; ') } : {}) }
}

async function main(argv) {
  const [cmd, a1] = argv
  const ki = argv.indexOf('--khung')
  const khung = ki >= 0 ? parseKhung(argv[ki + 1]) : null
  const dungCf = !argv.includes('--khong-cf')
  if (ki >= 0 && !khung) throw new Error('--khung dạng RỘNGxCAO, vd 1280x800')
  const cong = Number(a1)
  const needPort = () => { if (!Number.isInteger(cong) || cong < 1 || cong > 65535) throw new Error('thiếu <cổng>, vd: mo 5173') }
  switch (cmd) {
    case 'loai': console.log(loai(a1 ? path.resolve(a1) : process.cwd())); return
    case 'mo': needPort(); console.log(JSON.stringify(out(await mo(cong, khung, { dungCf })))); return
    case 'chay': needPort(); await chay(cong, khung, { dungCf }); return
    case 'tat':
      if (a1 === '--het') { const n = ds().filter((s) => tat(s.cong)).length; console.log(`đã tắt ${n} link`); return }
      needPort(); console.log(tat(cong) ? 'đã tắt' : 'không có link nào cho cổng này'); return
    case 'nhac': hookNhac(); return
    case 'ds': for (const s of ds()) console.log(JSON.stringify(out(s))); return
    default: throw new Error('lệnh: loai | mo <cổng> [--khung RxC] [--khong-cf] | tat <cổng>|--het | ds')
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === SELF) {
  main(process.argv.slice(2)).catch((e) => { console.error(`xem-xa: ${e.message}`); process.exit(2) })
}

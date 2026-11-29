#!/usr/bin/env node
// xem-xa: cho user duyệt giao diện từ điện thoại/máy khác qua link Cloudflare ngẫu nhiên (chốt 0rcv, 3ras).
//   loai [thư mục]                in "web" | "wails" | "anh" — anh = app máy tính không phải Wails (Electron, Tauri, native): chỉ gửi ảnh
//   mo <cổng> [--khung RxC]       mở link tới app chạy ở localhost:<cổng>, in JSON { url, xem, cong, het } (xem = khung 3 nút).
//                                 Đã mở cho cổng đó ⇒ in lại link cũ. --khung: cỡ nút "Máy tính" (Wails: cỡ cửa sổ app, vd 1280x800).
//                                 Tự tắt sau 2 giờ.
//   tat [<cổng>|--het]            tắt link của cổng đó (hoặc mọi link)
//   ds                            liệt kê link đang mở
// Cách chạy: một tiến trình nền (chay) dựng trạm trung chuyển trên cổng trống — /__xem là khung xem, mọi đường khác chuyển tới
// app với Host/Origin đổi về localhost (khung dev như Vite, Next không chặn tên lạ; không phải sửa cấu hình app), bỏ
// X-Frame-Options/frame-ancestors để khung xem nhúng được — rồi chạy `cloudflared tunnel --url` trỏ vào trạm.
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
  if (process.platform === 'win32') spawnSync('taskkill', ['/PID', String(pid), '/T', '/F'], { stdio: 'ignore' })
  else try { process.kill(pid, 'SIGTERM') } catch {}
}

async function chay(cong, khung) {
  const host = await pickHost(cong)
  if (!host) throw new Error(`chưa có app nào chạy ở localhost:${cong}`)
  const proxy = await startProxy(cong, { khung, host })
  const pport = proxy.address().port
  const cf = spawn('cloudflared', ['tunnel', '--no-autoupdate', '--url', `http://127.0.0.1:${pport}`], { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true })
  const het = Date.now() + HAN_MS
  const state = { cong, pid: process.pid, cfPid: cf.pid, proxy: pport, url: null, het: new Date(het).toISOString() }
  writeState(cong, state)
  const log = fs.createWriteStream(path.join(stateDir(), `${cong}.log`))
  const onOut = (b) => {
    log.write(b)
    const u = !state.url && tunnelUrl(b)
    if (u) { state.url = u; writeState(cong, state) }
    if (!state.san && /Registered tunnel connection/.test(b)) { state.san = true; writeState(cong, state) }
  }
  cf.stdout.on('data', onOut); cf.stderr.on('data', onOut)
  const stop = () => { killPid(cf.pid); try { fs.rmSync(fileOf(cong)) } catch {} ; process.exit(0) }
  cf.on('exit', () => { try { fs.rmSync(fileOf(cong)) } catch {} ; process.exit(1) })
  cf.on('error', (e) => { log.write(`cloudflared: ${e.message}\n`); writeState(cong, { ...state, loi: 'không chạy được cloudflared' }); process.exit(1) })
  setTimeout(stop, HAN_MS)
  process.on('SIGTERM', stop); process.on('SIGINT', stop)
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

async function mo(cong, khung) {
  const old = readState(cong)
  if (old?.url && old.san && alive(old.pid) && alive(old.cfPid)) return old
  if (old) tat(cong)
  if (!(await pickHost(cong))) throw new Error(`chưa có app nào chạy ở localhost:${cong} — bật dev server trước`)
  if (spawnSync('cloudflared', ['--version'], { stdio: 'ignore', windowsHide: true }).status !== 0) {
    throw new Error('máy chưa có cloudflared — cài: winget install Cloudflare.cloudflared (Mac: brew install cloudflared)')
  }
  const args = [SELF, 'chay', String(cong)]
  if (khung) args.push('--khung', `${khung.w}x${khung.h}`)
  spawn(process.execPath, args, { detached: true, stdio: 'ignore', windowsHide: true }).unref()
  for (let i = 0; i < 120; i++) {
    await sleep(500)
    const s = readState(cong)
    if (s?.loi) throw new Error(s.loi)
    // chờ cloudflared báo đã nối; KHÔNG gọi thử link: hỏi tên quá sớm làm máy nhớ "không có tên này" vài phút
    if (s?.url && s.san) { await sleep(3000); return s }
  }
  tat(cong)
  throw new Error(`cloudflared không trả link sau 60 giây — xem ${path.join(stateDir(), `${cong}.log`)}`)
}

function tat(cong) {
  const s = readState(cong)
  if (!s) return false
  killPid(s.cfPid); killPid(s.pid)
  try { fs.rmSync(fileOf(cong)) } catch {}
  return true
}

function ds() {
  let files = []
  try { files = fs.readdirSync(stateDir()).filter((f) => f.endsWith('.json')) } catch {}
  return files.map((f) => readState(f.replace(/\.json$/, ''))).filter(Boolean)
    .map((s) => (alive(s.pid) ? s : (tat(s.cong), null))).filter(Boolean)
}

const out = (s) => ({ url: s.url, xem: `${s.url}/__xem`, cong: s.cong, het: s.het })

async function main(argv) {
  const [cmd, a1] = argv
  const ki = argv.indexOf('--khung')
  const khung = ki >= 0 ? parseKhung(argv[ki + 1]) : null
  if (ki >= 0 && !khung) throw new Error('--khung dạng RỘNGxCAO, vd 1280x800')
  const cong = Number(a1)
  const needPort = () => { if (!Number.isInteger(cong) || cong < 1 || cong > 65535) throw new Error('thiếu <cổng>, vd: mo 5173') }
  switch (cmd) {
    case 'loai': console.log(loai(a1 ? path.resolve(a1) : process.cwd())); return
    case 'mo': needPort(); console.log(JSON.stringify(out(await mo(cong, khung)))); return
    case 'chay': needPort(); await chay(cong, khung); return
    case 'tat':
      if (a1 === '--het') { const n = ds().filter((s) => tat(s.cong)).length; console.log(`đã tắt ${n} link`); return }
      needPort(); console.log(tat(cong) ? 'đã tắt' : 'không có link nào cho cổng này'); return
    case 'ds': for (const s of ds()) console.log(JSON.stringify(out(s))); return
    default: throw new Error('lệnh: loai | mo <cổng> [--khung RxC] | tat <cổng>|--het | ds')
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === SELF) {
  main(process.argv.slice(2)).catch((e) => { console.error(`xem-xa: ${e.message}`); process.exit(2) })
}

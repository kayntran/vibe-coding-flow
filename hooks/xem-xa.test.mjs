import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import http from 'node:http'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { khungHtml, loai, parseKhung, reqHeaders, resHeaders, startProxy, tunnelUrl } from './xem-xa.mjs'

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'xem-xa-'))

test('loai: Wails có link, Electron/Tauri chỉ ảnh, webapp có link', () => {
  const w = tmp(); fs.writeFileSync(path.join(w, 'wails.json'), '{}')
  assert.equal(loai(w), 'wails')
  const e = tmp(); fs.writeFileSync(path.join(e, 'package.json'), JSON.stringify({ devDependencies: { electron: '1' } }))
  assert.equal(loai(e), 'anh')
  const t = tmp(); fs.mkdirSync(path.join(t, 'src-tauri')); fs.writeFileSync(path.join(t, 'package.json'), '{}')
  assert.equal(loai(t), 'anh')
  const v = tmp(); fs.writeFileSync(path.join(v, 'package.json'), JSON.stringify({ dependencies: { vite: '6' } }))
  assert.equal(loai(v), 'web')
})

test('reqHeaders: Host/Origin/Referer về localhost để Vite, Next không chặn tên lạ', () => {
  const h = reqHeaders({ host: 'ab.trycloudflare.com', origin: 'https://ab.trycloudflare.com', referer: 'https://ab.trycloudflare.com/x?y', accept: '*/*' }, 5173)
  assert.deepEqual(h, { host: 'localhost:5173', origin: 'http://localhost:5173', referer: 'http://localhost:5173/x?y', accept: '*/*' })
})

test('resHeaders: bỏ X-Frame-Options và frame-ancestors, giữ phần CSP khác, đổi Location tuyệt đối', () => {
  const h = resHeaders({
    'x-frame-options': 'DENY',
    'content-security-policy': "default-src 'self'; frame-ancestors 'none'; img-src *",
    location: 'http://localhost:5173/login',
  }, 5173)
  assert.equal(h['x-frame-options'], undefined)
  assert.equal(h['content-security-policy'], "default-src 'self'; img-src *")
  assert.equal(h.location, '/login')
  const only = resHeaders({ 'content-security-policy': "frame-ancestors 'self'" }, 1)
  assert.equal(only['content-security-policy'], undefined)
})

test('tunnelUrl đọc link từ log cloudflared; parseKhung', () => {
  assert.equal(tunnelUrl('INF |  https://red-cat-12.trycloudflare.com  |'), 'https://red-cat-12.trycloudflare.com')
  assert.equal(tunnelUrl('chưa có'), null)
  assert.deepEqual(parseKhung('1280x800'), { w: 1280, h: 800 })
  assert.equal(parseKhung('to'), null)
})

test('khungHtml có 3 nút, nút Máy tính theo --khung', () => {
  const s = khungHtml({ w: 1280, h: 800 })
  for (const n of ['Điện thoại', 'Máy tính bảng', 'Máy tính']) assert.ok(s.includes(`>${n}</button>`))
  assert.ok(s.includes('["Máy tính",1280,800]'))
})

test('trạm trung chuyển: /__xem là khung, đường khác tới app với Host đổi, websocket nối thông', async (t) => {
  const seen = []
  const app = http.createServer((req, res) => {
    seen.push(req.headers.host)
    res.writeHead(200, { 'x-frame-options': 'DENY', 'content-type': 'text/plain' }); res.end('app ' + req.url)
  })
  app.on('upgrade', (req, sock) => {
    seen.push('ws ' + req.headers.host + ' ' + req.headers.origin)
    sock.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n\r\n')
    sock.on('data', (b) => sock.write(b)) // dội lại
  })
  await new Promise((ok) => app.listen(0, '127.0.0.1', ok))
  const cong = app.address().port
  const proxy = await startProxy(cong, { khung: { w: 1280, h: 800 } })
  t.after(() => { proxy.closeAllConnections(); proxy.close(); app.closeAllConnections(); app.close() })
  const base = `http://127.0.0.1:${proxy.address().port}`

  const k = await fetch(base + '/__xem')
  assert.equal(k.status, 200)
  assert.ok((await k.text()).includes('Máy tính bảng'))

  const r = await fetch(base + '/trang?a=1', { headers: { origin: 'https://x.trycloudflare.com' } })
  assert.equal(await r.text(), 'app /trang?a=1')
  assert.equal(r.headers.get('x-frame-options'), null)
  assert.equal(seen[0], `localhost:${cong}`)

  const echo = await new Promise((ok, fail) => {
    const s = net.connect(proxy.address().port, '127.0.0.1', () => {
      s.write(`GET /hmr HTTP/1.1\r\nHost: x.trycloudflare.com\r\nOrigin: https://x.trycloudflare.com\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n\r\n`)
    })
    let buf = ''
    s.on('data', (b) => {
      buf += b
      if (buf.includes('\r\n\r\n') && !buf.includes('ping')) s.write('ping')
      if (buf.includes('ping')) { s.destroy(); ok(buf) }
    })
    s.on('error', fail)
  })
  assert.match(echo, /101 Switching Protocols/)
  assert.ok(seen.includes(`ws localhost:${cong} http://localhost:${cong}`))

  app.close(); await new Promise((ok) => setTimeout(ok, 50))
})

test('app tắt ⇒ trang báo bằng lời, không treo', async (t) => {
  const s = net.createServer(); await new Promise((ok) => s.listen(0, '127.0.0.1', ok))
  const dead = s.address().port; s.close()
  const proxy = await startProxy(dead); t.after(() => { proxy.closeAllConnections(); proxy.close() })
  const r = await fetch(`http://127.0.0.1:${proxy.address().port}/`)
  assert.equal(r.status, 502)
  assert.match(await r.text(), /chưa chạy/)
})

test('app chỉ nghe IPv6 (::1) vẫn chuyển được', async (t) => {
  const app = http.createServer((req, res) => res.end('v6'))
  try { await new Promise((ok, fail) => { app.once('error', fail); app.listen(0, '::1', ok) }) } catch { return t.skip('máy không có IPv6') }
  const cong = app.address().port
  const { pickHost } = await import('./xem-xa.mjs')
  assert.equal(await pickHost(cong), '::1')
  const proxy = await startProxy(cong, { host: '::1' })
  t.after(() => { proxy.closeAllConnections(); proxy.close(); app.closeAllConnections(); app.close() })
  assert.equal(await (await fetch(`http://127.0.0.1:${proxy.address().port}/`)).text(), 'v6')
})

test('tsFromStatus: chỉ dùng Tailscale khi đang chạy và có chứng chỉ HTTPS', async () => {
  const { tsFromStatus } = await import('./xem-xa.mjs')
  assert.equal(tsFromStatus({ BackendState: 'Running', Self: { Online: true }, CertDomains: ['pc.t.ts.net'] }), 'pc.t.ts.net')
  assert.equal(tsFromStatus({ BackendState: 'Stopped', Self: { Online: true }, CertDomains: ['pc.t.ts.net'] }), null)
  assert.equal(tsFromStatus({ BackendState: 'Running', Self: { Online: true } }), null)
  assert.equal(tsFromStatus({ BackendState: 'Running', Self: { Online: false }, CertDomains: ['x'] }), null)
  assert.equal(tsFromStatus(null), null)
})

test('tsPortFor: cổng app + 10000, né cổng đã có trong tailscale serve', async () => {
  const { tsPortFor } = await import('./xem-xa.mjs')
  assert.equal(tsPortFor(5173, { TCP: { 443: {} } }), 15173)
  assert.equal(tsPortFor(5173, { TCP: { 15173: {} } }), 15174)
  assert.equal(tsPortFor(60000, null), 50000)
})

test('out: link chính là Tailscale, Cloudflare làm dự phòng, ghi lý do khi thiếu', async () => {
  const { out } = await import('./xem-xa.mjs')
  const both = out({ cong: 5173, het: 'h', ts: 'https://pc.t.ts.net:15173', tsSan: true, url: 'https://a.trycloudflare.com', san: true, cfTry: true })
  assert.deepEqual(both, { xem: 'https://pc.t.ts.net:15173/__xem', ts: 'https://pc.t.ts.net:15173/__xem', cf: 'https://a.trycloudflare.com/__xem', cong: 5173, het: 'h' })
  const cfOnly = out({ cong: 1, het: 'h', tsLoi: 'Tailscale chưa chạy', url: 'https://a.trycloudflare.com', san: true, cfTry: true })
  assert.equal(cfOnly.xem, 'https://a.trycloudflare.com/__xem')
  assert.equal(cfOnly.ts, null)
  assert.match(cfOnly.loi, /Tailscale/)
  const tsOnly = out({ cong: 1, het: 'h', ts: 'https://pc.t.ts.net:10001', tsSan: true, cfTry: false })
  assert.equal(tsOnly.cf, null)
  assert.equal(tsOnly.loi, undefined)
})

test('nhac: hỏi duyệt giao diện chưa có link ⇒ chặn một lần; có link, câu khác, đã nhắc ⇒ im lặng', async () => {
  const { nhac, hoiDuyetUi } = await import('./xem-xa.mjs')
  const none = { coLinkMo: () => false, daNhac: () => false }
  const ask = (question) => ({ hook_event_name: 'PreToolUse', tool_name: 'AskUserQuestion', tool_input: { questions: [{ question }] } })
  const deny = nhac(ask('Giao diện đã ổn chưa?'), none)
  assert.equal(deny.hookSpecificOutput.permissionDecision, 'deny')
  assert.match(deny.hookSpecificOutput.permissionDecisionReason, /xem-xa\.mjs mo/)
  assert.equal(nhac(ask('Chọn bản xem thử nào'), none).hookSpecificOutput.permissionDecision, 'deny') // câu hỏi trong hộp hỏi thiếu dấu ? vẫn tính
  assert.equal(nhac(ask('Bấm Lưu lúc mất mạng thì nên báo gì?'), none), null)
  assert.equal(nhac(ask('Giao diện đã ổn chưa?'), { ...none, coLinkMo: () => true }), null)
  assert.equal(nhac(ask('Giao diện đã ổn chưa?'), { ...none, daNhac: () => true }), null)
  const stop = (m, extra = {}) => ({ hook_event_name: 'Stop', last_assistant_message: m, ...extra })
  assert.equal(nhac(stop('Đã dựng xong. Giao diện đã ổn chưa?'), none).decision, 'block')
  assert.equal(nhac(stop('Giao diện đã ổn chưa? Mở: https://pc.t.ts.net:15173/__xem'), none), null)
  assert.equal(nhac(stop('Đã sửa giao diện nút Lưu. Còn gì cần bạn làm: không.'), none), null) // báo cáo, không phải câu hỏi
  assert.equal(nhac(stop('Giao diện đã ổn chưa?', { stop_hook_active: true }), none), null)
  assert.equal(nhac({ hook_event_name: 'PostToolUse' }, none), null)
  assert.equal(hoiDuyetUi('Bố cục này được chưa?\nOk.'), true)
})

test('hoiDuyetUi: kể lại câu hỏi trong ngoặc kép hay dấu code không tính là đang hỏi', async () => {
  const { hoiDuyetUi } = await import('./xem-xa.mjs')
  assert.equal(hoiDuyetUi('- Nếu AI hỏi "giao diện đã ổn chưa?" (trong hộp hỏi) mà quên tạo link, máy sẽ chặn.\nBạn muốn tôi làm thêm không?'), false)
  assert.equal(hoiDuyetUi('Hook nhắc khi gặp `giao diện đã ổn chưa?` ở câu cuối.'), false)
  assert.equal(hoiDuyetUi('Mở: https://x.ts.net\nGiao diện đã ổn chưa?'), true)
})

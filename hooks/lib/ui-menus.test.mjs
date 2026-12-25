// Test cho lib/ui-menus.mjs: node --test hooks/lib/ui-menus.test.mjs
// Phần đầu: trang giả, kiểm thứ tự thao tác. Phần sau: trình duyệt THẬT + HTML thật; kit không cài Playwright nên cần chỉ một dự án có sẵn:
//   KIT_PLAYWRIGHT_DIR=<dự án có playwright> node --test hooks/lib/ui-menus.test.mjs     (không đặt ⇒ bỏ qua, nói rõ)
import { after, before, describe, test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { stripTypeScriptTypes } from 'node:module'
import { MENU_LIMIT, probeMenus } from './ui-menus.mjs'
import { audit } from './ui-rules.mjs'
import { loadPlaywright } from '../ui-check.mjs'

// ---------- trang giả: mỗi menu khai cách nào đóng được nó ----------
function fakePage(menus, { outside = true, throwsAt = -1 } = {}) {
  const log = []
  let open = -1
  let focused = false
  const does = (i, way) => menus[i].closes.includes(way)
  return {
    log,
    url: () => 'http://trang/',
    async evaluate(script) {
      const m = /^window\.__uiMenus\.(\w+)\((\d*)\)$/.exec(script)
      if (!m) { open = -1; return undefined }
      const [, name, at] = m
      const i = Number(at)
      if (name === 'list') return menus.map(({ label, sure = true, shell = '' }) => ({ label, hint: `<${label}>`, sure, shell }))
      if (name === 'note' && i === throwsAt) throw new Error('Execution context was destroyed')
      if (name === 'aim') { focused = false; return menus[i].covered ? null : { x: i, y: 0 } }
      if (name === 'poke') { open = i; return undefined }
      if (name === 'isOpen') return open === i
      if (name === 'settle') return menus[i].inline ? null : { sure: menus[i].sure ?? true }
      if (name === 'note') return undefined
      if (name === 'fold') { open = -1; return undefined }
      return outside ? { x: open, y: 99 } : null
    },
    mouse: {
      async move() {},
      async click(x, y) {
        log.push(y === 99 ? 'ngoài' : 'nút')
        if (y !== 99) { open = x; focused = true; return }
        if (does(open, 'press') || (does(open, 'blur') && focused)) open = -1
      },
    },
    keyboard: { async press(key) { log.push(key); if (open >= 0 && does(open, 'esc')) open = -1 } },
  }
}
const good = (label) => ({ label, closes: ['press', 'esc'] })

describe('probeMenus — trang giả', () => {
  test('menu đóng đủ cách ⇒ cả ba đều true, không mở lại màn', async () => {
    let resets = 0
    const r = await probeMenus(fakePage([good('Tệp')]), { reset: async () => { resets++ } })
    assert.deepEqual(r, { menus: [{ label: 'Tệp', hint: '<Tệp>', sure: true, outside: true, esc: true, unfocused: true }], untested: [] })
    assert.equal(resets, 0)
  })
  test('kẹt khi bấm ra ngoài ⇒ outside false, mở lại màn rồi thử tiếp Esc; không báo trùng bằng unfocused', async () => {
    let resets = 0
    const { menus } = await probeMenus(fakePage([{ label: 'EN', closes: ['esc'] }]), { reset: async () => { resets++ } })
    assert.deepEqual([menus[0].outside, menus[0].esc, menus[0].unfocused], [false, true, null])
    assert.equal(resets, 1)
  })
  test('đóng nhờ mất focus: bấm thường thì đạt, mở mà nút không được focus (Safari) thì kẹt', async () => {
    const { menus } = await probeMenus(fakePage([{ label: 'Xuất', closes: ['blur', 'esc'] }]))
    assert.deepEqual([menus[0].outside, menus[0].esc, menus[0].unfocused], [true, true, false])
  })
  test('mục gập trong trang và nút bị che không phải menu ⇒ không có kết quả, không bấm ra ngoài', async () => {
    const page = fakePage([{ label: 'Hỏi đáp', inline: true, closes: [] }, { label: 'Khuất', covered: true, closes: [] }])
    assert.deepEqual(await probeMenus(page), { menus: [], untested: ['Khuất'] })
    assert.ok(!page.log.includes('ngoài'))
  })
  test('không còn chỗ trống để bấm ⇒ null, không kết luận là lỗi', async () => {
    const { menus } = await probeMenus(fakePage([good('Kín màn')], { outside: false }))
    assert.equal(menus[0].outside, null)
    assert.equal(menus[0].esc, true)
    assert.deepEqual(audit({ menus }), [])
  })
  test('quá giới hạn ⇒ báo số menu chưa thử', async () => {
    const r = await probeMenus(fakePage([good('A'), good('B'), good('C')]), { limit: 2 })
    assert.equal(r.menus.length, 2)
    assert.deepEqual(r.untested, ['C'])
    assert.ok(MENU_LIMIT >= 10)
  })
  test('hết giờ ⇒ dừng, nêu tên menu chưa thử', async () => {
    assert.deepEqual(await probeMenus(fakePage([good('A'), good('B')]), { deadline: Date.now() - 1 }), { menus: [], untested: ['A', 'B'] })
  })
  test('một menu làm trang chuyển đi ⇒ giữ lỗi đã tìm được, thử tiếp menu sau, nêu tên menu hỏng', async () => {
    const r = await probeMenus(fakePage([{ label: 'EN', closes: ['esc'] }, good('Sang trang'), good('Tệp')], { throwsAt: 1 }))
    assert.deepEqual(r.menus.map((m) => [m.label, m.outside]), [['EN', false], ['Tệp', true]])
    assert.deepEqual(r.untested, ['Sang trang'])
  })
  test('menu ở khung chung đã thử ở màn trước thì thôi; menu riêng của màn vẫn thử', async () => {
    const seen = new Set()
    const page = () => fakePage([{ ...good('Tiếng'), shell: 'HEADER|x' }, good('Lọc')])
    assert.deepEqual((await probeMenus(page(), { seen })).menus.map((m) => m.label), ['Tiếng', 'Lọc'])
    assert.deepEqual((await probeMenus(page(), { seen })).menus.map((m) => m.label), ['Lọc'])
  })
  test('menu khung chung bị lớp chào che ở màn đầu ⇒ nêu tên một lần, màn sau vẫn thử và bắt được lỗi', async () => {
    const seen = new Set()
    const en = (o) => fakePage([{ label: 'EN', closes: [], shell: 'HEADER|x', ...o }])
    assert.deepEqual(await probeMenus(en({ covered: true }), { seen }), { menus: [], untested: ['EN'] })
    assert.deepEqual(await probeMenus(en({ covered: true }), { seen }), { menus: [], untested: [] })
    assert.equal((await probeMenus(en(), { seen })).menus[0].outside, false)
    assert.deepEqual(await probeMenus(en(), { seen }), { menus: [], untested: [] })
  })
  test('chưa chắc là menu (chỉ có aria-expanded) ⇒ chỉ cảnh báo, chỉ cách khai khung giữ mở', async () => {
    const { menus } = await probeMenus(fakePage([{ label: 'Trợ giúp', sure: false, closes: [] }]))
    const [f] = audit({ menus })
    assert.equal(f.severity, 'warn')
    assert.match(f.fix, /data-keep-open/)
  })
})

// ---------- trình duyệt thật ----------
const pw = process.env.KIT_PLAYWRIGHT_DIR ? loadPlaywright(process.env.KIT_PLAYWRIGHT_DIR) : null
const HTML = `<!doctype html><meta charset="utf-8"><style>
  body{margin:0;font:16px sans-serif;min-height:1600px} .w{position:relative;display:inline-block;margin:12px}
  .pop{position:absolute;top:100%;left:0;background:#fff;border:1px solid;padding:8px;width:140px;z-index:9} [hidden]{display:none}
  .fade{opacity:0;pointer-events:none;transition:opacity .15s} .fade.on{opacity:1;pointer-events:auto}
  .tip{position:absolute;top:-20px;left:0;width:90px;opacity:0;transition:opacity .1s} .tipw:hover .tip{opacity:1}
  .drawer{position:fixed;inset:0 auto 0 0;width:200px;background:#eee}</style>
<details class="w lang"><summary>EN</summary><div class="pop"><a href="#a">Tiếng Việt</a></div></details>
<details class="w fixed-lang"><summary>VI</summary><div class="pop"><a href="#a">English</a></div></details>
<details class="faq"><summary>Có mất tiền không?</summary><p>Không.</p></details>
<div class="w"><button id="good" aria-haspopup="menu" aria-expanded="false">Tệp</button><div class="pop" role="menu" hidden><button role="menuitem">Mở</button></div></div>
<div class="w"><button id="blur" aria-expanded="false">Xuất</button><div class="pop" hidden><button>TXT</button></div></div>
<div class="w"><button id="noesc" aria-expanded="false">Lọc</button><div class="pop" hidden>Đang mở</div></div>
<div class="w"><button id="far" aria-haspopup="listbox" aria-expanded="false">Màu</button></div>
<div class="w"><button popovertarget="native" aria-haspopup="menu" class="nat">Thêm</button></div><div popover id="native">Có sẵn</div>
<div class="w"><button id="acc" aria-expanded="false">Chi tiết</button><p hidden>Nằm trong trang</p></div>
<div class="w"><button id="nav" aria-expanded="false" aria-controls="side">Trình đơn</button></div><div class="drawer" id="side" hidden>Ngăn kéo</div>
<div class="w"><button aria-haspopup="dialog" aria-expanded="false" id="dlg">Hộp thoại</button></div>
<div class="w"><button id="fade" aria-expanded="false" aria-haspopup="menu" aria-controls="fadem">Mờ dần</button><div class="pop fade"><div role="menu" id="fadem">Mục</div></div></div>
<div class="w tipw"><button id="tipb" aria-expanded="false">Có chú thích</button><span class="tip">Chú thích</span><p hidden>Nằm trong trang</p></div>
<div class="w"><button id="chat" aria-expanded="false">Trợ giúp</button><div class="pop" hidden>Chat</div></div>
<div class="w"><button id="filter" aria-expanded="false">Bộ lọc</button><div class="pop" hidden>Loại <ul role="listbox" hidden><li>A</li></ul><ul role="listbox" style="height:12px;overflow:hidden"><li>B</li></ul><p>Ngày</p><p>Giá</p></div></div>
<div class="w"><button id="note" aria-expanded="false">Ghi chú</button><div class="pop" data-keep-open hidden>Ghi</div></div>
<div class="w"><button id="go" aria-expanded="false" aria-haspopup="menu">Sang trang</button></div>
<div id="portal"></div>
<p>${'Chữ thường. '.repeat(80)}</p>
<script>
  const $ = (id) => document.getElementById(id)
  const bind = (b, panel, { press, esc, blur } = {}) => {
    const set = (on) => { panel.hidden = !on; b.setAttribute('aria-expanded', on) }
    b.addEventListener('click', () => set(panel.hidden))
    if (press) document.addEventListener('pointerdown', (e) => { if (!b.contains(e.target) && !panel.contains(e.target)) set(false) }, true)
    if (esc) document.addEventListener('keydown', (e) => e.key === 'Escape' && set(false))
    if (blur) b.addEventListener('blur', () => setTimeout(() => set(false), 150))
  }
  bind($('good'), $('good').nextElementSibling, { press: 1, esc: 1 })
  bind($('blur'), $('blur').nextElementSibling, { blur: 1, esc: 1 })
  bind($('noesc'), $('noesc').nextElementSibling, { press: 1 })
  bind($('acc'), $('acc').nextElementSibling)
  bind($('nav'), $('side'))
  const fade = document.querySelector('.fade'), fb = $('fade')
  const setFade = (on) => { fade.classList.toggle('on', on); fb.setAttribute('aria-expanded', on) }
  fb.addEventListener('click', () => setFade(!fade.classList.contains('on')))
  document.addEventListener('pointerdown', (e) => { if (!fb.contains(e.target) && !fade.contains(e.target)) setFade(false) }, true)
  document.addEventListener('keydown', (e) => e.key === 'Escape' && setFade(false))
  bind($('tipb'), $('tipb').parentElement.querySelector('p'))
  bind($('chat'), $('chat').nextElementSibling)
  bind($('filter'), $('filter').nextElementSibling)
  bind($('note'), $('note').nextElementSibling)
  $('go').addEventListener('click', () => { location.href = '/khac' })
  // Danh sách vẽ ở cuối trang (portal) như Radix / Base UI
  const list = Object.assign(document.createElement('div'), { className: 'pop', hidden: true, textContent: 'Xanh' })
  list.setAttribute('role', 'listbox'); $('portal').append(list); bind($('far'), list, { press: 1, esc: 1 })
  const d = document.querySelector('.fixed-lang')
  document.addEventListener('pointerdown', (e) => { if (!d.contains(e.target)) d.open = false }, true)
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') d.open = false })
</script>`

describe('probeMenus — trình duyệt thật', { concurrency: true, skip: pw ? false : 'chưa đặt KIT_PLAYWRIGHT_DIR (thư mục một dự án có Playwright)' }, () => {
  let browser
  before(async () => { browser = await pw.chromium.launch() })
  after(async () => { await browser?.close() })
  for (const width of [1280, 390]) {
    test(`khổ ${width}: bắt đúng menu kẹt, không báo oan menu tốt, mục gập, tooltip, ngăn kéo, hộp thoại`, async () => {
      const page = await browser.newPage({ viewport: { width, height: 800 } })
      await page.route('**/*', (route) => route.fulfill({ contentType: 'text/html', body: HTML }))
      const reset = () => page.goto('http://trang-mau.test/')
      await reset()
      const { menus, untested } = await probeMenus(page, { reset, limit: 20 })
      const by = Object.fromEntries(menus.map((m) => [m.label, [m.outside, m.esc, m.unfocused]]))
      const fine = [true, true, true]
      assert.deepEqual(by, {
        EN: [false, false, null], // <details> trần làm menu: lỗi đã gặp thật
        VI: fine,
        Tệp: fine,
        Xuất: [true, true, false], // đóng nhờ onBlur: chỉ kẹt trên Safari
        Lọc: [true, false, true],
        Màu: fine, // vẽ ở cuối trang
        Thêm: fine, // popover của trình duyệt
        'Mờ dần': fine, // đóng bằng opacity 0 ở lớp bọc
        'Trợ giúp': [false, false, null], // khung chat không khai giữ mở: chỉ nhắc
        'Bộ lọc': [false, false, null], // khung có ô chọn bên trong: vẫn chỉ nhắc
      }) // không có: mục gập, mục gập có tooltip, ngăn kéo, hộp thoại, khung data-keep-open
      assert.deepEqual(untested.filter((x) => x !== 'Sang trang'), [])
      const found = audit({ menus }).map((f) => [/"([^"]+)"/.exec(f.msg)[1], f.severity])
      assert.deepEqual(found, [['EN', 'error'], ['Xuất', 'warn'], ['Lọc', 'warn'], ['Trợ giúp', 'warn'], ['Bộ lọc', 'warn']])
      await page.close()
    })
  }

  test('mẫu assets/menu.ts: đóng khi ra ngoài và Esc, mỗi lần Esc một lớp, kể cả khi khung ngoài nghe Esc trước', async () => {
    const code = stripTypeScriptTypes(fs.readFileSync(new URL('../../skills/flow-ui-design/assets/menu.ts', import.meta.url), 'utf8')).replaceAll('export function', 'function')
    const page = await browser.newPage({ viewport: { width: 900, height: 600 } })
    await page.setContent(`<style>.pop{position:absolute;background:#fff;width:200px;height:120px} details details .pop{left:210px}</style>
      <p>Chữ thường</p><details id="a"><summary>Cha</summary><div class="pop"><details id="b"><summary>Con</summary><div class="pop"><a href="#x">Mục</a></div></details></div></details>`)
    await page.addScriptTag({ content: `window.back = 0
      // Màn bên dưới nghe Esc để quay lại, đăng ký từ trước
      window.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !e.defaultPrevented) window.back++ })
      ${code}
      dropMenu(document.querySelector('#a')); dropMenu(document.querySelector('#b'))` })
    const state = () => page.evaluate(() => [a.open, b.open, window.back, document.activeElement.textContent])
    const openBoth = async () => { await page.click('#a > summary'); await page.click('#b > summary'); await page.waitForTimeout(60) }
    const esc = async () => { await page.keyboard.press('Escape'); await page.waitForTimeout(60) }
    await openBoth()
    await esc()
    assert.deepEqual(await state(), [true, false, 0, 'Con'])
    await esc()
    assert.deepEqual(await state(), [false, false, 0, 'Cha'])
    await esc()
    assert.equal((await state())[2], 1, 'hết lớp nổi thì Esc mới tới màn bên dưới')
    await openBoth()
    await page.mouse.click(800, 500)
    await page.waitForTimeout(60)
    assert.deepEqual((await state()).slice(0, 2), [false, false])
    await page.close()
  })
})

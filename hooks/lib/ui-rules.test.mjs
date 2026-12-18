// Test cho lib/ui-rules.mjs: node --test hooks/lib/ui-rules.test.mjs
// Kit không cài Playwright ⇒ audit kiểm bằng snapshot giả; collectScript chạy trong vm với DOM giả tối thiểu (đủ các API nó dùng).
import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import vm from 'node:vm'
import { RULES, audit, collectScript, countKeys, fold, keyOf, overBaseline } from './ui-rules.mjs'

// ---------- snapshot giả ----------
const btn = (o = {}) => ({ text: '', name: '', iconOnly: false, primary: false, inDialog: false, dialogButtons: 0, inToolbar: false, title: '', ...o })
const labeled = (text, o = {}) => btn({ text, name: text, ...o })
const icon = (name, o = {}) => btn({ text: '', name, iconOnly: true, ...o })
const snap = (buttons, extra = {}) => ({ route: '/', viewport: 1280, dialogsOnLoad: 0, buttons, ...extra })
const rules = (findings) => findings.map((f) => f.rule)
const errors = (findings) => findings.filter((f) => f.severity === 'error')

describe('audit — từng luật', () => {
  test('trang sạch: nút có chữ 1–3 chữ, một nút chính ⇒ không có phát hiện', () => {
    assert.deepEqual(audit(snap([labeled('Lưu', { primary: true }), labeled('Huỷ đơn'), icon('Tìm kiếm')])), [])
  })

  test('kịch bản research §6: 5 lỗi bắt đủ (2 icon-only, "OK", 2 nút chính, nhãn 6 chữ)', () => {
    const f = audit(snap([
      icon('Xoá'), icon('Cài đặt'), labeled('OK'),
      labeled('Lưu', { primary: true }), labeled('Gửi đi', { primary: true }),
      labeled('Bấm vào đây để lưu lại ngay'),
    ]))
    assert.deepEqual(rules(f).sort(), ['icon-only', 'icon-only', 'long-label', 'primary-many', 'primary-many', 'vague-label'])
    assert.equal(errors(f).length, 5)
    assert.equal(f.find((x) => x.rule === 'long-label').severity, 'warn')
  })

  test('mỗi phát hiện có đủ rule/key/msg/fix/severity, msg và fix là câu đời thường', () => {
    for (const x of audit(snap([icon('Xoá'), labeled('OK'), labeled('Đây là nhãn rất dài'), btn(), labeled('A', { primary: true }), labeled('B', { primary: true })], { dialogsOnLoad: 1 }))) {
      assert.deepEqual(Object.keys(x).sort(), ['fix', 'key', 'msg', 'rule', 'severity'])
      assert.ok(RULES.includes(x.rule), x.rule)
      assert.ok(x.msg.length > 15 && x.fix.length > 15, x.rule)
      assert.match(x.severity, /^(error|warn)$/)
    }
  })

  describe('icon-only', () => {
    test('nút chỉ hình ngoài danh sách trắng ⇒ lỗi chặn, nêu tên nút', () => {
      const [f] = audit(snap([icon('Xoá')]))
      assert.equal(f.rule, 'icon-only')
      assert.equal(f.severity, 'error')
      assert.match(f.msg, /"Xoá"/)
    })
    test('nhà · in · tìm kiếm · đóng (X) (không phân biệt hoa/thường/dấu, tiếng Anh cũng được) để hình trơn', () => {
      for (const n of ['Trang chủ', 'trang chu', 'Home', 'In', 'Print', 'Tìm kiếm', 'TIM KIEM', 'Search', 'Tìm', 'Đóng', 'đóng', 'Close', 'CLOSE']) {
        assert.deepEqual(audit(snap([icon(n)])), [], n)
      }
      assert.deepEqual(audit(snap([labeled('×', { name: 'Đóng' })])), [], 'nút "×" có tên Đóng')
    })
    test('whitelistIcons của dự án mở rộng danh sách trắng', () => {
      assert.equal(audit(snap([icon('Chia sẻ')])).length, 1)
      assert.deepEqual(audit(snap([icon('Chia sẻ')]), { whitelistIcons: ['chia sẻ'] }), [])
    })
    test('thanh công cụ có title ⇒ được; thanh công cụ không title, hoặc title nằm ngoài thanh ⇒ vẫn lỗi', () => {
      assert.deepEqual(audit(snap([icon('Đậm', { inToolbar: true, title: 'Đậm' })])), [])
      assert.equal(rules(audit(snap([icon('Đậm', { inToolbar: true })]))).join(), 'icon-only')
      assert.equal(rules(audit(snap([icon('Đậm', { title: 'Đậm' })]))).join(), 'icon-only')
    })
    test('ký hiệu trơn ("×", "+") chữ hiện ra không phải chữ ⇒ tính là chỉ hình', () => {
      assert.equal(rules(audit(snap([labeled('×')]))).join(), 'icon-only')
      assert.equal(rules(audit(snap([labeled('+')]))).join(), 'icon-only')
    })
  })

  describe('no-name', () => {
    test('nút không chữ và không tên đọc được ⇒ no-name, KHÔNG báo thêm icon-only (một lỗi một lần)', () => {
      const f = audit(snap([btn({ iconOnly: true })]))
      assert.deepEqual(rules(f), ['no-name'])
      assert.equal(f[0].severity, 'error')
    })
    test('thanh công cụ có title vẫn cần có tên (no-name không được miễn)', () => {
      assert.deepEqual(rules(audit(snap([btn({ iconOnly: true, inToolbar: true })]))), ['no-name'])
    })
    test('nút không tên mang theo gợi ý vị trí (hint) để tìm ra nút nào; khoá không đổi theo hint (mốc cũ vẫn khớp)', () => {
      const f = audit(snap([btn({ iconOnly: true, hint: '<button.size-9> có icon lucide-plus, trong header.pages-head' })]))
      assert.equal(f[0].hint, '<button.size-9> có icon lucide-plus, trong header.pages-head')
      assert.equal(f[0].key, audit(snap([btn({ iconOnly: true })]))[0].key)
      assert.equal('hint' in audit(snap([btn({ iconOnly: true })]))[0], false, 'không có hint ⇒ không thêm khoá hint')
    })
    test('overBaseline gom hint của các nút cùng khoá (tối đa 3, không trùng) vào lỗi đại diện', () => {
      const hints = ['<button.a>', '<button.b>', '<button.a>', '<button.c>', '<button.d>']
      const r = overBaseline(audit(snap(hints.map((hint) => btn({ iconOnly: true, hint })))), null)
      assert.equal(r.blocking.length, 1)
      assert.equal(r.blocking[0].count, 5)
      assert.deepEqual(r.blocking[0].hints, ['<button.a>', '<button.b>', '<button.c>'])
    })
  })

  describe('vague-label', () => {
    test('OK/Yes/No/Submit/Có/Không/Xác nhận/Đồng ý (mọi kiểu hoa/dấu/dấu câu cuối) ⇒ lỗi chặn', () => {
      for (const t of ['OK', 'ok', 'Yes', 'No', 'Submit', 'Có', 'CÓ', 'Không', 'Xác nhận', 'xác nhận', 'Đồng ý', 'OK!', 'Yes.', 'Xác nhận…']) {
        const f = audit(snap([labeled(t)]))
        assert.deepEqual(rules(f), ['vague-label'], t)
        assert.equal(f[0].severity, 'error')
      }
    })
    test('nhãn có động từ + đối tượng không bị bắt ("Xác nhận đơn", "Gửi đơn", "Giữ lại")', () => {
      assert.deepEqual(audit(snap([labeled('Xác nhận đơn'), labeled('Gửi đơn'), labeled('Giữ lại')])), [])
    })
    test('hộp thoại thuần thông tin chỉ MỘT nút "OK" ⇒ được; hộp thoại hai nút "Có"/"Không" ⇒ vẫn bị bắt; ngoài hộp thoại ⇒ bị bắt', () => {
      assert.deepEqual(audit(snap([labeled('OK', { inDialog: true, dialogButtons: 1 })])), [])
      const two = audit(snap([labeled('Có', { inDialog: true, dialogButtons: 2 }), labeled('Không', { inDialog: true, dialogButtons: 2 })]))
      assert.deepEqual(rules(two), ['vague-label', 'vague-label'])
      assert.deepEqual(rules(audit(snap([labeled('OK', { dialogButtons: 1 })]))), ['vague-label'])
    })
  })

  describe('long-label', () => {
    test('3 chữ ổn; 4 chữ trở lên ⇒ chỉ cảnh báo (severity warn)', () => {
      assert.deepEqual(audit(snap([labeled('Thêm đơn mới')])), [])
      const f = audit(snap([labeled('Thêm một đơn mới')]))
      assert.deepEqual(rules(f), ['long-label'])
      assert.equal(f[0].severity, 'warn')
    })
    test('nhãn dài gồm khoảng trắng thừa/xuống dòng vẫn đếm đúng số chữ', () => {
      assert.deepEqual(audit(snap([labeled('  Thêm \n đơn   mới ')])), [])
    })
  })

  describe('primary-many', () => {
    test('0 hoặc 1 nút chính ⇒ ổn; từ 2 ⇒ mỗi nút chính một lỗi chặn', () => {
      assert.deepEqual(audit(snap([labeled('Lưu')])), [])
      assert.deepEqual(audit(snap([labeled('Lưu', { primary: true })])), [])
      const f = audit(snap([labeled('Lưu', { primary: true }), labeled('Thêm', { primary: true }), labeled('Xoá đơn', { primary: true })]))
      assert.deepEqual(rules(f), ['primary-many', 'primary-many', 'primary-many'])
      assert.match(f[0].msg, /3 nút/)
    })
    test('nút chính trong hộp thoại đếm riêng với nút chính ngoài hộp thoại', () => {
      assert.deepEqual(audit(snap([labeled('Lưu', { primary: true }), labeled('Xoá đơn', { primary: true, inDialog: true, dialogButtons: 2 })])), [])
    })
  })

  describe('dialog-on-load', () => {
    test('có hộp thoại lúc mở ⇒ lỗi chặn, mỗi hộp một lỗi', () => {
      assert.deepEqual(rules(audit(snap([], { dialogsOnLoad: 2 }))), ['dialog-on-load', 'dialog-on-load'])
      assert.deepEqual(audit(snap([], { dialogsOnLoad: 0 })), [])
    })
  })

  test('snapshot rỗng/hỏng không ném', () => {
    assert.deepEqual(audit({}), [])
    assert.deepEqual(audit(null), [])
    assert.deepEqual(audit({ buttons: 'x' }), [])
  })
})

describe('khoá và so mốc', () => {
  test('key = route|khổ|luật|nhãn (nhãn gọn, chữ thường, không chứa dấu |)', () => {
    assert.equal(keyOf('/don-hang', 390, 'icon-only', '  Xoá  '), '/don-hang|390|icon-only|xoá')
    assert.equal(keyOf('/a|b', 1280, 'vague-label', 'A | B'), '/a/b|1280|vague-label|a / b')
    const [f] = audit(snap([icon('Xoá')], { route: '/don-hang', viewport: 390 }))
    assert.equal(f.key, '/don-hang|390|icon-only|xoá')
  })

  test('opts.route / opts.viewport thắng giá trị trong snapshot', () => {
    const [f] = audit(snap([icon('Xoá')]), { route: '/x?e=1', viewport: 390 })
    assert.equal(f.key, '/x?e=1|390|icon-only|xoá')
  })

  test('countKeys đếm số lần mỗi khoá (chỉ lỗi chặn), khoá sắp xếp ổn định', () => {
    const f = audit(snap([icon('Xoá'), icon('Xoá'), icon('Sửa'), labeled('Thêm một đơn mới')]))
    assert.deepEqual(countKeys(f), { '/|1280|icon-only|sửa': 1, '/|1280|icon-only|xoá': 2 })
    assert.deepEqual(Object.keys(countKeys(f, 'warn')), ['/|1280|long-label|thêm một đơn mới'])
  })

  describe('overBaseline (app cũ: chỉ đỏ khi số lỗi của một khoá VƯỢT số đã chốt)', () => {
    const base = countKeys(audit(snap([icon('Xoá'), labeled('OK')])))

    test('không có mốc ⇒ mọi lỗi chặn đều chặn; cảnh báo không bao giờ chặn', () => {
      const r = overBaseline(audit(snap([icon('Xoá'), labeled('Thêm một đơn mới')])), null)
      assert.equal(r.blocking.length, 1)
      assert.equal(r.inBaseline, 0)
    })
    test('đúng bằng mốc ⇒ không chặn, đếm vào "đã chốt"', () => {
      const r = overBaseline(audit(snap([icon('Xoá'), labeled('OK')])), base)
      assert.deepEqual(r.blocking, [])
      assert.equal(r.inBaseline, 2)
    })
    test('ít hơn mốc (đã sửa bớt) ⇒ không chặn', () => {
      assert.deepEqual(overBaseline(audit(snap([icon('Xoá')])), base).blocking, [])
    })
    test('THÊM một nút lỗi CÙNG route/khổ/luật/nhãn ⇒ vượt mốc ⇒ chặn, nói thêm bao nhiêu', () => {
      const r = overBaseline(audit(snap([icon('Xoá'), icon('Xoá'), labeled('OK')])), base)
      assert.equal(r.blocking.length, 1)
      assert.equal(r.blocking[0].rule, 'icon-only')
      assert.equal(r.blocking[0].count, 2)
      assert.equal(r.blocking[0].allowed, 1)
      assert.equal(r.blocking[0].extra, 1)
      assert.equal(r.inBaseline, 2)
    })
    test('lỗi khác nhãn / khác khổ / khác route ⇒ khoá mới ⇒ chặn', () => {
      assert.equal(overBaseline(audit(snap([icon('Xoá'), icon('Sửa'), labeled('OK')])), base).blocking.length, 1)
      assert.equal(overBaseline(audit(snap([icon('Xoá'), labeled('OK')]), { viewport: 390 }), base).blocking.length, 2)
      assert.equal(overBaseline(audit(snap([icon('Xoá'), labeled('OK')], { route: '/khac' })), base).blocking.length, 2)
    })
    test('số trong mốc hỏng (âm, chữ, thiếu) coi như 0 ⇒ không nới luật', () => {
      const f = audit(snap([icon('Xoá')]))
      for (const bad of [-3, 'abc', null, undefined, NaN]) assert.equal(overBaseline(f, { [f[0].key]: bad }).blocking.length, 1, String(bad))
    })
  })
})

describe('fold', () => {
  test('bỏ dấu, đ→d, hạ chữ thường, gọn khoảng trắng', () => {
    assert.equal(fold('  Đồng   Ý '), 'dong y')
    assert.equal(fold('Tìm KIẾM'), 'tim kiem')
    assert.equal(fold(null), '')
  })
})

// ---------- collectScript trong vm với DOM giả ----------
const rect = (w = 80, h = 30, l = 10, t = 10) => ({ width: w, height: h, left: l, top: t, right: l + w, bottom: t + h })
const HIDDEN = rect(0, 0, 0, 0)
const SR_ONLY = rect(1, 1, 0, 0)

function node(tag, attrs = {}, children = [], { box = rect(), style = {} } = {}) {
  const n = {
    nodeType: 1, tagName: tag.toUpperCase(), attrs, childNodes: children, parentElement: null, style,
    getAttribute: (k) => (k in attrs ? String(attrs[k]) : null),
    getBoundingClientRect: () => box,
    get textContent() { return children.map((c) => c.textContent).join('') },
  }
  for (const c of children) c.parentElement = n
  return n
}
const tx = (s) => ({ nodeType: 3, textContent: s, parentElement: null })

function fakeWindow(body, { width = 1280, url = { pathname: '/don', search: '?a=1', hash: '#x' } } = {}) {
  const all = []
  const walk = (n) => { if (n.nodeType === 1) { all.push(n); n.childNodes.forEach(walk) } }
  walk(body)
  const matcher = (sel) => {
    const m = /^([a-z]*)(?:\[([a-z-]+)(?:="([^"]*)")?\])?$/.exec(sel)
    assert.ok(m, `selector giả chưa hỗ trợ: ${sel}`)
    const [, tag, attr, val] = m
    return (el) => (!tag || el.tagName.toLowerCase() === tag) && (!attr || (val === undefined ? el.getAttribute(attr) !== null : el.getAttribute(attr) === val))
  }
  const document = {
    querySelectorAll: (sel) => { const ms = sel.split(',').map(matcher); return all.filter((el) => ms.some((m) => m(el))) },
    getElementById: (id) => all.find((el) => el.attrs.id === id) ?? null,
  }
  return vm.createContext({ document, getComputedStyle: (el) => ({ display: 'block', visibility: 'visible', ...el.style }), innerWidth: width, location: url })
}
const collect = (body, o) => vm.runInContext(collectScript, fakeWindow(body, o))

describe('collectScript (chạy trong vm với DOM giả)', () => {
  test('là chuỗi biểu thức JS hợp lệ, tự chạy được và trả snapshot đúng dạng', () => {
    assert.equal(typeof collectScript, 'string')
    assert.doesNotThrow(() => new vm.Script(collectScript))
    const s = collect(node('body', {}, []))
    assert.deepEqual(
      { ...s, buttons: [...s.buttons], clickables: [...s.clickables], selects: [...s.selects], titlebars: [...s.titlebars], windowControls: [...s.windowControls] },
      { route: '/don?a=1#x', viewport: 1280, dialogsOnLoad: 0, buttons: [], clickables: [], selects: [], titlebars: [], windowControls: [] },
    )
  })

  test('chữ nhìn thấy / tên / icon-only / nút chính', () => {
    const body = node('body', {}, [
      node('button', { 'data-primary': '' }, [tx('Lưu')]),
      node('button', { class: 'inline-flex bg-primary px-4' }, [tx('Thêm đơn')]),
      node('button', { class: 'bg-primary', 'data-variant': 'outline' }, [tx('Huỷ đơn')]),
      node('button', { 'data-primary': 'false' }, [tx('Sửa')]),
      node('button', { 'aria-label': 'Xoá' }, [node('svg')]),
      node('button', {}, [node('svg', {}, [node('title', {}, [tx('Cài đặt')])])]),
      node('button', {}, [node('svg'), node('span', { class: 'sr-only' }, [tx('Đóng')], { box: SR_ONLY })]),
      node('button', {}, [node('svg'), node('span', { class: 'hidden md:inline' }, [tx('Lưu nháp')], { box: HIDDEN })]),
      node('input', { type: 'submit', value: 'Gửi đơn' }),
      node('a', { href: '/' }, [tx('Trang chủ')]),
      node('button', { 'aria-labelledby': 'lbl' }, [node('svg')]),
      node('span', { id: 'lbl' }, [tx('Mở menu')]),
    ])
    const b = collect(body).buttons
    const by = (i) => b[i]
    assert.equal(by(0).text, 'Lưu'); assert.equal(by(0).primary, true)
    assert.equal(by(1).primary, true, 'class bg-primary')
    assert.equal(by(2).primary, false, 'bg-primary kèm data-variant khác "default" không phải nút chính')
    assert.equal(by(3).primary, false, 'data-primary="false"')
    assert.deepEqual([by(4).text, by(4).name, by(4).iconOnly], ['', 'Xoá', true])
    assert.deepEqual([by(5).text, by(5).name, by(5).iconOnly], ['', 'Cài đặt', true], 'tên lấy từ <title> của svg')
    assert.deepEqual([by(6).text, by(6).name, by(6).iconOnly], ['', 'Đóng', true], 'chữ sr-only (1px) không phải chữ nhìn thấy nhưng vẫn là tên')
    assert.deepEqual([by(7).text, by(7).name, by(7).iconOnly], ['', '', true], 'chữ trong phần tử ẩn (khổ hẹp) không nhìn thấy, cũng không là tên')
    assert.deepEqual([by(8).text, by(8).iconOnly], ['Gửi đơn', false], 'input submit lấy value')
    assert.deepEqual([by(9).text, by(9).name], ['Trang chủ', 'Trang chủ'], 'link a[href] cũng là nút')
    assert.deepEqual([by(10).text, by(10).name], ['', 'Mở menu'], 'aria-labelledby')
    assert.equal(b.length, 11)
  })

  test('bỏ nút ẩn, nút ngoài màn hình; nút trong thanh công cụ ghi inToolbar + title', () => {
    const body = node('body', {}, [
      node('button', {}, [tx('Ẩn')], { box: HIDDEN }),
      node('button', {}, [tx('Vô hình')], { style: { visibility: 'hidden' } }),
      node('button', {}, [tx('Trượt ra ngoài')], { box: rect(80, 30, -500, 10) }),
      node('button', {}, [tx('Ngoài phải')], { box: rect(80, 30, 1400, 10) }),
      node('div', { 'data-toolbar': '' }, [node('button', { title: 'Đậm' }, [node('svg')])]),
    ])
    const b = collect(body).buttons
    assert.equal(b.length, 1)
    assert.deepEqual([b[0].inToolbar, b[0].title, b[0].name, b[0].iconOnly], [true, 'Đậm', 'Đậm', true])
  })

  test('hộp thoại: đếm hộp đang hiện, nút nằm trong hộp, số nút CÓ CHỮ (nút × không tính)', () => {
    const body = node('body', {}, [
      node('button', {}, [tx('Lưu')]),
      node('div', { role: 'dialog' }, [node('p', {}, [tx('Đã lưu xong.')]), node('button', { 'aria-label': 'Đóng' }, [node('svg')]), node('button', {}, [tx('OK')])]),
      node('div', { role: 'alertdialog' }, [node('button', {}, [tx('Xoá đơn')]), node('button', {}, [tx('Giữ lại')])]),
      node('div', { role: 'dialog' }, [node('button', {}, [tx('Không thấy')], { box: HIDDEN })], { box: HIDDEN }), // hộp thoại đóng (display:none): cả cây hộp 0×0
    ])
    const s = collect(body)
    assert.equal(s.dialogsOnLoad, 2)
    const b = Object.fromEntries(s.buttons.map((x) => [x.text || x.name, x]))
    assert.deepEqual([b['Lưu'].inDialog, b['Lưu'].dialogButtons], [false, 0])
    assert.deepEqual([b['OK'].inDialog, b['OK'].dialogButtons], [true, 1])
    assert.deepEqual([b['Đóng'].inDialog, b['Đóng'].dialogButtons], [true, 1])
    assert.deepEqual([b['Xoá đơn'].inDialog, b['Xoá đơn'].dialogButtons], [true, 2])
    assert.equal(s.buttons.some((x) => x.text === 'Không thấy'), false)
  })

  test('hint của nút: thẻ + lớp đầu, icon gần nhất (lớp lucide-…), và phần tử bao quanh có id/lớp/thẻ ngữ nghĩa', () => {
    const body = node('body', {}, [
      node('header', { class: 'pages-head flex' }, [
        node('div', {}, [
          node('button', { class: 'inline-flex size-9 rounded-md' }, [node('svg', { class: 'lucide lucide-plus size-4' })]),
        ]),
      ]),
      node('button', { id: 'x' }, []),
      node('a', { href: '/cai-dat/tai-khoan' }, [node('img', { src: '/icons/gear.svg' })]),
      node('button', { 'aria-label': 'Xoá' }, [node('svg')]),
    ])
    const b = collect(body).buttons
    assert.match(b[0].hint, /^<button\.inline-flex\.size-9>/)
    assert.match(b[0].hint, /icon lucide-plus/)
    assert.match(b[0].hint, /header\.pages-head/)
    assert.doesNotMatch(b[0].hint, /<div>|div/, 'bỏ qua phần tử bao quanh trơn (không id, không lớp)')
    assert.match(b[1].hint, /^<button#x>/)
    assert.match(b[2].hint, /^<a href="\/cai-dat\/tai-khoan">/)
    assert.match(b[2].hint, /icon .*gear\.svg/)
    assert.equal(b[3].name, 'Xoá')
    assert.ok(b.every((x) => x.hint.length <= 160), 'gợi ý ngắn')
  })

  test('snapshot thật đi qua audit: dialog 1 nút OK được miễn, icon-only/nút chính bị bắt, khổ hẹp ghi vào khoá', () => {
    const body = node('body', {}, [
      node('button', { 'data-primary': '' }, [tx('Lưu')]),
      node('button', { 'data-primary': '' }, [tx('Thêm đơn')]),
      node('button', { 'aria-label': 'Xoá' }, [node('svg')]),
      node('div', { role: 'dialog' }, [node('button', {}, [tx('OK')])]),
    ])
    const s = collect(body, { width: 390 })
    assert.equal(s.viewport, 390)
    const f = audit(s, { route: '/don' })
    assert.deepEqual(rules(f).sort(), ['dialog-on-load', 'icon-only', 'primary-many', 'primary-many'])
    assert.ok(f.every((x) => x.key.startsWith('/don|390|')))
  })
})

// ---------- luật chung: con trỏ bàn tay + ô chọn theo giao diện app ----------
describe('cursor-pointer và native-select', () => {
  const click = (cursor, o = {}) => ({ label: 'Lưu', link: false, cursor, hint: '"Lưu" <button>', ...o })
  test('chỗ bấm được có bàn tay ⇒ không lỗi; link bị đè thành auto ⇒ lỗi (trình duyệt chỉ ra bàn tay nhờ cursor: pointer của chính nó)', () => {
    assert.deepEqual(audit(snap([], { clickables: [click('pointer'), click('POINTER', { link: true })] })), [])
    assert.deepEqual(rules(audit(snap([], { clickables: [click('auto', { link: true })] }))), ['cursor-pointer'])
  })
  test('mũi tên / auto ở nút ⇒ lỗi chặn; nhiều chỗ gom một khoá (sửa một chỗ CSS nền là hết), kèm ví dụ chỗ nào', () => {
    const f = audit(snap([], { clickables: [click('default'), click('auto', { hint: '"Tab 1" <div>' }), click('text')] }))
    assert.deepEqual(rules(f), ['cursor-pointer', 'cursor-pointer', 'cursor-pointer'])
    assert.equal(new Set(f.map((x) => x.key)).size, 1)
    assert.ok(f.every((x) => x.severity === 'error' && x.hint))
    const { blocking } = overBaseline(f, null)
    assert.equal(blocking.length, 1)
    assert.equal(blocking[0].count, 3)
    assert.deepEqual(blocking[0].hints, ['"Lưu" <button>', '"Tab 1" <div>'])
  })
  test('không đọc được con trỏ (môi trường không có CSS) ⇒ bỏ qua, không báo nhầm', () => {
    assert.deepEqual(audit(snap([], { clickables: [click(null), click(undefined)] })), [])
  })
  test('ô chọn mặc định ⇒ lỗi chặn nêu tên; không tên thì kèm chỗ nào', () => {
    const f = audit(snap([], { selects: [{ label: 'Tỉnh', hint: '<select>' }, { label: '', hint: '<select.x>' }] }))
    assert.deepEqual(rules(f), ['native-select', 'native-select'])
    assert.match(f[0].msg, /"Tỉnh"/)
    assert.equal(f[0].hint, undefined)
    assert.equal(f[1].hint, '<select.x>')
    for (const x of f) assert.ok(RULES.includes(x.rule) && x.fix.length > 15)
  })
  test('collect: lấy chỗ bấm được đang bật + con trỏ; bỏ chỗ ẩn, sr-only, aria-hidden, đang tắt, ô gõ combobox; <select> vào danh sách ô chọn', () => {
    const P = { cursor: 'pointer' }
    const D = { cursor: 'default' }
    const body = node('body', {}, [
      node('button', {}, [tx('Lưu')], { style: P }),
      node('div', { role: 'tab' }, [tx('Tab 1')], { style: D }),
      node('a', { href: '/x' }, [tx('Xem')], { style: { cursor: 'auto' } }),
      node('input', { type: 'checkbox', 'aria-label': 'Chọn' }, [], { style: D }),
      node('input', { type: 'checkbox' }, [], { box: SR_ONLY, style: D }),
      node('button', { disabled: '' }, [tx('Tắt')], { style: D }),
      node('div', { role: 'option', 'aria-disabled': 'true' }, [tx('Hết')], { style: D }),
      node('div', { role: 'menuitem' }, [tx('Menu đóng')], { style: { ...D, opacity: '0', pointerEvents: 'none' } }),
      node('a', { href: '/tat' }, [tx('Link tắt')], { style: { ...D, pointerEvents: 'none' } }),
      node('button', { 'data-disabled': 'false' }, [tx('Bật')], { style: D }),
      node('input', { role: 'combobox', 'aria-label': 'Tìm' }, [], { style: { cursor: 'text' } }),
      node('div', { 'aria-hidden': 'true' }, [node('select', { name: 'an' }, [], { style: D })]),
      node('label', { for: 'tinh' }, [tx('Tỉnh')]),
      node('select', { id: 'tinh' }, [], { style: D }),
      node('select', { name: 'quan' }, [], { box: HIDDEN }),
    ])
    const s = collect(body)
    assert.deepEqual(JSON.parse(JSON.stringify(s.clickables.map((c) => [c.label, c.link, c.cursor]))), [['Lưu', false, 'pointer'], ['Tab 1', false, 'default'], ['Xem', true, 'auto'], ['Chọn', false, 'default'], ['Bật', false, 'default']])
    assert.deepEqual([...s.selects.map((x) => x.label)], ['Tỉnh'])
    const f = audit(s)
    assert.deepEqual(rules(f).sort(), ['cursor-pointer', 'cursor-pointer', 'cursor-pointer', 'cursor-pointer', 'native-select'])
  })

  test('collect: tránh bắt nhầm <select> ẩn của thư viện (sr-only wrapper, clip/clipPath, inert, hidden, opacity:0+tabindex:-1); vẫn bắt <select> hiện thật hoặc phủ mờ bấm được', () => {
    const P = { cursor: 'pointer' }
    const body = node('body', {}, [
      // Radix / React Aria / Base UI hidden selects
      node('select', { 'aria-hidden': 'true', tabindex: '-1', name: 'radix' }, [], { box: SR_ONLY }),
      node('div', {}, [node('select', { name: 'react-aria' }, [], { box: rect(140, 32, 0, 0) })], { box: SR_ONLY, style: { overflow: 'hidden' } }),
      node('select', { name: 'clipped' }, [], { box: rect(120, 32, 0, 0), style: { clip: 'rect(0px, 0px, 0px, 0px)' } }),
      node('select', { name: 'clip-path' }, [], { box: rect(120, 32, 0, 0), style: { clipPath: 'inset(50%)' } }),
      node('div', { inert: '' }, [node('select', { name: 'inert-sel' })]),
      node('div', { hidden: '' }, [node('select', { name: 'hidden-attr' })]),
      node('select', { name: 'tab-neg-opacity', tabindex: '-1' }, [], { style: { opacity: '0' } }),
      node('div', {}, [node('select', { name: 'hidden-parent' })], { style: { opacity: '0' } }),
      // Thật sự bấm/chọn được: select trần + select phủ mờ tương tác (opacity: 0 nhưng bấm mở picker native)
      node('select', { name: 'vai-tro' }, [], { box: rect(160, 36, 10, 10), style: P }),
      node('select', { name: 'phu-mo' }, [], { box: rect(160, 36, 10, 60), style: { ...P, opacity: '0' } }),
    ])
    const s = collect(body)
    assert.deepEqual([...s.selects.map((x) => x.label)], ['vai-tro', 'phu-mo'])
    assert.deepEqual(rules(audit(s)), ['native-select', 'native-select'])
  })
})

describe('duplicate-titlebar và duplicate-window-controls (không suy đoán chrome OS, không bắt nhầm app không có custom titlebar)', () => {
  const P = { cursor: 'pointer' }

  test('audit: 0 hoặc 1 thanh tiêu đề / 1 cụm nút cửa sổ ⇒ sạch; từ 2 ⇒ lỗi chặn, giữ đúng cấu trúc khoá cho mốc', () => {
    assert.deepEqual(audit(snap([], { titlebars: [], windowControls: [] })), [])
    assert.deepEqual(audit(snap([], { titlebars: [{ hint: '<header.titlebar>' }], windowControls: [{ hint: '<div[data-window-controls]>' }] })), [])
    const dup = audit(snap([], {
      titlebars: [{ hint: '<header[data-titlebar]>' }, { hint: '<div[data-titlebar]>' }],
      windowControls: [{ hint: '<div[data-window-controls]>' }, { hint: '<div.wc>' }],
    }))
    assert.deepEqual(rules(dup).sort(), ['duplicate-titlebar', 'duplicate-titlebar', 'duplicate-window-controls', 'duplicate-window-controls'])
    assert.ok(dup.every((x) => x.severity === 'error' && RULES.includes(x.rule) && x.fix.length > 15))
    const base = countKeys(dup)
    assert.deepEqual(base, { '/|1280|duplicate-titlebar|': 2, '/|1280|duplicate-window-controls|': 2 })
    assert.equal(overBaseline(dup, base).blocking.length, 0)
    const extra = audit(snap([], {
      titlebars: [{ hint: 'a' }, { hint: 'b' }, { hint: 'c' }],
      windowControls: [{ hint: '1' }, { hint: '2' }],
    }))
    const over = overBaseline(extra, base)
    assert.equal(over.blocking.length, 1)
    assert.equal(over.blocking[0].rule, 'duplicate-titlebar')
    assert.equal(over.blocking[0].extra, 1)
  })

  test('app web bình thường (không có custom titlebar, nhiều card .titlebar, modal đóng, nút Thu nhỏ xa nút Đóng, kể cả khi outerHeight > innerHeight) ⇒ không báo nhầm', () => {
    const body = node('body', {}, [
      node('header', {}, [
        node('nav', {}, [node('a', { href: '/' }, [tx('Trang chủ')], { style: P })]),
        node('button', { 'aria-label': 'Đóng' }, [node('svg')], { box: rect(32, 32, 1200, 10), style: P }),
      ], { box: rect(1280, 56, 0, 0) }),
      node('main', {}, [
        node('div', { class: 'titlebar' }, [tx('Thẻ 1')], { box: rect(320, 40, 20, 80) }),
        node('div', { class: 'titlebar' }, [tx('Thẻ 2')], { box: rect(320, 40, 360, 80) }),
        node('button', { 'aria-label': 'Thu nhỏ' }, [node('svg')], { box: rect(32, 32, 1200, 750), style: P }),
      ], { box: rect(1280, 700, 0, 56) }),
      node('div', { role: 'dialog' }, [
        node('button', { 'aria-label': 'Đóng' }, [node('svg')], { style: P }),
        node('button', {}, [tx('Lưu')], { style: P }),
      ]),
    ])
    const ctx = fakeWindow(body)
    ctx.outerHeight = 900
    ctx.innerHeight = 800
    const s = vm.runInContext(collectScript, ctx)
    assert.equal(s.titlebars.length, 0)
    assert.equal(s.windowControls.length, 0)
    assert.deepEqual(audit(s).filter((f) => f.rule.startsWith('duplicate-')), [])
  })

  test('app có 1 custom titlebar chuẩn (gồm nhiều vùng kéo cùng hàng ngang + 1 cụm WindowControls icon-only có nhãn) ⇒ đạt 0 lỗi', () => {
    const body = node('body', {}, [
      node('header', { 'data-titlebar': '', class: 'titlebar' }, [
        node('div', { 'data-tauri-drag-region': '' }, [tx('Tên App')], { box: rect(240, 40, 0, 0) }),
        node('div', { 'data-tauri-drag-region': '' }, [], { box: rect(700, 40, 300, 0) }),
        node('div', { 'data-window-controls': '' }, [
          node('button', { 'aria-label': 'Thu nhỏ', title: 'Thu nhỏ' }, [node('svg')], { box: rect(36, 36, 1140, 2), style: P }),
          node('button', { 'aria-label': 'Phóng to', title: 'Phóng to' }, [node('svg')], { box: rect(36, 36, 1180, 2), style: P }),
          node('button', { 'aria-label': 'Đóng', title: 'Đóng' }, [node('svg')], { box: rect(36, 36, 1220, 2), style: P }),
        ], { box: rect(120, 40, 1140, 0) }),
      ], { box: rect(1280, 40, 0, 0), style: { '--wails-draggable': 'drag' } }),
      node('main', {}, [node('button', { 'data-primary': '' }, [tx('Lưu')], { style: P })], { box: rect(1280, 760, 0, 40) }),
    ])
    const s = collect(body)
    assert.equal(s.titlebars.length, 1)
    assert.equal(s.windowControls.length, 1)
    assert.deepEqual(audit(s), [])
  })

  test('app 2 cột (sidebar + main) cùng có vùng kéo ở hàng trên top 0..40 + 1 cụm nút tự nhận diện không cần data-* ⇒ vẫn tính 1 thanh tiêu đề', () => {
    const body = node('body', {}, [
      node('aside', {}, [
        node('div', { 'data-tauri-drag-region': '' }, [tx('Menu')], { box: rect(240, 40, 0, 0) }),
      ], { box: rect(240, 800, 0, 0) }),
      node('main', {}, [
        node('header', { style: '-webkit-app-region: drag' }, [
          node('div', { class: 'controls' }, [
            node('button', { 'aria-label': 'Minimize' }, [node('svg')], { box: rect(36, 36, 1140, 2), style: P }),
            node('button', { 'aria-label': 'Maximize' }, [node('svg')], { box: rect(36, 36, 1180, 2), style: P }),
            node('button', { 'aria-label': 'Close' }, [node('svg')], { box: rect(36, 36, 1220, 2), style: P }),
          ], { box: rect(120, 40, 1140, 0) }),
        ], { box: rect(1040, 40, 240, 0) }),
      ], { box: rect(1040, 800, 240, 0) }),
    ])
    const s = collect(body)
    assert.equal(s.titlebars.length, 1)
    assert.equal(s.windowControls.length, 1)
    assert.deepEqual(audit(s), [])
  })

  test('lặp Titlebar / vùng kéo / WindowControls ở màn con ⇒ bắt duplicate-titlebar & duplicate-window-controls', () => {
    const body = node('body', {}, [
      node('header', { 'data-titlebar': '', class: 'titlebar' }, [
        node('div', { 'data-window-controls': '' }, [
          node('button', { 'aria-label': 'Thu nhỏ' }, [node('svg')], { box: rect(36, 36, 1140, 2), style: P }),
          node('button', { 'aria-label': 'Đóng' }, [node('svg')], { box: rect(36, 36, 1180, 2), style: P }),
        ], { box: rect(80, 40, 1140, 0) }),
      ], { box: rect(1280, 40, 0, 0) }),
      node('main', {}, [
        node('header', { class: 'app-titlebar', style: '--wails-draggable: drag' }, [
          node('div', { class: 'wc-extra' }, [
            node('button', { 'aria-label': 'Minimize' }, [node('svg')], { box: rect(36, 36, 1140, 42), style: P }),
            node('button', { 'aria-label': 'Maximize' }, [node('svg')], { box: rect(36, 36, 1180, 42), style: P }),
            node('button', { 'aria-label': 'Close' }, [node('svg')], { box: rect(36, 36, 1220, 42), style: P }),
          ], { box: rect(120, 40, 1140, 40) }),
        ], { box: rect(1280, 40, 0, 40) }),
      ], { box: rect(1280, 760, 0, 40) }),
    ])
    const s = collect(body)
    assert.equal(s.titlebars.length, 2)
    assert.equal(s.windowControls.length, 2)
    const f = audit(s)
    assert.deepEqual(rules(f).sort(), ['duplicate-titlebar', 'duplicate-titlebar', 'duplicate-window-controls', 'duplicate-window-controls'])
    assert.match(f[0].hint, /header\.titlebar\[data-titlebar\]/)
    assert.match(f[1].hint, /header\.app-titlebar/)
  })

  test('nút cửa sổ thiếu tên vẫn bị bắt no-name; nút icon Phóng to đứng lẻ ngoài cụm cửa sổ vẫn bị bắt icon-only', () => {
    const body = node('body', {}, [
      node('div', { 'data-window-controls': '' }, [
        node('button', { 'aria-label': 'Thu nhỏ' }, [node('svg')], { box: rect(36, 36, 1140, 2), style: P }),
        node('button', {}, [node('svg')], { box: rect(36, 36, 1180, 2), style: P }),
      ], { box: rect(80, 40, 1140, 0) }),
      node('button', { 'aria-label': 'Phóng to' }, [node('svg')], { box: rect(36, 36, 20, 100), style: P }),
    ])
    const f = audit(collect(body))
    assert.deepEqual(rules(f).sort(), ['icon-only', 'no-name'])
  })
})

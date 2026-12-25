// ui-rules.mjs — luật "giao diện người mới dùng được" (AC-18), phần THUẦN: không trình duyệt, không đĩa, không mạng.
// hooks/ui-check.mjs mở app bằng Playwright, chạy `collectScript` trong trang để lấy ảnh chụp cấu trúc (snapshot) rồi đưa cho `audit`.
//
//   collectScript            chuỗi JS (biểu thức tự chạy) — page.evaluate(collectScript) trả snapshot:
//                              { route, viewport, dialogsOnLoad: số hộp thoại đang hiện lúc mở,
//                                buttons: [{ text, name, iconOnly, primary, inDialog, dialogButtons, inToolbar, inWindowControls, title }],
//                                clickables: [{ label, link, cursor, hint }]   chỗ bấm được đang bật (nút, link, tab, mục menu, ô tick…) + con trỏ lúc rê vào,
//                                selects: [{ label, hint }],                   ô chọn mặc định của trình duyệt (<select>) người dùng nhìn thấy
//                                titlebars: [{ hint }],                        thanh tiêu đề tự làm của app (không suy đoán chrome OS từ DOM)
//                                windowControls: [{ hint }] }                  cụm nút điều khiển cửa sổ (thu nhỏ, phóng to, đóng)
//                            menus: [{ label, hint, sure, outside, esc, unfocused }] do lib/ui-menus.mjs bấm thử rồi thêm vào (collectScript chỉ nhìn, không bấm),
//                            text = chữ NGƯỜI DÙNG NHÌN THẤY (chữ sr-only 1px và chữ trong phần tử display:none không tính);
//                            name = tên đọc được (aria-label > aria-labelledby > chữ > alt/<title> svg > title); primary = [data-primary]
//                            hoặc class `bg-primary` không kèm data-variant khác "default" (mẫu shadcn); dialogButtons = số nút CÓ CHỮ
//                            trong cùng hộp thoại (nút × đóng không tính); hint = "nút nào"/"chỗ nào", chỉ có khi cần định vị.
//   audit(snapshot, opts)    → [{ rule, key, msg, fix, severity }]; opts = { route, viewport, whitelistIcons }
//   keyOf / countKeys / overBaseline   khoá + đếm + so mốc (app cũ: chỉ đỏ khi số lỗi của MỘT khoá vượt số đã chốt)
//
// Luật (severity "error" chặn; "warn" chỉ nhắc): primary-many · icon-only · vague-label · dialog-on-load · no-name · cursor-pointer ·
// native-select · menu-stuck (warn khi chưa chắc là menu) · duplicate-titlebar · duplicate-window-controls · long-label(warn).
// Giới hạn: ui-check chỉ đọc DOM trình duyệt (không suy đoán khung OS từ DOM và không ép app không có custom titlebar phải dựng thanh riêng).

export const RULES = [
  'primary-many', 'icon-only', 'vague-label', 'dialog-on-load', 'no-name',
  'cursor-pointer', 'native-select', 'menu-stuck', 'duplicate-titlebar', 'duplicate-window-controls', 'long-label',
]

// Tên (đã bỏ dấu, chữ thường) được phép đứng một mình không kèm chữ: nhà · in · tìm kiếm (research-journey §7) · đóng (X) (sổ chốt [2e0j]). Mở rộng: ui.json whitelistIcons.
const DEFAULT_ICON_WHITELIST = ['home', 'trang chu', 'nha', 'print', 'in', 'search', 'tim kiem', 'tim', 'dong', 'close']
// Nhãn mơ hồ (đã bỏ dấu, chữ thường, bỏ dấu câu cuối).
const VAGUE_LABELS = new Set(['ok', 'yes', 'no', 'submit', 'co', 'khong', 'xac nhan', 'dong y'])
const MAX_WORDS = 3
const MAX_HINTS = 3

export const fold = (s) => String(s ?? '').toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').replace(/đ/g, 'd').replace(/\s+/g, ' ').trim()
const clean = (s) => String(s ?? '').normalize('NFC').replace(/\s+/g, ' ').trim()
const words = (s) => (s ? s.split(' ').length : 0)

// --- thu thập trong trang ---------------------------------------------------------------------------------------------------------------

// Hàm này được chuyển thành chuỗi và chạy TRONG trình duyệt ⇒ phải tự đủ (không dùng biến/hàm ngoài), chỉ dùng API DOM.
function collect() {
  const box = (el) => el.getBoundingClientRect()
  const shown = (el) => {
    const r = box(el)
    if (!(r.width > 0 && r.height > 0)) return false // display:none (cả do cha) cho hộp 0×0
    const s = getComputedStyle(el)
    return s.display !== 'none' && s.visibility !== 'hidden'
  }
  const onScreen = (el) => { const r = box(el); return r.right > 0 && r.bottom > 0 && r.left < innerWidth } // menu trượt ra ngoài màn không tính
  const isDialog = (el) => { const role = el.getAttribute('role'); return role === 'dialog' || role === 'alertdialog' || el.tagName.toLowerCase() === 'dialog' }
  const up = (el, test) => { for (let p = el.parentElement; p; p = p.parentElement) if (test(p)) return p; return null }

  // Gợi ý "nút nào" cho nút không tên: <thẻ#id.lớp1.lớp2> + icon gần nhất (lớp lucide-…, data-lucide, src ảnh) + phần tử bao quanh gần nhất có id/lớp/thẻ ngữ nghĩa.
  const attr = (el, k) => String(el.getAttribute(k) || '').trim()
  const classes = (el, n) => attr(el, 'class').split(/\s+/).filter(Boolean).slice(0, n)
  const SEMANTIC = ['header', 'nav', 'main', 'footer', 'aside', 'form', 'section', 'li', 'tr', 'td', 'th', 'table', 'dialog']
  const tagOf = (el) => {
    const tag = el.tagName.toLowerCase()
    const id = attr(el, 'id')
    const href = tag === 'a' ? attr(el, 'href').slice(0, 40) : ''
    return `${tag}${id ? `#${id}` : ''}${classes(el, 2).map((c) => `.${c}`).join('')}${href ? ` href="${href}"` : ''}`
  }
  const iconOf = (el) => {
    const queue = Array.from(el.childNodes || []).filter((c) => c.nodeType === 1)
    for (let i = 0; queue.length && i < 30; i++) {
      const c = queue.shift()
      const tag = c.tagName.toLowerCase()
      if (tag === 'svg' || tag === 'i' || tag === 'img' || tag === 'span') {
        const named = attr(c, 'data-lucide') || (attr(c, 'class').split(/\s+/).find((x) => /^(?:lucide-|icon|fa-|bi-|mdi-|ri-|ph-|tabler-)/.test(x)) || '')
        if (named) return named
        if (tag === 'img') return attr(c, 'src').slice(0, 60) || 'img'
        if (tag === 'svg') return classes(c, 1)[0] || 'svg'
      }
      queue.push(...Array.from(c.childNodes || []).filter((x) => x.nodeType === 1))
    }
    return ''
  }
  const hintOf = (el) => {
    const around = up(el, (p) => p.tagName.toLowerCase() !== 'body' && p.tagName.toLowerCase() !== 'html' && (attr(p, 'id') || classes(p, 1).length || SEMANTIC.includes(p.tagName.toLowerCase())))
    const icon = iconOf(el)
    return `<${tagOf(el)}>${icon ? ` có icon ${icon}` : ''}${around ? `, trong ${tagOf(around)}` : ''}`.slice(0, 160)
  }

  // Gom chữ trong nút: visible = chữ thật sự nhìn thấy (hộp >1px, như sr-only thì loại); all = mọi chữ không bị display:none (dùng đặt tên).
  const scan = (root) => {
    const res = { visible: [], all: [], alt: [] }
    const walk = (n) => {
      for (const c of Array.from(n.childNodes || [])) {
        if (c.nodeType === 3) {
          const t = String(c.textContent || '').replace(/\s+/g, ' ').trim()
          if (!t) continue
          const r = box(n)
          if (!(r.width > 0 && r.height > 0)) continue
          res.all.push(t)
          if (r.width > 1 && r.height > 1 && getComputedStyle(n).visibility !== 'hidden') res.visible.push(t)
        } else if (c.nodeType === 1) {
          const tag = c.tagName.toLowerCase()
          if (tag === 'img') {
            const alt = String(c.getAttribute('alt') || '').trim()
            if (alt) res.alt.push(alt)
          } else if (tag === 'svg') {
            const ti = Array.from(c.childNodes || []).find((x) => x.nodeType === 1 && x.tagName.toLowerCase() === 'title')
            const t = ti ? String(ti.textContent || '').trim() : ''
            if (t) res.alt.push(t)
          } else if (tag !== 'script' && tag !== 'style') walk(c)
        }
      }
    }
    walk(root)
    return res
  }

  // Ẩn với người dùng (aria-hidden, hidden, inert, opacity:0 ở cha, clip/clip-path, bọc sr-only/1px có overflow:hidden) + kích thước ≤1px.
  const tiny = (el) => { const r = box(el); return r.width <= 1 || r.height <= 1 }
  const isClipped = (s) => {
    const clip = String(s?.clip || '').trim().toLowerCase()
    if (/^rect\(\s*0(?:px)?(?:[\s,]+0(?:px)?){3}\s*\)$/.test(clip)) return true
    const cp = String(s?.clipPath || '').trim().toLowerCase()
    return /^inset\(\s*(?:50|100)%/.test(cp) || /^circle\(\s*0(?:px|%)?\s*(?:at\b|\))/.test(cp)
  }
  const isHiddenWrapper = (p) => {
    const ps = getComputedStyle(p)
    if (ps.display === 'none' || ps.visibility === 'hidden' || ps.opacity === '0' || ps.pointerEvents === 'none' || isClipped(ps)) return true
    const tag = p.tagName ? p.tagName.toLowerCase() : ''
    if (tag && tag !== 'body' && tag !== 'html') {
      const ov = [ps.overflow, ps.overflowX, ps.overflowY].some((v) => v === 'hidden' || v === 'clip')
      if (ov && tiny(p)) return true
    }
    return false
  }
  const hiddenFromUser = (el) => {
    for (let p = el; p; p = p.parentElement) {
      if (attr(p, 'aria-hidden') === 'true' || p.getAttribute('hidden') !== null || p.inert === true || p.getAttribute('inert') !== null) return true
      if (p !== el && isHiddenWrapper(p)) return true
    }
    return isClipped(getComputedStyle(el))
  }
  const isAncestor = (a, b) => { for (let p = b.parentElement; p; p = p.parentElement) if (p === a) return true; return false }
  const barHint = (el) => {
    const mark = ['data-titlebar', 'data-slot', 'data-window-controls', 'data-titlebar-controls', 'data-tauri-drag-region', 'data-wails-drag']
      .map((k) => { const v = el.getAttribute(k); return v === null ? '' : v ? `[${k}="${v}"]` : `[${k}]` })
      .filter(Boolean).slice(0, 2).join('')
    const around = up(el, (p) => p.tagName.toLowerCase() !== 'body' && p.tagName.toLowerCase() !== 'html' && (attr(p, 'id') || classes(p, 1).length || SEMANTIC.includes(p.tagName.toLowerCase())))
    return `<${tagOf(el)}${mark}>${around ? `, trong ${tagOf(around)}` : ''}`.slice(0, 160)
  }
  const foldTxt = (v) => String(v ?? '').toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').replace(/đ/g, 'd').replace(/\s+/g, ' ').trim()
  const wcRoleOf = (el) => {
    const raw = foldTxt(attr(el, 'aria-label') || String(el.textContent || '').trim() || attr(el, 'title'))
    if (!raw) return ''
    if (/^(?:minimize|minimize window|thu nho|thu nho cua so|an cua so)$/.test(raw)) return 'minimize'
    if (/^(?:maximize|maximize window|restore|restore window|unmaximize|toggle maximize|phong to|phong to cua so|khoi phuc|khoi phuc cua so|thu gon cua so)$/.test(raw)) return 'maximize'
    if (/^(?:close|close window|dong|dong cua so)$/.test(raw)) return 'close'
    return ''
  }

  // Cụm nút điều khiển cửa sổ: đánh dấu rõ ([data-window-controls]...) hoặc cụm nút thu nhỏ/phóng to/đóng đứng sát nhau (≥2 vai trò khác nhau).
  const wcRoots = []
  for (const el of Array.from(document.querySelectorAll('[data-window-controls],[data-slot="window-controls"],[data-titlebar-controls]'))) {
    if (attr(el, 'data-window-controls') === 'false' || attr(el, 'data-titlebar-controls') === 'false') continue
    if (!shown(el) || !onScreen(el) || tiny(el) || hiddenFromUser(el) || getComputedStyle(el).opacity === '0' || isDialog(el) || up(el, isDialog)) continue
    wcRoots.push(el)
  }
  const wcExplicit = wcRoots.filter((el) => !wcRoots.some((other) => other !== el && isAncestor(other, el)))
  const inExplicitWc = (el) => wcExplicit.some((root) => root === el || isAncestor(root, el))
  const WC_STOP = new Set(['body', 'html', 'main', 'section', 'article', 'aside', 'form', 'table'])
  const wcByGroup = new Map()
  for (const el of Array.from(document.querySelectorAll('button,[role="button"]'))) {
    if (!shown(el) || !onScreen(el) || tiny(el) || hiddenFromUser(el) || getComputedStyle(el).opacity === '0' || isDialog(el) || up(el, isDialog)) continue
    if (inExplicitWc(el)) continue
    const role = wcRoleOf(el)
    if (!role) continue
    let p = el.parentElement
    if (p && p.parentElement && !WC_STOP.has(p.parentElement.tagName.toLowerCase()) && Array.from(p.childNodes || []).filter((c) => c.nodeType === 1).length === 1) {
      p = p.parentElement
    }
    if (!p || WC_STOP.has(p.tagName.toLowerCase())) continue
    if (!wcByGroup.has(p)) wcByGroup.set(p, [])
    wcByGroup.get(p).push({ el, role, r: box(el) })
  }
  const wcAuto = []
  for (const [container, items] of wcByGroup) {
    if (new Set(items.map((x) => x.role)).size < 2) continue
    const tops = items.map((x) => x.r.top + x.r.height / 2)
    const lefts = items.map((x) => x.r.left)
    const rights = items.map((x) => x.r.right)
    if (Math.max(...tops) - Math.min(...tops) > 40 || Math.max(...rights) - Math.min(...lefts) > 260) continue
    wcAuto.push(container)
  }
  const wcAutoDedup = wcAuto.filter((el) => !wcAuto.some((other) => other !== el && isAncestor(other, el)))
  const wcContainers = [...wcExplicit, ...wcAutoDedup]
  const wcButtons = new Set()
  for (const el of Array.from(document.querySelectorAll('button,[role="button"]'))) {
    if (wcContainers.some((root) => root === el || isAncestor(root, el))) wcButtons.add(el)
  }
  const windowControls = wcContainers.map((el) => ({ hint: barHint(el) }))

  const dialogs = Array.from(document.querySelectorAll('[role="dialog"],[role="alertdialog"],dialog[open]')).filter(shown)
  const els = Array.from(document.querySelectorAll('button,[role="button"],a[href],input[type="submit"],input[type="button"]'))
  const perDialog = new Map()
  const buttons = []
  for (const el of els) {
    if (!shown(el) || !onScreen(el)) continue
    const isInput = el.tagName.toLowerCase() === 'input'
    const s = isInput ? { visible: [String(el.value || el.getAttribute('value') || '')], all: [String(el.value || el.getAttribute('value') || '')], alt: [] } : scan(el)
    const text = s.visible.join(' ').replace(/\s+/g, ' ').trim()
    const label = String(el.getAttribute('aria-label') || '').trim()
    const by = String(el.getAttribute('aria-labelledby') || '').trim()
    const byText = by ? by.split(/\s+/).map((id) => { const t = document.getElementById(id); return t ? String(t.textContent || '').trim() : '' }).join(' ').trim() : ''
    const title = String(el.getAttribute('title') || '').trim()
    const name = (label || byText || s.all.join(' ').replace(/\s+/g, ' ').trim() || s.alt.join(' ').trim() || title).slice(0, 200)
    const cls = String(el.getAttribute('class') || '').split(/\s+/)
    const dp = el.getAttribute('data-primary')
    const variant = el.getAttribute('data-variant')
    const dlg = up(el, isDialog)
    if (dlg && text) perDialog.set(dlg, (perDialog.get(dlg) || 0) + 1)
    buttons.push({
      text: text.slice(0, 200),
      name,
      iconOnly: !text,
      primary: (dp !== null && dp !== 'false') || (cls.indexOf('bg-primary') >= 0 && (!variant || variant === 'default')),
      inDialog: !!dlg,
      dialogEl: dlg,
      inToolbar: !!up(el, (p) => p.getAttribute('data-toolbar') !== null),
      inWindowControls: wcButtons.has(el) && !!wcRoleOf(el),
      title,
      hint: name ? '' : hintOf(el),
    })
  }
  for (const b of buttons) { b.dialogButtons = b.dialogEl ? perDialog.get(b.dialogEl) || 0 : 0; delete b.dialogEl }

  // Không rê vào được (menu đóng bằng opacity-0 + pointer-events-none, link tắt bằng pointer-events-none) ⇒ con trỏ không hiện, bỏ qua.
  const unhoverable = (el) => { const s = getComputedStyle(el); return s.pointerEvents === 'none' || s.opacity === '0' }
  const disabled = (el) => el.disabled === true || el.getAttribute('disabled') !== null || attr(el, 'aria-disabled') === 'true' || (el.getAttribute('data-disabled') !== null && attr(el, 'data-disabled') !== 'false')
  const shortName = (el) => (attr(el, 'aria-label') || String(el.textContent || '').replace(/\s+/g, ' ').trim() || attr(el, 'title') || attr(el, 'value') || attr(el, 'name')).slice(0, 60)
  const CLICKABLE = 'button,[role="button"],a[href],summary,input[type="submit"],input[type="button"],input[type="reset"],input[type="checkbox"],input[type="radio"],input[type="file"],[role="tab"],[role="menuitem"],[role="menuitemcheckbox"],[role="menuitemradio"],[role="option"],[role="switch"],[role="checkbox"],[role="radio"],[role="combobox"]'
  const clickables = []
  const seen = new Set()
  for (const el of Array.from(document.querySelectorAll(CLICKABLE))) {
    if (seen.has(el)) continue
    seen.add(el)
    const tag = el.tagName.toLowerCase()
    if (tag === 'select' || (tag === 'input' && attr(el, 'role') === 'combobox')) continue // ô gõ chữ có gợi ý: con trỏ gõ chữ là đúng
    if (!shown(el) || !onScreen(el) || tiny(el) || hiddenFromUser(el) || unhoverable(el) || disabled(el)) continue
    const label = shortName(el)
    clickables.push({ label, link: tag === 'a', cursor: getComputedStyle(el).cursor ?? null, hint: `${label ? `"${label}" ` : ''}${hintOf(el)}`.slice(0, 160) })
  }
  const selects = []
  for (const el of Array.from(document.querySelectorAll('select'))) {
    const cs = getComputedStyle(el)
    const nonInteractiveHidden = cs.pointerEvents === 'none' || (cs.opacity === '0' && (attr(el, 'tabindex') === '-1' || el.tabIndex === -1))
    if (!shown(el) || !onScreen(el) || tiny(el) || hiddenFromUser(el) || nonInteractiveHidden) continue
    const byFor = attr(el, 'id') ? Array.from(document.querySelectorAll('label')).find((l) => attr(l, 'for') === attr(el, 'id')) : null
    const label = (attr(el, 'aria-label') || (byFor ? String(byFor.textContent || '').replace(/\s+/g, ' ').trim() : '') || attr(el, 'name') || attr(el, 'id')).slice(0, 60)
    selects.push({ label, hint: hintOf(el) })
  }

  // Thanh tiêu đề tự làm của app: chỉ xét phần tử có dấu hiệu custom titlebar hoặc vùng kéo cửa sổ; gộp vùng kéo cùng một hàng ngang.
  const cssProp = (s, el, prop, camel) => {
    const v = (camel && s?.[camel]) || (typeof s?.getPropertyValue === 'function' ? s.getPropertyValue(prop) : s?.[prop]) || ''
    if (v) return String(v).trim().toLowerCase()
    const inline = attr(el, 'style')
    if (!inline) return ''
    const m = new RegExp(`(?:^|;)\\s*${prop}\\s*:\\s*([^;]+)`, 'i').exec(inline)
    return m ? m[1].trim().toLowerCase() : ''
  }
  const TB_SEL = 'header,[role="banner"],nav,div,section,aside,[data-titlebar],[data-slot="titlebar"],[data-tauri-drag-region],[data-wails-drag]'
  const tbCandidates = []
  const tbSeen = new Set()
  for (const el of Array.from(document.querySelectorAll(TB_SEL))) {
    if (tbSeen.has(el)) continue
    tbSeen.add(el)
    if (!shown(el) || !onScreen(el) || tiny(el) || hiddenFromUser(el) || getComputedStyle(el).opacity === '0' || isDialog(el) || up(el, isDialog)) continue
    const r = box(el)
    const s = getComputedStyle(el)
    const tag = el.tagName.toLowerCase()
    const cls = attr(el, 'class').split(/\s+/).filter(Boolean)
    const explicitAttr = (el.getAttribute('data-titlebar') !== null && attr(el, 'data-titlebar') !== 'false') || attr(el, 'data-slot') === 'titlebar'
    const explicitSemantic = r.height <= 120 && (
      ((tag === 'header' || attr(el, 'role') === 'banner') && cls.some((c) => /^(?:app-|window-)?titlebar$/i.test(c))) ||
      (cls.some((c) => /^(?:app-|window-)titlebar$/i.test(c)) && r.width >= innerWidth * 0.5)
    )
    const explicit = explicitAttr || explicitSemantic
    const drag = (el.getAttribute('data-tauri-drag-region') !== null && attr(el, 'data-tauri-drag-region') !== 'false')
      || (el.getAttribute('data-wails-drag') !== null && attr(el, 'data-wails-drag') !== 'false')
      || cssProp(s, el, '-webkit-app-region', 'webkitAppRegion') === 'drag'
      || cssProp(s, el, 'app-region', 'appRegion') === 'drag'
      || cssProp(s, el, '--wails-draggable', '') === 'drag'
    if (!explicit && !drag) continue
    tbCandidates.push({ el, explicit, r })
  }
  const tbRoots = []
  for (const c of tbCandidates) {
    const parent = tbCandidates.find((o) => o !== c && isAncestor(o.el, c.el))
    if (parent) { if (c.explicit) parent.explicit = true; continue }
    tbRoots.push(c)
  }
  const sameBand = (a, b) => {
    const overlap = Math.min(a.r.bottom, b.r.bottom) - Math.max(a.r.top, b.r.top)
    return overlap > 0 && Math.abs(a.r.top - b.r.top) <= 24 && a.r.height <= 120 && b.r.height <= 120
  }
  const mergedBars = []
  for (const c of tbRoots) {
    const hit = mergedBars.find((m) => !(m.explicit && c.explicit) && sameBand(m, c))
    if (hit) { hit.explicit = hit.explicit || c.explicit; continue }
    mergedBars.push({ ...c })
  }
  const titlebars = mergedBars.map((t) => ({ hint: barHint(t.el) }))

  return { route: location.pathname + location.search + location.hash, viewport: innerWidth, dialogsOnLoad: dialogs.length, buttons, clickables, selects, titlebars, windowControls }
}

export const collectScript = `(${collect.toString()})()`

// --- khoá + mốc -------------------------------------------------------------------------------------------------------------------------

const part = (s) => clean(s).toLowerCase().replace(/\|/g, '/').slice(0, 80)
// key = route|khổ|luật|nhãn — "đếm số lần xuất hiện của khoá" là cái được so với mốc.
export const keyOf = (route, viewport, rule, label) => [part(route), part(viewport), rule, part(label)].join('|')

export function countKeys(findings, severity = 'error') {
  const counts = {}
  for (const f of findings) if (f.severity === severity) counts[f.key] = (counts[f.key] ?? 0) + 1
  return Object.fromEntries(Object.entries(counts).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))
}

// Lỗi chặn vượt mốc: counts = null ⇒ không có mốc (mọi lỗi chặn). Có mốc ⇒ một khoá chỉ đỏ khi số hiện tại > số đã chốt
// (thêm một nút lỗi cùng route/khổ/luật/nhãn vẫn bị bắt). Trả { blocking: [{...lỗi đầu của khoá, count, allowed, extra}], inBaseline }.
export function overBaseline(findings, counts) {
  const groups = new Map()
  for (const f of findings) {
    if (f.severity !== 'error') continue
    let g = groups.get(f.key)
    if (g) g.count++
    else { g = { ...f, count: 1, hints: [] }; groups.set(f.key, g) }
    if (f.hint && g.hints.length < MAX_HINTS && !g.hints.includes(f.hint)) g.hints.push(f.hint) // "nút nào" của các nút cùng khoá (nút không tên)
  }
  const blocking = []
  let inBaseline = 0
  for (const g of groups.values()) {
    const allowed = Math.max(0, Math.floor(Number(counts?.[g.key]) || 0))
    inBaseline += Math.min(g.count, allowed)
    if (g.count > allowed) blocking.push({ ...g, allowed, extra: g.count - allowed })
  }
  return { blocking, inBaseline }
}

// --- kiểm --------------------------------------------------------------------------------------------------------------------------------

const q = (s) => `"${s}"`

export function audit(snapshot, opts = {}) {
  const buttons = Array.isArray(snapshot?.buttons) ? snapshot.buttons : []
  const route = opts.route ?? snapshot?.route ?? ''
  const viewport = opts.viewport ?? snapshot?.viewport ?? ''
  const white = new Set([...DEFAULT_ICON_WHITELIST, ...(Array.isArray(opts.whitelistIcons) ? opts.whitelistIcons : []).map(fold)])
  const out = []
  const add = (rule, label, msg, fix, severity = 'error', hint = '') => out.push({ rule, key: keyOf(route, viewport, rule, label), msg, fix, severity, ...(hint ? { hint } : {}) })

  const dialogs = Math.max(0, Math.floor(Number(Array.isArray(snapshot?.dialogsOnLoad) ? snapshot.dialogsOnLoad.length : snapshot?.dialogsOnLoad) || 0))
  for (let i = 0; i < dialogs; i++) {
    add('dialog-on-load', '', 'Vừa mở màn đã có hộp thoại bật ra chắn lối — người mới chưa kịp làm gì đã bị hỏi.',
      'Bỏ hộp thoại lúc mở màn; chỉ hiện khi người dùng bấm một nút.')
  }

  for (const b of buttons) {
    const text = clean(b.text)
    const name = clean(b.name)
    const title = clean(b.title)
    const symbolOnly = text !== '' && !/[\p{L}\p{N}]/u.test(text) // "×", "+", "⋮", "☰": ký hiệu, không phải chữ
    const iconOnly = b.iconOnly === true || text === '' || symbolOnly
    if (iconOnly) {
      if (!name) {
        add('no-name', '', 'Có một nút không có tên — người dùng không đoán được nó làm gì, người dùng đọc màn hình cũng không nghe được tên.',
          'Thêm chữ hiện ra cho nút (nút chỉ có hình thì thêm cả aria-label).', 'error', clean(b.hint).slice(0, 160))
      } else if (!white.has(fold(name)) && !(b.inToolbar && title) && !b.inWindowControls) {
        add('icon-only', name, `Nút ${q(name)} chỉ có hình, không có chữ hiện ra — người mới nhìn không biết bấm vào sẽ làm gì.`,
          `Thêm chữ 1 từ cạnh hình (vd ${q(name)}). Chỉ nhà, in, tìm kiếm, đóng (X) được để hình trơn; thanh công cụ dày thì để hình trơn kèm title (hiện khi rê chuột).`)
      }
      continue
    }
    const exempt = b.inDialog === true && Number(b.dialogButtons) === 1 // hộp thoại thuần thông tin chỉ có một nút
    if (!exempt && VAGUE_LABELS.has(fold(text).replace(/[\s.!?…:]+$/u, ''))) {
      add('vague-label', text, `Nút ${q(text)} không nói rõ bấm vào sẽ xảy ra việc gì.`,
        'Đổi thành việc nút làm, 1–3 chữ mở bằng động từ (vd "Lưu", "Xoá đơn", "Giữ lại").')
    }
    if (words(text) > MAX_WORDS) {
      add('long-label', text, `Nút ${q(text)} dài ${words(text)} chữ — người mới phải đọc mới hiểu.`,
        'Rút còn 1–3 chữ, mở bằng động từ.', 'warn')
    }
  }

  // Con trỏ: mọi chỗ bấm được thiếu bàn tay gom chung MỘT khoá mỗi màn/khổ (thường do thiếu CSS nền, sửa một chỗ là hết), kèm tối đa 3 ví dụ.
  for (const c of Array.isArray(snapshot?.clickables) ? snapshot.clickables : []) {
    if (c?.cursor == null) continue
    const cur = clean(c.cursor).toLowerCase()
    if (cur === 'pointer') continue
    add('cursor-pointer', '', 'Có chỗ bấm được mà rê chuột vào con trỏ không thành bàn tay — người dùng không biết đó là chỗ bấm.',
      'Đặt cursor: pointer cho MỌI thứ bấm được ở CSS nền của app (nút, link, tab, mục menu, ô tick…; mẫu: src/shared/ui/interactive.css của kit), đang tắt thì cursor: not-allowed; lớp cursor-default của shadcn ở mục bấm được đổi thành cursor-pointer. Không thêm lẻ từng nút.',
      'error', clean(c.hint).slice(0, 160))
  }
  for (const sel of Array.isArray(snapshot?.selects) ? snapshot.selects : []) {
    const label = clean(sel?.label)
    add('native-select', label, `Ô chọn${label ? ` ${q(label)}` : ''} đang dùng kiểu mặc định của trình duyệt — mỗi máy một kiểu, lệch hẳn với giao diện app.`,
      'Đọc chuẩn giao diện của app và tái dùng thành phần Select chung sẵn có (hoặc shadcn Select); không dùng <select> trần hay NativeSelect.',
      'error', label ? '' : clean(sel?.hint).slice(0, 160))
  }
  // Menu mở ra rồi kẹt: chỉ tính cách đóng đã thử và KHÔNG đóng (false); null = không thử được thì không kết luận.
  // Chỉ có aria-expanded, phần mở ra không phải menu/danh sách ⇒ có thể là khung cố ý giữ mở (chat, ghi chú): nhắc, không chặn.
  for (const m of Array.isArray(snapshot?.menus) ? snapshot.menus : []) {
    const stuck = [
      m?.outside === false && 'bấm ra ngoài',
      m?.esc === false && 'nhấn Esc',
      m?.unfocused === false && 'bấm ra ngoài trên Safari (Mac, iPhone)',
    ].filter(Boolean)
    if (!stuck.length) continue
    const label = clean(m.label)
    const sure = m.sure !== false
    add('menu-stuck', label, `${sure ? 'Menu' : 'Khung mở từ nút'}${label ? ` ${q(label)}` : ''} mở ra rồi mà ${stuck.join(' và ')} thì không đóng — nó nằm che nội dung cho tới khi bấm lại đúng cái nút.`,
      'Dùng menu / ô chọn chung của app (shadcn, hoặc `popover` của trình duyệt); phải tự viết thì gắn MỘT đoạn đóng dùng chung cho cả app, không đóng bằng onBlur (mẫu và lý do: skills/flow-ui-design/references/overlays.md của kit). Khung cố ý giữ mở (chat trợ giúp, ghi chú) thì KHÔNG sửa cách đóng, khai data-keep-open trên khung đó.',
      sure ? 'error' : 'warn', clean(m.hint).slice(0, 160))
  }
  const titlebars = Array.isArray(snapshot?.titlebars) ? snapshot.titlebars : []
  if (titlebars.length >= 2) {
    for (const tb of titlebars) {
      add('duplicate-titlebar', '', `Màn đang có ${titlebars.length} thanh tiêu đề tự làm — người dùng sẽ thấy các thanh tiêu đề chồng hoặc lặp nhau.`,
        'Chỉ giữ MỘT thành phần Titlebar ở lớp vỏ app; bỏ thanh tiêu đề tự làm ở màn con. Giới hạn: ui-check chỉ đọc DOM, không suy đoán chrome OS nên nhớ kiểm thêm cấu hình cửa sổ (Frameless / titleBarStyle / decorations).',
        'error', clean(tb?.hint).slice(0, 160))
    }
  }
  const windowControls = Array.isArray(snapshot?.windowControls) ? snapshot.windowControls : []
  if (windowControls.length >= 2) {
    for (const wc of windowControls) {
      add('duplicate-window-controls', '', `Màn đang có ${windowControls.length} bộ nút điều khiển cửa sổ (thu nhỏ, phóng to, đóng) — dễ bấm nhầm và lệch chuẩn cửa sổ app.`,
        'Chỉ giữ MỘT bộ nút cửa sổ dùng chung trong Titlebar chính của app; bỏ bộ nút thừa ở màn con.',
        'error', clean(wc?.hint).slice(0, 160))
    }
  }

  // Nút chính: tính riêng trong hộp thoại và ngoài hộp thoại; mỗi nút chính thừa là một lỗi (để so mốc theo số lượng).
  for (const inDialog of [false, true]) {
    const primaries = buttons.filter((b) => b.primary === true && (b.inDialog === true) === inDialog)
    if (primaries.length < 2) continue
    for (const b of primaries) {
      const label = clean(b.text) || clean(b.name) || clean(b.title)
      add('primary-many', label, `Màn có ${primaries.length} nút nổi bật nhất${label ? ` (có ${q(label)})` : ''} — người mới không biết bấm nút nào trước.`,
        'Chỉ để MỘT nút chính (việc người dùng làm tiếp theo); các nút còn lại đổi sang kiểu phụ (secondary / outline).')
    }
  }
  return out
}

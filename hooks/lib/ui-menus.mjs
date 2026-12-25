// ui-menus.mjs — bấm thử từng menu trên màn như người dùng: mở ra rồi bấm ra ngoài / nhấn Esc thì phải tự đóng (luật menu-stuck).
// hooks/ui-check.mjs gọi probeMenus(page) SAU khi đã chụp cấu trúc màn; kết quả đi vào snapshot.menus cho audit() của ui-rules.mjs.
//
//   probeMenus(page, { reset, limit, deadline, seen }) → { menus: [{ label, hint, sure, outside, esc, unfocused }], untested: [nhãn] }
//     outside / esc / unfocused: true = tự đóng · false = kẹt · null = không thử được (không còn chỗ trống để bấm, mở không lên…).
//     unfocused = mở mà nút KHÔNG được focus (Safari trên Mac và iPhone làm vậy), rồi bấm ra ngoài: bắt menu đóng nhờ onBlur/focusout.
//     sure = chắc là menu (<details>, aria-haspopup, hoặc phần mở ra có role menu/listbox/tree/grid). false = chỉ có aria-expanded: có thể
//       là khung cố ý giữ mở (chat trợ giúp, ghi chú) ⇒ audit() chỉ cảnh báo.
//     untested = menu chưa thử (nút bị che, bấm không mở, quá `limit`, hết giờ `deadline`, thao tác hỏng giữa chừng): báo ra, không cắt im lặng.
//     reset() = mở lại màn từ đầu sau một menu bị kẹt. seen = Set dùng chung giữa các màn: menu ở khung chung (đầu trang, chân trang, thanh
//       bên) đã thử ở màn trước thì thôi.
//
// Menu = <details> hoặc nút có aria-haspopup / aria-expanded mà phần mở ra NỔI trên trang (position absolute/fixed).
// Bỏ qua: phần mở ra nằm trong dòng chảy của trang (câu hỏi thường gặp, mục gập) · hộp thoại (aria-haspopup="dialog", có luật đóng riêng) ·
// tooltip · ngăn kéo/thanh bên cao gần hết màn · ô gõ chữ có gợi ý · link dẫn sang trang khác · khung khai `data-keep-open`.
// Giới hạn: menu không khai <details>/aria-* thì máy không nhận ra; chạy trên Chromium nên lỗi "iPhone không gửi click khi chạm chữ
// thường" phải tránh từ lúc viết (skills/flow-ui-design/references/overlays.md).

const OPEN_MS = 500
const CLOSE_MS = 900 // chờ hết hiệu ứng đóng
const POLL_MS = 50
const ARM_MS = 80 // menu gắn tai nghe "bấm ra ngoài" sau khi mở một nhịp (sự kiện toggle, setTimeout 0, effect của React)
const HOVER_MS = 200 // tooltip hiện khi rê chuột: để nó hiện hết rồi mới ghi "đang có sẵn", kẻo tưởng là phần vừa mở ra
const BLUR_MS = 300 // lệnh đóng hẹn giờ của lần mất focus trước (onBlur + setTimeout) phải chạy hết, kẻo nó đóng hộ menu vừa mở
const RELOAD_MS = 3000 // màn mở lại: chờ đủ menu như lúc đầu (app vẽ bằng JS)
export const MENU_LIMIT = 12

// Chạy TRONG trang: đặt window.__uiMenus. Tự đủ, không dùng biến ngoài.
function install() {
  // Nhìn thấy được thật: tính cả lớp bọc bị ẩn (display, visibility, opacity 0)
  const shown = (el) => {
    if (!el?.isConnected) return false
    const r = el.getBoundingClientRect()
    if (!(r.width > 1 && r.height > 1) || getComputedStyle(el).visibility === 'hidden') return false
    for (let p = el; p; p = p.parentElement) if (getComputedStyle(p).opacity === '0') return false
    return el.checkVisibility?.() ?? true
  }
  const attr = (el, k) => String(el.getAttribute(k) || '').trim()
  const ROLES = '[role="menu"],[role="listbox"],[role="tree"],[role="grid"]'
  const pops = () => Array.from(document.querySelectorAll(`${ROLES},[popover]`)).filter(shown)
  const lifted = (el) => ['absolute', 'fixed'].includes(getComputedStyle(el).position)
  // Nổi trên trang: chính nó hoặc một lớp bọc (không bọc luôn cái nút) được đặt absolute/fixed
  const floats = (panel, trigger) => {
    for (let p = panel; p && p !== document.body && !p.contains(trigger); p = p.parentElement) if (lifted(p)) return true
    return false
  }
  // Tooltip không phải phần mở ra: chỉ để nhìn, không bấm được
  const isTip = (el) => el.matches('[role="tooltip"]') || !!el.querySelector(':scope > [role="tooltip"]') || getComputedStyle(el).pointerEvents === 'none'
  const tall = (el) => el.getBoundingClientRect().height >= innerHeight * 0.9
  const buttonOf = (m) => (m.details ? m.el.querySelector(':scope > summary') : m.el)
  const siblings = (t) => Array.from(t.parentElement?.children ?? []).filter((c) => c !== t)
  const panelOf = (m) => {
    const trigger = buttonOf(m)
    const named = attr(trigger, 'aria-controls').split(/\s+/).filter(Boolean).map((id) => document.getElementById(id))
    const near = siblings(trigger).filter((c) => m.details || !m.before.includes(c))
    // Phần nằm cạnh nút trước, rồi mới tới danh sách vẽ ở cuối trang: kẻo lấy nhầm ô chọn nằm trong khung vừa mở
    return [...named, ...near, ...pops().filter((p) => !m.before.includes(p))].find((p) => p && shown(p) && !isTip(p) && floats(p, trigger)) ?? null
  }

  const found = []
  const groups = new Set()
  for (const el of Array.from(document.querySelectorAll('details,[aria-haspopup],[aria-expanded]'))) {
    const details = el.tagName === 'DETAILS'
    const trigger = details ? el.querySelector(':scope > summary') : el
    if (!trigger || !shown(trigger) || el.closest('[inert],[aria-hidden="true"],[data-keep-open]')) continue
    if (details ? el.open : attr(el, 'aria-expanded') === 'true') continue // đang mở sẵn: không phải menu vừa bấm
    if (details && !Array.from(el.children).some((c) => c !== trigger && lifted(c))) continue // mục gập trong dòng chảy của trang
    const kind = details ? '' : attr(el, 'aria-haspopup')
    if (!details) {
      if (el.tagName === 'SUMMARY' || kind === 'dialog' || (kind === 'false' && !el.hasAttribute('aria-expanded'))) continue
      if (el.matches('input,textarea,select,:disabled,[aria-disabled="true"]')) continue
      if (el.tagName === 'A' && !/^(?:#|$)/.test(attr(el, 'href'))) continue
    }
    const text = (attr(trigger, 'aria-label') || String(trigger.innerText || trigger.textContent || '').replace(/\s+/g, ' ').trim() || attr(trigger, 'title')).slice(0, 60)
    const mark = `${trigger.tagName.toLowerCase()}${trigger.id ? `#${trigger.id}` : ''}${attr(details ? el : trigger, 'class').split(/\s+/).filter(Boolean).slice(0, 2).map((c) => `.${c}`).join('')}`
    // Menu lặp lại ở từng dòng của bảng là một thành phần: thử một cái đại diện
    const group = `${details}|${attr(trigger, 'class')}|${trigger.children.length}|${el.closest('tr,li,[role="row"]') ? 'row' : text}`
    if (groups.has(group)) continue
    groups.add(group)
    const shell = el.closest('header,footer,nav,aside,[role="banner"],[role="navigation"],[role="contentinfo"]')
    found.push({ el, details, sure: details || (!!kind && kind !== 'false'), label: text, hint: `<${mark}>`, shell: shell ? `${shell.tagName}|${group}` : '', before: [], panel: null })
  }

  window.__uiMenus = {
    list: () => found.map(({ label, hint, sure, shell }) => ({ label, hint, sure, shell })),
    // Đưa nút vào tầm nhìn, bỏ focus cũ; trả chỗ để bấm, null khi nút bị che
    aim: (i) => {
      const t = buttonOf(found[i])
      if (!t?.isConnected) return null
      document.activeElement?.blur?.()
      t.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'instant' })
      const r = t.getBoundingClientRect()
      const x = r.left + r.width / 2
      const y = r.top + r.height / 2
      const hit = document.elementFromPoint(x, y)
      return hit && (t === hit || t.contains(hit)) ? { x, y } : null
    },
    // Ngay trước khi bấm: nhớ thứ đang hiện sẵn (kể cả tooltip vừa hiện do rê chuột)
    note: (i) => {
      const m = found[i]
      m.before = [...pops(), ...siblings(buttonOf(m)).filter(shown)]
      m.panel = null
    },
    // Bấm bằng mã: nút không nhận focus, đúng như Safari
    poke: (i) => buttonOf(found[i])?.click(),
    isOpen: (i) => {
      const m = found[i]
      if (!m.el.isConnected) return false
      if (m.details) return m.el.open
      if (attr(m.el, 'aria-expanded') === 'false') return false // chính nút nói đã đóng
      return m.panel ? shown(m.panel) : attr(m.el, 'aria-expanded') === 'true' || !!panelOf(m)
    },
    // Sau khi mở: null = không phải lớp nổi (mục gập, khung giữ mở, ngăn kéo); còn lại { sure }
    settle: (i) => {
      const m = found[i]
      m.panel = panelOf(m)
      if (!m.panel || tall(m.panel) || m.panel.closest('[data-keep-open]')) return null
      // Danh sách phải là chính phần mở ra: khung bộ lọc có một ô chọn bên trong thì vẫn chỉ là khung
      const tallness = m.panel.getBoundingClientRect().height
      const isList = (el) => shown(el) && el.getBoundingClientRect().height >= tallness * 0.6
      return { sure: m.sure || m.panel.matches(ROLES) || Array.from(m.panel.querySelectorAll(ROLES)).some(isList) }
    },
    // Gập lại mục không phải menu, khỏi phải mở lại màn
    fold: (i) => {
      const m = found[i]
      if (m.details) m.el.open = false
      else if (attr(m.el, 'aria-expanded') === 'true') m.el.click()
    },
    // Một điểm trống để bấm ra ngoài: không thuộc menu, không bấm được, càng xa menu càng tốt
    outside: (i) => {
      const m = found[i]
      const box = m.panel.getBoundingClientRect()
      const HOT = 'a,button,input,select,textarea,label,summary,option,iframe,video,audio,[role="button"],[role="link"],[role="tab"],[role="menuitem"],[role="option"],[contenteditable],[onclick]'
      let best = null
      for (let a = 1; a < 16; a++) {
        for (let b = 1; b < 16; b++) {
          const x = Math.round((innerWidth * a) / 16)
          const y = Math.round((innerHeight * b) / 16)
          const hit = document.elementFromPoint(x, y)
          if (!hit || m.panel.contains(hit) || buttonOf(m).contains(hit) || (m.details && m.el.contains(hit))) continue
          if (hit.closest(HOT) || hit.closest(ROLES) || getComputedStyle(hit).cursor === 'pointer') continue
          const far = Math.hypot(Math.max(box.left - x, 0, x - box.right), Math.max(box.top - y, 0, y - box.bottom))
          if (far > 0 && (!best || far > best.far)) best = { x, y, far }
        }
      }
      return best && { x: best.x, y: best.y }
    },
  }
}

const INSTALL = `(${install.toString()})()`
const call = (name, ...args) => `window.__uiMenus.${name}(${args.map((a) => JSON.stringify(a)).join(',')})`
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

export async function probeMenus(page, { reset = async () => {}, limit = MENU_LIMIT, deadline = Infinity, seen = new Set() } = {}) {
  const ask = (name, ...args) => page.evaluate(call(name, ...args))
  const start = async () => {
    await page.evaluate(INSTALL)
    return (await ask('list')) ?? []
  }
  const until = async (i, open, ms) => {
    for (let left = ms; ; left -= POLL_MS) {
      if ((await ask('isOpen', i)) === open) return true
      if (left <= 0) return false
      await pause(POLL_MS)
    }
  }
  // Mở menu i; trả { sure } (lớp nổi), 'inline' (không phải menu), hoặc null (nút bị che, bấm không mở)
  const open = async (i, focused) => {
    const at = await ask('aim', i)
    if (!at) return null
    await page.mouse.move(at.x, at.y)
    await pause(focused ? HOVER_MS : Math.max(HOVER_MS, BLUR_MS))
    await ask('note', i)
    if (focused) await page.mouse.click(at.x, at.y)
    else await ask('poke', i)
    if (!(await until(i, true, OPEN_MS))) return null
    await pause(ARM_MS)
    return (await ask('settle', i)) ?? 'inline'
  }
  const pressOutside = async (i) => {
    const at = await ask('outside', i)
    if (!at) return null
    await page.mouse.click(at.x, at.y)
    return until(i, false, CLOSE_MS)
  }
  const pressEsc = async (i) => {
    await page.keyboard.press('Escape')
    return until(i, false, CLOSE_MS)
  }

  const home = page.url()
  const list = await start()
  // Mở lại màn; false = màn không về được như cũ
  const again = async () => {
    await reset()
    for (let left = RELOAD_MS; ; left -= POLL_MS * 2) {
      if ((await start()).length === list.length) return true
      if (left <= 0) return false
      await pause(POLL_MS * 2)
    }
  }

  const menus = []
  const untested = []
  const nameOf = (m) => m.label || m.hint
  // Menu ở khung chung chưa thử được thì màn sau thử lại, nhưng chỉ nêu tên một lần
  const miss = (menu, shell) => {
    if (shell && seen.has(`?${shell}`)) return
    if (shell) seen.add(`?${shell}`)
    untested.push(nameOf(menu))
  }
  let tried = 0
  let lost = false // không mở lại được màn ⇒ các menu sau chưa thử được
  for (let i = 0; i < list.length; i++) {
    const { shell, ...menu } = list[i]
    if (shell && seen.has(shell)) continue
    if (lost || tried >= limit || Date.now() > deadline) { miss(menu, shell); continue }
    tried++
    const result = { ...menu, outside: null, esc: null, unfocused: null }
    let real = false
    let done = true
    try {
      for (const [way, focused, press] of [['outside', true, pressOutside], ['esc', true, pressEsc], ['unfocused', false, pressOutside]]) {
        if (way === 'unfocused' && result.outside === false) break // cùng một lỗi, không báo hai lần
        const state = await open(i, focused)
        const menuUp = !!state && state !== 'inline'
        if (menuUp) {
          real = true
          result.sure = state.sure
          result[way] = await press(i)
        } else if (state) await ask('fold', i)
        // Còn mở (kẹt, hay không có chỗ trống để bấm) hoặc đã sang trang khác ⇒ mở lại màn cho sạch rồi mới thử tiếp
        if (page.url() !== home || (state && (await ask('isOpen', i)))) lost = !(await again())
        if (!state && way === 'outside') done = false // nút bị che (lớp chào, thông báo cookie) hay bấm không mở
        if (lost || (!menuUp && way === 'outside')) break
      }
    } catch {
      // Bấm làm trang chuyển đi giữa chừng: giữ kết quả đã có, nói rõ menu này chưa thử xong
      done = false
      lost = !(await again().catch(() => false))
    }
    if (!done) miss(menu, shell)
    else if (shell) seen.add(shell)
    if (real) menus.push(result)
  }
  return { menus, untested }
}

// Menus that close by themselves once the visitor turns to anything else on the page (no framework).

/** Open layers, the newest last: one Esc closes one layer */
const layers: object[] = []

/**
 * Calls `close` on a press, or the focus, landing where `inside` says no; returns what stops it.
 * `pointerdown`, not `click`: iOS sends the page no click for a tap on plain text. Not `focusout` alone either: Safari
 * does not focus a pressed button, so nothing loses the focus afterwards.
 */
export function onOutside(inside: (el: Element) => boolean, close: () => void): () => void {
  const check = (e: Event) => {
    if (!(e.target instanceof Element) || !inside(e.target)) close()
  }
  document.addEventListener('pointerdown', check, true)
  document.addEventListener('focusin', check)
  return () => {
    document.removeEventListener('pointerdown', check, true)
    document.removeEventListener('focusin', check)
  }
}

/**
 * While a menu is open: closes it on anything outside `root` and on Esc, which goes back to `button`; returns what stops it.
 * Esc is heard on the window (a menu opened with the mouse in Safari holds no focus), before any dialog around the menu, and
 * closes the newest layer only: whatever listens underneath sees `defaultPrevented`.
 */
export function autoClose(
  root: Element,
  button: HTMLElement | null,
  close: () => void
): () => void {
  const layer = {}
  layers.push(layer)
  const onKey = (e: KeyboardEvent) => {
    if (e.key !== 'Escape' || e.defaultPrevented || layers.at(-1) !== layer) return
    e.preventDefault()
    close()
    button?.focus({ preventScroll: true })
  }
  const stop = onOutside((el) => root.contains(el), close)
  window.addEventListener('keydown', onKey, true)
  return () => {
    stop()
    window.removeEventListener('keydown', onKey, true)
    const at = layers.indexOf(layer)
    if (at >= 0) layers.splice(at, 1)
  }
}

/** A native <details> used as a menu */
export function dropMenu(menu: HTMLDetailsElement | null): void {
  if (!menu) return
  let stop: (() => void) | undefined
  menu.addEventListener('toggle', () => {
    stop?.()
    stop = menu.open
      ? autoClose(menu, menu.querySelector('summary'), () => (menu.open = false))
      : undefined
  })
}

import { useEffect, useRef, type RefObject } from 'react'

/** Open layers, the newest last: one Esc closes one layer */
const layers: object[] = []

/**
 * Closes a box opened from a button once the user presses, or moves the focus, outside `root` (which holds both the button
 * and the box), and on Esc, which goes back to the button.
 * Not the button's onBlur: on a Mac the web view does not focus a pressed button, so it never loses the focus.
 * Esc closes the newest layer only: whatever listens underneath must skip an event with `defaultPrevented`.
 */
export function useDismiss(
  root: RefObject<HTMLElement | null>,
  open: boolean,
  close: () => void
): void {
  // A new `close` on every render must not move this layer to the top of the pile
  const latest = useRef(close)
  useEffect(() => {
    latest.current = close
  })
  useEffect(() => {
    if (!open) return
    const layer = {}
    layers.push(layer)
    const outside = (e: Event): void => {
      if (!root.current?.contains(e.target as Node)) latest.current()
    }
    const onKey = (e: KeyboardEvent): void => {
      if (e.key !== 'Escape' || e.defaultPrevented || layers.at(-1) !== layer) return
      e.preventDefault()
      root.current?.querySelector<HTMLElement>('[aria-expanded="true"]')?.focus()
      latest.current()
    }
    document.addEventListener('pointerdown', outside, true)
    document.addEventListener('focusin', outside)
    window.addEventListener('keydown', onKey, true)
    return () => {
      document.removeEventListener('pointerdown', outside, true)
      document.removeEventListener('focusin', outside)
      window.removeEventListener('keydown', onKey, true)
      layers.splice(layers.indexOf(layer), 1)
    }
  }, [root, open])
}

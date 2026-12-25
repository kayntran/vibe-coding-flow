// Phải bị bắt: 3 chỗ đóng menu bằng onBlur
import { useState } from 'react'

export function Export() {
  const [open, setOpen] = useState(false)
  const [menuOpen, setMenuOpen] = useState(false)
  const [picked, setOpenMenu] = useState<string | null>(null)
  return (
    <div>
      <button onClick={() => setOpen((o) => !o)} onBlur={() => setTimeout(() => setOpen(false), 150)} aria-expanded={open}>
        Xuất
      </button>
      <Button onClick={() => setMenuOpen(true)} onBlur={() => setMenuOpen(false)}>
        {String(menuOpen)}
      </Button>
      <button
        onClick={() => setOpenMenu('a')}
        onBlur={() => {
          setOpenMenu(null)
        }}
      >
        {picked}
      </button>
    </div>
  )
}

// Không được bắt: onBlur của ô nhập (lưu, thoát sửa tên, ô tìm có gợi ý) và menu dùng đoạn đóng chung
import { useRef, useState } from 'react'
import { useDismiss } from '@/shared/ui/use-dismiss'

export function Name({ save }: { save: (name: string) => void }) {
  const [editing, setEditing] = useState(false)
  const [open, setOpen] = useState(false)
  const [renameOpen, setRenameOpen] = useState(false)
  const root = useRef<HTMLDivElement>(null)
  useDismiss(root, open, () => setOpen(false))
  return (
    <div ref={root}>
      <button onClick={() => setOpen((o) => !o)} aria-expanded={open}>Xuất</button>
      <input onBlur={(e) => save(e.target.value)} onFocus={() => setOpen(false)} />
      <input onBlur={() => setEditing(false)} aria-hidden={!editing} />
      <input role="combobox" onFocus={() => setOpen(true)} onBlur={() => setTimeout(() => setOpen(false), 150)} />
      {renameOpen && <Input autoFocus onBlur={() => setRenameOpen(false)} />}
    </div>
  )
}

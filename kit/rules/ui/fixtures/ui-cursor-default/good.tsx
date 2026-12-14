import { cn } from '@/lib/utils'

export function MucMenu({ className }: { className?: string }) {
  return (
    <div role="menuitem" className={cn('relative flex cursor-pointer items-center data-[disabled]:cursor-default', className)}>
      <button className="disabled:cursor-not-allowed">Sửa</button>
      <span className="cursor-default-x">không phải lớp con trỏ</span>
    </div>
  )
}

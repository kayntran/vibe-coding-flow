import { cn } from '@/lib/utils'

export function MucMenu({ className }: { className?: string }) {
  return (
    <div role="menuitem" className={cn('relative flex cursor-default items-center gap-2', className)}>
      <button className="cursor-auto">Sửa</button>
    </div>
  )
}

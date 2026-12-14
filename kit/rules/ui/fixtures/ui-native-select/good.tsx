import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'

export function ChonTinh({ tinh }: { tinh: string[] }) {
  const selected = 'select' // chữ "select" trong chuỗi không phải ô chọn
  return (
    <Select name="tinh" data-x={selected}>
      <SelectTrigger>
        <SelectValue placeholder="Tỉnh" />
      </SelectTrigger>
      <SelectContent>
        {tinh.map((t) => (
          <SelectItem key={t} value={t}>
            {t}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}

import { NativeSelect } from '@/components/ui/native-select'

export function ChonTinh({ tinh }: { tinh: string[] }) {
  return (
    <div>
      <select name="tinh">
        {tinh.map((t) => (
          <option key={t}>{t}</option>
        ))}
      </select>
      <select name="trong" />
      <NativeSelect name="quan" />
    </div>
  )
}

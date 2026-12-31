#!/usr/bin/env node
// so-viec: xem và ghi sổ việc của phiên T3 đang chạy (hooks/lib/so-viec.mjs). Cách dùng cho AI: skill flow-viec.
//   xem [--het]                          việc đang làm, đang chờ, tin chưa ghi (--het: kèm việc đã xong, đã bỏ)
//   nhan <mã tin>[,<mã>…] [--viec "…"]… [--sua <số> "…"]… [--bo <số>]… [--khong "lý do"] [--gap]
//   them "việc" [--gap]                  thêm việc không gắn với tin nào
//   lam <số> · xong <số> "đã đổi gì, kiểm thế nào" · bo <số> "lý do" · cho <số> "ghi chú" [--user | --nen]
//   dung-het ["lý do"]                   user bảo dừng hết
//   doc <mã tin>                         nguyên văn tin, đọc từ T3 (dòng có khoá bị che)
//   chuyen <mã phiên nhận>               bàn giao việc còn mở
//   bat | tat | thu <mã phiên> [tat]     công tắc cho cả máy, hoặc riêng một phiên thử
// --phien <mã>: ghi vào phiên khác phiên đang chạy. Exit: 0 xong · 1 lỗi.
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import * as so from './lib/so-viec.mjs'
import { phienT3CuaCodex } from './lib/t3.mjs'

const DUNG = 'Dùng: so-viec.mjs xem|nhan|them|lam|xong|cho|bo|dung-het|doc|chuyen|bat|tat'

export function doiSo(argv) {
  const o = { _: [], viec: [], sua: [], bo: [] }
  const can = (i, co) => {
    if (argv[i] === undefined || argv[i].startsWith('--')) throw new Error(`${co} thiếu giá trị.`)
    return argv[i]
  }
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (a === '--viec') o.viec.push(can(++i, a))
    else if (a === '--sua') { o.sua.push([can(i + 1, a), can(i + 2, a)]); i += 2 } else if (a === '--bo') o.bo.push(can(++i, a))
    else if (a === '--khong') o.khong = argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[++i] : ''
    else if (a === '--phien') o.phien = can(++i, a)
    else if (['--gap', '--user', '--nen', '--het'].includes(a)) o[a.slice(2)] = true
    else if (a.startsWith('--')) throw new Error(`Không hiểu ${a}. ${DUNG}`)
    else o._.push(a)
  }
  return o
}

function inSo(s, het) {
  const nhom = (ten, ds) => (ds.length ? [`${ten}:`, ...ds.map((v) => `  ${so.dongViec(v)}`)] : [])
  const xong = s.het.filter((v) => v.trang_thai === 'xong')
  const out = [
    ...nhom('Đang làm', s.mo.filter((v) => v.trang_thai === 'dang-lam')),
    ...nhom('Tiếp theo', s.mo.filter((v) => v.trang_thai === 'cho' && !v.doi)),
    ...nhom('Đang đợi', s.mo.filter((v) => v.doi)),
    ...(s.tin.length ? ['Tin chưa ghi sổ:', ...s.tin.map((t) => `  ${t.dong}${t.hang ? ' (đang xếp hàng trong T3)' : ''}`)] : []),
    ...(het ? s.het.map((v) => `${so.TRANG_THAI[v.trang_thai]}: #${v.so} ${v.ten}${v.ghi_chu ? ` — ${v.ghi_chu}` : ''}`) : []),
    `Xong ${xong.length} · Còn ${s.mo.length}`,
  ]
  if (!s.bat) out.push('Sổ việc đang tắt cho phiên này. Bật: so-viec.mjs bat')
  return out.join('\n')
}

export function chay(argv, { env = process.env, ...o } = {}) {
  const [cmd, ...rest] = argv
  const a = doiSo(rest)
  const phien = a.phien ?? (phienT3CuaCodex(env.CODEX_THREAD_ID, o) || env.T3CODE_THREAD_ID)
  if (cmd === 'bat' || cmd === 'tat') { so.bat(cmd === 'bat', o); return `Sổ việc đã ${cmd === 'bat' ? 'bật' : 'tắt'} cho mọi phiên T3 trên máy này.` }
  if (cmd === 'thu') {
    if (!a._[0]) throw new Error('Thiếu mã phiên.')
    so.phienThu(a._[0], a._[1] !== 'tat', o)
    return 'Đã đổi phiên thử.'
  }
  if (!phien) throw new Error('Sổ việc chỉ chạy trong phiên T3 (thiếu T3CODE_THREAD_ID).')
  if (cmd === 'xem') return inSo(so.xem(phien, o), a.het)
  if (cmd === 'nhan') {
    const r = so.nhan(phien, (a._[0] ?? '').split(',').map((x) => x.trim()).filter(Boolean), a, o)
    return `Đã ghi: ${r.ket}.`
  }
  if (cmd === 'them') return `Đã thêm việc #${so.them(phien, a._[0], a, o)}.`
  if (cmd === 'dung-het') return `Đã dừng ${so.dungHet(phien, a._[0], o)} việc, giữ trong sổ chờ user.`
  if (cmd === 'doc') return so.doc(phien, a._[0] ?? '', o)
  if (cmd === 'chuyen') return `Đã chuyển ${so.chuyen(phien, a._[0], o)} việc còn mở.`
  const tt = { lam: 'dang-lam', xong: 'xong', cho: 'cho', bo: 'bo' }[cmd]
  if (!tt) throw new Error(DUNG)
  const v = so.doi(phien, a._[0], tt, a._[1], { doi: cmd === 'cho' ? (a.user ? 'user' : a.nen ? 'nen' : null) : null }, o)
  return `#${v.so} ${v.ten}: ${so.TRANG_THAI[tt]}.`
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { console.log(chay(process.argv.slice(2))) } catch (e) {
    process.stderr.write(`lỗi: ${e.message}\n`)
    process.exitCode = 1
  }
}

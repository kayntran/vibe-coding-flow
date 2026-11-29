#!/usr/bin/env node
// Công tắc và sổ của lớp bẻ lái worker [6xjz] (xem lib/be-lai.mjs).
//   node ~/.claude/hooks/be-lai.mjs xem [--ngay n]   số lần nhắc / nghe theo / qua bằng lý do theo vai (mặc định 7 ngày) + chế độ đang bật
//   node ~/.claude/hooks/be-lai.mjs nhac|chan|tat    đổi chế độ (chan = giai đoạn 2, chỉ bật khi user gật; tat = "tắt bẻ lái model")
import { getMode, report, setMode, shareLine } from './lib/be-lai.mjs'

const NAME = { nhac: 'nhắc (giai đoạn 1)', chan: 'chặn (giai đoạn 2)', tat: 'tắt' }

function run([cmd, ...args]) {
  if (['nhac', 'chan', 'tat'].includes(cmd) && !args.length) {
    setMode(cmd)
    console.log(`Bẻ lái model: ${NAME[cmd]}.`)
    return 0
  }
  if (cmd === 'xem') {
    const i = args.indexOf('--ngay')
    const days = i >= 0 ? Number(args[i + 1]) : 7
    if (!Number.isFinite(days) || days <= 0) { console.error('--ngay phải là số ngày > 0'); return 2 }
    console.log(`Chế độ: ${NAME[getMode()]}.`)
    const line = shareLine()
    if (line) console.log(line)
    const rows = report({ since: Date.now() - days * 86400000 })
    if (!rows.length) { console.log(`${days} ngày qua chưa có lần nhắc nào.`); return 0 }
    console.table(rows.map((r) => ({ 'Vai': r.role, 'Nhắc': r.nhac, 'Nghe theo ≤1h': r.ngheTheo, 'Qua bằng lý do': r.lyDo, 'Qua sau exit 4': r.exit4, 'Lý do gần đây': r.lyDoGan.join(' | ') })))
    return 0
  }
  console.error('Dùng: be-lai.mjs xem [--ngay n] | nhac | chan | tat')
  return 2
}

try { process.exitCode = run(process.argv.slice(2)) } catch (e) { console.error(e.message); process.exitCode = 1 }

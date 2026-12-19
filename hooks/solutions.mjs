#!/usr/bin/env node
// solutions: CLI rút kinh nghiệm (bài học ở <dự án>/docs/solutions). Thư viện: lib/solutions.mjs.
//   ghi <projectRoot> -          JSON từ stdin (hoặc JSON ngay trên dòng lệnh); thiếu vi_sao_khong_suy_ra ⇒ từ chối, exit 1
//   gap <projectRoot> <dang_loi> gặp lại: tăng lan + tai_phat; lan ≥ 2 mà chưa có máy kiểm ⇒ in đề xuất theo thang
//   ra-soat <projectRoot> [--days 30]  liệt kê bài học quá hạn rà soát
//   index <projectRoot>          sinh docs/solutions/INDEX.md
//   tim <projectRoot> <từ khoá…>  tìm bài học đã lưu khớp lỗi đang gặp (đọc trước khi sửa, flow-fix mục 0)
//   hoc <projectRoot>            đo và học: lỗi lặp chưa có máy kiểm, lượt test lặp/kẹt (.git/flow-gates/test-runs.jsonl), chi phí worker của dự án
// stdout: chữ cho người đọc; lỗi ⇒ exit 1 + một dòng stderr.
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { dongChiPhi, stats } from './lib/chi-phi.mjs'
import { gap, ghi, hocLines, index, raSoat, scan, tim } from './lib/solutions.mjs'

const USAGE = 'dùng: solutions.mjs <ghi <root> -|gap <root> <dang_loi>|ra-soat <root> [--days N]|index <root>|tim <root> <từ khoá…>|hoc <root>>'

// Sổ lượt chạy test của repo chứa root (flow-gate ghi ở <git common dir>/flow-gates) + tên dự án như chi-phi ghi (thư mục repo chính). Không phải repo ⇒ [].
function repoData(root) {
  const r = spawnSync('git', ['-C', root, 'rev-parse', '--show-toplevel', '--git-common-dir'], { encoding: 'utf8', windowsHide: true, timeout: 10000 })
  if (r.status !== 0) return { runs: [], project: path.basename(path.resolve(root)) }
  const [top, common] = r.stdout.trim().split(/\r?\n/)
  const commonAbs = path.resolve(root, common) // --git-common-dir tương đối thì tính từ thư mục chạy (-C root), không phải gốc repo
  const project = path.basename(path.basename(commonAbs) === '.git' ? path.dirname(commonAbs) : top)
  const runs = []
  for (const f of ['test-runs.jsonl.old', 'test-runs.jsonl']) {
    let text = ''
    try { text = fs.readFileSync(path.join(commonAbs, 'flow-gates', f), 'utf8') } catch { continue }
    for (const l of text.split('\n')) { try { if (l.trim()) runs.push(JSON.parse(l)) } catch { /* dòng hỏng */ } }
  }
  return { runs, project }
}
const oneLine = (s, max = 300) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, max)

function readJson(raw) {
  const s = raw === '-' ? fs.readFileSync(0, 'utf8') : raw
  if (s === undefined || s.trim() === '') throw new Error('thiếu JSON bài học (đưa qua stdin: ghi <root> -)')
  try { return JSON.parse(s) } catch { throw new Error('JSON bài học không đọc được') }
}

function run(argv) {
  const [cmd, root, ...rest] = argv
  const out = []
  if (!root) throw new Error(USAGE)
  if (cmd === 'ghi') {
    const r = ghi(root, readJson(rest[0]))
    out.push(`Đã ghi bài học: ${r.rel}`)
  } else if (cmd === 'gap') {
    if (!rest[0]) throw new Error(USAGE)
    const r = gap(root, rest[0])
    out.push(`Đã ghi nhận gặp lại "${r.dang_loi}": ${r.lan} lần (tái phát ${r.tai_phat})`, ...r.de_xuat)
  } else if (cmd === 'ra-soat') {
    const i = rest.indexOf('--days')
    const days = i >= 0 ? rest[i + 1] : undefined
    if (i >= 0 && (days === undefined || days === '')) throw new Error('--days cần một số')
    const list = raSoat(root, days === undefined ? {} : { days: Number(days) })
    if (!list.length) out.push('Không có bài học nào quá hạn rà soát.')
    else out.push(`${list.length} bài học quá hạn rà soát:`, ...list.map((b) => `- ${b.dang_loi} · rà gần nhất ${b.ra_soat} (${b.tuoi} ngày) · gặp ${b.lan} lần · máy kiểm: ${b.may_kiem} · ${b.file}`))
  } else if (cmd === 'tim') {
    const list = tim(root, rest.join(' '))
    if (!list.length) out.push('Chưa có bài học nào khớp ⇒ tìm nguyên nhân như mới (flow-fix mục 2).')
    else out.push(`${list.length} bài học khớp (đọc file, làm theo "cách tránh"; đúng lỗi cũ thì chạy gap):`, ...list.map((b) => `- ${b.dang_loi} · gặp ${b.lan} lần · máy kiểm: ${b.may_kiem} · ${b.tom_tat} · ${b.file}`))
  } else if (cmd === 'hoc') {
    const { runs, project } = repoData(root)
    out.push(...hocLines({ items: scan(root).items, runs, costs: stats({ project }), project, costLine: dongChiPhi }))
  } else if (cmd === 'index') {
    const r = index(root)
    out.push(r.bo_qua ? `Bỏ qua ${r.rel}: ${r.bo_qua}` : r.ghi ? `Đã sinh ${r.rel}` : `${r.rel} đã mới nhất`)
  } else throw new Error(USAGE)
  return out
}

try {
  process.stdout.write(`${run(process.argv.slice(2)).join('\n')}\n`)
} catch (e) {
  process.stderr.write(`lỗi: ${oneLine(e?.message ?? e)}\n`)
  process.exitCode = 1
}

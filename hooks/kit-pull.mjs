#!/usr/bin/env node
// kit-pull: kéo bản kit mới từ GitHub về máy này — chỉ khi an toàn, không bao giờ làm mất gì.
//   node kit-pull.mjs [thư mục kit]   (mặc định = thư mục cha của hooks/)
// Hook mở phiên (session-start) kích chạy nền tách rời, tối đa mỗi giờ một lần; chạy tay cũng được.
// Chỉ kéo khi: là repo git, đang ở nhánh main, không có file đang theo dõi bị sửa dở, và bản trên GitHub đi TRƯỚC bản máy này
// (fast-forward). Máy đang có commit chưa đẩy, lệch nhánh, sửa dở ⇒ bỏ qua, ghi lý do. In một dòng kết quả.
import { spawnSync } from 'node:child_process'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const git = (dir, ...args) => {
  const r = spawnSync('git', ['-C', dir, ...args], { encoding: 'utf8', windowsHide: true, timeout: 60_000 })
  return { ok: r.status === 0, out: (r.stdout || '').trim(), err: (r.stderr || '').trim() }
}

export function kitPull(dir) {
  if (!git(dir, 'rev-parse', '--is-inside-work-tree').ok) return 'bỏ qua: không phải repo git'
  const branch = git(dir, 'branch', '--show-current').out
  if (branch !== 'main') return `bỏ qua: đang ở nhánh "${branch || '(không nhánh)'}", không phải main`
  if (git(dir, 'status', '--porcelain', '--untracked-files=no').out) return 'bỏ qua: có file đang sửa dở'
  const f = git(dir, 'fetch', '-q', 'origin', 'main')
  if (!f.ok) return `bỏ qua: không lấy được bản trên GitHub (${f.err.split('\n')[0] || 'lỗi mạng'})`
  const head = git(dir, 'rev-parse', 'HEAD').out
  const remote = git(dir, 'rev-parse', 'FETCH_HEAD').out
  if (head === remote) return 'đã mới nhất'
  if (git(dir, 'merge-base', '--is-ancestor', remote, head).ok) return 'bỏ qua: máy này có commit chưa đẩy lên'
  if (!git(dir, 'merge-base', '--is-ancestor', head, remote).ok) return 'bỏ qua: máy này và GitHub đã rẽ nhánh khác nhau'
  const m = git(dir, 'merge', '--ff-only', '-q', remote)
  if (!m.ok) return `bỏ qua: kéo về lỗi (${m.err.split('\n')[0]})`
  return `đã kéo bản mới: ${git(dir, 'log', '--oneline', '-1').out}`
}

const SELF = fileURLToPath(import.meta.url)
if (process.argv[1] && path.resolve(process.argv[1]) === SELF) {
  console.log(`${new Date().toISOString()} ${kitPull(path.resolve(process.argv[2] || path.join(path.dirname(SELF), '..')))}`)
}

// Đọc 1 câu "Lõi sản phẩm" (loi_san_pham) từ front matter của docs/BUSINESS.md (chỉ khi trang_thai: da-duyet).
// Chỉ đọc phần đầu file (≤ 8 KB), KHÔNG đi theo symlink/junction, KHÔNG đọc thân file sau front matter.
// Dự án cũ không có BUSINESS.md hoặc chưa có trường loi_san_pham ⇒ trả null (tương thích 100%).
import fs from 'node:fs'
import path from 'node:path'

const MAX_HEAD = 8 * 1024
const MAX_CORE = 160

const lower = (p) => (process.platform === 'win32' ? p.toLowerCase() : p)
function inside(parent, child) {
  const rel = path.relative(lower(parent), lower(child))
  return rel !== '' && !rel.startsWith('..') && !path.isAbsolute(rel)
}

function readHead(file) {
  let fd
  try { fd = fs.openSync(file, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0)) } catch { return null }
  try {
    if (!fs.fstatSync(fd).isFile()) return null
    const buf = Buffer.alloc(MAX_HEAD)
    const n = fs.readSync(fd, buf, 0, MAX_HEAD, 0)
    return buf.toString('utf8', 0, n).replace(/^\uFEFF/, '')
  } finally {
    fs.closeSync(fd)
  }
}

/** Trích loi_san_pham từ nội dung đầu BUSINESS.md (chỉ khi trang_thai: da-duyet). */
export function parseProductCore(text) {
  if (typeof text !== 'string' || !text) return null
  const fm = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text.normalize('NFC'))?.[1]
  if (!fm) return null
  const status = /^trang_thai[ \t]*:[ \t]*["']?([a-z-]+)/m.exec(fm)?.[1]
  if (status !== 'da-duyet') return null
  const raw = /^loi_san_pham[ \t]*:[ \t]*(.+)$/m.exec(fm)?.[1]
  if (!raw) return null
  // Bỏ chú thích cuối dòng kiểu `# ...` khi không nằm trong chuỗi có dấu nháy, rồi bỏ nháy bao ngoài và ký tự điều khiển.
  let val = raw.trim()
  if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
    val = val.slice(1, -1)
  } else {
    val = val.replace(/[ \t]+#.*$/, '')
  }
  val = val.replace(/[\u0000-\u001F\u007F-\u009F]+/g, ' ').replace(/\s+/g, ' ').trim()
  if (!val || /^<.+>$/.test(val) || /^(?:none|null|n\/a|—|-)$/i.test(val)) return null
  return val.length > MAX_CORE ? `${val.slice(0, MAX_CORE - 1)}…` : val
}

/** Đọc loi_san_pham từ <repoTop>/docs/BUSINESS.md; không có / symlink ra ngoài / nháp ⇒ null. */
export function readProductCore(top) {
  if (typeof top !== 'string' || !top) return null
  const file = path.join(top, 'docs', 'BUSINESS.md')
  try {
    const st = fs.lstatSync(file)
    if (!st.isFile()) return null
    const docsExpected = path.join(fs.realpathSync.native(top), 'docs')
    const fileReal = fs.realpathSync.native(file)
    if (!inside(docsExpected, fileReal)) return null
  } catch {
    return null
  }
  return parseProductCore(readHead(file))
}

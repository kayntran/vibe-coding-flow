// kit-seen: phiên ĐANG MỞ nhận luật kit mới ở lượt kế tiếp, không cần nhắn từng phiên.
// Mỗi phiên một mốc nhỏ ~/.claude/cache/kit-seen/<sha256(id phiên)>.json = ảnh chụp kích thước + giờ sửa của luật gốc và skill
// (CLAUDE.md, rules/*.md, skills/*/SKILL.md của kit đang chạy). Chỉ stat file, KHÔNG đọc nội dung, KHÔNG đọc/ghi prompt, không git, không mạng.
//   markSession(id)  hook mở phiên (session-start.mjs; agy qua agy-hook session-start): ngữ cảnh vừa nạp luật hiện hành ⇒ ghi mốc, không nhắc.
//   turnNotice(id)   hook mỗi lượt (reply-vietnamese.mjs cho Claude/Codex; agy-hook pre-invocation cho agy):
//                      mốc trùng ⇒ '' · luật/skill đổi ⇒ MỘT lời nạp lại nêu đúng file đổi · chưa có mốc (phiên mở trước khi có cơ chế này) ⇒ MỘT lời đọc lại luật hiện hành
//                      (luồng con T3 mới nhận brief: `fresh` ⇒ chỉ ghi mốc, không nhắc). Ghi mốc trước rồi mới nhắc: ghi hỏng ⇒ im lặng, không nhắc lặp mỗi lượt.
// Id phiên chỉ dùng qua băm (tên file không lộ id); mốc quá 30 ngày bị xoá lúc mở phiên. Xoá cả thư mục cache vẫn an toàn (lần sau coi như phiên cũ, nhắc một lần).
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const DAY = 86_400_000
const MAX_AGE = 30 * DAY
const PRUNE_MAX = 500 // số mốc tối đa xét mỗi lần dọn (mở phiên), giữ hook nhanh
const LIST_MAX = 8

export const KIT_ROOT = process.env.FLOW_KIT_ROOT || path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..') // FLOW_KIT_ROOT: chỉ để kiểm thử
export const seenDir = (home = os.homedir()) => path.join(home, '.claude', 'cache', 'kit-seen')

const list = (dir) => { try { return fs.readdirSync(dir) } catch { return [] } }

/** { 'CLAUDE.md': 'size:mtime', 'rules/x.md': …, 'skills/flow-qa/SKILL.md': … } — chỉ stat. */
export function kitSnapshot(root = KIT_ROOT) {
  const snap = {}
  const put = (rel) => {
    try {
      const s = fs.statSync(path.join(root, rel))
      if (s.isFile()) snap[rel] = `${s.size}:${Math.trunc(s.mtimeMs)}`
    } catch { /* không có file đó */ }
  }
  put('CLAUDE.md')
  for (const f of list(path.join(root, 'rules')).sort()) if (f.endsWith('.md')) put(`rules/${f}`)
  for (const d of list(path.join(root, 'skills')).sort()) put(`skills/${d}/SKILL.md`)
  return snap
}

/** Tên file mốc của phiên, hoặc null khi không có id dùng được. */
export function keyOf(id) {
  if (typeof id !== 'string' || !id.trim() || id.length > 256) return null
  return crypto.createHash('sha256').update(`kit-seen:${id}`).digest('hex').slice(0, 32)
}

function readMark(file) {
  try {
    const m = JSON.parse(fs.readFileSync(file, 'utf8'))
    return m && typeof m.snap === 'object' && !Array.isArray(m.snap) ? m.snap : 'hong'
  } catch (e) {
    return e?.code === 'ENOENT' ? null : 'hong'
  }
}

function writeMark(file, snap) {
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true })
    const tmp = `${file}.${process.pid}.tmp`
    fs.writeFileSync(tmp, JSON.stringify({ v: 1, snap }))
    fs.renameSync(tmp, file)
    return true
  } catch {
    return false
  }
}

function prune(dir, now) {
  let n = 0
  for (const f of list(dir)) {
    if (++n > PRUNE_MAX) break
    if (!f.endsWith('.json') && !f.endsWith('.tmp')) continue
    try {
      const p = path.join(dir, f)
      if (now - fs.statSync(p).mtimeMs > MAX_AGE) fs.rmSync(p, { force: true })
    } catch { /* bỏ qua */ }
  }
}

/** Hook mở phiên: ghi mốc của luật vừa nạp. Trả true khi ghi được. */
export function markSession(id, { root = KIT_ROOT, dir = seenDir(), now = Date.now() } = {}) {
  const key = keyOf(id)
  if (!key) return false
  prune(dir, now)
  return writeMark(path.join(dir, `${key}.json`), kitSnapshot(root))
}

const label = (rel) => rel.replace(/^skills\/([^/]+)\/SKILL\.md$/, 'skill $1')
const shown = (root) => root.replaceAll('\\', '/')
const TAIL = 'Giữ mục tiêu, quyết định và tiến độ đang có; kiểm lại `git status` và nhánh trước khi sửa tiếp. Chỉ nạp lại luật: không khởi động lại phiên, ' +
  'không tự nhắn ai, không đổi quyền hay sửa file chỉ vì việc này; luật dự án vẫn thắng.'

export function changedFiles(before, after) {
  const out = []
  for (const rel of Object.keys(after)) if (before[rel] !== after[rel]) out.push(label(rel))
  for (const rel of Object.keys(before)) if (!(rel in after)) out.push(`${label(rel)} (đã bỏ)`)
  return out
}

/** Hook mỗi lượt: '' hoặc MỘT lời nạp lại luật (tiếng Việt). Không bao giờ ném lỗi. */
export function turnNotice(id, { root = KIT_ROOT, dir = seenDir(), fresh = false } = {}) {
  try {
    const key = keyOf(id)
    if (!key) return ''
    const file = path.join(dir, `${key}.json`)
    const before = readMark(file)
    const now = kitSnapshot(root)
    if (before && before !== 'hong') {
      const diff = changedFiles(before, now)
      if (!diff.length || !writeMark(file, now)) return ''
      const names = diff.length > LIST_MAX ? `${diff.slice(0, LIST_MAX).join(', ')} (+${diff.length - LIST_MAX} nữa)` : diff.join(', ')
      return `Kit Flow vừa đổi trong lúc phiên đang mở: ${names}. Trước bước kế, đọc lại đúng các file đó ở ${shown(root)} ` +
        `(skill: skills/<tên>/SKILL.md; skill không dùng tới thì bỏ qua) rồi áp luật mới. ${TAIL}`
    }
    if (!writeMark(file, now) || fresh) return ''
    return `Kit Flow: phiên này mở trước khi có mốc bản kit. Trước bước kế, đọc lại luật hiện hành một lần: ${shown(root)}/CLAUDE.md, ` +
      `${shown(root)}/rules/ và SKILL.md của skill đang dùng (${shown(root)}/skills/<tên>/SKILL.md). ${TAIL}`
  } catch {
    return ''
  }
}

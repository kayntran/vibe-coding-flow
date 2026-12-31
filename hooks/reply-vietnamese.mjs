// UserPromptSubmit: nhắc Claude mỗi lượt rằng mọi câu trả lời cho user phải bằng tiếng Việt.
// Giữ một dòng ngắn: chèn vào MỌI lượt nên mỗi chữ thừa nhân lên theo số lượt chat; luật đủ nằm ở CLAUDE.md.
// Luồng con T3 (delegate_task) nhận brief dạng "[T3 Code: the agent in T3 thread … sent this message]" ⇒ thêm lời dặn đó là việc được giao [445w]:
// Codex trong T3 không nhận ngữ cảnh của hook mở phiên, chỉ hook theo tin nhắn này tới được nó (đo 2026-12-03).
// Phiên đang mở mà luật/skill của kit vừa đổi (kit-pull, cài lại) ⇒ thêm MỘT lời nạp lại luật (lib/kit-seen.mjs, theo session_id; prompt không được ghi đi đâu).
import fs from 'node:fs'
import { turnNotice } from './lib/kit-seen.mjs'
import { T3_CHILD_NOTICE, ganPhienT3, t3Session } from './lib/t3.mjs'

let input = null
try { input = JSON.parse(fs.readFileSync(0, 'utf8')) } catch {}
const prompt = String(input?.prompt ?? '')
ganPhienT3(input)
const session = t3Session()
const child = session.child && prompt.includes('[T3 Code: the agent in T3 thread')
const kit = turnNotice(input?.session_id, { fresh: child })
let lead
if (session.inT3 && !session.child) {
  try {
    const { coordinatorNotice, teamHint } = await import('./lib/t3-coordinators.mjs')
    lead = [teamHint(prompt), coordinatorNotice(session.threadId)].filter(Boolean).join('\n')
  } catch { lead = null } // T3 cũ, nguồn bận: không làm mất lời nhắc tiếng Việt.
}
// Sổ việc [spme]: nhắc việc đang mở và tin chưa ghi, chỉ trong T3 và khi đã bật. Hỏng thì nói ra, không chặn tin.
let viec = ''
if (session.inT3) {
  try {
    const { khiTin } = await import('./lib/so-viec.mjs')
    viec = khiTin(session.threadId, prompt)
  } catch (e) { viec = `Sổ việc tạm không đọc được (${e.message}). Tự nhớ các việc user giao trong phiên, đừng bỏ sót.` }
}
process.stdout.write(JSON.stringify({
  hookSpecificOutput: {
    hookEventName: 'UserPromptSubmit',
    additionalContext: 'Trả lời user bằng tiếng Việt (cả AskUserQuestion); code, tên file, lệnh, chữ trên UI giữ nguyên.' +
      (child ? `\n${T3_CHILD_NOTICE}` : '') + (kit ? `\n${kit}` : '') + (lead ? `\n${lead}` : '') + (viec ? `\n${viec}` : ''),
  },
}))

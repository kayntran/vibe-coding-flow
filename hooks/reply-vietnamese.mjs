// UserPromptSubmit: nhắc Claude mỗi lượt rằng mọi câu trả lời cho user phải bằng tiếng Việt.
// Giữ một dòng ngắn: chèn vào MỌI lượt nên mỗi chữ thừa nhân lên theo số lượt chat; luật đủ nằm ở CLAUDE.md.
// Luồng con T3 (delegate_task) nhận brief dạng "[T3 Code: the agent in T3 thread … sent this message]" ⇒ thêm lời dặn đó là việc được giao [445w]:
// Codex trong T3 không nhận ngữ cảnh của hook mở phiên, chỉ hook theo tin nhắn này tới được nó (đo 2026-12-03).
import fs from 'node:fs'
import { T3_CHILD_NOTICE, t3Session } from './lib/t3.mjs'

let prompt = ''
try { prompt = String(JSON.parse(fs.readFileSync(0, 'utf8'))?.prompt ?? '') } catch {}
const child = t3Session().child && prompt.includes('[T3 Code: the agent in T3 thread')
process.stdout.write(JSON.stringify({
  hookSpecificOutput: {
    hookEventName: 'UserPromptSubmit',
    additionalContext: 'Trả lời user bằng tiếng Việt (cả AskUserQuestion); code, tên file, lệnh, chữ trên UI giữ nguyên.' + (child ? `\n${T3_CHILD_NOTICE}` : ''),
  },
}))

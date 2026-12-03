// UserPromptSubmit: nhắc Claude mỗi lượt rằng mọi câu trả lời cho user phải bằng tiếng Việt.
// Giữ một dòng ngắn: chèn vào MỌI lượt nên mỗi chữ thừa nhân lên theo số lượt chat; luật đủ nằm ở CLAUDE.md.
process.stdout.write(JSON.stringify({
  hookSpecificOutput: {
    hookEventName: 'UserPromptSubmit',
    additionalContext: 'Trả lời user bằng tiếng Việt (cả AskUserQuestion); code, tên file, lệnh, chữ trên UI giữ nguyên.',
  },
}))

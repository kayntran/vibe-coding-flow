# Gộp nhiều làn song song

1. Mỗi làn đã qua `lane-check audit` (không có file ngoài scope) — xem skill `flow-team`.
2. Dò xung đột cả bộ một lần: `node ~/.claude/hooks/lane-check.mjs conflicts --base <nhánh-tích-hợp> <làn1> <làn2> …` ⇒ in cặp xung đột +
   **thứ tự gộp gợi ý**. Hai làn xung đột ⇒ gộp nối tiếp, làn sau rebase lên nhánh tích hợp rồi test lại trước khi gộp; không gộp song song.
3. Gộp từng làn vào **nhánh tích hợp** của tính năng (không vào main) theo thứ tự đó, kết hợp thứ tự phụ thuộc (contract → backend →
   frontend → test → docs), chạy test giữa mỗi lần gộp.
4. Trên nhánh tích hợp: test đủ bộ + `flow-qa` các luồng chính + `flow-review` MỘT lần cho cả nhánh. Kiểm liên chức năng trên bản đã ghép:
   luồng chính đi qua phần của nhiều làn, và `node ~/.claude/hooks/flow-check.mjs --dir <worktree tích hợp>` (có `docs/arch.json` thì gồm
   `arch-sync`/`arch-size`: ranh giới module đã chốt không bị lệch sau khi ghép). Lệch ⇒ sửa trên nhánh tích hợp trước khi gộp vào main.
5. Rồi gộp nhánh tích hợp vào main theo mục "Một nhánh" của SKILL.md (gồm bước đóng sổ). Xong: dọn từng worktree làn theo `flow-worktree`
   (hoặc `node ~/.claude/hooks/wt-env.mjs prune`).

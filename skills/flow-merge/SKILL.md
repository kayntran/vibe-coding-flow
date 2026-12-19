---
name: flow-merge
description: Gộp nhánh, đóng sổ, tự push và tự dọn sạch. Dùng khi đã xanh hoặc "gộp đi", "merge", "push lên". KHÔNG gộp khi thiếu kiểm bắt buộc hay phát hành.
---

# Flow — gộp

**Tự gộp, tự push và tự dọn khi đủ bằng chứng kiểm bắt buộc — KHÔNG hỏi gộp, KHÔNG hỏi dọn bản đã gộp sạch (kể cả hỏi thầm cuối tin)** [p126]: đủ dấu test, QA (nếu đụng UI) và soát cuối (lỗi nặng tự sửa ≤ 2 vòng theo `flow-review`) ⇒ tự gộp, tự push (mặc định `origin main`; đẩy tất cả remote nếu repo có nhiều remote và user yêu cầu đẩy hết) và tự dọn ngay, báo một dòng. Chỉ dừng ở cột trái bảng dưới; user đã dặn "khoan gộp" ⇒ chờ. Nhánh chính tên `master`/khác ⇒ thay `main` tương ứng.

**Luật gộp riêng của repo thắng.** Đọc `CLAUDE.md`, `AGENTS.md`, tài liệu đóng góp của dự án trước. Repo ghi rõ phải đi qua PR, nhánh
trung gian hoặc bot gộp ⇒ làm theo và dừng đúng ở phần repo giao; không suy đoán điều này từ tên nhánh hay việc thiếu CI.

## Khi nào dừng, khi nào không

| Dừng, hỏi user một câu đời thường | Tự xử lý, không dừng |
|---|---|
| Xung đột phải chọn hành vi đúng | Xung đột cơ học (import, cùng thêm dòng) |
| Có file lạ không thuộc việc mình trong commit | Viết commit, lời báo sau gộp |
| Đỏ do việc mình (2 lần không qua) hoặc lỗi nặng sau 2 vòng sửa | Đỏ do việc mình sửa được; đỏ sẵn từ trước (báo 1 dòng, gộp) |
| Muốn sửa phải đổi hành vi ngoài yêu cầu | File dở của phiên khác ở bản chính (giữ nguyên); trùng tên (cất sao lưu) |
| Commit lạ sẽ bị đẩy kèm · đụng tiền/mất dữ liệu thật | Màn mới đủ tự kiểm QA/UI (không chờ duyệt giao diện thường) |
| User yêu cầu xem trước mà chưa duyệt, hoặc thiếu kiểm không chạy được (gồm UI chưa xem trên app thật) | |

Thiếu kiểm không phải lý do dừng: test/review/QA AI tự làm (AI ngoài hết lượt ⇒ `code-reviewer`), vẫn kẹt mới hỏi một câu. Không đưa lệnh cho user chép.

## Một nhánh

1. **Thử xung đột trước, chưa đổi gì:** ghim đích MỘT lần `git rev-parse main` (= `<B>`; phiên khác có thể đẩy thêm vào main giữa
   chừng), rồi `git merge-tree --write-tree <B> HEAD`. Thoát 1 ⇒ có xung đột; đọc danh sách file để biết nên xử lý thế nào
   trước khi bắt tay.
2. Trong worktree: `git rebase <B>` (xung đột xử lý trên nhánh) → `git reset --soft <B>` → `git diff --cached --stat <B>` chỉ gồm
   file của việc mình (lạ ⇒ dừng, đừng commit) → `git commit`. **Mỗi việc đúng một commit**, dòng đầu tả việc đó theo quy ước dự án,
   không thêm dòng tác giả AI (Co-Authored-By…). Không tách commit theo loại. Phiên đang cô lập trong worktree: mỗi lệnh git một dòng, không
   `cd "$X" && git …` (harness từ chối).
3. **Test ĐỦ BỘ sau rebase** — trừ khi đã có [1osp]: `node ~/.claude/hooks/flow-gate.mjs status` báo `test: có (đúng bản code này…)` ⇒ dùng lại; khác đi ⇒ `test-runner` chạy qua `node ~/.claude/hooks/flow-gate.mjs stamp test -- <lệnh đủ bộ>`. Đỏ do việc mình ⇒ sửa trên nhánh; đỏ sẵn từ trước ⇒ báo 1 dòng, gộp. Kẹt không chạy được test/review/QA ⇒ hỏi 1 câu, user vẫn muốn gộp thì ghi phần kiểm bù. User từng bảo bỏ test hoặc review chấp nhận lỗi ⇒ nhắc 1 dòng.
   Kit (`~/.claude`) đụng `hooks/`, `install.*`, `kit/` ⇒ chạy thêm `node ~/.claude/hooks/mac-check.mjs` (macOS Devin — `flow-devin`; exit 3 = Devin bận ⇒ báo 1 dòng, không chặn). Diff chỉ có skill/agent/docs ⇒ chạy test cấu trúc (`skills-structure`, `claude-md`); bộ đủ kit là `node --test $(git ls-files '*.test.mjs')`.
   Cổng chặn cứng `flow-gate.mjs`: không gộp khi thiếu `review`/`qa`/`test`, thiếu `review-doc-lap` (diff đụng quyền/tiền/migration chưa có lượt soát độc lập cho đúng bản), hoặc còn lỗi review / bằng chứng `P-nn` / bằng chứng quyền; kẹt kiểm không thể chạy (ngoài lỗi review, P-nn, bằng chứng quyền) và user duyệt rõ ngoại lệ đúng cặp commit ⇒ `git -c flow.approvedMissing=<from>.<head>.<missing> merge --ff-only <head>`.
   Luồng tự làm (giao cả app, `flow-away`): trước khi gộp chạy `node ~/.claude/hooks/flow-gate.mjs verify <nhánh>` ở nhánh chính; không push commit code thẳng nhánh chính chưa qua cổng này.
   Rebase đổi nội dung diff ⇒ chạy lại `flow-review` (và `flow-qa` nếu đụng UI) phần đổi.
4. Về nhánh chính (`ExitWorktree` `"keep"` nếu dùng worktree), soi `git worktree list` + file phiên khác đang đổi, rồi `git merge --ff-only <branch>`. File trùng tên của phiên khác giữ nguyên và hỏi; còn lại cất sao lưu rồi gộp.
5. **Đóng sổ (sau gộp, trước push):** Có `docs/specs/<YYYY-MM-DD>-<slug>/progress.md` ⇒ chạy `node ~/.claude/hooks/lib/so-chot.mjs xong <projectRoot> <YYYY-MM-DD>-<slug>` (ghi xong, cất kho ✅ phạm vi tính năng, sinh INDEX/ROADMAP; KHÔNG sửa progress.md bằng Edit). Có chạy `flow-impact` ⇒ cập nhật `docs/feature-map.md`. Commit đóng sổ kèm `docs/IDEAS.md` (nếu có dòng mới).
6. **Rút kinh nghiệm (cùng commit đóng sổ):** điều qua durable bar ⇒ `node ~/.claude/hooks/solutions.mjs ghi <projectRoot> -` (JSON qua stdin). Trùng lỗi cũ ⇒ `solutions.mjs gap <projectRoot> <dang_loi>`; lặp lần 2 chưa có máy kiểm ⇒ hỏi theo thang nó in; báo 1 dòng.
7. **Điểm lưu (sau gộp):** `node ~/.claude/hooks/luu.mjs tao <projectRoot> "<việc vừa xong>" --chi-moc` (tag cục bộ; luôn `--chi-moc` kẻo gom nhầm file dở của phiên khác). Gộp vào câu báo kết quả.
8. **Trước khi push:** `git log --oneline origin/main..main`. Ngoài commit của mình còn commit khác chưa push (của phiên khác/việc cũ) ⇒
   liệt kê cho user, hỏi có push kèm không — push là đẩy tất cả. Còn lại tự `git push origin main` không hỏi (nếu repo có nhiều remote và user yêu cầu đẩy hết thì đẩy tất cả remote).
9. **Tự dọn ngay, không hỏi (kể cả hỏi thầm cuối tin):** đứng ở `<projectRoot>`, chạy `node ~/.claude/hooks/don.mjs "<đường worktree>"` cho từng worktree vừa gộp (kể cả worktree của luồng con `delegate_task`) + `node ~/.claude/hooks/don.mjs --worktrees <projectRoot>` (tự dọn mọi bản đã gộp sạch trong cả `.claude/worktrees/` lẫn `~/.t3/worktrees/`), dọn thư mục tạm của việc [12e1], `git branch -d <branch>`, `wt-env.mjs release`. Bản còn việc dở/chưa gộp/`locked` thì giữ im, không hỏi user.
10. Thứ tự cố định: gộp → `so-chot.mjs xong` → commit → push → dọn worktree. Bị ngắt giữa chừng ⇒ chạy lại từ bước 5.
11. `merge --ff-only` bị từ chối ⇒ không ép, không stash hộ, không đụng file dở của phiên khác.

## Sau push

CI đỏ ⇒ Agent `debugger`, sửa trên nhánh mới theo skill `flow-fix`.
Báo user theo khuôn: đã gộp gì · người dùng thấy gì khác · phần chưa kiểm · muốn bỏ thì nói "quay về lúc trước <việc>" (điểm lưu bước 7). Gộp chưa phải phát hành: không trình bày như app đã lên mạng,
và không tự phát hành; muốn lên mạng là việc riêng, phải hỏi.

## Không được

- Xoá worktree/branch còn commit chưa gộp, còn code sửa dở chưa lưu, có file nhạy cảm (`.env`/DB) hoặc đang `locked`. (Bản đã gộp sạch và hết dùng thì tự dọn luôn kể cả do AI phụ/phiên cũ tạo.)
- `git push --force` lên nhánh chính, `git reset --hard` ở thư mục chính.

## Đọc khi cần

- `references/nhieu-lan-song-song.md` — đọc khi gộp nhiều làn song song (vào nhánh tích hợp, không vào main)
- `references/tinh-huong-git.md` — đọc khi file trùng tên, bị ngắt giữa chừng, `--ff-only` bị từ chối, CI đỏ

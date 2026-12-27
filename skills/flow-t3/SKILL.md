---
name: flow-t3
description: Điều phối trong T3 Code (delegate_task mặc định shared, chia làn, máy phụ, mở app). Dùng khi giao AI phụ, nhắn/bàn giao ở T3. KHÔNG dùng ngoài T3.
user-invocable: false
---

# Điều phối trong T3 Code

[445w] Chỉ trong T3. Theo `flow-team` về vai, brief, receipt, thang leo. Nạp công cụ T3 qua ToolSearch.
Gọi `orchestrator_capabilities` một lần trước `delegate_task` đầu tiên. Viết gọn cho điện thoại. T3 tự dự phòng khi Claude chính hết lượt.

Đổi phiên điều phối theo yêu cầu user ⇒ `flow-sessions`. Dữ liệu dự án và lỗi ⇒ `references/dieu-phoi.md`.

## Giao AI phụ: luồng con, chạy song song [c2sg] [jp99]

1. `coder*`, `reviewer`, `security-reviewer`, `researcher`, `recon`, `test-runner`, `debugger` bắt buộc chạy
   `node ~/.claude/hooks/t3.mjs giao <vai> --lan <n> --viec <mã-duy-nhất>` rồi `delegate_task`. Xem `references/dieu-phoi.md` trước khi giao.
   Để bộ chọn tự chọn chế độ. Việc nhỏ (`coder-mini`, `coder-lite`, `test-runner`, `recon`) chạy tiết kiệm ngay. Vai khác tiếp tục đối chiếu.
   Không hạ vai của việc khó để tiết kiệm. Chỉ thay bằng Agent Claude khi user chỉ định hoặc hết bước ngoài.
2. `delegate_task` với `target` = `buoc[0].target`; `isolation: "shared"` cho vai chỉ đọc và làn viết có `scope=` không giao nhau (người
   điều phối kiểm và commit chung); `"worktree"` chỉ khi sửa chồng file, đụng build/dev-server/DB/cài gói hoặc user đòi nhánh/PR riêng —
   xong dọn ngay. `role` hợp việc (implementation, review, research, test), `title` ≤ 6 chữ. Worker Claude dùng `claude-sonnet-5-6`, kể cả UI và luồng con. Đối chiếu đúng model với `orchestrator_capabilities` trước khi giao. Không đặt `runtimeMode` (user chọn cho AI phụ chạy toàn quyền).
3. Trước khi giao chủ đề/file X ⇒ tra sổ chốt (`mcp__so-chot__tim_chot` hoặc `node ~/.claude/hooks/lib/so-chot.mjs goi-y <repo> "<X>"`),
   dán mã `[mã4]` vào brief. `task` = brief theo `flow-team` (`assets/brief-receipt.md`), mở đầu: "Việc người điều phối giao cho bạn (luồng
   con). Không gộp, không push, không xoá nhánh, không phát hành." Làn worktree thêm: "Xong thì commit trên nhánh của bạn; biên nhận ghi
   `commit=<sha>`." (làn `shared` không commit). Brief không chứa khoá hay dữ liệu thật.
4. Gắn `t3.mjs da-giao <ma> --task <taskId>` ngay. Không ngủ, không thăm dò. Tôn trọng `next`. Khi T3 gọi lại, kiểm kết quả,
   ghi `t3.mjs ket-qua <ma> --dat dat|loi|huy`, xét ngay việc độc lập theo “Khi phải chờ” của `flow-team` kể cả khi chờ user.
   Chỉ báo đang chạy khi có bằng chứng. Quay lại sau nén phải xem `bao-cao` và hàng đợi trước khi giao tiếp.
5. [f232] Giữ tài khoản/model user chỉ định. Chỉ giao lại khi không khởi động được hoặc đã dừng và kiểm phần làm dở.
   - Gemini lỗi đăng nhập ⇒ `t3.mjs loi-login <instanceId>` (nghỉ 10 phút), chạy lại bước 1 cùng làn thêm `--bo-qua id1,id2`
     cho mọi ID đã lỗi đăng nhập của việc này. Thử hết tài khoản cùng model trước khi đổi nhà. Đăng nhập lại ⇒ `da-login <instanceId>`.
     Nếu T3 báo `VALIDATION_REQUIRED`, báo user xác minh Google đúng tài khoản. Flow bỏ qua tối đa 24 giờ hoặc tới khi có lượt thành công.
   - Hết lượt ⇒ `t3.mjs het-luot <instanceId> [--model <id>] --den "<giờ reset>"`, lấy lại danh sách, giữ ID bỏ qua.
     Bỏ bước có `spentUntil`. Xem `trang-thai`, mở sớm bằng `con-luot <instanceId>`.
   - Lỗi khởi động khác ⇒ bước kế. Test hỏng ⇒ sửa lỗi. Báo khi chuyển dự phòng. Huỷ việc thừa bằng `task_cancel`.

Trong T3 không dùng `worker-run.mjs`, không gọi Agent chạy ngầm. Agent (`run_in_background: false`) chỉ khi lượt này cần kết quả ngay và
vai đó bảng giao chính Claude (`ui`, `qa-tester`, `explore`…).

## Nhận bài

- Đọc kết quả luồng con (thông báo xong, hoặc `t3_thread_read`). Biên nhận thiếu `shared`/`decided`/`unchecked` ⇒ hỏi lại bằng một
  `delegate_task` mới kèm báo cáo trước, không nhắn vào luồng cũ.
- Vai viết code: `git diff --name-only <base>...<commit>` so với `scope=`; có file ngoài phạm vi ⇒ không nhận. Chạy `accept=` trên commit
  đó (worktree của luồng con hoặc cherry-pick vào worktree của mình), xanh mới nhận.
- Làn `worktree`: tích hợp xong commit của làn ⇒ ở thư mục chính chạy ngay `node ~/.claude/hooks/don.mjs "<worktreePath>"` + xoá nhánh đã
  gộp (`git branch -d`, hoặc `-D` khi `don.mjs` xác nhận gộp sạch). Không để sót trong `~/.t3/worktrees/`, không hỏi user (kể cả hỏi thầm cuối tin).
- Ghi chi phí: `node ~/.claude/hooks/chi-phi.mjs ghi '{"role":"<vai>","host":"<codex|agy|claude|droid>","model":"<id>","effort":"<mức>","result":"ok|loi|het-luot"}'`;
  kiểm xong `chi-phi.mjs dat <id> co|khong`.

## Soát code bằng model khác

`flow-review` vẫn là quy trình. Người soát: `t3.mjs giao reviewer --lan <n>`, chọn bước KHÁC họ với người đã viết (Codex viết ⇒ Gemini
soát và ngược lại). `delegate_task` role `review`, `isolation: "shared"`, brief ghi nhánh gốc để so (`git diff <base>...HEAD`) và dạng kết quả
`flow-review` cần; luồng con ghi JSON rồi chạy `review-ext.mjs --collect <file> --out <json> --wt <WT> --base <nhánh-gốc> --head <SHA-đầy-đủ-đã-giao-trước-khi-soát> --reviewer "<hãng:model>"` để có biên nhận cho cổng gộp. Mỗi lần soát lại là một `delegate_task` mới. Lỗi nhỏ người điều phối tự sửa, không giao thêm.

## Tách sang worktree giữa chừng

Đang làm ở thư mục gốc (`shared`) mà cần cô lập (sửa chồng file với phiên khác, đụng build/dev-server, cần nhánh riêng) ⇒ luôn gọi
`t3_worktree_status` trước (đã ở worktree thì không tách; xem `startFromOrigin` mặc định của máy), rồi `t3_worktree_handoff` với
`branch` + `continuationPrompt` (bước kế, đủ tự chạy tiếp) ở cuối lượt (phiên cũ dừng, phiên mới chạy tiếp không đứt mạch; không tự
`git worktree add`). Cần mang commit cục bộ sang ⇒ truyền `startFromOrigin: false` (kèm `baseRef` nếu cần). Có sửa dở chưa commit
ở thư mục gốc/`main` ⇒ KHÔNG commit bừa lên `main` — tách trước khi sửa, hoặc cất tạm (`git stash`/chép) và ghi rõ trong
`continuationPrompt` để lấy lại ở worktree mới.

## Máy phụ, nhắn phiên, cho user xem

- Test dài, build lớn, server dev lâu ⇒ tự đẩy sang máy phụ `reachable` (`t3_environment_links`, ưu tiên Mac mini, winlap2; tránh
  winlap): `delegate_task` kèm `target.environmentId` [swr2]. Không bảo user tự làm việc máy phụ làm được.
- Nhắn phiên: `t3_thread_send`, dòng đầu tự đủ nghĩa, luật theo `flow-sessions`. Mở phiên mới (việc lớn khác, bàn giao): hỏi user một
  dòng; gật ⇒ `t3_thread_launch`. Bàn giao xong là thôi, không nhắn tiếp.
- User muốn xem giao diện ⇒ `preview_open` theo cổng (`environment-port`, không `url` localhost), xong đóng tab mình mở; luôn kèm link
  xem từ xa (`xem-xa.mjs`). Thứ user phải đọc trọn giữa lượt ⇒ `send_to_user`.
- Tool `Workflow` chỉ khi user nói rõ ("dùng workflow", "cho nhiều AI soát"…). User bảo hẹn giờ ⇒ `schedule_task`, chỉ đặt lịch, không chạy luôn.

## Khoá, chờ, chống treo

- Cần khoá API ⇒ VaultDock `hub__request_secret` (AI không thấy giá trị); chưa có VaultDock ⇒ `request_secret` với `delivery: "file"`.
  Không xin dán khoá vào chat.
- Chống treo 3 tầng (`~/.claude/skills/flow-team/references/chong-treo.md`): lệnh nền đặt `CI=1`, `GIT_TERMINAL_PROMPT=0`, cờ không hỏi, đóng stdin,
  timeout cứng; brief có câu dừng `return=blocked`. Shell nền mình chạy ⇒ `t3_background_wait`. Luồng con: không chờ, không đặt timer
  poll `delegate_task`; chỉ khi được đánh thức mới `t3_thread_read`/`task_status` — treo ⇒ `task_cancel` + giao bước kế, hết lượt ⇒
  `het-luot` rồi chạy lại `giao`. Thức dậy sau restart ⇒ kiểm trạng thái thật (`git status`, log, `trang-thai`) trước khi chạy lại.
- `flow-away` trong T3: không đặt nhịp chờ luồng con (xong tự gọi lại phiên); canh điều kiện ngoài ⇒ lịch kèm gate script (0 token).

## Đọc khi cần

- `references/dieu-phoi.md` — chọn tài khoản, giữ chỗ, kiểm đích, đối chiếu 7 ngày.
- `references/cong-cu-phu.md` — chi tiết máy phụ, nhắn/bàn giao phiên, cho user xem, hẹn giờ, cất khoá.

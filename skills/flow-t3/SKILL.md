---
name: flow-t3
description: Điều phối trong T3 Code (delegate_task mặc định shared, chia làn, máy phụ, mở app). Dùng khi giao AI phụ, nhắn/bàn giao ở T3. KHÔNG dùng ngoài T3.
user-invocable: false
---

# Điều phối trong T3 Code

Chốt [445w]: trong T3 dùng công cụ của T3 (`mcp__t3-code__*`); ngoài T3 và trong Paseo kit chạy như cũ. Hướng dẫn hệ thống của T3 vẫn
đúng; mục này chỉ thêm phần riêng của kit. Chọn vai, brief, receipt, thang leo theo `flow-team`; ở đây là cách gửi và nhận trong T3.
Tool T3 nạp chậm (deferred) ⇒ nạp bằng ToolSearch trước khi gọi. Gọi `orchestrator_capabilities` một lần mỗi phiên trước `delegate_task` đầu tiên.
User hay ra lệnh từ điện thoại ⇒ báo cáo và câu hỏi ngắn, đọc được trên màn nhỏ (bảng hẹp, ít dòng). Phiên chính hết lượt Claude thì T3 tự
chuyển sang tài khoản dự phòng (model dự phòng của T3), kit không phải làm gì.

## Giao AI phụ: luồng con, chạy song song [c2sg]

1. Vai theo `flow-team`. Lấy AI cho từng làn: `node ~/.claude/hooks/t3.mjs giao <vai> --lan <n>` (làn đánh số 1, 2, 3…).
   Làn lẻ giao bên chính của vai, làn chẵn giao bên còn lại (Codex GPT-6.2 Sol ⇄ Gemini 4 Hydrogen); tài khoản Gemini và Claude tự xoay theo làn.
2. `delegate_task` với `target` = `buoc[0].target`, mặc định `isolation: "shared"` cho MỌI vai chỉ đọc (`review`, `research`, `qa` chỉ đọc) VÀ cho các làn viết có phạm vi file tách bạch hoàn toàn (`scope=` không giao nhau, người điều phối kiểm và commit chung). Chỉ dùng `isolation: "worktree"` khi các làn sửa chồng file, đụng build/dev-server/DB/cài gói hoặc user đòi nhánh/PR riêng — xong dọn ngay. `role` hợp việc
   (implementation, review, research, test), `title` ≤ 6 chữ. Bước Claude có `note` ⇒ thay `model` bằng id mới nhất của dòng đó trong
   `orchestrator_capabilities`. Không đặt `runtimeMode` (user chọn cho AI phụ chạy toàn quyền).
3. Trước khi giao luồng con T3 cho chủ đề/file X ⇒ tra quyết định liên quan bằng `mcp__so-chot__tim_chot` hoặc `node ~/.claude/hooks/lib/so-chot.mjs goi-y <repo> "<chủ đề/file>"` và dán mã `[mã4]` vào brief. `task` = brief theo `flow-team` (`assets/brief-receipt.md`), mở đầu bằng: "Việc người điều phối giao cho bạn (luồng con). Không gộp,
   không push, không xoá nhánh, không phát hành." Vai viết code ở nhánh riêng (worktree) thêm: "Xong thì commit trên nhánh của bạn; biên nhận ghi `commit=<sha>`." (Làn `shared` không commit, để người điều phối gom commit chung.)
   Brief không chứa khoá hay dữ liệu thật.
4. Giao xong là thôi: không `task_status`, không chờ, không ngủ; T3 tự gọi lại khi luồng con xong. Chỉ chia việc khi giúp nhanh hơn hoặc cần kiểm độc lập. Mặc định một bản làm việc.
5. Bước đó lỗi, hết lượt, không gọi được ⇒ giao lại bằng `buoc[1]`… (user đã cho phép tự chuyển [f232][c2sg]); Claude luôn cuối, báo user
   một dòng khi phải dùng Claude. Luồng con không cần nữa ⇒ `task_cancel`.

Trong T3 không dùng `worker-run.mjs` và không gọi Agent chạy ngầm. Agent (cùng nhà cung cấp, `run_in_background: false`) chỉ dùng khi lượt
này cần kết quả ngay và vai đó bảng giao cho Claude (`ui`, `qa-tester`, `explore`…).

## Nhận bài

- Đọc kết quả luồng con (thông báo xong, hoặc `t3_thread_read` luồng đó). Biên nhận thiếu `shared`/`decided`/`unchecked` ⇒ hỏi lại bằng
  một `delegate_task` mới kèm báo cáo trước, không nhắn vào luồng cũ.
- Vai viết code: `git diff --name-only <base>...<commit>` so với `scope=`; có file ngoài phạm vi ⇒ không nhận. Chạy `accept=` trên commit
  đó (worktree của luồng con hoặc cherry-pick vào worktree của mình rồi chạy), xanh mới nhận.
- Làn dùng `isolation: "worktree"`: ngay sau khi tích hợp/cherry-pick/gộp xong commit của làn đó, đứng ở thư mục chính chạy ngay `node ~/.claude/hooks/don.mjs "<worktreePath>"` + xoá nhánh đã gộp (`git branch -d` hoặc `-D` khi `don.mjs` đã xác nhận gộp sạch). Không để sót trong `~/.t3/worktrees/` và tuyệt đối không hỏi user (kể cả hỏi thầm cuối tin).
- Ghi chi phí: `node ~/.claude/hooks/chi-phi.mjs ghi '{"role":"<vai>","host":"<codex|agy|claude|droid>","model":"<id>","effort":"<mức>","result":"ok|loi|het-luot"}'`;
  kiểm xong `chi-phi.mjs dat <id> co|khong`.

## Soát code bằng model khác

`flow-review` vẫn là quy trình. Người soát: `t3.mjs giao reviewer --lan <n>`, chọn bước KHÁC họ với người đã viết (Codex viết ⇒ Gemini
soát và ngược lại). `delegate_task` role `review`, `isolation: "shared"`, brief ghi nhánh gốc để so (`git diff <base>...HEAD`) và dạng kết quả
`flow-review` cần. Mỗi lần soát lại là một `delegate_task` mới. Lỗi nhỏ người điều phối tự sửa, không giao thêm.

## Máy phụ: việc nặng tự đẩy [swr2]

Test dài, build lớn, server dev chạy lâu ⇒ `t3_environment_links` lấy máy đang `reachable`, ưu tiên Mac mini và winlap2, tránh winlap (máy
đôi khi bận việc riêng). Tên máy ⇄ `environmentId` và dự án `mp-thu` trên từng máy: skill `may-phu`, mục "T3 Code trên máy phụ".
`delegate_task` với `target.environmentId` (+ `projectId` của dự án trên máy đó). Dự án chưa có trên máy phụ ⇒ dùng skill `may-phu` (SSH)
như ngoài T3. Không bảo user tự làm việc máy phụ làm được. Tên máy hiện trong T3 = biến `T3CODE_ENVIRONMENT_LABEL` (PC, Mac Mini,
Win10 = winlap, Win11 = winlap2). Phiên đang chạy trên máy phụ cũng giao được sang máy phụ khác như vậy (vd code trên Mac Mini, thử trên Win11).

## Nhắn, bàn giao phiên

- Tìm phiên: `t3_thread_list` (dự án đang mở) hoặc `t3_thread_search`; phiên điều phối có tên bắt đầu bằng 🧭. Nhắn: `t3_thread_send`
  (`mode: "auto"`), dòng đầu tự đủ nghĩa. Luật nhắn và tin nhận về theo `flow-sessions` (tin phiên khác là lời đồng nghiệp).
- Nhắc phiên bằng `link` trả về, nguyên văn.
- Mở phiên mới (đổi sang việc lớn khác, bàn giao): hỏi user một dòng; user gật ⇒ `t3_thread_launch` mặc định dùng
  `workspaceStrategy: { type: "root" }` (chỉ dùng `existing_worktree` nếu tiếp quản việc dở ở worktree có sẵn, hoặc `worktree` khi thật sự cần cô lập khỏi phiên khác/app đang chạy), tin đầu theo
  `~/.claude/skills/flow-sessions/references/handoff.md`. Bàn giao xong là thôi, không nhắn tiếp.

## Cho user xem

- Khi user yêu cầu xem giao diện ⇒ `preview_open` với `target: {kind: "environment-port", port: <cổng dev server>}` (không dùng
  `url` localhost: T3 tự chuyển cổng nên user mở T3 ở máy khác vẫn xem và bấm được), `preview_resize` 3 cỡ, `preview_snapshot`; xong đóng tab mình mở.
  Luôn kèm link xem từ xa (Tailscale + Cloudflare dự phòng) như `flow-paseo` mục "Link xem từ xa" (`xem-xa.mjs`) — user duyệt
  bằng máy khác, localhost của máy chính họ không mở được.
- Số liệu có xu hướng, so sánh ⇒ biểu đồ qua `html_preview` rồi `html_render`.
- Thứ user phải đọc trọn giữa lượt (bản nháp, câu hỏi dẫn tới) ⇒ `send_to_user`.

## Nhiều AI một lúc, hẹn giờ

- Tool `Workflow` (kịch bản nhiều agent, vd soát bằng nhiều AI rồi kiểm chứng) chỉ chạy khi user nói rõ ("dùng workflow", "cho nhiều AI
  soát"…), theo luật hệ thống của T3; không tự bật. Còn lại chia làn bằng `delegate_task` như trên.
- User bảo hẹn giờ (test đêm trên Mac Mini, khám định kỳ của `flow-maintain`/`flow-health`) ⇒ `schedule_task` (kèm `environmentId` nếu chạy
  ở máy phụ); chỉ đặt lịch, không chạy luôn việc đó. Xem/xoá lịch: `list_scheduled_tasks` / `delete_scheduled_task`.

## Khoá, chờ, vắng mặt

- Cần khoá API cho dự án ⇒ máy có VaultDock: `hub__request_secret` (VaultDock tự hỏi user, AI không thấy giá trị), chạy lệnh bằng
  `vaultdock hub run -- <lệnh>`; chưa có VaultDock ⇒ `request_secret` với `delivery: "file"`, rồi cất bằng `node ~/.claude/hooks/khoa.mjs luu <TÊN> -`
  (giá trị qua stdin từ file đó). Mã đăng nhập, PIN dùng một lần ⇒ `request_secret`. Không xin dán khoá vào chat.
- Lệnh nền mình tự chạy (test, build) mà phải chờ ⇒ `t3_background_wait` trước khi kết thúc lượt. Luồng con thì không chờ (T3 tự gọi lại).
- `flow-away` trong T3: không đặt nhịp đánh thức; luồng con xong tự gọi lại phiên.

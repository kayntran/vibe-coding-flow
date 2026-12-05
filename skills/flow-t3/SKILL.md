---
name: flow-t3
description: Cách điều phối khi phiên chạy trong T3 Code (có biến T3CODE_THREAD_ID, hook mở phiên báo "Đang chạy trong T3 Code") — giao AI phụ thành luồng con bằng delegate_task, chia làn Codex và Gemini, nhận bài, soát code bằng model khác, nhắn và bàn giao phiên, đẩy việc nặng sang máy phụ, cho user xem app. Dùng khi sắp giao việc cho AI phụ, nhắn phiên khác, bàn giao, chạy việc nặng hoặc mở app cho user duyệt mà đang ở T3. KHÔNG dùng ngoài T3 hoặc trong Paseo (flow-paseo); chọn vai, viết brief vẫn theo flow-team.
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
2. `delegate_task` với `target` = `buoc[0].target`, `isolation: "worktree"` (bản sao riêng, không có `.env`), `role` hợp việc
   (implementation, review, research, test), `title` ≤ 6 chữ. Bước Claude có `note` ⇒ thay `model` bằng id mới nhất của dòng đó trong
   `orchestrator_capabilities`. Không đặt `runtimeMode` (user chọn cho AI phụ chạy toàn quyền).
3. `task` = brief theo `flow-team` (`assets/brief-receipt.md`), mở đầu bằng: "Việc người điều phối giao cho bạn (luồng con). Không gộp,
   không push, không xoá nhánh, không phát hành." Vai viết code thêm: "Xong thì commit trên nhánh của bạn; biên nhận ghi `commit=<sha>`."
   Brief không chứa khoá hay dữ liệu thật.
4. Giao xong là thôi: không `task_status`, không chờ, không ngủ; T3 tự gọi lại khi luồng con xong. Việc không phụ thuộc giao TRƯỚC khi mở
   hộp hỏi user hay tự làm việc dài [2t4a]. Tối đa 3–4 làn viết code cùng lúc.
5. Bước đó lỗi, hết lượt, không gọi được ⇒ giao lại bằng `buoc[1]`… (user đã cho phép tự chuyển [f232][c2sg]); Claude luôn cuối, báo user
   một dòng khi phải dùng Claude. Luồng con không cần nữa ⇒ `task_cancel`.

Trong T3 không dùng `worker-run.mjs` và không gọi Agent chạy ngầm. Agent (cùng nhà cung cấp, `run_in_background: false`) chỉ dùng khi lượt
này cần kết quả ngay và vai đó bảng giao cho Claude (`ui`, `qa-tester`, `explore`…).

## Nhận bài

- Đọc kết quả luồng con (thông báo xong, hoặc `t3_thread_read` luồng đó). Biên nhận thiếu `shared`/`decided`/`unchecked` ⇒ hỏi lại bằng
  một `delegate_task` mới kèm báo cáo trước, không nhắn vào luồng cũ.
- Vai viết code: `git diff --name-only <base>...<commit>` so với `scope=`; có file ngoài phạm vi ⇒ không nhận. Chạy `accept=` trên commit
  đó (worktree của luồng con hoặc cherry-pick vào worktree của mình rồi chạy), xanh mới nhận.
- Ghi chi phí: `node ~/.claude/hooks/chi-phi.mjs ghi '{"role":"<vai>","host":"<codex|agy|claude|droid>","model":"<id>","effort":"<mức>","result":"ok|loi|het-luot"}'`;
  kiểm xong `chi-phi.mjs dat <id> co|khong`.

## Soát code bằng model khác

`flow-review` vẫn là quy trình. Người soát: `t3.mjs giao reviewer --lan <n>`, chọn bước KHÁC họ với người đã viết (Codex viết ⇒ Gemini
soát và ngược lại). `delegate_task` role `review`, isolation `worktree`, brief ghi nhánh gốc để so (`git diff <base>...HEAD`) và dạng kết quả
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
- Mở phiên mới (đổi sang việc lớn khác, bàn giao): hỏi user một dòng; user gật ⇒ `t3_thread_launch` với
  `workspaceStrategy: { type: "existing_worktree", worktreePath: <worktree> }` (việc dở) hoặc `worktree` từ `origin/main` (việc mới), tin đầu theo
  `~/.claude/skills/flow-sessions/references/handoff.md`. Bàn giao xong là thôi, không nhắn tiếp.

## Cho user xem

- Hỏi "giao diện đã ổn chưa?" ⇒ `preview_open` với `target: {kind: "environment-port", port: <cổng dev server>}` (không dùng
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

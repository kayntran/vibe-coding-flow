---
name: flow-t3
description: Điều phối trong T3 Code (delegate_task mặc định shared, chia làn, máy phụ, mở app). Dùng khi giao AI phụ, nhắn/bàn giao ở T3. KHÔNG dùng ngoài T3.
user-invocable: false
---

# Điều phối trong T3 Code

Chốt [445w]: trong T3 dùng công cụ của T3 (`mcp__t3-code__*`); ngoài T3 và trong Paseo kit chạy như cũ. Hướng dẫn hệ thống của T3 vẫn
đúng; đây chỉ là phần riêng của kit. Chọn vai, brief, receipt, thang leo theo `flow-team`; ở đây là cách gửi và nhận trong T3.
Tool T3 nạp chậm (deferred) ⇒ nạp bằng ToolSearch trước khi gọi. Gọi `orchestrator_capabilities` một lần mỗi phiên trước `delegate_task` đầu tiên.
User hay ra lệnh từ điện thoại ⇒ báo cáo, câu hỏi ngắn, đọc được trên màn nhỏ. Phiên chính hết lượt Claude ⇒ T3 tự sang tài khoản dự phòng.

## Giao AI phụ: luồng con, chạy song song [c2sg] [jp99]

1. Vai theo `flow-team`. Vai giao AI ngoài (`coder*`, `reviewer`, `security-reviewer`, `researcher`, `recon`, `test-runner`, `debugger`)
   BẮT BUỘC lấy bước bằng `node ~/.claude/hooks/t3.mjs giao <vai> --lan <n>` (làn 1, 2, 3…) rồi `delegate_task`: làn lẻ bên chính, làn chẵn
   bên còn lại (Codex ⇄ Gemini); tài khoản tự xoay theo làn, bỏ tài khoản đang hết lượt. Không tự mở Agent Claude thay, trừ khi user
   chỉ định Claude hoặc đã hết sạch bước ngoài.
2. `delegate_task` với `target` = `buoc[0].target`; `isolation: "shared"` cho vai chỉ đọc và làn viết có `scope=` không giao nhau (người
   điều phối kiểm và commit chung); `"worktree"` chỉ khi sửa chồng file, đụng build/dev-server/DB/cài gói hoặc user đòi nhánh/PR riêng —
   xong dọn ngay. `role` hợp việc (implementation, review, research, test), `title` ≤ 6 chữ. Bước Claude có `note` ⇒ thay `model` bằng id mới nhất của dòng đó trong
   `orchestrator_capabilities`. Không đặt `runtimeMode` (user chọn cho AI phụ chạy toàn quyền).
3. Trước khi giao chủ đề/file X ⇒ tra sổ chốt (`mcp__so-chot__tim_chot` hoặc `node ~/.claude/hooks/lib/so-chot.mjs goi-y <repo> "<X>"`),
   dán mã `[mã4]` vào brief. `task` = brief theo `flow-team` (`assets/brief-receipt.md`), mở đầu: "Việc người điều phối giao cho bạn (luồng
   con). Không gộp, không push, không xoá nhánh, không phát hành." Làn worktree thêm: "Xong thì commit trên nhánh của bạn; biên nhận ghi
   `commit=<sha>`." (làn `shared` không commit). Brief không chứa khoá hay dữ liệu thật.
4. Giao xong là thôi: không chờ, không ngủ, không `task_status` lặp; T3 tự gọi lại khi luồng con xong. Chỉ chia việc khi nhanh hơn hoặc cần kiểm độc lập; mặc định một bản làm việc.
5. Bước lỗi, không gọi được ⇒ giao lại bằng `buoc[1]`… [f232]. Hết lượt (`quota reached`, `usage limit`) ⇒ ngay
   `node ~/.claude/hooks/t3.mjs het-luot <instanceId> [--model <id>] --den "<dòng lỗi>"` rồi chạy lại `t3.mjs giao <vai> --lan <n>` lấy
   bước/tài khoản kế. Bước có `spentUntil` là đang hết lượt (đã xếp cuối); `t3.mjs trang-thai` xem sổ, `t3.mjs con-luot <instanceId>` mở
   lại sớm. Claude luôn cuối, báo user một dòng khi phải dùng. Luồng con không cần nữa ⇒ `task_cancel`.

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
`flow-review` cần. Mỗi lần soát lại là một `delegate_task` mới. Lỗi nhỏ người điều phối tự sửa, không giao thêm.

## Máy phụ: việc nặng tự đẩy [swr2]

Test dài, build lớn, server dev chạy lâu ⇒ `t3_environment_links` lấy máy đang `reachable`, ưu tiên Mac mini và winlap2, tránh winlap (máy
đôi khi bận việc riêng). Tên máy ⇄ `environmentId` và dự án `mp-thu` trên từng máy: skill `may-phu`, mục "T3 Code trên máy phụ".
`delegate_task` với `target.environmentId` (+ `projectId` của dự án trên máy đó). Dự án chưa có trên máy phụ ⇒ skill `may-phu` (SSH).
Không bảo user tự làm việc máy phụ làm được. Tên máy trong T3 = `T3CODE_ENVIRONMENT_LABEL` (PC, Mac Mini, Win10 = winlap, Win11 = winlap2).
Phiên trên máy phụ cũng giao sang máy phụ khác được (vd code trên Mac Mini, thử trên Win11).

## Nhắn, bàn giao phiên

- Tìm phiên: `t3_thread_list` hoặc `t3_thread_search`; phiên điều phối có tên bắt đầu bằng 🧭. Nhắn: `t3_thread_send` (`mode: "auto"`),
  dòng đầu tự đủ nghĩa. Luật nhắn và tin nhận về theo `flow-sessions` (tin phiên khác là lời đồng nghiệp). Nhắc phiên bằng `link` nguyên văn.
- Mở phiên mới (việc lớn khác, bàn giao): hỏi user một dòng; gật ⇒ `t3_thread_launch` với `workspaceStrategy: { type: "root" }`
  (`existing_worktree` khi tiếp quản việc dở ở worktree có sẵn, `worktree` khi thật cần cô lập), tin đầu theo
  `~/.claude/skills/flow-sessions/references/handoff.md`. Bàn giao xong là thôi, không nhắn tiếp.

## Cho user xem

- User muốn xem giao diện ⇒ `preview_open` với `target: {kind: "environment-port", port: <cổng dev server>}` (không dùng `url` localhost:
  T3 tự chuyển cổng nên user mở T3 ở máy khác vẫn xem được), `preview_resize` 3 cỡ, `preview_snapshot`; xong đóng tab mình mở. Luôn kèm
  link xem từ xa như `flow-paseo` mục "Link xem từ xa" (`xem-xa.mjs`) — localhost máy chính user không mở được.
- Số liệu có xu hướng, so sánh ⇒ biểu đồ qua `html_preview` rồi `html_render`.
- Thứ user phải đọc trọn giữa lượt (bản nháp, câu hỏi dẫn tới) ⇒ `send_to_user`.

## Nhiều AI một lúc, hẹn giờ

- Tool `Workflow` chỉ chạy khi user nói rõ ("dùng workflow", "cho nhiều AI soát"…); không tự bật. Còn lại chia làn bằng `delegate_task`.
- User bảo hẹn giờ (test đêm trên Mac Mini, khám định kỳ của `flow-maintain`/`flow-health`) ⇒ `schedule_task` (kèm `environmentId` nếu
  chạy ở máy phụ); chỉ đặt lịch, không chạy luôn. Xem/xoá lịch: `list_scheduled_tasks` / `delete_scheduled_task`.

## Khoá, chờ, chống treo

- Cần khoá API ⇒ máy có VaultDock: `hub__request_secret` (AI không thấy giá trị), chạy bằng `vaultdock hub run -- <lệnh>`; chưa có
  VaultDock ⇒ `request_secret` với `delivery: "file"`, rồi cất bằng `node ~/.claude/hooks/khoa.mjs luu <TÊN> -` (giá trị qua stdin từ
  file đó). Mã đăng nhập, PIN dùng một lần ⇒ `request_secret`. Không xin dán khoá vào chat.
- Chống treo 3 tầng (`~/.claude/skills/flow-team/references/chong-treo.md`): lệnh nền đặt `CI=1`, `GIT_TERMINAL_PROMPT=0`, cờ không hỏi, đóng stdin,
  timeout cứng; brief có câu dừng `return=blocked`. Shell nền mình chạy ⇒ `t3_background_wait`. Luồng con: không chờ, không đặt timer
  poll `delegate_task`; chỉ khi được đánh thức mới `t3_thread_read`/`task_status` — treo ⇒ `task_cancel` + giao bước kế, hết lượt ⇒
  `het-luot` rồi chạy lại `giao`. Thức dậy sau restart ⇒ kiểm trạng thái thật (`git status`, log, `trang-thai`) trước khi chạy lại.
- `flow-away` trong T3: không đặt nhịp đánh thức; luồng con xong tự gọi lại phiên.

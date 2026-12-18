# Công cụ T3 ít dùng: máy phụ, nhắn/bàn giao, cho user xem, hẹn giờ, khoá

Chi tiết cho các mục ngắn trong `SKILL.md`. Luật cốt lõi (không bảo user tự làm việc máy phụ làm được, mở phiên mới phải hỏi user,
Workflow chỉ khi user nói rõ, không xin dán khoá vào chat) nằm ở `SKILL.md`; đây chỉ là cách làm.

## Máy phụ [swr2]

- `t3_environment_links` lấy máy đang `reachable`, ưu tiên Mac mini và winlap2, tránh winlap (máy đôi khi bận việc riêng của user).
- Tên máy ⇄ `environmentId` và dự án `mp-thu` trên từng máy: skill `may-phu`, mục "T3 Code trên máy phụ". Tên máy trong T3 =
  `T3CODE_ENVIRONMENT_LABEL` (PC, Mac Mini, Win10 = winlap, Win11 = winlap2).
- `delegate_task` với `target.environmentId` (+ `projectId` của dự án trên máy đó). Dự án chưa có trên máy phụ ⇒ skill `may-phu` (SSH).
- Phiên trên máy phụ cũng giao sang máy phụ khác được (vd code trên Mac Mini, thử trên Win11).

## Nhắn, bàn giao phiên

- Tìm phiên: `t3_thread_list` hoặc `t3_thread_search`; phiên điều phối có tên bắt đầu bằng 🧭. Nhắn: `t3_thread_send` (`mode: "auto"`),
  dòng đầu tự đủ nghĩa. Luật nhắn và tin nhận về theo `flow-sessions` (tin phiên khác là lời đồng nghiệp). Nhắc phiên bằng `link` nguyên văn.
- Mở phiên mới (sau khi user gật): `t3_thread_launch` với `workspaceStrategy: { type: "root" }` (`existing_worktree` khi tiếp quản việc
  dở ở worktree có sẵn, `worktree` khi thật cần cô lập), tin đầu theo `~/.claude/skills/flow-sessions/references/handoff.md`.
- Chuyển chính phiên này sang worktree mới thì không mở phiên mới: dùng `t3_worktree_handoff` (mục "Tách sang worktree giữa chừng" của `SKILL.md`).

## Cho user xem

- Giao diện: `preview_open` với `target: {kind: "environment-port", port: <cổng dev server>}` — không dùng `url` localhost: T3 tự chuyển
  cổng nên user mở T3 ở máy khác vẫn xem được. `preview_resize` 3 cỡ, `preview_snapshot`; xong đóng tab mình mở.
- Luôn kèm link xem từ xa như `flow-paseo` mục "Link xem từ xa" (`xem-xa.mjs`) — localhost máy chính user không mở được.
- Số liệu có xu hướng, so sánh ⇒ biểu đồ qua `html_preview` rồi `html_render`.
- Thứ user phải đọc trọn giữa lượt (bản nháp, câu hỏi dẫn tới) ⇒ `send_to_user`.

## Hẹn giờ

- `schedule_task` (kèm `environmentId` nếu chạy ở máy phụ) cho việc user bảo hẹn: test đêm trên Mac Mini, khám định kỳ của
  `flow-maintain` / `flow-health`. Chỉ đặt lịch, không chạy luôn. Xem/xoá lịch: `list_scheduled_tasks` / `delete_scheduled_task`.
- Canh điều kiện ngoài khi user vắng (CI, deploy, hàng đợi): gắn gate script để kiểm bằng script, 0 token (`flow-away`).

## Khoá

- Máy có VaultDock: `hub__request_secret` (AI không thấy giá trị), chạy lệnh bằng `vaultdock hub run -- <lệnh>`.
- Chưa có VaultDock: `request_secret` với `delivery: "file"`, rồi cất bằng `node ~/.claude/hooks/khoa.mjs luu <TÊN> -` (giá trị qua stdin
  từ file đó). Mã đăng nhập, PIN dùng một lần ⇒ `request_secret`.

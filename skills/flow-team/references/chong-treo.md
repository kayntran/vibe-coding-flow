# Chống treo 3 tầng [jp99]

Mục tiêu: không phiên nào đứng im vì một lệnh chờ prompt, một AI phụ kẹt hay một lần máy khởi động lại — và không tốn token khi mọi thứ
bình thường (không poll, không báo cáo định kỳ). Áp cho mọi nơi giao việc: Claude Code, T3 Code, Antigravity, Paseo.

## Tầng 1 — Phòng treo từ gốc (lúc chạy lệnh và viết brief)

- Lệnh shell/test/build chạy nền hoặc giao worker luôn: `CI=1`, `GIT_TERMINAL_PROMPT=0`, cờ không tương tác (`--yes`, `-y`,
  `--no-input`, `--non-interactive`), đóng stdin (`< /dev/null`), timeout cứng (tham số timeout của tool, `timeout <giây>` hoặc cờ
  timeout của trình chạy test). Không gọi lệnh mở editor/pager (`git rebase -i`, `less`); git thêm `--no-pager` hoặc `GIT_PAGER=cat`.
- Windows PowerShell 5.1: không có `< /dev/null` hay GNU `timeout` (`timeout.exe` của Windows chỉ là lệnh chờ). Dùng cờ không tương tác
  và tham số timeout của tool/trình chạy test; đóng stdin bằng `$null | <lệnh>`; cần giới hạn giờ cho một lệnh ⇒
  `$j = Start-Job { … }; if (-not (Wait-Job $j -Timeout <giây>)) { Stop-Job $j }; Receive-Job $j; Remove-Job $j -Force`.
- Antigravity: `run_command` chạy nền (không phải daemon như dev server) luôn đặt `NotificationTimeoutSeconds` (≈ gấp đôi thời gian dự kiến).
- Brief giao worker luôn có câu: "Gặp bước chờ prompt/hết lượt/kẹt quá 2 lần ⇒ dừng ngay trả `return=blocked`, không chờ."

## Tầng 2 — Đợi bằng sự kiện (0 token)

- Giao xong ⇒ làm việc độc lập khác hoặc kết thúc lượt; hệ thống tự gọi lại khi việc xong (thông báo task nền, luồng con T3 xong).
- Cấm `sleep` để chờ, cấm poll `task_status` hay đọc log lặp, cấm cron/nhịp báo cáo định kỳ.
- T3 Code: shell nền mình tự chạy (không phải subagent, không phải dev server) ⇒ `t3_background_wait` trước khi kết thúc lượt.
  Claude Code: lệnh `run_in_background` tự báo khi xong, không cần chờ.

## Tầng 3 — Công tắc người chết + phục hồi sau khởi động lại

Chỉ dùng khi tín hiệu gọi lại có thể không tới (AI phụ treo, máy khởi động lại); phải tự tắt khi việc xong.

| Nơi | Làm |
|---|---|
| Antigravity, `invoke_subagent` native | Đúng một timer `schedule` kèm `TimerCondition` (con xong thì timer tự huỷ ⇒ 0 token). Timer nổ ⇒ kiểm con; treo thì huỷ, giao lại bước kế |
| T3 Code, `delegate_task` | KHÔNG đặt timer poll. Chỉ khi được đánh thức mới `t3_thread_read`/`task_status`: treo ⇒ `task_cancel` + giao bước kế (`buoc[1]`…); hết lượt ⇒ `node ~/.claude/hooks/t3.mjs het-luot <instanceId> [--model <id>] --den "<dòng lỗi>"` rồi chạy lại `t3.mjs giao <vai> --lan <n>` để lấy bước/tài khoản kế (tài khoản khác cùng loại còn lượt được xếp lên trước) |
| Paseo | `create_heartbeat` chỉ khi đang bật `flow-away`; xong việc xoá ngay |

Thức dậy sau khởi động lại hoặc quá `NotificationTimeoutSeconds` ⇒ kiểm trạng thái thật trước khi chạy lại: `manage_task status`
(Antigravity), `task_status`/`t3_thread_read` (T3), `git status`, `git log -1`, log của lệnh. Đã xong ⇒ nhận kết quả; còn chạy ⇒ để yên;
chết dở ⇒ dọn phần dở (file tạm, tiến trình mồ côi) rồi mới chạy lại. Không chạy lại mù (đè commit, chạy migration hai lần).

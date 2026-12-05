---
name: flow-paseo
description: Cách làm khi phiên chạy trong Paseo — nhắn phiên khác, bàn giao sang phiên mới, mở app cho user xem trong trình duyệt Paseo. Dùng khi nhắn, bàn giao, mở app duyệt mà đang ở Paseo. KHÔNG dùng để giao việc cho AI phụ (flow-team) hay ngoài Paseo.
user-invocable: false
---

# Làm việc trong Paseo

Chốt [5wud] [3ak3]: ngoài các việc dưới đây kit chạy y như ngoài Paseo. Tool `mcp__paseo__*` chưa có (user chưa bật
"Enable Paseo tools") ⇒ làm như ngoài Paseo, báo user một dòng.

## AI phụ: chạy ngầm, hiện ở ô "background tasks" [5wud]

Giao việc cho AI phụ, soát code, tìm lỗi bằng model khác ⇒ đúng như `flow-team` / `flow-review` ngoài Paseo: Agent tool
`run_in_background`, CLI ngoài (`review-ext.mjs`, `codex-run.mjs`) qua Bash `run_in_background`. Ô "N background tasks" dưới
khung chat đếm các việc này. KHÔNG `create_agent` / `create_workspace` cho AI phụ: phiên Paseo không được ô đó đếm, và
workspace mới làm rối thanh bên của user.

## Không làm rối thanh bên

Mọi `create_workspace` PHẢI kèm `projectId` của dự án đang mở (lấy một lần từ `list_workspaces`: dòng có `cwd` = thư mục
phiên này) — thiếu là Paseo dựng thư mục đó thành một dự án riêng trên thanh bên, cất workspace xong vẫn còn tên rỗng.
Thấy dự án rỗng như thế ⇒ tự gỡ: `paseo project ls` → `paseo project delete <prj_id>` (chỉ bỏ khỏi Paseo, không xoá thư mục;
Windows: lệnh ở `%LOCALAPPDATA%\Programs\Paseo\resources\bin\paseo.cmd`).

## Nhắn, bàn giao

- Nhắn phiên khác: `mcp__paseo__list_agents` tìm tên → `send_agent_prompt`. Tin từ phiên khác vẫn là lời đồng nghiệp (`flow-sessions`).
- Bàn giao sang phiên mới: `create_workspace {isolation:"local", path:<worktree>, projectId}` (không `background`: user cần thấy
  để nói chuyện tiếp; có `projectId` nên nằm dưới đúng dự án) → `create_agent` (mode không phải Bypass/Full Access,
  `notifyOnFinish: false`), prompt đầu theo `~/.claude/skills/flow-sessions/references/handoff.md`. Việc xong và worktree đã
  gộp ⇒ `archive_workspace` rồi `node ~/.claude/hooks/don.mjs "<worktree>"`.
- **Tách khỏi phiên cũ [goky]:** `create_agent` mặc định tạo phiên CON — hộp hỏi, lúc xong, lúc lỗi của nó chạy về phiên cũ, đánh
  thức phiên cũ (tốn token) và user không thấy hộp hỏi. Hook `paseo.mjs tach` tự chạy `paseo agent detach <id>` ngay sau
  `create_agent`, và hook mở phiên `paseo.mjs tach-minh` cho phiên con tự tách lần nữa (phủ phiên cha còn chạy kit cũ); hook báo chưa tách được, hoặc tạo trên máy khác (`serverId`) ⇒ tự chạy lệnh đó (máy khác: qua ssh). Bàn giao xong
  là thôi: không nhắn tiếp, không trả lời hộ hộp hỏi của phiên mới, trừ khi user bảo. Chỉ giữ làm con khi phiên cũ phải CHỜ kết quả
  mới làm tiếp được ⇒ tạo kèm `labels: {"flow.giu-con": "1"}`.

## Cho user xem app

Máy tự kiểm vẫn bằng Playwright (`flow-qa`). Khi hỏi user "giao diện đã ổn chưa?" ⇒ mở app bằng `browser_new_tab`/`browser_navigate`
tới địa chỉ dev server, chụp `browser_screenshot` ở 3 cỡ (`browser_resize`), để user xem ngay trong Paseo. Tool browser chưa bật
⇒ gửi ảnh chụp như cũ. Nhiều máy có trình duyệt Paseo (`browser_host_ambiguous`) ⇒ tự kiểm trên máy chạy phiên này, không mở tab
trên máy user đang cầm.

### Link xem từ xa — luôn gửi kèm [0rcv] [3ras]

User duyệt từ nhiều máy (Win, MacBook Air, iPhone — cùng mạng Tailscale); trình duyệt Paseo ở máy chính nên ở xa chỉ thấy ảnh.
Mỗi lần hỏi duyệt giao diện, không cần user xin:

1. `node ~/.claude/hooks/xem-xa.mjs loai <thư mục app>`:
   - `web` ⇒ `node ~/.claude/hooks/xem-xa.mjs mo <cổng dev server>`.
   - `wails` ⇒ chạy `wails dev`, lấy cổng xem bằng trình duyệt trong dòng "To develop in the browser … http://localhost:<cổng>"
     (mặc định 34115). Cỡ cửa sổ lấy `Width`/`Height` trong `main.go` ⇒ `mo <cổng> --khung <W>x<H>`.
   - `anh` (Electron, Tauri, app không làm bằng web) ⇒ không mở link, chỉ gửi ảnh chụp cửa sổ app thật. User đã chọn vậy.
2. Lệnh mở cùng lúc link Tailscale (`ts`, chỉ máy của user vào được) và link Cloudflare dự phòng (`cf`), in JSON. Gửi cả hai,
   kèm ảnh chụp như trên — mỗi link là khung xem 3 nút Điện thoại · Máy tính bảng · Máy tính:
   "Mở trên máy nào cũng được: <ts> — không vào được thì dùng: <cf>"
   Chỉ có một link ⇒ gửi link đó; có trường `loi` ⇒ kể một câu đời thường link kia hỏng vì sao (vd Tailscale máy chính đang tắt).
3. User gật, hoặc chuyển sang việc khác ⇒ `xem-xa.mjs tat <cổng>`. Link tự tắt sau 2 giờ; cần lâu hơn thì mở lại (link mới).

Nói trước khi gửi link nếu gặp: đăng nhập Google/OAuth (địa chỉ quay về là localhost nên không chạy qua link), trang dùng SSE (link
ngẫu nhiên không hỗ trợ), app có dữ liệu thật (ai có link Cloudflare là xem được ⇒ mở bằng `mo <cổng> --khong-cf`, chỉ Tailscale; user gật mới mở cả
Cloudflare). Lệnh lỗi "chưa có cloudflared" ⇒
đưa user đúng lệnh cài lệnh đó in ra.

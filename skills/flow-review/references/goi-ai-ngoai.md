# Gọi model ngoài qua review-ext.mjs

Dùng ở bước 3 của `flow-review`. Luật `--note` và mã thoát 3 (KHÔNG gửi khi có khoá) nằm ở SKILL.md.

**Wrapper:** `review-ext.mjs` kiểm CLI sẵn sàng, chọn model, **gửi sạch**, bóc JSON đúng `review-schema.json`.

## Lệnh

```bash
node ~/.claude/hooks/review-ext.mjs --model <nhãn> --role <vai> --wt "<WT>" --brief <BRIEF> --out "<S>/review-<tên>.json" --note "<1–2 câu nhánh làm gì>" < /dev/null
```
(Bash `run_in_background`; `<S>` scratchpad, `<WT>` gốc worktree, `<BRIEF>` = `review-brief.md` hoặc `review-brief-security.md`.)

Lượt `reviewer`: `--model flash --role reviewer` ⇒ Hydrogen, rồi `--model codex --role reviewer` ⇒ Sol [41pq].
Bậc kế là Grok riêng (`--model grok --role reviewer` khi wrapper hỗ trợ Grok riêng). Wrapper hiện gọi Cursor ở nhãn `grok`
⇒ bỏ bậc này, sang Agent nội bộ. Lượt bảo mật `security-reviewer`: `--model codex` ⇒ Sol, lỗi/từ chối ⇒ `--model droid` (Factory GPT-6 Sol),
rồi mới Agent `code-reviewer` Sonnet 5.6. OpenAI chặn vì "rủi ro an ninh mạng" ⇒ `--model codex` đã tự chạy lại bằng Factory
(stderr ghi rõ) — đừng gọi `--model droid` lần nữa. Lượt tiền/đăng nhập/dữ liệu: `--model flash --role sensitive-reviewer` (Hydrogen).

Exit 0 xong · 1 lỗi/CLI chưa sẵn sàng/hết giờ ⇒ dự phòng (xem SKILL.md) · 3 xem SKILL.md. Codex >30 phút không ra file ⇒ dự phòng.

**Paseo:** đang ở Paseo vẫn chạy đúng lệnh trên (hiện ở ô "background tasks"), không tạo phiên Paseo [5wud].

**T3 Code:** người soát là luồng con `delegate_task`, không gọi model qua `review-ext.mjs`: cách chọn người soát khác họ người viết, brief và
nhận kết quả theo skill `~/.claude/skills/flow-t3/SKILL.md`, mục "Soát code bằng model khác" [445w]. Luồng con ghi JSON đúng
`review-schema.json` ra file rồi tự chạy `review-ext.mjs --collect <file> --out <json> --wt <WT> --base <nhánh-gốc> --head <SHA-đầy-đủ-đã-giao-trước-khi-soát> --reviewer "<hãng:model>"` ⇒ có biên nhận soát
cho cổng gộp (bắt buộc khi diff nhạy cảm; biên nhận này ghi "nộp qua --collect", không kiểm được ai viết file).

**Gửi sạch:** bỏ file bí mật/dữ liệu riêng khỏi diff và workspace, quét khoá cả dòng đã xoá, reviewer đọc thư mục tạm, không nhận
biến môi trường dạng khoá. Chỉ gửi code, không gửi dữ liệu thật và khoá.

**Codex hết lượt:** `review-ext.mjs --model codex` tự thử mọi tài khoản Codex đã đăng nhập trên máy (`~/.codex`, `~/.codex-*`) trước khi
báo hết lượt; dòng "đã chuyển sang tài khoản…" báo lại user.

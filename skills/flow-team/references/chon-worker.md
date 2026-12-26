# Chọn worker và model

## Ai làm gì

| Việc | Vai | Chính | Dự phòng 1 → 2 |
|---|---|---|---|
| Điều phối, nói chuyện với user, gộp, phát hành | Người điều phối | App user mở (Claude Sonnet 5.6 / Codex GPT-6.2 Sol / Gemini 4 Neon) | — |
| Hỏi business, công nghệ, yêu cầu, giải thích | Người điều phối | App user mở | — |
| Tìm repo, thư viện, cách làm, đối thủ, giá | `researcher` | GPT-6.2 Sol (Codex TK2), góp ý thêm Gemini 4 Neon (agy) | Gemini 4 Hydrogen (agy) → Sonnet 5.6 (Claude) |
| Đọc nhiều file trả lời một câu, dò ảnh hưởng | `recon` | Gemini 4 Hydrogen (agy) | GPT-6.2 Sol (Codex TK2) → Sonnet 5.6 (Claude) |
| Thiết kế hệ thống, kiến trúc | `architect` | Gemini 4 Neon (agy) | GPT-6.2 Astra (Codex TK2) → Sonnet 5.6 (Claude) |
| Viết kế hoạch | `planner` | Gemini 4 Neon (agy) | Sonnet 5.6 (người điều phối tự viết) |
| Soát kế hoạch Critical | `plan-reviewer` | GPT-6.2 Astra (Codex TK2) | Gemini 4 Hydrogen (agy) → Sonnet 5.6 (Claude) |
| Luồng màn, demo, làm và soát giao diện | `ui` | Sonnet 5.6 (Claude) | Gemini 4 Neon (agy) |
| Database, bảo mật, logic mới | `coder` | GPT-6.2 Sol (Codex TK2) | Gemini 4 Hydrogen (Factory) → Sonnet 5.6 (Claude) |
| Code có mẫu, tạo app từ mẫu, đo tải | `coder-lite` | GPT-6.2 Sol (Codex TK2) | Gemini 4 Hydrogen (Factory) → Sonnet 5.6 (Claude) |
| Mini project độc lập, sửa vài dòng | `coder-mini` | GPT-6 Luna (Codex TK2) | GLM Flash (Factory) → Sonnet 5.6 (Claude) |
| Chạy lint, typecheck, test, build | `test-runner` | GPT-6 Luna (Codex TK2) | DeepSeek Flash (Factory) → Sonnet 5.6 (Claude) |
| Chạy thử app như người dùng | `qa-tester` | Sonnet 5.6 (Claude) | Gemini 4 Hydrogen (agy) → GPT-6.2 Sol (Codex TK2) |
| Tìm nguyên nhân, sửa lỗi đã rõ | `debugger` | GPT-6.2 Sol (Codex TK2) | Gemini 4 Hydrogen (agy) → Sonnet 5.6 (Claude) |
| Soát code trước khi gộp | `reviewer` | Gemini 4 Hydrogen (agy) — khác họ với người viết chính (Codex) | GPT-6.2 Sol (Codex TK2) → Grok 4.7 (Grok riêng) |
| Soát bảo mật, quét trước phát hành | `security-reviewer` | GPT-6.2 Sol (Codex TK2) | GPT-6 Sol (Factory) → Sonnet 5.6 (Claude) |
| Soát thêm khi đụng tiền, đăng nhập, dữ liệu | `sensitive-reviewer` | Gemini 4 Hydrogen (agy) | Gemini 4 Neon (agy) |
| Soát cuối khi mọi AI ngoài hỏng | `code-reviewer` | Sonnet 5.6 (Claude) | — |
| Khám sức khoẻ app, dọn nợ kỹ thuật | `health` | GPT-6.2 Sol (Codex TK2) | Gemini 4 Hydrogen (agy) |
| Lục tìm nhanh trong code | `explore` | Sonnet 5.6 (Claude, ghi rõ `model: "sonnet"`) | Gemini 4 Hydrogen (agy) |

Việc nhỏ, Fast, Standard gọn hoặc các bước phụ thuộc nhau ⇒ người điều phối tự làm (worker chỉ gọi khi hữu ích). `researcher` và `recon` trả bằng chứng, quyết định thuộc người điều phối.
`coder-lite` và `coder-mini` giữ việc có mẫu, logic mới khó giao `coder`, UI giao `ui`. `test-runner` chỉ báo phần đỏ, `qa-tester` thử app
theo QA charter. Soát code một lượt cho cả tính năng, theo `flow-review`. Ưu tiên khác họ model giữa người viết và người soát.

Bảng theo [41pq]: việc của AI phụ chia cho Codex GPT-6.2 Sol và Gemini 4 Hydrogen, Claude Sonnet 5.6 chỉ là dự phòng cuối; thiết kế và kế hoạch
giữ model mạnh [l6qv]. Gọi Agent cho vai mà cột Chính không phải Claude ⇒ hook nhắc chạy `worker-run` [6xjz]. Thật cần Claude ⇒ thêm dòng `dùng-claude: <lý do>` vào brief (lý do vào sổ chi phí); worker-run đã trả exit 4 cho vai đó
trong 3 giờ thì qua êm. Xem số lần nhắc: `node ~/.claude/hooks/be-lai.mjs xem`; công tắc `be-lai.mjs nhac|chan|tat` (`chan` chỉ khi user gật).

Không dùng DeepSeek V4.1 Flash, Grok 4.7 qua Cursor, Fable 5.2, Carbon/Argon, Qoder (chưa đo được).

## Thang suy nghĩ

| Nhóm | Model | Mức đầu | Mức cao |
|---|---|---|---|
| A | GPT-6.2 Astra · Gemini 4 Neon | `low` | `high` |
| B | Sonnet 5.6 · GPT-6.2 Sol · Gemini 4 Hydrogen · GPT-6 Sol (Factory) · Composer 2.5 | `medium` | `xhigh` |
| C | GPT-6 Luna | `high` | `xhigh` |

## Chạy và ghi chi phí

Chốt tiêu chí xong → bậc 0 (chính, mức đầu) → kiểm bằng test/soát. Chưa đạt ⇒ bậc 1 (chính, mức cao), rồi bậc 2 và 3
(dự phòng 1 và 2, đều ở mức đầu). Kiểm lại sau mỗi lượt, dừng khi đạt. Dùng thang trong `kit/roles.json` qua lệnh dưới để lấy model thật,
kể cả khi user đã đổi mặc định.

```bash
node ~/.claude/hooks/models.mjs chain <vai>
node ~/.claude/hooks/worker-run.mjs --vai <vai> --wt <worktree> --brief <file> [--bac n]
```

Exit 0 ⇒ nhận bài (đủ 3 mục, đúng phạm vi, `accept=` xanh, worker-run đã tự commit). Exit 1 ⇒ lỗi hoặc hết bậc. Exit 4 ⇒ chuyển
người điều phối: dòng `CLAUDE subagent_type=<vai> model=<dòng> effort=<mức>` (gọi Agent đúng vậy), `CLAUDE tu-lam …` (tự làm), hoặc lệnh
`review-ext.mjs --model grok …`. Exit 5 ⇒ thiếu biên nhận dù đã hỏi lại. Exit 6 ⇒ file ngoài phạm vi, không nhận. Exit 7 ⇒ làm dở (hết lượt/lỗi
sau khi đã sửa file): xem file đổi rồi quyết, không tự chạy lại. Exit 8 ⇒ worker báo kẹt hoặc `accept=` đỏ ⇒ leo `--bac n+1`.
Exit 5–8 in sẵn lệnh dọn về mốc trước lượt.
Vai viết code: `--wt` là worktree phụ sạch của đúng repo (không có `.env`… chưa theo dõi hoặc bị ignore), brief có `scope=` và `accept=`; Codex không commit, không chạy test (sandbox Windows chặn) —
worker-run tự chạy `accept=`, kiểm phạm vi lại sau đó rồi chỉ commit path đã duyệt. Rủi ro đã chấp nhận: `accept=` chạy code worker vừa viết với quyền của người điều phối,
như worker Claude tự chạy test; giảm bằng env đã lọc khoá và kiểm phạm vi trước/sau. Vai chỉ đọc gửi app ngoài chạy trong bản sao đã lọc của HEAD (file chưa commit không có
trong đó ⇒ commit trước hoặc dán nội dung vào brief). Codex và Factory được viết code. Factory dùng `--auto low` khi viết và tắt hook của repo qua `--settings`.
Bậc viết của agy (chưa mở quyền) và Cursor (chưa nối) bị bỏ qua kèm một dòng lý do. Grok riêng chưa nối vào `review-ext` ⇒ bậc Grok của `reviewer` cũng bỏ qua, sang `code-reviewer`.

Xem cấu hình bằng `models.mjs list`. User muốn đổi mặc định ⇒ `models.mjs set <vai> <app> <dòng>[:mức]` (lưu vào
`~/.claude/flow.local.json`, giữ khi cập nhật kit), hoặc `models.mjs reset <vai>`.

Mỗi lượt chạy ghi một mã chi phí. Kiểm xong, đánh dấu mã đạt hay không đạt rồi xem số theo vai/model khi cần:

```bash
node ~/.claude/hooks/chi-phi.mjs dat <id> co|khong
node ~/.claude/hooks/chi-phi.mjs xem
```

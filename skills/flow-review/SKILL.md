---
name: flow-review
description: Soát cuối code cả nhánh bằng model khác trước khi gộp. Dùng khi xong test/QA, "review", "soát code", "code ổn chưa". KHÔNG dùng chỉ kiểm bảo mật.
---

# Flow — soát code

**Một lượt cuối trên bản sẽ gộp.** Fast (sửa rất nhỏ chữ/màu) dùng tự soát nhanh diff và bằng chứng rồi đóng dấu review (`flow-gate.mjs stamp review`), bỏ bước gọi model ngoài.
Standard soát theo rủi ro, Critical cần người soát độc lập. Không tạo worktree mới cho việc chỉ đọc.
**Diff nhạy cảm theo máy** (`flow-gate.mjs status` dòng `nhạy cảm:` — đụng quyền/tiền/migration theo file thật, hay glob `sensitive` của `.claude/flow.json`): tự soát không đủ, cổng gộp đòi biên nhận soát độc lập do công cụ ghi cho đúng bản code — `review-ext.mjs`, Agent `code-reviewer`, hoặc phiên soát T3/Paseo nộp qua `review-ext.mjs --collect <file> --out <json> --wt <WT> --base <nhánh-gốc> --head <SHA-đầy-đủ-đã-giao-trước-khi-soát> --reviewer "<hãng:model>"`. Báo cáo cuối phải liệt kê đủ BLOCKER/MAJOR lượt soát đã báo (kèm trạng thái); `findings` rỗng tự viết không thay được.
Đối chiếu cả số lựa chọn, bước thừa, phần ngoài yêu cầu và chuẩn app (Select, Titlebar). Phát hiện AI tự thêm ⇒ cắt.
Không được cắt yêu cầu rõ để làm đơn giản khi chưa được duyệt.

Soát chỉ là báo và kiểm. Sửa thuộc bước 4, gộp thuộc skill `flow-merge`; bắt đầu soát không có nghĩa là được gộp.

## 0. Máy kiểm trước (miễn phí)

`node ~/.claude/hooks/flow-check.mjs --dir <WT>` (lint, typecheck, SAST, lỗ hổng thư viện, khoá trong bản build…) + test
theo mức của `flow-qa` + `node ~/.claude/hooks/deps-check.mjs --repo <WT> --base main --head HEAD` (thư viện mới). Xanh rồi mới gọi model,
để không tốn lượt cho thứ công cụ đã bắt. Không chạy được bước nào ⇒ ghi lại, báo ở bước 6, không đứng lại.
**Không chờ test dài** [jp99]: `flow-check` + test hẹp xanh ⇒ bắn lượt `reviewer` (cùng `security-reviewer`/`qa-tester` nếu cần) song song với
`flow-gate.mjs stamp test` đủ bộ; test dài đỏ ⇒ `task_cancel` các lượt soát, sửa trước rồi soát lại trên diff mới.
**Dùng lại, không chạy lại** [1osp]: `node ~/.claude/hooks/flow-gate.mjs status` báo `test: có (đúng bản code này…)` ⇒ bỏ bộ test đủ;
`progress.md` ghi `Kiểm máy: xanh @<commit đang đứng>` ⇒ bỏ `flow-check`; `flow-security` đã chạy `deps-check` trên commit này ⇒ bỏ nốt.

## 1. Đối chiếu yêu cầu trước

Lấy mục "Bạn duyệt" (hoặc "Bản chốt") và tiêu chí nghiệm thu trong SPEC (không có SPEC ⇒ lấy yêu cầu trong hội thoại, ghi một dòng vào `--note`).
Với mỗi điều user duyệt: code đã làm chưa, làm khác đi ở đâu, có thêm thứ không ai xin không. Việc này do captain làm,
bằng `git diff main...HEAD`; lệch thì thành finding như mọi lỗi khác. Code đúng mà sai yêu cầu vẫn là sai.

Tra quyết định liên quan qua `mcp__so-chot__tim_chot` hoặc `node ~/.claude/hooks/lib/so-chot.mjs goi-y <repo> "<chủ đề/file>"` và đối chiếu `git diff main...HEAD` với điều đã chốt: làm trái điều đã chốt khi user chưa đổi ⇒ xếp loại `MAJOR`. Không đảo quyết định đã có trong sổ chốt chỉ vì một reviewer không thích nó. Muốn đổi ⇒ hỏi user.

## 2. Chọn lượt theo rủi ro

Captain quyết từ `git diff --stat main...HEAD` diff là thường hay **nhạy cảm**, nói một dòng lý do. Lượt chất lượng dùng vai
`reviewer` qua `review-ext.mjs`: **Codex GPT-6.2 Sol → Gemini 4 Hydrogen → Grok 4.7 (Grok riêng)**. Lỗi, hết giờ, hết lượt
hoặc không ra JSON ⇒ sang bậc kế chưa dùng. Wrapper chỉ có Grok qua Cursor ⇒ bỏ bậc Grok theo bảng đã chốt.

Hết bậc ngoài ⇒ Agent `code-reviewer` với `model: "sonnet"`. Báo user là chỉ có AI soát nội bộ. Nhánh nhạy cảm vẫn có lượt bảo mật
và lượt bổ sung theo rủi ro. Định nghĩa, bảng lượt và câu báo: `references/chon-luot-soat.md`.

## 3. Gọi model: gửi sạch và hỏi trung lập

MỌI model ngoài đi qua MỘT wrapper `review-ext.mjs`. Chỉ gửi code, không gửi dữ liệu thật và khoá. Lệnh gọi, mã thoát, Paseo, T3:
đọc `references/goi-ai-ngoai.md` ở bước này.

Mã thoát **3 = có khoá/dữ liệu riêng, KHÔNG gửi** ⇒ dừng, gỡ khoá khỏi code rồi chạy lại (đã commit ⇒ skill `flow-key-leak`);
không lách bằng cách đổi model.

**`--note` chỉ tả nhánh làm gì và yêu cầu là gì.** Không nói "mình nghĩ đã ổn", không nêu nghi ngờ hay kết luận của mình,
không kể phần đã bác của lượt trước, để reviewer không đồng tình theo. Lượt kiểm lại chỉ nêu chỗ đã sửa.

## 4. Kiểm từng lỗi trước khi nhận

Lời reviewer là gợi ý, không phải lệnh. Lỗi không có `path:line` và kịch bản hỏng cụ thể ⇒ loại.

**Tự bỏ qua, không báo user (giảm báo nhầm):**
- Style, đặt tên, format không gây lỗi; thứ máy kiểm đã bắt.
- Code cũ không nằm trong diff (ghi một dòng nếu nặng, tách việc riêng).
- Mối lo trừu tượng mà code hoặc test hiện có đã chứng minh ngược lại.
- Đề xuất tính năng mới, "phòng khi sau này cần", hoặc đề xuất viết đầy đủ cho code không ai gọi.
- Lỗi cùng gốc nhiều lượt cùng báo ⇒ gộp một.
- Đề xuất ngược quyết định trong sổ chốt ⇒ không tự làm, hỏi user nếu lý do nặng.

**Xử lý phần còn lại:**
- **BLOCKER/MAJOR:** mở code tại `path:line`, dựng lại kịch bản hỏng. Thật ⇒ giao `coder` theo `flow-team` viết test đỏ tái hiện TRƯỚC rồi
  sửa. Không thật ⇒ một dòng lý do bác. Reviewer hay thổi mức một bậc ⇒ hạ mức nếu kịch bản không đủ nặng.
- **MINOR:** không kiểm từng cái. Gom vào MỘT brief cho `coder-lite` ("sửa nếu đúng, bỏ qua kèm lý do nếu sai").

## 5. Đóng dấu

Sửa xong ⇒ test lại (QA lại nếu đụng UI); diff đổi nên dấu cũ mất hiệu lực:
- Đã sửa BLOCKER/MAJOR ⇒ MỘT lượt theo thang `reviewer` trên diff mới, `--note` thêm "chỉ báo BLOCKER/MAJOR, kiểm các chỗ đã sửa: <danh sách>".
- Chỉ sửa MINOR ⇒ không gọi lại model: captain đọc `git diff <commit đã review>..HEAD` và ghi delta vào JSON cũ
  (trường: `references/dong-dau.md`). Phần sửa đó đụng file nhạy cảm ⇒ biên nhận cũ không còn tính, soát lại bằng một lượt độc lập.

**Lỗi nặng AI tự sửa, không hỏi** [p126]: còn lỗi nặng sau lượt kiểm lại ⇒ sửa và kiểm lại thêm một vòng (tối đa 2 vòng sửa). Cách sửa
duy nhất là đổi hành vi app ngoài yêu cầu (chặn người dùng, bỏ tính năng…) ⇒ không tự sửa, hỏi ngay như dưới.

**Còn lỗi nặng thật** ⇒ không gộp. Đổi hướng sửa, chỉ hỏi khi cần quyết định. Đóng lỗi đã sửa bằng `status: fixed`,
bác có bằng chứng bằng `status: dismissed`, không hạ mức. Không tự ghi xác nhận của user.

Gộp các file JSON thành một (trường: `references/dong-dau.md`) rồi: `node ~/.claude/hooks/flow-gate.mjs stamp review <S>/review-final.json`
+ nếu có hồ sơ thì chép bản cuối vào `docs/specs/<tính năng>/notes/review-final.json`.

## 6. Báo user

Tóm tắt theo `assets/bao-user.md`, rồi tự gộp ⇒ skill `flow-merge` [p126] (gộp chung một lần báo). Không tự nâng nhãn, không nói "code đúng" ngoài phần đã đọc.

## Đọc khi cần

- `references/chon-luot-soat.md` — đọc khi chọn lượt soát (bước 2) hoặc không còn AI ngoài nào chạy được
- `references/goi-ai-ngoai.md` — đọc khi gọi `review-ext.mjs` (bước 3: lệnh, Paseo, Codex)
- `references/dong-dau.md` — đọc khi gộp JSON cuối hoặc ghi delta cho lượt MINOR (bước 5)
- `assets/bao-user.md` — đọc khi viết tóm tắt cuối (bước 6)

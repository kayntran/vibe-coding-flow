---
name: flow-spec
description: Viết đặc tả SPEC, mã kiểm AC/S/P và làm rõ yêu cầu. Dùng khi "viết SPEC", "chưa rõ ý tưởng, hỏi cho ra yêu cầu". KHÔNG dùng cho sửa nhỏ Fast.
---

# Làm rõ yêu cầu và viết SPEC

- **Fast** (sửa nhỏ rõ, rủi ro thấp): bỏ SPEC hình thức, đi thẳng `flow-build`.
- **Standard một người** (phạm vi rõ, dễ đảo): `SPEC.md` là **MỘT bản chốt gọn** `## Bản chốt` — Kết quả, Ràng buộc, Không làm, `AC-nn` (hoặc `Thế nào là đạt`) kèm `` `lệnh` → kết quả mong đợi``, `P-nn` khi đụng quyền, bảng `S-nn` khi có màn/trạng thái mới. Không khung 6 mục, không PLAN riêng, **không ký / không chờ duyệt**.
- **Critical** (tiền, quyền, dữ liệu nhạy cảm/khó đảo ngược, kiến trúc lớn) **hoặc nhiều làn**: dạng đủ `## Bạn duyệt`; Critical làm sâu thêm dò trường hợp hiếm (`references/edge-cases.md`) và bản mẫu `ban-mau-*.md`.
SPEC đã có và còn hợp lệ thì dùng lại, không hỏi lại từ đầu.

## Thư mục tính năng

Mọi tài liệu của một tính năng nằm trong `docs/specs/<YYYY-MM-DD>-<slug>/`: `SPEC.md`, `UX.md`, `DESIGN.md`, `PLAN.md`, `progress.md`, `research.md`, `notes/`. Không rải ở chỗ khác.

## 1. Rà cái đã có

- Đọc chuẩn dự án, tiền lệ code, `docs/IDEAS.md` (trùng chắc chắn thì trỏ về: `node ~/.claude/hooks/lib/so-chot.mjs y-tuong <projectRoot> '{"ma":"y-xxxxxx","lam":"<YYYY-MM-DD>-<slug>"}'`).
- Trước khi viết SPEC cho chủ đề/file X ⇒ tra quyết định liên quan bằng `mcp__so-chot__tim_chot` hoặc `node ~/.claude/hooks/lib/so-chot.mjs goi-y <repo> "<chủ đề/file>"` và dán mã `[mã4]` vào SPEC/brief; đã chốt thì bám theo, không hỏi lại.
- Đọc `docs/BUSINESS.md` (mục 0, chương liên quan) và `docs/STACK.md` (mục 0) **trước khi hỏi**. **Không hỏi câu business** và không đổi công nghệ đã chốt. Điều bản chưa nói ⇒ tự suy theo "Ranh giới tự suy" của `flow-business`, ghi `(AI suy từ B-xx)` trong SPEC. App chưa có bản ⇒ chạy `flow-business` rồi `flow-stack` (bước 0 của `flow-feature`).

## 2. Tự suy mặc định dễ đảo · chỉ hỏi gộp khi thật sự cần

Không hỏi duyệt SPEC hay các chi tiết kỹ thuật/UI tự suy được từ code, sổ chốt, tiền lệ, `BUSINESS.md`, `STACK.md`. **Chỉ hỏi gộp** (AskUserQuestion, tối đa 4 câu một vòng, đáp án khuyên dùng đứng đầu, **câu nào cũng có "Chưa biết"**) khi còn:
- **Quyết định nghiệp vụ chưa rõ** làm đổi hành vi cốt lõi của người dùng.
- **Rủi ro chưa duyệt** (tiêu tiền thật, xoá dữ liệu mất hẳn, gửi gì ra ngoài).
- **Cần đổi hoặc cắt yêu cầu rõ** so với lời user giao.

**Hợp đồng 4 trường** (bản chốt gọn chính là bốn trường này; dạng đủ ghi ở đầu SPEC, chỉ dòng ngắn):

| Trường | Trả lời |
|---|---|
| Kết quả | Xong thì người dùng làm được gì mà giờ chưa làm được |
| Ràng buộc | Tiền, thời gian (lấy từ `BUSINESS.md`), thứ phải giữ nguyên |
| Không làm | Việc dễ bị hiểu là có nhưng lần này không có |
| Thế nào là đạt | Tiêu chí kiểm được |

## 3. Tối giản sản phẩm & tái sử dụng

- **Tối giản sản phẩm:** bám đúng mục tiêu user giao; **tự bỏ ý tưởng AI thêm**; giữ **một luồng chính**, loại thao tác và lựa chọn thừa, ẩn phần nâng cao (nếu thật sự cần); **không gom tính năng tham khảo** từ app/repo khác.
- Tái sử dụng theo thứ tự: có sẵn trong dự án → thư viện chuẩn/đã cài → repo GitHub licence thoáng → tự viết.
- **Ba mức tra cứu** (bỏ đoán mò "khi bí"):
  - *Không tra:* sửa nhỏ Fast, CRUD thường, tiện ích < ~50 dòng đơn giản (không kéo gói rác cho việc nhỏ).
  - *Tra nhanh (30–60 giây — bắt buộc trước khi thiết kế/tự viết):* đụng năng lực chuyên biệt ngoài CRUD (audio/giọng/AI, thanh toán/licence, auth, editor, PDF/Excel, tìm kiếm, đồng bộ/offline, lịch, biểu đồ, tự cập nhật…) hoặc gặp giới hạn kỹ thuật (thiếu ngôn ngữ/model, chậm). Chạy `node ~/.claude/hooks/kho.mjs tim <repo> "<từ khoá>"`, chưa có thì tìm GitHub/web, đọc code thật 2–3 ứng viên rồi lưu thẻ `kho.mjs moi`.
  - *Tra sâu (`researcher` đủ bài):* app mới, chọn stack, kiến trúc lớn Critical, hoặc user đưa repo/link lớn.
- Giữ đúng `docs/STACK.md`, licence hạn chế đi đường `chi-hoc` (chỉ học logic, không chép code). Chọn tự viết năng lực chuyên biệt ⇒ ghi 1 dòng `Tận dụng / Đã tra:` (đã tra gì, vì sao loại). Nguồn đã tra không ra gì vẫn ghi lại.

## 4. Luồng màn hình

App mới, màn mới hoặc đổi luồng ⇒ chạy gọn `flow-ux` trước khi viết phần "Các màn hình" (không hỏi duyệt UX thường). Không có màn hình (API, script, tác vụ nền) ⇒ bỏ `flow-ux`, ghi một tình huống mẫu bằng chữ.

## 5. Viết SPEC

Ghi `docs/specs/<YYYY-MM-DD>-<slug>/SPEC.md` theo `assets/spec.md`: Standard một người dạng `## Bản chốt`; Critical/nhiều làn dạng `## Bạn duyệt` + 6 mục `###` (SPEC cũ giữ nguyên dạng đang có). Máy kiểm nhận cả hai dạng: `node ~/.claude/hooks/spec-check.mjs spec <SPEC.md>`.

- Mỗi tiêu chí có mã `AC-nn` dạng `KHI <tình huống> THÌ HỆ THỐNG PHẢI <hành vi>` (bản chốt: thêm cách chứng minh `lệnh` → kết quả ở cuối dòng); trạng thái màn `S-nn`, quyền `P-nn` (dịch thẳng thành test).
- Chỗ chưa rõ đánh `[CẦN LÀM RÕ]`; xử lý hết mới sang bước sau.
- Giữ nguyên stack đã chốt ở `docs/STACK.md`. Chạm thứ dùng chung ⇒ chạy `flow-impact`, ghi kết quả vào SPEC.

## 6. Dò trường hợp hiếm & bản mẫu (Critical)

Chỉ chạy cho **Critical** (tiền, quyền, dữ liệu nhạy cảm/khó đảo ngược, kiến trúc lớn); Fast và Standard bỏ qua (chỉ giữ biên hiển nhiên trong task).
- Dò trường hợp hiếm theo `references/edge-cases.md`.
- Đúng loại có bản mẫu (`ban-mau-*.md` trong `flow-system-design`) ⇒ đưa tầng "làm ngay" thành `AC-nn`. **Câu business trong mục "Hỏi user"** (khách ở nước nào, cần SMS, trần chi, giờ nhắc, giá, hoàn tiền…) **không hỏi**: lấy từ `BUSINESS.md`; bản chưa nói ⇒ tự suy, ghi `(AI suy từ B-xx)`.

## 7. Chốt và đi tiếp

- Chạy `spec-check.mjs spec <SPEC.md>` cho sạch. Không có câu hỏi gộp ở mục 2 ⇒ chọn mặc định dễ đảo, ghi quyết định mới vào sổ chốt, **đi tiếp ngay** (không dừng chờ user ký/duyệt SPEC).
- Nếu phải hỏi gộp (nghiệp vụ chưa rõ / rủi ro chưa duyệt / cần đổi-cắt yêu cầu): tóm tắt ngắn trong chat, chép bản xem vào thư mục mở phiên rồi hỏi một lần.

## Đọc khi cần

- `assets/spec.md` — khi viết SPEC.md (bước 5)
- `references/edge-cases.md` — khi dò trường hợp hiếm ở mức Critical (bước 6)

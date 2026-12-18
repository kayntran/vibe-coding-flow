---
name: flow-ux
description: Thiết kế luồng màn tối giản từ tình huống dùng. Dùng khi app mới, màn mới, "thiết kế luồng", "thứ tự màn hình". KHÔNG dùng sửa nhãn/màu hay demo.
---

# Hiểu người dùng, ra luồng màn

Skill này **không vẽ giao diện**. Kết quả là một trang `UX.md` ngắn gọn (hoặc gộp thẳng vào SPEC ở mức Standard nếu ít màn): tình huống dùng, **một luồng chính**, việc chính mỗi màn.

## 1. Lấy thứ đã có

- Sổ chốt (`mcp__so-chot__tim_chot`), SPEC, `docs/IDEAS.md`, tiền lệ màn có sẵn trong app.
- `docs/BUSINESS.md` (mục 0, chương khách, vấn đề, ngữ cảnh dùng) và `docs/STACK.md` (loại app, khung): đọc trước khi hỏi bất cứ gì.
- Mở các màn hiện tại (hoặc đọc luồng thật) để giữ nhất quán, chọn mặc định dễ đảo.

## 2. Chỉ hỏi gộp khi thật sự cần (không hỏi duyệt UX thường)

- **Có `docs/BUSINESS.md` ⇒ bỏ hẳn bước hỏi khách/ngữ cảnh dùng.** Lấy từ KH1, KH6, VD1–VD3, VD6, GT1; điều bản chưa nói ⇒ tự suy theo "Ranh giới tự suy" của `flow-business`, ghi **AI đoán** kèm `(AI suy từ B-xx)`.
- Chưa có `BUSINESS.md` mà tự suy được từ yêu cầu/tiền lệ ⇒ ghi **AI đoán** và đi tiếp; **chỉ hỏi gộp** (AskUserQuestion, tối đa 4 câu một vòng) khi còn quyết định nghiệp vụ chưa rõ làm đổi hẳn luồng, rủi ro chưa duyệt, hoặc cần đổi/cắt yêu cầu rõ.
- **Không hỏi duyệt UX thường và bỏ bước duyệt khung** (không dừng hỏi "luồng này đúng chưa?" hay dựng wireframe/hộp xám).

## 3. Viết tình huống dùng

Mỗi nhóm người dùng khác cách dùng một dòng ngắn (1–3 dòng): Ai · Lúc nào, tần suất · Ở đâu, máy gì · Đang thế nào · Muốn xong việc gì · Trước/sau · Mức chắc (**Bạn nói**, **Dữ liệu cho thấy**, **AI đoán**). Mẫu: `assets/ux.md`.

## 4. Suy ra quyết định

Mỗi đặc điểm của tình huống phải đổi được một điều cụ thể trong app; không đổi được gì thì bỏ. Bảng hệ quả thường gặp: `references/he-qua-tinh-huong.md`.

## 5. Vẽ luồng tối giản

- **Một luồng chính:** đi thẳng từ mở màn tới khi xong (tối đa 2 lần bấm từ màn chính, trừ khi có lý do rõ).
- **Tối giản sản phẩm:** tự bỏ ý tưởng AI thêm; loại bỏ thao tác và lựa chọn thừa; mỗi màn đúng một việc chính; phần nâng cao (nếu thật sự cần) ẩn gọn vào mục mở rộng hoặc trang phụ, không chặn luồng chính.
- **Nhánh cần thiết:** lần đầu (trống có 1 câu + 1 nút), lỗi, bỏ giữa chừng, quay lại sau.
- Việc không quay lại được (xoá, tiền, quyền) đánh dấu rõ; việc hoàn tác được thì dùng Hoàn tác.
- Tự đi thử trên giấy qua từng tình huống; kẹt chỗ nào sửa ngay chỗ đó.
- Nếu user tự đưa mẫu tham khảo hoặc cần tra tiền lệ cho nhận diện mới: chỉ xem cấu trúc giải quyết đúng việc chính (`references/tham-khao-app-that.md`), **tuyệt đối không gom tính năng tham khảo** từ app khác vào sản phẩm.

## 6. Ghi và chuyển bước

- Ghi `docs/specs/<YYYY-MM-DD>-<slug>/UX.md` theo `assets/ux.md` (Standard đơn giản có thể ghi gọn).
- Quyết định luồng mới thuộc mức sản phẩm ghi sổ chốt, rồi chuyển thẳng sang `flow-spec` / `flow-ui-demo` (bản hoàn thiện như app thật, không qua khung thô) — không dừng chờ duyệt UX hay duyệt khung.

## Đọc khi cần

- `assets/ux.md` — khi viết bảng tình huống dùng (bước 3) và ghi `UX.md` (bước 6)
- `references/he-qua-tinh-huong.md` — khi suy quyết định từ tình huống (bước 4)
- `references/tham-khao-app-that.md` — chỉ khi user đưa tham khảo hoặc cần tra tiền lệ nhận diện mới (tuỳ chọn, không gom tính năng)

---
name: flow-phan-bien
description: Hỏi thêm AI hãng khác phản biện một ý tưởng, phương án rồi gộp thành một bản. Dùng khi user gõ /flow-phan-bien, "hỏi thêm model khác", "hỏi Gemini và Astra", "phản biện giúp". KHÔNG dùng soát code trước khi gộp (flow-review).
argument-hint: "[câu cần phản biện, tên AI nếu muốn chỉ định]"
---

# Hỏi AI khác phản biện

Đề là phần chữ đi kèm lệnh. Bỏ trống ⇒ phương án hoặc câu hỏi vừa bàn gần nhất trong phiên. Chưa có phương án của mình ⇒ tự nghĩ một bản
nháp ngắn trước, để có cái cho họ phản biện. Chỉ đọc và bàn, không sửa code trong bước này.

## 1. Chọn người hỏi

- User nêu tên AI ⇒ dùng đúng AI đó. Không có trên máy ⇒ nói rõ, không tự thay.
- Không nêu ⇒ hai AI khác hãng nhau và khác hãng với phiên chính. Mặc định: vai `architect` (Gemini) và vai `plan-reviewer` (Codex).
  Phiên chính là Codex hoặc Gemini ⇒ thay bên trùng hãng bằng Claude Sonnet.
- Trong T3 (`flow-t3`): `t3.mjs giao <vai> --lan 1 --bac 1 --viec <mã>` cho từng người, kiểm model trả về đúng người cần. Ra sai model ⇒
  `t3.mjs ket-qua <ma> --dat huy` rồi lấy đích từ vai khác. Ngoài T3 ⇒ `worker-run.mjs` theo `flow-team`.

## 2. Viết đề

Cùng MỘT đề cho mọi người, gửi trong MỘT lượt, `isolation: "shared"`, ghi rõ chỉ đọc, không gọi thêm AI. Đề gồm:

1. Bài toán theo lời user, ai dùng và ưu tiên số một là gì.
2. Dữ kiện đã đo, tách riêng phần chưa đo. File nên đọc. Mã sổ chốt liên quan. Không đưa khoá hay dữ liệu thật.
3. **Bước 1: tự nghĩ phương án của mình trước**, ghi lại 5–8 dòng. Tránh bị bản nháp dẫn theo.
4. **Bước 2: phản biện bản nháp.** Trả về: chỗ sẽ hỏng (mỗi điểm một tình huống cụ thể và cách sửa, nặng trước) · phần thừa nên cắt ·
   phần còn thiếu · câu đang phân vân · bản nhỏ nhất đủ dùng · cách kiểm chứng. Tối đa 700 từ, kèm `path:line`, chỗ suy đoán ghi là suy đoán.
5. Dòng biên nhận theo `flow-team`.

## 3. Trong lúc chờ và khi có bài

- Gắn `da-giao`, báo user đã hỏi ai, rồi tự kiểm các dữ kiện còn thiếu. Không thăm dò.
- **Không tin ngay, không đếm phiếu.** Điểm nặng nào cũng mở code hoặc đo thật để đối chiếu. Hai AI cùng nói vẫn có thể cùng sai.
- Một người lỗi hoặc hết lượt ⇒ đổi tài khoản, rồi người khác hãng. Chỉ có một ý kiến thì nói rõ là một.
- Ghi `ket-qua` cho từng người. Bài về trước thì báo ngắn điểm chính, chờ đủ rồi mới chốt.

## 4. Trả user một bản duy nhất

Không dán nguyên bài của từng AI. Viết ngắn cho điện thoại:

1. Kết luận một câu: phương án nháp giữ, sửa hay bỏ.
2. **Bản đề xuất cuối**, đã gộp điểm đúng.
3. **Chỗ họ khác nhau, tôi chọn bên nào và vì sao.** Nêu cả điểm mình đã nghĩ sai.
4. Phần chưa kiểm được.
5. Một câu cần user quyết, nếu có. Quyết định kỹ thuật thì tự chọn.

User đã giao làm từ trước ⇒ áp dụng bản cuối và làm tiếp, không xin duyệt lại. Chỉ hỏi ý kiến ⇒ dừng ở bản đề xuất.
User chốt ⇒ ghi sổ chốt, phần `da_can_nhac` ghi các phương án đã loại.

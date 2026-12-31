---
name: flow-dynamic
description: Chạy việc theo luồng nhiều model AI, nhiều việc cùng lúc. Dùng khi user gõ /flow-dynamic, "cho nhiều AI làm", "chạy song song đi", "làm cùng lúc". KHÔNG dùng để hỏi ý kiến phản biện (flow-phan-bien).
argument-hint: "[việc cần làm, bỏ trống = mọi việc đang dở]"
---

# Chạy nhiều AI cùng lúc

User gõ lệnh này để nhắc: đừng ôm làm tuần tự một mình. Phạm vi là phần chữ đi kèm lệnh. Bỏ trống ⇒ mọi việc user đã giao trong phiên mà
chưa xong, kể cả tin nhắn chen giữa chừng. Có hiệu lực tới khi hết phạm vi đó, không cần user nhắc lại.

Đây là quyền giao AI phụ nhiều hãng, không phải quyền gộp thiếu kiểm, phát hành, xoá dữ liệu hay chi tiền. Không phải tool `Workflow`
(chỉ chạy Claude), trừ khi user nói rõ "workflow".

## Làm

1. **Rà đủ việc.** Liệt kê mọi việc trong phạm vi, đánh dấu cái nào phụ thuộc cái nào và cái nào sửa chung file.
2. **Chia mảnh** theo `flow-team` (mục "Chạy song song"). Mảnh độc lập, tách file ⇒ chạy cùng lúc, tối đa 4. Mảnh chồng file hoặc nối
   đuôi nhau ⇒ một AI làm lần lượt. Từ 3 mảnh viết code trở lên ⇒ lập bảng `## Làn` và dùng `lane-check.mjs ready`.
3. **Chọn model theo bảng vai, không theo thói quen.** Trong T3 ⇒ skill `flow-t3`: `t3.mjs giao <vai> --lan <n> --viec <mã>` cho từng
   mảnh với `--lan` khác nhau, rồi `delegate_task`. Ngoài T3 ⇒ `worker-run.mjs` theo `flow-team`. Không thay AI ngoài bằng Agent Claude.
4. **Báo user một bảng ngắn trước khi giao:** Việc · AI nào · chạy cùng lúc hay chờ việc nào. Không hỏi duyệt.
5. **Giao mọi mảnh sẵn sàng trong MỘT lượt**, gắn `da-giao` ngay. Trong lúc chờ, tự làm mảnh giữ lại cho mình. Không ngồi đợi, không thăm dò.
6. **Mỗi khi có bài về:** kiểm thật rồi mới nhận, ghi `ket-qua`, thả ngay mảnh vừa đủ điều kiện, không đợi cả nhóm.
7. **Soát chéo:** người soát khác hãng với người viết (`flow-review`). Đạt thì gộp theo `flow-merge`.

## Không máy móc

- Chỉ có một mảnh nhỏ ⇒ nói một câu "việc này một mảnh, làm thẳng nhanh hơn" rồi làm luôn. Vẫn dùng AI khác hãng để soát nếu rủi ro cao.
- AI lỗi hoặc hết lượt ⇒ sang bước kế theo `flow-t3`, báo một dòng đã đổi sang ai.
- User nhắn thêm việc giữa chừng ⇒ đưa vào danh sách ở bước 1, không bỏ việc đang chạy.

## Báo khi xong

Bảng: Việc · AI đã làm · kết quả và bằng chứng · phần chưa kiểm. Nêu rõ việc nào còn lại và đang chờ gì.

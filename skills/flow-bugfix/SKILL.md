---
name: flow-bugfix
description: Sửa trọn một lỗi người dùng tới gộp xong. Dùng khi app lỗi, crash, bấm không ăn, khách báo. KHÔNG dùng sửa CI/test đỏ (flow-fix), giải thích.
---

# Luồng sửa lỗi

File này chỉ ghi thứ tự. Cách làm từng bước nằm ở skill lẻ. Tự tái hiện theo yêu cầu, ảnh và code. Chỉ hỏi khi còn nhiều cách hiểu làm thay đổi kết quả.

| Bước | Skill | Khi nào | Qua bước khi | Hỏng thì |
|---|---|---|---|---|
| 1 | `flow-fix` | Luôn | Đã chứng minh nguyên nhân, lỗi hết, có bằng chứng | Sửa 3 lần không xong thì dừng, đưa 2-3 hướng |
| 2 | `flow-qa` | Lỗi hành vi | Luồng hỏng và luồng chính đều chạy đúng | Quay lại bước 1, quá 2 lần thì báo user |
| 3 | `flow-ui-design` | Sửa đụng giao diện | Hết lỗi nặng; sửa rất nhỏ thì gửi ảnh trước/sau | Tự sửa lỗi nặng rõ ràng |
| 4 | `flow-security` | Lỗi đụng tiền, quyền, đăng nhập, dữ liệu | Không còn lỗi cao chưa quyết | Tự sửa trong phạm vi, chặn khi chưa an toàn |
| 5 | `flow-review` | Fast tự soát, còn lại theo rủi ro | Hết lỗi nặng, có dấu | Tự sửa rồi soát lại, tối đa 2 vòng, còn thì hỏi; AI ngoài hết lượt thì soát nội bộ và báo |
| 6 | `flow-merge` | Bước 2–5 xanh: tự gộp, không hỏi [p126] | Đã gộp, đẩy lên và dọn | Theo skill |

**Đang có lỗi trên bản thật:** hỏi trước "quay lại bản trước trong lúc sửa không?" (`flow-rollback`). Không tự quay. Nói rõ dữ liệu không quay theo. Gộp xong hỏi có phát hành bản sửa không (`flow-release`).

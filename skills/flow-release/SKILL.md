---
name: flow-release
description: Đưa app lên mạng trọn quy trình tới khi bản thật chạy. Dùng khi "phát hành", "deploy", "đưa lên mạng", "cho khách dùng". KHÔNG dùng cho bước lẻ.
---

# Luồng phát hành

File này chỉ ghi thứ tự. Cách làm từng bước nằm ở skill lẻ. **Luôn hỏi user trước khi đưa bản mới lên, không tự phát hành sau khi gộp.**

| Bước | Skill | Khi nào | Qua bước khi | Hỏng thì |
|---|---|---|---|---|
| 1 | `flow-merge` | Còn thay đổi chưa gộp (tự gộp nếu xanh [p126]) | Bản phát hành nằm trên nhánh chính | Theo skill |
| 2 | `flow-security` | Đụng tiền, quyền, dữ liệu, hoặc lần đầu phát hành | Hết lỗi cao đã xác minh | Báo và hỏi "Sửa"; chưa sửa thì dừng phát hành |
| 3 | `flow-backup` | Có dữ liệu thật, chưa từng chọn | User đã chọn bật hay không | Không tự bật |
| 4 | `flow-publish` | Luôn | Bài thử nhanh trên địa chỉ thật đạt | Thiếu test, soát, QA: cảnh báo, user gật mới chạy. Khoá trong bản build: dừng, sang `flow-key-leak` |
| 5 | `flow-rollback` | Chỉ khi user bảo | Bản cũ chạy lại, đã nói dữ liệu không quay theo | Thử nhanh trượt thì chỉ báo user, không tự quay |

**Xong khi:** có bằng chứng bản thật đang chạy đúng phiên bản. Chưa có bằng chứng thì nói rõ là chưa xong.

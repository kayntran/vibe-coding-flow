# Chọn lượt soát và dự phòng

Dùng ở bước 2 của `flow-review`: định nghĩa "nhạy cảm", bảng lượt theo rủi ro, lý do chọn model, cách xử lý khi không còn AI ngoài.

**Nhạy cảm** = diff đụng đăng nhập/phân quyền, tiền/license/thanh toán, dữ liệu (migration, xoá, transaction), đồng thời,
xử lý secret, API công khai/webhook, hoặc > ~400 dòng; dự án có `.claude/flow.json` `"sensitive": [glob…]` thì dùng thêm.
Captain quyết từ `git diff --stat main...HEAD`, nói một dòng lý do. Máy (`flow-gate.mjs status`, dòng `nhạy cảm:`) tự nhận phần
quyền/tiền/migration theo file thật và đòi soát độc lập; xếp của captain được rộng hơn máy (đồng thời, webhook, > 400 dòng), không được hẹp hơn. Diff đụng database ⇒ lượt bảo mật dùng
`review-brief-security.md` (có checklist DB).

| Diff | Lượt (chạy song song) |
|---|---|
| Đã ở nhánh chính (phát hành khi chưa soát) | Soát khoảng từ lần phát hành trước tới bản hiện tại, không dùng `main...HEAD` |
| Thường | 1 lượt chất lượng theo thang `reviewer` (brief gồm bảo mật cơ bản) |
| Nhạy cảm | Như Thường + lượt `security-reviewer` (cùng commit đã qua `flow-security` thì dùng lại) |
| Tiền / auth / dữ liệu có rủi ro mất mát | Như Nhạy cảm + lượt `sensitive-reviewer` qua agy |

Ưu tiên khác họ model cho lượt bổ sung, tránh lặp lượt cùng vai và model đã chạy. Xem các bậc bằng `models.mjs chain <vai>`.
Nhãn `--model` của wrapper chọn đường chạy, còn `--role` chọn vai. Xem cách gọi ở `goi-ai-ngoai.md`.

**Không còn AI ngoài nào chạy được:** gọi Agent `code-reviewer` với `model: "sonnet"`, không đứng chờ có lượt. Báo user "Lần này
chỉ có AI soát nội bộ." Nếu cùng họ model với AI viết code thì nói rõ. Ghi `"reviewers"` thật vào JSON cuối. Agent này
trả về dạng chữ theo khuôn của `review-brief.md`; captain chép sang `findings` khi đóng dấu.

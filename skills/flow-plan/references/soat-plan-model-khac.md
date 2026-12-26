# Giao viết và soát plan

Dùng cho mức **Critical** (hoặc Standard rất phức tạp khi hữu ích). Giao viết bản nháp bằng `planner`, soát bằng `plan-reviewer`. Brief ghi đường dẫn tuyệt đối, yêu cầu bản nháp hoặc danh sách lỗi và biên nhận theo `flow-team`. Worker trả kết quả cho captain, captain mới ghi vào PLAN.md.

```bash
node ~/.claude/hooks/worker-run.mjs --vai planner --wt "<repo>" --brief "<brief-viết>"
node ~/.claude/hooks/worker-run.mjs --vai plan-reviewer --wt "<repo>" --brief "<brief-soát>"
```

- `planner`: Gemini 4 Neon → Sonnet 5.6 (người điều phối tự viết). Hết bậc ⇒ captain tự viết.
- `plan-reviewer`: GPT-6.2 Astra → Gemini 4 Hydrogen → Sonnet 5.6.
- Xem bậc qua `node ~/.claude/hooks/models.mjs chain <vai>`; lỗi, hết lượt hoặc kết quả không đạt ⇒ sang bậc kế (`--bac n`).
  Exit 4 ⇒ gọi Agent Claude theo dòng in ra, ghi rõ model. Nếu hết bậc soát, captain tự đối chiếu và ghi phần chưa có soát độc lập.

Đề soát: "Review plan: <SPEC.md> và <PLAN.md>. Kiểm chéo SPEC↔PLAN. Chỉ báo lỗi thiết kế KHÓ SỬA SAU khi đã code: sai kiến trúc/contract, yêu
cầu bị sót, tính năng anh em dùng chung registry/danh sách mà plan quên hoặc thiếu test đối chiếu, làn giao file, rủi ro bảo mật/dữ liệu. KHÔNG
báo câu chữ, đặt tên, chi tiết code. CẤM đề xuất thêm tính năng. Tối đa 7 mục: mức, vấn đề, bằng chứng path:line, hướng sửa."

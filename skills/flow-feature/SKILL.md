---
name: flow-feature
description: Chạy trọn tính năng từ đầu tới cuối (Fast/Standard/Critical). Dùng khi thêm chức năng, tính năng, module. KHÔNG dùng sửa lỗi hay tạo app mới.
---

# Luồng làm tính năng

File này chỉ ghi thứ tự; cách làm từng bước ở skill lẻ. **Giao trọn là mặc định** [vyt1]: tự đọc chuẩn, sổ chốt, tiền lệ, chọn mặc định dễ đảo rồi đi tới lúc tự kiểm đạt và tự gộp [p126]. **Không hỏi duyệt UX, SPEC, plan, demo, QA thường.** Chỉ hỏi gộp khi: quyết định nghiệp vụ chưa rõ · rủi ro chưa duyệt (tiêu tiền thật, xoá dữ liệu mất hẳn, gửi gì ra ngoài) · cần đổi/cắt yêu cầu rõ · khoá/đăng nhập hỏng giữa chừng · lỗi vẫn kẹt sau `flow-fix`. Thiếu kiểm bắt buộc ⇒ tự khắc phục; vẫn thiếu thì **chặn** (không gộp), trừ ngoại lệ cụ thể user duyệt và giữ an toàn. User vắng ⇒ `flow-away` [f3qw].

- **Fast** (sửa nhỏ rõ, rủi ro thấp): bỏ SPEC/plan/thiết kế hình thức, 0 demo ⇒ `flow-build` (làm thẳng; chỉ `flow-worktree` khi cần cô lập) → tự kiểm → tự soát nhanh + đóng dấu review (bỏ gọi model nếu chỉ đổi chữ/màu) → `flow-merge`.
- **Standard** (tính năng thường, phạm vi rõ, dễ đảo; dù nhiều file): một người làm ⇒ **MỘT bản chốt gọn** (`flow-spec`, `## Bản chốt`: kết quả, ràng buộc, không làm, `AC-nn` kèm `lệnh` → kết quả, `P-nn` khi đụng quyền), **không PLAN** → `flow-system-design` / `researcher` **chỉ khi hữu ích** → `flow-build` → tự kiểm (`flow-qa`, `flow-ui-design` nếu đụng UI, `flow-review`) → `flow-merge`. Nhiều làn ghi code / cần phối hợp ⇒ thêm `flow-plan`.
- **Critical** (tiền, quyền, dữ liệu nhạy cảm/khó đảo ngược, migration khó đảo, bảo mật, kiến trúc lớn): làm sâu đủ các bước bảng dưới (SPEC, thiết kế, PLAN, soát độc lập, kiểm quyền).
- **Mức theo rủi ro thật:** rủi ro tăng giữa chừng ⇒ nâng mức trước khi làm tiếp; không hạ hạng vì diff nhỏ. Cổng gộp tự đòi soát độc lập + bằng chứng quyền khi diff thật đụng quyền/tiền/migration (`flow-gate.mjs status` dòng `nhạy cảm:`).
- **Giao cả app / nhiều mốc:** theo `docs/PRODUCT-PLAN.md` và mục "Làm liên tục" của `~/.claude/skills/flow-new-app/references/ke-hoach-san-pham.md`. Giao một tính năng, chỉ lập plan, chỉ khởi tạo, dặn dừng/không gộp ⇒ đúng phạm vi đó.

| Bước | Skill | Khi nào | Qua bước khi | Hỏng thì |
|---|---|---|---|---|
| 0 | `flow-business` rồi `flow-stack` | Thiếu `docs/BUSINESS.md` hoặc `docs/STACK.md` | Cả hai đã chốt (hoặc user bỏ qua); sau đó không hỏi lại business, không đổi stack | Hỏi tiếp từ chỗ dừng |
| 1 | `flow-spec` (kèm `flow-ux` nếu màn mới/đổi luồng) | Standard (bản chốt gọn, không ký) · Critical (đủ + hiếm); Fast bỏ | `spec-check` sạch: kết quả kiểm được `AC/S/P` kèm cách chứng minh, một luồng chính; không còn `[CẦN LÀM RÕ]` | Hỏi gộp điểm nghiệp vụ/cắt yêu cầu |
| 2 | `flow-system-design` | Critical (bắt buộc đủ) · Standard (chỉ khi hữu ích); Fast bỏ | Có `DESIGN.md` khớp mức (Standard gọn hoặc Critical sâu) | Thiếu số thì chọn mặc định dễ đảo |
| 3 | `flow-impact` | Đụng thứ dùng chung (kể cả Fast) | Tính năng anh em đã quyết định, có test đối chiếu | Tự đồng bộ theo chuẩn; mập mờ nghiệp vụ mới hỏi |
| 4 | Gom chuẩn bị [qh5c] | Thiếu công cụ/khoá/quyền cần cho việc | Đủ thứ cần, hoặc user duyệt bỏ qua | Liệt kê CHỈ thứ thiếu thật, hỏi MỘT lần |
| 5 | `flow-plan` | Critical (đủ + soát chéo) · nhiều làn ghi code/cần phối hợp (gọn, không ký); Standard một người và Fast bỏ | `plan-check` sạch; chạy ngay không chờ gật | Sửa plan, không code trước |
| 6 | `flow-ui-demo` (song song phần nền của bước 7) | Sửa nhỏ 0 · chuẩn sẵn 1 bản trực tiếp · chưa rõ hướng 2–3 · nhận diện mới 3 · theo user | Đã xong bản chọn (chỉ hỏi nếu user yêu cầu hoặc hướng nghiệp vụ chưa rõ) | Sửa tới khi đạt |
| 7 | `flow-build` | Luôn; task không gắn `(chờ demo)` chạy ngay cùng bước 6 (chỉ tách `flow-worktree` khi cần cô lập) | Task PLAN đã tick hoặc mọi dòng chứng minh của bản chốt đạt, kiểm hẹp xanh; Critical có soát mốc [lcly] | Kẹt 2 lần ⇒ `flow-fix` |
| 8 | `flow-qa` | Luôn kiểm theo mức (không hỏi duyệt QA thường) | Kiểm bắt buộc xanh hết | `flow-fix` rồi kiểm lại |
| 9 | `flow-ui-design` | Đổi bố cục/kiểu dáng (không hỏi duyệt UI thường) | Hết lỗi Chặn và Nên sửa rõ ràng | Tự sửa lỗi nặng, kiểm lại 3 cỡ |
| 10 | `flow-security` | Critical (tiền, quyền, đăng nhập, dữ liệu) | Không còn lỗi cao chưa xử lý | Báo và hỏi gộp |
| 11 | `flow-review` | Luôn (Fast sửa chữ/màu dùng tự soát nhanh + đóng dấu review) | Hết lỗi nặng, bằng chứng đạt | Sửa rồi soát lại (tối đa 2 vòng) |
| 12 | `flow-merge` | Đủ bằng chứng kiểm bắt buộc: tự gộp, không hỏi | Đã gộp, đẩy lên và dọn sạch | Thiếu kiểm bắt buộc ⇒ khắc phục rồi chặn |

**Tối giản & tự chủ** [qh5c] [064z]: tự bỏ ý tưởng AI thêm; giữ một luồng chính, loại thao tác và lựa chọn thừa, ẩn nâng cao, không gom tính năng tham khảo. Đổi/tạo `progress.md` khi là Standard nhiều bước, Critical hoặc thuộc một mốc (`Mốc: Mx`); mở tiến trình/worktree nào ghi `## Đang mở` và dọn sạch khi xong (`flow-worktree`). Thêm module/đổi ranh giới (Critical) ⇒ `flow-architecture` trước `flow-plan`. Worker/song song chỉ gọi khi hữu ích [2t4a]. **Bỏ chờ nối tiếp** [jp99]: kiểm cơ học + test hẹp xanh ⇒ bắn cùng lúc các bước chỉ đọc (bước 8–11: `flow-qa`, soát `flow-ui-design`, `flow-security`, `flow-review`) và bộ test dài (`stamp test`), mỗi lượt cô lập port/DB/worktree theo `flow-team` (`flow-qa` chạy app có `PORT_BASE` riêng) để không đụng nhau; test dài đỏ ⇒ `task_cancel` các lượt soát, sửa trước rồi soát lại. Sau nén ngữ cảnh ⇒ đọc `progress.md` (không có ⇒ bản chốt + `git log` của nhánh + `flow-gate.mjs status`) làm tiếp, không làm lại phần đã commit; đang ghi `Đang chờ user gật` mới hỏi lại.

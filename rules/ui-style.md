---
paths:
  - "**/*.{tsx,jsx,vue,svelte,astro,html,css,scss}"
  - "**/{components,pages,views,screens,ui}/**"
---

# Phong cách UI — tối giản, ít chữ nhất mà người mới vẫn tự dùng được

AI hay thêm chữ giải thích khắp nơi ⇒ app rối. Mặc định ngược lại:
- **Mỗi màn hình một việc chính.** Nút chính nổi bật nhất; thứ phụ lùi xuống hoặc vào menu.
- **Bố cục kể luồng thay cho chữ:** thứ tự trên màn hình = thứ tự người dùng làm. Bố cục tự nói được thì không thêm chữ.
- **Đọc chuẩn và tái dùng thành phần của app trước khi code UI:** trước khi dựng màn hay control mới, đọc design system, token và thành phần dùng chung (`AI_RULES.md`, `docs/`, `src/shared/ui`, `components/ui`); thấy app đã có `Select`, `Titlebar`, `WindowControls`… thì bắt buộc tái dùng đúng thành phần đó, không tự dựng lại bản rời hay thay bằng control mặc định (native) của trình duyệt/hệ điều hành.
- **Icon luôn kèm nhãn 1 chữ** trừ nhà · in · tìm kiếm · đóng (X); thanh công cụ dày và nhóm nút điều khiển cửa sổ (`WindowControls`) được ẩn nhãn nhưng phải có `aria-label`/`title` (hiện khi rê chuột).
- **Nhãn 1–3 chữ, dạng động từ** ("Lưu", "Thêm từ"; không OK/Có/Không/Xác nhận). Không đoạn giải thích, không placeholder dài, không tooltip cho thứ hiển nhiên.
- **Bắt buộc có chữ rõ** ở việc không quay lại được: xoá, tiền, quyền, dữ liệu mất hẳn — nêu tên đối tượng, nút theo kết quả ("Xoá đơn"). Việc hoàn tác được ⇒ nút Hoàn tác, không hộp xác nhận.
- **Chỗ duy nhất được giải thích là màn hình trống** (chưa có dữ liệu): một câu + một nút làm bước đầu tiên.
- **Phản hồi bằng trạng thái**, không bằng thông báo chữ: nút đổi trạng thái, mục mới hiện ra, chỗ vừa lưu sáng lên.
- **Lỗi một dòng, ngay cạnh chỗ sai:** sai gì + làm gì tiếp.
- **Rê vào bấm được ⇒ con trỏ bàn tay** (nút, link, tab, mục menu, mục ô chọn, ô tick…); đang tắt ⇒ con trỏ cấm; thứ không bấm
  được không mang bàn tay. Đặt một lần ở CSS nền của app (mẫu kit: `src/shared/ui/interactive.css`), không thêm lẻ từng nút; lớp
  `cursor-default` shadcn đặt cho mục menu/ô chọn ⇒ đổi `cursor-pointer`.
- **Ô chọn luôn theo giao diện app, không dùng ô mặc định của trình duyệt:** không `<select>` trần, không `NativeSelect`; tái dùng
  `Select` sẵn có của app hoặc shadcn `Select` (app không có sẵn thì dựng MỘT thành phần `Select` chung, đủ bàn phím) cho mọi chỗ.
  `<select>` ẩn của thư viện (`aria-hidden`, `sr-only`/1px) để đồng bộ form không bị cấm.
- **Thứ mở ra từ nút thì tự đóng** (menu, danh sách thả xuống, khung nhỏ nổi trên trang): bấm ra ngoài, Esc, Tab ra ngoài, bấm lại nút,
  chọn xong. Dùng thành phần của app hoặc shadcn; phải tự viết thì MỘT đoạn dùng chung cho cả app, không viết lẻ từng menu, không đóng
  bằng `onBlur` hay `click` ở `document` (kẹt trên Safari, iPhone). Bảng chuẩn, mẫu code: `flow-ui-design/references/overlays.md`.
- **Thanh tiêu đề và nút cửa sổ (app desktop/cửa sổ có design riêng):** đọc cấu hình cửa sổ và tái dùng `Titlebar` + bộ nút cửa sổ
  (thu nhỏ, phóng to/khôi phục, đóng) có sẵn của app; KHÔNG tự bật lại titlebar/frame mặc định (native) của hệ điều hành hay thay
  khung tự làm bằng native; KHÔNG gắn thêm `Titlebar` hoặc bộ nút cửa sổ thứ hai ở màn con gây trùng thanh tiêu đề. App web thường
  hoặc app desktop không dùng custom titlebar thì không dựng titlebar hay nút cửa sổ giả.
- **Giới hạn kiểm tự động (`ui-check`):** `ui-check` chỉ kiểm DOM trình duyệt (bắt `<select>` hiển thị thật, trùng thanh tiêu đề/nút
  cửa sổ tự làm), không suy đoán khung cửa sổ hệ điều hành từ DOM; cấu hình native frame/titlebar (`Frameless`, `titleBarStyle`,
  `decorations`) cần kiểm ở file cấu hình app và nhìn app chạy thật.
- **Mọi chỉnh sửa giao diện đi qua token** (`flow-ui-design/references/tokens.md`): user bảo đổi màu, cỡ, khoảng cách ⇒ sửa
  token ở tầng phù hợp để mọi chỗ cùng loại đổi theo, không sửa riêng một chỗ. Chỉ một chỗ cần khác ⇒ thêm token thành phần hoặc
  biến thể, không gõ số rời. Không chắc user muốn đổi một chỗ hay mọi chỗ ⇒ hỏi.
- Trước khi thêm chữ nào: "bỏ đi thì người mới có kẹt không?" Không kẹt ⇒ không thêm. Thêm UI mới ⇒ đề xuất cái bỏ
  được trước, cái thêm sau. Dự án có design system riêng ⇒ theo nó, nguyên tắc này chỉ quyết chuyện lượng chữ.

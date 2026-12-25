---
name: flow-ui-design
description: Làm/soát giao diện tối giản — token bắt buộc, 3 cỡ màn, tràn chữ, nút che. Dùng khi làm UI thật, "soát giao diện", "bị tràn", "rối". KHÔNG dùng QA.
---

# Làm và soát giao diện

Hai chế độ dùng chung một bộ luật: **Làm** khi đang viết giao diện, **Soát** khi đã có màn chạy được.

## Thứ tự ưu tiên

1. Lời user và gu đã ghi ở sổ chốt (`mcp__so-chot__tim_chot`).
2. Design system và token trong code. **Token trong code là nguồn thật** của màu, chữ, khoảng cách; sổ chốt chỉ ghi hướng gu.
3. Bản demo đã chọn và `UX.md`.
4. Luật phong cách UI ở `~/.claude/rules/ui-style.md` (đọc nếu chưa nạp): mỗi màn một việc, ít chữ, nhãn 1-3 chữ dạng động từ,
   phản hồi bằng trạng thái, lỗi một dòng cạnh chỗ sai. Trùng với luật ở đây thì luật đó thắng.
5. Mặc định dễ đảo trong `references/defaults.md`, chỉ khi các nguồn trên không nói. Bảng đó là giá trị khởi đầu cho bộ token 3 tầng
   (`references/tokens.md`): có ngay từ đầu, đủ 8 nhóm, trạng thái, sáng/tối, độ dày.

**Chữ trên giao diện** (nhãn, thông báo, màn trống, lỗi, email): giọng, cách xưng hô và từ cấm lấy từ mục "Từ điển và giọng nói" của
`docs/BUSINESS.md`; dùng từ cấm (`_Tránh_`) là lỗi "Nên sửa". Khung và thư viện giao diện theo `docs/STACK.md`, không đổi hay thêm khi
user chưa bảo. Không hỏi user câu business (khách, giá, giọng): bản chưa nói ⇒ theo `ui-style.md`, ghi `(AI suy từ B-xx)`.

## Chế độ Làm

Design token bắt buộc cả 3 lúc: (1) **khởi tạo app mới** — mẫu `new-app` đặt sẵn `src/shared/ui/tokens.css` 3 tầng (chưa có thì dựng ngay theo `references/tokens.md`); (2) **tiếp quản dự án cũ** — kiểm kê nguồn token thật, giữ diện mạo cũ, chạy `--baseline` một lần để chặn lỗi mới; (3) **mỗi lần sửa design** — đọc nguồn token thật, **cấm hardcode**, máy kiểm `ui-token` + `ui-token-source` trong `flow-check` bắt buộc đạt.
1. Đọc chuẩn, tiền lệ, nguồn token thật và thành phần sẵn có; dùng lại trước khi tạo mới. **Bắt buộc tái dùng `Select`, `Titlebar`, `WindowControls` của app** (không thay bằng `<select>` native hay vẽ lại thanh tiêu đề/nút cửa sổ). Dự án có thư viện UI thì tra tài liệu chính hãng trước khi đoán API.
2. Giá trị màu, cỡ, khoảng cách lấy từ token. Thiếu thì thêm vào token, cấm gõ số rời / hardcode.
3. Mỗi màn đủ trạng thái: có dữ liệu, trống, đang tải, lỗi; nút có hover, focus, đang xử lý, tắt. Giữ `data-s="S-nn"`.
4. Phản hồi sau khi bấm:
   - Bấm Lưu: nút đổi trạng thái hoặc chỗ vừa lưu sáng lên.
   - **Thông báo nhỏ chỉ dùng khi có Hoàn tác** (vừa xoá, vừa lưu trữ).
5. **Tối giản sản phẩm:** giữ một luồng chính, loại bỏ thao tác và lựa chọn thừa, ẩn phần nâng cao (nếu thật sự cần); **tự bỏ ý tưởng AI thêm** (Ctrl+K, chuông thông báo, ảnh động trang trí) và **không gom tính năng tham khảo**.
6. Xong chạy Soát trên chính phần vừa làm.

## Chế độ Soát

### Bước 1: máy kiểm

Dự án có `.claude/ui.json`: `node ~/.claude/hooks/ui-check.mjs --dir <repo>` và máy kiểm `ui-token` + `ui-token-source` trong `flow-check.mjs` (bắt buộc). Dự án có sẵn lần đầu bật:
`node ~/.claude/hooks/ui-check.mjs --dir <repo> --baseline` một lần, để lỗi cũ chỉ nhắc, lỗi mới mới chặn.

### Bước 2: mở app xem thật

Cổng riêng: `node ~/.claude/hooks/wt-env.mjs alloc <worktree>`. **Luôn đủ 3 cỡ: 390, 768, 1280.** Mở màn trong phạm vi soát, chụp ảnh
từng cỡ và từng trạng thái, đi hết việc chính, đọc console. Danh sách kiểm: `references/checklist.md`. Thiếu kiểm cỡ màn bắt buộc ⇒ tự khắc phục; vẫn không mở được thì chặn gộp và báo rõ phần chưa kiểm (trừ ngoại lệ cụ thể user duyệt).

Soát app thật đang chạy: chỉ đọc, không gửi, không xoá, không đổi dữ liệu.

### Bước 3: ghi lỗi có bằng chứng

| Mức | Nghĩa | Ví dụ |
|---|---|---|
| **Chặn** | Không làm được việc hoặc rõ ràng hỏng | Nút bị che, chữ tràn mất nội dung, cuộn ngang, không chạm được, lỗi dấu tiếng Việt, thiếu trạng thái lỗi |
| **Nên sửa** | Vẫn làm được nhưng vướng hoặc phạm luật | Hai nút chính, nhãn không rõ, vùng chạm nhỏ, tương phản thấp, thiếu phản hồi, thao tác/lựa chọn thừa |
| **Gu** | Đúng sai tuỳ mắt | Khoảng cách, màu, cách trình bày, mật độ |

Mỗi dòng: `màn, cỡ, trạng thái | thấy gì | ảnh | hướng sửa`. Tách điều đã thấy với điều suy ra.

### Bước 4: xử lý

- **Chặn:** tự sửa ngay trong nhánh/thư mục đang làm, chụp lại đúng cỡ đó, rồi kiểm tra lại ảnh trước/sau.
- **Nên sửa:** sửa khi rõ ràng, thuộc phần đang làm và không đổi điều user đã duyệt; còn lại liệt kê.
- **Gu:** giữ chuẩn/gu sẵn có, không tự đổi bừa; chỉ ghi nhận nếu cần.
- Sửa 2 lần cùng lỗi không qua: dừng, kể bằng lời kèm ảnh.
- Không sửa kỳ vọng hay tắt máy kiểm cho khớp với lỗi.

**Không hỏi duyệt giao diện/QA thường.** Đủ bằng chứng kiểm 3 cỡ và máy kiểm ⇒ tự đi tiếp tới gộp; khi báo xong (hoặc sửa rất nhỏ) gửi kèm ảnh trước/sau theo khuôn. Chỉ dừng hỏi gộp khi chạm quyết định nghiệp vụ chưa rõ, rủi ro chưa duyệt, hoặc cần đổi/cắt yêu cầu.

## Đọc khi cần

- `references/tokens.md` — khi dựng hoặc thêm token (chế độ Làm, bước 0 và 2), hoặc soát màn dùng sai tầng token
- `references/defaults.md` — khi sổ chốt, token trong code và lời user đều không nói về màu, chữ, khoảng cách…
- `references/overlays.md` — khi thêm/sửa menu, danh sách thả xuống, khung nhỏ, hộp thoại (đóng khi nào, mẫu dùng chung, bẫy Safari)
- `references/checklist.md` — khi soát (chế độ Soát, bước 2)

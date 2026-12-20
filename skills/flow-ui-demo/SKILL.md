---
name: flow-ui-demo
description: Dựng bản giao diện hoàn thiện như app thật để chọn (0/1/2-3/3 bản). Dùng khi màn mới, "dựng vài bản giao diện", "xem mấy hướng". KHÔNG dùng cho Fast.
---

# Dựng giao diện thử theo mức

Đầu vào: `UX.md` (nếu có), `SPEC.md`, token/chuẩn sẵn có, sổ chốt, `docs/BUSINESS.md` (giọng và từ cấm ở "Từ điển và giọng nói") và `docs/STACK.md`. Không tự đổi hay thêm thư viện giao diện khi user chưa bảo. Không hỏi câu business; điều bản chưa nói ⇒ tự suy theo "Ranh giới tự suy" của `flow-business`, ghi `(AI suy từ B-xx)`. Mọi bản theo `~/.claude/rules/ui-style.md` (đọc trước nếu chưa nạp).

## Số bản

| Tình huống | Số bản | Cách làm |
|---|---|---|
| **Sửa nhỏ** (nhãn, màu, chỉnh nhẹ) | **0 demo** | Sửa thẳng trực tiếp, tự kiểm 3 cỡ, gửi ảnh trước/sau khi báo |
| **Chuẩn có sẵn** (đã có token, design system, bố cục rõ) | **1 bản trực tiếp** | Dựng thẳng 1 bản theo chuẩn/tiền lệ dự án, không hỏi duyệt demo thường |
| **Chưa rõ hướng** | **2–3 bản** | Mỗi bản khác một trục rõ (điều hướng, mật độ, vị trí việc chính, cách hiện danh sách) |
| **Nhận diện mới** (app/giao diện mới chưa có gu) | **3 bản** | Khác hướng nhận diện: màu, chữ, bố cục |
| **User yêu cầu khác** | **Theo user** | Làm đúng số bản user yêu cầu |

## Cách dựng

- **Bắn phần nền trước** [2t4a] [jp99]: trước khi dựng hoặc mở hộp hỏi chọn 2–3 bản, giao ngầm song song (`flow-team`; trong T3 là `delegate_task`) MỌI task không gắn `(chờ demo)` trong plan — DB, API, scraper, logic, test nền — rồi mới dựng/hỏi. 2–3 bản tách file (mỗi bản một thư mục/component riêng) cũng dựng song song.
- Làm ngay trong app của dự án (chỉ tách worktree khi cần cô lập), dùng stack và thành phần thật. Không HTML rời, không dịch vụ tạo giao diện ngoài. Chưa có app ⇒ `flow-new-app`.
- **Bản demo đầu phải hoàn thiện chuẩn chỉnh như app thật:** đúng design token và component/design system thật của app (bắt buộc tái dùng `Select`, `Titlebar`, `WindowControls`), dữ liệu sát thực tế, thao tác chính chạy được, đủ trạng thái chính. **Cấm khung thô / wireframe / hộp xám; bỏ bước duyệt khung.**
- **Tối giản sản phẩm:** giữ **một luồng chính**; tự bỏ ý tưởng AI thêm; loại bỏ thao tác và lựa chọn thừa; ẩn phần nâng cao (nếu thật sự cần); **không gom tính năng tham khảo** từ app khác.
- **Giữ cảnh (khi dựng ≥ 2 bản):** cùng dữ liệu mẫu tiếng Việt thực tế, cùng luồng, cùng việc chính để so sánh được. Mỗi bản gắn rõ một câu hợp với tình huống nào.
- **Đủ trạng thái:** mỗi màn có đủ trạng thái trong bảng `S-nn` của SPEC (trống, đang tải, lỗi, có dữ liệu). Gắn `data-s="S-nn"` vào phần tử gốc của từng trạng thái.
- **Thanh chuyển (chỉ khi dựng ≥ 2 bản):** thanh nhỏ nổi trên màn (`Bản 1…N`, nút bấm + phím `←/→`), hiện tên trục của bản. Chỉ bật ở dev (`import.meta.env.DEV`), không bao giờ có trong bản build phát hành.
- Chỉ làm giao diện và dữ liệu mẫu khi dựng nhiều bản để chọn; bản trực tiếp (1 bản) nối thẳng theo plan.

## Tự kiểm trước khi chốt / mở cho user

Lấy cổng riêng: `node ~/.claude/hooks/wt-env.mjs alloc <worktree>`. Mở từng bản ở **3 cỡ 390, 768, 1280**, xem ảnh chụp thật:
- Sửa lỗi rõ ràng: chữ tràn, nút bị che, cuộn ngang, chữ tiếng Việt lỗi dấu, trạng thái bấm không tới.
- Thiếu kiểm cỡ màn bắt buộc ⇒ tự khắc phục; vẫn thiếu thì không tự gộp, báo rõ phần chưa kiểm (trừ ngoại lệ cụ thể user duyệt).

## Chọn bản và hỏi khi cần

Ngay trước khi hỏi, kể cả khi dựng lại demo, rà lần nữa theo “Khi phải chờ” của `flow-team` [xwuk].
Ví dụ làn dữ liệu đã xong lúc dựng 3 bản ⇒ kiểm dữ liệu, SEO và bài nháp thuộc phạm vi đã giao ngay.
Chỉ việc chốt kiểu giao diện, bỏ bản thừa và kiểm ảnh bản chọn cần đợi lựa chọn. Gửi ảnh không có nghĩa user đã duyệt.

- **Không hỏi duyệt demo thường:** với 0 demo hoặc 1 bản trực tiếp ⇒ làm tiếp ngay, không dừng hỏi.
- **Khi dựng 2–3 hoặc 3 bản:** chỉ mở hỏi chọn (một lần gộp, AskUserQuestion) nếu quyết định hướng gắn với lựa chọn nghiệp vụ chưa rõ hoặc user đã yêu cầu xem để chọn; ngược lại tự chọn bản gọn, tối giản, dễ đảo nhất theo `BUSINESS.md`, sổ chốt và tiền lệ, ghi sổ chốt rồi đi tiếp.
- Khi cần mở cho user chọn: chạy app (kèm khung xem T3 Code / link xem từ xa theo `flow-t3` hoặc `flow-paseo`; không mở được máy ⇒ gửi ảnh từng bản), nêu 1 dòng + đánh đổi mỗi bản. Cho phép ghép bản. User vắng (`flow-away`) ⇒ tự chọn theo tiêu chí đã chốt, lưu ảnh trước khi gỡ.

## Chọn xong (khi dựng ≥ 2 bản)

1. Ghi bản đã chọn và hướng gu vào sổ chốt (`mcp__so-chot__ghi_chot`).
2. Gỡ các bản còn lại và thanh chuyển; tìm trong code bảo đảm không sót tên bản thừa hay thanh chuyển.
3. Giữ nguyên các `data-s="S-nn"`.
4. Quay về `flow-build` / `flow-feature` để hoàn tất phần việc còn lại.

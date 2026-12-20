# Mẫu SPEC.md

`docs/specs/<YYYY-MM-DD>-<slug>/SPEC.md`, **không đòi ký duyệt thường**. Hai dạng, `spec-check` nhận cả hai; SPEC cũ giữ dạng đang có.

## Dạng gọn — Standard một người (một bản chốt, không PLAN)

```
# <Tên việc>
## Bản chốt
- Kết quả: <xong thì người dùng làm được gì>
- Ràng buộc: <thứ phải giữ: hợp đồng, dữ liệu, chuẩn đã chốt [mã4]>
- Không làm: <thứ gần đó nhưng ngoài phạm vi>
- Tận dụng / Đã tra: <dùng sẵn trong dự án | thư viện X (MIT) | học logic Y (chi-hoc) | tự viết vì đã tra A, B nhưng …>  ← ghi khi đụng năng lực chuyên biệt hoặc giới hạn kỹ thuật
- AC-01: KHI <tình huống> THÌ HỆ THỐNG PHẢI <hành vi> — `<lệnh hoặc hành động>` → <kết quả mong đợi>
- P-01: <ai> <thấy|sửa|xoá> <gì>            ← chỉ khi đụng quyền; không đụng: "- Quyền: không áp dụng — <lý do>" hoặc bỏ
#### <Tên màn>                                ← chỉ khi có màn/trạng thái mới: bảng | mã | khi | thấy gì | làm được gì | như dạng đủ
```
Không có mã AC thì ghi dòng "- Thế nào là đạt:" cùng khuôn (lệnh trong dấu backtick, rồi → kết quả). Mã AC/S/P duy nhất toàn dự án (tiếp số sau mã lớn nhất trong docs/specs).
Việc hoá ra nhiều làn ghi code hoặc chạm tiền/quyền/dữ liệu khó đảo ⇒ nâng lên dạng đủ trước khi làm tiếp.

## Dạng đủ — Critical hoặc nhiều làn

Giữ tiêu đề `## Bạn duyệt` + 6 mục `###` (định dạng ADR-0006).

```
## Bạn duyệt
### Ai dùng
### Các màn hình            ← một luồng chính; mỗi màn: #### <tên màn> + bảng | mã | khi | thấy gì | làm được gì |; mã S-nn duy nhất toàn dự án, tiếp số sau mã lớn nhất trong docs/specs
                            ← đủ trạng thái có dữ liệu · trống · đang tải · lỗi ("Không tải dữ liệu" ⇒ chỉ cần có dữ liệu)
### Làm được gì             ← kết quả kiểm được dạng AC-nn: KHI … THÌ HỆ THỐNG PHẢI …
### Để sau                  ← giới hạn, thứ loại bỏ/ẩn bớt (không gom tính năng tham khảo, không ý tưởng AI thêm)
### Phí phát sinh
### Ai thấy/sửa được dữ liệu gì   ← - P-01: <ai> <thấy|sửa|xoá> <gì> · hoặc "Không áp dụng — <lý do>" (P-nn cũng duy nhất toàn dự án)
## Kỹ thuật
- Tận dụng / Đã tra: <thẻ docs/research/, thư viện/repo đã chọn hoặc lý do tự viết nếu đụng năng lực chuyên biệt>
```

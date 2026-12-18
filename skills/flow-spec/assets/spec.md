# Mẫu SPEC.md

`docs/specs/<YYYY-MM-DD>-<slug>/SPEC.md`: Standard viết tóm tắt ngắn gọn (mục tiêu, kết quả kiểm được `AC-nn`, luồng chính & màn `S-nn`, giới hạn, quyền `P-nn`), Critical viết đủ sâu; **không đòi ký duyệt thường**. Vẫn giữ tiêu đề `## Bạn duyệt` + 6 mục `###` để tương thích máy kiểm `spec-check` (định dạng ADR-0006).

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
```

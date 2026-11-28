# Mẫu brief và receipt

Brief tự đủ (worker không đọc được hội thoại), < 800 ký tự, chỉ phần riêng của việc (quy ước chung nằm sẵn trong
body agent). Spec dài ⇒ ghi file rồi trỏ đường dẫn.

```
outcome=<một kết quả kiểm được>
scope=<path được sửa; còn lại chỉ đọc>
constraints=<điều cấm quan trọng>
accept=<lệnh chính xác, xanh = xong>
plan=<PLAN.md> lane=<tên> base=<nhánh mốc>     ← khi giao làn song song (hook kiểm bảng làn, audit lúc nộp)
PORT_BASE=<n>                                  ← khi worker chạy app (hook chặn qa-tester thiếu port)
```

Receipt, MỘT dòng cuối báo cáo:

```
return=done|done_with_concerns|needs_context|blocked; paths=…; checks=<output accept có số thật>; shared=<đã đổi gì dùng chung>; decided=<quyết định tự chọn>; unchecked=<chưa làm/chưa kiểm>; blocker=…; stop
```

- Ba mục `shared` · `decided` · `unchecked` bắt buộc với mọi worker trừ `test-runner`. Không có thì ghi `không` (đó là câu trả lời
  hợp lệ); để trống hoặc chép nguyên mẫu `<…>` thì hook SubagentStop trả lại MỘT lần.
- `shared`: thứ nơi khác cũng dùng mà worker đã đổi (hàm/kiểu/schema/cấu hình/hằng số xuất ra). `decided`: chỗ brief không nói
  mà worker tự chọn. `unchecked`: việc chưa làm hoặc chưa kiểm được. Captain đọc ba mục này trước khi xem diff.
- `return=needs_context|blocked`: worker đã dừng nên không đòi ba mục, chỉ cần `blocker=`.
- `test-runner`: `return=green|red|blocked; stop`, không đòi ba mục.
- Dòng biên nhận phải là dòng CUỐI CÙNG của báo cáo, không bọc ``` hay `>`; có chữ phía sau ⇒ coi như thiếu, bị trả lại một lần.

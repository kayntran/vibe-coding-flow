# Điều phối T3 trên máy

Mọi lệnh dưới đây nối sau `node ~/.claude/hooks/t3.mjs`. Bộ chọn không gọi AI, không gửi việc và không thay cấu hình tài khoản.
T3 thực thi. Không dùng lượt chỉ định đích danh hoặc workflow nội bộ làm mẫu cho lựa chọn tự động.

## Một việc, một người nhận

1. Giữ model phiên chính. Lệnh xác định được như lọc log, đếm, kiểm tra đầu ra thì dùng script. Việc nhỏ tự làm khi giao đi lâu hơn.
   Chia những việc độc lập đáng kể theo `flow-team`. Nếu có bảng làn, giữ làn trước khi xin tài khoản.
2. Dùng `giao <vai> --lan <n> --viec <mã>` cho việc thật. Mã duy nhất trên máy, ví dụ tên dự án, mốc và làn nối bằng dấu chấm.
   Lần thử lại cùng việc dùng lại mã. Nếu báo đã giữ chỗ, xem `bao-cao`, không tạo mã khác để vượt chặn.
   Chỉ gọi đúng một `buoc[0].target` khi lệnh thành công. Không gọi song song các bước dự phòng hoặc gọi thêm `deXuat`.
   Mã `ma` trả về là biên nhận của lần thử. Bỏ `--viec` khi chỉ xem thử, không giữ chỗ hay tính là đã chạy.
3. Sau khi T3 nhận việc, chạy `da-giao <ma> --task <taskId>`. Chỉ báo đã gửi đến khi có bằng chứng thực thi.
   Khi quay lại sau nén, đối chiếu hàng đợi và `bao-cao`. Không thăm dò việc còn chạy. Làm ngay phần độc lập còn lại.
4. Xong thì kiểm đầu ra. Chạy `ket-qua <ma> --dat dat` nếu đạt, dùng `loi` nếu thất bại hoặc `huy` nếu chưa gửi hay đã hủy.
   Không giải phóng việc chưa rõ đã dừng. Nếu sai đích, báo rõ và kiểm lại trước khi giao tiếp. Giá trị null nghĩa là chưa xác minh.
   Ghi kết quả ngắn, đường dẫn bằng chứng, phần chưa kiểm. Hạn chế báo cáo 300 từ khi đủ, không dán toàn bộ log.
5. Khi phải thử lại, đóng đúng lần cũ và giữ danh sách ID đã lỗi. Hết hạn mức dùng `het-luot`, lỗi đăng nhập Gemini dùng `loi-login`.
   Sửa lỗi môi trường hoặc dữ liệu trước khi nâng model. Không tự bật Fast, Opus, Ultracode hoặc mua thêm lượt.

## Chính sách

- Mặc định `--che-do doi-chieu` giữ vai hiện tại, bỏ hạn mức mới xác nhận đã cạn, sửa mã DeepSeek cũ khi thấy bản 1214.
  Ghi riêng đề xuất tiết kiệm. `bao-cao` tổng hợp 7 ngày trượt. Không tự bật thử nghiệm khi hết 7 ngày.
- Khi được chọn thử, `--che-do tiet-kiem` dùng Luna High và Helium High cho phần code, đọc và nghiên cứu phù hợp.
  Việc nhỏ, chạy test có thêm Flash đúng danh mục Factory của vai. Giữ vai nghiêm ngặt, soát độc lập và lựa chọn người dùng.
  Chỉ xét Claude dự phòng sớm nếu còn dưới một ngày, còn dư tuần và hơn 30% phiên, chưa giữ cho việc khác.
- Quay lại `--che-do cu` nếu cần. Biến môi trường `FLOW_T3_MODE` chọn mặc định. Cờ từng lệnh ưu tiên hơn.
- `han-muc` đọc dữ liệu cục bộ và ghi mẫu, không kiểm tra đăng nhập bằng lời gọi AI. Mẫu quá 15 phút hoặc qua reset là chưa rõ.
  Hook Flow lấy mẫu theo hoạt động cách ít nhất 5 phút, không tạo tiến trình khi máy rảnh. T3 có thể chưa làm mới dữ liệu.
- Sổ trong `~/.claude/cache/t3-flow.sqlite` dùng Node có node:sqlite. Số việc giữ chỗ là ước lượng tải, không trừ token giả.
  Sau 5 phút chưa gắn tác vụ hoặc 6 giờ đang chạy, kiểm thủ công việc bị treo. Giữ mã đến khi xác nhận kết quả.
  Thống kê này chỉ gồm lệnh qua bộ chọn. Không suy tổng chi phí hay hiệu quả model khác từ một lượt chạy.

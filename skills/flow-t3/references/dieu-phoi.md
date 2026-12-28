# Điều phối T3 trên máy

Mọi lệnh dưới đây nối sau `node ~/.claude/hooks/t3.mjs`. Bộ chọn không gọi AI, không gửi việc và không thay cấu hình tài khoản.
T3 thực thi. Không dùng lượt chỉ định đích danh hoặc workflow nội bộ làm mẫu cho lựa chọn tự động.

## Phiên điều phối và Flow Monitor

- `dieu-phoi` đọc các dự án đang mở, số worker đi qua Flow, sai đích, lỗi T3 và mức dùng trong 7 ngày từ kho Flow Monitor.
  Dùng `dieu-phoi --tu <ISO>` để kiểm từ một mốc cụ thể. Xem thời gian cập nhật và các sự kiện chưa quy được về dự án.
  `current.skill` chỉ cho biết mốc phiên so với bản hướng dẫn. Chỉ `workers.confirmed` mới xác nhận đích chạy khớp sổ.
  `unlinked` là không có biên nhận, chưa đủ bằng chứng kết luận sai. `otherMode` so với mặc định hiện tại, có thể do chỉ định riêng.
- Flow công bố đúng một phiên điều phối cho mỗi dự án có phiên chính hợp lệ qua bảng `project_coordinators` của sổ Flow.
  Không tính phiên hệ thống, worker, mục đã lưu trữ và thư mục nháp T3. Dự án trống chờ phiên đầu tiên.
  Khi user cần chuyển vai giữa hai phiên chính cùng dự án, theo `flow-sessions`. Không tự nhận vai thay phiên đang nghỉ.
- Dữ liệu lịch sử đọc cục bộ, chỉ đọc, không tự bật app. Thiếu hoặc cũ thì báo đúng tình trạng. Không tự đổi model theo mẫu nhỏ.

## Một việc, một người nhận

1. Giữ model phiên chính. Lệnh xác định được như lọc log, đếm, kiểm tra đầu ra thì dùng script. Việc nhỏ tự làm khi giao đi lâu hơn.
   Chia những việc độc lập đáng kể theo `flow-team`. Nếu có bảng làn, giữ làn trước khi xin tài khoản.
2. Dùng `giao <vai> --lan <n> --viec <mã>` cho việc thật. Mã duy nhất trên máy, ví dụ tên dự án, mốc và làn nối bằng dấu chấm.
   Lần thử lại cùng việc dùng lại mã. Nếu báo đã giữ chỗ, xem `bao-cao`, không tạo mã khác để vượt chặn.
   Khi lệnh thành công, truyền nguyên `clientRequestId` (= `ma`) và `buoc[0].target` vào `delegate_task`. Dùng lại cùng ID nếu mất phản hồi, không tạo bản sao.
   Mã `ma` trả về là biên nhận của lần thử. Bỏ `--viec` khi chỉ xem thử, không giữ chỗ hay tính là đã chạy.
3. Sau khi T3 nhận việc, chạy `da-giao <ma> --task <taskId>`. Chỉ báo đã gửi đến khi có bằng chứng thực thi.
   `mismatch` báo khác đích ngay khi thấy dữ liệu. Biên nhận vẫn gắn. Kiểm chỉ định user, không tự giao lại hoặc dừng việc đang chạy.
   `verifiedTarget: null` là chưa đủ dữ liệu. `lech` không tính đạt. Nếu quên gắn, Flow có thể nối bằng UUID và phiên cha ở lần hoạt động sau.
   Khi quay lại sau nén, đối chiếu hàng đợi và `bao-cao`. Không thăm dò việc còn chạy. Làm ngay phần độc lập còn lại.
4. Xong thì kiểm đầu ra. Chạy `ket-qua <ma> --dat dat` nếu đạt, dùng `loi` nếu thất bại hoặc `huy` nếu chưa gửi hay đã hủy.
   Không giải phóng việc chưa rõ đã dừng. Nếu sai đích, báo rõ và kiểm lại trước khi giao tiếp. Giá trị null nghĩa là chưa xác minh.
   Ghi kết quả ngắn, đường dẫn bằng chứng, phần chưa kiểm. Hạn chế báo cáo 300 từ khi đủ, không dán toàn bộ log.
5. Khi phải thử lại, đóng đúng lần cũ và giữ danh sách ID đã lỗi. Hết hạn mức dùng `het-luot`, lỗi đăng nhập Gemini dùng `loi-login`.
   Sửa lỗi môi trường hoặc dữ liệu trước khi nâng model. Không tự bật Fast, Opus, Ultracode hoặc mua thêm lượt.

## Chính sách

- Mặc định bỏ cờ chế độ. `coder-mini` (việc nhỏ), `coder-lite` (theo mẫu, dịch, tài liệu, lint), `test-runner` (chạy test)
  và `recon` (đọc log hoặc tìm câu trả lời cụ thể) dùng `tiet-kiem`. Chọn Luna Standard, Helium hoặc Flash theo vai.
  Việc cần phân tích nguyên nhân dùng `debugger`, logic mới dùng `coder`, không hạ vai vì ít file.
- Vai còn lại dùng `doi-chieu`, giữ model hiện tại và ghi riêng đề xuất model tiết kiệm. Không chạy hai lần.
  `bao-cao` tổng hợp 7 ngày trượt. Không tự đổi chế độ sau 7 ngày. Giữ lựa chọn đích danh của người dùng.
- Mọi vai, kể cả UI và soát độc lập, đều cân bằng tài khoản ngay trong cùng model theo hạn mức, thời gian đến reset và số việc đã giữ thật.
  Cộng phiên đang chạy ở T3 và chỗ giữ không trùng. Khi còn dưới 45 phút trước khi cạn ở tốc độ vừa đo (trước reset), hoặc đã bận từ hai phiên, ưu tiên chia tải trước khi xét nhịp ngày. Mẫu thiếu không coi như hết.
  Không trừ chỗ của đề xuất chưa chạy. Hạn mức thấp thì ưu tiên tài khoản khác còn dư. Khi hết lựa chọn tốt hơn vẫn giữ phương án còn dùng được.
  Không giữ tài khoản dự phòng cố định. Mọi tài khoản đang bật và dùng được đều tham gia từ đầu, kể cả khi T3 đặt chúng làm Fallback cho phiên chính.
- `--che-do cu` dùng lại bảng model cũ, vẫn cân bằng tài khoản. Biến môi trường `FLOW_T3_MODE` chọn mặc định. Cờ từng lệnh ưu tiên hơn.
- `han-muc` đọc số mới nhất cho từng cửa sổ từ Flow Monitor và T3. Xem `source`, `measuredAt`, `remaining`, `reset`.
  Mẫu quá 15 phút là chưa rõ. Trong tối đa 24 giờ và trước reset, số cũ chỉ giúp giảm ưu tiên, không khóa tài khoản.
  Không suy hạn mức 5 giờ từ số dư tuần. Không tự bấm Làm mới.
  Khi Codex hết lượt, ghi đúng ID rồi lấy lại danh sách cùng vai và làn. Thử hết các tài khoản Codex khả dụng cùng model
  trước khi đổi nhà. Dấu hết lượt cũ được đối chiếu với lượt bắt đầu và hoàn thành thành công sau mốc ghi.
  Hook Flow lấy mẫu theo hoạt động cách ít nhất 5 phút, không tạo tiến trình khi máy rảnh. T3 có thể chưa làm mới dữ liệu.
- Sổ trong `~/.claude/cache/t3-flow.sqlite` dùng Node có node:sqlite. Số việc giữ chỗ là ước lượng tải, không trừ token giả.
  Sau 5 phút chưa gắn tác vụ hoặc 6 giờ đang chạy, kiểm thủ công việc bị treo. Giữ mã đến khi xác nhận kết quả.
  Thống kê này chỉ gồm lệnh qua bộ chọn. Không suy tổng chi phí hay hiệu quả model khác từ một lượt chạy.

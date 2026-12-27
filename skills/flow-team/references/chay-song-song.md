# Chạy song song nhiều làn

## Mục lục
- Trước khi giao: hàng sẵn sàng theo phụ thuộc
- Khi giao
- Khi làn trả về
- Khi nào KHÔNG song song

## Trước khi giao: hàng sẵn sàng theo phụ thuộc

Bảng `## Làn` trong PLAN.md phải qua `node ~/.claude/hooks/lane-check.mjs plan <PLAN.md>` (exit 0). Số wave nó in ra chỉ là thứ tự
tham khảo; giao theo **hàng sẵn sàng** (ready-queue) [jp99]:
- Chạy `node ~/.claude/hooks/lane-check.mjs ready <PLAN.md>` ngay, sau nén và sau mỗi kết quả. Các lệnh dưới nối vào cuối lệnh này.
  Sổ dùng chung giữa các worktree của cùng repo có cùng đường dẫn PLAN tương đối. Khi còn việc đang chạy, giữ nguyên bảng.
- Với từng làn READY, chạy `claim <lane> <mã-giữ>` bằng mã duy nhất. Chỉ giao nếu lệnh thành công. Khi có taskId,
  chạy `start <lane> <taskId> --claim <mã-giữ>`. Giữ mã task thật. Với phần tự làm, dùng `start <lane> <mã-riêng>`.
- Chạy `done <lane> <taskId>` khi nhận bài. Chỉ sau khi kiểm đạt và tích hợp mới chạy `verified <lane> <taskId>`.
  Lỗi dùng `fail <lane> <taskId>`. Sau khi xác minh đã dừng, kiểm phần dở rồi `reopen <lane> <taskId>`. Nếu chưa gửi thì dùng mã giữ.
  Mỗi lệnh in lại hàng đợi. WARN sau 5 phút đủ điều kiện là tín hiệu kiểm tra chỗ trống, không cho phép chạy chồng việc.
- Lúc đầu giao trong MỘT message mọi làn không có `depends_on`.
- Mỗi khi một làn trả về và đã nhận xong (audit sạch, tích hợp vào nhánh tích hợp), thả ngay mọi làn mà toàn bộ `depends_on` đã nhận
  xong — không chờ các làn khác cùng wave, không chờ làn chậm không liên quan.
- Làn phụ thuộc mà tách worktree thì tách từ nhánh tích hợp SAU khi các làn nó phụ thuộc đã gộp vào đó.
- Giữ tối đa 4 làn đang chạy cùng lúc (nút cổ chai là soát diff); làn sẵn sàng dư ra xếp hàng, có chỗ trống là thả.

## Khi giao

- Mặc định `isolation: "shared"` cho vai chỉ đọc và các làn viết có `scope=` tách bạch hoàn toàn (không giao nhau, không tranh build/dev-server/DB/port; captain commit chung). **Cấm tạo worktree riêng cho từng làn nhỏ** (`-a`, `-b`, `-c`… hay rải ra thư mục cha). Chỉ dùng `isolation: "worktree"` (đặt trong `.claude/worktrees/`) khi sửa chồng file, đụng build/dev-server/DB/cài gói hoặc cần nhánh riêng — giữ **tối đa 2–3 worktree đồng thời** và **gỡ ngay khi tích hợp xong làn đó** (`node ~/.claude/hooks/don.mjs "<wt>"`) trước khi thả làn kế. Captain làm UI cùng lúc.
- Brief ghi `lane=<tên>` và `scope=` đúng glob của làn trong bảng. Worker cần sửa file ngoài scope ⇒ DỪNG, trả
  `return=needs_context` kèm tên file (luật nằm sẵn trong body `coder`/`coder-lite`).
- Làn cần chạy app/dev server/`qa-tester` ⇒ tách worktree và cấp port: `node ~/.claude/hooks/wt-env.mjs alloc <đường worktree>` ⇒ in
  `PORT_BASE=<n>`; app dùng các port `n..n+19`, ghi `PORT_BASE` vào brief. Không bao giờ dùng port mặc định của dự án.
- Cô lập dữ liệu mỗi làn: `alloc` in thêm `FLOW_DB_NAME`, `FLOW_TEST_DATA`; `wt-env.mjs env <worktree>` in khối biến cho
  `.env.local` của worktree. Mỗi làn một database thử riêng (nhánh Supabase/Neon KHÔNG mang dữ liệu thật, `supabase
  start`, hoặc container), dữ liệu thử riêng, khoá test riêng. Brief ghi rõ; cấm chép `.env` của thư mục chính, cấm nối
  database thật.
  Worktree chỉ cô lập file: không chạy migration đồng thời lên cùng DB local.
- Việc đánh giá độc lập (research, review plan, nhiều debugger cho nhiều lỗi, 2 lượt Codex) gửi trong MỘT message.
- **Không đứng chờ user rỗng**: theo “Khi phải chờ” của `flow-team` trước khi mở `AskUserQuestion`, khi một làn trả kết quả và trước khi dừng.
- Giao xong không ngó chừng (không sleep/poll/đọc log) — hệ thống tự báo khi xong.

## Khi làn trả về

Trước khi nhận (làn tách worktree):
`node ~/.claude/hooks/lane-check.mjs audit <PLAN.md> <lane> --branch <nhánh làn> --base <mốc làn tách ra>`
(mốc = nhánh tích hợp nếu làn có `depends_on` và tách từ đó, `main` nếu làn không phụ thuộc). Làn chạy `shared` thì bỏ `--branch`/`--base` để kiểm phạm vi file vừa sửa trong cùng thư mục. Audit tính cả file chưa commit.
Có file ngoài scope (`OUTSIDE`) ⇒ không gộp; xem file đó: hợp lý thì cập nhật bảng + chạy lại `plan` (có thể đụng làn
khác), không hợp lý thì trả worker gỡ ra.

## Khi nào KHÔNG song song

Song song khi có ≥ 2 mảnh độc lập, `scope=` tách file, mỗi mảnh đáng kể (≥ ~2–3 phút cho một worker). Số đo: hai agent khác nhau
sửa CHỒNG file song song ⇒ 41,7% PR xung đột, arXiv 2607.04697 ⇒ điều kiện cứng là tách file, không phải tổng thời gian. Giữ tuần tự khi:
- Chỉ 1 mảnh, hoặc mọi mảnh đều nhỏ (< ~2 phút: giao + soát tốn hơn phần tiết kiệm) ⇒ captain hoặc một worker làm tuần tự.
- Các mảnh sửa chồng file, hoặc `lane-check plan` vẫn báo OVERLAP/HOT sau một lần chỉnh bảng ⇒ gộp các làn đó thành một.
- Việc nguyên khối (một luồng logic xuyên nhiều file, refactor đổi tên rộng, nâng framework) ⇒ không tách.
- Các làn phụ thuộc nhau thành chuỗi dài (mỗi bậc chỉ 1 làn) ⇒ tuần tự thật sự, bỏ song song.
- Captain không đủ sức soát diff >4 làn một lúc ⇒ giữ ≤4: nút cổ chai là review, không phải tốc độ viết.

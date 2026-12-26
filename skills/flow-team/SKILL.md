---
name: flow-team
description: Chọn worker/model, brief, receipt, chạy song song, thang leo. Dùng khi gọi AI phụ, chia làn, worker lỗi. KHÔNG dùng khi captain tự làm.
user-invocable: false
---

# Đội hình & giao việc

**Đang chạy trong Paseo** ⇒ giao y như dưới (Agent tool / CLI chạy `run_in_background`, hiện ở ô "background tasks" dưới khung
chat); không tạo phiên hay workspace Paseo cho worker [5wud]. Nhắn, bàn giao, cho user xem app ⇒ skill `flow-paseo`.
**Đang chạy trong T3 Code** ⇒ chọn vai, brief, receipt như dưới, còn giao/nhận theo skill `flow-t3`: luồng con `delegate_task`, chia làn
bằng `t3.mjs giao`, không dùng `worker-run` [445w].

## Chọn worker

**Worker chỉ gọi khi hữu ích:** một mảnh nhỏ (Fast, Standard gọn) tự làm nhanh hơn gọi worker. Tách worker/song song khi có ≥ 2 mảnh độc lập đáng kể, cần model khác hãng để soát Critical, hoặc chạy nền trong lúc captain làm việc không phụ thuộc.
Vai nào, giao khi nào, không giao gì, model nào ⇒ `references/chon-worker.md`.

- **Trước mọi lần gọi CLI ngoài** (codex, agy, cursor-agent, grok, devin): `node ~/.claude/hooks/cli-check.mjs <tên>`.
  Chưa sẵn sàng ⇒ sang bậc dự phòng; chỉ đưa user lệnh đăng nhập khi lý do là `not-logged-in` (hết lượt/mất mạng thì không).
- Chọn model theo bảng chia việc và model user chỉ định. Có lịch sử ⇒ xem thêm `node ~/.claude/hooks/chi-phi.mjs goi-y <vai>` (đạt đã đánh dấu,
  token, thời gian; thiếu dữ liệu thì nó nói thiếu): chỉ là gợi ý, không đổi cấu hình, không ép đổi model đã chỉ định.
  Xong lượt ⇒ `chi-phi.mjs dat <id> co|khong` để lần sau so được.
- Gọi Agent luôn ghi `model` theo vai và bậc. Với `Explore`, `Plan`, `general-purpose` ghi `model: "sonnet"`; cần dự phòng ⇒
  Hydrogen qua `worker-run.mjs --vai explore` (`--bac 2`, xem lệnh đầy đủ ở bảng vai).

Captain tự làm: tìm kiếm "X ở đâu" bằng MỘT lệnh `rg` nhiều path + nhiều `-e` (worker tìm kiếm tốn 30–45K token và
sót dòng — đo 2026-09-28) · phỏng vấn · việc Fast/Standard gọn hoặc các bước phụ thuộc nhau · việc dự án khai captain-only.

## Chạy song song

Chia nhiều làn ⇒ đọc `references/chay-song-song.md` trước khi giao. Cốt lõi:
- Song song khi có ≥ 2 mảnh độc lập, `scope=` tách file, mỗi mảnh đáng kể (≥ ~2–3 phút); tuần tự khi chỉ 1 mảnh nhỏ hoặc sửa chồng file.
- Bảng `## Làn` trong PLAN.md phải qua `node ~/.claude/hooks/lane-check.mjs plan <PLAN.md>` (exit 0). Giao theo **hàng sẵn sàng**: làn
  nào mọi `depends_on` đã nhận xong là thả ngay, không chờ cả wave hay làn chậm không liên quan.
- Mặc định `isolation: "shared"` cho vai chỉ đọc và các làn viết có `scope=` tách bạch hoàn toàn (không giao nhau, không tranh build/dev-server/DB/port; người điều phối commit chung). **Cấm tạo worktree riêng cho từng làn nhỏ** (`-a`, `-b`, `-c`…); chỉ dùng `isolation: "worktree"` (đặt trong `.claude/worktrees/`) khi sửa chồng file/đụng build-DB hoặc cần nhánh riêng, **tối đa 2–3 worktree/repo** và gỡ ngay khi tích hợp xong làn đó bằng `don.mjs`. Brief ghi `lane=` và `scope=`.
- Cô lập dữ liệu mỗi làn: database thử riêng, dữ liệu thử riêng, khoá test riêng, ghi rõ trong brief; cấm chép `.env` của thư mục
  chính, cấm nối database thật. Làn dùng `worktree` cũng chỉ cô lập file: không chạy migration đồng thời lên cùng DB local.
- Làn cần chạy app/dev server/`qa-tester` ⇒ tách worktree và cấp port bằng `wt-env.mjs alloc` (chỉ cấp port; port là cổng forward khi chạy máy ảo), không bao giờ dùng port mặc định của dự án.
- Giao xong không ngó chừng (không sleep/poll/đọc log) — hệ thống tự báo khi xong. Chống treo 3 tầng ⇒ `references/chong-treo.md`.
- **Không đứng chờ user rỗng** [2t4a] [jp99]. Áp dụng mục “Khi phải chờ” cả khi chỉ một người làm.
- Làn trả về: `lane-check.mjs audit` trước khi nhận; có file ngoài scope (`OUTSIDE`) ⇒ không gộp.
- KHÔNG song song khi: chỉ 1 mảnh nhỏ hoặc sửa chồng file · `lane-check plan` vẫn báo OVERLAP/HOT sau một lần chỉnh bảng · việc nguyên khối
  · chuỗi phụ thuộc dài mà mỗi bậc chỉ 1 làn · cần soát diff >4 làn một lúc (giữ ≤4 làn đang chạy).

Mỗi lần worker báo xong là một lần phiên chính đọc lại cả ngữ cảnh ⇒ ≥3 việc độc lập chỉ cần kết quả cuối thì xem
`references/gom-bao-xong.md`. Một worker xong gửi HAI tín hiệu: xử lý ở tín hiệu đầu, tín hiệu sau không có gì mới ⇒
không gọi tool, không nhắn user.

## Khi phải chờ

1. Trước khi hỏi, trước khi dừng và mỗi khi có kết quả (kể cả lỗi, hết lượt, user đổi ý), đối chiếu phạm vi user giao, sổ và việc thực tế.
   Tách theo đầu vào cần thật. Rà cả phần của mốc sau trong phạm vi, không mở rộng sang ý tưởng mới. User yêu cầu dừng thì dừng.
2. Chọn việc đủ đầu vào và quyền, chưa ai nhận, không đụng file/tài nguyên đang dùng hoặc bản đang QA/review. Làm ngay việc nhỏ.
   Giao phần độc lập đáng kể nếu được phép. Hết chỗ hay không có worker thì tự làm phần an toàn. Trả kết quả ⇒ kiểm biên nhận và đầu ra
   trước khi mở việc phụ thuộc. Kết quả lỗi không mở khoá. Đổi bản đã kiểm ⇒ chạy lại kiểm bị ảnh hưởng.
3. Cần hỏi thì gửi một lần qua kênh không chặn nếu có. Nếu `AskUserQuestion` giữ lượt, làm hết việc tự làm được trước.
   Có việc sẽ mở ra sau khi việc nền xong ⇒ chờ sự kiện hoàn tất theo host, rà tiếp rồi mới mở hộp chặn. Không hỏi trùng, không polling.
   Thiếu quyền/tài khoản chỉ giữ phần cần quyền đó. Không tự cấp quyền, tự chọn thay, gộp thiếu kiểm hay phát hành.
4. Dùng `Bước tiếp theo` trong sổ đang có, không tạo sổ riêng. Còn việc ⇒ `Sẵn sàng: <mã việc> <việc tiếp>`.
   Hết việc làm ngay ⇒ `Đã rà: <đang chạy gì, chờ gì và phần bị giữ>`. Khi có kết quả phải thay trạng thái cũ.
   Sổ là dữ liệu. Hook nhắc một lần khi sắp hỏi/dừng sớm, không tự chạy lệnh. Nếu sổ cũ hoặc user đã bảo dừng, đối chiếu và tôn trọng user.

## Brief & receipt

Brief tự đủ, < 800 ký tự, theo `assets/brief-receipt.md` (outcome · scope · constraints · accept). Brief luôn đòi receipt
ngắn. Claim không có `path:line`/URL ⇒ vứt; khẳng định phủ định cũng cần bằng chứng. Kết quả về captain ≤ ~1.500 token;
dài hơn ⇒ worker ghi file, trả path. Hỏi tiếp cùng chủ đề ⇒ SendMessage worker cũ (giữ ngữ cảnh, rẻ hơn spawn mới).
Biên nhận bắt buộc `shared` (đã đổi gì dùng chung), `decided` (quyết định tự chọn), `unchecked` (chưa làm/chưa kiểm). Điền
`không` nếu trống; thiếu mục ⇒ trả lại bổ sung. Captain chỉ đọc lại code khi cần.

## Thang leo

Chốt tiêu chí xong → model chính mức đầu → kiểm (test/soát) → mức cao → dự phòng 1 → dự phòng 2 → ghi chi phí.
Brief mơ hồ thì sửa brief. Xem bậc bằng `models.mjs chain <vai>`, chạy CLI ngoài qua `worker-run.mjs`; exit 4 ⇒ gọi Agent Claude
theo dòng nó in. Lệnh đầy đủ và cách ghi chi phí ở `references/chon-worker.md`.

## Nhật ký

Dự án có `.claude/worker-log.md` ⇒ mỗi lần giao, sau khi kiểm xong, thêm một dòng: ngày · worker/model/effort · việc
≤8 chữ · `ok`/`ok-noisy`/`fabricated`/`blocked`/`wrong` · một mệnh đề bằng chứng. Quá 25 dòng từ lần tổng kết trước ⇒
tổng kết theo số đếm, đề xuất nâng/hạ/bỏ worker.

## Đọc khi cần

- `references/chon-worker.md` — đọc khi chọn worker/model (bảng vai, thang suy nghĩ, cách chạy và ghi chi phí)
- `references/chay-song-song.md` — đọc khi chia nhiều làn song song, cấp port/dữ liệu cho làn, nhận làn trả về, hoặc cân nhắc có nên song song
- `references/gom-bao-xong.md` — đọc khi có ≥3 việc độc lập chỉ cần kết quả cuối, hoặc nhiều lệnh nền liên quan nhau
- `references/chong-treo.md` — đọc khi chạy lệnh nền/test dài, giao worker cần chống kẹt, đặt timer hay thức dậy sau khởi động lại
- `assets/brief-receipt.md` — đọc khi viết brief hoặc cần dạng receipt chuẩn

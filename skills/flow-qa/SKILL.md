---
name: flow-qa
description: Kiểm lint, test và chạy thử app như người thật. Dùng khi code xong, "chạy thử app", "test giúp". KHÔNG dùng sửa lỗi (flow-fix) hay soát code.
---

# Kiểm và chạy thử

Skill này chỉ kiểm và báo. Có lỗi ⇒ `flow-fix`, sửa xong quay lại đây.

**Không sửa kỳ vọng cho khớp.** Test đỏ hoặc app khác SPEC là tín hiệu, không phải thứ cần làm im.

## 0. Kiểm đúng, không thừa [1osp]

- **Một bản code, một lần kiểm.** Trước khi chạy bộ đủ: `node ~/.claude/hooks/flow-gate.mjs status`. Dòng `test: có (đúng bản code này…)`
  ⇒ dùng lại, không chạy lại. `flow-check` xanh thì ghi `Kiểm máy: xanh @<commit>` vào `progress.md`; còn đúng commit đó ⇒ cũng dùng lại.
- **Sửa lỗi xong** chỉ chạy lại test của phần vừa sửa và tiêu chí đã hỏng. Bộ đủ + `flow-check` chạy lại MỘT lần khi đã hết lỗi, không
  chạy sau mỗi lần sửa.
- **Mức dùng thử theo thay đổi:**

| Diff | Dùng thử (mục 2) |
|---|---|
| Không đụng UI/app (tài liệu, cấu hình, script) | Bỏ; báo cáo một dòng `N/A: <lý do>` |
| Rất nhỏ: một nhãn, một màu | Ảnh trước/sau, không gọi `qa-tester` |
| Fast đổi hành vi | Tự kiểm đúng chỗ đổi và luồng chính, chỉ tách người kiểm khi cần |
| Standard / Critical | Các bước phù hợp mục 2, Critical cần soát độc lập |

- **Lớp kiểm theo diff:** dòng `lớp kiểm:` của `flow-gate.mjs status` (máy suy từ file thật: UI, quyền, tiền, dữ liệu, thư viện, build) ⇒ chạy đúng
  các lớp đó, không thêm lớp thừa. Nhiều làn ⇒ kiểm lại luồng liên chức năng trên bản đã ghép. Lỗi tái hiện được ⇒ thêm test hồi quy tự chạy.
- **Ba kết quả:** `đạt` · `không đạt` · `chưa kết luận` (kiểm sai chỗ, không chạy được, kiểm qua dễ quá nên nghi cách kiểm). "Chưa kết
  luận" kèm lý do và không bao giờ tính là đạt.

## 1. Kiểm cơ học

Fast kiểm phần ảnh hưởng. Standard thêm luồng chính. Critical hoặc repo yêu cầu thì chạy bộ đầy đủ. Chỉ chia người kiểm khi hữu ích.
`node ~/.claude/hooks/flow-check.mjs --dir <worktree>`: máy kiểm theo stack (lint, typecheck, SAST, lỗ hổng thư viện, khoá trong bản build,
mã S-nn/P-nn của SPEC có trong app/test, header an toàn, luật giao diện qua `ui-check` khi dự án có `.claude/ui.json`).
Thiếu công cụ ⇒ dùng cách tương đương đã có. Chỉ hỏi nếu cần quyền mới và thật sự bị kẹt.

Chạy và đóng dấu theo mức trên và chuẩn dự án: `node ~/.claude/hooks/flow-gate.mjs stamp test -- <lệnh kiểm bắt buộc>`.
Bộ test có mở app (Playwright e2e) ⇒ hỏi `node ~/.claude/hooks/devin-vm.mjs where --dir <worktree>`: `devin` ⇒ chạy trên máy ảo theo skill `flow-devin` (`job`), `local` ⇒ máy user với `--workers=2`.

Đỏ ⇒ `flow-fix`. Xanh ⇒ mục 2.
Dự án có sẵn mới bật máy kiểm giao diện ⇒ `node ~/.claude/hooks/ui-check.mjs --dir <repo> --baseline` một lần (lỗi cũ chỉ nhắc, lỗi mới báo [vm5s]); app tạo từ mẫu không chốt mốc.

**AI vừa viết test ⇒ soát test giả.** Test đó có đỏ khi bỏ phần code nó kiểm không? Có kiểm kết quả thật, hay chỉ kiểm mock của chính nó, hoặc không có assert?
Test giả tính là chưa kiểm.

**User bảo bỏ test:** làm theo, ghi `Chưa kiểm: <phần nào>` vào báo cáo và `progress.md`, nhắc lại lúc gộp [rofm].

## 2. Dùng thử như người thật

1. Lấy QA charter trong PLAN.md; không có PLAN ⇒ từ các dòng chứng minh của bản chốt (cỡ S: tự viết 3-5 dòng từ yêu cầu). Chọn nơi chạy:
   `node ~/.claude/hooks/devin-vm.mjs where --dir <worktree> [--need <nhãn của charter>]` ⇒ `devin` thì brief thêm `runner=devin os=<os>` (qa-tester làm theo skill `flow-devin`), `local` thì báo user một dòng lý do.
2. Agent `qa-tester` — brief: charter, lệnh chạy app, **port riêng** từ `node ~/.claude/hooks/wt-env.mjs alloc <đường worktree>` (`PORT_BASE`), dữ liệu và tài khoản test (từ seed của dự án), đường ghi `<scratchpad>/qa/qa-report.md`.
   - Nhiều luồng độc lập ⇒ 2-3 `qa-tester` song song, mỗi con một nhóm tiêu chí và port riêng.
   - Mỗi con dùng dữ liệu riêng: `FLOW_DB_NAME`, `FLOW_TEST_DATA` từ `wt-env.mjs alloc` (DB thử riêng, khoá test). Không bao giờ trỏ vào database thật hay `.env` của thư mục chính.
   - DESIGN.md có bảng ngân sách request và tải trang [r69o] ⇒ chép vào brief; `qa-tester` đếm lại từng màn, vượt là lỗi.
3. Màn mới hoặc đổi luồng ⇒ thêm bài **người mới** (ghi vào brief lượt thường "có lượt người mới riêng" để nó không làm trùng): một `qa-tester` riêng chỉ nhận mục tiêu bằng lời ("thêm một đơn hàng rồi đánh dấu đã giao"), KHÔNG đọc code/SPEC/PLAN; tự làm từ màn đầu, ghi chỗ kẹt, chỗ phải đoán, số lần bấm nhầm. Kẹt hoặc đoán ⇒ lỗi giao diện. Bài này cũng kiểm lại giả định của `flow-ux`.
4. Diff đổi bố cục hoặc kiểu dáng ⇒ `flow-ui-design` chế độ soát (đủ 3 cỡ màn hình, danh sách luật) cho phần đã đổi, MỘT lần: luồng
   đang chạy có bước soát giao diện riêng (`flow-feature`, `flow-bugfix`) thì bước đó lo; phần đã soát lúc làm mà chưa đổi thêm thì không soát lại.
   Sửa logic trong file giao diện mà màn hình không đổi ⇒ bỏ bước này.
5. SPEC có `P-nn` ⇒ mỗi mã: chạy test với hai người dùng thật ở lớp chặn quyền thật (DB có policy: hai user; API: hai phiên; giao diện: hai trình duyệt) ⇒ xanh; tắt đúng chặn quyền đó TRONG worktree (không commit) ⇒ chạy lại phải ĐỎ ⇒ khôi phục. Báo cáo ghi mỗi mã một dòng `P-01: đỏ khi tắt: có — <file test>`; thiếu thì lệnh đóng dấu QA từ chối và nêu mã đó.
   Diff đụng đăng nhập/quyền (máy nhận theo file thật: `flow-gate.mjs status` dòng `nhạy cảm:`) mà SPEC không có `P-nn` (bản chốt không khai, "Không áp dụng", hay không SPEC) ⇒ vẫn kiểm: đổi luật quyền ⇒ tắt chặn quyền thấy test đỏ, ghi `Quyền: đỏ khi tắt: có — <file test>`; không đổi luật quyền ⇒ chạy test quyền sẵn có, ghi `Quyền: không đổi — <lệnh/test đã chạy>`. Thiếu dòng này lệnh đóng dấu QA từ chối.
6. Đọc báo cáo, mở 1-2 ảnh của bug nặng nhất để kiểm lời báo. Có bug ⇒ `flow-fix`, rồi chạy lại đúng tiêu chí hỏng và một vòng luồng chính.

## 3. Tự kiểm trải nghiệm

Mở bản hoàn thiện, thử từ lần đầu tới kết quả. Ghi cả chỗ phải đoán, lựa chọn dư, bước lặp và giá trị đầu tiên.
So với màn thật kế bên, kiểm Select, Titlebar, nút cửa sổ, bàn phím và trạng thái lỗi/trống. Không thay thành phần riêng bằng native.
Dọn phương án thừa. Có lỗi thì tự sửa trong phạm vi và kiểm lại. Ghi đúng một dòng bằng chứng thật, ví dụ
`UI tự kiểm: đạt — mở Radar | thấy đề xuất, bấm Viết mở đúng bài | radar.spec.ts`.
Ảnh/test phải truy được (không điền chay "đã xem"); cấm ghi "chưa xem trên app thật / để lúc mở bán" rồi vẫn đóng dấu QA (thiếu gói thử ⇒ tự dựng dữ liệu cục bộ). Sửa rất nhỏ ghi `Sửa giao diện rất nhỏ: đã gửi ảnh` sau khi gửi ảnh.
Chỉ khi user/luật dự án đòi xem trước hoặc cần quyết định chưa rõ mới dừng ở phần đó. Ghi `Chờ user duyệt` khi còn chờ,
chỉ thay bằng `User duyệt giao diện: có (<ngày>, <xem gì>)` sau khi duyệt thật. Không gán lời duyệt cho AI.

## 4. Báo cáo và đóng dấu

Báo cáo ghi: commit đã kiểm · mã AC từng mục · `Nơi chạy:` (máy ảo Devin <os> (<id>) / máy user — lý do) · **phần chưa kiểm và vì sao**. Không có mục nào chưa kiểm thì ghi rõ.
Lệnh thử riêng dùng `node ~/.claude/hooks/don.mjs --chay "lệnh"`. Lỗi thì xem `FLOW_TMP` ở đường dẫn được in ra, riêng `stamp test` còn giữ bản sao `flow-test.log`.
Lưu bằng chứng QA cần giữ bên ngoài trước khi thử lại. Cùng lệnh ở cùng thư mục chạy đạt sẽ dọn cả các lượt lỗi trước. Lỗi bỏ dở được quét sau 7 ngày không hoạt động.
Có hồ sơ tính năng thì lưu ở `docs/specs/<tính năng>/notes/qa-report.md`, còn lại dùng thư mục tạm.

Hết bug ⇒ trong worktree: `node ~/.claude/hooks/flow-gate.mjs stamp qa <scratchpad>/qa/qa-report.md`

UI cần bằng chứng mục 3. Không đụng UI/app ⇒ `N/A: <lý do>`. Không bỏ kiểm quyền P-nn hay bỏ qua SPEC không đọc được.
Thiếu dấu bắt buộc thì khắc phục trước, vẫn kẹt theo ngoại lệ của `flow-merge`. Không ghi bằng chứng giả.

Báo user: đã thử gì · người dùng sẽ gặp gì · còn gì chưa kiểm. Không dán log.

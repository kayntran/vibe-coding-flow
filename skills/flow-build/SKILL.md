---
name: flow-build
description: Thi công việc đã rõ phạm vi theo plan hoặc đi thẳng ở Fast. Dùng khi "làm theo plan", "làm tiếp task". KHÔNG dùng chưa rõ yêu cầu (flow-spec).
---

# Thi công

Đầu ra của skill này: code đã qua kiểm bắt buộc, ô PLAN (nếu có) đã tick, sẵn sàng sang `flow-qa` / `flow-review`.
Không gộp, không push, không phát hành ở đây.

## 1. Chốt đầu việc

Trước dòng sửa đầu tiên, có đủ 4 điều sau (SPEC/PLAN đã ghi thì dùng lại, Fast thì chốt ngắn gọn):

| Điều | Trả lời được câu |
|---|---|
| Kết quả | Xong thì người dùng làm được gì |
| Ràng buộc | Không được đổi gì (hợp đồng, dữ liệu, chuẩn/gu đã chốt) |
| Không làm | Thứ gần đó nhưng ngoài phạm vi |
| Tiêu chí xong | Lệnh hoặc hành động nào chứng minh, kết quả mong đợi |

Trước khi thi công hay giao worker cho chủ đề/file X ⇒ tra quyết định liên quan bằng `mcp__so-chot__tim_chot` hoặc `node ~/.claude/hooks/lib/so-chot.mjs goi-y <repo> "<chủ đề/file>"` và dán mã `[mã4]` vào brief; không tự làm trái điều đã chốt. Tự đọc chuẩn, tiền lệ, chọn mặc định dễ đảo cho chi tiết kỹ thuật. Chỉ hỏi gộp nếu thiếu quyết định nghiệp vụ chưa rõ, rủi ro chưa duyệt hoặc cần đổi/cắt yêu cầu.
Critical hoặc nhiều làn chưa có PLAN ⇒ sang `flow-plan`. Standard một người: bản chốt (`## Bản chốt`) chính là 4 điều trên, không lập PLAN. Đọc code và test quanh chỗ sửa trước khi viết; dùng lại mẫu sẵn có.
Đụng năng lực chuyên biệt ngoài CRUD hoặc giới hạn kỹ thuật mà chưa có thẻ `docs/research/` ⇒ tra nhanh (`kho.mjs tim` → GitHub/thư viện, giữ đúng `STACK.md`, tôn trọng `chi-hoc`) trước khi tự viết; việc nhỏ/tiện ích < ~50 dòng làm thẳng, không kéo gói rác.
**Nâng mức khi rủi ro tăng:** giữa chừng hoá ra đụng tiền, đăng nhập/quyền, dữ liệu nhạy cảm, migration khó đảo hay phải chia làn ⇒ dừng sửa, bổ sung SPEC/PLAN đúng mức mới rồi làm tiếp; không tự hạ hạng vì diff nhỏ.
**Luồng tự làm** (giao cả app, `flow-away`): code luôn trên nhánh tính năng, không commit code thẳng nhánh chính; chỉ tích hợp sau `node ~/.claude/hooks/flow-gate.mjs verify <nhánh>` đạt (cùng cổng với lệnh gộp).

Fast và Standard tuần tự một mình (không đụng phiên khác/dev server) làm thẳng; chỉ tách `flow-worktree` khi thật sự cần cô lập. Việc đụng thứ dùng chung ⇒ `flow-impact` trước.
UI chuẩn có sẵn (1 bản trực tiếp) làm ngay không chờ; chỉ task phụ thuộc bản demo nhiều phương án (2–3 / 3 bản chưa chốt) mới ghi `(chờ demo)` [xwuk].
Trước khi hỏi hay dừng, lúc nhận kết quả từng làn, kiểm thử hoặc review ⇒ áp dụng “Khi phải chờ” của `flow-team`, kể cả khi tự làm.

## 2. Chia việc (chỉ khi hữu ích)

Một mình làm tuần tự gọn hơn thì **không chia worker** (Fast và Standard gọn không cần tách làn). Chỉ dùng `flow-team` khi thật sự hữu ích (nhiều mảng độc lập rõ rệt, hoặc cần chạy song song trong lúc dựng 2–3 bản demo [2t4a]), và:
- Bảng `## Làn` trong PLAN.md phải qua `node ~/.claude/hooks/lane-check.mjs plan <PLAN.md>`.
- Mỗi làn một nhóm file riêng; file nóng (lockfile, migration, cấu hình gốc, i18n chung, registry) chỉ một chủ.
- Làn xong ⇒ `lane-check audit` rồi mới gộp vào nhánh tích hợp.

## 3. Vòng làm mỗi task

1. Đọc task và tiêu chí của nó.
2. Sửa tối thiểu đúng bài đạt tiêu chí; **tự bỏ ý tưởng AI thêm**, không thêm lựa chọn/thao tác hay dọn dẹp ngoài phạm vi.
3. **Kiểm hẹp:** chạy test của phần vừa sửa; đọc kết quả thật rồi mới kết luận.
4. Đạt ⇒ đổi `- [ ]` thành `- [x]` trong PLAN (nếu có); không có PLAN ⇒ chạy đúng dòng chứng minh của bản chốt. Chưa đạt thì chưa tick.
5. Commit (cùng PLAN đã tick nếu có).

PLAN cũ không có ô tick ⇒ ghi vào mục `## Kết quả`, không bắt viết lại plan.

**Test đúng, không thừa** [1osp]: mỗi tiêu chí (`AC-nn`, `S-nn`, `P-nn`) và mỗi lỗi đã sửa có MỘT test bắt được nó, đặt ở tầng rẻ nhất
bắt được (hàm → API → mở app). Không viết: test cho thư viện hay khung · test lặp cùng một nhánh code bằng số liệu khác mà không thêm ca
biên · test bám cách viết bên trong · test chỉ kiểm mock của chính nó. Test mở app (e2e) chỉ cho luồng chính và thứ chỉ thấy được trên màn hình.

### Soát theo mốc (chỉ Critical, hoặc Standard nhiều task khi hữu ích) [lcly]

**Mốc** = một làn xong, hoặc khối 2–4 task liền nhau tạo thành phần chạy được. Fast và Standard gọn bỏ soát mốc, chỉ soát cuối. Xong mốc (đã commit) ⇒ một lượt AI khác hãng soát nhanh:
`review-ext.mjs` theo bậc lượt thường của `flow-review` với `--base <commit cuối mốc trước>` (mốc đầu: nhánh chính của repo, `main` hoặc `master`), `--note` tả mốc làm gì + `"SOÁT MỐC: chỉ BLOCKER/MAJOR; xem cả chỗ gọi tới phần vừa đổi ngoài diff; kiểm task đánh dấu xong có thật xong"`.
- Lỗi thật ⇒ sửa ngay, kiểm hẹp lại, rồi mới sang mốc sau. Kiểm từng lỗi như bước 4 của `flow-review` (thiếu `path:line` + kịch bản hỏng ⇒ loại). MINOR gom để soát cuối.
- Ghi mỗi lượt vào `progress.md` mục `## Soát mốc`. Hết lượt AI ngoài ⇒ dùng bậc dự phòng hoặc bỏ soát mốc, ghi "mốc chưa soát", soát cuối bù.

Xong hết task ⇒ **kiểm rộng:** test của những chỗ gọi tới phần vừa sửa. `flow-check.mjs` và bộ test đủ chạy MỘT lần ở `flow-qa` [1osp].

## 4. Khi kiểm hỏng hoặc thiếu kiểm bắt buộc

| Tình huống | Làm |
|---|---|
| Hỏng do thay đổi của mình | Tự sửa, không hỏi |
| Cùng một bước sửa 2 lần vẫn không qua | Dừng task, dùng `flow-fix` tìm nguyên nhân |
| Thiếu kiểm bắt buộc (thiếu môi trường, lệnh hỏng, test bắt buộc chưa chạy) | **Tự khắc phục trước**; không khắc phục được thì **chặn** (không cho qua bước gộp), trừ ngoại lệ cụ thể đã được user duyệt và vẫn giữ an toàn |
| Hỏng sẵn, không do việc này | Không sửa kèm, ghi `## Phát hiện bất ngờ` kèm bằng chứng, báo lúc xong |
| Muốn nới test, tắt kiểm cho xanh | Cấm làm |

## 5. Khi nào được ngắt lời user

**Im lặng làm tới khi xong** [rofm]; không hỏi duyệt giữa chừng, tiến độ ghi vào `progress.md` (nếu có).
Chỉ hỏi gộp khi: **quyết định nghiệp vụ chưa rõ** · **rủi ro chưa duyệt** (mất/xoá dữ liệu thật, tiêu tiền, gửi ra ngoài, quyền/bảo mật) · **cần đổi hoặc cắt yêu cầu rõ** · **thiếu kiểm bắt buộc không tự khắc phục được** · **kẹt sau `flow-fix`**.

Còn lại tự quyết theo mặc định dễ đảo và ghi `## Thay đổi plan` (nếu có PLAN): đổi thứ tự, chia nhỏ task, tên file, thêm bước kiểm.
Ngoại lệ kiểm do user duyệt cụ thể (vẫn giữ an toàn) ⇒ ghi `Chưa kiểm: <phần nào> — lý do & người duyệt` vào `progress.md`, nhắc lại lúc gộp.

## 6. Kết thúc

- Mọi tiêu chí có bằng chứng kiểm thật; thiếu kiểm bắt buộc chưa có ngoại lệ được duyệt ⇒ không kết thúc xanh (chặn).
- Khi có `PLAN.md`: `node ~/.claude/hooks/plan-check.mjs <PLAN.md> --done` sạch; plan hoàn tất nằm cùng commit với code [m2is]. Không có PLAN: mỗi dòng chứng minh của bản chốt có kết quả thật, ghi vào báo cáo QA.
- Cập nhật `Bước tiếp theo` trong `progress.md` (nếu có) rồi sang `flow-qa`.

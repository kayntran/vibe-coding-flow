# Kế hoạch sản phẩm và làm liên tục từng mốc

Dùng ở mục 3 (viết nháp `PRODUCT-PLAN.md`) và mục 7 (giao cả app) của `flow-new-app`; app đã có mà user giao "làm cả bản đầu / cả app"
cũng dùng đúng phần này (viết thẳng `docs/PRODUCT-PLAN.md`).

## Mẫu `docs/PRODUCT-PLAN.md`

Ngắn (một trang), viết cho người không đọc code. **Không ghi trạng thái, ngày xong hay "đang làm" vào file này**: trạng thái mốc suy từ
`progress.md` của tính năng (`Mốc: M2`) và hiện ở `docs/ROADMAP.md` (so-chot tự sinh, không sửa tay) ⇒ chỉ có một nguồn trạng thái.

```
# Kế hoạch sản phẩm — <tên app>
Dựa trên: docs/BUSINESS.md · docs/STACK.md · Trạng thái từng mốc và mốc kế: docs/ROADMAP.md (tự sinh)

## Phạm vi bản đầu
<3–5 dòng: người dùng làm được gì>
## Ngoài phạm vi
<thứ dễ tưởng có nhưng bản đầu không làm>
## Luồng dùng chính
<một luồng, các bước người dùng đi qua từ màn đầu tới kết quả>
## Quyết định khó đổi
- Kiến trúc / dữ liệu / quyền: <điều đã chọn> [mã sổ chốt]
## Song song an toàn
<mốc hay phần nào làm cùng lúc được vì không chung file nóng (migration, registry, lockfile); không có thì ghi "không">

## M1 — <tên mốc giao dùng được>
Giao: <người dùng làm được gì khi xong mốc>
Kiểm: <tiêu chí nghiệm thu: hành động hoặc lệnh → kết quả mong đợi>
Cần trước: <mốc / khoá / quyết định, hoặc "không"> · Mức: Fast | Standard | Critical
## M2 — …
```

- Mốc = phần **dùng được thật**, xếp theo phụ thuộc; M1 là luồng chính tối thiểu chạy trọn từ đầu tới cuối.
- Mốc đụng tiền, đăng nhập/quyền, dữ liệu nhạy cảm, migration khó đảo ghi `Mức: Critical` ngay từ đầu.
- "Kiểm" là tiêu chí cấp sản phẩm; mã `AC/S/P` chi tiết chỉ viết khi bắt đầu mốc. Không SPEC/PLAN cho mốc chưa tới.
- Đổi phạm vi bản đầu (thêm/cắt mốc) là quyết định của user ⇒ hỏi gộp, ghi sổ chốt; ý tưởng mới chưa làm ⇒ `docs/IDEAS.md`.

## Làm liên tục (user giao cả app / cả bản đầu)

1. **Chọn mốc:** mốc đầu tiên chưa xong mà "Cần trước" đã xong (phần nạp đầu phiên và ROADMAP ghi "kế Mx"). Hai mốc độc lập, không chung
   file nóng mới chạy song song qua `flow-team`. Nếu chỉ một phần phải chờ, tách phần độc lập đã đủ đầu vào ở các mốc được giao
   theo “Khi phải chờ” của `flow-team`. Ghi đúng mốc sở hữu kết quả, chưa tính xong mốc khi còn phụ thuộc.
2. **Lập chi tiết vừa đủ:** `flow-feature` đúng mức của mốc — Fast làm thẳng; Standard một người: một bản chốt gọn; nhiều làn/Critical:
   SPEC + PLAN đủ. Thư mục `docs/specs/<YYYY-MM-DD>-<slug>/`, `progress.md` có `Mốc: Mx` và `Nhánh / worktree:`.
3. **Làm và kiểm:** code trên nhánh tính năng (không commit code thẳng nhánh chính trong luồng tự làm) → test + chạy app thật + review theo
   rủi ro (máy tự đòi soát độc lập và bằng chứng quyền khi diff đụng quyền/tiền/migration) → tự sửa; cùng lỗi 2 vòng ⇒ `flow-fix`.
4. **Tích hợp:** ở nhánh chính `node ~/.claude/hooks/flow-gate.mjs verify <nhánh>` phải in "Đủ bằng chứng để gộp", rồi `flow-merge`
   (gộp, `so-chot.mjs xong`, push, dọn) theo luật repo.
5. **Mốc nhiều tính năng:** trước khi đóng phần hiện tại, mở sổ tiến độ phần kế với cùng mã mốc để ROADMAP không báo xong sớm
   khi phiên bị ngắt. Trước khi đóng phần cuối, thử tiêu chí "Kiểm" của mốc trên app thật và ghi kết quả vào `progress.md`.
6. **Hết phạm vi:** chạy luồng dùng chính xuyên suốt trên bản đã gộp; báo user: đã giao gì · người dùng làm được gì · phần chưa kiểm và
   vì sao · việc chỉ user làm được (phát hành, khoá, tiền).

Chỉ dừng hỏi khi: thiếu quyết định nghiệp vụ làm đổi kết quả · cần quyền mới · phải cắt/đổi yêu cầu · lỗi kẹt sau `flow-fix`.
Không tự phát hành, chi tiền, xoá dữ liệu thật hay gửi ra ngoài phạm vi. Đang `flow-away` ⇒ luật vắng mặt thắng (không gộp/push):
mốc kế phụ thuộc mốc trước thì làm trên nhánh nối từ nhánh mốc trước, chờ user về gộp theo thứ tự. Mốc kẹt ⇒ dừng mốc đó, ghi lý do, làm mốc độc lập khác nếu có;
không lặp vô hạn. Rủi ro tăng giữa chừng (mốc Standard hoá ra đụng quyền/migration) ⇒ nâng mức trước khi làm tiếp; không hạ hạng vì diff nhỏ.

## Bị ngắt / sau nén

Đọc dòng `Roadmap:` của phần nạp đầu phiên (mốc xong, đang làm, kế), `docs/ROADMAP.md`, rồi `progress.md` của tính năng đang làm
(`Bước tiếp theo`). Đối chiếu `git log --oneline <nhánh chính>..<nhánh>`, `git status` và `flow-gate.mjs status`: đã commit thì không làm
lại, dấu kiểm còn đúng bản code thì dùng lại. Sổ lệch git ⇒ tin git, sửa đầu sổ bằng `ghi_so`. Đang ghi `Đang chờ user gật` mới hỏi lại.

## Đo hiệu quả (dữ liệu có sẵn, không thêm telemetry)

Chỉ so dự án cùng cỡ; chưa đo thì không nói "nhanh hơn".
- **Thời gian:** ngày commit "Tạo app" tới `Xong ngày` của từng mốc (`git log`, `progress.md`, ROADMAP).
- **Token / chi phí worker:** `node ~/.claude/hooks/chi-phi.mjs xem --tu <ngày>` (hook ghi khi worker Claude xong việc).
- **Hỏi user:** đếm lời gọi `AskUserQuestion` trong transcript của phiên (`rg -c AskUserQuestion <file .jsonl>`).
- **Sửa lại:** số lượt soát trên một bản (`review-run-*` trong `.git/flow-gates`), lần cổng chặn (`hooks/flow-gate.log`), commit sửa lỗi
  trong 7 ngày sau gộp (`git log --since=<ngày gộp> --grep=fix`).

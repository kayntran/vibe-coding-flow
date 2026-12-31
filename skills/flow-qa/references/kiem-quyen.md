# Kiểm quyền khi QA

Báo cáo QA thiếu dòng bằng chứng dưới đây thì lệnh đóng dấu từ chối.

## SPEC có mã quyền

SPEC có `P-nn` ⇒ mỗi mã: chạy test với hai người dùng thật ở lớp chặn quyền thật (DB có policy: hai user; API: hai phiên; giao diện: hai trình duyệt) ⇒ xanh; tắt đúng chặn quyền đó TRONG worktree (không commit) ⇒ chạy lại phải ĐỎ ⇒ khôi phục. Báo cáo ghi mỗi mã một dòng `P-01: đỏ khi tắt: có — <file test>`; thiếu thì lệnh đóng dấu QA từ chối và nêu mã đó.

## SPEC không có mã quyền

Diff đụng đăng nhập/quyền (máy nhận theo file thật: `flow-gate.mjs status` dòng `nhạy cảm:`) mà SPEC không có `P-nn` (bản chốt không khai, "Không áp dụng", hay không SPEC) ⇒ vẫn kiểm: đổi luật quyền ⇒ tắt chặn quyền thấy test đỏ, ghi `Quyền: đỏ khi tắt: có — <file test>`; không đổi luật quyền ⇒ chạy test quyền sẵn có, ghi `Quyền: không đổi — <lệnh/test đã chạy>`. Thiếu dòng này lệnh đóng dấu QA từ chối.

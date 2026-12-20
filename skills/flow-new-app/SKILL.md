---
name: flow-new-app
description: Tạo app mới từ số 0 (webapp, web công khai Google/Zalo, Wails, extension). Dùng khi tạo app chưa có thư mục. KHÔNG dùng cho dự án đã có.
---

# Flow — app mới từ số 0

Thứ tự: hiểu sản phẩm → BUSINESS + STACK → **kế hoạch sản phẩm trước khi có code** → tạo app → mở màn đầu (`flow check` xanh).
User giao làm cả app ⇒ không dừng ở màn trống: sang mục 7, làm liên tục từng mốc tới hết phạm vi. User chỉ bảo khởi tạo, chỉ lập
kế hoạch, hay dặn dừng/không gộp ⇒ dừng đúng ở đó. Tính năng đầu dùng `flow-ux` tối giản (một luồng chính) rồi dựng **3 bản nhận diện
mới** (`flow-ui-demo`, hoặc **1 bản trực tiếp** nếu đã có chuẩn sẵn, 2–3 khi chưa rõ hướng; user yêu cầu số khác thì theo). Phần thiết
kế hệ thống (`flow-system-design`) làm sâu khi app có dữ liệu/tiền/quyền (Critical) hoặc làm gọn phần cốt lõi (Standard khi hữu ích).

## 1. Hiểu sản phẩm trước khi hỏi
Từ lời user rút ra: ai dùng, việc chính, quy mô (một người · nhóm nhỏ · công khai). Xem nhanh 2–3 app cùng loại, cùng quy mô để
biết luồng chính và chỗ hay thiếu (`researcher` chỉ khi hữu ích); chỉ giữ điều phục vụ việc chính, không gom tính năng tham khảo.
Tên thư mục (không dấu) và nơi đặt (mặc định thư mục cha của phiên) suy từ lời user; chưa rõ thì gộp vào vòng 1 của buổi business.

## 2. Business và stack (nháp, gộp câu hỏi)
Chưa có thư mục app nên mọi nháp ghi ở `<thư mục cha>/.flow-nhap/<tên-app>/` (thư mục cha = `--dir` của lệnh tạo ở mục 5).
- Chạy `flow-business` ra `BUSINESS.md` (khách, tiền, pháp lý, giọng nói; user gật bản tóm tắt), rồi `flow-stack` ra `STACK.md` (gói nền,
  loại app, khung, cơ sở dữ liệu, đăng nhập, nơi chạy, thu tiền; user gật). Hỏi hết ở đây; bước sau không hỏi lại, không tự chọn thay.
- Từ `STACK.md` lấy `loai_app`: `web` · `web-public` (trang công khai lên Google, link chia sẻ hiện đúng ảnh và tên) · `desktop` · `extension`.
  Điện thoại ⇒ chưa có mẫu; `flow-stack` đã khuyên webapp.
- User bảo bỏ qua hai buổi này ⇒ hỏi một câu loại app, ghi vào sổ chốt "chưa có BUSINESS/STACK"; lần làm tính năng đầu `flow-feature` bước 0 sẽ chạy lại.

## 3. Kế hoạch sản phẩm (trước khi tạo code)
Viết nháp `PRODUCT-PLAN.md` cùng chỗ theo `references/ke-hoach-san-pham.md`: phạm vi bản đầu, ngoài phạm vi, luồng dùng chính,
các mốc giao dùng được (`## M1 — …`, mỗi mốc có tiêu chí kiểm, phụ thuộc, mức rủi ro), việc song song an toàn, quyết định khó đổi
(kiến trúc, dữ liệu, quyền — ghi sổ chốt). Chỉ kế hoạch tổng thể: **không** viết SPEC/PLAN cho cả backlog, mốc nào sắp làm mới lập chi
tiết. Trạng thái mốc không ghi tay: suy từ `progress.md` (`Mốc: M1`), hiện ở `docs/ROADMAP.md` tự sinh (không sửa, không ghi đè file đó).
Tận dụng BUSINESS/STACK, không hỏi lại; chỉ hỏi khi phạm vi bản đầu làm đổi kết quả mà BUSINESS chưa trả lời.

## 4. Kiểm máy
`node ~/.claude/hooks/new-app.mjs doctor --type web|web-public|desktop|extension` ⇒ thiếu gì thì đưa ĐÚNG lệnh cài nó in (winget/
brew) để user tự chạy, đợi user báo xong rồi chạy lại doctor. Không cài ngầm.

## 5. Tạo
`node ~/.claude/hooks/new-app.mjs create --type <loai_app trong STACK.md> --name <tên> --dir <thư mục cha>` — lệnh tạo chính hãng ghim bản +
lớp phủ của kit (`AI_RULES.md`, `docs/arch.json` + `ARCHITECTURE.md`, `.claude/ui.json`, header/CSP, màn đầu trống, test
mẫu có `data-s`) + bật git + điểm lưu "Tạo app", và **tự chép nháp** `BUSINESS.md`, `STACK.md`, `PRODUCT-PLAN.md` vào `docs/` trong cùng commit
(dòng "Đã mang nháp vào app…"). Lỗi ⇒ nói lại đúng câu đời thường nó in (mạng, quyền, ổ đĩa, phần mềm diệt virus) + việc user cần làm; không thử lách.
**Ngay sau khi tạo:** soát ba file trong `docs/` khớp nháp (dòng "Giữ file app đã có…" ⇒ so tay), dọn `.flow-nhap/<tên-app>/` bằng `don.mjs`;
thêm vào `AI_RULES.md` mục "Công nghệ đã chốt" trỏ `docs/STACK.md` và một dòng trỏ `docs/BUSINESS.md`, `docs/PRODUCT-PLAN.md`.
Mở phiên làm việc trong thư mục app mới (hoặc thêm thư mục vào phiên) trước khi sửa tiếp — việc tuần tự làm thẳng, chỉ tách
`flow-worktree` khi cần cô lập.
Rồi chốt **những thứ khó đổi sau** theo đúng mục loại app trong `references/chot-tu-dau.md` [sww8]. **Design token bắt buộc từ lúc khởi tạo:** mẫu `new-app` đặt sẵn `src/shared/ui/tokens.css` 3 tầng (`~/.claude/skills/flow-ui-design/references/tokens.md`, đủ 8 nhóm, trạng thái, sáng/tối, độ dày); kiểm và bổ sung đúng chỗ của stack, màn đầu và mọi thành phần dùng token đó + **bắt buộc tái dùng `Select`, `Titlebar`, `WindowControls` của app**; giọng và từ cấm lấy từ `BUSINESS.md`; chọn xong bản demo thì chốt lại giá trị [zgp6].

## 6. Chạy, mở và nền dữ liệu
Chạy lệnh dev nó in (port riêng: `node ~/.claude/hooks/wt-env.mjs alloc <thư mục>`), mở app cho user (preview/trình
duyệt; app máy tính: cửa sổ app), chụp màn đầu. `node ~/.claude/hooks/flow-check.mjs --dir <thư mục>` phải xanh.
Báo user theo khuôn: app đã mở ở đâu · thấy gì · bước tiếp (mốc M1, hoặc chốt luồng và chọn giao diện).
Nền dữ liệu: áp công thức nơi lưu đã chốt trong `STACK.md` (`noi-luu-<tên>.md` trong skill `flow-system-design`) như task đầu của tính năng đầu: đăng nhập, chặn quyền, kiểm dữ
liệu vào, DB thử cho từng làn, test `P-nn` + lần "tắt chặn quyền". Khoá bí mật chỉ ở biến môi trường (`.env.local` /
biến của nền tảng), không bao giờ trong code chạy ở trình duyệt; khoá đi qua VaultDock (`hub__request_secret`, chạy lệnh bằng `vaultdock hub run -- <lệnh>`; máy chưa có VaultDock ⇒ `khoa.mjs luu` rồi `lay`),
không viết giá trị vào code hay câu trả lời.

## 7. Giao cả app: làm liên tục từng mốc
Khi một phần phải chờ, rà cả mốc sau theo “Khi phải chờ” của `flow-team`. Tách việc đủ đầu vào, ví dụ kiểm chỉ mục bài nháp
trong lúc chờ chọn nhận diện. Kiểm trước phần ổn định của mốc hiện tại, bản chọn đổi thì kiểm lại. Giữ nguyên điều kiện tích hợp và nghiệm thu của từng mốc. User chỉ giao một mốc thì giữ đúng mốc đó.

Theo mục "Làm liên tục" của `references/ke-hoach-san-pham.md`: chọn mốc sẵn sàng (phụ thuộc đã xong) → `flow-feature` đúng mức rủi ro
trên nhánh tính năng, `progress.md` ghi `Mốc: Mx` → kiểm app thật + review theo rủi ro → tự sửa → `flow-gate.mjs verify <nhánh>` đạt rồi
`flow-merge` → mốc kế, tới hết phạm vi bản đầu; cuối cùng chạy luồng dùng chính xuyên suốt và báo phần chưa kiểm. Bị ngắt/nén ⇒ đọc
ROADMAP + `progress.md`, đối chiếu git, làm tiếp mốc dở, không làm lại phần đã commit.

## Đọc khi cần

- `references/ke-hoach-san-pham.md` — mẫu `PRODUCT-PLAN.md` (mục 3), vòng làm liên tục, tiếp tục sau gián đoạn, cách đo (mục 7)
- `references/chot-tu-dau.md` — ngay sau khi tạo (mục 5), chỉ đọc mục đúng loại app

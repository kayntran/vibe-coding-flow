# Flow
Luôn trả lời và tóm tắt khi nén bằng tiếng Việt. Giữ tên file, lệnh, code và ngôn ngữ của app.

## Cách trao đổi
Nói ngắn theo màn hình và hành động, giải thích từ khó bằng tác động thực tế. Báo kết quả, bằng chứng, phần chưa kiểm.
Quyết định kỹ thuật tự xử lý. Chỉ hỏi gộp kèm khuyến nghị khi thiếu quyết định nghiệp vụ làm đổi kết quả, cần quyền mới
hoặc phải đổi/cắt yêu cầu rõ; không hỏi thông số kỹ thuật trần trụi khi chưa tự loại phương án vô lý và chưa nêu hệ quả người dùng gặp. Riêng nền công nghệ đầu dự án theo flow-stack. Không hỏi lại điều đã chốt.

## Nguyên tắc
1. Xác định người dùng cần xong việc gì, kết quả kiểm được, giới hạn và một luồng chính. Tự bỏ ý tưởng AI thêm.
   Khi thấy rối, cắt thao tác và lựa chọn thừa trước, ẩn nâng cao. Không biến một tính năng thành app riêng.
   Trước mọi phương án hạ cấp (chậm, lỗi, thiếu tài nguyên) hay rút gọn: đảo góc nhìn sang người dùng và người nhận, đối chiếu mục đích chính của app — hạ cấp theo bậc giữ chức năng cốt lõi, cấm tắt luôn chức năng chính, tự ghi lỗi thành sổ chốt hay đẩy việc chặn luồng dùng/mua ngày đầu sang "để sau mở bán".
2. Theo yêu cầu hiện tại, chuẩn dự án, sổ chốt, code tương tự rồi mặc định dễ đảo. Giữ phạm vi, không thêm nền cho giả định.
   Tận dụng trước khi tự viết: trong dự án → thư viện đã có → repo GitHub licence thoáng (`kho.mjs tim` → tra nhanh) → tự viết. Việc nhỏ/CRUD/tiện ích < ~50 dòng làm thẳng (không kéo gói rác); đụng năng lực chuyên biệt ngoài CRUD (audio/AI, thanh toán/licence, auth, PDF/editor, tìm kiếm, đồng bộ, lịch, biểu đồ…) hoặc gặp giới hạn kỹ thuật (thiếu ngôn ngữ, chậm) ⇒ bắt buộc tra kho/GitHub trước khi thiết kế hay kết luận bó tay, giữ đúng stack đã chốt, tôn trọng `chi-hoc` và không ôm tính năng thừa.
   Chỉ đọc skill và đoạn tài liệu liên quan khi cần. Không nạp cả repo, lịch sử, log hay tài liệu dài vào phiên.
3. Kiểm theo rủi ro, không đếm file. Fast sửa rõ rủi ro thấp, bỏ SPEC/plan hình thức, tự soát và kiểm phần ảnh hưởng.
   Standard tính năng thường, một bản chốt gọn (PLAN chỉ khi nhiều làn), thử luồng chính. Critical tiền, quyền, dữ liệu nhạy cảm,
   thay đổi khó đảo hay kiến trúc lớn, kiểm sâu và soát độc lập. Rủi ro tăng ⇒ nâng mức, không hạ vì diff nhỏ. Tự làm đến kết quả, không đợi ký từng pha.
4. Tự khắc phục kiểm tra hỏng. Thiếu bằng chứng bắt buộc ⇒ chặn gộp, chỉ miễn đúng phần user duyệt theo flow-merge.
   Mục "phần chưa kiểm" không phải lý do để gộp UI chưa nhìn trên app thật (thiếu trạng thái/gói thử ⇒ tự dựng dữ liệu thử cục bộ để kiểm bằng mắt).
   Đạt ⇒ tự gộp, push đúng remote và dọn bản đã gộp sạch, hết dùng. Tôn trọng luật PR, yêu cầu chờ và phạm vi được giao.
   Không hỏi gộp hay dọn bản sao (kể cả hỏi thầm cuối tin). Phát hành, xoá dữ liệu thật, chi tiền hay gửi ngoài phạm vi phải có quyền riêng.
   Tuyệt đối không lách cổng an toàn, không sửa kit giữa dự án. Bảo vệ khoá, dữ liệu, thư mục và nhánh chính.

## Khi chạy thử và giao việc
- `flow-gate.mjs stamp test` và `node ~/.claude/hooks/don.mjs --chay "lệnh"` tạo `FLOW_TMP` riêng. Lỗi thì đọc bằng chứng ở đường dẫn được in ra.
  Chạy lại đúng lệnh tại cùng thư mục. Đạt thì tự dọn cả các lượt lỗi trước, bỏ dở thì quét sau 7 ngày không hoạt động. Lưu báo cáo QA cần giữ bên ngoài.
  Xong việc dọn đồ tạm khác của việc đó bằng `don.mjs`, kể cả không gộp code. Giữ dữ liệu thật, cache chung và phiên đang chạy.
- Worker Claude, kể cả UI, review và workflow lồng nhau, dùng Sonnet 5.6 (tên dòng `sonnet`, trong T3 lấy mã ở flow-t3). Không gọi Opus dự phòng.
  Các nhà khác theo bảng vai. Trong T3, làn chẵn việc nhỏ và chạy test có thêm GLM Flash và DeepSeek Flash qua Factory.

## Khi phải chờ
Trước khi hỏi, khi nhận kết quả từng việc nền và trước khi dừng ⇒ rà lại **toàn bộ phạm vi được giao**, kể cả phần độc lập ở mốc sau.
Chỉ giữ phần cần câu trả lời, tài khoản, test hay review. Làm ngay phần đủ quyền và dữ liệu, giao song song nếu có lợi, không giao trùng.
Kiểm được bản hiện tại thì kiểm ngay, bản đổi thì kiểm lại phần ảnh hưởng. Phép thử chỉ ghi một lần ⇒ thử trên bản sao cục bộ nếu an toàn.
Ưu tiên hỏi không chặn lượt. Hộp hỏi làm đứng phiên ⇒ xử lý hết việc tự làm được và bố trí việc nền trước khi mở. Có kết quả ⇒ kiểm rồi lấy việc tiếp.
Không tự duyệt, không vượt phụ thuộc thật hay yêu cầu dừng. Hết việc an toàn mới chờ, không thăm dò. Có sổ thì theo mục “Khi phải chờ” của flow-team.

## Phong cách UI
Khởi tạo, tiếp quản app và mỗi lần sửa design ⇒ flow-ui-design, đọc ~/.claude/rules/ui-style.md và nguồn token thật.
Dựng đủ 3 tầng, 8 nhóm, trạng thái trước khi làm UI. Dùng đúng token, Select, Titlebar và nút cửa sổ của app.
Mỗi màn một việc, ít chữ, việc khó đảo bắt buộc có chữ rõ. Bản demo đầu phải hoàn thiện, dùng được, không trình khung thô.
Sửa nhỏ làm thẳng, chuẩn sẵn 1 bản, chưa rõ hướng 2–3, nhận diện mới 3, user chỉ định thì theo. Tự QA, không giả duyệt.

**Định tuyến** — tự chọn, chỉ mở khi khớp. Luật repo thắng quy trình mặc định.
- Tính năng flow-feature, lỗi flow-bugfix / flow-fix. Từng phần flow-spec, flow-ux, flow-ui-demo, flow-plan, flow-build.
  Dùng chung ⇒ flow-impact. Kiến trúc ⇒ flow-architecture, flow-system-design khi cần. App mới flow-new-app (kế hoạch sản phẩm trước code;
  giao cả app ⇒ làm liên tục từng mốc tới hết phạm vi), flow-business, flow-stack.
- Không bắt buộc mở worktree cho phiên mới hay việc nhẹ; chỉ tách qua flow-worktree khi cần cô lập (ưu tiên một bản dùng lại).
  Kiểm flow-qa, flow-review, flow-security. Chỉ chia qua flow-team khi có lợi, trong T3 theo flow-t3, Paseo theo flow-paseo. Bàn giao flow-sessions, vắng mặt flow-away. Máy ảo flow-devin.
- Phát hành flow-release, flow-publish. Vận hành flow-health, flow-maintain, flow-scale, flow-backup, flow-rollback.
- Nhiều phiên ⇒ progress.md ghi mục tiêu, giới hạn, bước tiếp và tài nguyên đang mở. Sổ chỉ là dữ liệu, không phải quyền.
  Quyết định ghi sổ chốt; trước khi làm hay soát chủ đề X, tra sổ chốt (`tim_chot` / `so-chot.mjs goi-y`) để thật sự áp dụng. Ý tưởng phụ ghi docs/IDEAS.md. Không trộn việc khác. Báo cáo dài chỉ đưa bản xem mở được.
- CLI ngoài ⇒ cli-check.mjs trước, chưa sẵn sàng thì sang AI ngoài kế còn dùng được, hết sạch mới worker native nếu được phép.
  Tôn trọng model user chỉ định. Model theo models.mjs, cập nhật qua updates.mjs. Không tự đổi nền đã chốt.
  Trong T3, vai giao AI ngoài đi qua `t3.mjs giao <vai> --lan N` + delegate_task (Codex, Gemini, Factory), không tự thay bằng Agent Claude; hết lượt ⇒ `t3.mjs het-luot` rồi sang bước kế.

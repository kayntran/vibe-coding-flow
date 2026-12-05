---
name: flow-ui-demo
description: Dựng vài bản giao diện xem thử trong app chạy trên máy, có thanh chuyển để user chọn. Dùng khi màn mới, làm lại giao diện, hoặc "cho xem vài bản". KHÔNG dùng cho sửa rất nhỏ (ảnh trước/sau), thiết kế luồng (flow-ux), soát giao diện có sẵn (flow-ui-design).
---

# Dựng bản xem thử cho user chọn

Luồng đã duyệt (`UX.md`), **tham khảo app thật đã cho user xem** (mục "Tham khảo" trong `UX.md`) và SPEC là đầu vào. Thiếu luồng
hoặc thiếu tham khảo mà đây là màn mới thì chạy `flow-ux` trước. Mỗi bản ghi app tham khảo nó dựa vào; chỉ học cấu trúc, màu và chữ
lấy từ token của app.
Mọi bản theo luật `~/.claude/rules/ui-style.md` (đọc trước nếu chưa nạp).
Đọc `docs/BUSINESS.md` và `docs/STACK.md` trước: giọng, cách xưng hô, từ dùng và từ cấm (`_Tránh_`) của mọi chữ trong demo lấy từ mục
"Từ điển và giọng nói", không tự đặt; khung và thư viện giao diện theo `STACK.md`, không đổi hay thêm khi user chưa bảo. **Không hỏi
câu business** (khách, giá, giọng): điều bản chưa nói ⇒ tự suy theo "Ranh giới tự suy" của `flow-business`, ghi `(AI suy từ B-xx)`.

## Số bản

Mặc định **5 bản**, kể cả app đã có giao diện [oabq]. User nói số khác thì theo user.

| App | 5 bản khác nhau ở |
|---|---|
| Chưa có gu (app mới, chưa có token, sổ chốt chưa ghi gu) | Hướng thiết kế: màu, chữ, bố cục |
| Đã có gu | Bố cục; giữ nguyên màu, chữ, thành phần |

**Sửa giao diện rất nhỏ** (đổi nhãn, màu, một nút): không dựng demo, không dừng chờ. Làm luôn, gửi ảnh trước/sau khi báo.

## Cách dựng

Đang trong `flow-feature`: TRƯỚC khi dựng, giao các làn không đụng giao diện cho worker chạy ngầm (`flow-team`); dựng demo và chờ user
chọn không được chặn phần còn lại [2t4a].
Làm trong worktree, ngay trong app của dự án, dùng stack và thành phần thật. Không widget/artifact, không HTML rời, không dịch vụ
tạo giao diện ngoài. Chưa có app ⇒ dựng khung trước (`flow-new-app`).

- **Giữ cảnh:** mọi bản cùng dữ liệu mẫu tiếng Việt thực tế, cùng luồng, cùng việc chính, để user so sánh được. Không có số liệu
  giả làm đẹp, không chữ ngẫu nhiên.
- **Mỗi bản khác nhau ở một trục, ghi tên trục:** cách điều hướng, mật độ thông tin, vị trí việc chính, cách trình bày danh sách
  (bảng, thẻ, dòng), hoặc phong cách (chỉ khi chưa có gu). Năm bản phải thật khác nhau, không phải năm lần đổi màu.
- **Hướng rút ra từ tình huống dùng:** mỗi bản nói được một câu "hợp với ai, lúc nào", không chọn theo sở thích của AI.
- **Đủ trạng thái:** mỗi màn có đủ trạng thái trong bảng S-nn của SPEC, bấm thử được (trống, đang tải, lỗi). Gắn `data-s="S-nn"`
  vào phần tử gốc của từng trạng thái và giữ nguyên mã khi làm thật; máy (`spec-check codes`) đối chiếu SPEC, app, test.
- **Thanh chuyển:** thanh nhỏ nổi trên màn (Bản 1…5, phím ←/→), hiện tên trục của bản. Chỉ bật khi chạy dev (vd
  `import.meta.env.DEV`, cờ build dev); không bao giờ có trong bản phát hành.
- Chỉ làm giao diện và dữ liệu mẫu, chưa nối logic thật, để đổi bản không tốn công.

## Tự kiểm trước khi mở cho user

Lấy cổng riêng: `node ~/.claude/hooks/wt-env.mjs alloc <worktree>`. Mở từng bản ở **3 cỡ 390, 768, 1280**, xem ảnh chụp thật:

- Sửa lỗi rõ ràng: chữ tràn, nút bị che, cuộn ngang, chữ tiếng Việt lỗi dấu, trạng thái bấm không tới.
- Không chấm điểm, không tinh chỉnh gu ở bước này. Luật giao diện ở `flow-ui-design`.
- Chưa mở được ở cỡ nào thì nói rõ khi báo.

## Hỏi user

Chạy app, mở cho user xem. Trong chat nêu một dòng cho mỗi bản, rồi hỏi bằng AskUserQuestion: chọn bản nào, cần sửa gì. Mỗi lựa
chọn kèm phần đánh đổi. Được phép ghép ("bố cục bản 2, danh sách bản 4"). Sửa theo lời tới khi user gật.

Luôn gửi kèm link xem từ xa (Tailscale + Cloudflare dự phòng) theo `flow-paseo` mục "Link xem từ xa" (thanh chuyển bản vẫn bấm được qua link; trên
điện thoại không có phím ←/→ nên thanh chuyển phải có nút bấm). Tắt link khi user đã chọn xong. Đang trong T3 Code ⇒ mở app trong
khung xem của T3 kèm link xem từ xa như trên (skill `flow-t3`).
Không mở được trên máy (máy ảo, app desktop không phải Wails): gửi ảnh chụp từng bản ở từng cỡ.
User vắng (`flow-away`) ⇒ không hỏi: tự chọn theo tiêu chí user đã cho, lưu ảnh mọi bản trước khi gỡ, ghi sổ chốt dạng chờ xem.

## Chọn xong

1. Ghi bản đã chọn và gu vào sổ chốt.
2. Gỡ các bản còn lại và thanh chuyển. Kiểm lại: tìm trong code không còn tên bản thừa, thanh chuyển không lọt vào bản build.
3. Giữ các `data-s`.
4. Đang chạy trong `flow-feature` thì quay về bảng của luồng; plan làm thật theo bản đã chọn. User chỉ nhờ dựng bản xem thì dừng ở đây.

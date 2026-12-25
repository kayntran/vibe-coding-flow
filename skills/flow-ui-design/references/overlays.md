# Lớp nổi: menu, danh sách thả xuống, khung nhỏ mở từ nút

Đọc khi thêm hoặc sửa bất cứ thứ gì **mở ra từ một nút và nằm đè lên trang**. Lỗi hay gặp nhất: mở ra rồi bấm ra ngoài không đóng.

## Phải đóng khi nào

| Loại | Bấm ra ngoài | Esc | Tab ra ngoài | Bấm lại nút | Chọn xong | Mở cái khác |
|---|---|---|---|---|---|---|
| Menu, danh sách thả xuống, khung nhỏ | đóng | đóng, focus về nút | đóng | đóng | đóng (chọn nhiều thì giữ) | cái cũ đóng |
| Hộp thoại thường | đóng | đóng, focus về nút | focus ở trong hộp | – | đóng | – |
| Hộp thoại đang nhập dở, xoá, tiền, quyền | **không** đóng | đóng khi chưa nhập gì; đang nhập dở thì hỏi | focus ở trong hộp | – | đóng | – |
| Ngăn kéo điện thoại | bấm nền mờ thì đóng | đóng | focus ở trong ngăn | đóng | đóng khi chuyển trang | – |
| Mục gập trong trang (câu hỏi thường gặp, mục lục) | giữ nguyên | giữ nguyên | giữ nguyên | đóng | – | giữ nguyên |

Bấm **bên trong** (kể cả khoảng trống, thanh cuộn) thì không đóng. Menu con đang mở: bấm trong menu cha chỉ đóng menu con.
**Mỗi lần Esc chỉ đóng một lớp trên cùng:** menu đang mở trong hộp thoại, trong màn chi tiết ⇒ Esc đầu đóng menu, Esc sau mới đóng hộp hoặc quay lại.
Esc và Tab theo chuẩn W3C (APG, mục Menu and Menubar).

## Chọn cách làm, theo thứ tự

1. Thành phần có sẵn của app.
2. shadcn (`DropdownMenu`, `Select`, `Popover`): đủ rồi. Không tắt phần đóng của nó, không viết lại. Riêng `DropdownMenu` và `Select` giữ Tab ở
   trong menu (dùng phím mũi tên), Tab không đóng: như vậy là đạt.
3. Trang không có React: thuộc tính `popover` của trình duyệt (`popover="auto"` + `popovertarget`) tự đóng khi bấm ra ngoài và Esc.
   Máy đời cũ: iPhone/iPad dưới 18.3 bấm ra ngoài **không** đóng ⇒ vẫn phải giữ máy đó thì dùng cách 4.
4. Tự viết: **một** đoạn dùng chung cho cả app (mẫu dưới), mọi menu gọi nó. Thấy menu thứ hai tự viết riêng phần đóng ⇒ gom lại.

`<details>` chỉ hợp với mục gập. Dùng nó làm menu thì nó không tự đóng khi bấm ra ngoài hay Esc: phải gắn đoạn dùng chung.

## Bẫy đã gặp thật

- **Không đóng bằng `onBlur`/`focusout` một mình.** Safari trên Mac (và app Mac chạy trên WKWebView: Tauri, Wails) không đưa focus vào nút khi
  bấm chuột ⇒ không có gì để mất focus ⇒ menu kẹt. Trên Windows chạy đúng nên rất dễ lọt. Kèm `setTimeout` để kịp bấm mục bên trong
  còn làm người dùng bàn phím không vào được mục.
- **Không nghe `click` ở `document`.** Safari trên iPhone không gửi `click` lên `document` khi chạm vào chữ thường. Nghe `pointerdown`.
- **Nghe ở pha capture** (`true`): chỗ khác trong app gọi `stopPropagation()` thì menu vẫn đóng.
- **Nghe Esc ở `window`**, không ở menu: mở bằng chuột trên Safari thì focus không nằm trong menu.
- **Esc đóng hai lớp cùng lúc** (đóng menu xong thoát luôn màn): lớp mở sau cùng xử lý rồi gọi `preventDefault()`, lớp dưới bỏ qua khi
  `e.defaultPrevented`. shadcn đã làm vậy; chỗ tự nghe Esc trong app (quay lại, đóng ngăn) phải có dòng kiểm đó.
- **Phần tử vừa bấm có thể đã bị gỡ khỏi trang** (danh sách vẽ lại): so bằng `contains` ở `pointerdown`, trước khi `click` làm trang đổi.
- **Gỡ tai nghe khi đóng**; menu nằm trong màn vẽ lại nhiều lần mà không gỡ thì tai nghe chồng lên nhau.
- Hộp thoại mở từ trong khung nhỏ (vd bảng giá) nằm ở chỗ khác trong trang: tạm ngừng "bấm ra ngoài" của khung khi hộp đó đang mở.

## Mẫu dùng chung: chép file, không viết lại

- Không framework: [`assets/menu.ts`](../assets/menu.ts) — `dropMenu(<details>)`, `autoClose(root, button, close)` gọi lúc mở và gọi hàm nó trả về
  lúc đóng, `onOutside(inside, close)` khi app đã có chỗ xử lý Esc riêng.
- React không dùng được shadcn: [`assets/use-dismiss.ts`](../assets/use-dismiss.ts) — `useDismiss(root, open, close)`, `root` bọc cả nút lẫn phần mở ra.

Chép vào chỗ dùng chung của app (vd `src/shared/ui/`), một bản duy nhất. `menu.ts` được bấm thử trên trình duyệt thật trong bài kiểm của kit;
`use-dismiss.ts` cùng cách làm, đã chạy trong app thật (Windows và WebKit). Thiếu ca nào thì sửa ở kit rồi chép lại.

## Kiểm

- Máy quét code (`flow-check`, luật `ui-menu-blur-close`): bắt menu tự viết đóng bằng `onBlur`, kể cả ở màn máy không mở tới được.
- Máy bấm thử: `ui-check` tự mở từng menu trên các màn khai ở `.claude/ui.json`, bấm ra ngoài, nhấn Esc, và thử lại với nút không được focus như
  Safari (luật `menu-stuck`). `<details>`, `aria-haspopup`, hay phần mở ra có `role` menu/listbox thì kẹt là **chặn**; nút chỉ có `aria-expanded` thì
  chỉ **nhắc**. Menu tự viết phải có `aria-expanded` ở nút, vừa để máy thấy vừa để người dùng đọc màn hình biết.
- **Khung cố ý giữ mở** (chat trợ giúp, ghi chú, bộ lọc để cạnh): không sửa cho nó tự đóng; khai `data-keep-open` trên khung, máy bỏ qua.
- Dòng `Chưa kiểm:` trong kết quả = menu máy chưa thử được (hết giờ, trang chuyển đi giữa chừng): mở app bấm tay.
- Menu chỉ có sau đăng nhập hoặc trong hộp thoại ⇒ thêm trạng thái vào `states` của `ui.json`, hoặc viết bài thử riêng.
- Sửa menu dùng chung ⇒ thử ở màn rộng bằng chuột và màn hẹp bằng chạm. Có Playwright WebKit thì chạy thêm WebKit. Máy không giả được lỗi
  `click` của iPhone: phần đó dựa vào việc nghe `pointerdown`.
- Bài thử "bấm bên trong vẫn mở" thì bấm bằng chuột ở mép giữa danh sách: góc bo tròn là bên ngoài, còn chạm tay sát mép thì trình duyệt
  chọn link gần nhất.

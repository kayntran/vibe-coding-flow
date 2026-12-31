---
name: flow-viec
description: Xem và ghi sổ việc của phiên T3, để tin user nhắn dồn không bị quên. Dùng khi user gõ /flow-viec, "còn việc gì chưa làm", "có quên tin nào không", hoặc hook báo tin chưa ghi sổ. KHÔNG dùng ghi quyết định (sổ chốt) hay tình hình cả dự án (flow-status).
argument-hint: "[trống = xem sổ, hoặc việc cần thêm]"
---

# Sổ việc

Sổ giữ mọi việc user giao trong phiên, kể cả tin nhắn chen lúc đang làm. Sổ chốt giữ điều đã quyết, sổ này giữ điều phải làm.
Chỉ có trong T3. Lệnh dưới đây nối sau `node "$HOME/.claude/hooks/so-viec.mjs"` (chạy được ở cả Bash và PowerShell).

## User gõ /flow-viec

- Không kèm gì ⇒ chạy `xem --het`, trả lời bằng bảng ngắn: **Đang làm → Tiếp theo → Đang đợi (đợi gì) → Đã xong (đã đổi gì)**. Việc đang đợi
  user thì nêu đúng câu cần trả lời. Rồi làm tiếp việc đang dở.
- Kèm chữ ⇒ đó là việc mới, ghi vào sổ bằng `them "…"`.
- Hỏi có quên gì không ⇒ `xem --het`, đối chiếu từng việc "xong" với bằng chứng thật (commit, test, file). Thấy ghi xong mà chưa làm ⇒ mở lại
  bằng `lam <số>` và nói thẳng.

## Khi hook báo "Tin chưa ghi sổ"

1. Đọc cả tin, không chỉ phần trích. Quên nội dung (sau khi nén) ⇒ `doc <mã tin>`.
2. Tách **từng việc một**, tên việc là kết quả user thấy được, một dòng. Không gộp hai việc vào một dòng, không tự thêm việc user không nói.
3. Ghi trong một lệnh: `nhan <mã>[,<mã>] --viec "…" --viec "…"`.

| Tin là | Ghi | Làm |
|---|---|---|
| Việc mới | `--viec "…"` | Xong việc đang dở tới điểm sạch rồi sang |
| Đổi ý việc cũ, kể cả việc đã xong | `--sua <số> "tên mới"` | Áp dụng ngay, kiểm lại từ đầu |
| "Gấp", "làm cái này trước" | thêm `--gap` | `cho <số đang dở> "đang dở ở đâu"`, làm việc gấp, rồi quay lại |
| "Bỏ cái đó" | `--bo <số>` | Dừng phần đó, dọn phần làm dở |
| "Dừng", "dừng hết" | `dung-het "lý do"` | Dừng ngay, không chạy thêm lệnh nào khác |
| Câu hỏi, lời đáp | `--khong "đã trả lời"` | Trả lời ngắn rồi làm tiếp |
| Ý tưởng để sau | `--khong "ghi vào ý tưởng"` | Lưu `docs/IDEAS.md` bằng `ghi_y_tuong` |

Một tin có thể vừa thêm, vừa sửa, vừa bỏ: ghép các cờ trong cùng lệnh. Ghi xong báo user một dòng "Đã ghi: …".

## Trong lúc làm

- Bắt đầu ⇒ `lam <số>`. Nhiều việc chạy song song thì đều `lam`.
- Xong ⇒ `xong <số> "đã đổi gì, kiểm thế nào"`. Chỉ ghi khi đã kiểm thật. Việc còn phần chưa kiểm ⇒ chưa phải xong.
- Cần user trả lời ⇒ `cho <số> "câu cần hỏi" --user`, rồi hỏi user đúng câu đó.
- Đợi test, build hay AI phụ chạy nền ⇒ `cho <số> "đợi gì" --nen`. Mỗi lần được đánh thức thì xét lại, chưa xong thì khai lại.
- Cuối câu trả lời, khi sổ còn việc: `Sổ việc: Xong x · Còn y (tiếp: …)`.

Hook không cho dừng khi còn việc mở mà không khai lý do. Kẹt thật thì khai `cho` và nói rõ với user, không ghi "xong" cho qua.

## Bàn giao, bật, tắt

- Mở phiên mới làm tiếp ⇒ ghi hết tin chưa ghi, rồi `chuyen <mã phiên nhận>` sau khi phiên đó đã có tin đầu tiên.
- `tat` · `bat` cho cả máy. User nói "tắt sổ việc" ⇒ `tat`.
- Báo "không đọc được tin từ T3" ⇒ T3 có thể vừa đổi cấu trúc. Tự nhớ việc trong phiên và báo user là sổ đang hỏng.

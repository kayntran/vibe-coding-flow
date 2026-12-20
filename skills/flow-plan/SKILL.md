---
name: flow-plan
description: Lập plan kỹ thuật từ SPEC, task có lệnh kiểm, chia làn. Dùng khi "lập plan", "chia việc", "chia làn", Critical, nhiều làn. KHÔNG dùng cho Fast, Standard một người (bản chốt đủ) hay thi công (flow-build).
---

# Lập plan kỹ thuật

- **Fast:** bỏ `PLAN.md` hình thức, đi thẳng `flow-build`.
- **Standard một người, phạm vi rõ:** **không lập `PLAN.md`** — bản chốt gọn (`## Bản chốt` của `flow-spec`) đã có kết quả, ràng buộc, cách chứng minh; sang `flow-build` (không `plan-check`).
- **Standard nhiều làn ghi code / cần phối hợp:** lập **plan gọn** (task có `Files` + `Verify`, phủ `AC/S/P`, bảng làn), **không ký / không chờ duyệt**; `flow-system-design`, `researcher`, `planner` chỉ **khi hữu ích**.
- **Critical:** làm sâu đủ `DESIGN.md`, kiến trúc 9 dòng, kế hoạch test + QA charter, và **soát chéo bằng model khác**.

## Ba câu trước khi lập plan

1. Code có sẵn đã giải được phần nào? (đọc trực tiếp, ghi `file:dòng`)
2. Tối giản thế nào để đạt đúng mục tiêu mà không thêm thao tác/lựa chọn thừa? (Thấy cần cắt yêu cầu rõ ⇒ hỏi gộp user.)
3. Chỗ nào khó đảo ngược, hoặc hỏng thì mất dữ liệu, tiền, quyền?

## Chuẩn bị

- **Skill/MCP của thư viện chính** (đã kiểm ở bước chuẩn bị của `flow-feature` thì dùng lại): `node ~/.claude/hooks/skills-check.mjs --host claude|codex --dir <repo> --lib <a,b>`.
- **Thiết kế hệ thống:** Critical (hoặc Standard khi hữu ích) đọc `DESIGN.md` cạnh SPEC (`flow-system-design`). Mục "làm ngay" thành task có `Verify`; "chừa chỗ" ghi vào kiến trúc.
- **Kiến trúc:** Critical thêm module/đổi ranh giới, hoặc dự án mới chưa có `docs/arch.json` ⇒ `flow-architecture` trước; plan theo `docs/ARCHITECTURE.md`.

## Viết PLAN.md

Đặt cạnh `SPEC.md` (Standard đơn giản có thể rút gọn phần khung). Mọi đường dẫn phải kiểm có thật. Mẫu đầy đủ, bảng làn, plan sống: `references/plan-format.md`.

- Standard thường captain tự viết gọn để đỡ vòng điều phối; Critical hoặc plan nhiều làn có thể giao bản nháp cho `planner` (`references/soat-plan-model-khac.md`), captain kiểm và chịu trách nhiệm bản cuối.

Mỗi task:

```
- [ ] T3 <việc> (phủ AC-02, S-05)
  Files: <đường dẫn có thật>
  Verify: `<lệnh>` → <kết quả mong đợi cụ thể>
```

- **Verify phải có lệnh chạy được và kết quả mong đợi** (không viết "kiểm tra lại cho chắc").
- Mọi tiêu chí `AC/S/P` của SPEC có task phủ; plan hoàn tất nằm **cùng commit** với code.
- Chia nhiều làn (chỉ khi hữu ích): viết bảng làn rồi `node ~/.claude/hooks/lane-check.mjs plan <PLAN.md>` phải sạch.
- Critical ghi mốc soát giữa chừng (`(mốc)` cuối khối 2–4 task) cho `flow-build` [lcly]; Standard không bắt buộc soát mốc.
- Task phụ thuộc bản demo nhiều phương án (2–3 / 3 bản chưa chốt) mới ghi `(chờ demo)`; bản 1 trực tiếp làm ngay.

## Soát plan

- **Standard có PLAN:** tự soát 4 câu, ghi một dòng cuối `PLAN.md`:
  (1) mọi tiêu chí có task phủ? (2) tính năng anh em (`flow-impact`) đã vào plan hoặc ghi "để sau"? (3) `lane-check plan` sạch (nếu có chia làn)? (4) quyết định khó đảo ngược nào thiếu ADR?
- **Critical:** một lượt soát bằng `plan-reviewer` (`references/soat-plan-model-khac.md`), gửi kèm `DESIGN.md` và danh sách soát thiết kế của `flow-system-design`. Kiểm từng mục vào SPEC/PLAN/code; sửa plan; ghi nhận/bác kèm lý do cuối `PLAN.md`.

## Kiểm plan khớp SPEC và code

`node ~/.claude/hooks/plan-check.mjs <PLAN.md>` phải sạch (exit 0) khi có `SPEC.md` gắn mã. Tự sửa chi tiết kỹ thuật như đường dẫn hay task thiếu theo SPEC; chỉ hỏi user nếu phải đổi thứ người dùng thấy hoặc cắt yêu cầu.

## Làm tiếp ngay (không hỏi duyệt plan thường)

**Không hỏi duyệt plan thường** [vyt1] [69u6]. Plan đã sạch `plan-check` ⇒ mở/cập nhật `progress.md` cạnh `SPEC.md` rồi sang `flow-build` ngay.
Chỉ dừng hỏi gộp (AskUserQuestion) khi gặp: **quyết định nghiệp vụ chưa rõ** · **rủi ro chưa duyệt** (mất dữ liệu, tiền, quyền) · **cần đổi/cắt yêu cầu rõ**.

## Sổ tiến độ

Mẫu `progress.md` ở `references/plan-format.md`. Khi đổi pha hoặc xong làn, rà theo “Khi phải chờ” của `flow-team`.
Ghi phần đang chờ user. Sau nén đối chiếu câu trả lời và việc đang chạy, không hỏi trùng. Quyết định mới ghi sổ chốt (`mcp__so-chot__ghi_chot`).

## Đọc khi cần

- `references/plan-format.md` — khi viết PLAN.md (kiến trúc, bảng làn, plan sống) và khi mở `progress.md`
- `references/soat-plan-model-khac.md` — khi giao `planner` viết bản nháp hoặc soát plan mức Critical

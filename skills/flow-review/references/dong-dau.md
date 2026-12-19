# Trường của JSON đóng dấu review

Dùng ở bước 5 của `flow-review`.

**JSON cuối** gộp từ các file lượt soát: `findings` = tất cả, kèm trạng thái sửa/bác/chấp nhận, mã AC liên quan, `commit` đã review,
`reviewers`.

**Biên nhận soát độc lập** (`.git/flow-gates/review-run-*.json`) do `review-ext.mjs` / hook SubagentStop (Agent `code-reviewer`) / `--collect --wt --head` tự ghi,
gắn với patch-id và commit đã soát; không viết tay. `flow-gate.mjs status` dòng `review:` cho biết bản này đã có nguồn soát độc lập chưa.
JSON cuối phải có đủ số lỗi BLOCKER/MAJOR mà biên nhận ghi (kèm `fixed`/`dismissed`), không thì `stamp review` từ chối.

**Chỉ sửa MINOR** (không gọi lại model): thêm vào JSON cũ `"delta_reviewed_by": "captain", "delta": "<commit đã review>..HEAD"`.

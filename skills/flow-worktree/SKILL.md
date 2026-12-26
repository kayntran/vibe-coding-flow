---
name: flow-worktree
description: Tạo, dùng lại, tự dọn worktree khi cần cô lập; soi phiên khác. Dùng khi sửa chồng file/tranh dev server hoặc dọn bản cũ. KHÔNG dùng cho việc tuần tự nhẹ.
---

# Worktree

Không bắt buộc mở worktree cho phiên mới hay việc nhẹ/thường (`Fast` hoặc `Standard` tuần tự một mình không đụng phiên khác/dev server).
Chỉ tách worktree khi thật sự cần cô lập (đụng file phiên khác đang sửa, chạy dev server/build/DB song song, nhiều làn xung đột hoặc user đòi nhánh riêng); ưu tiên dùng lại 1 worktree sạch có sẵn.
Dự án có luật worktree riêng (vd `.claude/rules/worktree-flow.md`) thì **luật dự án thắng**.

## 1. Xem có sẵn chưa

`git worktree list` ở thư mục chính. Đã có worktree sạch cho đúng việc (cùng tên việc, sổ tiến độ đang trỏ tới, hoặc 1 worktree sạch rảnh) ⇒ `EnterWorktree`
`path` vào làm tiếp, không tạo cái mới. `locked` hoặc đang có phiên khác dùng ⇒ không vào.

## 2. Soi phiên khác — trước khi tách và lại trước khi gộp

`node ~/.claude/hooks/lane-check.mjs soi [--files <file sắp sửa,…>]` (đứng ở chỗ mình làm; chỉ đọc): mỗi worktree khác ⇒ nhánh, việc gần nhất,
lúc đụng gần nhất, file đang đổi (commit + chưa commit), `đã gộp sạch`; trùng việc của mình ⇒ `CHONG` (exit 1), đứng yên > 7 ngày ⇒ `CU` (không chặn).
- `CHONG` ⇒ **một chủ cho phần chung**: bên đã đổi file đó trước giữ; mình né file, hoặc đợi bên kia gộp rồi rebase. Cần cùng đổi ⇒ nhắn theo
  `flow-sessions` chốt ai sửa, bên kia gọi qua. Đọc chung hay sửa file tách biệt thì cứ làm chung thư mục. Chỉ hỏi user khi hai việc mâu thuẫn nghiệp vụ.
- Việc đã có ở nhánh khác (`đã gộp sạch` hoặc commit cùng việc) ⇒ dùng lại, không làm lại.
- **Tiếp quản** bản `CU`/agent đã dừng: xác nhận phiên không còn sống (`t3_thread_list` / `ListAgents`), đọc `progress.md` + `git log` của nhánh,
  làm tiếp từ commit cuối, kiểm lại phần đã làm bằng `flow-gate.mjs status`. Phiên còn sống ⇒ không cướp, nhắn hoặc chờ.
Sửa file dùng chung thì thêm vào cuối, không format lại phần người khác.

## 3. Tách

- Dùng worktree **bên trong `<repo>/.claude/worktrees/<tên>`** (`EnterWorktree` với `name` kebab-case); **cấm rải thư mục anh em ra thư mục cha** (`../<app>-a`, `../<app>-b`…) làm phình ổ đĩa.
- **Trần cứng: tối đa 2–3 worktree đang mở đồng thời/repo** (ưu tiên 1 worktree tích hợp dùng lại thay vì mỗi làn một worktree).
- Worktree tạo từ commit hiện tại (`worktree.baseRef: head`). File sửa dở chưa commit ở thư mục chính không đi theo — cần chúng thì
  báo user một dòng trước.
- Cần chạy app hoặc test mà chưa có thư viện ⇒ cài một lần theo file khoá của dự án, không làm đổi file khoá. Việc không cần thì không cài.
  Lệnh theo từng loại file khoá: `references/cai-thu-vien.md`. Dự án ghi lệnh riêng trong `CLAUDE.md` ⇒ dùng lệnh đó.
- Hai phiên không chạy dev server cùng cổng: lấy cổng bằng `node ~/.claude/hooks/wt-env.mjs alloc <worktree>`. Ghi lại lệnh và cổng của
  mọi tiến trình mình bật để còn dừng lúc dọn.
- Không có hook chặn sửa thẳng (chốt 8kxf, như AgentKit): việc `Fast` / `Standard` tuần tự một mình làm thẳng; chỉ tách worktree khi thật sự cần cô lập. Repo có `.claude/allow-direct-edit` ⇒ sửa thẳng, bỏ bước tách.

## 4. Gộp

Theo skill `flow-merge`: tự gộp khi việc đã xanh, chỉ hỏi ở các ca skill đó nêu [p126].

## 5. Dọn

Tự dọn ngay mọi worktree **đã gộp sạch vào nhánh chính** và không đang chạy dở (kể cả do AI phụ hoặc phiên cũ tạo); **tuyệt đối không hỏi user** (cấm cả AskUserQuestion lẫn hỏi thầm cuối tin). Luôn đứng ở thư mục chính (`projectRoot`), không đứng trong worktree sắp xoá. Theo đúng thứ tự:

1. **Xem trước:** nhánh đã gộp (kể cả cherry-pick hoặc squash-merge) thì gọi thẳng `don.mjs` ở bước 3 — `don.mjs` tự kiểm file code chưa commit, repo lồng, file nhạy cảm (`.env`/DB) và nhánh đã gộp vào `main`; nếu bị từ chối thì giữ im, không hỏi thầm user.
2. **Dừng tiến trình mình đã bật** trong worktree đó (dev server, watcher). Chỉ dừng cái mình ghi lại, không dừng theo tên chung. Windows
   giữ khoá file khi tiến trình còn chạy nên phải làm trước khi gỡ.
3. **Gỡ:** `node ~/.claude/hooks/don.mjs "<đường worktree>"` (tự bỏ rác tạm AI như `.claude/shots*`, `*.tsbuildinfo`; nhận cả nhánh squash-merge; tự dừng tiến trình build/dev thừa giữ khoá trên Windows và prune — không bỏ dở than "bị chặn vì đang mở"), rồi
   `git branch -d <branch>` và `node ~/.claude/hooks/wt-env.mjs release <đường worktree>`. Không gõ lệnh xoá đệ quy.
4. **Thư mục tạm của việc** [12e1]: chép thứ còn cần (ảnh bằng chứng, báo cáo) vào `docs/specs/<việc>/notes/`, rồi
   `node ~/.claude/hooks/don.mjs "<thư mục tạm>"`. Việc không có worktree (hỏi đáp, research, việc ngoài git) cũng dọn bước này khi xong.

### Đồ tạm: một việc, một thư mục [12e1]

Lệnh thử đơn lẻ dùng `node ~/.claude/hooks/don.mjs --chay "npm test"` (thay lệnh bên trong). `stamp test` đã bọc sẵn.
Mỗi lượt có TEMP/TMP/TMPDIR/FLOW_TMP riêng. Đạt thì tự dọn. Lỗi thì giữ và in đường dẫn để điều tra.
Thử lại đúng lệnh trong cùng thư mục sẽ dùng thư mục tạm mới. Khi đạt, Flow dọn cả những lượt lỗi trước khi bắt đầu chạy lại.
Lượt bỏ dở được quét sau 7 ngày không hoạt động. Đưa báo cáo cần giữ ra ngoài trước khi thử lại.
Không chạy dịch vụ nền cần giữ file lâu hơn lượt thử trong thư mục này.

Log, ảnh chụp, repo tải về để đọc, dữ liệu thử, file nháp ⇒ để hết trong MỘT thư mục `<thư mục tạm>/<dự-án>-<việc>/` (Windows:
`D:\tmp\…`), không rải file lẻ ở gốc thư mục tạm, không để trong dự án. Ghi đường dẫn vào `progress.md` mục `## Đang mở`. AI phụ nhận
đường ghi nằm trong thư mục đó. Lưới an toàn: mỗi ngày hook mở phiên tự chạy `don.mjs --quet` xoá mục quá 7 ngày không ai đụng (không
đụng worktree, repo còn thứ chưa đẩy lên, và mọi thứ đã nằm trong thư mục tạm từ trước khi bật tự dọn — đồ đó của user, user bảo mới
dọn; đồ chép hay giải nén vào sau đó tính là mới). Xem trước lượt tự dọn: `node ~/.claude/hooks/don.mjs --quet --thu --tu <số tu
trong ~/.claude/logs/don-quet.json>`; bỏ `--tu` là xét cả đồ có sẵn.

### Tự dọn bản sao cũ đã gộp

Chạy `node ~/.claude/hooks/don.mjs --worktrees <repo>` để tự động dọn mọi worktree đã gộp sạch trong **cả `.claude/worktrees/` lẫn `~/.t3/worktrees/`** (không hỏi; thêm `--tat-ca` nếu dọn thêm worktree anh em cũ bên ngoài). Bản còn việc dở/chưa gộp/file nhạy cảm/`locked` thì giữ im, không hỏi thầm user.

## Không được

- Xoá worktree/branch còn commit chưa gộp, còn code sửa dở chưa lưu, có file nhạy cảm (`.env`/DB) hoặc đang bị phiên sống dùng (`locked`). (Worktree đã gộp sạch và hết dùng thì tự dọn luôn kể cả do AI phụ/phiên cũ tạo — không hỏi user.)
- `git push --force` lên nhánh chính, `git reset --hard` ở thư mục chính.

## Đọc khi cần

- `references/cai-thu-vien.md` — đọc khi worktree mới cần cài thư viện để chạy app hoặc test (bảng file khoá → lệnh)

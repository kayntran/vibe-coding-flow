#!/usr/bin/env node
// worker-run: chạy MỘT vai của kit trên app ngoài Claude (Codex, Factory, agy) theo thang bậc của vai (kit/roles.json, `models.mjs chain <vai>`).
//   node ~/.claude/hooks/worker-run.mjs --vai <vai> --wt <thư mục> --brief <file> [--bac n] [--repo <repo>] [--timeout <giây>]
//     --wt     vai viết code: thư mục GỐC của một worktree phụ (không phải thư mục chính); vai chỉ đọc: thư mục bất kỳ
//     --repo   repo mà worktree phải thuộc về (mặc định: thư mục đang đứng) — worktree của repo khác bị từ chối
//     --bac n  chạy từ bậc n trở đi (mặc định 0); bậc trước đó coi như đã thử
//   brief: các dòng outcome= scope= constraints= accept= (+ plan= lane= base=), mẫu ở skills/flow-team/assets/brief-receipt.md
// Mỗi bậc: kiểm app (lib/clis.mjs check) + hết lượt Codex ⇒ chưa dùng được thì bỏ qua, báo một dòng, sang bậc kế. Codex: `codex exec --json` (viết ⇒ workspace-write,
// không thì read-only), xoay tài khoản qua lib/codex-accounts.mjs; Factory: `droid exec --auto low` khi viết, `droid exec` khi chỉ đọc; agy: `agy -p --mode plan` chỉ đọc.
// Mọi app nhận env đã lọc khoá của máy (review-ext.mjs reviewerEnv). Bậc viết của agy/Cursor/Grok bị bỏ qua.
// Vai viết code — trước lượt: worktree phụ + cùng repo + sạch + không có file nhạy cảm chưa theo dõi/bị .gitignore (.env… — Codex đọc được mọi file trong --wt), brief có scope= (hoặc plan=+lane=;
// PLAN được chép ra thư mục tạm TRƯỚC lượt và audit bằng bản chép, mọi thay đổi của PLAN gốc trong worktree tính là ngoài phạm vi); sau lượt (kể cả lỗi/hết giờ): worktree đổi mà lượt không xong ⇒ exit 7,
// KHÔNG tự chạy lại; worker-run không tự xoá việc của worker, chỉ in lệnh dọn đúng mốc (`git reset --hard <mốc trước lượt>`). Xong lượt: biên nhận thiếu mục ⇒ hỏi lại MỘT lần (codex exec resume <thread_id>, cùng tài khoản; app khác: chạy lại ngắn kèm báo cáo trước);
// phạm vi (lane-check audit nếu có plan=+lane=, không thì so file đổi với scope=); accept= tự chạy ngoài sandbox, trong --wt, env đã lọc (Codex workspace-write trên Windows
// không ghi được git, không mở được tiến trình con); phạm vi sạch + accept xanh ⇒ kiểm phạm vi LẠI (accept có thể sinh/sửa file) rồi chỉ `git add` đúng các path đã duyệt và commit.
// RỦI RO ĐÃ CHẤP NHẬN: accept= chạy code do worker viết (vd file test sửa trong scope) với quyền của người điều phối, như worker Claude tự chạy test; không có sandbox hệ điều hành ở đây.
// Giảm bằng env đã lọc khoá của máy + kiểm phạm vi trước và sau accept + chỉ commit path đã duyệt.
// Mọi vai: prompt cuối (brief + quy ước) quét scanText như review-ext tầng 2, còn khoá ⇒ KHÔNG GỬI, exit 1 (không in khoá); --brief là file nhạy cảm (.env…) bị từ chối. Vai viết còn kiểm
// HEAD vẫn kế thừa mốc trước lượt (cả sau accept): amend/reset/rebase ⇒ exit 6 "lịch sử bị viết lại". Biên nhận phải là dòng không rỗng cuối cùng của câu trả lời (lib/receipt.mjs).
// Vai chỉ đọc gửi app ngoài (Codex/Factory/agy) chạy trong BẢN SAO ĐÃ LỌC của HEAD dựng bằng buildWorkspace của review-ext (không có file nhạy cảm/dữ liệu riêng/.git), xoá sau khi xong.
// Ghi một dòng chi phí mỗi bậc (lib/chi-phi.mjs); stdout in id để `chi-phi.mjs dat <id> co|khong`.
// stdout = sản phẩm (kết quả vai chỉ đọc / biên nhận vai viết + một dòng tóm tắt); stderr = tiến trình, cảnh báo.
// Exit: 0 nhận bài (return=done|done_with_concerns|green + đủ 3 mục + phạm vi sạch + accept xanh)
//       1 lỗi / bị từ chối / mọi bậc không chạy được · 4 chuyển người điều phối (in `CLAUDE …` hoặc lệnh `review-ext.mjs --model grok …`)
//       5 thiếu biên nhận (đã hỏi lại một lần) · 6 file ngoài phạm vi (liệt kê, không nhận; kể cả file accept sinh ra hoặc lịch sử bị viết lại) · 7 làm dở: worktree đã đổi mà lượt không xong
//       8 worker báo blocked|needs_context|red, hoặc accept đỏ ⇒ người điều phối leo bậc kế (--bac n+1).
import { spawn, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { plan as codexPlan } from './codex-run.mjs'
import { buildWorkspace, loadProjectCfg, outboundCfg, reviewerEnv, runReviewer, writeDroidSettings, WIN_SANDBOX } from './review-ext.mjs'
import { briefPlan, briefValues, briefWord } from './lib/brief.mjs'
import { appendCost } from './lib/chi-phi.mjs'
import { check as checkCli, classifyFailure, resolveBin } from './lib/clis.mjs'
import { markSpent, order, quotaText, readState, runWithAccounts, statePath } from './lib/codex-accounts.mjs'
import { chainSteps, loadRoles } from './lib/models.mjs'
import { findReceipt, parseReceipt, receipt3Roles } from './lib/receipt.mjs'
import { isPrivateData, isSensitiveFile, scanDir, scanText } from './lib/secrets.mjs'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const LANE_CHECK = path.join(HERE, 'lane-check.mjs')
const DEFAULT_TIMEOUT_S = 40 * 60
const ACCEPT_TIMEOUT_MS = 10 * 60 * 1000
const AGY_PROMPT_MAX = 24000 // agy nhận prompt qua dòng lệnh (giới hạn Windows ~32K ký tự)
const SAFE_ARG = /^[\w.:=/-]+$/
const BLOCKED = new Set(['blocked', 'needs_context', 'red'])
const KEY_OF = { codex: 'codex', droid: 'droid', agy: 'flash' } // khoá của reviewerEnv: giữ biến đăng nhập của đúng CLI đang gọi
const RECEIPT_FULL = 'return=done|done_with_concerns|needs_context|blocked; paths=<file đã sửa>; checks=<đã tự kiểm gì>; shared=<đã đổi gì dùng chung>; decided=<quyết định tự chọn>; unchecked=<chưa làm/chưa kiểm>; blocker=<nếu có>; stop'
const RECEIPT_SHORT = 'return=green|red|blocked; stop'
const USAGE = 'Cách dùng: worker-run.mjs --vai <vai> --wt <thư mục> --brief <file> [--bac n] [--repo <repo>] [--timeout <giây>]'

class Refuse extends Error {}

export function parseArgs(argv) {
  const o = { bac: 0, timeout: DEFAULT_TIMEOUT_S }
  for (let i = 0; i < argv.length; i += 2) {
    const k = argv[i]
    if (!/^--(vai|wt|brief|bac|repo|timeout)$/.test(k) || argv[i + 1] === undefined) throw new Error(`đối số lạ hoặc thiếu giá trị: ${k}\n${USAGE}`)
    o[k.slice(2)] = argv[i + 1]
  }
  for (const k of ['vai', 'wt', 'brief']) if (!o[k]) throw new Error(`thiếu --${k}\n${USAGE}`)
  o.bac = Number(o.bac)
  o.timeout = Number(o.timeout)
  if (!Number.isInteger(o.bac) || o.bac < 0) throw new Error('--bac phải là số nguyên ≥ 0')
  if (!(o.timeout > 0)) throw new Error('--timeout phải là số giây > 0')
  return o
}

// ---------- git ----------

const GIT_ENV = (() => {
  const e = { ...process.env }
  for (const k of ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE', 'GIT_PREFIX']) delete e[k]
  return e
})()

function git(cwd, args) {
  const r = spawnSync('git', ['-C', cwd, ...args], { encoding: 'utf8', env: GIT_ENV, maxBuffer: 1 << 28, windowsHide: true })
  if (r.error) throw new Error(`không chạy được git: ${r.error.message}`)
  return r
}

function gitOut(cwd, args) {
  const r = git(cwd, args)
  if (r.status !== 0) throw new Error(`git ${args.join(' ')} lỗi (exit ${r.status}): ${(r.stderr || '').trim()}`)
  return r.stdout
}

const real = (p) => { try { return fs.realpathSync.native(p) } catch { return path.resolve(p) } }
const same = (a, b) => (process.platform === 'win32' ? real(a).toLowerCase() === real(b).toLowerCase() : real(a) === real(b))
const isDir = (p) => { try { return fs.statSync(p).isDirectory() } catch { return false } }

// File đổi so với `pre`: đã commit (pre..HEAD) + chưa commit (sửa, thêm, xoá, file mới). File bị .gitignore không hiện ở đây.
function changedFiles(wt, pre) {
  const set = new Set()
  for (const e of gitOut(wt, ['status', '--porcelain', '--untracked-files=all', '--no-renames', '-z']).split('\0').filter(Boolean)) set.add(e.slice(3))
  const head = gitOut(wt, ['rev-parse', 'HEAD']).trim()
  if (head !== pre) for (const f of gitOut(wt, ['diff', '--name-only', '--no-renames', '-z', `${pre}..${head}`]).split('\0').filter(Boolean)) set.add(f)
  return [...set].sort()
}

// HEAD phải còn kế thừa mốc trước lượt: worker (hoặc accept) viết lại lịch sử (amend/reset/rebase) thì so mốc..HEAD mất dấu thay đổi đã bị xoá khỏi nhánh ⇒ không nhận.
const keepsHistory = (wt, pre) => git(wt, ['merge-base', '--is-ancestor', pre, 'HEAD']).status === 0
const HISTORY_REWRITTEN = (pre) => `lịch sử bị viết lại (HEAD không còn kế thừa mốc ${pre.slice(0, 7)} trước lượt): không nhận bài, không commit. Worktree giữ nguyên để xem.`

// File nhạy cảm (isSensitiveFile) hoặc dữ liệu riêng (isPrivateData + glob `private` của .claude/flow.json + .mcp.json, Note/ — cùng bộ lọc review-ext) chưa theo dõi hoặc bị
// .gitignore trong worktree: sandbox workspace-write của Codex đọc được mọi file trong --wt ⇒ vai viết từ chối. flow.json hỏng ⇒ ném (không biết glob riêng ⇒ không cho chạy).
// node_modules bỏ qua (khoá/chứng chỉ thử của gói bên thứ ba, không phải bí mật của dự án). Liệt kê bằng ls-files -o (chưa theo dõi) và -o -i (bị ignore), tên thô (-z).
function sensitiveLeft(wt) {
  const cfg = outboundCfg(loadProjectCfg(wt))
  const others = (ignored) => gitOut(wt, ['ls-files', '-z', '--others', '--exclude-standard', ...(ignored ? ['--ignored'] : [])]).split('\0').filter(Boolean)
  return [...new Set([...others(false), ...others(true)])].filter((f) => !f.split('/').includes('node_modules') && (isSensitiveFile(f) || isPrivateData(f, cfg))).sort()
}

// Kiểm --wt. Vai viết code: worktree phụ (git-dir ≠ git-common-dir), là thư mục gốc của nó, cùng repo với --repo, không có file nhạy cảm ngoài git, sạch, đã có commit. -> { project, pre }
function inspectWorktree(wt, repo, writes) {
  const rev = git(wt, ['rev-parse', '--show-toplevel', '--git-dir', '--git-common-dir'])
  if (rev.status !== 0) {
    if (writes) throw new Refuse(`${wt} không phải thư mục git. Vai viết code cần một worktree phụ của repo.`)
    return { project: path.basename(wt), pre: null }
  }
  const [top, gd, cd] = rev.stdout.trim().split(/\r?\n/)
  const common = path.resolve(wt, cd)
  const project = path.basename(path.basename(common) === '.git' ? path.dirname(common) : path.resolve(top))
  if (!writes) return { project, pre: null }
  if (same(path.resolve(wt, gd), common)) throw new Refuse(`${wt} là thư mục chính của repo, vai viết code chỉ chạy trong worktree phụ (git worktree add).`)
  if (!same(top, wt)) throw new Refuse(`--wt phải là thư mục gốc của worktree (gốc thật: ${path.resolve(top)}).`)
  const r = git(repo, ['rev-parse', '--git-common-dir'])
  if (r.status !== 0) throw new Refuse(`--repo (${repo}) không phải repo git: đứng trong repo hoặc truyền --repo <repo>.`)
  if (!same(path.resolve(repo, r.stdout.trim()), common)) throw new Refuse(`worktree ${wt} thuộc repo khác với --repo (${repo}).`)
  let secret
  try { secret = sensitiveLeft(wt) } catch (e) { throw new Refuse(`không đọc được .claude/flow.json (${e.message}) nên không biết glob dữ liệu riêng của dự án; sửa file rồi chạy lại.`) }
  if (secret.length) throw new Refuse(`worktree có file nhạy cảm/dữ liệu riêng chưa theo dõi hoặc bị .gitignore (${secret.slice(0, 8).join(', ')}${secret.length > 8 ? ', …' : ''}): app ngoài đọc được mọi file trong --wt. Chuyển ra ngoài worktree (hoặc xoá) rồi chạy lại.`)
  const dirty = gitOut(wt, ['status', '--porcelain', '--untracked-files=all', '--no-renames', '-z']).split('\0').filter(Boolean).map((e) => e.slice(3))
  if (dirty.length) throw new Refuse(`worktree chưa sạch trước lượt viết (${dirty.length} file: ${dirty.slice(0, 8).join(', ')}${dirty.length > 8 ? ', …' : ''}). Commit hoặc dọn rồi chạy lại; brief nên để ngoài worktree.`)
  const pre = git(wt, ['rev-parse', '--verify', 'HEAD'])
  if (pre.status !== 0) throw new Refuse('worktree chưa có commit nào để làm mốc đo phạm vi.')
  return { project, pre: pre.stdout.trim() }
}

// ---------- brief, phạm vi ----------

const normPath = (g) => g.replace(/\\/g, '/').replace(/^\.\//, '').replace(/^\/+/, '')

// Cùng cú pháp glob với lane-check.mjs: `**/` = 0+ thư mục, `**` = mọi thứ, `*` trong một đoạn, `?` một ký tự.
function globToRegex(g) {
  let re = ''
  for (let i = 0; i < g.length;) {
    const c = g[i]
    if (c === '*') {
      if (g[i + 1] === '*') {
        if (g[i + 2] === '/') { re += '(?:.*/)?'; i += 3 } else { re += '.*'; i += 2 }
      } else { re += '[^/]*'; i++ }
    } else if (c === '?') { re += '[^/]'; i++ } else { re += c.replace(/[.+^${}()|[\]\\]/g, '\\$&'); i++ }
  }
  return new RegExp(`^${re}$`)
}

// Danh sách glob scope= -> (file) => có nằm trong phạm vi không. Mẫu không có ký tự đại diện cũng khớp mọi thứ dưới nó (thư mục).
export function scopeMatcher(list) {
  const ms = list.map(normPath).filter(Boolean).map((g) => {
    const s = g.endsWith('/') ? `${g}**` : g
    const re = globToRegex(s)
    const dir = /[*?]/.test(s) ? null : new RegExp(`^${s.replace(/[.+^${}()|[\]\\]/g, '\\$&')}/`)
    return (f) => re.test(f) || Boolean(dir?.test(f))
  })
  return (f) => ms.some((m) => m(f))
}

// plan=+lane= ⇒ kiểm bằng lane-check audit; không thì scope=. Cả hai đều thiếu ⇒ null.
function scopeOf(brief, wt) {
  const plan = briefPlan(brief, wt)
  const lane = briefWord(brief, 'lane')
  if (plan && lane) return { kind: 'lane', plan, lane }
  const raw = briefValues(brief, 'scope')[0]
  const globs = (raw ?? '').split(/[\s,;]+/).map((s) => s.replace(/^[`'"]+|[`'"]+$/g, '')).filter((s) => s && s !== '-')
  return globs.length ? { kind: 'scope', globs } : null
}

// Lệnh accept=: các đoạn trong dấu huyền (chữ sau đó là lời), không có dấu huyền thì cả dòng.
export function acceptCommands(brief) {
  const line = /(?:^|\s)accept=([^\n]*)/i.exec(brief)?.[1]?.trim() ?? ''
  const spans = [...line.matchAll(/`([^`\n]+)`/g)].map((m) => m[1].trim()).filter(Boolean)
  if (spans.length) return spans
  const whole = line.replace(/^["'<]+|[>"']+$/g, '').trim()
  return whole && whole !== '-' ? [whole] : []
}

// Chép PLAN ra thư mục tạm TRƯỚC lượt: audit chạy trên bản chép (worker không với tới), PLAN gốc nằm trong worktree thì `--plan-orig` buộc lane-check coi mọi thay đổi của nó là ngoài phạm vi
// (worker không thể tự nới ô files của làn rồi sửa file bị cấm). -> { plan: bản chép, planOrig: PLAN gốc }
function freezePlan(plan, tmpDirs, tmpRoot) {
  try {
    const dir = fs.mkdtempSync(path.join(tmpRoot ?? os.tmpdir(), 'worker-run-plan-'))
    tmpDirs.push(dir)
    const copy = path.join(dir, 'PLAN.md')
    fs.copyFileSync(plan, copy)
    return { plan: copy, planOrig: real(plan) } // đường dẫn THẬT: plan= qua bí danh (junction/symlink vào worktree) vẫn bị nhận ra là PLAN gốc
  } catch (e) { throw new Refuse(`không đọc được plan=/lane= (${plan}): ${e.message}`) }
}

function laneAudit(scope, wt, pre) {
  const r = spawnSync(process.execPath, [LANE_CHECK, 'audit', scope.plan, scope.lane, '--repo', wt, '--worktree', wt, '--base', pre, '--branch', 'HEAD', ...(scope.planOrig ? ['--plan-orig', scope.planOrig] : [])],
    { encoding: 'utf8', env: GIT_ENV, windowsHide: true })
  const text = `${r.stdout ?? ''}${r.stderr ?? ''}`.trim()
  if (r.error || r.status === null) return { error: r.error?.message ?? 'lane-check không chạy được' }
  if (r.status === 0) return { outside: [] }
  const outside = text.split(/\r?\n/).filter((l) => l.startsWith('OUTSIDE ')).map((l) => l.slice(8))
  return r.status === 1 && outside.length ? { outside } : { error: text.split(/\r?\n/).slice(-3).join(' | ') }
}

// -> { outside: [file ngoài phạm vi] } | { error }  (không kiểm được ⇒ error, không cho qua)
function checkScope(scope, files, wt, pre) {
  if (scope.kind === 'lane') return laneAudit(scope, wt, pre)
  const inside = scopeMatcher(scope.globs)
  return { outside: files.filter((f) => !inside(f)) }
}

// ---------- chạy lệnh ----------

function killTree(child) {
  try {
    if (process.platform === 'win32') {
      const root = process.env.SystemRoot || process.env.windir
      spawn(root ? path.join(root, 'System32', 'taskkill.exe') : 'taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true }).on('error', () => {})
    } else process.kill(-child.pid, 'SIGKILL')
  } catch { try { child.kill('SIGKILL') } catch { /* đã thoát */ } }
}

// Chạy một dòng lệnh qua shell (accept=): { status, out, timedOut, error? }. Diệt cả cây tiến trình khi quá giờ.
function runShell(cmd, { cwd, env, timeoutMs }) {
  return new Promise((done) => {
    let out = '', timedOut = false, settled = false
    const fin = (extra) => { if (settled) return; settled = true; clearTimeout(timer); done({ status: null, out, timedOut, ...extra }) }
    const child = spawn(cmd, { shell: true, cwd, env, windowsHide: true, detached: process.platform !== 'win32', stdio: ['ignore', 'pipe', 'pipe'] })
    const add = (d) => { if (out.length < (8 << 20)) out += d }
    child.stdout.setEncoding('utf8'); child.stderr.setEncoding('utf8')
    child.stdout.on('data', add); child.stderr.on('data', add)
    child.on('error', (e) => fin({ error: e.message }))
    child.on('close', (status) => fin({ status }))
    const timer = setTimeout(() => { timedOut = true; killTree(child); child.stdout.destroy(); child.stderr.destroy(); child.unref(); fin({}) }, timeoutMs)
  })
}

const tailOf = (text, n = 5) => String(text ?? '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean).slice(-n).join(' | ').slice(-500)

// Chạy lần lượt các lệnh accept; đỏ ở lệnh nào dừng ở đó. -> { ok, summary }
async function runAccept(cmds, wt, env, timeoutMs) {
  const notes = []
  for (const cmd of cmds) {
    const r = await runShell(cmd, { cwd: wt, env, timeoutMs })
    const tail = tailOf(r.out)
    if (r.error || r.timedOut || r.status !== 0) {
      return { ok: false, summary: `ĐỎ \`${cmd}\` (${r.timedOut ? 'hết giờ' : r.error ? `không chạy được: ${r.error}` : `exit ${r.status}`}): ${tail}` }
    }
    notes.push(`\`${cmd}\` exit 0: ${tail}`)
  }
  return { ok: true, summary: notes.join(' ; ') }
}

// Commit CHỈ các path đã qua kiểm phạm vi: stage đúng danh sách (không `add -A`: file sinh ra sau đó không lọt vào), soát lại vùng stage chỉ gồm path đã duyệt rồi mới commit.
function commitPaths(wt, paths, message) {
  const approved = new Set(paths)
  for (let i = 0; i < paths.length; i += 100) gitOut(wt, ['--literal-pathspecs', 'add', '-A', '--', ...paths.slice(i, i + 100)])
  const extra = gitOut(wt, ['diff', '--cached', '--name-only', '--no-renames', '-z']).split('\0').filter((f) => f && !approved.has(f))
  if (extra.length) throw new Error(`vùng chuẩn bị commit có file chưa duyệt: ${extra.join(', ')}`)
  const ident = git(wt, ['config', 'user.email']).stdout.trim() ? [] : ['-c', 'user.name=worker-run', '-c', 'user.email=worker-run@localhost']
  const before = gitOut(wt, ['rev-parse', 'HEAD']).trim()
  gitOut(wt, [...ident, 'commit', '--quiet', '-m', message])
  // Hook pre-commit của dự án có thể tự thêm file vào commit ⇒ soát lại commit vừa tạo; có file chưa duyệt thì gỡ commit (giữ file trong thư mục) và báo.
  const sneaked = gitOut(wt, ['diff', '--name-only', '--no-renames', '-z', before, 'HEAD']).split('\0').filter((f) => f && !approved.has(f))
  if (sneaked.length) {
    gitOut(wt, ['reset', '--quiet', before])
    throw new Error(`hook commit của dự án thêm file chưa duyệt vào commit (đã gỡ commit, file vẫn còn trong thư mục): ${sneaked.join(', ')}`)
  }
  return gitOut(wt, ['rev-parse', '--short', 'HEAD']).trim()
}

// ---------- đọc đầu ra của app ----------

// `codex exec --json`: JSONL. thread.started{thread_id} · item.completed{item:{type:agent_message,text}} · turn.completed{usage} · error / turn.failed{message|error.message}.
// Item loại "error" chỉ là cảnh báo cấu hình (không phải lượt hỏng) ⇒ bỏ qua; lỗi thật nằm ở sự kiện error / turn.failed ở mức ngoài cùng.
export function parseCodexEvents(stdout) {
  const ev = { threadId: null, text: null, tokens: null, errors: [], json: false }
  for (const line of String(stdout ?? '').split(/\r?\n/)) {
    if (!line.startsWith('{')) continue
    let e
    try { e = JSON.parse(line) } catch { continue }
    ev.json = true
    if (e.type === 'thread.started' && typeof e.thread_id === 'string') ev.threadId ??= e.thread_id
    else if (e.type === 'item.completed' && e.item?.type === 'agent_message' && typeof e.item.text === 'string') ev.text = e.item.text
    else if (e.type === 'turn.completed' && e.usage) ev.tokens = (ev.tokens ?? 0) + (e.usage.input_tokens ?? 0) + (e.usage.output_tokens ?? 0)
    else if (e.type === 'error' || e.type === 'turn.failed') ev.errors.push(String(e.message ?? e.error?.message ?? ''))
  }
  return ev
}

// Biên nhận ở cuối văn bản (cùng luật với parseReceipt: đoạn trích giữa báo cáo không tính), từ `return=` tới hết (giới hạn độ dài).
const receiptBlock = (text) => {
  const f = findReceipt(text)
  return f ? text.slice(f.index).trim().slice(0, 3000) : ''
}

export function buildPrompt({ brief, vai, writes, wantReceipt, need3 }) {
  const rules = writes
    ? ['- Chỉ sửa file thuộc scope của brief, file khác chỉ đọc; cần sửa file ngoài scope ⇒ dừng, báo return=needs_context kèm tên file và lý do.',
      '- KHÔNG commit, KHÔNG cần chạy test/build: worker-run tự chạy accept= và commit sau lượt này (sandbox cũng không cho git ghi, không mở tiến trình con).',
      '- Không đọc/ghi file bí mật (.env*, .dev.vars, .mcp.json, Note/).']
    : ['- Chỉ đọc: không sửa, không tạo file, không commit. Trả kết quả đầy đủ bằng chữ trong câu trả lời cuối.']
  if (wantReceipt) rules.push(`- Kết thúc câu trả lời cuối bằng ĐÚNG MỘT dòng biên nhận: ${need3 ? RECEIPT_FULL : RECEIPT_SHORT}${need3 ? '. Mục chưa có gì thì ghi "không".' : ''}` +
    ' Đó phải là dòng CUỐI CÙNG: không viết gì sau nó, không bọc trong khối ``` hay trích dẫn >.')
  return `${brief.trimEnd()}\n\n---\nQuy ước của worker-run (vai ${vai}, không thuộc brief):\n${rules.join('\n')}\n`
}

const askPrompt = (rc, need3) =>
  `Biên nhận của bạn chưa đạt: ${rc.return === null ? 'không có dòng return=…' : `thiếu mục ${rc.missing.join(', ')}`}. Trả lời lại CHỈ MỘT dòng biên nhận đầy đủ: ` +
  `${need3 ? RECEIPT_FULL : RECEIPT_SHORT}${need3 ? '. Mục chưa có gì thì ghi "không".' : ''} Không sửa thêm file nào, không chạy lệnh.`

// ---------- bản sao đã lọc cho vai chỉ đọc ----------

// Vai chỉ đọc gửi app ngoài KHÔNG chạy trong thư mục thật: bản sao dựng từ `git archive HEAD` bằng buildWorkspace của review-ext (bỏ file nhạy cảm, dữ liệu riêng, .mcp.json, Note/,
// liên kết, file quá lớn, cấu hình hook của Factory; không có .git), rồi scanDir lại cả bản sao như review-ext tầng 3: còn khoá ⇒ ném (không gửi). Nhị phân quét không được ⇒ xoá khỏi bản sao.
// Thư mục không phải repo git (hoặc chưa có commit) ⇒ không có gì để lọc: bản sao TRỐNG, worker chỉ thấy brief. Chưa commit thì không có trong bản sao.
function buildReadOnlyWorkspace(wt, tmpDirs, tmpRoot, say) {
  const dir = fs.mkdtempSync(path.join(tmpRoot ?? os.tmpdir(), 'worker-run-ws-'))
  tmpDirs.push(dir)
  const top = git(wt, ['rev-parse', '--show-toplevel'])
  if (top.status !== 0 || git(wt, ['rev-parse', '--verify', 'HEAD']).status !== 0) {
    say(`${wt} không phải repo git có commit ⇒ không lọc được: app ngoài chạy trong bản sao trống, chỉ thấy brief.`)
    return dir
  }
  const cfg = loadProjectCfg(top.stdout.trim())
  const built = buildWorkspace(wt, dir, cfg)
  const scanned = scanDir(dir, { outbound: true, projectCfg: outboundCfg(cfg) })
  const binaries = scanned.filter((f) => f.name === 'binary')
  for (const f of binaries) fs.rmSync(path.join(dir, ...f.file.split('/')), { force: true })
  const bad = scanned.filter((f) => f.name !== 'binary')
  if (bad.length) throw new Error(`KHÔNG GỬI — bản sao còn thứ nhạy cảm (${bad.length}): ${bad.slice(0, 10).map((f) => `${f.file}${f.line ? `:${f.line}` : ''} (${f.name})`).join('; ')}${bad.length > 10 ? '; …' : ''}. Xoá/đổi khoá rồi chạy lại`)
  const o = built.omitted
  say(`bản sao đã lọc: ${built.files - binaries.length} file (bỏ ${o.private} nhạy cảm/dữ liệu riêng, ${o.links} liên kết, ${o.large} quá lớn, ${binaries.length} nhị phân).`)
  return dir
}

// ---------- chạy từng app ----------

const effortArgs = (step) => (step.effort ? ['-c', `model_reasoning_effort=${step.effort}`] : [])

// Mỗi runner: start(prompt) / ask(kếtQuảLượtĐầu, lờiHỏi) / canAsk(kếtQuảLượtĐầu) -> { r, text, tokens, threadId?, home?, quota? }; r = { status, stdout, stderr, timedOut, error }.
function codexRunner(c) {
  const { step, wt } = c
  const accounts = () => ({ file: c.deps.accounts?.file ?? statePath(c.deps.accounts?.home), ...(c.deps.accounts ?? {}) })
  const wrap = (r) => {
    const ev = parseCodexEvents(r.stdout)
    return { r, text: ev.text ?? (ev.json ? '' : String(r.stdout ?? '').trim()), tokens: ev.tokens, threadId: ev.threadId, ev }
  }
  return {
    async start(prompt) {
      const p = codexPlan(['exec', '--json', '--sandbox', c.mode, '--skip-git-repo-check', '-C', wt, '-'], { stdinPrompt: prompt })
      const args = [p.args[0], '-m', step.model, ...effortArgs(step), ...p.args.slice(1)]
      const once = async (e) => {
        const r = await c.exec(c.bin, args, { cwd: p.cwd, env: e, input: p.prompt, timeoutMs: c.timeoutMs })
        const ev = parseCodexEvents(r.stdout)
        c.state.dirty = c.writes && c.probe().length > 0
        // lỗi thật của Codex nằm trong luồng JSON (stdout) ⇒ chép sang stderr dạng "ERROR: …" cho quotaText nhận ra hết lượt
        return { ...r, stderr: `${r.stderr ?? ''}${ev.errors.map((m) => `\nERROR: ${m}`).join('')}` }
      }
      // lượt đã đổi file mà dừng vì hết lượt ⇒ coi là "xong" để runWithAccounts KHÔNG xoay sang tài khoản khác (làm dở, xem exit 7)
      const ok = (r) => (r.status === 0 && !r.error && !r.timedOut) || c.state.dirty
      const r = await runWithAccounts(once, { env: c.env, ok, say: c.say, homes: step.homes, ...c.deps.accounts })
      const q = quotaText(r)
      if (c.state.dirty && q && r.home) { markSpent(r.home, q, accounts()); r.quota = true } // vẫn ghi tài khoản này hết lượt (ok() đã xoá dấu)
      return { ...wrap(r), home: r.home ?? null, quota: Boolean(r.quota) }
    },
    // Hỏi lại trong CÙNG phiên và CÙNG tài khoản: resume <thread_id>, không `--last`. Không lấy được thread id ⇒ không hỏi được.
    async ask(prev, text) {
      const args = ['exec', ...WIN_SANDBOX, 'resume', '-m', step.model, ...effortArgs(step), '-c', `sandbox_mode=${c.mode}`, '--skip-git-repo-check', '--json', prev.threadId, '-']
      const e = prev.home ? { ...c.env, CODEX_HOME: prev.home } : c.env
      const r = await c.exec(c.bin, args, { cwd: wt, env: e, input: text, timeoutMs: c.timeoutMs })
      c.state.dirty = c.writes && c.probe().length > 0
      return wrap(r)
    },
    canAsk: (prev) => Boolean(prev.threadId),
  }
}

function droidSettings(wt, tmp) {
  const sys = tmp.replaceAll('\\', '/')
  const safe = SAFE_ARG.test(sys)
  const dir = fs.mkdtempSync(safe ? path.join(tmp, 'worker-run-droid-') : path.join(wt, '.worker-run-droid-')) // Temp có dấu cách/chữ có dấu ⇒ đường tương đối (shim .cmd)
  const file = writeDroidSettings(dir)
  return { dir, arg: safe ? file : `${path.basename(dir)}/droid-settings.json` }
}

// Factory dùng --auto low khi viết để cho sửa file và chặn thay đổi hệ thống. --settings tắt hook ở cả hai chế độ.
function droidRunner(c) {
  const { step, wt } = c
  const start = async (prompt) => {
    const s = droidSettings(wt, c.deps.tmp ?? os.tmpdir())
    try {
      const args = ['exec', '-m', step.model, ...(step.effort ? ['-r', step.effort] : []), ...(c.writes ? ['--auto', 'low'] : []), '--settings', s.arg]
      const r = await c.exec(c.bin, args, { cwd: wt, env: c.env, input: prompt, timeoutMs: c.timeoutMs })
      return { r, text: String(r.stdout ?? '').trim(), tokens: null }
    } finally { fs.rmSync(s.dir, { recursive: true, force: true }) }
  }
  return { start, ask: (prev, text) => start(`Báo cáo trước của bạn:\n${prev.text.slice(-6000)}\n\n${text}`), canAsk: () => true }
}

// agy: prompt qua dòng lệnh, `--mode plan` = chỉ đọc (cùng cách review-ext gọi).
function agyRunner(c) {
  const { step, wt } = c
  const start = async (prompt) => {
    const args = ['-p', prompt, ...(step.model ? ['--model', step.model] : []), '--mode', 'plan', '--print-timeout', `${Math.max(1, Math.floor(c.timeoutMs / 60000) - 1)}m`]
    const r = await c.exec(c.bin, args, { cwd: wt, env: c.env, timeoutMs: c.timeoutMs })
    return { r, text: String(r.stdout ?? '').trim(), tokens: null }
  }
  return { start, ask: (prev, text) => start(`Báo cáo trước của bạn:\n${prev.text.slice(-6000)}\n\n${text}`), canAsk: () => true }
}

const RUNNERS = { codex: codexRunner, droid: droidRunner, agy: agyRunner }

function claudeLine(step, vai) {
  const m = `model=${step.line} effort=${step.effort ?? '-'}`
  return step.claudeAgent
    ? `CLAUDE subagent_type=${step.claudeAgent} ${m}`
    : `CLAUDE tu-lam ${m} (vai ${vai} không có agent Claude riêng: người điều phối tự làm, hoặc gọi Agent có sẵn với đúng model này)`
}

// ---------- chính ----------

export async function run(argv, deps = {}) {
  const io = deps.io ?? { out: (s) => console.log(s), err: (s) => console.error(s) }
  let o
  try { o = parseArgs(argv) } catch (e) { io.err(`worker-run: ${e.message}`); return 1 }
  const tmpDirs = [] // bản chép PLAN, bản sao đã lọc: xoá khi xong (kể cả khi lỗi)
  try { return await go(o, io, deps, tmpDirs) } catch (e) { io.err(`worker-run: lỗi không mong đợi: ${e.stack ?? e.message}`); return 1 } finally {
    for (const d of tmpDirs) try { fs.rmSync(d, { recursive: true, force: true, maxRetries: 3 }) } catch { /* Windows còn giữ file ⇒ bỏ qua */ }
  }
}

async function go(o, io, deps, tmpDirs) {
  const say = (s) => io.err(`worker-run: ${s}`)
  const reg = deps.roles ?? loadRoles()
  const role = reg.roles?.[o.vai]
  if (!role) { say(`không có vai "${o.vai}". Vai có: ${Object.keys(reg.roles ?? {}).join(', ')}.`); return 1 }
  const writes = role.writesCode === true
  const wantReceipt = role.receipt === true
  const need3 = receipt3Roles(reg).has(o.vai)
  let briefText
  try { briefText = fs.readFileSync(path.resolve(o.brief), 'utf8') } catch (e) { say(`không đọc được brief ${o.brief}: ${e.message}`); return 1 }
  if (isSensitiveFile(real(path.resolve(o.brief)))) { say(`KHÔNG GỬI — --brief ${path.basename(o.brief)} là file nhạy cảm (.env, khoá…): nội dung của nó không được đưa vào prompt gửi app nào.`); return 1 }
  const wt = path.resolve(o.wt)
  if (!isDir(wt)) { say(`--wt ${wt} không phải thư mục.`); return 1 }
  // Brief nằm trong --wt mà là dữ liệu riêng (Note/, .mcp.json, glob private của dự án) ⇒ không gửi nội dung đó ra app ngoài.
  const briefRel = path.relative(real(wt), real(path.resolve(o.brief))).replaceAll('\\', '/')
  if (briefRel && !briefRel.startsWith('..') && !path.isAbsolute(briefRel)) {
    let privCfg = null
    try { privCfg = outboundCfg(loadProjectCfg(wt)) } catch {}
    if (!privCfg || isPrivateData(briefRel, privCfg)) { say(`KHÔNG GỬI — --brief ${briefRel} là dữ liệu riêng của dự án (hoặc không đọc được .claude/flow.json): viết brief ra file riêng ngoài phần dữ liệu riêng.`); return 1 }
  }

  let info, scope = null
  try {
    info = inspectWorktree(wt, path.resolve(o.repo ?? process.cwd()), writes)
    if (writes) {
      scope = scopeOf(briefText, wt)
      if (!scope) throw new Refuse('brief của vai viết code thiếu scope= (hoặc plan= + lane=): không có gì để kiểm phạm vi.')
      if (scope.kind === 'lane') { // worktree đang sạch ⇒ audit phải sạch: kiểm trước khi tốn một lượt model rằng plan= và lane= đọc được
        scope = { ...scope, ...freezePlan(scope.plan, tmpDirs, deps.tmpRoot) }
        const t = laneAudit(scope, wt, info.pre)
        if (t.error) throw new Refuse(`không kiểm được phạm vi theo plan=/lane= (${t.error}).`)
      }
    }
  } catch (e) {
    if (e instanceof Refuse) { say(`TỪ CHỐI — ${e.message}`); return 1 }
    throw e
  }

  const steps = (deps.chain ?? chainSteps)(o.vai, { roles: reg, ...deps.chainOpts })
  const candidates = steps.filter((s) => s.bac >= o.bac)
  if (!candidates.length) { say(`vai ${o.vai} không có bậc nào từ ${o.bac} trở đi (có: ${steps.map((s) => s.bac).join(', ')}).`); return 1 }

  const ws = {} // bản sao đã lọc của vai chỉ đọc: dựng một lần, lười (chỉ khi có bậc app ngoài chạy tới), lỗi cũng nhớ để các bậc sau khỏi dựng lại
  const workspace = () => {
    if (!ws.tried) { ws.tried = true; try { ws.dir = buildReadOnlyWorkspace(wt, tmpDirs, deps.tmpRoot, say) } catch (e) { ws.error = e } }
    if (ws.error) throw ws.error
    return ws.dir
  }
  const k = {
    o, io, say, deps, wt, writes, wantReceipt, need3, scope, info, steps, briefText, pre: info.pre, workspace,
    prompt: buildPrompt({ brief: briefText, vai: o.vai, writes, wantReceipt, need3 }),
    exec: deps.exec ?? runReviewer, check: deps.check ?? checkCli, costOpts: deps.costFile ? { file: deps.costFile } : {},
    timeoutMs: Math.round(o.timeout * 1000), env: deps.env ?? process.env,
  }
  // Quét prompt cuối (brief + quy ước) như review-ext tầng 2 trước khi đưa cho bất kỳ app nào; chỉ in tên mẫu + số dòng, không in lại khoá.
  const leaks = scanText(k.prompt)
  if (leaks.length) {
    say(`KHÔNG GỬI — prompt (brief + quy ước) còn thứ nhạy cảm (${leaks.length}): ${leaks.slice(0, 10).map((f) => `dòng ${f.line} (${f.name})`).join('; ')}${leaks.length > 10 ? '; …' : ''}. Xoá/đổi khoá trong brief rồi chạy lại; app ngoài chưa nhận gì.`)
    return 1
  }
  for (const step of candidates) {
    const code = await tryStep(step, k)
    if (code !== null) return code
  }
  say(`mọi bậc từ ${o.bac} đều không chạy được (lý do từng bậc ở các dòng trên).`)
  return 1
}

// Một bậc. -> exit code (kết thúc) hoặc null (bậc này chưa chạy / không dùng được ⇒ sang bậc kế).
async function tryStep(step, k) {
  const { o, io, say, deps, wt, writes, wantReceipt, need3, scope, info, pre } = k
  const tag = `bậc ${step.bac} ${step.host} ${step.line}${step.effort ? `:${step.effort}` : ''}${step.model && step.model !== step.line ? ` (${step.model})` : ''}`
  const nextStep = k.steps.find((s) => s.bac > step.bac)
  const nextHint = nextStep ? `Bậc kế: --bac ${nextStep.bac}.` : 'Hết bậc.'
  // Lượt kế đòi worktree sạch; worker-run không tự xoá việc của worker, chỉ đưa lệnh dọn đúng mốc (kể cả khi worker tự commit).
  const undo = writes ? ` Dọn để chạy lại: git -C "${wt}" reset --hard ${pre} && git -C "${wt}" clean -fd.` : ''
  const t0 = Date.now()
  let tokens = null
  const cost = (result) => appendCost({
    project: info.project, role: o.vai, host: step.host, model: step.model ?? step.line, effort: step.effort ?? null, bac: step.bac,
    tokens, secs: Math.round((Date.now() - t0) / 1000), result,
  }, k.costOpts)

  if (step.runner === 'claude') {
    say(`${tag}: chuyển cho người điều phối.`)
    io.out(claudeLine(step, o.vai))
    // dấu để hook bẻ lái [6xjz] cho Agent của vai này qua êm (không tính là một việc); ghi hỏng ⇒ chỉ cách qua bằng lý do
    if (!cost('chuyen-claude')) say(`${tag}: không ghi được dấu chuyển Claude vào sổ chi phí — khi gọi Agent thêm dòng \`dùng-claude: worker-run exit 4\` vào brief.`)
    return 4
  }
  if (step.runner === 'review-ext') {
    say(`${tag}: Grok chạy qua review-ext.mjs, chuyển cho người điều phối.`)
    const base = briefWord(k.briefText, 'base')
    io.out(`REVIEW-EXT node "${path.join(HERE, 'review-ext.mjs').replaceAll('\\', '/')}" --model grok --wt "${wt}" --out <file.json> --role ${o.vai}${base ? ` --base ${base}` : ''}`)
    return 4
  }
  const skip = (why, result = 'bo-qua') => { say(`${tag}: bỏ qua — ${why}`); cost(result); return null }
  if (step.runner === 'skip') return skip(step.skipReason ?? 'bậc này chưa nối vào worker-run')
  if (!step.ready) return skip(`không chọn được model cho ${step.host}${step.warnings?.[0] ? ` (${step.warnings[0]})` : ''}`)
  if (!RUNNERS[step.runner]) return skip(`chưa có cách chạy cho "${step.runner}"`)
  if (writes && step.runner !== 'codex' && step.runner !== 'droid') return skip(`${step.host} chưa được viết code, chỉ Codex và Factory được viết`)
  if (step.runner === 'agy' && k.prompt.length > AGY_PROMPT_MAX) return skip(`brief quá dài (${k.prompt.length} > ${AGY_PROMPT_MAX} ký tự) để gửi agy qua dòng lệnh`)

  let st
  try { st = await k.check(step.runner) } catch (e) { st = { ready: false, message: `không kiểm được ${step.runner} (${e.message})` } }
  if (!st.ready) return skip(`${st.message}${st.loginCmd ? `. Đăng nhập: ${st.loginCmd}` : ''}${st.installHint ? `. Cài: ${st.installHint}` : ''}`, 'app-chan')
  if (step.runner === 'codex' && step.homes?.length) {
    const file = deps.accounts?.file ?? statePath(deps.accounts?.home)
    if (!order(step.homes, readState(file), Date.now()).live.length) return skip('mọi tài khoản Codex có model này đang hết lượt', 'het-luot')
  }
  for (const w of step.warnings ?? []) say(`! ${w}`)
  let runDir = wt // vai chỉ đọc: thư mục chạy là bản sao đã lọc, không phải --wt thật
  if (!writes) {
    try { runDir = k.workspace() } catch (e) { return skip(`không dựng được bản sao đã lọc để gửi ${step.host} (${e.message}) ⇒ bậc kế`) }
  }

  const state = { dirty: false }
  const c = {
    step, wt: runDir, writes, deps, say, exec: k.exec, state, mode: writes ? 'workspace-write' : 'read-only', timeoutMs: k.timeoutMs,
    bin: (deps.resolveBin ?? resolveBin)(step.runner) ?? step.runner,
    env: { ...reviewerEnv(k.env, KEY_OF[step.runner]), GIT_PAGER: 'cat', PAGER: 'cat' },
    probe: () => (writes ? changedFiles(wt, pre) : []),
  }
  const runner = RUNNERS[step.runner](c)
  say(`${tag}: chạy…`)
  const addTokens = (n) => { if (Number.isFinite(n)) tokens = (tokens ?? 0) + n }
  const end = (code, result, { out = [], err = [] } = {}) => {
    const id = cost(result)
    for (const l of err) say(l)
    for (const l of out) io.out(l)
    io.out(`worker-run: ${tag} · kết quả=${result} · chi-phi=${id ?? 'không ghi được'}`)
    return code
  }

  const first = await runner.start(k.prompt)
  addTokens(first.tokens)
  const failedRun = (x) => x.r.error || x.r.timedOut || x.r.status !== 0

  if (failedRun(first)) {
    const { r } = first
    if (r.error?.code === 'EUNSAFE') return skip(`${r.error.message} (không chạy được lệnh này qua shim)`)
    const files = writes ? c.probe() : []
    if (writes && (state.dirty || files.length)) {
      return end(7, 'lam-do', { err: [`${tag}: lượt chạy DỞ (${r.timedOut ? 'hết giờ' : first.quota ? 'hết lượt' : `lỗi exit ${r.status}`}) khi worktree đã đổi ${files.length} file: ${files.join(', ')}. ` +
        `KHÔNG tự chạy lại bậc/tài khoản khác. Xem \`git -C "${wt}" status\`, nhận tay hoặc dọn rồi chạy lại.${undo} ${nextHint}`] })
    }
    const v = first.quota ? { reason: 'quota', message: `${step.runner} hết lượt` } : classifyFailure(step.runner, { code: r.status, stdout: r.stdout, stderr: r.stderr, timedOut: r.timedOut, error: r.error })
    if (v.reason === 'quota') return skip(`${v.message} ⇒ bậc kế`, 'het-luot')
    if (v.reason === 'not-logged-in' || v.reason === 'not-installed') return skip(`${v.message}${v.loginCmd ? `. Đăng nhập: ${v.loginCmd}` : ''} ⇒ bậc kế`, 'app-chan')
    return end(1, 'loi', { err: [`${tag}: lỗi (${r.timedOut ? 'hết giờ' : r.error ? `${r.error.code}: ${r.error.message}` : `exit ${r.status}`}): ${tailOf(r.stderr, 3)}. ${nextHint}`] })
  }

  // biên nhận: thiếu mục ⇒ hỏi lại MỘT lần
  let rc = wantReceipt ? parseReceipt(first.text, { need3 }) : null
  const incomplete = () => wantReceipt && (rc.return === null || rc.missing.length > 0)
  let receiptText = first.text
  let asked = null
  if (incomplete()) {
    if (!runner.canAsk(first)) {
      say(`${tag}: biên nhận thiếu (${rc.return === null ? 'không có return=' : rc.missing.join(', ')}) và không lấy được thread id để hỏi lại.`)
    } else {
      say(`${tag}: biên nhận thiếu (${rc.return === null ? 'không có return=' : rc.missing.join(', ')}), hỏi lại một lần.`)
      asked = await runner.ask(first, askPrompt(rc, need3))
      addTokens(asked.tokens)
      if (failedRun(asked)) say(`${tag}: lượt hỏi lại lỗi (${asked.r.timedOut ? 'hết giờ' : `exit ${asked.r.status}`}): ${tailOf(asked.r.stderr, 3)}`)
      else { receiptText = asked.text; rc = parseReceipt(receiptText, { need3 }) }
    }
  }

  // (a) phạm vi, trên trạng thái CUỐI của worktree
  let files = []
  if (writes) {
    if (!keepsHistory(wt, pre)) return end(6, 'ngoai-pham-vi', { err: [`${tag}: ${HISTORY_REWRITTEN(pre)}${undo}`] })
    try { files = changedFiles(wt, pre) } catch (e) { return end(1, 'loi', { err: [`${tag}: không đọc được trạng thái worktree (${e.message}); không nhận bài.`] }) }
    const sc = checkScope(scope, files, wt, pre)
    if (sc.error) return end(1, 'loi', { err: [`${tag}: KHÔNG kiểm được phạm vi (${sc.error}); không cho qua. File đã đổi: ${files.join(', ') || '(không)'}.`] })
    if (sc.outside.length) {
      return end(6, 'ngoai-pham-vi', { err: [`${tag}: ${sc.outside.length}/${files.length} file NGOÀI phạm vi, không nhận bài: ${sc.outside.join(', ')}. Worktree giữ nguyên để xem.${undo}`] })
    }
  }
  // (b) biên nhận đủ chưa
  if (incomplete()) {
    return end(5, 'thieu-bien-nhan', { err: [`${tag}: thiếu biên nhận sau khi đã hỏi lại (${rc.return === null ? 'không có return=' : `thiếu ${rc.missing.join(', ')}`}); không nhận bài.${writes && files.length ? ` Worktree đã đổi: ${files.join(', ')}.${undo}` : ''}`] })
  }
  // (c) worker tự báo kẹt
  if (rc && BLOCKED.has(rc.return)) {
    return end(8, rc.return, { out: [receiptBlock(receiptText)], err: [`${tag}: worker báo return=${rc.return}${rc.fields.blocker ? `, blocker: ${rc.fields.blocker}` : ''}.${writes && files.length ? ` Worktree đã đổi: ${files.join(', ')}.${undo}` : ''} Người điều phối leo bậc kế. ${nextHint}`] })
  }
  if (!wantReceipt && !first.text) return end(1, 'loi', { err: [`${tag}: app trả về rỗng, không có kết quả. ${nextHint}`] })
  const product = wantReceipt && writes ? receiptBlock(receiptText) : first.text + (asked && !failedRun(asked) && receiptBlock(receiptText) ? `\n${receiptBlock(receiptText)}` : '')

  // (d) accept (chỉ vai viết), (e) commit
  const notes = []
  if (writes) {
    const cmds = acceptCommands(k.briefText)
    let green = false
    if (!cmds.length) notes.push('accept: brief không có accept= ⇒ chưa kiểm, KHÔNG commit')
    else {
      const a = await runAccept(cmds, wt, { ...reviewerEnv(k.env, 'accept'), GIT_PAGER: 'cat', PAGER: 'cat' }, ACCEPT_TIMEOUT_MS)
      if (!a.ok) return end(8, 'accept-do', { out: [product], err: [`${tag}: accept ${a.summary}. Worktree đã đổi: ${files.join(', ') || '(không)'}.${undo} Người điều phối leo bậc kế. ${nextHint}`] })
      notes.push(`accept xanh ${a.summary}`)
      green = true
      // (d') accept chạy code của worker nên có thể sinh/sửa file (hoặc viết lại lịch sử): kiểm LẠI trên trạng thái sau accept; chỉ path đã duyệt mới được commit
      if (!keepsHistory(wt, pre)) return end(6, 'ngoai-pham-vi', { out: [product], err: [`${tag}: accept xanh nhưng ${HISTORY_REWRITTEN(pre)}${undo}`] })
      try { files = changedFiles(wt, pre) } catch (e) { return end(1, 'loi', { out: [product], err: [`${tag}: không đọc được trạng thái worktree sau accept (${e.message}); không commit.`] }) }
      const sc2 = checkScope(scope, files, wt, pre)
      if (sc2.error) return end(1, 'loi', { out: [product], err: [`${tag}: KHÔNG kiểm được phạm vi sau accept (${sc2.error}); không commit. File đã đổi: ${files.join(', ') || '(không)'}.`] })
      if (sc2.outside.length) {
        return end(6, 'ngoai-pham-vi', { out: [product], err: [`${tag}: accept xanh nhưng sau accept ${sc2.outside.length}/${files.length} file NGOÀI phạm vi (accept sinh ra hoặc sửa), không commit, không nhận bài: ${sc2.outside.join(', ')}. Worktree giữ nguyên để xem.${undo}`] })
      }
    }
    if (green && files.length > 0) {
      const outcome = (briefValues(k.briefText, 'outcome')[0] ?? '').replace(/\s+/g, ' ').slice(0, 100)
      try { notes.push(`commit ${commitPaths(wt, files, `${o.vai}: ${outcome || 'worker-run'}\n\nworker-run bậc ${step.bac}: ${step.host} ${step.model ?? step.line}${step.effort ? ` (${step.effort})` : ''}`)}`) } catch (e) {
        return end(1, 'loi', { out: [product], err: [`${tag}: accept xanh nhưng commit lỗi (${e.message}); file đã đổi còn nguyên trong worktree: ${files.join(', ')}.`] })
      }
    } else if (green) notes.push('worker không đổi file nào ⇒ không có gì để commit')
  }
  return end(0, rc?.return ?? 'done', { out: [product, ...(writes ? [`worker-run: phạm vi sạch (${files.length} file) · ${notes.join(' · ')}`] : [])] })
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = await run(process.argv.slice(2))
}

// Test cho flow-check (máy kiểm theo stack): node --test hooks/flow-check.test.mjs
// Hai tầng (PLAN làn G):
//   1) Logic chạy: dự án mẫu tạm + checker GIẢ + exec/which giả (và vài lần chạy `node` thật cho timeout, cwd, CLI).
//   2) Đối chiếu trên kit/checkers.json THẬT: mỗi stack có đủ checker bắt buộc theo AC-11/43 — thiếu là đỏ.
// Luật SAST (ast-grep): máy có ast-grep/sg ⇒ chạy thật từng luật trên fixture đỏ/xanh; không có ⇒ kiểm cú pháp YAML (lite) + fixture tồn tại.
import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { INTERNALS, KIT_DIR, OPENAPI_FILES, PLANNERS, appPort, changedFiles, exitCode, findTool, formatReport, loadCheckers, main, mv3Problems, playwrightReport, resolveBase, runChecks, validateCheckers } from './flow-check.mjs'
import { ssrFramework } from './lib/app-safety.mjs'
import { gen, init, newGoArchViolations } from './lib/arch.mjs'
import { STACKS, detect, matches, roots } from './lib/stack.mjs'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const SCRIPT = path.join(HERE, 'flow-check.mjs')
const IS_WIN = process.platform === 'win32'
// Tắt bảo trì tự động của git (Mac: commit tách `git maintenance run --auto --detach` chạy nền ⇒ dọn thư mục tạm gặp ENOTEMPTY); xem flow-dispatch.test.mjs.
Object.assign(process.env, { GIT_CONFIG_COUNT: '2', GIT_CONFIG_KEY_0: 'maintenance.auto', GIT_CONFIG_VALUE_0: 'false', GIT_CONFIG_KEY_1: 'gc.auto', GIT_CONFIG_VALUE_1: '0' })

const tmpDirs = []
// Thư mục tạm có dấu cách + tiếng Việt: bắt lỗi quote đường dẫn.
function project(files = {}, prefix = 'flow check dự án ') {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), prefix))
  tmpDirs.push(d)
  for (const [rel, content] of Object.entries(files)) {
    const f = path.join(d, ...rel.split('/'))
    fs.mkdirSync(path.dirname(f), { recursive: true })
    fs.writeFileSync(f, typeof content === 'string' ? content : JSON.stringify(content))
  }
  return d
}
// Xoá cây thư mục bằng unlink/rmdir từng cái: rmSync của Node trên Windows lặng lẽ KHÔNG xoá đường dẫn có chữ có dấu (như thư mục "dự án" ở trên) và không báo lỗi,
// làm %TEMP% đầy rác; file của .git là chỉ-đọc nên bỏ cờ chỉ-đọc trước.
function rmTree(p) {
  let st
  try { st = fs.lstatSync(p) } catch { return }
  if (st.isDirectory()) {
    for (const n of fs.readdirSync(p)) rmTree(path.join(p, n))
    try { fs.rmdirSync(p) } catch { /* còn tiến trình giữ thư mục thì thôi */ }
  } else {
    try { fs.chmodSync(p, 0o666) } catch { /* không đổi được quyền thì cứ thử xoá */ }
    try { fs.unlinkSync(p) } catch { /* như trên */ }
  }
}
after(() => { for (const d of tmpDirs) rmTree(d) })

// Khoá giả dựng lúc chạy (không nằm nguyên văn trong file test để cổng quét secret không báo nhầm).
const FAKE_SECRET = ['sk', 'live', 'A1b2C3d4E5f6G7h8I9j0K1l2'].join('_')

const OK = { code: 0, stdout: '', stderr: '', timedOut: false, error: null }
const mk = (o = {}) => ({ id: 't', stack: 'web', title: 'Kiểm thử', cmd: 'faketool', args: ['ok'], hint: 'Sửa theo dòng báo.', required: true, install: 'npm i -D faketool', ...o })
const whichAll = (name) => `/fake/bin/${name}`
const whichNone = () => null
const bareCmd = (n) => n

// --- stack.mjs ---------------------------------------------------------------------------------------------------------------------

test('stack.detect: nhận web / go / wails / extension theo file đánh dấu, thứ tự cố định, thư mục trống ⇒ []', () => {
  assert.deepEqual(STACKS, ['web', 'extension', 'go', 'wails'])
  assert.deepEqual(detect(project()), [])
  assert.deepEqual(detect(project({ 'package.json': '{}' })), ['web'])
  assert.deepEqual(detect(project({ 'go.mod': 'module x\n' })), ['go'])
  assert.deepEqual(detect(project({ 'go.mod': 'module x\n', 'wails.json': '{}' })), ['go', 'wails'])
  assert.deepEqual(detect(project({ 'go.mod': 'module x\nrequire github.com/wailsapp/wails/v3 v3.0.0\n' })), ['go', 'wails'], 'Wails v3 không có wails.json: nhận qua go.mod')
  assert.deepEqual(detect(project({ 'manifest.json': { manifest_version: 3, name: 'x' } })), ['extension'])
  assert.deepEqual(detect(project({ 'package.json': '{}', 'public/manifest.json': { manifest_version: 3 } })), ['web', 'extension'])
  assert.deepEqual(detect(project({ 'manifest.json': { name: 'không phải extension' } })), [], 'manifest.json không có manifest_version ⇒ không phải extension')
  assert.deepEqual(detect(project({ 'package.json': '{"devDependencies":{"wxt":"1"}}' })), ['web', 'extension'], 'WXT/Plasmo ⇒ extension dù chưa build manifest')
})

test('stack.roots: Wails có frontend/package.json ⇒ web chạy ở frontend; extension chạy ở thư mục chứa manifest', () => {
  const w = project({ 'go.mod': 'module x\n', 'wails.json': '{}', 'frontend/package.json': '{}' })
  assert.deepEqual(detect(w), ['web', 'go', 'wails'])
  const r = roots(w)
  assert.equal(r.web, path.join(w, 'frontend'))
  assert.equal(r.go, w)
  const e = project({ 'package.json': '{}', 'public/manifest.json': { manifest_version: 3 } })
  assert.equal(roots(e).extension, path.join(e, 'public'))
  assert.equal(roots(e).web, e)
})

test('stack.matches: files (có *), deps, pkgKeys, grep, not/any/all; khoá lạ ⇒ ném lỗi (gõ sai cấu hình không được lặng lẽ thành "áp dụng")', () => {
  const d = project({
    'package.json': { devDependencies: { eslint: '9' }, eslintConfig: {} },
    'eslint.config.mjs': 'export default []',
    'tsconfig.json': '{ // chú thích\n "references": [{"path":"./a"}] }',
  })
  assert.equal(matches(undefined, d), true)
  assert.equal(matches({ files: ['tsconfig.json'] }, d), true)
  assert.equal(matches({ files: ['eslint.config.*'] }, d), true)
  assert.equal(matches({ files: ['.eslintrc*', 'biome.json'] }, d), false)
  assert.equal(matches({ deps: ['eslint'] }, d), true)
  assert.equal(matches({ deps: ['biome'] }, d), false)
  assert.equal(matches({ pkgKeys: ['eslintConfig'] }, d), true)
  assert.equal(matches({ grep: { file: 'tsconfig.json', re: '"references"\\s*:' } }, d), true)
  assert.equal(matches({ grep: { file: 'khong-co.json', re: 'x' } }, d), false)
  assert.equal(matches({ not: { files: ['biome.json'] } }, d), true)
  assert.equal(matches({ any: [{ files: ['biome.json'] }, { deps: ['eslint'] }] }, d), true)
  assert.equal(matches({ all: [{ files: ['tsconfig.json'] }, { files: ['biome.json'] }] }, d), false)
  assert.equal(matches({ files: ['tsconfig.json'], deps: ['eslint'] }, d), true, 'nhiều khoá trong cùng object = VÀ')
  assert.throws(() => matches({ fils: ['x'] }, d), /fils/)
})

// --- validateCheckers ----------------------------------------------------------------------------------------------------------------

test('validateCheckers: bắt cấu hình sai (id trùng, thiếu lời dặn, stack lạ, args không phải mảng, detect lạ, regex hỏng…)', () => {
  const good = { checkers: [mk({ id: 'a' }), mk({ id: 'b', cmd: undefined, internal: 'secret-scan-build', args: undefined, install: undefined })] }
  assert.deepEqual(validateCheckers(good), [])
  const bad = (o, re) => assert.match(validateCheckers({ checkers: [mk(o)] }).join('\n'), re)
  bad({ id: 'Sai Id' }, /id/)
  bad({ stack: 'rust' }, /stack/)
  bad({ hint: '' }, /hint/)
  bad({ title: undefined }, /title/)
  bad({ required: 'yes' }, /required/)
  bad({ args: 'x' }, /args/)
  bad({ cmd: undefined }, /cmd|internal/)
  bad({ install: undefined }, /install/)
  bad({ detect: { fils: ['x'] } }, /detect/)
  bad({ passOn: { exit: [] } }, /passOn/)
  bad({ passOn: { match: '(' } }, /passOn/)
  bad({ timeoutMs: -1 }, /timeoutMs/)
  assert.match(validateCheckers({ checkers: [mk({ id: 'x' }), mk({ id: 'x' })] }).join('\n'), /trùng/)
  assert.match(validateCheckers({}).join('\n'), /checkers/)
})

// --- findTool ------------------------------------------------------------------------------------------------------------------------

test('findTool: node_modules/.bin của dự án (kể cả thư mục cha) thắng PATH; không thấy ⇒ null; đường dẫn tuyệt đối dùng thẳng', () => {
  const ext = IS_WIN ? '.cmd' : ''
  const d = project({ [`node_modules/.bin/mytool${ext}`]: '@echo off\r\n', 'sub/src/.keep': '' })
  if (!IS_WIN) fs.chmodSync(path.join(d, 'node_modules', '.bin', 'mytool'), 0o755)
  const env = { ...process.env }
  assert.equal(findTool('mytool', { cwd: d, env }), path.join(d, 'node_modules', '.bin', `mytool${ext}`))
  assert.equal(findTool('mytool', { cwd: path.join(d, 'sub', 'src'), env }), path.join(d, 'node_modules', '.bin', `mytool${ext}`), 'đi ngược lên thư mục cha như npm')
  assert.equal(findTool('khong-co-cong-cu-nay-xyz', { cwd: d, env }), null)
  assert.equal(findTool(process.execPath, { cwd: d, env }), process.execPath)
  assert.ok(findTool('node', { cwd: d, env }), 'node có trên PATH của chính test')
})

test('findTool: PATH thiếu thì thử thư mục cài quen thuộc (~/go/bin của `go install`, GOBIN, ~/.cargo/bin); PATH vẫn đứng trước', () => {
  const ext = IS_WIN ? '.exe' : ''
  const home = project({ [`go/bin/gotool-xyz${ext}`]: 'x', [`.cargo/bin/cargotool-xyz${ext}`]: 'x' })
  const gobin = project({ [`gobintool-xyz${ext}`]: 'x' })
  const onPath = project({ [`gotool-xyz${ext}`]: 'x' })
  if (!IS_WIN) for (const f of [path.join(home, 'go', 'bin', 'gotool-xyz'), path.join(home, '.cargo', 'bin', 'cargotool-xyz'), path.join(gobin, 'gobintool-xyz'), path.join(onPath, 'gotool-xyz')]) fs.chmodSync(f, 0o755)
  const cwd = project()
  const env = { PATH: '', PATHEXT: '.EXE', GOBIN: gobin }
  assert.equal(findTool('gotool-xyz', { cwd, env, home }), path.join(home, 'go', 'bin', `gotool-xyz${ext}`))
  assert.equal(findTool('cargotool-xyz', { cwd, env, home }), path.join(home, '.cargo', 'bin', `cargotool-xyz${ext}`))
  assert.equal(findTool('gobintool-xyz', { cwd, env, home }), path.join(gobin, `gobintool-xyz${ext}`))
  assert.equal(findTool('gotool-xyz', { cwd, env: { ...env, PATH: onPath }, home }), path.join(onPath, `gotool-xyz${ext}`), 'PATH đứng trước thư mục quen thuộc')
  assert.equal(findTool('khong-co-xyz', { cwd, env, home }), null)
})

test('findTool win32 (PATH giả): chỉ nhận .exe/.com/.cmd/.bat theo PATHEXT, bỏ file sh không đuôi của npm', () => {
  const files = new Set(['C:\\p\\tsc', 'C:\\p\\tsc.cmd', 'C:\\p\\go.exe'])
  const ctx = { cwd: 'C:\\proj', platform: 'win32', env: { Path: 'C:\\p', PATHEXT: '.COM;.EXE;.BAT;.CMD' }, exists: (f) => files.has(f) }
  assert.equal(findTool('tsc', ctx), 'C:\\p\\tsc.cmd')
  assert.equal(findTool('go', ctx), 'C:\\p\\go.exe')
  files.delete('C:\\p\\tsc.cmd')
  assert.equal(findTool('tsc', ctx), null)
})

// --- runChecks: logic với checker giả --------------------------------------------------------------------------------------------------

test('trạng thái: pass / fail / missing(bắt buộc) / missing(tuỳ chọn) / skip; stack không có mặt thì không liệt kê; exit theo luật', async () => {
  const dir = project({ 'package.json': '{}' })
  const checkers = [
    mk({ id: 'ok' }),
    mk({ id: 'bad', args: ['bad'], hint: 'Sửa lỗi kiểu.' }),
    mk({ id: 'nocli', cmd: 'ghost', install: 'npm i -D ghost' }),
    mk({ id: 'opt', cmd: 'ghost2', required: false, install: 'npm i -D ghost2' }),
    mk({ id: 'cond', detect: { files: ['tsconfig.json'] }, skipWhy: 'dự án không có tsconfig.json' }),
    mk({ id: 'gocheck', stack: 'go' }),
    mk({ id: 'every', stack: 'all' }),
  ]
  const which = (n) => (n.startsWith('ghost') ? null : `/fake/${n}`)
  const exec = async (file, args) => ({ ...OK, code: args[0] === 'bad' ? 1 : 0, stdout: args[0] === 'bad' ? 'src/a.ts(3,1): error TS2322: Type string is not assignable\n' : '' })
  const rep = await runChecks({ dir, checkers, which, exec })
  const by = Object.fromEntries(rep.results.map((r) => [r.id, r]))
  assert.deepEqual(rep.stacks, ['web'])
  assert.deepEqual(rep.results.map((r) => r.id), ['ok', 'bad', 'nocli', 'opt', 'cond', 'every'], 'giữ thứ tự khai báo; checker go không có mặt')
  assert.equal(by.ok.status, 'pass')
  assert.equal(by.bad.status, 'fail')
  assert.match(by.bad.fix, /Sửa lỗi kiểu/)
  assert.ok(by.bad.detail.some((l) => /TS2322/.test(l)), 'chép vài dòng báo lỗi của công cụ')
  assert.equal(by.nocli.status, 'missing')
  assert.match(by.nocli.fix, /npm i -D ghost/, 'thiếu công cụ ⇒ kèm lệnh cài, không cài ngầm')
  assert.equal(by.opt.status, 'missing')
  assert.equal(by.opt.required, false)
  assert.equal(by.cond.status, 'skip')
  assert.match(by.cond.message, /tsconfig/)
  assert.equal(by.every.status, 'pass')
  assert.deepEqual(rep.summary, { pass: 2, fail: 1, missing: 2, skip: 1, missingRequired: 1 })
  assert.equal(rep.ok, false)
  assert.equal(exitCode(rep), 1)
})

test('lệnh cài theo máy: install {win32, posix, darwin} ⇒ Mac dùng darwin, Windows/Linux giữ như cũ; osv-scanner thật dùng brew trên Mac', async () => {
  const dir = project({ 'package.json': '{}' })
  const fixOf = async (checker, platform) => (await runChecks({ dir, checkers: [checker], platform, which: () => null })).results[0].fix
  const c = mk({ id: 'x', install: { win32: 'win-cmd', posix: 'posix-cmd', darwin: 'mac-cmd' } })
  assert.match(await fixOf(c, 'darwin'), /mac-cmd/)
  assert.match(await fixOf(c, 'win32'), /win-cmd/)
  assert.match(await fixOf(c, 'linux'), /posix-cmd/)
  assert.match(await fixOf(mk({ id: 'y', install: { win32: 'win-cmd', posix: 'posix-cmd' } }), 'darwin'), /posix-cmd/, 'không có darwin ⇒ rơi về posix')
  const osv = REAL.checkers.find((x) => x.id === 'osv-scanner')
  assert.match(await fixOf(osv, 'darwin'), /brew install osv-scanner/)
  assert.match(await fixOf(osv, 'win32'), /go install github\.com\/google\/osv-scanner/)
  assert.match(await fixOf(osv, 'linux'), /go install github\.com\/google\/osv-scanner/)
})

test('exit: chỉ thiếu công cụ KHÔNG bắt buộc ⇒ 0 (vẫn báo THIẾU, không tính đạt); thiếu công cụ bắt buộc ⇒ 1; không có gì để kiểm ⇒ 0', async () => {
  const dir = project({ 'package.json': '{}' })
  const exec = async () => OK
  const onlyOpt = await runChecks({ dir, checkers: [mk({ id: 'a' }), mk({ id: 'o', cmd: 'ghost', required: false })], which: (n) => (n === 'ghost' ? null : '/f'), exec })
  assert.equal(exitCode(onlyOpt), 0)
  assert.equal(onlyOpt.summary.pass, 1, 'missing không được cộng vào pass')
  assert.equal(onlyOpt.summary.missing, 1)
  const reqMiss = await runChecks({ dir, checkers: [mk({ id: 'a', cmd: 'ghost' })], which: whichNone, exec })
  assert.equal(exitCode(reqMiss), 1)
  const empty = await runChecks({ dir: project(), checkers: [mk({ id: 'a' })], which: whichAll, exec })
  assert.equal(exitCode(empty), 0)
  assert.deepEqual(empty.results, [])
})

test('passOn: mã thoát cho phép + chuỗi bắt buộc trong output (wails doctor: exit 0 mà thiếu dòng SUCCESS vẫn là không đạt)', async () => {
  const dir = project({ 'package.json': '{}' })
  const c = mk({ id: 'w', passOn: { exit: [0, 3], match: 'ready for Wails' } })
  const run = (res) => runChecks({ dir, checkers: [c], which: whichAll, exec: async () => ({ ...OK, ...res }) }).then((r) => r.results[0])
  assert.equal((await run({ code: 0, stdout: 'SUCCESS Your system is ready for Wails development!' })).status, 'pass')
  assert.equal((await run({ code: 3, stdout: 'ready for Wails' })).status, 'pass', 'mã 3 nằm trong danh sách cho phép')
  assert.equal((await run({ code: 0, stdout: 'ERROR 2 dependencies missing' })).status, 'fail', 'thiếu chuỗi bắt buộc')
  assert.equal((await run({ code: 1, stdout: 'ready for Wails' })).status, 'fail', 'mã thoát lạ')
})

test('lỗi chạy: ENOENT ⇒ missing; quá giờ ⇒ fail ghi rõ; lỗi khác ⇒ fail (không bao giờ pass im lặng)', async () => {
  const dir = project({ 'package.json': '{}' })
  const run = (res) => runChecks({ dir, checkers: [mk()], which: whichAll, exec: async () => ({ ...OK, ...res }) }).then((r) => r.results[0])
  assert.equal((await run({ code: null, error: { code: 'ENOENT', message: 'x' } })).status, 'missing')
  const t = await run({ code: null, timedOut: true })
  assert.equal(t.status, 'fail')
  assert.match(t.message, /quá|giờ|thời gian/i)
  const u = await run({ code: null, error: { code: 'EUNSAFE', message: 'đối số không an toàn' } })
  assert.equal(u.status, 'fail')
  assert.match(u.message, /đối số không an toàn/)
})

test('requires.pkgs: thiếu gói trong package.json ⇒ missing + lệnh cài của requires (công cụ có nhưng gói bổ trợ chưa có)', async () => {
  const c = mk({ id: 'axe', cmd: 'playwright', requires: { pkgs: ['@axe-core/playwright'], install: 'npm i -D @axe-core/playwright' } })
  const without = await runChecks({ dir: project({ 'package.json': { devDependencies: { '@playwright/test': '1' } } }), checkers: [c], which: whichAll, exec: async () => OK })
  assert.equal(without.results[0].status, 'missing')
  assert.match(without.results[0].fix, /@axe-core\/playwright/)
  const withPkg = await runChecks({ dir: project({ 'package.json': { devDependencies: { '@axe-core/playwright': '4' } } }), checkers: [c], which: whichAll, exec: async () => OK })
  assert.equal(withPkg.results[0].status, 'pass')
})

test('lời dặn: output của công cụ chứa khoá bí mật ⇒ không bao giờ in lại (detail thay bằng thông báo), kể cả trong JSON', async () => {
  const dir = project({ 'package.json': '{}' })
  const exec = async () => ({ ...OK, code: 1, stdout: `Error: bad config key=${FAKE_SECRET}\nline2\n` })
  const rep = await runChecks({ dir, checkers: [mk()], which: whichAll, exec })
  assert.equal(rep.results[0].status, 'fail')
  assert.ok(!JSON.stringify(rep).includes(FAKE_SECRET))
  assert.ok(!formatReport(rep).includes(FAKE_SECRET))
  assert.match(rep.results[0].detail.join('\n'), /khoá|bí mật/)
})

test('detail: bỏ mã màu ANSI, tối đa vài dòng + "còn N dòng nữa"; dòng quá dài bị cắt', async () => {
  const dir = project({ 'package.json': '{}' })
  const lines = Array.from({ length: 40 }, (_, i) => `\u001b[31mlỗi ${i}\u001b[0m ${'x'.repeat(i === 0 ? 900 : 5)}`)
  const rep = await runChecks({ dir, checkers: [mk()], which: whichAll, exec: async () => ({ ...OK, code: 1, stdout: lines.join('\n') }) })
  const d = rep.results[0].detail
  assert.ok(d.length <= 12, `detail dài ${d.length}`)
  assert.ok(!d.join('').includes('\u001b['))
  assert.ok(d.every((l) => l.length <= 240))
  assert.match(d.at(-1), /còn \d+ dòng/)
})

test('detail: bỏ cả liên kết bấm được OSC 8 (squawk in URL kèm theo dù đã đặt NO_COLOR)', async () => {
  const dir = project({ 'package.json': '{}' })
  const osc = 'warning[\u001b]8;;https://squawkhq.example/docs/rule\u001b\\prefer-robust\u001b]8;;\u001b\\]: thiếu IF NOT EXISTS\u0007x'
  const rep = await runChecks({ dir, checkers: [mk()], which: whichAll, exec: async () => ({ ...OK, code: 1, stdout: osc }) })
  const text = rep.results[0].detail.join('\n')
  assert.match(text, /warning\[prefer-robust\]: thiếu IF NOT EXISTS/)
  assert.ok(!text.includes('https://') && !text.includes('\u001b'), text)
})

test('detail: dòng quá dài mà có "Cách sửa: …" ⇒ giữ nguyên phần lời dặn (cắt phần đầu thay vì cắt mất lời dặn); vị trí lỗi vẫn còn', async () => {
  const dir = project({ 'package.json': '{}' })
  const advice = 'Cách sửa: Khai báo interface ngay trong domain, cài đặt nó trong store, rồi truyền vào qua tham số của service.'
  const line = `internal/billing/domain/x.go:3:2: import '${'example.com/app/internal/billing/store/'.repeat(4)}' is not allowed from list 'arch-go-1': domain là lõi nghiệp vụ, không được biết cách lưu trữ. ${advice} (depguard)`
  assert.ok(line.indexOf('Cách sửa:') > 200, 'dòng mẫu phải dài hơn trần để thử')
  const rep = await runChecks({ dir, checkers: [mk()], which: whichAll, exec: async () => ({ ...OK, code: 1, stdout: line }) })
  const text = rep.results[0].detail.join('\n')
  assert.ok(text.includes(advice), text)
  assert.ok(text.includes('internal/billing/domain/x.go:3:2'), text)
  assert.ok(rep.results[0].detail[0].length <= 700, `dòng quá dài: ${rep.results[0].detail[0].length}`)
})

test('{kit} trong args được thay bằng đường dẫn thư mục kit (dấu / kể cả Windows ⇒ qua được bộ lọc đối số của .cmd)', async () => {
  const dir = project({ 'package.json': '{}' })
  let seen
  const exec = async (file, args) => { seen = args; return OK }
  await runChecks({ dir, checkers: [mk({ args: ['--config', '{kit}/rules/sgconfig.yml', '.'] })], which: whichAll, exec })
  assert.equal(seen[0], '--config')
  assert.ok(!seen[1].includes('\\'), seen[1])
  assert.ok(!seen[1].includes('{kit}'))
  assert.ok(fs.existsSync(seen[1]), `không thấy ${seen[1]}`)
  assert.equal(seen[2], '.')
})

test('identify: ứng viên thứ hai (vd `sg`) chỉ dùng khi --version nhận ra đúng công cụ (tránh nhầm với `sg` của hệ điều hành)', async () => {
  const dir = project({ 'package.json': '{}' })
  const c = mk({ cmd: ['ast-grep', 'sg'], identify: 'ast-grep', args: ['scan'] })
  const which = (n) => (n === 'sg' ? '/usr/bin/sg' : null)
  const calls = []
  const wrong = await runChecks({ dir, checkers: [c], which, exec: async (f, a) => { calls.push([f, a]); return { ...OK, stdout: 'sg: usage: sg group' } } })
  assert.equal(wrong.results[0].status, 'missing', '`sg` của hệ điều hành không phải ast-grep')
  assert.deepEqual(calls[0][1], ['--version'])
  const right = await runChecks({ dir, checkers: [c], which, exec: async (f, a) => ({ ...OK, stdout: a[0] === '--version' ? 'ast-grep 0.40.0' : 'quét xong' }) })
  assert.equal(right.results[0].status, 'pass')
})

// --- runChecks: chạy tiến trình thật --------------------------------------------------------------------------------------------------

test('chạy `node` thật: thư mục chạy đúng root từng stack (Wails: web ở frontend/, go ở gốc) kể cả khi chạy song song; quá giờ bị diệt', async () => {
  const dir = project({ 'go.mod': 'module x\n', 'wails.json': '{}', 'frontend/package.json': '{}' })
  const pwd = ['-e', 'console.log(process.cwd())']
  const checkers = [
    { id: 'w', stack: 'web', title: 'W', cmd: 'node', args: pwd, hint: 'h', required: true, install: 'x', passOn: { exit: [0], match: 'frontend\\s*$' } },
    { id: 'g', stack: 'go', title: 'G', cmd: 'node', args: pwd, hint: 'h', required: true, install: 'x', passOn: { exit: [0], match: '^(?!.*frontend)' } },
    { id: 'slow', stack: 'wails', title: 'S', cmd: 'node', args: ['-e', 'setTimeout(()=>{},30000)'], hint: 'h', required: true, install: 'x', timeoutMs: 400 },
  ]
  const t0 = Date.now()
  const rep = await runChecks({ dir, checkers })
  const by = Object.fromEntries(rep.results.map((r) => [r.id, r]))
  assert.equal(by.w.status, 'pass', JSON.stringify(by.w))
  assert.equal(by.g.status, 'pass', JSON.stringify(by.g))
  assert.equal(by.slow.status, 'fail')
  assert.match(by.slow.message, /quá|thời gian|giờ/i)
  assert.ok(Date.now() - t0 < 15000, 'timeout phải diệt tiến trình, không chờ hết 30 giây')
})

test('shim trong node_modules/.bin chạy thật (Windows .cmd qua cmd.exe, POSIX script): lấy stdout/stderr/mã thoát, đúng cwd, đối số lạ bị từ chối', async () => {
  const win = IS_WIN
  const dir = project({
    'package.json': '{}',
    [`node_modules/.bin/shimtool${win ? '.cmd' : ''}`]: win
      ? '@echo off\r\necho shim-ok %1 %CD%\r\nif "%1"=="bad" (echo shim-loi 1>&2 & exit /b 3)\r\nexit /b 0\r\n'
      : '#!/bin/sh\necho "shim-ok $1 $PWD"\n[ "$1" = bad ] && { echo shim-loi >&2; exit 3; }\nexit 0\n',
  })
  if (!win) fs.chmodSync(path.join(dir, 'node_modules', '.bin', 'shimtool'), 0o755)
  const c = (id, args) => ({ id, stack: 'web', title: id, cmd: 'shimtool', args, hint: 'Sửa đi.', required: true, install: 'npm i -D shimtool' })
  const rep = await runChecks({ dir, checkers: [{ ...c('okk', ['ok']), passOn: { exit: [0], match: 'shim-ok ok' } }, c('bad', ['bad']), c('unsafe', ['a&b'])] })
  const by = Object.fromEntries(rep.results.map((r) => [r.id, r]))
  assert.equal(by.okk.status, 'pass', JSON.stringify(by.okk))
  assert.equal(by.bad.status, 'fail')
  assert.match(by.bad.message, /mã thoát 3/)
  assert.ok(by.bad.detail.some((l) => l.includes('shim-loi')), 'chép cả stderr')
  if (win) {
    assert.equal(by.unsafe.status, 'fail', 'đối số có & không được chuyển cho cmd.exe')
    assert.match(by.unsafe.message, /không an toàn/)
    assert.match(by.unsafe.fix, /\.exe|dấu cách/)
  }
})

test('runChecks không đổi thư mục làm việc của tiến trình gọi', async () => {
  const before = process.cwd()
  await runChecks({ dir: project({ 'package.json': '{}' }), checkers: [mk()], which: whichAll, exec: async () => OK })
  const dir = project({ 'package.json': '{}' })
  await runChecks({ dir, checkers: [{ id: 'n', stack: 'web', title: 'N', cmd: 'node', args: ['-e', '0'], hint: 'h', required: true, install: 'x' }] })
  assert.equal(process.cwd(), before)
})

// --- checker nội bộ ----------------------------------------------------------------------------------------------------------------------

test('secret-scan-build: có khoá trong dist/ ⇒ fail, không in lại khoá; build sạch ⇒ pass; chưa có thư mục build ⇒ missing + dặn build', async () => {
  const c = [{ id: 'secret-build', stack: 'web', title: 'Quét bản build', internal: 'secret-scan-build', hint: 'Xoá khoá khỏi code client.', required: true }]
  const dirty = project({ 'package.json': '{}', 'dist/assets/app.js': `const k="${FAKE_SECRET}";`, 'src/main.ts': `const unused="${FAKE_SECRET}"` })
  const r1 = (await runChecks({ dir: dirty, checkers: c })).results[0]
  assert.equal(r1.status, 'fail')
  assert.ok(r1.detail.some((l) => l.includes('dist/assets/app.js')))
  assert.ok(!r1.detail.some((l) => l.includes('src/main.ts')), 'chỉ quét thư mục build, không quét src/')
  assert.ok(!JSON.stringify(r1).includes(FAKE_SECRET))
  const clean = project({ 'package.json': '{}', 'dist/assets/app.js': 'console.log(1)' })
  assert.equal((await runChecks({ dir: clean, checkers: c })).results[0].status, 'pass')
  const none = project({ 'package.json': '{}', 'src/a.ts': 'x' })
  const r3 = (await runChecks({ dir: none, checkers: c })).results[0]
  assert.equal(r3.status, 'missing', 'chưa build thì chưa kiểm được ⇒ không tính đạt')
  assert.match(r3.fix, /build/i)
  const nested = project({ 'go.mod': 'module x\n', 'wails.json': '{}', 'frontend/package.json': '{}', 'frontend/dist/a.js': `x="${FAKE_SECRET}"` })
  assert.equal((await runChecks({ dir: nested, checkers: c })).results[0].status, 'fail', 'Wails: frontend/dist cũng được quét')
})

test('secret-scan-build: chỉ có file chưa quét được ⇒ vẫn fail nhưng nói "chưa thấy khoá", không dặn đổi khoá; lẫn khoá thật ⇒ báo khoá trước', async () => {
  const c = [{ id: 'secret-build', stack: 'web', title: 'Quét bản build', internal: 'secret-scan-build', hint: 'Xoá khoá khỏi code client.', required: true }]
  const dir = project({ 'package.json': '{}', 'dist/a-lon.json': 'a'.repeat(9000), 'dist/index.html': '<p>ok</p>' })
  fs.truncateSync(path.join(dir, 'dist/a-lon.json'), 101 * 1024 * 1024) // file thưa: đầu là chữ, vượt trần 100 MB
  const only = (await runChecks({ dir, checkers: c })).results[0]
  assert.equal(only.status, 'fail', 'chưa quét được không bao giờ là đạt')
  assert.equal(only.unscanned, true)
  assert.match(only.message, /chưa thấy khoá nào.*1 chỗ chưa quét được/)
  assert.deepEqual(only.detail, ['dist/a-lon.json quá lớn, chưa quét'])
  assert.match(only.fix, /Không cần đổi khoá/)
  assert.doesNotMatch(only.fix, /Xoá khoá/)
  for (let i = 0; i < 12; i++) fs.writeFileSync(path.join(dir, `dist/z${i}.js`), `const k="${FAKE_SECRET}"`)
  const mixed = (await runChecks({ dir, checkers: c })).results[0]
  assert.equal(mixed.status, 'fail')
  assert.equal(mixed.unscanned, undefined)
  assert.equal(mixed.fix, 'Xoá khoá khỏi code client.')
  assert.ok(mixed.detail.length > 1 && mixed.detail.every((l) => /^dist\/z\d+\.js:1 stripe/.test(l)), JSON.stringify(mixed.detail))
})

test('mv3Problems: manifest_version != 3, quyền quá rộng/nhạy cảm, unsafe-eval, mã từ xa trong CSP', () => {
  const good = { manifest_version: 3, name: 'x', permissions: ['storage', 'activeTab'], host_permissions: ['https://api.example.com/*'], content_security_policy: { extension_pages: "script-src 'self'; object-src 'self'" } }
  assert.deepEqual(mv3Problems(good), [])
  const text = mv3Problems({
    manifest_version: 2,
    permissions: ['<all_urls>', 'debugger', 'storage'],
    host_permissions: ['*://*/*'],
    content_security_policy: { extension_pages: "script-src 'self' 'unsafe-eval' https://cdn.example.com; object-src 'self'" },
  }).join('\n')
  assert.match(text, /manifest_version/)
  assert.match(text, /<all_urls>/)
  assert.match(text, /\*:\/\/\*\/\*/)
  assert.match(text, /debugger/)
  assert.match(text, /unsafe-eval/)
  assert.match(text, /cdn\.example\.com|từ xa/)
  assert.match(mv3Problems({ manifest_version: 3, content_security_policy: "script-src 'self' 'unsafe-eval'" }).join('\n'), /unsafe-eval/, 'CSP dạng chuỗi (MV2) cũng bị xét')
})

test('mv3-manifest (chạy thật): manifest tốt + không có mã từ xa ⇒ pass; <script src=https> hoặc importScripts(https) ⇒ fail; không có manifest ⇒ missing', async () => {
  const c = [{ id: 'mv3-manifest', stack: 'extension', title: 'MV3', internal: 'mv3-manifest', hint: 'Sửa manifest.', required: true }]
  const manifest = { manifest_version: 3, name: 'x', version: '1', permissions: ['storage'] }
  const ok = project({ 'manifest.json': manifest, 'popup.html': '<script src="popup.js"></script>', 'popup.js': 'console.log(1)' })
  assert.equal((await runChecks({ dir: ok, checkers: c })).results[0].status, 'pass')
  const remoteHtml = project({ 'manifest.json': manifest, 'popup.html': '<script src="https://cdn.example.com/lib.js"></script>' })
  const r1 = (await runChecks({ dir: remoteHtml, checkers: c })).results[0]
  assert.equal(r1.status, 'fail')
  assert.ok(r1.detail.some((l) => l.includes('popup.html')))
  const remoteJs = project({ 'manifest.json': manifest, 'sw.js': "importScripts('https://evil.example.com/x.js')" })
  assert.equal((await runChecks({ dir: remoteJs, checkers: c })).results[0].status, 'fail')
  const nodeMods = project({ 'manifest.json': manifest, 'node_modules/lib/x.js': "importScripts('https://cdn.example.com/x.js')" })
  assert.equal((await runChecks({ dir: nodeMods, checkers: c })).results[0].status, 'pass', 'không quét node_modules')
  const noManifest = project({ 'package.json': '{"devDependencies":{"wxt":"1"}}' })
  assert.equal((await runChecks({ dir: noManifest, checkers: c })).results[0].status, 'missing')
})

test('mv3-manifest: bản dev của WXT (dist/.-dev, .output/<trình duyệt>-dev) nạp script từ localhost ⇒ không tính là mã từ xa; URL khác trong thư mục dev và bản build thật vẫn bị bắt', async () => {
  const c = [{ id: 'mv3-manifest', stack: 'extension', title: 'MV3', internal: 'mv3-manifest', hint: 'Sửa manifest.', required: true }]
  const manifest = { manifest_version: 3, name: 'x', version: '1', permissions: ['storage'] }
  const devHtml = '<script type="module" src="http://localhost:3000/@vite/client"></script>'
  const wxt = { 'package.json': '{"devDependencies":{"wxt":"1"}}', 'wxt.config.ts': "export default { outDir: 'dist', outDirTemplate: '.{{modeSuffix}}' }" }
  const kitDev = project({ ...wxt, 'dist/manifest.json': manifest, 'dist/popup.html': '<script src="popup.js"></script>', 'dist/.-dev/manifest.json': manifest, 'dist/.-dev/popup.html': devHtml })
  assert.equal((await runChecks({ dir: kitDev, checkers: c })).results[0].status, 'pass', 'dist/.-dev là bản dev, không đem đóng gói')
  const rootDev = project({ 'manifest.json': manifest, 'popup.html': '<script src="popup.js"></script>', '.output/chrome-mv3-dev/popup.html': devHtml })
  assert.equal((await runChecks({ dir: rootDev, checkers: c })).results[0].status, 'pass', '.output/chrome-mv3-dev là bản dev')
  const realBad = project({ ...wxt, 'dist/manifest.json': manifest, 'dist/popup.html': devHtml, 'dist/.-dev/popup.html': devHtml })
  const r = (await runChecks({ dir: realBad, checkers: c })).results[0]
  assert.equal(r.status, 'fail', 'bản build thật nạp script http vẫn đỏ')
  assert.ok(r.detail.some((l) => l.startsWith('popup.html:')) && !r.detail.some((l) => l.includes('.-dev')))
  const outBad = project({ 'manifest.json': manifest, '.output/chrome-mv3/popup.html': devHtml, 'devtools-dev/x.js': "importScripts('https://cdn.example.com/x.js')" })
  const r2 = (await runChecks({ dir: outBad, checkers: c })).results[0]
  assert.equal(r2.status, 'fail')
  assert.ok(r2.detail.some((l) => l.startsWith('.output/chrome-mv3/')) && r2.detail.some((l) => l.startsWith('devtools-dev/')), 'chỉ tha thư mục -dev nằm ngay trong .output/')
  // `wxt build --mode development` cũng ra dist/.-dev và đóng gói được ⇒ chỉ tha localhost, không tha cả thư mục
  const devRemote = project({ ...wxt, 'dist/manifest.json': manifest, 'dist/.-dev/background.js': "importScripts('https://cdn.example.com/x.js')", 'dist/.-dev/popup.html': '<script src="http://localhost.evil.example/x.js"></script>' })
  const r3 = (await runChecks({ dir: devRemote, checkers: c })).results[0]
  assert.equal(r3.status, 'fail')
  assert.ok(r3.detail.some((l) => l.startsWith('.-dev/background.js:')) && r3.detail.some((l) => l.startsWith('.-dev/popup.html:')), 'CDN và localhost.<tên miền khác> trong thư mục dev vẫn bị bắt')
  // localhost:3000@evil.example: phần trước @ chỉ là tên đăng nhập, trình duyệt tải từ evil.example
  const devUserinfo = project({ ...wxt, 'dist/manifest.json': manifest, 'dist/.-dev/background.js': "importScripts('http://localhost:3000@evil.example/x.js')", 'dist/.-dev/popup.html': '<script src="http://127.0.0.1@evil.example/x.js"></script>' })
  const r4 = (await runChecks({ dir: devUserinfo, checkers: c })).results[0]
  assert.equal(r4.status, 'fail')
  assert.ok(r4.detail.some((l) => l.startsWith('.-dev/background.js:')) && r4.detail.some((l) => l.startsWith('.-dev/popup.html:')), 'URL có tên đăng nhập localhost@ trỏ host khác vẫn bị bắt')
  // Trình duyệt bỏ tab/xuống dòng trong URL: "localhost<TAB>.evil.example" và URL ngắt dòng ngay sau localhost thực chất là localhost.evil.example
  const devSplit = project({ ...wxt, 'dist/manifest.json': manifest, 'dist/.-dev/a.js': 'import x from "http://localhost\t.evil.example/x.js"', 'dist/.-dev/popup.html': '<script src="http://localhost\n.evil.example/x.js"></script>' })
  const r5 = (await runChecks({ dir: devSplit, checkers: c })).results[0]
  assert.equal(r5.status, 'fail')
  assert.ok(r5.detail.some((l) => l.startsWith('.-dev/a.js:')) && r5.detail.some((l) => l.startsWith('.-dev/popup.html:')), 'tab hoặc xuống dòng sau localhost không được coi là hết tên máy')
})

test('shadcn-lint (nội bộ): gói @shadcn/lint có trong package.json nhưng cấu hình ESLint không nhắc tới ⇒ fail; có nhắc ⇒ pass', async () => {
  const c = [{ id: 'shadcn-lint', stack: 'web', title: 'shadcn', internal: 'shadcn-lint', hint: 'Bật plugin.', required: true, detect: { files: ['components.json'] }, requires: { pkgs: ['@shadcn/lint'], install: 'npm i -D @shadcn/lint' } }]
  const pkg = { devDependencies: { '@shadcn/lint': '0.2.1', eslint: '9' } }
  const off = project({ 'package.json': pkg, 'components.json': '{}', 'eslint.config.mjs': 'export default []' })
  assert.equal((await runChecks({ dir: off, checkers: c })).results[0].status, 'fail')
  const on = project({ 'package.json': pkg, 'components.json': '{}', 'eslint.config.mjs': 'import {plugin as shadcn} from "@shadcn/lint"\nexport default [{plugins:{shadcn}}]' })
  assert.equal((await runChecks({ dir: on, checkers: c })).results[0].status, 'pass')
  const notShadcn = project({ 'package.json': pkg })
  assert.equal((await runChecks({ dir: notShadcn, checkers: c })).results[0].status, 'skip', 'không có components.json ⇒ dự án không dùng shadcn')
  const noPkg = project({ 'package.json': '{}', 'components.json': '{}' })
  assert.equal((await runChecks({ dir: noPkg, checkers: c })).results[0].status, 'missing')
})

test('INTERNALS có đủ checker nội bộ mà checkers.json nhắc tới', () => {
  for (const n of ['secret-scan-build', 'mv3-manifest', 'shadcn-lint', 'log-scan']) assert.equal(typeof INTERNALS[n], 'function', n)
})

// --- bảng chữ + CLI ------------------------------------------------------------------------------------------------------------------

test('formatReport: bảng tiếng Việt — nhãn, lời dặn, lệnh cài, dòng kết luận; không có mã màu', async () => {
  const dir = project({ 'package.json': '{}' })
  const checkers = [
    mk({ id: 'ok', title: 'Kiểm A' }),
    mk({ id: 'bad', title: 'Kiểm B', args: ['bad'], hint: 'Sửa lỗi B đi.' }),
    mk({ id: 'nocli', title: 'Kiểm C', cmd: 'ghost', install: 'npm i -D ghost' }),
    mk({ id: 'cond', title: 'Kiểm D', detect: { files: ['x.json'] }, skipWhy: 'không dùng X' }),
  ]
  const rep = await runChecks({ dir, checkers, which: (n) => (n === 'ghost' ? null : '/f'), exec: async (f, a) => ({ ...OK, code: a[0] === 'bad' ? 1 : 0, stdout: a[0] === 'bad' ? 'lỗi dòng 3' : '' }) })
  const txt = formatReport(rep)
  assert.match(txt, /ĐẠT\s+ok/)
  assert.match(txt, /KHÔNG\s+bad/)
  assert.match(txt, /THIẾU\s+nocli/)
  assert.match(txt, /BỎ QUA\s+cond/)
  assert.match(txt, /Sửa lỗi B đi/)
  assert.match(txt, /npm i -D ghost/)
  assert.match(txt, /lỗi dòng 3/)
  assert.match(txt, /KHÔNG ĐẠT/)
  assert.ok(!txt.includes('\u001b['))
})

test('main: --json in JSON đọc được; exit 0/1; dùng sai (thư mục không có, cờ lạ, checkers.json hỏng) ⇒ exit 2 và nói rõ', async () => {
  const dir = project({ 'package.json': '{}' })
  const okFile = path.join(project({ 'c.json': { checkers: [mk({ id: 'a' })] } }), 'c.json')
  const badFile = path.join(project({ 'c.json': { checkers: [mk({ id: 'a', hint: '' })] } }), 'c.json')
  const io = () => { const o = { out: '', err: '' }; return { o, deps: { stdout: { write: (s) => { o.out += s } }, stderr: { write: (s) => { o.err += s } }, which: whichAll, exec: async (f, a) => ({ ...OK, code: a[0] === 'bad' ? 1 : 0 }) } } }
  let { o, deps } = io()
  assert.equal(await main(['--dir', dir, '--json', '--checkers', okFile], deps), 0)
  const j = JSON.parse(o.out)
  assert.equal(j.ok, true)
  assert.equal(j.results[0].status, 'pass')
  assert.deepEqual(j.stacks, ['web'])
  ;({ o, deps } = io())
  const failFile = path.join(project({ 'c.json': { checkers: [mk({ id: 'a', args: ['bad'] })] } }), 'c.json')
  assert.equal(await main(['--dir', dir, '--checkers', failFile], deps), 1)
  assert.match(o.out, /KHÔNG ĐẠT/)
  ;({ o, deps } = io())
  assert.equal(await main(['--dir', path.join(dir, 'khong-co')], deps), 2)
  assert.match(o.err, /không|thư mục/i)
  ;({ o, deps } = io())
  assert.equal(await main(['--la'], deps), 2)
  ;({ o, deps } = io())
  assert.equal(await main(['--dir', dir, '--checkers', badFile], deps), 2)
  assert.match(o.err, /hint/)
})

test('CLI thật (spawn): thư mục có dấu cách, checker giả chạy `node` thật ⇒ JSON + exit đúng', () => {
  const dir = project({ 'package.json': '{}' })
  const mkFile = (args) => path.join(project({ 'c.json': { checkers: [{ id: 'n', stack: 'web', title: 'N', cmd: 'node', args, hint: 'Sửa đi.', required: true, install: 'cài node' }] } }), 'c.json')
  const run = (file) => spawnSync(process.execPath, [SCRIPT, '--dir', dir, '--json', '--checkers', file], { encoding: 'utf8', windowsHide: true })
  const pass = run(mkFile(['-e', 'process.exit(0)']))
  assert.equal(pass.status, 0, pass.stderr)
  assert.equal(JSON.parse(pass.stdout).results[0].status, 'pass')
  const fail = run(mkFile(['-e', 'console.error("hỏng rồi");process.exit(1)']))
  assert.equal(fail.status, 1, fail.stderr)
  const j = JSON.parse(fail.stdout)
  assert.equal(j.ok, false)
  assert.ok(j.results[0].detail.join('\n').includes('hỏng rồi'))
})

// --- tầng 2: kiểm đối chiếu trên kit/checkers.json THẬT ------------------------------------------------------------------------------------

const REAL = loadCheckers()
const byStack = (s) => REAL.checkers.filter((c) => [].concat(c.stack).includes(s))

// Bảng PLAN "Kiến trúc dòng flow-check" (AC-11/43). Thiếu một mục ⇒ đỏ.
const MANDATORY = {
  web: ['tsc', 'eslint', 'biome', 'shadcn-lint', 'knip', 'jscpd', 'size-limit', 'axe', 'osv-scanner', 'secret-build'],
  go: ['go-vet', 'golangci-lint', 'govulncheck'],
  wails: ['wails-doctor'],
  extension: ['web-ext-lint', 'mv3-manifest', 'secret-build'],
  all: ['sast-ast-grep', 'log-secrets'],
}

test('checkers.json thật: hợp lệ theo validateCheckers, không lỗi', () => {
  assert.deepEqual(REAL.errors, [])
  assert.ok(REAL.checkers.length >= 17)
})

for (const [stack, ids] of Object.entries(MANDATORY)) {
  test(`checkers.json thật — stack ${stack} có đủ checker BẮT BUỘC: ${ids.join(', ')}`, () => {
    const have = new Map(byStack(stack).map((c) => [c.id, c]))
    for (const id of ids) {
      assert.ok(have.has(id), `stack ${stack} thiếu checker "${id}"`)
      assert.equal(have.get(id).required, true, `${id} phải required:true`)
    }
  })
}

test('checkers.json thật: lệnh đúng bảng PLAN (go vet, golangci-lint, govulncheck, wails doctor, web-ext lint, osv-scanner, ast-grep)', () => {
  const get = (id) => REAL.checkers.find((c) => c.id === id)
  assert.equal(get('go-vet').cmd, 'go')
  assert.deepEqual(get('go-vet').args.slice(0, 2), ['vet', './...'])
  assert.equal(get('golangci-lint').cmd, 'golangci-lint')
  assert.equal(get('govulncheck').cmd, 'govulncheck')
  assert.ok([].concat(get('wails-doctor').cmd).includes('wails'))
  assert.deepEqual(get('wails-doctor').args, ['doctor'])
  assert.match(get('wails-doctor').passOn.match, /ready/i, 'wails doctor: bắt chuỗi SUCCESS ngoài mã thoát (research §3)')
  assert.equal(get('web-ext-lint').cmd, 'web-ext')
  assert.equal(get('web-ext-lint').args[0], 'lint')
  assert.equal(get('osv-scanner').cmd, 'osv-scanner')
  assert.ok([].concat(get('sast-ast-grep').cmd).includes('ast-grep'))
  assert.equal(get('secret-build').internal, 'secret-scan-build')
  assert.equal(get('mv3-manifest').internal, 'mv3-manifest')
  assert.ok(get('tsc').args.includes('--noEmit'))
  assert.deepEqual(get('tsc-build').args, ['-b', '--noEmit'], 'tsconfig kiểu solution (references, mẫu Vite): tsc --noEmit trơn sẽ pass giả nên dùng -b; --noEmit để -b không ghi .js/.d.ts vào dự án (TS cũ từ chối ⇒ planner chạy lại -b trơn)')
  assert.equal(typeof PLANNERS[get('tsc-build').plan], 'function', 'tsc-build có planner (lo chạy lại cho TS cũ + dọn file mới)')
})

test('checkers.json thật: mọi checker chạy lệnh có lệnh cài chính thức + lời dặn tiếng Việt; checker nội bộ có hàm trong INTERNALS', () => {
  for (const c of REAL.checkers) {
    assert.match(c.hint, /[ăâđêôơưáàảãạéèẻẽẹíìỉĩịóòỏõọúùủũụýỳỷỹỵ]/i, `${c.id}: lời dặn phải bằng tiếng Việt`)
    assert.ok(c.title && c.title.length <= 60, `${c.id}: title`)
    if (c.internal) assert.equal(typeof INTERNALS[c.internal], 'function', `${c.id}: internal ${c.internal} không có hàm`)
    else assert.ok(c.install, `${c.id}: thiếu lệnh cài`)
  }
})

test('checkers.json thật: tham chiếu {kit}/… trỏ tới file có thật; SAST dùng ast-grep scan với sgconfig của kit', () => {
  for (const c of REAL.checkers) {
    for (const a of c.args ?? []) {
      if (!a.includes('{kit}')) continue
      assert.ok(fs.existsSync(a.replace('{kit}', KIT_DIR)), `${c.id}: ${a} không tồn tại`)
    }
  }
  const sast = REAL.checkers.find((c) => c.id === 'sast-ast-grep')
  assert.equal(sast.args[0], 'scan')
  assert.ok(sast.args.some((a) => a.startsWith('{kit}/rules/sgconfig.yml')))
  assert.equal(sast.identify, 'ast-grep')
})

// Máy "đủ đồ": which trả đường dẫn, exec báo đạt (stdout đủ cho cả wails doctor + ast-grep --version).
const GOOD_OUT = 'SUCCESS Your system is ready for Wails development! ast-grep 0.40.0'
const execGood = async () => ({ ...OK, stdout: GOOD_OUT })

test('thật × web đủ đồ (Vite + shadcn + Playwright + axe): đúng bộ checker áp dụng, tất cả đạt, exit 0', async () => {
  const dir = project({
    'package.json': { devDependencies: { '@playwright/test': '1', '@axe-core/playwright': '4', '@shadcn/lint': '0.2.1', eslint: '9' } },
    'tsconfig.json': '{ "files": [], "references": [{ "path": "./tsconfig.app.json" }] }',
    'components.json': '{}',
    'eslint.config.mjs': 'import {plugin as shadcn} from "@shadcn/lint"; export default [{plugins:{shadcn}}]',
    'dist/assets/index.js': 'console.log(1)',
  })
  const rep = await runChecks({ dir, checkers: REAL.checkers, which: whichAll, exec: execGood })
  const st = Object.fromEntries(rep.results.map((r) => [r.id, r.status]))
  for (const id of ['tsc-build', 'eslint', 'shadcn-lint', 'knip', 'jscpd', 'size-limit', 'axe', 'osv-scanner', 'secret-build', 'sast-ast-grep']) assert.equal(st[id], 'pass', `${id}: ${JSON.stringify(rep.results.find((r) => r.id === id))}`)
  assert.equal(st.tsc, 'skip', 'có references ⇒ dùng tsc -b, không dùng tsc --noEmit')
  assert.equal(st.biome, 'skip', 'không dùng Biome')
  assert.ok(!('go-vet' in st) && !('wails-doctor' in st) && !('mv3-manifest' in st))
  assert.equal(rep.ok, true)
  assert.equal(exitCode(rep), 0)
})

test('thật × web trống công cụ: mọi checker bắt buộc thành THIẾU kèm lệnh cài, exit 1 (không tính đạt, không cài ngầm)', async () => {
  const dir = project({
    'package.json': { devDependencies: { '@playwright/test': '1' } },
    'tsconfig.json': '{}',
    'dist/a.js': 'x',
  })
  let ran = 0
  const rep = await runChecks({ dir, checkers: REAL.checkers, which: whichNone, exec: async () => { ran++; return OK } })
  const st = Object.fromEntries(rep.results.map((r) => [r.id, r]))
  assert.equal(ran, 0, 'không có công cụ thì không gọi gì')
  for (const id of ['tsc', 'eslint', 'knip', 'jscpd', 'size-limit', 'axe', 'osv-scanner', 'sast-ast-grep']) {
    assert.equal(st[id].status, 'missing', id)
    assert.ok(st[id].fix && /\S/.test(st[id].fix), `${id}: thiếu lệnh cài`)
  }
  assert.equal(st.axe.status, 'missing')
  assert.equal(st['shadcn-lint'].status, 'skip')
  assert.equal(st['secret-build'].status, 'pass', 'secret-build là checker nội bộ, không cần công cụ ngoài')
  assert.equal(rep.summary.pass, 1)
  assert.equal(rep.ok, false)
  assert.equal(exitCode(rep), 1)
})

test('thật × Go: go-vet, golangci-lint, govulncheck + SAST; không có checker web/wails', async () => {
  const rep = await runChecks({ dir: project({ 'go.mod': 'module x\n' }), checkers: REAL.checkers, which: whichAll, exec: execGood })
  assert.deepEqual(rep.stacks, ['go'])
  assert.deepEqual(rep.results.map((r) => r.id).sort(), ['go-vet', 'golangci-lint', 'govulncheck', 'sast-ast-grep'])
  assert.equal(exitCode(rep), 0)
})

test('thật × Wails (frontend/): thêm wails doctor + toàn bộ checker web chạy ở frontend/', async () => {
  const dir = project({ 'go.mod': 'module x\n', 'wails.json': '{}', 'frontend/package.json': '{}', 'frontend/tsconfig.json': '{}', 'frontend/dist/a.js': 'x' })
  const cwds = new Set()
  const exec = async (file, args, o) => { cwds.add(`${path.basename(file)}@${path.relative(dir, o.cwd) || '.'}`); return { ...OK, stdout: GOOD_OUT } }
  const rep = await runChecks({ dir, checkers: REAL.checkers, which: (n) => `/f/${n}`, exec })
  const ids = rep.results.filter((r) => r.status !== 'skip').map((r) => r.id)
  for (const id of ['wails-doctor', 'go-vet', 'tsc', 'knip', 'sast-ast-grep']) assert.ok(ids.includes(id), id)
  assert.ok(cwds.has('tsc@frontend'), [...cwds].join(', '))
  assert.ok(cwds.has('go@.'), [...cwds].join(', '))
  assert.equal(exitCode(rep), 0, JSON.stringify(rep.results.filter((r) => r.status !== 'pass' && r.status !== 'skip')))
})

test('thật × extension (manifest MV3 ở gốc): web-ext-lint + mv3-manifest + secret-build (quét thư mục chứa manifest, extension thuần chưa có bước build) + SAST', async () => {
  const dir = project({ 'manifest.json': { manifest_version: 3, name: 'x', version: '1', permissions: ['storage'] } })
  const rep = await runChecks({ dir, checkers: REAL.checkers, which: whichAll, exec: execGood })
  assert.deepEqual(rep.stacks, ['extension'])
  assert.deepEqual(rep.results.map((r) => r.id).sort(), ['mv3-manifest', 'sast-ast-grep', 'secret-build', 'ui-token', 'web-ext-lint'])
  assert.equal(rep.results.find((r) => r.id === 'secret-build').status, 'pass')
  assert.equal(exitCode(rep), 0)
})

test('thật × thư mục chưa nhận ra loại dự án: vẫn chạy SAST chung và báo loại = chưa rõ', async () => {
  const rep = await runChecks({ dir: project({ 'readme.txt': 'x' }), checkers: REAL.checkers, which: whichAll, exec: execGood })
  assert.deepEqual(rep.stacks, [])
  assert.deepEqual(rep.results.map((r) => r.id), ['sast-ast-grep'])
  assert.match(formatReport(rep), /chưa nhận ra|chưa rõ/i)
})

// --- luật SAST (ast-grep) -------------------------------------------------------------------------------------------------------------------

const RULES_DIR = path.join(KIT_DIR, 'rules')
const SAST_DIR = path.join(RULES_DIR, 'sast')
const FIXTURES_DIR = path.join(RULES_DIR, 'fixtures')
// id luật → đuôi file fixture
const RULES = {
  'ai-secret-in-public-env': 'tsx',
  'ai-service-role-in-client': 'tsx',
  'ai-eval-dynamic-code': 'tsx',
  'ai-innerhtml-dynamic': 'tsx',
  'ai-dangerously-set-html': 'tsx',
  'ai-sql-string-concat': 'tsx',
  'ai-ssrf-fetch-user-url': 'tsx',
  'ai-catch-swallow-error': 'tsx',
  'ai-cors-wildcard-credentials': 'tsx',
  'ai-wails-binding-exec-write': 'go',
}

// Kiểm cú pháp YAML "lite" (không có thư viện YAML; ast-grep mới là bộ phân tích thật): không tab, thụt lề chẵn, nháy đơn cân, ngoặc [] {} cân trên một dòng.
function yamlLiteProblems(text) {
  const out = []
  text.split(/\r?\n/).forEach((raw, i) => {
    const n = i + 1
    if (/^\s*#/.test(raw) || !raw.trim()) return
    if (/^ *\t/.test(raw)) out.push(`dòng ${n}: tab trong thụt lề`)
    const indent = raw.length - raw.trimStart().length
    if (indent % 2) out.push(`dòng ${n}: thụt lề lẻ`)
    const noEsc = raw.replace(/''/g, '')
    const dq = (noEsc.match(/'/g) ?? []).length
    if (dq % 2) out.push(`dòng ${n}: nháy đơn không cân`)
    if (!/^\s*(?:-\s+)?[\w$.-]+:/.test(raw) && !/^\s*-\s/.test(raw) && !/^\s+\S/.test(raw)) out.push(`dòng ${n}: không giống mapping/sequence/giá trị nối tiếp`)
    const flat = raw.replace(/'(?:[^']|'')*'/g, "''").replace(/"(?:[^"\\]|\\.)*"/g, '""')
    for (const [o, c] of [['[', ']'], ['{', '}']]) {
      if (flat.split(o).length !== flat.split(c).length) out.push(`dòng ${n}: ngoặc ${o}${c} không cân`)
    }
  })
  return out
}

test('luật SAST: đủ 10 luật, mỗi luật một file .yml đúng khuôn (id = tên file, severity error, lời dặn tiếng Việt, bỏ node_modules/dist/fixtures)', () => {
  assert.deepEqual(fs.readdirSync(SAST_DIR).filter((f) => f.endsWith('.yml')).sort(), Object.keys(RULES).map((id) => `${id}.yml`).sort())
  for (const id of Object.keys(RULES)) {
    const text = fs.readFileSync(path.join(SAST_DIR, `${id}.yml`), 'utf8')
    assert.match(text, new RegExp(`^id: ${id}\\s*$`, 'm'), `${id}: id`)
    assert.match(text, /^language: (?:Tsx|Go)\s*$/m, `${id}: language`)
    assert.match(text, /^severity: error\s*$/m, `${id}: severity`)
    assert.match(text, /^message:/m, `${id}: message`)
    assert.match(text, /^note:/m, `${id}: note (lời dặn sửa)`)
    assert.match(text, /^rule:\s*$/m, `${id}: rule`)
    assert.match(text, /[ăâđêôơưáàảãạéèẻẽẹíìỉĩịóòỏõọúùủũụýỳỷỹỵ]/i, `${id}: lời dặn tiếng Việt`)
    assert.match(text, /^ignores:/m, `${id}: ignores`)
    assert.match(text, /node_modules/, `${id}: ignores node_modules`)
    assert.match(text, /fixtures/, `${id}: ignores kit/rules/fixtures (không tự bắt fixture đỏ khi quét chính kit)`)
    assert.deepEqual(yamlLiteProblems(text), [], `${id}.yml`)
  }
})

test('luật SAST: sgconfig.yml trỏ tới thư mục luật; ánh xạ .ts/.js sang parser tsx', () => {
  const text = fs.readFileSync(path.join(RULES_DIR, 'sgconfig.yml'), 'utf8')
  assert.match(text, /^ruleDirs:\s*\n\s*- sast\s*$/m)
  assert.match(text, /languageGlobs:/)
  assert.match(text, /tsx:/)
  assert.deepEqual(yamlLiteProblems(text), [])
})

test('luật SAST: mỗi luật có đúng một fixture ĐỎ (bad) và một fixture XANH (good), khác nhau, không rỗng', () => {
  for (const [id, ext] of Object.entries(RULES)) {
    const bad = path.join(FIXTURES_DIR, id, `bad.${ext}`)
    const good = path.join(FIXTURES_DIR, id, `good.${ext}`)
    assert.ok(fs.existsSync(bad), `${id}: thiếu bad.${ext}`)
    assert.ok(fs.existsSync(good), `${id}: thiếu good.${ext}`)
    const b = fs.readFileSync(bad, 'utf8')
    const g = fs.readFileSync(good, 'utf8')
    assert.ok(b.trim().length > 20 && g.trim().length > 20, `${id}: fixture rỗng`)
    assert.notEqual(b, g)
    assert.deepEqual(fs.readdirSync(path.join(FIXTURES_DIR, id)).sort(), [`bad.${ext}`, `good.${ext}`])
    for (const t of [b, g]) assert.ok(!/(?:sk|rk)_live_|BEGIN [A-Z ]*PRIVATE KEY/.test(t), `${id}: fixture không được chứa khoá thật`)
  }
})

// Tìm ast-grep THẬT trên máy (bằng đúng findTool của flow-check); không có ⇒ bỏ qua phần chạy thật.
function findAstGrep() {
  for (const name of ['ast-grep', 'sg']) {
    const f = findTool(name, { cwd: HERE, env: process.env })
    if (!f) continue
    const v = spawnSync(f, ['--version'], { encoding: 'utf8', shell: IS_WIN && /\.(cmd|bat)$/i.test(f), windowsHide: true })
    if (/ast-grep/i.test(`${v.stdout}${v.stderr}`)) return f
  }
  return null
}
const AST_GREP = findAstGrep()

test('luật SAST chạy THẬT bằng ast-grep: fixture bad bị luật bắt, fixture good không bị luật đó bắt', { skip: AST_GREP ? false : 'máy không có ast-grep/sg — chỉ kiểm cú pháp + fixture (test trên)' }, () => {
  const sgconfig = path.join(RULES_DIR, 'sgconfig.yml').replace(/\\/g, '/')
  for (const [id, ext] of Object.entries(RULES)) {
    // Chép fixture ra thư mục tạm: luật có `ignores` kit/rules/fixtures nên không thể quét tại chỗ.
    const work = project({}, 'sast ')
    fs.copyFileSync(path.join(FIXTURES_DIR, id, `bad.${ext}`), path.join(work, `bad.${ext}`))
    fs.copyFileSync(path.join(FIXTURES_DIR, id, `good.${ext}`), path.join(work, `good.${ext}`))
    const r = spawnSync(AST_GREP, ['scan', '--config', sgconfig, '--json', '.'], { cwd: work, encoding: 'utf8', shell: IS_WIN && /\.(cmd|bat)$/i.test(AST_GREP), windowsHide: true })
    assert.ok(r.status === 0 || r.status === 1, `${id}: ast-grep lỗi (${r.status}): ${r.stderr}`)
    let hits
    try { hits = JSON.parse(r.stdout || '[]') } catch { hits = r.stdout.split('\n').filter(Boolean).map((l) => JSON.parse(l)) }
    const mine = hits.filter((h) => h.ruleId === id)
    assert.ok(mine.some((h) => path.basename(h.file) === `bad.${ext}`), `${id}: fixture bad KHÔNG bị bắt`)
    assert.ok(!mine.some((h) => path.basename(h.file) === `good.${ext}`), `${id}: fixture good bị bắt nhầm`)
  }
})

// Luật giao diện (bắt buộc): checker ui-token và ui-token-source chạy ở dự án có giao diện, fixture đỏ bị bắt, xanh không.
test('ui-token: bắt buộc, quét theo diff qua plan ui-token, chỉ cho stack có giao diện, có fixture đỏ + xanh', () => {
  const c = REAL.checkers.find((x) => x.id === 'ui-token')
  assert.equal(c.required, true)
  assert.equal(c.plan, 'ui-token')
  assert.deepEqual([].concat(c.stack).sort(), ['extension', 'wails', 'web'])
  const src = REAL.checkers.find((x) => x.id === 'ui-token-source')
  assert.equal(src.required, true)
  assert.equal(src.internal, 'ui-token-source')
  assert.equal(src.quietSkip, true)
  assert.deepEqual([].concat(src.stack).sort(), ['extension', 'wails', 'web'])
  assert.deepEqual(fs.readdirSync(path.join(RULES_DIR, 'ui', 'fixtures', 'ui-token-hardcoded')).sort(), ['bad.tsx', 'good.tsx'])
  assert.deepEqual(yamlLiteProblems(fs.readFileSync(path.join(RULES_DIR, 'ui', 'rules', 'ui-token-hardcoded.yml'), 'utf8')), [])
})

test('ui-token chạy THẬT bằng ast-grep: bắt màu/cỡ gõ cứng (Tailwind [#…]/[13px], style={{ color: "#…" }}), không bắt token', { skip: AST_GREP ? false : 'máy không có ast-grep/sg' }, () => {
  const work = project({}, 'ui token ')
  for (const f of ['bad.tsx', 'good.tsx']) fs.copyFileSync(path.join(RULES_DIR, 'ui', 'fixtures', 'ui-token-hardcoded', f), path.join(work, f))
  const r = spawnSync(AST_GREP, ['scan', '--config', path.join(RULES_DIR, 'ui', 'sgconfig.yml').replace(/\\/g, '/'), '--json', '.'], { cwd: work, encoding: 'utf8', shell: IS_WIN && /\.(cmd|bat)$/i.test(AST_GREP), windowsHide: true })
  let hits
  try { hits = JSON.parse(r.stdout || '[]') } catch { hits = r.stdout.split('\n').filter(Boolean).map((l) => JSON.parse(l)) }
  assert.equal(hits.filter((h) => path.basename(h.file) === 'bad.tsx').length, 4)
  assert.equal(hits.filter((h) => path.basename(h.file) === 'good.tsx').length, 0)
})

// Luật chung con trỏ bàn tay + ô chọn theo giao diện app: chạy chung lượt ui-token; cursor-default bắt CẢ components/ui (shadcn đặt ở đó),
// native-select bỏ qua file gốc trong components/ui nhưng bắt chỗ app import NativeSelect.
test('ui-native-select + ui-cursor-default + ui-menu-blur-close chạy THẬT bằng ast-grep: fixture đỏ bị bắt đủ, xanh không; components/ui xử lý đúng', { skip: AST_GREP ? false : 'máy không có ast-grep/sg' }, () => {
  const read = (id, f) => fs.readFileSync(path.join(RULES_DIR, 'ui', 'fixtures', id, f), 'utf8')
  for (const id of ['ui-native-select', 'ui-cursor-default', 'ui-menu-blur-close']) {
    assert.deepEqual(fs.readdirSync(path.join(RULES_DIR, 'ui', 'fixtures', id)).sort(), ['bad.tsx', 'good.tsx'])
    assert.deepEqual(yamlLiteProblems(fs.readFileSync(path.join(RULES_DIR, 'ui', 'rules', `${id}.yml`), 'utf8')), [])
  }
  const work = project({
    'src/features/a/sel-bad.tsx': read('ui-native-select', 'bad.tsx'), 'src/features/a/sel-good.tsx': read('ui-native-select', 'good.tsx'),
    'src/features/a/blur-bad.tsx': read('ui-menu-blur-close', 'bad.tsx'), 'src/features/a/blur-good.tsx': read('ui-menu-blur-close', 'good.tsx'),
    'src/features/a/cur-bad.tsx': read('ui-cursor-default', 'bad.tsx'), 'src/features/a/cur-good.tsx': read('ui-cursor-default', 'good.tsx'),
    'src/components/ui/native-select.tsx': 'export function NativeSelect() { return <select /> }\n',
    'src/components/ui/dropdown-menu.tsx': "export const cls = 'relative flex cursor-default select-none'\n",
  }, 'ui chung ')
  const r = spawnSync(AST_GREP, ['scan', '--config', path.join(RULES_DIR, 'ui', 'sgconfig.yml').replace(/\\/g, '/'), '--json', '.'], { cwd: work, encoding: 'utf8', shell: IS_WIN && /\.(cmd|bat)$/i.test(AST_GREP), windowsHide: true })
  assert.ok(r.status === 0 || r.status === 1, `ast-grep lỗi (${r.status}): ${r.stderr}`)
  let hits
  try { hits = JSON.parse(r.stdout || '[]') } catch { hits = r.stdout.split('\n').filter(Boolean).map((l) => JSON.parse(l)) }
  const count = (rule, file) => hits.filter((h) => h.ruleId === rule && h.file.replace(/\\/g, '/').endsWith(file)).length
  assert.equal(count('ui-native-select', 'sel-bad.tsx'), 3, '<select>, <select />, import NativeSelect')
  assert.equal(count('ui-native-select', 'sel-good.tsx'), 0)
  assert.equal(count('ui-cursor-default', 'cur-bad.tsx'), 2)
  assert.equal(count('ui-cursor-default', 'cur-good.tsx'), 0)
  assert.equal(count('ui-menu-blur-close', 'blur-bad.tsx'), 3, 'đóng thẳng, qua setTimeout, đặt về null')
  assert.equal(count('ui-menu-blur-close', 'blur-good.tsx'), 0, 'onBlur của ô nhập không phải đóng menu')
  assert.equal(count('ui-native-select', 'components/ui/native-select.tsx'), 0, 'file gốc shadcn không bị bắt')
  assert.equal(count('ui-cursor-default', 'components/ui/dropdown-menu.tsx'), 1, 'cursor-default của shadcn bị bắt')
})

// Thành phần shadcn (components/ui) viết theo thiết kế riêng nên luật ui-token bỏ qua — nhưng CHỈ luật đó. Cách cũ (file .ignore trong mẫu app) làm ast-grep
// bỏ thư mục khỏi cả lượt SAST bắt buộc ⇒ dangerouslySetInnerHTML/eval đặt ở đó lọt qua quét bảo mật.
test('ui-token bỏ qua components/ui bằng `ignores` của chính luật; luật SAST và sgconfig SAST không bỏ qua thư mục đó', () => {
  const uiRule = fs.readFileSync(path.join(RULES_DIR, 'ui', 'rules', 'ui-token-hardcoded.yml'), 'utf8')
  assert.match(uiRule, /^ignores:\n(?:  .*\n)*? {2}- '\*\*\/components\/ui\/\*\*'$/m)
  for (const id of Object.keys(RULES)) assert.doesNotMatch(fs.readFileSync(path.join(SAST_DIR, `${id}.yml`), 'utf8'), /components\/ui/, `${id}: không được bỏ qua components/ui`)
  assert.doesNotMatch(fs.readFileSync(path.join(RULES_DIR, 'sgconfig.yml'), 'utf8'), /components|ignore/i)
})

test('chạy THẬT: src/components/ui bị SAST quét (dangerouslySetInnerHTML từ biến ⇒ báo) nhưng ui-token bỏ qua nó; code app vẫn bị ui-token soát', { skip: AST_GREP ? false : 'máy không có ast-grep/sg' }, () => {
  const bad = fs.readFileSync(path.join(FIXTURES_DIR, 'ai-dangerously-set-html', 'bad.tsx'), 'utf8')
  const hard = fs.readFileSync(path.join(RULES_DIR, 'ui', 'fixtures', 'ui-token-hardcoded', 'bad.tsx'), 'utf8')
  const work = project({ 'src/components/ui/x.tsx': `${bad}\n${hard}`, 'src/features/home/ui/y.tsx': hard }, 'sast shadcn ')
  const scan = (cfg) => {
    const r = spawnSync(AST_GREP, ['scan', '--config', path.join(RULES_DIR, ...cfg).replace(/\\/g, '/'), '--json', '.'], { cwd: work, encoding: 'utf8', shell: IS_WIN && /\.(cmd|bat)$/i.test(AST_GREP), windowsHide: true })
    assert.ok(r.status === 0 || r.status === 1, `ast-grep lỗi (${r.status}): ${r.stderr}`)
    let hits
    try { hits = JSON.parse(r.stdout || '[]') } catch { hits = r.stdout.split('\n').filter(Boolean).map((l) => JSON.parse(l)) }
    return hits.map((h) => `${h.ruleId}@${h.file.replace(/\\/g, '/')}`)
  }
  const sast = scan(['sgconfig.yml'])
  assert.ok(sast.includes('ai-dangerously-set-html@src/components/ui/x.tsx'), `SAST phải quét components/ui: ${sast.join(', ')}`)
  const ui = scan(['ui', 'sgconfig.yml'])
  assert.ok(!ui.some((h) => h.includes('components/ui')), `ui-token phải bỏ qua components/ui: ${ui.join(', ')}`)
  assert.equal(ui.filter((h) => h.endsWith('@src/features/home/ui/y.tsx')).length, 4, 'code của app vẫn bị ui-token soát')
})

// --- đợt 2 (làn B): máy kiểm kiến trúc / API / migration --------------------------------------------------------------------------------------

const git = (cwd, ...args) => {
  const r = spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', ...args], { cwd, encoding: 'utf8', windowsHide: true })
  assert.equal(r.status, 0, `git ${args.join(' ')}: ${r.stderr}`)
  return r.stdout.trim()
}
const put = (dir, rel, text) => {
  const f = path.join(dir, ...rel.split('/'))
  fs.mkdirSync(path.dirname(f), { recursive: true })
  fs.writeFileSync(f, text)
}
const commit = (dir, msg = 'c') => { git(dir, 'add', '-A'); git(dir, 'commit', '-q', '-m', msg); return git(dir, 'rev-parse', 'HEAD') }
function repo(files, branch = 'main') {
  const d = project(files)
  git(d, 'init', '-q', '-b', branch)
  commit(d, 'goc')
  return d
}
const only = (...ids) => REAL.checkers.filter((c) => ids.includes(c.id))
const check = (dir, ids, deps = {}) => runChecks({ dir, checkers: only(...ids), which: whichAll, exec: async () => OK, ...deps })
const first = async (dir, id, deps) => (await check(dir, [id], deps)).results[0]

const WEB_ARCH = {
  version: 1,
  parts: [{
    name: 'web', stack: 'web', root: 'src',
    modules: [{ name: 'features/a', path: 'src/features/a', desc: 'A', mayDependOn: ['shared'] }, { name: 'shared', path: 'src/shared', desc: 'chung', mayDependOn: [] }],
    shared: ['src/shared'], limits: { fileLines: 10 }, forbidden: [],
  }],
}
const CODEMAP = '# Kiến trúc\n\n## Codemap\n\n- `src/features/a` — a; KHÔNG làm gì\n- `src/shared` — chung\n'
const webProject = (extra = {}) => ({ 'package.json': '{}', 'docs/arch.json': WEB_ARCH, 'docs/ARCHITECTURE.md': CODEMAP, 'src/features/a/index.ts': 'export const a = 1\n', 'src/shared/util.ts': 'export const u = 1\n', ...extra })
const goArch = (...names) => ({
  version: 1,
  parts: names.map((n, i) => ({ name: n, stack: 'go', root: i ? n : 'internal', modules: [{ name: 'user', path: `${i ? n : 'internal'}/user`, desc: 'u', mayDependOn: [] }], shared: [], limits: {}, forbidden: [] })),
})
const BIG = `${Array.from({ length: 30 }, (_, i) => `export const v${i} = ${i}`).join('\n')}\n`
const BASELINE = (o = {}) => ({ base: 'abc1234', size: {}, depcruise: null, go: null, eslint: false, ...o })

test('validateCheckers: plan chỉ đi với cmd và phải là chuỗi; quietSkip phải là true/false', () => {
  const bad = (o, re) => assert.match(validateCheckers({ checkers: [mk(o)] }).join('\n'), re)
  assert.deepEqual(validateCheckers({ checkers: [mk({ plan: 'depcruise', quietSkip: true })] }), [])
  bad({ plan: 5 }, /plan/)
  bad({ plan: '' }, /plan/)
  bad({ cmd: undefined, install: undefined, internal: 'secret-scan-build', plan: 'depcruise' }, /plan/)
  bad({ quietSkip: 'yes' }, /quietSkip/)
})

test('checkers.json thật: có arch-sync, arch-size, depcruise, go-arch-lint, oasdiff, squawk — bắt buộc, chỉ hiện khi có dấu hiệu, lệnh cài chính thức; golangci-lint có plan baseline', () => {
  const get = (id) => REAL.checkers.find((c) => c.id === id)
  for (const id of ['arch-sync', 'arch-size', 'depcruise', 'go-arch-lint', 'oasdiff', 'squawk']) {
    const c = get(id)
    assert.ok(c, `thiếu checker ${id}`)
    assert.equal(c.required, true, `${id} required`)
    assert.equal(c.quietSkip, true, `${id}: không áp dụng thì không hiện dòng nào`)
  }
  assert.equal(get('arch-sync').internal, 'arch-sync')
  assert.equal(get('arch-size').internal, 'arch-size')
  assert.deepEqual(get('arch-sync').detect, { files: ['docs/arch.json'] })
  assert.equal(get('depcruise').cmd, 'depcruise')
  assert.equal(get('depcruise').install, 'npm i -D dependency-cruiser@^18 typescript@^6') // khớp DEPCRUISE_PKGS của lib/arch.mjs
  assert.equal(get('go-arch-lint').cmd, 'go-arch-lint')
  assert.equal(get('go-arch-lint').install, 'go install github.com/fe3dback/go-arch-lint@latest')
  assert.equal(get('oasdiff').cmd, 'oasdiff')
  assert.match(JSON.stringify(get('oasdiff').install), /oasdiff/)
  assert.deepEqual(get('oasdiff').detect.files, OPENAPI_FILES, 'detect của checker và danh sách file openapi trong code phải trùng nhau')
  assert.equal(get('squawk').cmd, 'squawk')
  assert.equal(get('squawk').install, 'npm i -g squawk-cli')
  for (const id of ['depcruise', 'go-arch-lint', 'oasdiff', 'squawk', 'golangci-lint']) assert.equal(typeof PLANNERS[get(id).plan], 'function', `${id}: plan ${get(id).plan} không có hàm`)
  for (const n of ['arch-sync', 'arch-size']) assert.equal(typeof INTERNALS[n], 'function', n)
  assert.deepEqual(get('golangci-lint').args, ['run', './...'], 'lệnh cũ giữ nguyên')
})

test('dự án không có docs/arch.json, openapi, migration: các checker mới không hiện dòng nào (bảng cũ không đổi)', async () => {
  const dir = project({ 'package.json': '{}', 'src/a.ts': 'x', 'go.mod': 'module x\n' })
  const rep = await runChecks({ dir, checkers: REAL.checkers, which: whichAll, exec: execGood })
  const ids = rep.results.map((r) => r.id)
  for (const id of ['arch-sync', 'arch-size', 'depcruise', 'go-arch-lint', 'oasdiff', 'squawk']) assert.ok(!ids.includes(id), id)
})

// --- base: nhánh chính + file đổi --------------------------------------------------------------------------------------------------------------

test('resolveBase: main rồi master; --base tự chọn; ref lạ / có dấu gạch đầu / không phải repo ⇒ null; fork = điểm tách khỏi nhánh chính', () => {
  const d = repo({ 'a.txt': '1' })
  const tip0 = git(d, 'rev-parse', 'HEAD')
  git(d, 'checkout', '-q', '-b', 'feat')
  put(d, 'b.txt', '2'); commit(d)
  git(d, 'checkout', '-q', 'main')
  put(d, 'c.txt', '3'); const tip1 = commit(d)
  git(d, 'checkout', '-q', 'feat')
  const b = resolveBase(d)
  assert.deepEqual({ ref: b.ref, sha: b.sha, fork: b.fork }, { ref: 'main', sha: tip1, fork: tip0 })
  assert.equal(resolveBase(d, { ref: 'feat' }).ref, 'feat')
  assert.equal(resolveBase(d, { ref: 'khong-co-nhanh-nay' }), null)
  assert.equal(resolveBase(d, { ref: '--upload-pack=x' }), null)
  assert.equal(resolveBase(project({ 'a.txt': '1' })), null, 'không phải repo git')
  const m = repo({ 'a.txt': '1' }, 'master')
  assert.equal(resolveBase(m).ref, 'master')
  const t = repo({ 'a.txt': '1' }, 'trunk')
  assert.equal(resolveBase(t), null, 'không có main/master')
  assert.equal(resolveBase(t, { ref: 'trunk' }).ref, 'trunk')
})

// Repo mà `main` KHÔNG chung lịch sử với nhánh làm việc (feat), còn `master` là cha của feat. → { dir, masterTip }
function repoMainUnrelated(files) {
  const d = repo(files, 'master')
  const masterTip = git(d, 'rev-parse', 'HEAD')
  git(d, 'checkout', '-q', '--orphan', 'main')
  git(d, 'rm', '-r', '-f', '-q', '.')
  put(d, 'khac-goc.txt', 'lịch sử riêng'); commit(d, 'main mồ côi')
  git(d, 'checkout', '-q', '-b', 'feat', 'master')
  return { dir: d, masterTip }
}

test('resolveBase: main KHÔNG chung lịch sử với HEAD còn master là cha ⇒ thử tiếp và chọn master (không dừng ở main rồi coi như không có nhánh chính); --base chỉ định mà không chung lịch sử ⇒ null', () => {
  const { dir, masterTip } = repoMainUnrelated({ 'a.txt': '1' })
  put(dir, 'b.txt', '2'); commit(dir)
  const b = resolveBase(dir)
  assert.deepEqual({ ref: b?.ref, fork: b?.fork }, { ref: 'master', fork: masterTip })
  assert.equal(resolveBase(dir, { ref: 'main' }), null, 'tự chỉ định nhánh mà không có điểm chung ⇒ không đoán sang nhánh khác')
})

test('resolveBase: main và master đều không chung lịch sử ⇒ thử tới origin/main, origin/master; không nhánh nào chung ⇒ null', () => {
  const sha = (c) => c.repeat(40)
  const fakeGit = (args) => {
    if (args[0] === 'rev-parse' && args[1] === '--is-inside-work-tree') return { code: 0, stdout: 'true\n', stderr: '' }
    if (args[0] === 'rev-parse') { const name = args[3].replace('^{commit}', ''); return { code: 0, stdout: `${sha(name === 'origin/main' ? 'c' : name === 'main' ? 'a' : 'b')}\n`, stderr: '' } }
    if (args[0] === 'merge-base') return args[1] === sha('c') ? { code: 0, stdout: `${sha('d')}\n`, stderr: '' } : { code: 1, stdout: '', stderr: '' }
    return { code: 1, stdout: '', stderr: '' }
  }
  assert.deepEqual(resolveBase('.', { git: fakeGit }), { ref: 'origin/main', sha: sha('c'), fork: sha('d') })
  assert.equal(resolveBase('.', { git: (args) => (args[0] === 'merge-base' ? { code: 1, stdout: '', stderr: '' } : fakeGit(args)) }), null)
})

test('changedFiles: gồm đã commit, đã stage, sửa chưa stage, file mới chưa theo dõi; bỏ file đã xoá; dự án nằm trong thư mục con của repo ⇒ đường dẫn tính từ thư mục con', () => {
  const d = repo({ 'sub/keep.txt': '1', 'sub/edit.txt': '1', 'sub/gone.txt': '1', 'out.txt': '1' })
  git(d, 'checkout', '-q', '-b', 'feat')
  put(d, 'sub/committed.txt', 'x'); commit(d)
  put(d, 'sub/staged.txt', 'x'); git(d, 'add', 'sub/staged.txt')
  put(d, 'sub/edit.txt', '2')
  put(d, 'sub/untracked.txt', 'x')
  put(d, 'out.txt', '2')
  fs.unlinkSync(path.join(d, 'sub', 'gone.txt'))
  const sub = path.join(d, 'sub')
  const base = resolveBase(sub)
  assert.deepEqual(changedFiles(sub, base).sort(), ['committed.txt', 'edit.txt', 'staged.txt', 'untracked.txt'])
  assert.ok(changedFiles(d, resolveBase(d)).includes('out.txt'))
  assert.equal(changedFiles(project({ 'a.txt': '1' }), null), null)
})

// --- arch-sync / arch-size (internal) ----------------------------------------------------------------------------------------------------------

test('arch-sync: khớp ⇒ đạt; thư mục có code mà arch.json chưa biết ⇒ không đạt kèm lời dặn; arch.json hỏng ⇒ KHÔNG ĐẠT kèm lời dặn (không bỏ qua); chưa có arch.json ⇒ không hiện', async () => {
  const ok = await first(project(webProject()), 'arch-sync')
  assert.equal(ok.status, 'pass', JSON.stringify(ok))
  const drift = await first(project(webProject({ 'src/billing/pay.ts': 'export const p = 1\n' })), 'arch-sync')
  assert.equal(drift.status, 'fail')
  assert.ok(drift.detail.some((l) => l.includes('src/billing')), drift.detail.join('|'))
  assert.match(drift.fix, /modules/)
  assert.match(drift.fix, /Codemap/)
  for (const content of ['{ không phải json', { version: 1, parts: [{ name: 'web', stack: 'web', root: 'src', forbidden: [{ from: 'a', to: 'b' }] }] }]) {
    const broken = await first(project(webProject({ 'docs/arch.json': content })), 'arch-sync')
    assert.equal(broken.status, 'fail', 'arch.json hỏng không được lặng lẽ bỏ qua')
    assert.match(broken.message, /arch\.json/)
    assert.match(broken.fix, /docs\/arch\.json/)
    assert.ok(broken.detail.length > 0)
  }
  assert.deepEqual((await check(project({ 'package.json': '{}' }), ['arch-sync'])).results, [])
})

test('arch-size: file vượt trần ⇒ không đạt kèm "tách file, đừng nâng trần, hỏi người dùng"; baseline ghi file cũ ⇒ chỉ đỏ khi dài thêm; arch.json hỏng ⇒ không đạt', async () => {
  assert.equal((await first(project(webProject()), 'arch-size')).status, 'pass')
  const dir = project(webProject({ 'src/features/a/big.ts': BIG }))
  const bad = await first(dir, 'arch-size')
  assert.equal(bad.status, 'fail')
  assert.ok(bad.detail.some((l) => l.includes('src/features/a/big.ts')))
  assert.match(bad.fix, /tách/i)
  assert.match(bad.fix, /hỏi người dùng/)
  const old = project(webProject({ 'src/features/a/big.ts': BIG, 'docs/arch-baseline.json': BASELINE({ size: { 'src/features/a/big.ts': 30 } }) }))
  assert.equal((await first(old, 'arch-size')).status, 'pass', 'file dài từ lúc chốt mốc không bị tính')
  put(old, 'src/features/a/big.ts', `${BIG}export const more = 1\n`)
  assert.equal((await first(old, 'arch-size')).status, 'fail', 'dài thêm ⇒ đỏ')
  const broken = await first(project(webProject({ 'docs/arch.json': '{ hỏng' })), 'arch-size')
  assert.equal(broken.status, 'fail')
  assert.match(broken.fix, /docs\/arch\.json/)
})

test('arch-size có baseline (có file được miễn) + git: chỉ xét file đổi so với nhánh chính (chưa commit cũng tính); không baseline, mốc rỗng hoặc không có git ⇒ xét toàn bộ', async () => {
  const d = repo(webProject({ 'src/features/a/big.ts': BIG, 'docs/arch-baseline.json': BASELINE({ size: { 'src/features/a/old.ts': 500 } }) }))
  git(d, 'checkout', '-q', '-b', 'feat')
  put(d, 'src/shared/util.ts', 'export const u = 2\n'); commit(d)
  const r1 = await first(d, 'arch-size')
  assert.equal(r1.status, 'pass', `file dài sẵn nhưng không đổi: ${JSON.stringify(r1)}`)
  put(d, 'src/features/a/big.ts', `${BIG}export const more = 1\n`)
  const r2 = await first(d, 'arch-size')
  assert.equal(r2.status, 'fail')
  assert.ok(r2.detail.some((l) => l.includes('big.ts')))

  const noBaseline = repo(webProject({ 'src/features/a/big.ts': BIG }))
  git(noBaseline, 'checkout', '-q', '-b', 'feat')
  put(noBaseline, 'src/shared/util.ts', 'export const u = 2\n'); commit(noBaseline)
  assert.equal((await first(noBaseline, 'arch-size')).status, 'fail', 'không baseline ⇒ xét cả file không đổi')

  // mốc rỗng không miễn file nào ⇒ như chưa có mốc (cổng gộp coi thêm mốc rỗng là không nới luật)
  for (const size of [{}, { 'src/x.ts': 'nhiều' }, null]) {
    const empty = repo(webProject({ 'src/features/a/big.ts': BIG, 'docs/arch-baseline.json': BASELINE({ size }) }))
    git(empty, 'checkout', '-q', '-b', 'feat')
    put(empty, 'src/shared/util.ts', 'export const u = 2\n'); commit(empty)
    assert.equal((await first(empty, 'arch-size')).status, 'fail', `mốc size=${JSON.stringify(size)} ⇒ xét cả file không đổi`)
  }

  const noGit = project(webProject({ 'src/features/a/big.ts': BIG, 'docs/arch-baseline.json': BASELINE({ size: { 'src/features/a/old.ts': 500 } }) }))
  assert.equal((await first(noGit, 'arch-size')).status, 'fail', 'không xác định được file đổi ⇒ xét toàn bộ (không bỏ sót)')
})

// --- depcruise ---------------------------------------------------------------------------------------------------------------------------------

test('depcruise: chạy ở gốc dự án với đúng đối số của arch.mjs + err-long; có baseline ⇒ thêm --ignore-known; chưa gen cấu hình ⇒ không đạt kèm lệnh gen', async () => {
  const dir = project(webProject({ '.dependency-cruiser.cjs': 'module.exports = {}\n' }))
  const calls = []
  const exec = async (file, args, o) => { calls.push({ args, cwd: o.cwd }); return OK }
  const r = await first(dir, 'depcruise', { exec })
  assert.equal(r.status, 'pass', JSON.stringify(r))
  assert.deepEqual(calls[0].args, ['--config', '.dependency-cruiser.cjs', '--output-type', 'err-long', '--', 'src'], 'option trước, `--`, rồi mới tới thư mục quét')
  assert.equal(path.resolve(calls[0].cwd), path.resolve(dir))

  const withBase = project(webProject({ '.dependency-cruiser.cjs': 'x', '.dependency-cruiser-known-violations.json': '[]', 'docs/arch-baseline.json': BASELINE({ depcruise: '.dependency-cruiser-known-violations.json' }) }))
  calls.length = 0
  assert.equal((await first(withBase, 'depcruise', { exec })).status, 'pass')
  assert.match(calls[0].args.join(' '), /--ignore-known \.dependency-cruiser-known-violations\.json/)
  assert.equal(calls[0].args.filter((a) => a === '--output-type').length, 1)
  assert.deepEqual(calls[0].args.slice(calls[0].args.indexOf('--')), ['--', 'src'], 'sau `--` chỉ còn thư mục quét')

  calls.length = 0
  const fail = await first(dir, 'depcruise', { exec: async () => ({ ...OK, code: 1, stdout: 'error arch-web-features-a: src/features/a/x.ts → src/features/b/y.ts\n' }) })
  assert.equal(fail.status, 'fail')
  assert.ok(fail.detail.some((l) => l.includes('src/features/b/y.ts')))
  assert.match(fail.fix, /hỏi người dùng/)

  const noCfg = project(webProject())
  const miss = await first(noCfg, 'depcruise', { exec })
  assert.equal(calls.length, 0, 'chưa có cấu hình thì không chạy')
  assert.equal(miss.status, 'fail')
  assert.match(miss.message, /\.dependency-cruiser\.mjs/)
  assert.match(miss.fix, /arch\.mjs gen/)

  // bản kit mới sinh .dependency-cruiser.mjs: đối số trỏ vào nó (có cả .cjs cũ thì .mjs thắng)
  const mjs = project(webProject({ '.dependency-cruiser.mjs': 'export default {}\n', '.dependency-cruiser.cjs': 'module.exports = {}\n' }))
  calls.length = 0
  assert.equal((await first(mjs, 'depcruise', { exec })).status, 'pass')
  assert.deepEqual(calls[0].args.slice(0, 2), ['--config', '.dependency-cruiser.mjs'])

  const noTool = await first(dir, 'depcruise', { which: whichNone })
  assert.equal(noTool.status, 'missing')
  assert.match(noTool.fix, /npm i -D dependency-cruiser/)
  assert.equal(noTool.required, true)
})

test('depcruise: root trong arch.json là dữ liệu không tin cậy — giống option (--exclude, -x), thoát ra ngoài (../x), tuyệt đối (C:/x) ⇒ KHÔNG ĐẠT kèm lời dặn, công cụ KHÔNG được chạy', async () => {
  for (const root of ['--exclude', '-x', '../x', 'C:/x', '/etc']) {
    const dir = project(webProject({ 'docs/arch.json': { ...WEB_ARCH, parts: [{ ...WEB_ARCH.parts[0], root }] }, '.dependency-cruiser.cjs': 'x' }))
    const calls = []
    const r = await first(dir, 'depcruise', { exec: async (file, args) => { calls.push(args); return OK } })
    assert.equal(r.status, 'fail', `${root}: ${JSON.stringify(r)}`)
    assert.ok(r.detail.some((l) => l.includes('"root"')), `${root}: ${r.detail.join('|')}`)
    assert.match(r.fix, /docs\/arch\.json/)
    assert.equal(calls.length, 0, `${root}: công cụ không được chạy`)
  }
})

test('depcruise: arch.json hợp lệ nhưng root có dấu cách / tiếng Việt vẫn chạy bình thường (chỉ chặn dạng nguy hiểm, không chặn tên thư mục lạ)', async () => {
  const root = 'mã nguồn/giao diện'
  const arch = { ...WEB_ARCH, parts: [{ ...WEB_ARCH.parts[0], root, modules: [{ name: 'shared', path: `${root}/shared`, desc: 's', mayDependOn: [] }], shared: [`${root}/shared`] }] }
  const dir = project(webProject({ 'docs/arch.json': arch, '.dependency-cruiser.cjs': 'x' }))
  let seen
  const r = await first(dir, 'depcruise', { exec: async (file, args) => { seen = args; return OK } })
  assert.equal(r.status, 'pass', JSON.stringify(r))
  assert.deepEqual(seen.slice(seen.indexOf('--')), ['--', root])
})

test('depcruise: arch.json chỉ có phần Go ⇒ không hiện; arch.json hỏng ⇒ không đạt; Wails: công cụ cài ở frontend/node_modules vẫn tìm ra, lệnh vẫn chạy ở gốc dự án', async () => {
  assert.deepEqual((await check(project({ 'go.mod': 'module x\n', 'docs/arch.json': goArch('go') }), ['depcruise'])).results, [])
  assert.equal((await first(project(webProject({ 'docs/arch.json': '{ hỏng', '.dependency-cruiser.cjs': 'x' })), 'depcruise')).status, 'fail')
  const wailsArch = { version: 1, parts: [{ name: 'web', stack: 'web', root: 'frontend/src', modules: [{ name: 'shared', path: 'frontend/src/shared', desc: 's', mayDependOn: [] }], shared: ['frontend/src/shared'], limits: {}, forbidden: [] }, ...goArch('go').parts] }
  const dir = project({ 'go.mod': 'module x\n', 'wails.json': '{}', 'frontend/package.json': '{}', 'docs/arch.json': wailsArch, '.dependency-cruiser.cjs': 'x' })
  const cwds = []
  const which = (n, o) => (path.basename(o.cwd) === 'frontend' ? '/f/depcruise' : null)
  const exec = async (file, args, o) => { cwds.push(path.resolve(o.cwd)); return OK }
  const r = await first(dir, 'depcruise', { which, exec })
  assert.equal(r.status, 'pass', JSON.stringify(r))
  assert.deepEqual(cwds, [path.resolve(dir)])
})

const wailsDc = () => {
  const arch = { version: 1, parts: [{ name: 'web', stack: 'web', root: 'frontend/src', modules: [{ name: 'shared', path: 'frontend/src/shared', desc: 's', mayDependOn: [] }], shared: ['frontend/src/shared'], limits: {}, forbidden: [] }, ...goArch('go').parts] }
  return project({ 'go.mod': 'module x\n', 'wails.json': '{}', 'frontend/package.json': '{}', 'frontend/src/shared/u.ts': 'export const u = 1\n', 'docs/arch.json': arch, '.dependency-cruiser.cjs': 'x' })
}

test('depcruise: bản cài trong thư mục của phần web (frontend/node_modules/.bin) thắng bản global ở PATH — tìm theo thứ tự thư mục phần → gốc dự án → PATH', async () => {
  const dir = wailsDc()
  let used
  const which = (n, o) => (path.basename(o.cwd) === 'frontend' ? '/du-an/frontend/node_modules/.bin/depcruise' : '/global/bin/depcruise')
  const r = await first(dir, 'depcruise', { which, exec: async (file) => { used = file; return OK } })
  assert.equal(r.status, 'pass', JSON.stringify(r))
  assert.equal(used, '/du-an/frontend/node_modules/.bin/depcruise')
  const onlyGlobal = []
  await first(dir, 'depcruise', { which: () => '/global/bin/depcruise', exec: async (file) => { onlyGlobal.push(file); return OK } })
  assert.deepEqual(onlyGlobal, ['/global/bin/depcruise'], 'phần không cài riêng ⇒ vẫn dùng bản có sẵn')
})

test('depcruise: tìm công cụ THẬT trên đĩa — frontend/node_modules/.bin/depcruise thắng bản trong PATH, bản của gốc dự án thắng PATH', async () => {
  const ext = IS_WIN ? '.cmd' : ''
  const globalDir = project({ [`depcruise${ext}`]: 'x' }, 'flow check global ')
  const dir = wailsDc()
  put(dir, `frontend/node_modules/.bin/depcruise${ext}`, 'x')
  if (!IS_WIN) for (const f of [path.join(globalDir, 'depcruise'), path.join(dir, 'frontend', 'node_modules', '.bin', 'depcruise')]) fs.chmodSync(f, 0o755)
  const env = { PATH: globalDir, PATHEXT: process.env.PATHEXT ?? '.COM;.EXE;.BAT;.CMD', NO_COLOR: '1' }
  const seen = []
  const exec = async (file) => { seen.push(path.resolve(file)); return OK }
  const r = (await runChecks({ dir, checkers: only('depcruise'), env, exec })).results[0]
  assert.equal(r.status, 'pass', JSON.stringify(r))
  assert.deepEqual(seen, [path.join(dir, 'frontend', 'node_modules', '.bin', `depcruise${ext}`)])
  fs.unlinkSync(path.join(dir, 'frontend', 'node_modules', '.bin', `depcruise${ext}`))
  put(dir, `node_modules/.bin/depcruise${ext}`, 'x')
  if (!IS_WIN) fs.chmodSync(path.join(dir, 'node_modules', '.bin', 'depcruise'), 0o755)
  seen.length = 0
  await runChecks({ dir, checkers: only('depcruise'), env, exec })
  assert.deepEqual(seen, [path.join(dir, 'node_modules', '.bin', `depcruise${ext}`)], 'bản ở gốc dự án thắng PATH')
})

test('depcruise: chưa cài ở đâu cả ⇒ THIẾU, lệnh cài ghim typescript bản depcruise đọc được và nói cài ở thư mục có package.json của phần web', async () => {
  const r = await first(wailsDc(), 'depcruise', { which: whichNone })
  assert.equal(r.status, 'missing')
  assert.match(r.fix, /npm i -D dependency-cruiser@\^18 typescript@\^6/)
  assert.match(r.fix, /package\.json/)
})

const ENGINE_MSG ='ERROR: Your node version (25.2.1) is not supported. dependency-cruiser\n       follows the node.js release cycle and runs on these node versions:\n       ^22||^24||>=26\n       See https://nodejs.org/en/about/releases/ for details.\n'

test('depcruise: Node của máy ngoài "engines" của dependency-cruiser ⇒ THIẾU (không phải KHÔNG ĐẠT) kèm lời đời thường; lỗi khác vẫn KHÔNG ĐẠT', async () => {
  const dir = project(webProject({ '.dependency-cruiser.cjs': 'x' }))
  for (const where of ['stdout', 'stderr']) {
    const r = await first(dir, 'depcruise', { exec: async () => ({ ...OK, code: 1, [where]: ENGINE_MSG }) })
    assert.equal(r.status, 'missing', `${where}: ${JSON.stringify(r)}`)
    assert.equal(r.message, 'Máy kiểm kiến trúc web cần Node 22, Node 24 LTS hoặc Node 26 trở lên; máy đang dùng Node 25.2.1.')
    assert.match(r.fix, /Node 22/)
    assert.match(r.fix, /Node 24/)
    assert.equal(r.required, true, 'vẫn là THIẾU bắt buộc: chặn cho tới khi có Node phù hợp')
  }
  const other = await first(dir, 'depcruise', { exec: async () => ({ ...OK, code: 1, stderr: 'Error: Cannot find module "typescript"\n' }) })
  assert.equal(other.status, 'fail', 'lỗi khác không bị nhầm thành THIẾU')
  assert.equal((await first(dir, 'depcruise', { exec: async () => ({ ...OK, code: 0, stdout: 'ghi chú: Your node version (25.2.1) is not supported (chỉ là chữ)\n' }) })).status, 'pass', 'thoát 0 là đạt, không soi chữ')
})

const DC_NOTHING = '✔ no dependency violations found (0 modules, 0 dependencies cruised)\n'
const DC_NO_TS = '  ‼ missing-typescript-transpiler: TypeScript chưa cài\n'

test('depcruise: dự án có file .ts/.tsx mà depcruise cruise 0 module (hoặc báo thiếu typescript — depcruise cài global không thấy TypeScript của dự án) ⇒ THIẾU kèm lệnh cài trong dự án, KHÔNG tính ĐẠT', async () => {
  const dir = project(webProject({ '.dependency-cruiser.cjs': 'x' }))
  for (const stdout of [DC_NOTHING, `${DC_NO_TS}${DC_NOTHING}`, `✔ no dependency violations found (5 modules, 3 dependencies cruised)\n${DC_NO_TS}`]) {
    const r = await first(dir, 'depcruise', { exec: async () => ({ ...OK, stdout }) })
    assert.equal(r.status, 'missing', `${JSON.stringify(stdout)} → ${JSON.stringify(r)}`)
    assert.equal(r.required, true)
    assert.match(r.message, /TypeScript|typescript/)
    assert.match(r.fix, /pnpm add -D dependency-cruiser@\^18 typescript@\^6/, 'ghim typescript bản depcruise đọc được (typescript 7 trở lên thì depcruise không đọc được)')
    assert.match(r.fix, /npm i -D dependency-cruiser@\^18 typescript@\^6/)
    assert.match(r.fix, /package\.json/, 'cài ở thư mục của phần web (vd frontend/), không phải thư mục nào cũng được')
  }
  const ok = await first(dir, 'depcruise', { exec: async () => ({ ...OK, stdout: '✔ no dependency violations found (12 modules, 31 dependencies cruised)\n' }) })
  assert.equal(ok.status, 'pass', 'có module được cruise ⇒ đạt như thường')
  const jsOnly = project({ 'package.json': '{}', 'docs/arch.json': WEB_ARCH, 'docs/ARCHITECTURE.md': CODEMAP, 'src/features/a/index.js': 'export const a = 1\n', 'src/shared/util.js': 'export const u = 1\n', '.dependency-cruiser.cjs': 'x' })
  const js = await first(jsOnly, 'depcruise', { exec: async () => ({ ...OK, stdout: DC_NOTHING }) })
  assert.equal(js.status, 'pass', 'dự án thuần JS: 0 module không do thiếu TypeScript ⇒ không bắt')
})

test('arch.json hỏng ⇒ báo MỘT lần ở checker arch đầu tiên; arch-size, depcruise, go-arch-lint BỎ QUA kèm lý do (không lặp khối lỗi 4 lần); chỉ chạy một checker arch riêng lẻ thì nó vẫn tự báo', async () => {
  const dir = project(webProject({ 'docs/arch.json': { version: 1, parts: [{ name: 'web', stack: 'web', root: '--exclude' }] }, '.dependency-cruiser.cjs': 'x' }))
  const rep = await check(dir, ['arch-sync', 'arch-size', 'depcruise', 'go-arch-lint'])
  const by = Object.fromEntries(rep.results.map((r) => [r.id, r]))
  assert.equal(by['arch-sync'].status, 'fail')
  assert.ok(by['arch-sync'].detail.some((l) => l.includes('"root"')))
  for (const id of ['arch-size', 'depcruise', 'go-arch-lint']) {
    assert.equal(by[id].status, 'skip', `${id}: ${JSON.stringify(by[id])}`)
    assert.match(by[id].message, /docs\/arch\.json/)
    assert.match(by[id].message, /arch-sync/, 'nói rõ lỗi đã báo ở dòng nào')
    assert.deepEqual(by[id].detail, [])
  }
  assert.equal(rep.ok, false, 'vẫn KHÔNG ĐẠT tổng thể')
  assert.equal((await first(dir, 'depcruise')).status, 'fail')
  assert.equal((await first(dir, 'arch-size')).status, 'fail')
})

// Môi trường chạy depcruise THẬT: Node của máy đủ mới thì dùng luôn; không thì thử Node trong FLOW_DEPCRUISE_NODE_DIR hoặc bộ chạy sẵn có của Codex (đặt lên đầu PATH); không có ⇒ null.
const DC_ENV = (() => {
  if (!findTool('depcruise', { cwd: HERE, env: process.env })) return null
  const works = (env) => { const v = spawnSync('depcruise', ['--version'], { env, encoding: 'utf8', shell: IS_WIN, windowsHide: true }); return v.status === 0 && !/is not supported/i.test(`${v.stdout}${v.stderr}`) }
  if (works(process.env)) return process.env
  const exe = IS_WIN ? 'node.exe' : 'node'
  for (const d of [process.env.FLOW_DEPCRUISE_NODE_DIR, path.join(os.homedir(), '.cache', 'codex-runtimes', 'codex-primary-runtime', 'dependencies', 'node', 'bin')].filter(Boolean)) {
    if (!fs.existsSync(path.join(d, exe))) continue
    const env = { ...process.env }
    const k = Object.keys(env).find((x) => x.toLowerCase() === 'path') ?? 'PATH'
    env[k] = `${d}${path.delimiter}${env[k] ?? ''}`
    if (works(env)) return env
  }
  return null
})()

test('depcruise THẬT + TypeScript: dự án có .ts mà depcruise không thấy TypeScript của dự án (cài global) ⇒ THIẾU kèm lệnh cài trong dự án, KHÔNG ĐẠT giả "0 modules"; thấy TypeScript ⇒ đạt', { skip: DC_ENV ? false : 'không có depcruise chạy được (cần Node 22/24/26+; đặt FLOW_DEPCRUISE_NODE_DIR) — bỏ qua test thật' }, async () => {
  const dir = project({ 'package.json': '{}', 'docs/arch.json': WEB_ARCH, 'docs/ARCHITECTURE.md': CODEMAP, 'src/features/a/index.ts': 'export const a: number = 1\n', 'src/shared/util.ts': 'export const u: number = 1\n' })
  gen(dir)
  const r = (await runChecks({ dir, checkers: only('depcruise'), env: { ...DC_ENV, NO_COLOR: '1' } })).results[0]
  assert.ok(['missing', 'pass'].includes(r.status), JSON.stringify(r))
  if (r.status === 'missing') {
    assert.match(r.message, /TypeScript/)
    assert.match(r.fix, /pnpm add -D dependency-cruiser@\^18 typescript@\^6/)
    assert.equal(r.required, true)
  }
})

// Cần một thư mục node_modules CÓ SẴN trên máy chứa dependency-cruiser 18 và typescript dưới 7 (kit không cài gì): đặt FLOW_DEPCRUISE_LOCAL_MODULES=<đường dẫn node_modules>.
// Test nối nó thành frontend/node_modules (junction) của một dự án Wails — đúng tình huống "depcruise cài riêng trong frontend/" — trong khi bản global vẫn nằm trên PATH.
const LOCAL_MODULES = process.env.FLOW_DEPCRUISE_LOCAL_MODULES
const LOCAL_SKIP = DC_ENV && LOCAL_MODULES && fs.existsSync(path.join(LOCAL_MODULES, 'dependency-cruiser')) && fs.existsSync(path.join(LOCAL_MODULES, 'typescript'))
  ? false
  : 'cần FLOW_DEPCRUISE_LOCAL_MODULES=<node_modules có dependency-cruiser 18 + typescript dưới 7> và depcruise chạy được — bỏ qua test thật'

test('Wails THẬT: frontend/ có tsconfig.json và depcruise cài RIÊNG trong frontend/ (bản global vẫn trên PATH) ⇒ dùng bản của frontend, hết lỗi TS18003, sạch ⇒ đạt, feature b import a ⇒ bị bắt', { skip: LOCAL_SKIP }, async () => {
  const tsconfig = '{"compilerOptions":{"target":"es2022","module":"esnext","moduleResolution":"bundler","strict":true,"skipLibCheck":true,"noEmit":true},"include":["src"]}'
  const dir = project({
    'go.mod': 'module example.com/app\n\ngo 1.21\n', 'wails.json': '{}', 'frontend/package.json': '{}', 'frontend/tsconfig.json': tsconfig,
    'frontend/src/features/a/index.ts': 'export const a: number = 1\n', 'frontend/src/features/b/index.ts': 'export const b: number = 2\n', 'frontend/src/shared/u.ts': 'export const s: number = 0\n',
    'internal/billing/domain/d.go': 'package domain\n',
  })
  const link = path.join(dir, 'frontend', 'node_modules')
  fs.symlinkSync(LOCAL_MODULES, link, 'junction')
  try {
    init(dir, { stack: 'wails' })
    gen(dir)
    const run = async () => (await runChecks({ dir, checkers: only('depcruise'), env: { ...DC_ENV, NO_COLOR: '1' } })).results[0]
    const ok = await run()
    assert.doesNotMatch(JSON.stringify(ok), /TS18003|No inputs were found/)
    assert.equal(ok.status, 'pass', JSON.stringify(ok))
    put(dir, 'frontend/src/features/b/index.ts', "import { a } from '../a'\nexport const b: number = a\n")
    const bad = await run()
    assert.equal(bad.status, 'fail', JSON.stringify(bad))
    assert.match(bad.detail.join('\n'), /arch-web-features-b/)
  } finally {
    fs.rmdirSync(link) // chỉ gỡ liên kết, không đụng thư mục đích
  }
})

test('depcruise THẬT trên máy này: chạy được ⇒ đạt; Node của máy không được hỗ trợ ⇒ THIẾU nêu đúng phiên bản Node, không bao giờ KHÔNG ĐẠT vì môi trường', { skip: findTool('depcruise') ? false : 'máy không có depcruise (npm i -D dependency-cruiser) — bỏ qua test thật' }, async () => {
  const dir = project({ 'package.json': '{}', 'docs/arch.json': WEB_ARCH, 'docs/ARCHITECTURE.md': CODEMAP, 'src/features/a/index.js': 'export const a = 1\n', 'src/shared/util.js': 'export const u = 1\n' })
  gen(dir)
  const r = (await runChecks({ dir, checkers: only('depcruise') })).results[0]
  assert.ok(['pass', 'missing'].includes(r.status), JSON.stringify(r))
  if (r.status === 'missing') assert.ok(r.message.includes(`Node ${process.versions.node}.`), r.message)
})

// --- go-arch-lint ------------------------------------------------------------------------------------------------------------------------------

const GAL =(...deps) => JSON.stringify({ Type: 'models.Check', Payload: { ArchHasWarnings: deps.length > 0, ArchWarningsDeps: deps.map(([c, f, i]) => ({ ComponentName: c, FileRelativePath: f, ResolvedImportName: i })), ArchWarningsNotMatched: [], ArchWarningsDeepScan: [] } })
const goLintProject = (extra = {}) => ({ 'go.mod': 'module x\n', 'docs/arch.json': goArch('go'), '.go-arch-lint.yml': 'version: 3\n', ...extra })

test('go-arch-lint: sạch ⇒ đạt; vi phạm mới ⇒ không đạt liệt kê; vi phạm đã chốt trong baseline ⇒ không tính; vi phạm mới lẫn cũ ⇒ chỉ báo cái mới', async () => {
  const oldV = GAL(['user', 'internal/user/a.go', 'x/internal/store'])
  const newV = GAL(['user', 'internal/user/a.go', 'x/internal/store'], ['user', 'internal/user/b.go', 'x/internal/transport'])
  const calls = []
  const run = (out, code) => async (file, args, o) => { calls.push({ args, cwd: o.cwd }); return { ...OK, code, stdout: out } }
  const d = project(goLintProject())
  assert.equal((await first(d, 'go-arch-lint', { exec: run(GAL(), 0) })).status, 'pass')
  assert.deepEqual(calls[0].args, ['check', '--json'])
  assert.equal(path.resolve(calls[0].cwd), path.resolve(d))
  const bad = await first(d, 'go-arch-lint', { exec: run(oldV, 1) })
  assert.equal(bad.status, 'fail')
  assert.ok(bad.detail.some((l) => l.includes('internal/user/a.go')), bad.detail.join('|'))
  assert.match(bad.fix, /hỏi người dùng/)

  const keys = newGoArchViolations(project(), oldV)
  assert.equal(keys.length, 1)
  const based = project(goLintProject({ 'docs/arch-baseline.json': BASELINE({ go: { newFromRev: null, archLint: keys } }) }))
  assert.equal((await first(based, 'go-arch-lint', { exec: run(oldV, 1) })).status, 'pass', 'vi phạm cũ đã chốt')
  const mixed = await first(based, 'go-arch-lint', { exec: run(newV, 1) })
  assert.equal(mixed.status, 'fail')
  assert.ok(mixed.detail.some((l) => l.includes('b.go')))
  assert.ok(!mixed.detail.some((l) => l.includes('a.go')), 'vi phạm cũ không được báo lại')
})

test('go-arch-lint: lỗi cấu hình (không ra kết quả đọc được) KHÔNG được coi là "toàn vi phạm cũ"; chưa gen .go-arch-lint.yml ⇒ không đạt kèm lệnh gen; thiếu công cụ ⇒ THIẾU + lệnh cài', async () => {
  const keys = newGoArchViolations(project(), GAL(['user', 'internal/user/a.go', 'x/internal/store']))
  const based = project(goLintProject({ 'docs/arch-baseline.json': BASELINE({ go: { newFromRev: null, archLint: keys } }) }))
  const crashed = await first(based, 'go-arch-lint', { exec: async () => ({ ...OK, code: 1, stderr: 'error: parse arch file: yaml: line 3' }) })
  assert.equal(crashed.status, 'fail')
  assert.ok(crashed.detail.some((l) => l.includes('yaml')))
  const refused = JSON.stringify({ Type: 'models.Check', Payload: { ExecutionWarnings: [{ Text: "($.deps) deps is required", File: '', Line: 0, Offset: 0 }], ArchHasWarnings: false, ArchWarningsDeps: [], ArchWarningsNotMatched: [], ArchWarningsDeepScan: [] } })
  const rejected = await first(based, 'go-arch-lint', { exec: async () => ({ ...OK, code: 1, stdout: refused }) })
  assert.equal(rejected.status, 'fail', 'công cụ từ chối cấu hình ⇒ không đạt')
  assert.ok(rejected.detail.some((l) => l.includes('deps is required')))
  assert.match(rejected.fix, /arch\.mjs gen/)
  const { '.go-arch-lint.yml': _gen, ...withoutCfg } = goLintProject()
  const noCfg = await first(project(withoutCfg), 'go-arch-lint')
  assert.equal(noCfg.status, 'fail')
  assert.match(noCfg.fix, /arch\.mjs gen/)
  const miss = await first(project(goLintProject()), 'go-arch-lint', { which: whichNone })
  assert.equal(miss.status, 'missing')
  assert.match(miss.fix, /go install github\.com\/fe3dback\/go-arch-lint@latest/)
  assert.deepEqual((await check(project(webProject()), ['go-arch-lint'])).results, [], 'arch.json không có phần Go ⇒ không hiện')
})

test('go-arch-lint: nhiều phần Go ⇒ mỗi phần một lệnh (phần sau dùng --arch-file), lỗi ghi rõ phần nào', async () => {
  const dir = project({ 'go.mod': 'module x\n', 'docs/arch.json': goArch('go', 'agent'), '.go-arch-lint.yml': 'v', '.go-arch-lint.agent.yml': 'v' })
  const calls = []
  const exec = async (file, args) => { calls.push(args); return calls.length === 2 ? { ...OK, code: 1, stdout: GAL(['user', 'agent/user/a.go', 'x/agent/store']) } : { ...OK, stdout: GAL() } }
  const r = await first(dir, 'go-arch-lint', { exec })
  assert.equal(calls.length, 2)
  assert.deepEqual(calls[0], ['check', '--json'])
  assert.deepEqual(calls[1], ['check', '--json', '--arch-file', '.go-arch-lint.agent.yml'])
  assert.equal(r.status, 'fail')
  assert.match(`${r.message} ${r.detail.join(' ')}`, /agent/)
})

// --- golangci-lint + baseline ------------------------------------------------------------------------------------------------------------------

test('golangci-lint: baseline có go.newFromRev ⇒ thêm --new-from-rev; không baseline / rev lạ ⇒ lệnh cũ nguyên vẹn', async () => {
  const seen = []
  const exec = async (file, args) => { seen.push(args); return OK }
  const sha = 'a1b2c3d4e5f60718293a4b5c6d7e8f9012345678'
  await first(project({ 'go.mod': 'module x\n' }), 'golangci-lint', { exec })
  await first(project({ 'go.mod': 'module x\n', 'docs/arch-baseline.json': BASELINE({ go: { newFromRev: sha, archLint: [] } }) }), 'golangci-lint', { exec })
  await first(project({ 'go.mod': 'module x\n', 'docs/arch-baseline.json': BASELINE({ go: { newFromRev: '$(evil); x', archLint: [] } }) }), 'golangci-lint', { exec })
  await first(project({ 'go.mod': 'module x\n', 'docs/arch-baseline.json': BASELINE({ go: null }) }), 'golangci-lint', { exec })
  assert.deepEqual(seen[0], ['run', './...'])
  assert.deepEqual(seen[1], ['run', `--new-from-rev=${sha}`, '--', './...'], 'option trước, `--`, rồi mới tới đích quét')
  assert.deepEqual(seen[2], ['run', './...'], 'rev không phải mã commit ⇒ bỏ qua')
  assert.deepEqual(seen[3], ['run', './...'])
})

const REAL_GOLANGCI = findTool('golangci-lint', { cwd: HERE, env: process.env })
const REAL_GO = findTool('go', { cwd: HERE, env: process.env })

test('golangci-lint THẬT + baseline: lỗi cũ lúc chốt mốc không báo, lỗi mới cùng loại báo; không baseline thì báo cả hai', { skip: REAL_GOLANGCI && REAL_GO ? false : 'máy không có golangci-lint/go' }, async () => {
  const cacheDir = project({}, 'golangci cache ')
  const env = { ...process.env, NO_COLOR: '1', GOLANGCI_LINT_CACHE: cacheDir }
  const d = repo({ 'go.mod': 'module example.com/x\n\ngo 1.21\n', 'main.go': 'package main\n\nfunc main() {}\n\nfunc oldUnused() {}\n' })
  const rev = git(d, 'rev-parse', 'HEAD')
  put(d, 'docs/arch-baseline.json', `${JSON.stringify(BASELINE({ go: { newFromRev: rev, archLint: [] } }))}\n`)
  commit(d)
  git(d, 'checkout', '-q', '-b', 'feat')
  put(d, 'extra.go', 'package main\n\nfunc newUnused() {}\n')
  commit(d)
  const withBase = await runChecks({ dir: d, checkers: only('golangci-lint'), env })
  const r = withBase.results[0]
  assert.equal(r.status, 'fail', JSON.stringify(r))
  const text = r.detail.join('\n')
  assert.match(text, /newUnused/)
  assert.ok(!/oldUnused/.test(text), `lỗi cũ không được báo: ${text}`)
  fs.unlinkSync(path.join(d, 'docs', 'arch-baseline.json'))
  const noBase = (await runChecks({ dir: d, checkers: only('golangci-lint'), env })).results[0]
  assert.match(noBase.detail.join('\n'), /oldUnused/, 'không baseline ⇒ báo cả lỗi cũ')
})

// --- oasdiff -----------------------------------------------------------------------------------------------------------------------------------

const OAS_OLD = 'openapi: 3.0.0\ninfo: {title: t, version: "1"}\npaths:\n  /a:\n    get:\n      responses:\n        "200": {description: ok}\n'
const OAS_NEW = `${OAS_OLD}  /b:\n    get:\n      responses:\n        "200": {description: ok}\n`

test('oasdiff: lấy bản ở nhánh chính ra file tạm, chạy `oasdiff breaking --fail-on ERR <cũ> <mới>`, xong xoá file tạm', async () => {
  const d = repo({ 'openapi.yaml': OAS_OLD })
  git(d, 'checkout', '-q', '-b', 'feat')
  put(d, 'openapi.yaml', OAS_NEW)
  let seen
  const exec = async (file, args, o) => { seen = { args, old: fs.readFileSync(args[4], 'utf8').replace(/\r\n/g, '\n'), cwd: o.cwd }; return OK }
  const r = await first(d, 'oasdiff', { exec })
  assert.equal(r.status, 'pass', JSON.stringify(r))
  assert.deepEqual(seen.args.slice(0, 4), ['breaking', '--fail-on', 'ERR', '--'], 'option trước, `--`, rồi mới tới hai file')
  assert.equal(seen.args[5], 'openapi.yaml')
  assert.equal(seen.args.length, 6)
  assert.equal(seen.old, OAS_OLD, 'bản cũ lấy từ nhánh chính')
  assert.ok(seen.args[4].endsWith('.yaml'))
  assert.equal(path.resolve(seen.cwd), path.resolve(d))
  assert.ok(!fs.existsSync(seen.args[4]), 'file tạm đã xoá')
  assert.equal(git(d, 'status', '--porcelain').split('\n').filter((l) => !l.includes('openapi.yaml')).join(''), '', 'không để rác trong dự án')
})

test('oasdiff: exit 1 ⇒ không đạt kèm lời dặn giữ tương thích; thiếu công cụ ⇒ THIẾU + lệnh cài; file api/openapi.json cũng được nhận', async () => {
  const d = repo({ 'api/openapi.json': '{"openapi":"3.0.0","paths":{}}' })
  git(d, 'checkout', '-q', '-b', 'feat')
  put(d, 'api/openapi.json', '{"openapi":"3.0.0","paths":{"/x":{}}}')
  let tmpOld
  const bad = await first(d, 'oasdiff', { exec: async (f, a) => { tmpOld = a[4]; return { ...OK, code: 1, stdout: `error\t[response-property-removed] at ${a[4]}\n` } } })
  assert.equal(bad.status, 'fail')
  assert.ok(bad.detail.some((l) => l.includes('response-property-removed')))
  assert.ok(bad.detail.some((l) => l.includes('main:api/openapi.json')), `đường dẫn file tạm phải đổi thành "main:<file>": ${bad.detail.join('|')}`)
  assert.ok(!bad.detail.join('').includes(tmpOld))
  assert.match(bad.fix, /tương thích/)
  const miss = await first(d, 'oasdiff', { which: whichNone })
  assert.equal(miss.status, 'missing')
  assert.match(miss.fix, /oasdiff/)
  assert.equal(miss.required, true)
})

test('oasdiff: chỉ chạy khi file có thay đổi — không đổi / file mới chưa có ở nhánh chính / không tìm được nhánh chính ⇒ BỎ QUA có lý do (không THIẾU dù máy chưa cài); không có openapi ⇒ không hiện', async () => {
  const ran = []
  const exec = async () => { ran.push(1); return OK }
  const same = repo({ 'openapi.yaml': OAS_OLD })
  git(same, 'checkout', '-q', '-b', 'feat')
  const r1 = await first(same, 'oasdiff', { exec, which: whichNone })
  assert.equal(r1.status, 'skip')
  assert.match(r1.message, /không đổi/)

  const fresh = repo({ 'a.txt': '1' })
  git(fresh, 'checkout', '-q', '-b', 'feat')
  put(fresh, 'openapi.yml', OAS_OLD)
  const r2 = await first(fresh, 'oasdiff', { exec, which: whichNone })
  assert.equal(r2.status, 'skip')
  assert.match(r2.message, /mới/)

  const noGit = project({ 'openapi.yaml': OAS_OLD })
  const r3 = await first(noGit, 'oasdiff', { exec, which: whichNone })
  assert.equal(r3.status, 'skip')
  assert.match(r3.message, /--base/)

  assert.deepEqual((await check(project({ 'package.json': '{}' }), ['oasdiff'])).results, [])
  assert.equal(ran.length, 0)
})

test('oasdiff: --base chọn nhánh chính tuỳ ý (repo không có main/master)', async () => {
  const d = repo({ 'openapi.yaml': OAS_OLD }, 'trunk')
  git(d, 'checkout', '-q', '-b', 'feat')
  put(d, 'openapi.yaml', OAS_NEW)
  assert.equal((await first(d, 'oasdiff')).status, 'skip', 'không có main/master và không truyền --base')
  const r = await first(d, 'oasdiff', { base: 'trunk' })
  assert.equal(r.status, 'pass', JSON.stringify(r))
})

// --- squawk ------------------------------------------------------------------------------------------------------------------------------------

const MIG = 'supabase/migrations'

test('squawk: chạy trên migration .sql đổi so với nhánh chính (đã commit lẫn chưa theo dõi), không đụng migration cũ và .sql khác', async () => {
  const d = repo({ [`${MIG}/001_init.sql`]: 'create table t (id int);\n', 'db/queries.sql': 'select 1;\n' })
  git(d, 'checkout', '-q', '-b', 'feat')
  put(d, `${MIG}/002_add.sql`, 'alter table t add column x int;\n'); commit(d)
  put(d, `${MIG}/003_more.sql`, 'alter table t add column y int;\n')
  put(d, 'db/queries.sql', 'select 2;\n')
  let args
  const r = await first(d, 'squawk', { exec: async (f, a) => { args = a; return OK } })
  assert.equal(r.status, 'pass', JSON.stringify(r))
  const at = args.indexOf('--')
  assert.ok(at > 0, '`--` ngăn cách option với danh sách file')
  assert.ok(args.slice(0, at).every((a) => /^--exclude=[a-z-]+$/.test(a)), `trước -- chỉ có --exclude: ${args.slice(0, at)}`)
  assert.deepEqual(args.slice(at + 1).sort(), [`${MIG}/002_add.sql`, `${MIG}/003_more.sql`])
})

test('squawk: chỉ giữ luật về khoá bảng / mất dữ liệu — bỏ các luật kiểu hình thức (require-lock-timeout, require-statement-timeout, prefer-robust-stmts) vốn làm migration an toàn cũng đỏ; luật nguy hiểm (ban-drop-column…) không bị bỏ', async () => {
  const d = repo({ 'a.txt': '1' })
  git(d, 'checkout', '-q', '-b', 'feat')
  put(d, `${MIG}/001_x.sql`, 'alter table t add column x int;\n')
  let args
  await first(d, 'squawk', { exec: async (f, a) => { args = a; return OK } })
  const excluded = args.filter((a) => a.startsWith('--exclude=')).map((a) => a.slice('--exclude='.length)).sort()
  assert.deepEqual(excluded, ['prefer-robust-stmts', 'require-lock-timeout', 'require-statement-timeout'])
})

test('squawk: file migration nằm trong thư mục tên giống option (--evil/migrations/…) ⇒ vẫn là đối số vị trí sau `--`, không bị hiểu thành cờ', async () => {
  const d = repo({ 'a.txt': '1' })
  git(d, 'checkout', '-q', '-b', 'feat')
  put(d, '--evil/migrations/001_x.sql', 'select 1;\n')
  let args
  const r = await first(d, 'squawk', { exec: async (f, a) => { args = a; return OK } })
  assert.equal(r.status, 'pass', JSON.stringify(r))
  assert.deepEqual(args.slice(args.indexOf('--')), ['--', '--evil/migrations/001_x.sql'])
})

// --- squawk chỉ cho Postgres: migration D1 (SQLite, công thức cloudflare-d1) bị bỏ qua kèm lý do -----------------------------------------

const D1_SQL = 'create table todos (id integer primary key autoincrement, title text not null);\n'
const WRANGLER_D1_TOML = 'name = "app"\nmain = "worker/index.ts"\n\n[[d1_databases]]\nbinding = "DB"\ndatabase_name = "app-db"\ndatabase_id = "abc"\n'
const squawkRuns = async (d, extra) => {
  const calls = []
  const r = await first(d, 'squawk', { exec: async (f, a) => { calls.push(a); return OK }, ...extra })
  return { r, files: calls.length ? calls[0].slice(calls[0].indexOf('--') + 1).sort() : [] }
}

test('squawk: dự án D1 (wrangler.toml có [[d1_databases]]) + migrations/*.sql mới ⇒ BỎ QUA có lý do, squawk không được chạy (cú pháp SQLite không phải Postgres)', async () => {
  const d = repo({ 'wrangler.toml': WRANGLER_D1_TOML, 'a.txt': '1' })
  git(d, 'checkout', '-q', '-b', 'feat')
  put(d, 'migrations/0001_init.sql', D1_SQL)
  const { r, files } = await squawkRuns(d)
  assert.equal(r.status, 'skip', JSON.stringify(r))
  assert.match(r.message, /D1/)
  assert.match(r.message, /Postgres/)
  assert.deepEqual(files, [], 'không chạy squawk')
})

test('squawk: wrangler.jsonc (có comment, dấu phẩy cuối, URL có //) và wrangler.json cũng nhận ra D1', async () => {
  const jsonc = '{\n  // Worker\n  "name": "app", "route": "https://x.example/*",\n  "d1_databases": [ { "binding": "DB", "database_name": "d", "database_id": "i", }, ], /* hết */\n}\n'
  for (const [file, text] of [['wrangler.jsonc', jsonc], ['wrangler.json', JSON.stringify({ name: 'app', d1_databases: [{ binding: 'DB', database_name: 'd', database_id: 'i' }] })]]) {
    const d = repo({ [file]: text, 'a.txt': '1' })
    git(d, 'checkout', '-q', '-b', 'feat')
    put(d, 'migrations/0001_init.sql', D1_SQL)
    const { r, files } = await squawkRuns(d)
    assert.equal(r.status, 'skip', `${file}: ${JSON.stringify(r)}`)
    assert.deepEqual(files, [], file)
  }
})

test('squawk: migrations_dir khai trong wrangler ⇒ thư mục đó là của D1 (bỏ qua), còn migrations/ mặc định không phải của D1 nữa (vẫn quét)', async () => {
  const toml = 'name = "app"\n\n[[d1_databases]]\nbinding = "DB"\ndatabase_name = "d"\ndatabase_id = "i"\nmigrations_dir = "db/migrations"\n'
  const d = repo({ 'wrangler.toml': toml, 'a.txt': '1' })
  git(d, 'checkout', '-q', '-b', 'feat')
  put(d, 'db/migrations/0001_init.sql', D1_SQL)
  assert.equal((await squawkRuns(d)).r.status, 'skip')
  put(d, 'migrations/001_pg.sql', 'alter table t add column x text;\n')
  const both = await squawkRuns(d)
  assert.equal(both.r.status, 'pass', JSON.stringify(both.r))
  assert.deepEqual(both.files, ['migrations/001_pg.sql'])
})

test('squawk: wrangler đặt ở thư mục con (apps/api) ⇒ chỉ migrations của chính thư mục đó là D1; D1 khai trong [env.*] cũng tính', async () => {
  const d = repo({ 'apps/api/wrangler.toml': 'name = "api"\n\n[[env.production.d1_databases]]\nbinding = "DB"\ndatabase_name = "d"\ndatabase_id = "i"\n', 'a.txt': '1' })
  git(d, 'checkout', '-q', '-b', 'feat')
  put(d, 'apps/api/migrations/0001_init.sql', D1_SQL)
  assert.equal((await squawkRuns(d)).r.status, 'skip')
  put(d, 'apps/web/migrations/001_pg.sql', 'alter table t add column x text;\n')
  const both = await squawkRuns(d)
  assert.deepEqual(both.files, ['apps/web/migrations/001_pg.sql'])
})

test('squawk: Supabase (supabase/migrations/*.sql) VẪN bị quét kể cả khi dự án cũng có wrangler D1 ở thư mục khác; wrangler không có d1_databases hay file hỏng ⇒ không bỏ qua', async () => {
  const d = repo({ 'wrangler.toml': WRANGLER_D1_TOML, 'a.txt': '1' })
  git(d, 'checkout', '-q', '-b', 'feat')
  put(d, `${MIG}/002_add.sql`, 'alter table t add column x int;\n')
  put(d, 'migrations/0001_init.sql', D1_SQL)
  const mixed = await squawkRuns(d)
  assert.equal(mixed.r.status, 'pass', JSON.stringify(mixed.r))
  assert.deepEqual(mixed.files, [`${MIG}/002_add.sql`], 'chỉ file Supabase đi vào squawk')
  const plain = repo({ 'wrangler.toml': 'name = "app"\nmain = "worker/index.ts"\n', 'a.txt': '1' })
  git(plain, 'checkout', '-q', '-b', 'feat')
  put(plain, 'migrations/001_pg.sql', 'alter table t add column x text;\n')
  assert.deepEqual((await squawkRuns(plain)).files, ['migrations/001_pg.sql'], 'Worker không có D1 ⇒ migrations/ là Postgres')
  const broken = repo({ 'wrangler.jsonc': '{ "d1_databases": [ { oops', 'a.txt': '1' })
  git(broken, 'checkout', '-q', '-b', 'feat')
  put(broken, 'migrations/001_pg.sql', 'alter table t add column x text;\n')
  assert.deepEqual((await squawkRuns(broken)).files, ['migrations/001_pg.sql'], 'không đọc được wrangler ⇒ không dám bỏ qua')
})

const REAL_SQUAWK = findTool('squawk', { cwd: HERE, env: process.env })

test('squawk THẬT: migration an toàn (thêm cột) ⇒ đạt; DROP COLUMN ⇒ không đạt (ban-drop-column); thư mục tên --evil không làm squawk hiểu nhầm là cờ', { skip: REAL_SQUAWK ? false : 'máy không có squawk (npm i -g squawk-cli) — bỏ qua test thật' }, async () => {
  const d = repo({ 'a.txt': '1' })
  git(d, 'checkout', '-q', '-b', 'feat')
  put(d, '--evil/migrations/001_add.sql', 'alter table t add column x text;\n')
  const ok = (await runChecks({ dir: d, checkers: only('squawk') })).results[0]
  assert.equal(ok.status, 'pass', JSON.stringify(ok))
  put(d, '--evil/migrations/002_drop.sql', 'alter table t drop column x;\n')
  const bad = (await runChecks({ dir: d, checkers: only('squawk') })).results[0]
  assert.equal(bad.status, 'fail', JSON.stringify(bad))
  assert.match(bad.detail.join('\n'), /ban-drop-column/)
})

test('main không chung lịch sử với nhánh làm việc còn master là cha ⇒ oasdiff và squawk VẪN chạy so với master (không BỎ QUA im lặng rồi exit 0)', async () => {
  const { dir } = repoMainUnrelated({ 'openapi.yaml': OAS_OLD, [`${MIG}/001_init.sql`]: 'create table t (id int);\n' })
  put(dir, 'openapi.yaml', OAS_NEW)
  put(dir, `${MIG}/002_add.sql`, 'alter table t add column x int;\n')
  const calls = []
  const exec = async (file, args) => { calls.push(args); return OK }
  const oas = await first(dir, 'oasdiff', { exec })
  const sql = await first(dir, 'squawk', { exec })
  assert.equal(oas.status, 'pass', JSON.stringify(oas))
  assert.equal(sql.status, 'pass', JSON.stringify(sql))
  assert.equal(calls.length, 2, 'cả hai công cụ đều được chạy')
  assert.ok(calls[1].includes(`${MIG}/002_add.sql`))
})

test('squawk: exit 1 ⇒ không đạt kèm lời dặn; chưa cài mà có migration đổi ⇒ THIẾU + lệnh cài; không có migration đổi ⇒ BỎ QUA (không THIẾU); không có migration nào ⇒ không hiện', async () => {
  const d = repo({ [`${MIG}/001_init.sql`]: 'create table t (id int);\n' })
  git(d, 'checkout', '-q', '-b', 'feat')
  const calm = await first(d, 'squawk', { which: whichNone })
  assert.equal(calm.status, 'skip')
  assert.match(calm.message, /migration/)
  put(d, `${MIG}/002_drop.sql`, 'alter table t drop column x;\n')
  const bad = await first(d, 'squawk', { exec: async () => ({ ...OK, code: 1, stdout: 'supabase/migrations/002_drop.sql:1:1: warning: ban-drop-column\n' }) })
  assert.equal(bad.status, 'fail')
  assert.ok(bad.detail.some((l) => l.includes('ban-drop-column')))
  assert.match(bad.fix, /migration|CONCURRENTLY|DEFAULT/i)
  const miss = await first(d, 'squawk', { which: whichNone })
  assert.equal(miss.status, 'missing')
  assert.match(miss.fix, /npm i -g squawk-cli/)
  assert.deepEqual((await check(repo({ 'a.txt': '1' }), ['squawk'])).results, [])
  const noGit = await first(project({ [`${MIG}/001_init.sql`]: 'x' }), 'squawk')
  assert.equal(noGit.status, 'skip')
  assert.match(noGit.message, /--base/)
})

// --- CLI --base --------------------------------------------------------------------------------------------------------------------------------

test('main --base: nhánh không có ⇒ exit 2 nói rõ; thiếu giá trị ⇒ exit 2; nhánh có ⇒ chạy bình thường; --help nhắc --base', async () => {
  const d = repo({ 'package.json': '{}' }, 'trunk')
  const file = path.join(project({ 'c.json': { checkers: [mk({ id: 'a' })] } }), 'c.json')
  const io = () => { const o = { out: '', err: '' }; return { o, deps: { stdout: { write: (s) => { o.out += s } }, stderr: { write: (s) => { o.err += s } }, which: whichAll, exec: async () => OK } } }
  let { o, deps } = io()
  assert.equal(await main(['--dir', d, '--checkers', file, '--base', 'khong-co'], deps), 2)
  assert.match(o.err, /khong-co/)
  ;({ o, deps } = io())
  assert.equal(await main(['--dir', d, '--checkers', file, '--base'], deps), 2)
  ;({ o, deps } = io())
  assert.equal(await main(['--dir', d, '--checkers', file, '--base', '--upload-pack=x'], deps), 2)
  ;({ o, deps } = io())
  assert.equal(await main(['--dir', d, '--checkers', file, '--base', 'trunk'], deps), 0)
  ;({ o, deps } = io())
  assert.equal(await main(['--help'], deps), 0)
  assert.match(o.out, /--base/)
})

// --- đợt 3 (làn E): spec-codes, web-headers, ui-rules, mv3-manifest mở rộng ---------------------------------------------------------------------

const NEW_IDS = ['spec-codes', 'web-headers', 'ui-rules']

test('checkers.json thật (đợt 3): spec-codes, web-headers, ui-rules bắt buộc + chỉ hiện khi áp dụng; ui-rules chạy ui-check.mjs có thật, timeout ≥ 300 giây, exit 3 xử lý bằng plan', () => {
  const get = (id) => REAL.checkers.find((c) => c.id === id)
  for (const id of NEW_IDS) {
    assert.equal(get(id).required, true, id)
    assert.equal(get(id).quietSkip, true, `${id}: không áp dụng thì không hiện dòng nào (bảng của dự án thường giữ nguyên)`)
  }
  assert.deepEqual([get('spec-codes').stack, get('spec-codes').internal], ['all', 'spec-codes'])
  assert.deepEqual([get('web-headers').stack, get('web-headers').internal], ['web', 'web-headers'])
  const ui = get('ui-rules')
  assert.equal(ui.cmd, 'node')
  assert.equal(ui.plan, 'ui-check')
  assert.deepEqual(ui.detect, { files: ['.claude/ui.json'] })
  assert.ok(ui.timeoutMs >= 300000, `ui-rules timeoutMs ${ui.timeoutMs}`)
  assert.ok(ui.args[0].startsWith('{hooks}/'))
  assert.ok(fs.existsSync(ui.args[0].replace('{hooks}', HERE)), 'ui-check.mjs phải có thật ở thư mục hooks/')
  assert.equal(typeof PLANNERS[ui.plan], 'function')
  for (const n of ['spec-codes', 'web-headers']) assert.equal(typeof INTERNALS[n], 'function', n)
})

test('đợt 3: dự án thường (không SPEC mở, không ui.json, không index.html) ⇒ ba checker mới không hiện dòng nào', async () => {
  const rep = await check(project({ 'package.json': '{}', 'docs/specs/a/SPEC.md': '# SPEC\n', 'docs/specs/a/progress.md': 'Trạng thái: xong\n' }), NEW_IDS)
  assert.deepEqual(rep.results, [])
  assert.equal(rep.ok, true)
})

// SPEC kiểu "Bạn duyệt": một màn bốn trạng thái S-01..S-04 + hai quyền P-01, P-02.
const TABLE_HEAD = '| mã | khi | thấy gì | làm được gì |\n|---|---|---|---|\n'
const SCREEN = `#### Danh sách đơn\n\n${TABLE_HEAD}| S-01 | Có dữ liệu | a | b |\n| S-02 | Trống | a | b |\n| S-03 | Đang tải | a | b |\n| S-04 | Lỗi | a | b |\n`
function specText(over = {}) {
  const s = {
    'Ai dùng': 'Chủ cửa hàng.',
    'Các màn hình': SCREEN,
    'Làm được gì': '- Xem đơn.',
    'Để sau': 'Không có.',
    'Phí phát sinh': 'Không.',
    'Ai thấy/sửa được dữ liệu gì': '- P-01: Chủ đơn thấy đơn của mình\n- P-02: Nhân viên sửa đơn được giao',
    ...over,
  }
  return `# SPEC\n\n## Bạn duyệt\n\n${Object.entries(s).filter(([, v]) => v !== null).map(([k, v]) => `### ${k}\n\n${v}\n`).join('\n')}\n## Kỹ thuật\n\nGhi chú.\n`
}
const APP_ALL = '<div data-s="S-01"/><div data-s="S-02"/><div data-s="S-03"/><div data-s="S-04"/>'
const TEST_ALL = "test('S-01 S-02 S-03 S-04 P-01 P-02', () => {})"
const withSpec = (spec, extra = {}) => project({ 'package.json': '{}', 'docs/specs/don-hang/SPEC.md': spec, 'docs/specs/don-hang/progress.md': '# Tiến độ\nTrạng thái: đang làm\n', ...extra })

test('spec-codes: SPEC đang làm, mọi mã S-nn có trong app + test, P-nn có trong test ⇒ đạt', async () => {
  const d = withSpec(specText(), { 'src/App.tsx': APP_ALL, 'tests/app.spec.ts': TEST_ALL })
  const rep = await check(d, ['spec-codes'])
  assert.equal(rep.results.length, 1)
  assert.equal(rep.results[0].status, 'pass', JSON.stringify(rep.results[0]))
  assert.equal(exitCode(rep), 0)
})

test('spec-codes: thiếu S-02 trong app và P-02 trong test ⇒ KHÔNG ĐẠT nêu đúng mã + chỗ gắn data-s; SPEC xong (progress "Trạng thái: xong") thì không xét', async () => {
  const d = withSpec(specText(), { 'src/App.tsx': APP_ALL.replace('<div data-s="S-02"/>', ''), 'tests/app.spec.ts': TEST_ALL.replace(' P-02', '') })
  const rep = await check(d, ['spec-codes'])
  const r = rep.results[0]
  assert.equal(r.status, 'fail')
  assert.equal(exitCode(rep), 1)
  const text = r.detail.join('\n')
  assert.match(text, /S-02[^\n]*app/)
  assert.match(text, /P-02[^\n]*test/)
  assert.ok(!/S-01|S-03|P-01/.test(text), `chỉ nêu mã thiếu: ${text}`)
  assert.match(r.fix, /data-s="S-02"/)
  fs.writeFileSync(path.join(d, 'docs', 'specs', 'don-hang', 'progress.md'), '# Tiến độ\nTrạng thái: xong\n')
  assert.deepEqual((await check(d, ['spec-codes'])).results, [])
})

test('spec-codes: SPEC thiếu mục "Để sau" và màn thiếu trạng thái "lỗi" ⇒ KHÔNG ĐẠT nêu tên mục / màn (specProblems)', async () => {
  const noError = SCREEN.replace('| S-04 | Lỗi | a | b |\n', '')
  const d = withSpec(specText({ 'Để sau': null, 'Các màn hình': noError }), { 'src/App.tsx': APP_ALL, 'tests/app.spec.ts': TEST_ALL })
  const r = (await check(d, ['spec-codes'])).results[0]
  assert.equal(r.status, 'fail')
  const text = r.detail.join('\n')
  assert.match(text, /Để sau/)
  assert.match(text, /Danh sách đơn[^\n]*lỗi/)
  assert.match(text, /docs\/specs\/don-hang\/SPEC\.md/, 'nêu SPEC nào')
})

test('spec-codes: SPEC kiểu cũ (chưa có "Bạn duyệt") chỉ được nhắc, KHÔNG chặn; lẫn SPEC mới đạt ⇒ ĐẠT kèm ghi chú hiện trong bảng', async () => {
  const old = withSpec('# SPEC\n\n## Mục tiêu\nLàm gì đó.\n')
  const rep = await check(old, ['spec-codes'])
  assert.equal(rep.results[0].status, 'skip')
  assert.match(rep.results[0].message, /kiểu cũ/)
  assert.match(rep.results[0].message, /không chặn/)
  assert.equal(rep.ok, true)
  assert.equal(exitCode(rep), 0)
  const mixed = withSpec(specText(), { 'src/App.tsx': APP_ALL, 'tests/app.spec.ts': TEST_ALL, 'docs/specs/cu/SPEC.md': '# SPEC cũ\n## Mục tiêu\nx\n' })
  const r2 = await check(mixed, ['spec-codes'])
  assert.equal(r2.results[0].status, 'pass')
  assert.ok(r2.results[0].detail.some((l) => l.includes('docs/specs/cu/SPEC.md') && /kiểu cũ/.test(l)))
  assert.match(formatReport(r2), /ĐẠT\s+spec-codes[^\n]*\n\s+\| docs\/specs\/cu\/SPEC\.md[^\n]*kiểu cũ/)
  assert.equal(exitCode(r2), 0)
})

test('spec-codes: SPEC đang làm đánh lại mã đã dùng ở SPEC cũ (đã xong) ⇒ KHÔNG ĐẠT dù app + test cũ có đủ mã, nêu SPEC cũ + mã kế tiếp; đổi sang mã chưa dùng ⇒ ĐẠT', async () => {
  const d = withSpec(specText(), { 'src/App.tsx': APP_ALL, 'tests/app.spec.ts': TEST_ALL, 'docs/specs/cu/SPEC.md': specText(), 'docs/specs/cu/progress.md': 'Trạng thái: xong\n' })
  const r = (await check(d, ['spec-codes'])).results[0]
  assert.equal(r.status, 'fail')
  const text = r.detail.join('\n')
  assert.match(text, /S-01 \(docs\/specs\/don-hang\/SPEC\.md:\d+\) đã dùng ở docs\/specs\/cu\/SPEC\.md/)
  assert.match(text, /P-02 .*đã dùng ở docs\/specs\/cu\/SPEC\.md/)
  assert.match(r.fix, /Đổi sang mã chưa dùng, vd S-05/)
  const renum = (s) => s.replace(/S-0(\d)/g, 'S-1$1').replace(/P-0(\d)/g, 'P-1$1')
  const fixed = withSpec(renum(specText()), { 'src/App.tsx': renum(APP_ALL), 'tests/app.spec.ts': renum(TEST_ALL), 'docs/specs/cu/SPEC.md': specText(), 'docs/specs/cu/progress.md': 'Trạng thái: xong\n' })
  assert.equal((await check(fixed, ['spec-codes'])).results[0].status, 'pass')
})

test('web-headers: web có index.html mà chưa có file header ⇒ KHÔNG ĐẠT; thêm đủ 4 header ⇒ ĐẠT; thiếu nosniff ⇒ nêu đúng header đó', async () => {
  const d = project({ 'package.json': '{}', 'index.html': '<div id="root"></div>' })
  const r = (await check(d, ['web-headers'])).results[0]
  assert.equal(r.status, 'fail')
  assert.match(r.detail.join('\n'), /public\/_headers/)
  assert.ok(r.fix)
  const FULL = "/*\n  Content-Security-Policy: default-src 'self'; script-src 'self'; frame-ancestors 'none'\n  X-Content-Type-Options: nosniff\n  Referrer-Policy: strict-origin-when-cross-origin\n"
  put(d, 'public/_headers', FULL)
  assert.equal((await check(d, ['web-headers'])).results[0].status, 'pass')
  put(d, 'public/_headers', FULL.replace('  X-Content-Type-Options: nosniff\n', ''))
  const lack = (await check(d, ['web-headers'])).results[0]
  assert.equal(lack.status, 'fail')
  assert.equal(lack.detail.length, 1)
  assert.match(lack.detail[0], /nosniff/)
})

test('web-headers: dự án không phải web kiểu Vite (không index.html, không vite) và app Wails / extension ⇒ không hiện dòng nào (không đòi file header)', async () => {
  assert.deepEqual((await check(project({ 'package.json': '{"name":"thu-vien"}' }), ['web-headers'])).results, [])
  const wails = project({ 'go.mod': 'module x\n', 'wails.json': '{}', 'frontend/package.json': '{}', 'frontend/index.html': '<div/>' })
  assert.deepEqual((await check(wails, ['web-headers'])).results, [])
  const ext = project({ 'package.json': '{}', 'index.html': '<div/>', 'public/manifest.json': { manifest_version: 3, name: 'x' } })
  assert.deepEqual((await check(ext, ['web-headers'])).results, [])
  const vite = project({ 'package.json': '{"devDependencies":{"vite":"7"}}' })
  assert.equal((await check(vite, ['web-headers'])).results[0].status, 'fail', 'có vite mà chưa có header ⇒ vẫn đòi')
})

const UI_CFG = { '.claude/ui.json': { start: 'npm run dev', url: 'http://localhost:5173', routes: ['/'] }, 'package.json': '{}' }
const uiExec = (res, seen = []) => async (file, args, o) => { seen.push({ file, args, cwd: o.cwd, timeoutMs: o.timeoutMs }); return { ...OK, ...res } }

test('ui-rules: không có .claude/ui.json ⇒ không hiện; có ⇒ chạy `node <hooks>/ui-check.mjs --dir .` ở gốc dự án với timeout ≥ 300 giây, exit 0 ⇒ ĐẠT', async () => {
  assert.deepEqual((await check(project({ 'package.json': '{}' }), ['ui-rules'])).results, [])
  const d = project(UI_CFG)
  const seen = []
  const r = (await check(d, ['ui-rules'], { exec: uiExec({ stdout: 'ĐẠT  Giao diện: đã kiểm 1 màn ở 2 khổ (1280, 390), không có lỗi chặn.' }, seen) })).results[0]
  assert.equal(r.status, 'pass')
  assert.equal(seen.length, 1)
  assert.equal(path.basename(seen[0].args[0]), 'ui-check.mjs')
  assert.ok(fs.existsSync(seen[0].args[0]), `đường dẫn ui-check phải có thật: ${seen[0].args[0]}`)
  assert.deepEqual(seen[0].args.slice(1), ['--dir', '.'])
  assert.equal(seen[0].cwd, d)
  assert.ok(seen[0].timeoutMs >= 300000)
})

test('ui-rules: exit 1 ⇒ KHÔNG ĐẠT kèm các lỗi + lời dặn; exit 2 ⇒ KHÔNG ĐẠT "chưa chạy được"; exit 3 ⇒ THIẾU kèm lệnh cài ui-check in ra, chặn (bắt buộc)', async () => {
  const d = project(UI_CFG)
  const one = (res) => check(d, ['ui-rules'], { exec: uiExec(res) })
  const bad = await one({ code: 1, stdout: 'KHÔNG  Giao diện còn 2 lỗi chặn (đã kiểm 1 màn ở 2 khổ (1280, 390)):\n  1. Màn /, khổ rộng 1280: 2 nút chính\n     Sửa: chỉ để một nút chính mỗi màn' })
  assert.equal(bad.results[0].status, 'fail')
  assert.match(bad.results[0].message, /^2 lỗi giao diện/)
  assert.match(bad.results[0].detail.join('\n'), /2 nút chính/)
  assert.match(bad.results[0].fix, /ui-baseline\.json/)
  assert.equal(exitCode(bad), 1)
  const cfg = await one({ code: 2, stderr: 'ui-check: Chưa có .claude/ui.json. Tạo file này' })
  assert.equal(cfg.results[0].status, 'fail')
  assert.match(cfg.results[0].message, /chưa chạy được/)
  assert.match(cfg.results[0].detail.join('\n'), /Chưa có \.claude\/ui\.json/)
  const noPw = await one({ code: 3, stderr: 'ui-check: Thiếu Playwright (công cụ mở app thử như người dùng) trong dự án này. Cài bằng:\n  pnpm add -D playwright\n  pnpm exec playwright install chromium' })
  assert.equal(noPw.results[0].status, 'missing')
  assert.equal(noPw.results[0].required, true)
  assert.match(noPw.results[0].fix, /pnpm add -D playwright && pnpm exec playwright install chromium/)
  assert.equal(exitCode(noPw), 1, 'thiếu công cụ bắt buộc ⇒ chặn, không tính đạt')
  const bare = await one({ code: 3, stderr: 'ui-check: lạ' })
  assert.match(bare.results[0].fix, /npx playwright install chromium/)
  const odd = await one({ code: 9, stdout: 'x' })
  assert.equal(odd.results[0].status, 'fail')
})

test('ui-rules × Wails: ui.json ở frontend/ (roots.web) ⇒ ui-check chạy `--dir .` NGAY TRONG frontend/ (Playwright của frontend); ui.json chỉ nằm ở gốc Wails ⇒ không hiện; web thường vẫn ở gốc', async () => {
  const wails = { 'go.mod': 'module x\n', 'wails.json': '{}', 'frontend/package.json': '{}' }
  const d = project({ ...wails, 'frontend/.claude/ui.json': UI_CFG['.claude/ui.json'] })
  const seen = []
  const rep = await check(d, ['ui-rules'], { exec: uiExec({ stdout: 'ĐẠT  Giao diện: đã kiểm 1 màn ở 2 khổ (1280, 390), không có lỗi chặn.' }, seen) })
  assert.equal(rep.results.length, 1)
  assert.equal(rep.results[0].status, 'pass')
  assert.equal(seen.length, 1)
  assert.equal(seen[0].cwd, path.join(d, 'frontend'), 'chạy trong frontend/, không phải gốc dự án Go')
  assert.deepEqual(seen[0].args.slice(1), ['--dir', '.'])
  const real = (await runChecks({ dir: d, checkers: only('ui-rules') })).results[0]
  assert.equal(real.status, 'missing', 'frontend/ chưa cài Playwright ⇒ THIẾU (ui-check đọc đúng frontend/.claude/ui.json)')
  const rootOnly = project({ ...wails, '.claude/ui.json': UI_CFG['.claude/ui.json'] })
  assert.deepEqual((await check(rootOnly, ['ui-rules'], { exec: uiExec({}) })).results, [])
  const web = project(UI_CFG)
  const seenWeb = []
  await check(web, ['ui-rules'], { exec: uiExec({}, seenWeb) })
  assert.equal(seenWeb[0].cwd, web)
})

test('ui-rules THẬT: chạy ui-check.mjs thật trên dự án có ui.json mà chưa cài Playwright ⇒ THIẾU kèm lệnh cài (không đạt giả)', async () => {
  const d = project(UI_CFG)
  const r = (await runChecks({ dir: d, checkers: only('ui-rules') })).results[0]
  assert.equal(r.status, 'missing', JSON.stringify(r))
  assert.match(r.fix, /playwright/)
})

const MV3 = (over = {}) => ({ manifest_version: 3, name: 'x', version: '1', permissions: ['storage'], ...over })
const mv3Run = (files) => first(project(files), 'mv3-manifest')

test('mv3-manifest + extensionPermProblems: host_permissions phủ mọi trang ⇒ KHÔNG ĐẠT; mẫu mv3Problems đã báo (<all_urls>, *://*/*) chỉ hiện MỘT lần; optional_host_permissions thì được', async () => {
  const dup = await mv3Run({ 'manifest.json': MV3({ host_permissions: ['<all_urls>', '*://*/*'] }) })
  assert.equal(dup.status, 'fail')
  for (const pattern of ['<all_urls>', '*://*/*']) assert.equal(dup.detail.filter((l) => l.includes(pattern)).length, 1, `${pattern} báo trùng: ${dup.detail.join(' | ')}`)
  const wide = await mv3Run({ 'manifest.json': MV3({ host_permissions: ['*://*.com/*', 'https://api.example.com/*'] }) })
  assert.equal(wide.status, 'fail')
  assert.equal(wide.detail.length, 1)
  assert.match(wide.detail[0], /manifest\.json: host_permissions.*\*:\/\/\*\.com\/\*/)
  assert.match(wide.fix, /optional_host_permissions/)
  const optional = await mv3Run({ 'manifest.json': MV3({ optional_host_permissions: ['<all_urls>'], host_permissions: ['https://api.example.com/*'] }) })
  assert.equal(optional.status, 'pass')
})

test('mv3-manifest: WXT chưa build mà wxt.config khai host_permissions rộng ⇒ KHÔNG ĐẠT (không chờ build); không khai rộng ⇒ vẫn THIẾU như cũ', async () => {
  const wxt = { 'package.json': '{"devDependencies":{"wxt":"1"}}' }
  const wide = await mv3Run({ ...wxt, 'wxt.config.ts': "export default { manifest: { host_permissions: ['<all_urls>'] } }" })
  assert.equal(wide.status, 'fail')
  assert.match(wide.detail.join('\n'), /wxt\.config\.ts: host_permissions/)
  const fine = await mv3Run({ ...wxt, 'wxt.config.ts': "export default { manifest: { host_permissions: ['https://api.example.com/*'] } }" })
  assert.equal(fine.status, 'missing')
})

test('mv3-manifest: manifest build cũ / public/ SẠCH không che wxt.config khai host_permissions rộng mới ⇒ KHÔNG ĐẠT nêu wxt.config.ts; wxt.config hẹp ⇒ ĐẠT', async () => {
  const wxt = { 'package.json': '{"devDependencies":{"wxt":"1"}}' }
  const WIDE = "export default { manifest: { host_permissions: ['https://*/*'] } }"
  const NARROW = "export default { manifest: { host_permissions: ['https://api.example.com/*'] } }"
  for (const where of ['.output/chrome-mv3/manifest.json', 'public/manifest.json', 'manifest.json']) {
    const old = { ...wxt, [where]: MV3({ host_permissions: ['https://api.example.com/*'] }) }
    const wide = await mv3Run({ ...old, 'wxt.config.ts': WIDE })
    assert.equal(wide.status, 'fail', `${where}: ${JSON.stringify(wide)}`)
    assert.match(wide.detail.join('\n'), /wxt\.config\.ts: host_permissions[^\n]*https:\/\/\*\/\*/, where)
    assert.equal((await mv3Run({ ...old, 'wxt.config.ts': NARROW })).status, 'pass', where)
  }
  // manifest đã build cũng rộng + cấu hình rộng ⇒ cả hai nơi đều được nêu
  const both = await mv3Run({ ...wxt, '.output/chrome-mv3/manifest.json': MV3({ host_permissions: ['https://*/*'] }), 'wxt.config.ts': WIDE })
  assert.equal(both.status, 'fail')
  assert.match(both.detail.join('\n'), /wxt\.config\.ts: host_permissions/)
})

// --- đợt 3 lượt 2 (QA lượt 1): checker bật app chạy nối tiếp · jscpd 5.x · web-ext với WXT ------------------------------------------------------

test('validateCheckers: exclusive phải là true hoặc false', () => {
  assert.deepEqual(validateCheckers({ checkers: [mk({ id: 'a', exclusive: true }), mk({ id: 'b', exclusive: false })] }), [])
  assert.match(validateCheckers({ checkers: [mk({ id: 'a', exclusive: 'có' })] }).join('\n'), /a: exclusive phải là true hoặc false/)
})

test('exclusive: checker bật app (tranh cùng cổng) chạy NỐI TIẾP từng cái SAU nhóm song song; nhóm còn lại vẫn song song; thứ tự bảng giữ nguyên', async () => {
  const events = []
  let active = 0
  let activeEx = 0
  let peak = 0
  let peakEx = 0
  const exec = async (file, args) => {
    const ex = args[0].startsWith('ex')
    active++; peak = Math.max(peak, active)
    if (ex) { activeEx++; peakEx = Math.max(peakEx, activeEx) }
    events.push(`start ${args[0]}`)
    await new Promise((r) => setTimeout(r, 30))
    events.push(`end ${args[0]}`)
    active--
    if (ex) activeEx--
    return OK
  }
  const checkers = [
    mk({ id: 'ex1', args: ['ex1'], exclusive: true }), mk({ id: 'p1', args: ['p1'] }), mk({ id: 'ex2', args: ['ex2'], exclusive: true }),
    mk({ id: 'p2', args: ['p2'] }), mk({ id: 'p3', args: ['p3'] }),
  ]
  const rep = await runChecks({ dir: project({ 'package.json': '{}' }), checkers, which: whichAll, exec, concurrency: 4 })
  assert.deepEqual(rep.results.map((r) => r.id), ['ex1', 'p1', 'ex2', 'p2', 'p3'])
  assert.deepEqual(rep.results.map((r) => r.status), ['pass', 'pass', 'pass', 'pass', 'pass'])
  assert.equal(peakEx, 1, 'hai checker exclusive không được chạy cùng lúc')
  assert.ok(peak >= 3, `nhóm không exclusive vẫn song song (đỉnh ${peak})`)
  const lastPlainEnd = events.findLastIndex((e) => /^end p\d$/.test(e))
  const firstExStart = events.findIndex((e) => e.startsWith('start ex'))
  assert.ok(lastPlainEnd < firstExStart, `exclusive chỉ bắt đầu khi nhóm song song xong: ${events.join(', ')}`)
  assert.ok(events.indexOf('end ex1') < events.indexOf('start ex2'), events.join(', '))
})

test('checkers.json thật: axe (playwright test tự bật webServer) và ui-rules (ui-check bật dev server) đều exclusive; chạy thật không bao giờ chồng nhau', async () => {
  const get = (id) => REAL.checkers.find((c) => c.id === id)
  assert.equal(get('axe').exclusive, true)
  assert.equal(get('ui-rules').exclusive, true)
  assert.deepEqual(REAL.checkers.filter((c) => c.exclusive).map((c) => c.id), ['tsc-build', 'axe', 'seo-public', 'web-headers', 'ui-rules', 'log-secrets'], 'log-secrets đứng SAU axe, seo-public và ui-rules (quét log mấy checker đó vừa sinh ra); tsc-build exclusive vì ghi/xoá file trong cây dự án; seo-public bật app như axe; web-headers đứng SAU seo-public để đọc header từ phản hồi thật của nó')
  const dir = project({ 'package.json': { devDependencies: { '@playwright/test': '1', '@axe-core/playwright': '4', typescript: '5' } }, 'tsconfig.json': '{}', '.claude/ui.json': '{}' })
  let appUp = 0
  let overlap = 0
  const seen = []
  const exec = async (file, args) => {
    const app = args[0] === 'test' || /ui-check\.mjs$/.test(args[0])
    if (app) { seen.push(args[0] === 'test' ? 'axe' : 'ui-rules'); appUp++; overlap = Math.max(overlap, appUp) }
    await new Promise((r) => setTimeout(r, 30))
    if (app) appUp--
    return OK
  }
  const rep = await check(dir, ['tsc', 'knip', 'axe', 'ui-rules'], { exec })
  assert.deepEqual(rep.results.map((r) => [r.id, r.status]), [['tsc', 'pass'], ['knip', 'pass'], ['axe', 'pass'], ['ui-rules', 'pass']])
  assert.deepEqual(seen, ['axe', 'ui-rules'])
  assert.equal(overlap, 1)
})

test('jscpd (CLI 5.x): không còn cờ --gitignore (bản 5.x báo "unexpected argument" exit 2); bỏ node_modules/dist qua file cấu hình tạm rồi xoá file', async () => {
  const jc = REAL.checkers.find((c) => c.id === 'jscpd')
  assert.ok(!jc.args.includes('--gitignore'), `args: ${jc.args.join(' ')}`)
  assert.deepEqual(jc.args.slice(0, 2), ['--threshold', '5'])
  assert.equal(jc.plan, 'jscpd')
  const seen = []
  const exec = async (file, args, o) => {
    const at = args.indexOf('--config')
    const cfgPath = args[at + 1]
    seen.push({ args, cwd: o.cwd, cfgPath, cfg: at < 0 ? null : JSON.parse(fs.readFileSync(cfgPath, 'utf8')) })
    return OK
  }
  const dir = project({ 'package.json': '{}' })
  const r = await first(dir, 'jscpd', { exec })
  assert.equal(r.status, 'pass', JSON.stringify(r))
  assert.equal(seen.length, 1)
  const { args, cfg, cfgPath } = seen[0]
  assert.ok(!args.includes('--gitignore'))
  assert.ok(args.includes('--threshold') && args.includes('.'), args.join(' '))
  assert.ok(cfg.ignore.includes('**/node_modules/**') && cfg.ignore.includes('**/dist/**'), JSON.stringify(cfg))
  assert.ok(!cfgPath.includes('\\'), 'đường dẫn file cấu hình dùng dấu / (qua được bộ lọc .cmd của Windows)')
  assert.equal(fs.existsSync(cfgPath), false, 'file cấu hình tạm phải được xoá sau khi chạy')
})

test('jscpd: dự án có .jscpd.json riêng ⇒ cấu hình tạm GỘP (giữ ignore và khoá khác của dự án + thêm node_modules/dist); .jscpd.json hỏng ⇒ chỉ dùng danh sách của kit', async () => {
  const cfgOf = async (files) => {
    let cfg = null
    const exec = async (file, args) => { cfg = JSON.parse(fs.readFileSync(args[args.indexOf('--config') + 1], 'utf8')); return OK }
    const r = await first(project({ 'package.json': '{}', ...files }), 'jscpd', { exec })
    assert.equal(r.status, 'pass')
    return cfg
  }
  const merged = await cfgOf({ '.jscpd.json': JSON.stringify({ ignore: ['**/gen/**', '**/dist/**'], minLines: 12 }) })
  assert.deepEqual(merged.ignore, ['**/gen/**', '**/dist/**', '**/node_modules/**'])
  assert.equal(merged.minLines, 12)
  assert.deepEqual((await cfgOf({ '.jscpd.json': '{ hỏng' })).ignore, ['**/node_modules/**', '**/dist/**'])
})

test('checkers.json thật: đối số TĨNH của mọi checker chỉ gồm ký tự qua được bộ lọc .cmd của Windows (chữ, số, . : = / -) — glob * hoặc dấu phẩy sẽ bị từ chối ở máy Windows', () => {
  for (const c of REAL.checkers) {
    for (const a of c.args ?? []) assert.match(a.replaceAll('{kit}', '').replaceAll('{hooks}', ''), /^[\w.:=/-]*$/, `${c.id}: đối số ${a}`)
  }
})

const WEBEXT_JSON = ['lint', '--output', 'json']
const webExtOut = (errors = [], warnings = []) => JSON.stringify({ count: errors.length + warnings.length, summary: { errors: errors.length, notices: 0, warnings: warnings.length }, errors, notices: [], warnings })
const wxErr = (code, message = `lỗi ${code}`) => ({ _type: 'error', code, message, file: 'manifest.json' })
const FIREFOX_ONLY = [wxErr('BACKGROUND_SERVICE_WORKER_NOFALLBACK'), wxErr('ADDON_ID_REQUIRED')]
const webExtExec = (stdout, code = 0, seen = []) => async (file, args, o) => { seen.push({ args, cwd: o.cwd }); return { ...OK, code, stdout } }

test('web-ext-lint × WXT: có wxt.config.* và bản build .output/chrome-mv3 ⇒ lint thư mục đó (--source-dir) chạy từ gốc dự án; chưa build ⇒ THIẾU kèm dặn build, không chạy web-ext', async () => {
  const wxt = { 'package.json': '{"devDependencies":{"wxt":"1"}}', 'wxt.config.ts': 'export default {}' }
  const seen = []
  const exec = webExtExec(webExtOut(), 0, seen)
  const built = project({ ...wxt, '.output/chrome-mv3/manifest.json': MV3() })
  const ok = await first(built, 'web-ext-lint', { exec })
  assert.equal(ok.status, 'pass', JSON.stringify(ok))
  assert.deepEqual(seen[0].args, [...WEBEXT_JSON, '--source-dir', '.output/chrome-mv3'])
  assert.equal(fs.realpathSync(seen[0].cwd), fs.realpathSync(built), 'chạy từ gốc dự án, không phải từ trong thư mục build')
  seen.length = 0
  const unbuilt = await first(project(wxt), 'web-ext-lint', { exec })
  assert.equal(unbuilt.status, 'missing')
  assert.match(unbuilt.message, /build/i)
  assert.match(unbuilt.fix, /build/i)
  assert.equal(seen.length, 0, 'chưa có bản build thì không chạy web-ext')
})

test('web-ext-lint × WXT với outDir "dist" (mẫu extension của kit): manifest ở dist/ ⇒ lint thẳng trong dist/, không cần --source-dir; dist/ thắng .output/ cũ còn sót', async () => {
  const wxt = { 'package.json': '{"devDependencies":{"wxt":"1"}}', 'wxt.config.ts': "export default { outDir: 'dist' }", 'dist/manifest.json': MV3() }
  const seen = []
  const dir = project(wxt)
  const r = await first(dir, 'web-ext-lint', { exec: webExtExec(webExtOut(), 0, seen) })
  assert.equal(r.status, 'pass', JSON.stringify(r))
  assert.deepEqual(seen[0].args, WEBEXT_JSON)
  assert.equal(fs.realpathSync(seen[0].cwd), fs.realpathSync(path.join(dir, 'dist')))
  seen.length = 0
  const both = project({ ...wxt, '.output/chrome-mv3/manifest.json': MV3() })
  await first(both, 'web-ext-lint', { exec: webExtExec(webExtOut(), 0, seen) })
  assert.deepEqual(seen[0].args, WEBEXT_JSON)
})

test('web-ext-lint: extension thường (manifest.json ở gốc, không wxt.config) ⇒ `web-ext lint --output json` chạy trong thư mục chứa manifest', async () => {
  const seen = []
  const dir = project({ 'manifest.json': MV3() })
  const r = await first(dir, 'web-ext-lint', { exec: webExtExec(webExtOut(), 0, seen) })
  assert.equal(r.status, 'pass')
  assert.deepEqual(seen[0].args, WEBEXT_JSON)
  assert.equal(fs.realpathSync(seen[0].cwd), fs.realpathSync(dir))
})

test('web-ext-lint: bản Chrome-only (manifest không có browser_specific_settings.gecko) ⇒ bỏ 2 lỗi CHỈ của Firefox (BACKGROUND_SERVICE_WORKER_NOFALLBACK, ADDON_ID_REQUIRED), vẫn ĐẠT và nói rõ đã bỏ', async () => {
  const dir = project({ 'manifest.json': MV3({ background: { service_worker: 'bg.js' } }) })
  const r = await first(dir, 'web-ext-lint', { exec: webExtExec(webExtOut(FIREFOX_ONLY), 1) })
  assert.equal(r.status, 'pass', JSON.stringify(r))
  assert.match(r.detail.join('\n'), /bỏ 2 lỗi chỉ của Firefox/)
})

test('web-ext-lint: lỗi khác vẫn KHÔNG ĐẠT và chỉ liệt kê lỗi thật (không kể 2 mã Firefox-only); manifest khai gecko ⇒ không lọc gì', async () => {
  const chrome = project({ 'manifest.json': MV3() })
  const real = wxErr('MANIFEST_FIELD_REQUIRED', 'Thiếu trường name')
  const bad = await first(chrome, 'web-ext-lint', { exec: webExtExec(webExtOut([...FIREFOX_ONLY, real]), 1) })
  assert.equal(bad.status, 'fail')
  assert.match(bad.message, /1 lỗi/)
  const text = bad.detail.join('\n')
  assert.match(text, /MANIFEST_FIELD_REQUIRED/)
  assert.doesNotMatch(text, /ADDON_ID_REQUIRED|BACKGROUND_SERVICE_WORKER_NOFALLBACK/)
  assert.ok(bad.fix)
  const gecko = project({ 'manifest.json': MV3({ browser_specific_settings: { gecko: { id: 'x@y.z' } } }) })
  const ff = await first(gecko, 'web-ext-lint', { exec: webExtExec(webExtOut(FIREFOX_ONLY), 1) })
  assert.equal(ff.status, 'fail')
  assert.match(ff.detail.join('\n'), /ADDON_ID_REQUIRED/)
})

test('web-ext-lint: output không phải JSON đọc được ⇒ theo mã thoát như cũ (0 đạt, khác 0 KHÔNG ĐẠT kèm output), không đạt giả', async () => {
  const dir = project({ 'manifest.json': MV3() })
  const bad = await first(dir, 'web-ext-lint', { exec: async () => ({ ...OK, code: 1, stdout: 'Error: không đọc được manifest' }) })
  assert.equal(bad.status, 'fail')
  assert.match(bad.detail.join('\n'), /không đọc được manifest/)
  assert.equal((await first(dir, 'web-ext-lint', { exec: async () => ({ ...OK, code: 0, stdout: 'ok' }) })).status, 'pass')
})

test('size-limit: lệnh cài gợi ý @size-limit/file (preset-app kéo puppeteer có lỗ hổng chưa vá)', () => {
  const sl = REAL.checkers.find((c) => c.id === 'size-limit')
  assert.match(sl.install, /size-limit @size-limit\/file$/)
  assert.doesNotMatch(sl.install, /preset-app/)
})

// --- đợt 4 (AC-30): secret-build phủ extension · log-secrets ----------------------------------------------------------------------------------

const WXT_PKG = '{"devDependencies":{"wxt":"1"}}'
const DAY = 86_400_000
const ageFile = (dir, rel, ms) => { const t = new Date(Date.now() - ms); fs.utimesSync(path.join(dir, ...rel.split('/')), t, t) }
const b64u = (o) => Buffer.from(JSON.stringify(o)).toString('base64url')
const jwtOf = (payload) => [b64u({ alg: 'HS256', typ: 'JWT' }), b64u(payload), 'x'.repeat(43)].join('.')

test('validateCheckers: stack là chuỗi hoặc MẢNG stack hợp lệ; mảng rỗng hoặc có stack lạ ⇒ lỗi', () => {
  assert.deepEqual(validateCheckers({ checkers: [mk({ id: 'a', stack: ['web', 'extension'] }), mk({ id: 'b', stack: 'all' })] }), [])
  for (const stack of [[], ['web', 'rust'], undefined, 5]) assert.match(validateCheckers({ checkers: [mk({ stack })] }).join('\n'), /stack/, JSON.stringify(stack))
})

test('stack là mảng: checker chạy MỘT lần khi dự án có một trong các stack (WXT có cả web lẫn extension; extension thuần chỉ có extension), không chạy cho dự án Go', async () => {
  const c = [mk({ id: 'multi', stack: ['web', 'extension'], args: ['m'] })]
  const count = async (files) => {
    let n = 0
    const rep = await runChecks({ dir: project(files), checkers: c, which: whichAll, exec: async () => { n++; return OK } })
    return [n, rep.results.length]
  }
  assert.deepEqual(await count({ 'package.json': WXT_PKG }), [1, 1], 'WXT: hai stack trùng nhưng chỉ một dòng')
  assert.deepEqual(await count({ 'manifest.json': MV3() }), [1, 1], 'extension thuần (không package.json)')
  assert.deepEqual(await count({ 'package.json': '{}' }), [1, 1], 'web thuần')
  assert.deepEqual(await count({ 'go.mod': 'module x\n' }), [0, 0])
})

test('checkers.json thật: secret-build phủ cả web lẫn extension; log-secrets là checker nội bộ chạy sau cùng nhóm exclusive, im lặng khi không có log', () => {
  const get = (id) => REAL.checkers.find((c) => c.id === id)
  assert.deepEqual(get('secret-build').stack, ['web', 'extension'])
  const log = get('log-secrets')
  assert.deepEqual([log.stack, log.internal, log.exclusive, log.quietSkip, log.required], ['all', 'log-scan', true, true, true])
  const ids = REAL.checkers.map((c) => c.id)
  assert.ok(ids.indexOf('log-secrets') > ids.indexOf('axe') && ids.indexOf('log-secrets') > ids.indexOf('ui-rules'))
})

test('secret-build × extension: dist/ CŨ sạch + .output/chrome-mv3 MỚI có khoá ⇒ KHÔNG ĐẠT, nêu .output/chrome-mv3 và nói dist bị bỏ qua, không in lại khoá', async () => {
  const dir = project({ 'package.json': WXT_PKG, 'dist/background.js': 'console.log(1)', '.output/chrome-mv3/background.js': `const k="${FAKE_SECRET}"` })
  ageFile(dir, 'dist/background.js', 3 * DAY)
  const r = await first(dir, 'secret-build')
  assert.equal(r.status, 'fail', JSON.stringify(r))
  assert.match(r.message, /\.output\/chrome-mv3/)
  assert.ok(r.detail.some((l) => l.startsWith('.output/chrome-mv3/background.js:1 ')), r.detail.join(' | '))
  assert.ok(r.detail.some((l) => /bỏ qua bản build cũ hơn.*dist/.test(l)), r.detail.join(' | '))
  assert.ok(!JSON.stringify(r).includes(FAKE_SECRET))
})

test('secret-build × extension: dist/ MỚI có khoá + .output/ cũ sạch ⇒ KHÔNG ĐẠT nêu dist; bản mới nhất sạch thì ĐẠT dù bản cũ còn sót khoá (nói rõ bản cũ không quét)', async () => {
  const dirty = project({ 'package.json': WXT_PKG, 'dist/popup.js': `const k="${FAKE_SECRET}"`, '.output/chrome-mv3/popup.js': 'console.log(1)' })
  ageFile(dirty, '.output/chrome-mv3/popup.js', 2 * DAY)
  const bad = await first(dirty, 'secret-build')
  assert.equal(bad.status, 'fail')
  assert.ok(bad.detail.some((l) => l.startsWith('dist/popup.js:1 ')), bad.detail.join(' | '))
  const stale = project({ 'package.json': WXT_PKG, 'dist/popup.js': `const k="${FAKE_SECRET}"`, '.output/chrome-mv3/popup.js': 'console.log(1)' })
  ageFile(stale, 'dist/popup.js', 2 * DAY)
  const ok = await first(stale, 'secret-build')
  assert.equal(ok.status, 'pass', JSON.stringify(ok))
  assert.match(ok.message, /\.output\/chrome-mv3/)
  assert.match(ok.detail.join('\n'), /bỏ qua bản build cũ hơn.*dist/)
})

test('secret-build × extension: chỉ có .output/ (WXT mặc định) sạch ⇒ ĐẠT; chưa build gì ⇒ THIẾU dặn build', async () => {
  const built = await first(project({ 'package.json': WXT_PKG, '.output/chrome-mv3/manifest.json': JSON.stringify(MV3()) }), 'secret-build')
  assert.equal(built.status, 'pass', JSON.stringify(built))
  const unbuilt = await first(project({ 'package.json': WXT_PKG, 'wxt.config.ts': 'export default {}', 'src/entrypoints/popup/main.tsx': 'x' }), 'secret-build')
  assert.equal(unbuilt.status, 'missing')
  assert.match(unbuilt.fix, /build/i)
})

test('secret-build × extension thuần (chỉ manifest.json, không package.json, không bước build): quét thư mục chứa manifest — khoá trong popup.js ⇒ KHÔNG ĐẠT; sạch ⇒ ĐẠT', async () => {
  const dirty = await first(project({ 'manifest.json': MV3(), 'popup.js': `const k="${FAKE_SECRET}"` }), 'secret-build')
  assert.equal(dirty.status, 'fail', JSON.stringify(dirty))
  assert.ok(dirty.detail.some((l) => l.startsWith('popup.js:1 ')), dirty.detail.join(' | '))
  assert.ok(!JSON.stringify(dirty).includes(FAKE_SECRET))
  const clean = await first(project({ 'manifest.json': MV3(), 'popup.js': 'console.log(1)', 'node_modules/p/x.js': `k="${FAKE_SECRET}"` }), 'secret-build')
  assert.equal(clean.status, 'pass', JSON.stringify(clean))
})

test('secret-build × web: .output/ (Nuxt/Nitro) cũng là thư mục build — khoá trong .output/ ⇒ KHÔNG ĐẠT', async () => {
  const r = await first(project({ 'package.json': '{}', '.output/server/index.mjs': `const k="${FAKE_SECRET}"` }), 'secret-build')
  assert.equal(r.status, 'fail', JSON.stringify(r))
  assert.ok(r.detail.some((l) => l.startsWith('.output/server/index.mjs:1 ')))
})

test('log-secrets: không có log bài thử ⇒ KHÔNG hiện dòng nào và không chặn; log sạch ⇒ ĐẠT nêu nguồn; log có khoá ⇒ KHÔNG ĐẠT (exit 1), không in lại khoá', async () => {
  const none = await check(project({ 'package.json': '{}', 'src/a.ts': 'x' }), ['log-secrets'])
  assert.deepEqual(none.results, [])
  assert.equal(none.ok, true)
  const clean = project({ 'package.json': '{}', 'test-results/a/error-context.md': '# Page snapshot\n- heading "Chào"', '.wrangler/logs/wrangler-1.log': 'GET /api/orders 200\n' })
  const ok = (await check(clean, ['log-secrets'])).results[0]
  assert.equal(ok.status, 'pass', JSON.stringify(ok))
  assert.match(ok.message, /2 file log.*test-results\/.*1 file \*\.log/)
  const dirty = project({
    'package.json': '{}',
    'playwright-report/index.html': `<pre>token=${FAKE_SECRET}</pre>`,
    'e2e/server.log': `ok\nAuthorization: ${FAKE_SECRET}\n`,
    'test-results/b/ok.txt': `phiên: ${jwtOf({ role: 'authenticated', sub: 'u1' })}`,
    'src/ghi-chu.log.ts': `const k="${FAKE_SECRET}"`, // không phải log: không quét
  })
  const rep = await check(dirty, ['log-secrets'])
  const bad = rep.results[0]
  assert.equal(bad.status, 'fail', JSON.stringify(bad))
  assert.deepEqual(bad.detail.map((l) => l.replace(/ \(.*\)$/, '')).sort(), ['e2e/server.log:2 stripe', 'playwright-report/index.html:1 stripe', 'test-results/b/ok.txt:1 jwt'])
  assert.ok(!JSON.stringify(bad).includes(FAKE_SECRET))
  assert.equal(exitCode(rep), 1)
  assert.match(bad.fix, /safeLog/)
})

test('log-secrets: chỉ có file log chưa quét được ⇒ vẫn KHÔNG ĐẠT nhưng nói "chưa thấy khoá", không dặn đổi khoá', async () => {
  const dir = project({ 'package.json': '{}', 'e2e/server.log': 'GET / 200\n'.repeat(900), 'test-results/a.txt': 'ok' })
  fs.truncateSync(path.join(dir, 'e2e/server.log'), 51 * 1024 * 1024) // file thưa: đầu là chữ, vượt trần 50 MB của log
  const r = await first(dir, 'log-secrets')
  assert.equal(r.status, 'fail', JSON.stringify(r))
  assert.equal(r.unscanned, true)
  assert.match(r.message, /chưa thấy khoá nào.*1 chỗ chưa quét được trong log bài thử/)
  assert.deepEqual(r.detail, ['e2e/server.log quá lớn, chưa quét'])
  assert.match(r.fix, /^Không cần đổi khoá/)
})

test('log-secrets: khoá công khai (JWT role anon) trong log không bị báo; node_modules và thư mục build không bị quét', async () => {
  const dir = project({
    'package.json': '{}',
    'test-results/a.log': `anon=${jwtOf({ role: 'anon' })}\n`,
    'node_modules/p/debug.log': `k="${FAKE_SECRET}"`,
    'dist/build.log': `k="${FAKE_SECRET}"`,
  })
  const r = await first(dir, 'log-secrets')
  assert.equal(r.status, 'pass', JSON.stringify(r))
})

test('log-secrets chạy SAU axe: log mà bước axe vừa ghi vào test-results/ trong CÙNG lần chạy bị bắt', async () => {
  const dir = project({ 'package.json': { devDependencies: { '@playwright/test': '1', '@axe-core/playwright': '4' } } })
  const exec = async (file, args) => {
    if (args[0] === 'test') put(dir, 'test-results/axe/console.log', `[browser] đăng nhập xong: ${FAKE_SECRET}\n`)
    return OK
  }
  const rep = await check(dir, ['axe', 'log-secrets'], { exec })
  assert.deepEqual(rep.results.map((r) => [r.id, r.status]), [['axe', 'pass'], ['log-secrets', 'fail']])
  assert.equal(rep.ok, false)
})

// --- tsc-build không để rác trong dự án (28/10): `tsc -b` ghi .js/.d.ts cạnh .ts + *.tsbuildinfo ⇒ ESLint báo hàng trăm "lỗi" trên rác đó ---------------

const TS5094 = "error TS5094: Compiler option '--noEmit' may not be used with '--build'.\n"
const TS_ERROR = "src/a.ts(1,24): error TS2322: Type 'string' is not assignable to type 'number'.\n"
const hasFile = (d, rel) => fs.existsSync(path.join(d, ...rel.split('/')))
const porcelain = (d) => git(d, 'status', '--porcelain', '--untracked-files=all')
// Dự án composite kiểu Vite, đã commit (repo git thật): tsconfig.json chỉ có references.
// Có đủ nguồn cho mọi đầu ra fakeTsc ghi (b.mts → b.mjs, c.cts → c.cjs, d.mts → d.d.mts, e.cts → e.d.cts, f.tsx → f.jsx).
const tscProject = (extra = {}) => repo({ 'package.json': '{}', 'tsconfig.json': '{ "files": [], "references": [{ "path": "./tsconfig.app.json" }] }', 'tsconfig.app.json': '{}', 'src/a.ts': 'export const a: number = 1\n', 'src/b.mts': 'export {}\n', 'src/c.cts': 'export {}\n', 'src/d.mts': 'export {}\n', 'src/e.cts': 'export {}\n', 'src/f.tsx': 'export {}\n', ...extra })
// tsc giả ghi đúng những file mà tsc thật ghi: `-b --noEmit` (TS ≥ 5.6) chỉ ghi tsbuildinfo (composite cấm --incremental false, TS6379); `-b` trơn ghi cả .js/.d.ts/.map.
// old = TS 5.4: từ chối --noEmit kèm --build bằng TS5094 (không ghi gì). also(w) = ghi thêm file khác cùng lúc, w(rel, text) ghi vào thư mục chạy.
function fakeTsc({ old = false, error = false, timedOut = false, boom = false, also = () => {} } = {}) {
  const calls = []
  const exec = async (file, args, o) => {
    calls.push(args)
    const w = (rel, text = 'x\n') => put(o.cwd, rel, text)
    const noEmit = args.includes('--noEmit')
    if (noEmit && old) return { ...OK, code: 1, stdout: TS5094 }
    w('tsconfig.app.tsbuildinfo')
    if (!noEmit) for (const rel of ['src/a.js', 'src/a.d.ts', 'src/a.js.map', 'src/a.d.ts.map', 'src/b.mjs', 'src/c.cjs', 'src/d.d.mts', 'src/e.d.cts', 'src/f.jsx']) w(rel)
    also(w)
    if (boom) throw new Error('tsc nổ giữa chừng')
    if (timedOut) return { ...OK, code: null, timedOut: true }
    return error ? { ...OK, code: 2, stdout: TS_ERROR } : OK
  }
  return { exec, calls }
}

test('tsc-build: chạy `tsc -b --noEmit` một lệnh, xoá *.tsbuildinfo mà composite vẫn ghi ⇒ repo sạch như trước; lỗi kiểu vẫn KHÔNG ĐẠT (không chạy lại vô ích)', async () => {
  const d = tscProject()
  assert.equal(porcelain(d), '')
  const ok = fakeTsc()
  const pass = await first(d, 'tsc-build', { exec: ok.exec })
  assert.equal(pass.status, 'pass', JSON.stringify(pass))
  assert.deepEqual(ok.calls, [['-b', '--noEmit']], 'TS ≥ 5.6 nhận cờ ⇒ đúng một lệnh')
  assert.equal(porcelain(d), '', 'không để lại file nào (kể cả tsbuildinfo)')
  const bad = fakeTsc({ error: true })
  const fail = await first(d, 'tsc-build', { exec: bad.exec })
  assert.equal(fail.status, 'fail')
  assert.ok(fail.detail.some((l) => /TS2322/.test(l)), 'dòng lỗi kiểu của tsc vẫn được chép')
  assert.equal(fail.fix, REAL.checkers.find((c) => c.id === 'tsc-build').hint, 'lời dặn sửa của checker giữ nguyên')
  assert.deepEqual(bad.calls, [['-b', '--noEmit']], 'lỗi kiểu không phải TS5094 ⇒ không chạy lại')
  assert.equal(porcelain(d), '')
})

test('tsc-build × TS cũ (TS5094: --noEmit không đi với --build): chạy lại `tsc -b` trơn, vẫn xoá hết .js/.d.ts/.map/tsbuildinfo mới sinh; kết quả theo lần chạy lại', async () => {
  const d = tscProject()
  const ok = fakeTsc({ old: true })
  const pass = await first(d, 'tsc-build', { exec: ok.exec })
  assert.equal(pass.status, 'pass', JSON.stringify(pass))
  assert.deepEqual(ok.calls, [['-b', '--noEmit'], ['-b']])
  assert.equal(porcelain(d), '', 'ghi 9 file đầu ra + tsbuildinfo rồi dọn sạch')
  const bad = fakeTsc({ old: true, error: true })
  const fail = await first(d, 'tsc-build', { exec: bad.exec })
  assert.equal(fail.status, 'fail')
  assert.ok(fail.detail.some((l) => /TS2322/.test(l)), 'lỗi kiểu của lần chạy lại, không phải dòng TS5094')
  assert.ok(!fail.detail.some((l) => /TS5094/.test(l)))
  assert.equal(porcelain(d), '')
})

test('tsc-build: chỉ xoá file MỚI mà là đầu ra trình biên dịch — file đã theo dõi, file chưa theo dõi có sẵn, file mới không phải đầu ra, file bị .gitignore: giữ nguyên', async () => {
  const d = tscProject({ 'src/tracked.js': 'đã theo dõi\n', '.gitignore': 'dist/\n' })
  put(d, 'src/old.js', 'cũ, chưa theo dõi\n')
  put(d, 'tsconfig.node.tsbuildinfo', 'cũ\n')
  // Người dùng (hay phiên khác) tạo file .js/.mjs/.map mới đúng lúc tsc chạy: không có .ts/.mts nguồn bên cạnh ⇒ không phải đầu ra của tsc ⇒ giữ
  const mine = ['scripts/tool.mjs', 'src/user.js', 'src/user.js.map', 'other.tsbuildinfo']
  const sim = fakeTsc({ old: true, also: (w) => { w('src/tracked.js', 'bị ghi đè\n'); w('src/old.js', 'bị ghi đè\n'); w('src/new.ts', 'export {}\n'); w('notes.txt', 'ghi chú\n'); w('dist/ignored.js', 'x\n'); for (const rel of mine) w(rel, 'của người dùng\n') } })
  const r = await first(d, 'tsc-build', { exec: sim.exec })
  assert.equal(r.status, 'pass', JSON.stringify(r))
  for (const keep of ['src/tracked.js', 'src/old.js', 'tsconfig.node.tsbuildinfo', 'src/new.ts', 'notes.txt', 'dist/ignored.js', 'src/a.ts', 'package.json', ...mine]) assert.ok(hasFile(d, keep), `${keep} phải còn`)
  for (const gone of ['src/a.js', 'src/a.d.ts', 'src/a.js.map', 'src/a.d.ts.map', 'src/b.mjs', 'src/c.cjs', 'src/d.d.mts', 'src/e.d.cts', 'src/f.jsx', 'tsconfig.app.tsbuildinfo']) assert.ok(!hasFile(d, gone), `${gone} phải bị xoá`)
  const left = porcelain(d).split('\n').filter(Boolean).map((l) => l.replace(/^\s*\S+\s+/, '')).sort()
  assert.deepEqual(left, ['notes.txt', 'other.tsbuildinfo', 'scripts/tool.mjs', 'src/new.ts', 'src/old.js', 'src/tracked.js', 'src/user.js', 'src/user.js.map', 'tsconfig.node.tsbuildinfo'], 'chỉ còn file có sẵn + file mới không phải đầu ra (dist/ bị .gitignore nên git không kể)')
})

test('tsc-build × TS mới (`--noEmit` được nhận): chỉ dọn *.tsbuildinfo — cặp .ts/.js viết tay mà người dùng hay phiên khác tạo đúng lúc đang kiểm vẫn giữ (review Codex 28/10)', async () => {
  const d = tscProject()
  const mine = ['src/manual.ts', 'src/manual.js', 'src/manual.d.ts', 'src/manual.js.map']
  const sim = fakeTsc({ also: (w) => { for (const rel of mine) w(rel, 'của người dùng\n') } })
  const r = await first(d, 'tsc-build', { exec: sim.exec })
  assert.equal(r.status, 'pass', JSON.stringify(r))
  assert.deepEqual(sim.calls, [['-b', '--noEmit']])
  for (const keep of mine) assert.ok(hasFile(d, keep), `${keep} phải còn`)
  assert.ok(!hasFile(d, 'tsconfig.app.tsbuildinfo'), 'tsbuildinfo do tsc ghi vẫn được dọn')
})

test('tsc-build: quá giờ hoặc công cụ nổ giữa chừng vẫn dọn file mới, và vẫn KHÔNG ĐẠT (dọn không che lỗi)', async () => {
  const d = tscProject()
  const slow = await first(d, 'tsc-build', { exec: fakeTsc({ old: true, timedOut: true }).exec })
  assert.equal(slow.status, 'fail')
  assert.match(slow.message, /Quá thời gian/)
  assert.equal(porcelain(d), '', 'đang ghi dở thì bị dừng: file mới vẫn bị dọn')
  const boom = await first(d, 'tsc-build', { exec: fakeTsc({ boom: true }).exec })
  assert.equal(boom.status, 'fail')
  assert.match(boom.message, /tsc nổ giữa chừng/)
  assert.equal(porcelain(d), '')
})

test('tsc-build: không hỏi được git (thư mục không phải repo, git lỗi) ⇒ KHÔNG xoá gì (không biết file nào có sẵn thì không đụng), kết quả vẫn theo tsc', async () => {
  const d = project({ 'package.json': '{}', 'tsconfig.json': '{ "references": [{ "path": "./tsconfig.app.json" }] }', 'src/a.ts': 'x' })
  const notRepo = () => ({ code: 128, stdout: '', stderr: 'fatal: not a git repository' })
  const sim = fakeTsc({ old: true })
  const r = await first(d, 'tsc-build', { exec: sim.exec, git: notRepo })
  assert.equal(r.status, 'pass', JSON.stringify(r))
  assert.deepEqual(sim.calls, [['-b', '--noEmit'], ['-b']], 'vẫn tìm cách chạy cho TS cũ')
  assert.ok(hasFile(d, 'src/a.js') && hasFile(d, 'tsconfig.app.tsbuildinfo'), 'không có mốc để so ⇒ để nguyên')
  const failing = fakeTsc({ error: true })
  assert.equal((await first(d, 'tsc-build', { exec: failing.exec, git: () => ({ code: null, stdout: '', stderr: '' }) })).status, 'fail')
})

test('tsc-build là exclusive: chạy SAU nhóm song song (ESLint/knip/jscpd không bao giờ thấy .js/.d.ts mà tsc đang ghi dở; tsc cũng không xoá nhầm file của checker khác); thứ tự bảng giữ nguyên', async () => {
  const d = tscProject()
  const events = []
  const sim = fakeTsc({ old: true })
  const exec = async (file, args, o) => {
    const tsc = args.includes('-b')
    events.push(`start ${tsc ? 'tsc-build' : args[0]}`)
    await new Promise((r) => setTimeout(r, 30))
    const r = tsc ? await sim.exec(file, args, o) : OK
    events.push(`end ${tsc ? 'tsc-build' : args[0]}`)
    return r
  }
  const rep = await check(d, ['tsc-build', 'eslint'], { exec })
  assert.deepEqual(rep.results.map((r) => [r.id, r.status]), [['tsc-build', 'pass'], ['eslint', 'pass']], 'thứ tự bảng theo checkers.json')
  assert.ok(events.indexOf('end .') < events.indexOf('start tsc-build'), `eslint xong rồi tsc mới chạy: ${events.join(', ')}`)
})

// --- mẫu web-public (làn D): seo-public, web-headers không báo đạt giả với trang dựng ở máy chủ, PORT_BASE, import ./+types/* ------------------------------------------------

const HEADERS_FULL = "/*\n  Content-Security-Policy: default-src 'self'; script-src 'self'; frame-ancestors 'none'\n  X-Content-Type-Options: nosniff\n  Referrer-Policy: strict-origin-when-cross-origin\n"
// Dự án kiểu web-public: React Router chế độ framework (react-router.config.ts), Playwright, file header cho file tĩnh.
const rrApp = (extra = {}) => ({
  'package.json': { devDependencies: { '@react-router/dev': '8.5.2', '@playwright/test': '1.64.0', vite: '8.3.4' } },
  'react-router.config.ts': 'export default { ssr: true }\n',
  'public/_headers': HEADERS_FULL,
  ...extra,
})
// Báo cáo JSON của `playwright test --reporter=json` (rút gọn đúng phần flow-check đọc): suites[].suites[].specs[] { title, ok, tests[].results[].error }
const spec = (title, ok = true, message = '') => ({ title, ok, tests: [{ results: [{ status: ok ? 'passed' : 'failed', ...(ok ? {} : { error: { message } }) }] }] })
const pwReport = (...specs) => JSON.stringify({ config: {}, suites: [{ title: 'seo.spec.ts', specs: [], suites: [{ title: 'seo', specs }] }], stats: { expected: specs.filter((s) => s.ok).length, unexpected: specs.filter((s) => !s.ok).length } })
const HEADER_SPEC = 'seo: header bảo mật có trên phản hồi thật của Worker (CSP có nonce, nosniff, chống nhúng)'
const pwExec = (stdout, code = 0, seen = []) => async (file, args, o) => { seen.push({ file, args, cwd: o.cwd, env: o.env }); return { ...OK, code, stdout } }

test('checkers.json thật: seo-public là checker bắt buộc, exclusive (bật app như axe), im lặng khi không áp dụng, đứng SAU axe và TRƯỚC web-headers; web-headers exclusive để đọc kết quả của nó', () => {
  const get = (id) => REAL.checkers.find((c) => c.id === id)
  const seo = get('seo-public')
  assert.deepEqual([seo.stack, seo.cmd, seo.plan, seo.exclusive, seo.quietSkip, seo.required], ['web', 'playwright', 'seo-public', true, true, true])
  assert.deepEqual(seo.args, ['test', '--grep=seo', '--reporter=json'])
  assert.deepEqual(seo.requires.pkgs, ['@playwright/test'])
  assert.ok(seo.detect.files.includes('react-router.config.ts'), 'chỉ áp dụng khi có react-router.config.*')
  assert.equal(typeof PLANNERS['seo-public'], 'function')
  assert.equal(get('web-headers').exclusive, true)
  const ids = REAL.checkers.map((c) => c.id)
  assert.ok(ids.indexOf('seo-public') > ids.indexOf('axe') && ids.indexOf('seo-public') < ids.indexOf('web-headers') && ids.indexOf('web-headers') < ids.indexOf('log-secrets'))
})

test('seo-public: chỉ áp dụng cho dự án web-public (có react-router.config.*): web SPA, extension, thư viện ⇒ không hiện dòng nào', async () => {
  const spa = project({ 'package.json': { devDependencies: { '@playwright/test': '1', vite: '8' } }, 'index.html': '<div id="root"></div>' })
  assert.deepEqual((await check(spa, ['seo-public'])).results, [])
  assert.deepEqual((await check(project({ 'package.json': '{"name":"thu-vien"}' }), ['seo-public'])).results, [])
  const rr = await first(project(rrApp()), 'seo-public', { exec: pwExec(pwReport(spec('seo: / có title'))) })
  assert.equal(rr.status, 'pass')
})

test('seo-public: chạy `playwright test --grep=seo --reporter=json` ở gốc dự án; mọi ca đạt ⇒ ĐẠT và nói số ca', async () => {
  const seen = []
  const d = project(rrApp())
  const r = await first(d, 'seo-public', { exec: pwExec(pwReport(spec('seo: / có title'), spec('seo: sitemap.xml'), spec(HEADER_SPEC)), 0, seen) })
  assert.equal(r.status, 'pass', JSON.stringify(r))
  assert.match(r.message, /3 ca seo đạt/)
  assert.deepEqual(seen[0].args, ['test', '--grep=seo', '--reporter=json'])
  assert.equal(path.resolve(seen[0].cwd), path.resolve(d))
})

test('seo-public: ca không đạt ⇒ KHÔNG ĐẠT nêu tên ca + lý do; không có ca seo nào ⇒ KHÔNG ĐẠT; không có báo cáo đọc được ⇒ KHÔNG ĐẠT kể cả mã thoát 0 (không đạt giả)', async () => {
  const d = project(rrApp())
  const bad = await first(d, 'seo-public', { exec: pwExec(pwReport(spec('seo: / có title'), spec('seo: / bot Facebook', false, 'Expected: truthy\nReceived: undefined')), 1) })
  assert.equal(bad.status, 'fail')
  assert.match(bad.message, /1\/2 ca seo không đạt/)
  assert.match(bad.detail.join('\n'), /seo: \/ bot Facebook: Expected: truthy · Received: undefined/)
  assert.match(bad.fix, /seoMeta/)
  const none = await first(d, 'seo-public', { exec: pwExec(JSON.stringify({ suites: [], stats: { expected: 0, unexpected: 0 } }), 1) })
  assert.equal(none.status, 'fail')
  assert.match(none.message, /Không có ca thử seo nào/)
  const noReport = await first(d, 'seo-public', { exec: pwExec('Error: app không lên\n', 1) })
  assert.equal(noReport.status, 'fail')
  assert.match(noReport.message, /trước khi có kết quả ca thử/)
  const exit0 = await first(d, 'seo-public', { exec: pwExec('', 0) })
  assert.equal(exit0.status, 'fail', 'thoát 0 mà không có báo cáo vẫn không được đạt')
})

test('seo-public: thiếu @playwright/test ⇒ THIẾU (bắt buộc, kèm lệnh cài), không chạy gì', async () => {
  const seen = []
  const d = project(rrApp({ 'package.json': { devDependencies: { '@react-router/dev': '8.5.2' } } }))
  const r = await first(d, 'seo-public', { exec: pwExec(pwReport(spec('seo: x')), 0, seen) })
  assert.equal(r.status, 'missing')
  assert.match(r.fix, /npm i -D @playwright\/test/)
  assert.equal(seen.length, 0)
})

test('web-headers: app dựng trang ở máy chủ có file _headers đủ 4 header mà CHƯA đọc được header từ phản hồi thật ⇒ BỎ QUA "chưa kiểm", KHÔNG ĐẠT giả', async () => {
  const d = project(rrApp())
  const r = await first(d, 'web-headers')
  assert.equal(r.status, 'skip')
  assert.match(r.message, /chưa kiểm header của trang dựng ở máy chủ \(React Router/)
  assert.match(r.message, /seo-public/)
  const rep = await check(d, ['web-headers'])
  assert.equal(rep.summary.pass, 0, 'không có dòng ĐẠT nào cho header')
})

test('web-headers: app dựng trang ở máy chủ ⇒ ĐẠT chỉ khi seo-public đã đọc header từ phản hồi thật; ca header không đạt ⇒ KHÔNG ĐẠT kèm lý do; thiếu file header ⇒ vẫn KHÔNG ĐẠT như cũ', async () => {
  const d = project(rrApp())
  const ok = await check(d, ['seo-public', 'web-headers'], { exec: pwExec(pwReport(spec('seo: / có title'), spec(HEADER_SPEC))) })
  assert.deepEqual(ok.results.map((x) => [x.id, x.status]), [['seo-public', 'pass'], ['web-headers', 'pass']])
  assert.match(ok.results[1].message, /phản hồi thật của trang dựng ở máy chủ/)

  const bad = await check(d, ['seo-public', 'web-headers'], { exec: pwExec(pwReport(spec('seo: / có title'), spec(HEADER_SPEC, false, 'script-src phải có nonce')), 1) })
  assert.deepEqual(bad.results.map((x) => [x.id, x.status]), [['seo-public', 'fail'], ['web-headers', 'fail']])
  assert.match(bad.results[1].message, /THIẾU header bảo mật/)
  assert.match(bad.results[1].detail.join('\n'), /script-src phải có nonce/)
  assert.match(bad.results[1].fix, /CODE máy chủ/)

  const noFile = project(rrApp({ 'public/_headers': '' }))
  const lacking = await check(noFile, ['seo-public', 'web-headers'], { exec: pwExec(pwReport(spec(HEADER_SPEC))) })
  assert.equal(lacking.results[1].status, 'fail', 'file header thiếu header vẫn báo như trước, dù phản hồi thật đạt')

  const spa = project({ 'package.json': { devDependencies: { vite: '8' } }, 'index.html': '<div/>', 'public/_headers': HEADERS_FULL })
  assert.equal((await first(spa, 'web-headers')).status, 'pass', 'web tĩnh (SPA) không đổi: file header đủ ⇒ ĐẠT')
})

test('ssrFramework: nhận React Router chế độ framework (trừ ssr: false), Next, Nuxt, SvelteKit, Remix, TanStack Start; SPA / thư viện / package.json hỏng ⇒ null', () => {
  const dep = (name) => project({ 'package.json': { dependencies: { [name]: '1' } } })
  assert.equal(ssrFramework(project(rrApp())), 'React Router (chế độ framework)')
  assert.equal(ssrFramework(project(rrApp({ 'react-router.config.ts': 'export default { ssr: false }\n' }))), null, 'ssr: false = chế độ SPA')
  assert.equal(ssrFramework(project({ 'package.json': { dependencies: { '@react-router/dev': '8' } } })), 'React Router (chế độ framework)', 'chưa có file cấu hình ⇒ mặc định ssr: true')
  for (const [name, label] of [['next', 'Next.js'], ['nuxt', 'Nuxt'], ['@sveltejs/kit', 'SvelteKit'], ['@remix-run/react', 'Remix'], ['@tanstack/react-start', 'TanStack Start']]) assert.equal(ssrFramework(dep(name)), label, name)
  assert.equal(ssrFramework(dep('react')), null)
  assert.equal(ssrFramework(project({ 'package.json': { devDependencies: { vite: '8' } }, 'index.html': '<div/>' })), null)
  assert.equal(ssrFramework(project({ 'package.json': '{ hỏng' })), null)
  assert.equal(ssrFramework(project({})), null)
})

test('appPort: PORT thắng; không có thì cổng đầu tiên MỞ ĐƯỢC BẰNG TRÌNH DUYỆT trong cửa sổ PORT_BASE (bỏ 6000 X11, 5060/5061 SIP…); không có gì ⇒ null', () => {
  assert.equal(appPort({ PORT: '7001', PORT_BASE: '6000' }), 7001)
  assert.equal(appPort({ PORT_BASE: '6000' }), 6001, '6000 bị Chromium chặn (ERR_UNSAFE_PORT)')
  assert.equal(appPort({ PORT_BASE: '5060' }), 5062, '5060 và 5061 bị chặn')
  assert.equal(appPort({ PORT_BASE: '4100' }), 4100)
  assert.equal(appPort({ PORT_BASE: '6660' }), 6660, '6660-6664 mở được; 6665-6669 mới bị chặn')
  assert.equal(appPort({ PORT_BASE: '6665' }), 6670)
  for (const env of [{}, { PORT_BASE: 'abc' }, { PORT_BASE: '0' }, { PORT_BASE: '70000' }, { PORT: 'x' }]) assert.equal(appPort(env), null, JSON.stringify(env))
})

test('PORT_BASE (wt-env) ⇒ mọi checker tự bật app chạy với PORT đó; đã có PORT thì giữ nguyên; không có cả hai thì không thêm PORT', async () => {
  const d = project(rrApp())
  const run = async (env) => { const seen = []; await first(d, 'seo-public', { env, exec: pwExec(pwReport(spec('seo: x')), 0, seen) }); return seen[0].env.PORT }
  assert.equal(await run({ PORT_BASE: '6000' }), '6001')
  assert.equal(await run({ PORT: '7100', PORT_BASE: '6000' }), '7100')
  assert.equal(await run({}), undefined)
})

const DEPCRUISE_APP = (extra = {}) => webProject({ '.dependency-cruiser.mjs': 'export default {}\n', ...extra })
const TYPEGEN_REPORT = (...files) => `${files.map((f) => `  error not-to-unresolvable: src/routes/${f}.tsx → ./+types/${f}\n    Import một file hoặc gói không tìm thấy. Cách sửa: sửa lại đường dẫn\n    import, hoặc cài gói còn thiếu bằng npm i.\n`).join('\n')}\nx ${files.length} dependency violations (${files.length} errors, 0 warnings). 29 modules, 30 dependencies cruised.\n`

test('depcruise: dự án đã chạy react-router typegen (.react-router/types) ⇒ import ./+types/* "không tìm thấy" được bỏ (tsc-build kiểm chúng), nói rõ đã bỏ bao nhiêu; vi phạm khác vẫn KHÔNG ĐẠT, không lẫn dòng typegen', async () => {
  const d = project(DEPCRUISE_APP({ '.react-router/types/src/routes/+types/home.d.ts': 'export {}\n' }))
  const only3 = await first(d, 'depcruise', { exec: async () => ({ ...OK, code: 3, stdout: TYPEGEN_REPORT('home', 'about', 'root') }) })
  assert.equal(only3.status, 'pass', JSON.stringify(only3))
  assert.match(only3.detail.join('\n'), /bỏ 3 import kiểu \.\/\+types\/\*/)

  const mixed = `${TYPEGEN_REPORT('home')}  error arch-web-features-a: src/features/a/x.ts → src/features/b/y.ts\n    Module "features/a" không được import "features/b".\n`
  const bad = await first(d, 'depcruise', { exec: async () => ({ ...OK, code: 2, stdout: mixed }) })
  assert.equal(bad.status, 'fail')
  assert.ok(bad.detail.some((l) => l.includes('src/features/b/y.ts')))
  assert.ok(!bad.detail.some((l) => l.includes('+types')), 'dòng typegen không lẫn vào báo cáo')

  const noTypegen = project(DEPCRUISE_APP())
  const raw = await first(noTypegen, 'depcruise', { exec: async () => ({ ...OK, code: 3, stdout: TYPEGEN_REPORT('home') }) })
  assert.equal(raw.status, 'fail', 'chưa chạy typegen (không có .react-router/types) ⇒ import ./+types/* thật sự không thấy ⇒ vẫn báo')
})

test('seo-public: đọc được báo cáo Playwright dù trước nó có dòng log dạng JSON; không có báo cáo ⇒ null (không đạt giả)', () => {
  const report = JSON.stringify({ config: {}, suites: [{ title: 'seo', specs: [] }] }, null, 2)
  assert.ok(playwrightReport(report)?.suites)
  assert.ok(playwrightReport('{"level":"info","msg":"server lên"}\nRunning 3 tests\n' + report)?.suites)
  assert.equal(playwrightReport('{"level":"info"}\nkhông có báo cáo'), null)
  assert.equal(playwrightReport(''), null)
})

test('ui-token theo diff: dự án cũ có code cứng ở main không làm trượt khi nhánh mới chỉ sửa file đạt chuẩn; sửa file có code cứng ⇒ bị bắt', { skip: AST_GREP ? false : 'máy không có ast-grep/sg' }, async () => {
  const bad = fs.readFileSync(path.join(RULES_DIR, 'ui', 'fixtures', 'ui-token-hardcoded', 'bad.tsx'), 'utf8')
  const good = fs.readFileSync(path.join(RULES_DIR, 'ui', 'fixtures', 'ui-token-hardcoded', 'good.tsx'), 'utf8')
  const d = repo({ 'package.json': '{}', 'src/legacy.tsx': bad })
  git(d, 'checkout', '-q', '-b', 'feat/sach')
  put(d, 'src/moi.tsx', good)
  commit(d, 'them file sach')
  const passRep = await runChecks({ dir: d, checkers: only('ui-token') })
  assert.equal(passRep.results[0].status, 'pass', JSON.stringify(passRep.results[0]))

  put(d, 'src/moi-loi.tsx', bad)
  const failRep = await runChecks({ dir: d, checkers: only('ui-token') })
  assert.equal(failRep.results[0].status, 'fail', JSON.stringify(failRep.results[0]))

  const legacyMain = repo({ 'package.json': '{}', 'src/legacy.tsx': bad })
  const skipMain = await runChecks({ dir: legacyMain, checkers: only('ui-token') })
  assert.equal(skipMain.results[0].status, 'skip', JSON.stringify(skipMain.results[0]))
})

test('ui-token-source: bắt buộc nguồn token ở app có giao diện, bỏ qua thư mục chưa có UI, chặn màu gõ cứng trong CSS mới sửa nhưng miễn CSS cũ ngoài diff, mọi mẫu mới tạo đều đạt', async () => {
  const noUi = project({ 'package.json': '{}' })
  const sk = await check(noUi, ['ui-token-source'])
  assert.equal(sk.results.length, 0, 'chưa có file UI ⇒ quietSkip ẩn khỏi bảng')

  const missingToken = project({ 'package.json': '{}', 'src/App.tsx': 'export function App() { return <div /> }\n' })
  const failMissing = await first(missingToken, 'ui-token-source')
  assert.equal(failMissing.status, 'fail')
  assert.match(failMissing.message, /nguồn design token/i)

  const legacyCssMain = repo({
    'package.json': '{}',
    'src/shared/ui/tokens.css': ':root { --color-text: #111827; --color-bg: #ffffff; --color-accent: #2563eb; }\n',
    'src/legacy.css': '.old { color: #ff0000; }\n',
  })
  const passMain = await first(legacyCssMain, 'ui-token-source')
  assert.equal(passMain.status, 'pass', JSON.stringify(passMain))

  const d = repo({
    'package.json': '{}',
    'src/shared/ui/tokens.css': ':root { --color-text: #111827; --color-bg: #ffffff; --color-accent: #2563eb; }\n',
    'src/legacy.css': '.old { color: #ff0000; }\n',
  })
  git(d, 'checkout', '-q', '-b', 'feat/css')
  put(d, 'src/clean.css', '/* #abcdef trong comment khong tinh */\n.clean { color: var(--color-text); }\n')
  const passClean = await first(d, 'ui-token-source')
  assert.equal(passClean.status, 'pass', JSON.stringify(passClean))

  put(d, 'src/dirty.css', '.dirty { color: #123456; background: rgb(1, 2, 3); }\n')
  const failDirty = await first(d, 'ui-token-source')
  assert.equal(failDirty.status, 'fail')
  assert.ok(failDirty.detail.some((l) => l.includes('src/dirty.css:1')), JSON.stringify(failDirty))

  const seeds = {
    web: { 'package.json': '{}' },
    'web-public': { 'package.json': '{}' },
    desktop: { 'go.mod': 'module x\n', 'wails.json': '{}', 'frontend/package.json': '{}' },
    extension: { 'package.json': '{}', 'wxt.config.ts': 'export default {}\n', 'manifest.json': { manifest_version: 3, name: 'x', version: '1' } },
  }
  for (const [name, baseFiles] of Object.entries(seeds)) {
    const work = project(baseFiles, `tpl-${name} `)
    fs.cpSync(path.resolve(KIT_DIR, 'templates', name, 'overlay'), work, { recursive: true })
    const r = await first(work, 'ui-token-source')
    assert.equal(r?.status, 'pass', `${name}: ${JSON.stringify(r)}`)
  }
})

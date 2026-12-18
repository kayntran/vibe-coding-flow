import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { ds, lay, luu, promptHook, REMINDER, REMINDER_VAULTDOCK, thay, vaultdockCmd } from './khoa.mjs'

// Các test cũ chạy như máy chưa có VaultDock (không đụng VaultDock thật của máy); test VaultDock dùng bản giả bên dưới.
process.env.VAULTDOCK_BIN = ''
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'khoa-'))
// Khoá giả ghép lúc chạy để file test không chứa chuỗi giống khoá thật.
const OPENAI = ['sk', 'proj', 'A'.repeat(20) + 'b1c2D3e4F5g6H7i8J9k0'].join('-')
const GH = 'ghp_' + 'Ab1'.repeat(13)

test('tin có khoá hoặc nhắc tới khoá ⇒ chỉ thêm lời nhắc không in khoá (không chặn, không cất, không chép chữ trong tin)', () => {
  for (const prompt of [`đây là key ${OPENAI}`, 'lưu giúp tôi API key OpenAI', 'mật khẩu database là gì?', `MY_GH=${GH}`]) {
    const out = promptHook({ prompt })
    assert.equal(out?.decision, undefined, prompt)
    assert.equal(out.hookSpecificOutput.additionalContext, REMINDER, prompt)
    assert.ok(!JSON.stringify(out).includes(OPENAI) && !JSON.stringify(out).includes(GH))
  }
  assert.equal(promptHook({ prompt: 'sửa nút Lưu giúp tôi' }), null)
  assert.equal(promptHook({}), null)
})

test('lời nhắc khoá: bắt DEEPSEEK_API_KEY=, CLIENT_SECRET=, "key: …", chữ tổ hợp NFD; bỏ qua chữ thường gặp', () => {
  for (const prompt of ['DEEPSEEK_API_KEY=9f8a7b6c5d4e3f2a1b', 'CLIENT_SECRET=abcd1234efgh5678', 'key: abc123def456ghi', 'mật khẩu'.normalize('NFD') + ' db là gì']) {
    assert.ok(promptHook({ prompt }), prompt)
  }
  for (const prompt of ['khoá nút Lưu khi đang gửi', 'mở khoá tài khoản user', 'giới hạn token của model', 'đọc file .env mẫu', 'token=abc']) {
    assert.equal(promptHook({ prompt }), null, prompt)
  }
})

test('luu: cất khoá vào kho, ghi đè tên cũ, giá trị rỗng/nhiều dòng hoặc tên sai bị từ chối, không in giá trị', () => {
  const d = tmp()
  const vault = path.join(d, 'kho.env')
  const msg = luu('OPENAI_API_KEY', `${OPENAI}\n`, { vault })
  assert.ok(!msg.includes(OPENAI))
  const fresh = OPENAI.replace('b1c2', 'q7w8')
  luu('OPENAI_API_KEY', fresh, { vault })
  assert.equal(fs.readFileSync(vault, 'utf8'), `OPENAI_API_KEY=${fresh}\n`)
  assert.throws(() => luu('OPENAI_API_KEY', '  ', { vault }), /rỗng/)
  assert.throws(() => luu('OPENAI_API_KEY', 'a\nb', { vault }), /nhiều dòng/)
  assert.throws(() => luu('a b', 'x', { vault }), /không hợp lệ/)
})

test('thay: khoá TÊN_2 thay cho TÊN; lay --as chép vào đúng tên app đọc', () => {
  const d = tmp()
  const vault = path.join(d, 'kho.env')
  const proj = path.join(d, 'app')
  fs.mkdirSync(proj)
  const other = OPENAI.replace('b1c2', 'z9y8')
  luu('OPENAI_API_KEY', OPENAI, { vault })
  luu('OPENAI_API_KEY_2', other, { vault })
  lay('OPENAI_API_KEY_2', proj, { vault, as: 'OPENAI_API_KEY' })
  assert.equal(fs.readFileSync(path.join(proj, '.env'), 'utf8'), `OPENAI_API_KEY=${other}\n`)
  thay('OPENAI_API_KEY', 'OPENAI_API_KEY_2', { vault })
  assert.equal(fs.readFileSync(vault, 'utf8'), `OPENAI_API_KEY=${other}\n`)
})

test('lay vào thư mục con của monorepo ⇒ .env được thêm vào .gitignore ở gốc repo', () => {
  const d = tmp()
  const vault = path.join(d, 'kho.env')
  const root = path.join(d, 'mono')
  const web = path.join(root, 'apps', 'web')
  fs.mkdirSync(web, { recursive: true })
  spawnSync('git', ['init', '-q', root], { windowsHide: true })
  luu('OPENAI_API_KEY', OPENAI, { vault })
  const msg = lay('OPENAI_API_KEY', web, { vault })
  assert.match(msg, /\/apps\/web\/\.env/)
  assert.equal(fs.readFileSync(path.join(root, '.gitignore'), 'utf8'), '/apps/web/.env\n')
  assert.doesNotMatch(lay('OPENAI_API_KEY', web, { vault }), /gitignore/, 'đã bị bỏ qua ⇒ không thêm lần hai')
})

test('lay vào .env đã nằm trong git ⇒ báo phải bỏ khỏi git, không nói là đã bảo vệ', () => {
  const d = tmp()
  const vault = path.join(d, 'kho.env')
  const root = path.join(d, 'r')
  fs.mkdirSync(root)
  spawnSync('git', ['init', '-q', root], { windowsHide: true })
  fs.writeFileSync(path.join(root, '.env'), 'A=1\n')
  spawnSync('git', ['-C', root, 'add', '.env'], { windowsHide: true })
  luu('OPENAI_API_KEY', OPENAI, { vault })
  assert.match(lay('OPENAI_API_KEY', root, { vault }), /⚠ \.env đang nằm trong git/)
})

test('kho khoá chỉ chủ máy đọc được (0600), kể cả file có sẵn', { skip: process.platform === 'win32' }, () => {
  const d = tmp()
  const vault = path.join(d, 'kho.env')
  fs.writeFileSync(vault, 'CU=1\n', { mode: 0o644 })
  luu('OPENAI_API_KEY', OPENAI, { vault })
  assert.equal(fs.statSync(vault).mode & 0o777, 0o600)
})

test('lay chép khoá vào .env của dự án, thêm .gitignore khi là repo git; ds chỉ in tên', () => {
  const d = tmp()
  const vault = path.join(d, 'kho.env')
  const proj = path.join(d, 'app')
  fs.mkdirSync(path.join(proj, '.git'), { recursive: true })
  luu('OPENAI_API_KEY', OPENAI, { vault })
  const msg = lay('OPENAI_API_KEY', proj, { vault })
  assert.match(msg, /Đã thêm \.env vào \.gitignore/)
  assert.ok(fs.readFileSync(path.join(proj, '.env'), 'utf8').includes(`OPENAI_API_KEY=${OPENAI}`))
  assert.equal(fs.readFileSync(path.join(proj, '.gitignore'), 'utf8'), '.env\n')
  const list = ds(proj, { vault })
  assert.match(list, /Kho chung: OPENAI_API_KEY/)
  assert.ok(!list.includes(OPENAI))
  assert.throws(() => lay('CHUA_CO', proj, { vault }), /chưa có CHUA_CO/)
  assert.throws(() => lay('a b', proj, { vault }), /không hợp lệ/)
})

// VaultDock giả: [node, script, thư mục trạng thái]; mỗi khoá là một file; có file "down" ⇒ mọi lệnh lỗi (VaultDock tắt); giá trị bắt đầu bằng "echo" ⇒ lỗi in lại giá trị; giá trị < 6 ký tự bị từ chối như bản thật.
function fakeVaultdock() {
  const d = tmp()
  const state = path.join(d, 'state')
  fs.mkdirSync(state)
  const script = path.join(d, 'vd.mjs')
  fs.writeFileSync(script, `import fs from 'node:fs'
import path from 'node:path'
const [state, hub, cmd, sub, name] = process.argv.slice(2)
if (hub !== 'hub') process.exit(2)
if (fs.existsSync(path.join(state, 'down'))) process.exit(1)
if (cmd === 'secret' && sub === 'list' && fs.existsSync(path.join(state, 'badlist'))) console.log('{}')
else if (cmd === 'secret' && sub === 'list') {
  console.log(JSON.stringify({ items: fs.readdirSync(state).filter((n) => n !== 'down' && n !== 'badlist').map((name) => ({ id: 'x', name })) }))
} else if (cmd === 'secret' && sub === 'set') {
  const v = fs.readFileSync(0, 'utf8').trim()
  if (v.startsWith('echo')) { process.stderr.write('vaultdock: bad_value: ' + v.slice(1)); process.exit(1) }
  if (v.startsWith('crash')) process.exit(1)
  if (v.length < 6) { process.stderr.write('vaultdock: value_too_short: secrets: value shorter than MinValueLen\\n'); process.exit(1) }
  fs.writeFileSync(path.join(state, name), v)
} else process.exit(2)
`)
  return { vd: [process.execPath, script, state], state, d }
}

test('VaultDock: luu cất vào VaultDock (không ghi kho-khoá), ds liệt kê tên, không in giá trị', () => {
  const { vd, state, d } = fakeVaultdock()
  const vault = path.join(d, 'kho.env')
  const msg = luu('OPENAI_API_KEY', `${OPENAI}\n`, { vault, vd })
  assert.match(msg, /Đã cất OPENAI_API_KEY vào VaultDock/)
  assert.match(msg, /hub run --/)
  assert.ok(!msg.includes(OPENAI))
  assert.equal(fs.readFileSync(path.join(state, 'OPENAI_API_KEY'), 'utf8'), OPENAI)
  assert.equal(fs.existsSync(vault), false)
  const list = ds(d, { vault, vd })
  assert.match(list, /^VaultDock: OPENAI_API_KEY$/m)
  assert.match(list, /Kho-khoá \(dự phòng\): \(trống\)/)
  assert.ok(!list.includes(OPENAI))
})

test('VaultDock không nhận (khoá quá ngắn) ⇒ rơi về kho-khoá, nói lý do, không lộ giá trị', () => {
  const { vd, d } = fakeVaultdock()
  const vault = path.join(d, 'kho.env')
  const msg = luu('LICENSE_KID', 'ab12', { vault, vd })
  assert.match(msg, /vào kho-khoá \(VaultDock không nhận: .*value_too_short/)
  assert.ok(!msg.includes('ab12'))
  assert.equal(fs.readFileSync(vault, 'utf8'), 'LICENSE_KID=ab12\n')
})

test('VaultDock đang chạy ⇒ lay không ghi .env, chỉ cách chạy qua VaultDock; VaultDock tắt ⇒ lay chép từ kho-khoá như cũ', () => {
  const { vd, state, d } = fakeVaultdock()
  const vault = path.join(d, 'kho.env')
  const proj = path.join(d, 'app')
  fs.mkdirSync(proj)
  fs.writeFileSync(vault, `OPENAI_API_KEY=${OPENAI}\n`)
  fs.writeFileSync(path.join(state, 'OPENAI_API_KEY'), OPENAI)
  const msg = lay('OPENAI_API_KEY', proj, { vault, vd })
  assert.match(msg, /không chép OPENAI_API_KEY ra file/)
  assert.match(msg, /hub__request_secret/)
  assert.match(msg, /hub__write_env/)
  assert.equal(fs.existsSync(path.join(proj, '.env')), false)
  fs.writeFileSync(path.join(state, 'down'), '')
  assert.throws(() => lay('OPENAI_API_KEY', proj, { vault, vd }), /VaultDock không trả lời.*VAULTDOCK_BIN=/)
  assert.equal(fs.existsSync(path.join(proj, '.env')), false, 'VaultDock tắt mà có VaultDock trên máy ⇒ không tự chép ra file')
  assert.match(lay('OPENAI_API_KEY', proj, { vault, vd: null }), /Đã chép OPENAI_API_KEY/)
  assert.equal(fs.readFileSync(path.join(proj, '.env'), 'utf8'), `OPENAI_API_KEY=${OPENAI}\n`)
  assert.match(ds(proj, { vault, vd }), /VaultDock: \(không đọc được/)
})

test('VaultDock đang chạy mà không nhận một khoá ⇒ lay vẫn chép khoá đó từ kho-khoá; tên không ở đâu cả ⇒ chỉ cách xin qua VaultDock', () => {
  const { vd, d } = fakeVaultdock()
  const vault = path.join(d, 'kho.env')
  const proj = path.join(d, 'app')
  fs.mkdirSync(proj)
  luu('LICENSE_KID', 'ab12', { vault, vd })
  assert.match(lay('LICENSE_KID', proj, { vault, vd }), /Đã chép LICENSE_KID/)
  assert.equal(fs.readFileSync(path.join(proj, '.env'), 'utf8'), 'LICENSE_KID=ab12\n')
  assert.match(lay('CHUA_CO', proj, { vault, vd }), /hub__request_secret với CHUA_CO/)
})

test('lay --as khi VaultDock giữ khoá nguồn ⇒ xin theo tên nguồn, nhắc cất dưới tên đích, không ghi file', () => {
  const { vd, state, d } = fakeVaultdock()
  const vault = path.join(d, 'kho.env')
  const proj = path.join(d, 'app')
  fs.mkdirSync(proj)
  fs.writeFileSync(path.join(state, 'STAGING_DB_URL'), 'postgres-staging-x')
  const msg = lay('STAGING_DB_URL', proj, { vault, vd, as: 'DATABASE_URL' })
  assert.match(msg, /hub__request_secret với STAGING_DB_URL/)
  assert.match(msg, /dưới đúng tên DATABASE_URL/)
  assert.equal(fs.existsSync(path.join(proj, '.env')), false)
})

test('VaultDock thoát lỗi mà không tự báo từ chối (bị ngắt…) ⇒ không ghi kho-khoá, báo chưa rõ', () => {
  const { vd, d } = fakeVaultdock()
  const vault = path.join(d, 'kho.env')
  assert.throws(() => luu('X_KEY', 'crash' + OPENAI, { vault, vd }), /chưa biết đã cất X_KEY chưa/)
  assert.equal(fs.existsSync(vault), false)
})

test('lỗi VaultDock có chứa một phần giá trị khoá ⇒ thông báo giấu lỗi đó', () => {
  const { vd, d } = fakeVaultdock()
  const vault = path.join(d, 'kho.env')
  const secret = 'echo' + OPENAI
  const msg = luu('X_KEY', secret, { vault, vd })
  assert.match(msg, /lỗi có chứa giá trị khoá, đã giấu/)
  assert.ok(!msg.includes(secret.slice(1, 20)))
})

test('lời nhắc khoá: máy có VaultDock ⇒ dặn VaultDock; chưa có ⇒ lời nhắc kho-khoá', () => {
  const { vd } = fakeVaultdock()
  const hint = promptHook({ prompt: 'lưu giúp tôi API key OpenAI' }, { vd }).hookSpecificOutput.additionalContext
  assert.equal(hint, REMINDER_VAULTDOCK)
  assert.match(hint, /hub__request_secret/)
  assert.match(hint, /khoa\.mjs luu <TÊN> -/)
  assert.equal(promptHook({ prompt: 'lưu giúp tôi API key OpenAI' }, { vd: null }).hookSpecificOutput.additionalContext, REMINDER)
})

test('tìm VaultDock: VAULTDOCK_BIN rỗng ⇒ tắt; trỏ file có thật ⇒ dùng; không có ⇒ null', () => {
  const d = tmp()
  const bin = path.join(d, process.platform === 'win32' ? 'vaultdock.com' : 'vaultdock')
  assert.equal(vaultdockCmd({ VAULTDOCK_BIN: '' }), null)
  assert.equal(vaultdockCmd({ VAULTDOCK_BIN: bin }), null)
  fs.writeFileSync(bin, '')
  assert.deepEqual(vaultdockCmd({ VAULTDOCK_BIN: bin }), [bin])
  assert.equal(vaultdockCmd({ PATH: d }), null, 'không tìm trên PATH (có thể là node_modules/.bin của dự án)')
  assert.equal(vaultdockCmd({ VAULTDOCK_BIN: path.basename(bin) }), null, 'đường dẫn tương đối không được tin')
  const dirOnly = path.join(tmp(), 'vaultdock')
  fs.mkdirSync(dirOnly)
  assert.equal(vaultdockCmd({ VAULTDOCK_BIN: dirOnly }), null, 'thư mục trùng tên không phải chương trình')
  const local = tmp()
  const inst = path.join(local, 'Programs', 'VaultDock')
  fs.mkdirSync(inst, { recursive: true })
  assert.equal(vaultdockCmd({ LOCALAPPDATA: local }, 'win32'), null)
  fs.writeFileSync(path.join(inst, 'vaultdock.exe'), '')
  assert.deepEqual(vaultdockCmd({ LOCALAPPDATA: local }, 'win32'), [path.join(inst, 'vaultdock.exe')])
  assert.equal(vaultdockCmd({ LOCALAPPDATA: local }, 'linux'), null, 'Linux chỉ dùng VAULTDOCK_BIN')
})

test('VaultDock trả danh sách thiếu (không có items) ⇒ lay không chép khoá cũ ra file', () => {
  const { vd, state, d } = fakeVaultdock()
  const vault = path.join(d, 'kho.env')
  const proj = path.join(d, 'app')
  fs.mkdirSync(proj)
  fs.writeFileSync(vault, 'OLD_KEY=old-value-123\n')
  fs.writeFileSync(path.join(state, 'badlist'), '')
  assert.throws(() => lay('OLD_KEY', proj, { vault, vd }), /VaultDock không trả lời/)
  assert.equal(fs.existsSync(path.join(proj, '.env')), false)
})

import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { after, describe, test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { classify, don, matchesPathInText, quet, removeWorktreeDir, selectHolderPids, sweepWorktrees, withTestTemp } from './don.mjs'

// Repo giả do bộ test dựng phải do chính bộ test dọn. Flow luôn giữ thư mục chứa repo.
const fixtures = new Set()
function tmp() {
  const root = fs.mkdtempSync(path.join(fs.realpathSync.native(os.tmpdir()), 'don-'))
  fixtures.add(root)
  return root
}
after(() => {
  for (const dir of fixtures) {
    if (!fs.existsSync(dir) || fs.realpathSync.native(dir) !== dir) continue
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 })
  }
})
test('FLOW_TMP: thành công dọn đúng lượt, lỗi và ngoại lệ còn tới khi cùng lệnh cùng thư mục đạt', async (t) => {
  const root = tmp()
  t.after(() => fs.rmSync(root, { recursive: true, force: true }))
  const keep = path.join(root, 'evidence')
  fs.writeFileSync(keep, 'ok')
  const warnings = []
  const opts = { root, cwd: root, command: 'test one', warn: x => warnings.push(x) }
  assert.equal(await withTestTemp(async (env) => {
    assert.equal(env.FLOW_TMP, env.TEMP)
    assert.equal(env.TMP, env.TMPDIR)
    fs.writeFileSync(path.join(env.TEMP, 'log'), 'temp')
    await assert.rejects(withTestTemp((child) => {
      assert.notEqual(child.TMP, env.TEMP)
      throw Error('test failure')
    }, opts), /test failure/)
    assert.ok(fs.existsSync(env.TEMP))
    return 7
  }, opts), 7)
  assert.equal(warnings.length, 2)
  assert.equal(await withTestTemp(() => 0, { ...opts, command: 'test two' }), 0)
  assert.equal(await withTestTemp(() => 0, { ...opts, cwd: os.tmpdir() }), 0)
  assert.equal(fs.readdirSync(root).length, 3)
  assert.equal(await withTestTemp(() => 0, opts), 0)
  assert.deepEqual(fs.readdirSync(root), ['evidence'])
})
test('FLOW_TMP: giữ repo và thư mục bị đổi đích trong khi chạy test', async (t) => {
  const root = tmp()
  t.after(() => fs.rmSync(root, { recursive: true, force: true }))
  const warnings = []
  const opts = { root, warn: x => warnings.push(x) }
  const saved = path.join(root, 'saved')
  await withTestTemp(({ TEMP }) => {
    fs.renameSync(TEMP, saved)
    fs.symlinkSync(saved, TEMP, 'junction')
    return 0
  }, opts)
  assert.ok(fs.existsSync(saved))
  let repo
  await withTestTemp(({ TEMP }) => {
    fs.mkdirSync(path.join(TEMP, '.git'))
    repo = TEMP
    return 0
  }, opts)
  assert.ok(fs.existsSync(repo))
  assert.equal(warnings.length, 2)
})
test('FLOW_TMP: --chay giữ mã thoát, in đường dẫn, chạy lại sạch và dọn khi đạt', t => {
  const root = tmp()
  t.after(() => fs.rmSync(root, { recursive: true, force: true }))
  const script = fileURLToPath(new URL('./don.mjs', import.meta.url))
  const run = () => spawnSync(process.execPath, [script, '--chay', 'node check.cjs'], {
    cwd: root, env: { ...process.env, TEMP: root, TMP: root, TMPDIR: root }, windowsHide: true, encoding: 'utf8',
  })
  fs.writeFileSync(path.join(root, 'check.cjs'), "console.log(require('os').tmpdir());process.exit(9)")
  const r = run()
  assert.equal(r.status, 9, r.stderr)
  assert.match(path.basename(r.stdout.trim()), /^flow-test-/)
  assert.ok(r.stderr.includes(r.stdout.trim()))
  assert.ok(fs.existsSync(r.stdout.trim()))
  fs.writeFileSync(path.join(root, 'check.cjs'), "console.log(require('os').tmpdir())")
  const retry = run()
  assert.equal(retry.status, 0, retry.stderr)
  assert.notEqual(retry.stdout.trim(), r.stdout.trim())
  assert.ok(!fs.existsSync(retry.stdout.trim()))
  assert.ok(!fs.existsSync(r.stdout.trim()))
})
test('FLOW_TMP: không dọn lỗi mới phát sinh trong khi chạy song song', async t => {
  const root = tmp()
  t.after(() => fs.rmSync(root, { recursive: true, force: true }))
  const opts = { root, command: 'parallel', warn() {} }
  let failed
  await withTestTemp(async () => {
    await withTestTemp(({ TEMP }) => { failed = TEMP; return 1 }, opts)
    return 0
  }, opts)
  assert.ok(fs.existsSync(failed))
  await withTestTemp(() => 0, opts)
  assert.ok(!fs.existsSync(failed))
})
test('FLOW_TMP: dọn lượt bị ngắt có dấu sau 7 ngày, giữ thư mục không có dấu', async t => {
  const root = tmp()
  t.after(() => fs.rmSync(root, { recursive: true, force: true }))
  const script = new URL('./don.mjs', import.meta.url).href
  const stopped = spawnSync(process.execPath, ['--input-type=module', '-e',
    `import {withTestTemp} from ${JSON.stringify(script)}; await withTestTemp(() => process.exit(6), {root: process.argv[1]})`, root],
  { windowsHide: true, encoding: 'utf8' })
  assert.equal(stopped.status, 6, stopped.stderr)
  const dir = path.join(root, fs.readdirSync(root)[0])
  const other = fs.mkdtempSync(path.join(root, 'flow-test-0123456789abcdefabcd-'))
  const options = { roots: [root], testRoot: root }
  assert.equal(quet(options).removed.length, 0)
  assert.deepEqual(quet({ ...options, now: Date.now() + 8 * 86400000 }).removed.map(x => x.path), [dir])
  assert.ok(fs.existsSync(other))
})
test('FLOW_TMP: sau 7 ngày chỉ dọn lỗi đã đánh dấu, không đụng repo, lượt sống hay dữ liệu mới', async t => {
  const root = tmp()
  t.after(() => fs.rmSync(root, { recursive: true, force: true }))
  const options = { root, command: 'expiry', warn() {} }
  const day = 86400000
  const dirs = []
  for (let i = 0; i < 4; i++) await withTestTemp(({ TEMP }) => { dirs.push(TEMP); return 1 }, options)
  const [old, repo, changed, replaced] = dirs
  fs.mkdirSync(path.join(repo, '.git'))
  const newer = path.join(changed, 'trace')
  fs.writeFileSync(newer, 'x')
  const now = Date.now()
  fs.utimesSync(newer, new Date(now), new Date(now + 4 * day))
  fs.renameSync(replaced, replaced + '.saved')
  fs.mkdirSync(replaced)
  fs.copyFileSync(path.join(replaced + '.saved', '.flow-failed'), path.join(replaced, '.flow-failed'))
  await withTestTemp(({ TEMP }) => {
    const isolated = (n, dry = false) => quet({ roots: [], testRoot: root, now: now + n * day, days: 1, dry })
    assert.equal(isolated(6).removed.length, 0)
    assert.deepEqual(isolated(8, true).removed.map(e => e.path), [old])
    assert.ok(fs.existsSync(old))
    assert.deepEqual(isolated(8).removed.map(e => e.path), [old])
    assert.ok(!fs.existsSync(old))
    assert.ok([repo, changed, replaced, TEMP].every(d => fs.existsSync(d)))
    return 1
  }, options)
})
const git = (dir, ...a) => {
  const r = spawnSync('git', ['-C', dir, '-c', 'user.name=t', '-c', 'user.email=t@t', ...a], { encoding: 'utf8', windowsHide: true })
  assert.equal(r.status, 0, r.stderr)
  return r.stdout
}
function repo() {
  const root = tmp()
  git(root, 'init', '-q', '-b', 'main')
  fs.writeFileSync(path.join(root, 'a.txt'), 'x')
  git(root, 'add', '.')
  git(root, 'commit', '-qm', 'a')
  return root
}

describe('don: từ chối', () => {
  const cwd = tmp()
  const refused = (p, re, opts = { cwd }) => {
    const c = classify(p, opts)
    assert.ok(c.refuse, `phải từ chối ${p}: ${JSON.stringify(c)}`)
    if (re) assert.match(c.refuse, re)
  }
  test('ký tự đại diện, biến', () => {
    refused(path.join(cwd, '*'), /đại diện/)
    refused('$HOME/x', /đại diện/)
    refused('%USERPROFILE%\\x', /đại diện/)
  })
  test('gốc ổ đĩa, thư mục người dùng', () => {
    refused(path.parse(cwd).root, /gốc ổ đĩa/)
    refused(os.homedir(), /người dùng/)
  })
  test('đang đứng trong đó hoặc là cha của chỗ đang đứng', () => {
    const inner = path.join(cwd, 'con')
    fs.mkdirSync(inner)
    refused(cwd, /đang đứng/, { cwd: inner })
    refused(inner, /đang đứng/, { cwd: inner })
  })
  test('thư mục tạm gốc', () => refused(os.tmpdir(), /thư mục tạm|đang đứng|người dùng/))
  test('file thường', () => {
    const f = path.join(cwd, 'f.txt')
    fs.writeFileSync(f, 'x')
    refused(f, /không phải thư mục/)
  })
})

describe('don: thư mục tạm', () => {
  test('dọn được thư mục thường', () => {
    const d = tmp()
    fs.mkdirSync(path.join(d, 'con'))
    fs.writeFileSync(path.join(d, 'con', 'x.txt'), 'x')
    const r = don(d, { cwd: os.homedir() })
    assert.equal(r.ok, true, r.line)
    assert.equal(fs.existsSync(d), false)
  })
  test('có repo git độc lập ngay đây hoặc ở thư mục con ⇒ từ chối, không mất gì', () => {
    const d = repo()
    assert.match(classify(d, { cwd: os.homedir() }).refuse, /repo git độc lập/)
    assert.equal(don(d, { cwd: os.homedir() }).ok, false)
    assert.equal(fs.existsSync(path.join(d, 'a.txt')), true)
    const cha = tmp()
    fs.mkdirSync(path.join(cha, 'a', 'b', '.git'), { recursive: true })
    assert.match(classify(cha, { cwd: os.homedir() }).refuse, /repo git độc lập/)
  })
  test('không có sẵn ⇒ coi như xong', () => {
    assert.equal(don(path.join(os.tmpdir(), 'don-khong-co-that-123')).ok, true)
  })
})

describe('don: thư mục build (coi như nằm ngoài thư mục tạm)', () => {
  test('dọn dist không bị git theo dõi; từ chối build có file đã theo dõi; từ chối thư mục thường', () => {
    const root = tmp()
    const opts = { cwd: root, temps: [] }
    git(root, 'init', '-q', '-b', 'main')
    fs.writeFileSync(path.join(root, '.gitignore'), 'dist\n')
    fs.mkdirSync(path.join(root, 'dist'))
    fs.writeFileSync(path.join(root, 'dist', 'x.js'), 'x')
    fs.mkdirSync(path.join(root, 'build'))
    fs.writeFileSync(path.join(root, 'build', 'y.js'), 'y')
    fs.mkdirSync(path.join(root, 'src'))
    fs.writeFileSync(path.join(root, 'src', 'z.js'), 'z')
    git(root, 'add', '.')
    git(root, 'commit', '-qm', 'a')
    const r = don(path.join(root, 'dist'), opts)
    assert.equal(r.ok, true, r.line)
    assert.equal(fs.existsSync(path.join(root, 'dist')), false)
    assert.match(classify(path.join(root, 'build'), opts).refuse, /git đang theo dõi/)
    assert.match(classify(path.join(root, 'src'), opts).refuse, /không phải thư mục tạm/)
    assert.ok(classify(root, { cwd: os.homedir(), temps: [] }).refuse)
  })
  test('tên giống build nhưng git không bỏ qua (có thể là code chưa commit) ⇒ từ chối, không mất gì', () => {
    const root = repo()
    fs.mkdirSync(path.join(root, 'out'))
    fs.writeFileSync(path.join(root, 'out', 'moi.ts'), 'x')
    const opts = { cwd: root, temps: [] }
    assert.match(classify(path.join(root, 'out'), opts).refuse, /không bỏ qua/)
    assert.equal(don(path.join(root, 'out'), opts).ok, false)
    assert.equal(fs.existsSync(path.join(root, 'out', 'moi.ts')), true)
  })
  test('repo độc lập trong thư mục tên build ⇒ từ chối', () => {
    const root = repo()
    fs.writeFileSync(path.join(root, '.gitignore'), 'build\n')
    fs.mkdirSync(path.join(root, 'build', '.git'), { recursive: true })
    assert.match(classify(path.join(root, 'build'), { cwd: root, temps: [] }).refuse, /repo git độc lập/)
  })
  test('thư mục con của repo nằm trong thư mục tạm ⇒ xét như trong dự án, không xoá nhầm', () => {
    const root = repo() // repo() tạo trong thư mục tạm thật
    fs.mkdirSync(path.join(root, 'src'))
    fs.writeFileSync(path.join(root, 'src', 'moi.ts'), 'x')
    assert.ok(classify(path.join(root, 'src'), { cwd: root }).refuse)
    assert.equal(don(path.join(root, 'src'), { cwd: root }).ok, false)
    assert.equal(fs.existsSync(path.join(root, 'src', 'moi.ts')), true)
  })
  test('thư mục nhà là repo git (bọc ngoài thư mục tạm) ⇒ đồ trong thư mục tạm vẫn dọn được', () => {
    const nha = repo()
    const temp = path.join(nha, 'AppData', 'Local', 'Temp')
    fs.mkdirSync(path.join(temp, 'planfix'), { recursive: true })
    fs.writeFileSync(path.join(temp, 'planfix', 'a.txt'), 'x')
    const r = don(path.join(temp, 'planfix'), { cwd: nha, temps: [temp] })
    assert.equal(r.ok, true, r.line)
    assert.equal(fs.existsSync(path.join(temp, 'planfix')), false)
    assert.match(classify(temp, { cwd: nha, temps: [temp] }).refuse, /chính thư mục tạm/)
  })
  test('bản sao làm việc git đã gỡ nhưng còn sót file trong .claude/worktrees ⇒ dọn được; git còn theo dõi file ⇒ từ chối', () => {
    const root = repo()
    const sot = path.join(root, '.claude', 'worktrees', 'agent-a7fc')
    fs.mkdirSync(path.join(sot, 'packages'), { recursive: true })
    fs.writeFileSync(path.join(sot, 'package.json'), '{}')
    const r = don(sot, { cwd: root, temps: [] })
    assert.equal(r.ok, true, r.line)
    assert.equal(fs.existsSync(sot), false)
    const theoDoi = path.join(root, '.claude', 'worktrees', 'ghi-chu')
    fs.mkdirSync(theoDoi, { recursive: true })
    fs.writeFileSync(path.join(theoDoi, 'a.md'), 'x')
    git(root, 'add', '.')
    git(root, 'commit', '-qm', 'b')
    assert.match(classify(theoDoi, { cwd: root, temps: [] }).refuse, /git đang theo dõi/)
    const khac = path.join(root, 'tools', 'worktrees', 'x')
    fs.mkdirSync(khac, { recursive: true })
    assert.ok(classify(khac, { cwd: root, temps: [] }).refuse)
  })
  test('worktree thật trong .claude/worktrees còn thay đổi chưa commit ⇒ vẫn từ chối', () => {
    const root = repo()
    const wt = path.join(root, '.claude', 'worktrees', 'dang-lam')
    git(root, 'worktree', 'add', '-q', '-b', 'dang-lam', wt)
    fs.writeFileSync(path.join(wt, 'moi.ts'), 'x')
    assert.equal(don(wt, { cwd: root, temps: [] }).ok, false)
    assert.equal(fs.existsSync(path.join(wt, 'moi.ts')), true)
  })
  test('repo độc lập nằm sâu nhiều cấp ⇒ từ chối', () => {
    const cha = tmp()
    fs.mkdirSync(path.join(cha, 'a', 'b', 'c', 'd', '.git'), { recursive: true })
    assert.match(classify(cha, { cwd: os.homedir() }).refuse, /repo git độc lập/)
  })
  test('src/target bị .gitignore bỏ qua nhưng không ở gốc dự án ⇒ từ chối; cạnh package.json thì dọn được', () => {
    const root = repo()
    fs.writeFileSync(path.join(root, '.gitignore'), 'target/\ndist/\nnode_modules/\n')
    fs.mkdirSync(path.join(root, 'src', 'target'), { recursive: true })
    fs.writeFileSync(path.join(root, 'src', 'target', 'moi.ts'), 'x')
    fs.mkdirSync(path.join(root, 'apps', 'web', 'dist'), { recursive: true })
    fs.writeFileSync(path.join(root, 'apps', 'web', 'package.json'), '{}')
    fs.mkdirSync(path.join(root, 'libs', 'x', 'node_modules'), { recursive: true })
    const opts = { cwd: root, temps: [] }
    assert.match(classify(path.join(root, 'src', 'target'), opts).refuse, /thư mục code/)
    assert.equal(classify(path.join(root, 'apps', 'web', 'dist'), opts).kind, 'build')
    assert.equal(classify(path.join(root, 'libs', 'x', 'node_modules'), opts).kind, 'build')
  })
  test('thư mục tên dist không nằm trong repo nào ⇒ từ chối', () => {
    const root = tmp()
    fs.mkdirSync(path.join(root, 'dist'))
    assert.match(classify(path.join(root, 'dist'), { cwd: root, temps: [] }).refuse, /git repo/)
  })
})

describe('don: worktree', () => {
  const addWt = (root, name) => {
    const wt = path.join(root, '.wt', name)
    git(root, 'worktree', 'add', '-q', '-b', name, wt)
    return fs.realpathSync.native(wt)
  }
  test('đã gộp sạch ⇒ gỡ, nhánh chính không đổi', () => {
    const root = repo()
    const wt = addWt(root, 'xong')
    const r = don(wt, { cwd: root })
    assert.equal(r.ok, true, r.line)
    assert.match(r.line, /worktree/)
    assert.equal(fs.existsSync(wt), false)
    assert.equal(git(root, 'worktree', 'list').includes('xong'), false)
    assert.equal(fs.existsSync(path.join(root, 'a.txt')), true)
  })
  test('còn thay đổi chưa commit ⇒ từ chối, không mất gì', () => {
    const root = repo()
    const wt = addWt(root, 'do')
    fs.writeFileSync(path.join(wt, 'moi.txt'), 'x')
    assert.match(classify(wt, { cwd: root }).refuse, /chưa commit/)
    assert.equal(don(wt, { cwd: root }).ok, false)
    assert.equal(fs.existsSync(path.join(wt, 'moi.txt')), true)
  })
  test('còn commit chưa gộp ⇒ từ chối', () => {
    const root = repo()
    const wt = addWt(root, 'chua')
    fs.writeFileSync(path.join(wt, 'b.txt'), 'x')
    git(wt, 'add', '.')
    git(wt, 'commit', '-qm', 'b')
    assert.match(classify(wt, { cwd: root }).refuse, /chưa gộp/)
  })
  test('đang khoá ⇒ từ chối', () => {
    const root = repo()
    const wt = addWt(root, 'khoa')
    git(root, 'worktree', 'lock', wt)
    assert.match(classify(wt, { cwd: root }).refuse, /khoá/)
  })
  test('nhánh chính theo origin/HEAD: repo dùng master mà có nhánh main phụ vẫn đối chiếu đúng', () => {
    const root = repo()
    git(root, 'branch', '-m', 'main', 'master')
    git(root, 'update-ref', 'refs/remotes/origin/master', 'HEAD')
    git(root, 'symbolic-ref', 'refs/remotes/origin/HEAD', 'refs/remotes/origin/master')
    const wt = addWt(root, 'viec')
    fs.writeFileSync(path.join(wt, 'b.txt'), 'x')
    git(wt, 'add', '.')
    git(wt, 'commit', '-qm', 'b')
    git(root, 'branch', 'main', 'viec') // nhánh main phụ trùng HEAD của worktree
    assert.match(classify(wt, { cwd: root }).refuse, /chưa gộp vào master/)
  })
  test('có cả main lẫn master mà không có origin/HEAD ⇒ từ chối', () => {
    const root = repo()
    git(root, 'branch', 'master')
    const wt = addWt(root, 'hai')
    assert.match(classify(wt, { cwd: root }).refuse, /cả main lẫn master/)
  })
  test('worktree có repo hoặc worktree lồng bên trong phần bị ignore ⇒ từ chối, không mất gì', () => {
    const root = repo()
    fs.writeFileSync(path.join(root, '.gitignore'), '.claude/\n')
    git(root, 'add', '.')
    git(root, 'commit', '-qm', 'ignore')
    const wt = addWt(root, 'long')
    fs.mkdirSync(path.join(wt, '.claude', 'worktrees', 'b', '.git'), { recursive: true })
    assert.match(classify(wt, { cwd: root }).refuse, /lồng/)
    assert.equal(don(wt, { cwd: root }).ok, false)
    assert.equal(fs.existsSync(path.join(wt, '.claude', 'worktrees', 'b')), true)
  })
  test('repo bare trong thư mục tạm ⇒ từ chối', () => {
    const d = tmp()
    fs.writeFileSync(path.join(d, 'HEAD'), 'ref: refs/heads/main\n')
    fs.mkdirSync(path.join(d, 'objects'))
    fs.mkdirSync(path.join(d, 'refs'))
    assert.match(classify(d, { cwd: os.homedir() }).refuse, /repo git độc lập/)
  })
  test('thư mục con của repo mà git báo lỗi ⇒ từ chối, không coi là thư mục tạm', () => {
    const root = tmp()
    fs.mkdirSync(path.join(root, '.git'))
    fs.mkdirSync(path.join(root, 'src'))
    assert.match(classify(path.join(root, 'src'), { cwd: os.homedir() }).refuse, /git đang báo lỗi/)
  })
  test('thư mục chính của repo không phải worktree phụ', () => {
    const root = repo()
    const c = classify(root, { cwd: os.homedir() })
    assert.notEqual(c.kind, 'worktree')
  })
})

describe('don --quet: đồ tạm cũ không ai đụng [12e1]', () => {
  const DAY = 86400000
  const cwd = os.homedir()
  const lamCu = (p) => { const t = new Date(Date.now() - 30 * DAY); fs.utimesSync(p, t, t) }
  const later = Date.now() + 30 * DAY // nhìn từ 30 ngày sau: mọi thứ vừa tạo đều đã cũ
  const names = (list) => list.map((x) => path.basename(x.path)).sort()

  function mixed() {
    const root = tmp()
    const cu = path.join(root, 'cu')
    fs.mkdirSync(cu)
    fs.writeFileSync(path.join(cu, 'a.log'), 'xyz')
    lamCu(path.join(cu, 'a.log'))
    lamCu(cu)
    fs.writeFileSync(path.join(root, 'le.png'), 'xx')
    lamCu(path.join(root, 'le.png'))
    fs.mkdirSync(path.join(root, 'moi'))
    const lai = path.join(root, 'lai') // thư mục cũ nhưng bên trong có file vừa sửa
    fs.mkdirSync(path.join(lai, 'con'), { recursive: true })
    fs.writeFileSync(path.join(lai, 'con', 'vua-sua.txt'), 'x')
    lamCu(path.join(lai, 'con'))
    lamCu(lai)
    return root
  }

  const theoGioSua = (st) => st.mtimeMs // các test dựng đồ "cũ" bằng cách chỉnh giờ sửa ⇒ chỉ nhìn giờ sửa

  test('thư mục cũ và file lẻ cũ bị dọn; mục còn mới và thư mục cũ có file vừa sửa bên trong thì giữ nguyên', () => {
    const root = mixed()
    const r = quet({ roots: [root], cwd, stamp: theoGioSua })
    assert.deepEqual(names(r.removed), ['cu', 'le.png'])
    assert.equal(r.fresh, 2)
    assert.equal(r.bytes, 5)
    assert.deepEqual(fs.readdirSync(root).sort(), ['lai', 'moi'])
    assert.equal(fs.existsSync(path.join(root, 'lai', 'con', 'vua-sua.txt')), true)
  })

  test('chạy thử (dry) kể đúng những mục sẽ dọn nhưng không xoá gì', () => {
    const root = mixed()
    const r = quet({ roots: [root], cwd, dry: true, stamp: theoGioSua })
    assert.deepEqual(names(r.removed), ['cu', 'le.png'])
    assert.deepEqual(fs.readdirSync(root).sort(), ['cu', 'lai', 'le.png', 'moi'])
  })

  test('đồ vừa đưa vào hôm nay nhưng giờ sửa cũ (vừa giải nén, vừa chép vào) ⇒ còn mới, không dọn', () => {
    const root = mixed() // mọi thứ vừa tạo; một số bị chỉnh giờ sửa lùi 30 ngày
    const r = quet({ roots: [root], cwd })
    assert.deepEqual(r.removed, [])
    assert.equal(r.fresh, 4)
    assert.deepEqual(fs.readdirSync(root).sort(), ['cu', 'lai', 'le.png', 'moi'])
  })

  test('bản tải về nguyên vẹn thì dọn; mọi repo còn thứ chỉ có ở máy này thì giữ và không mất gì', () => {
    const origin = repo()
    const root = tmp()
    const NET = 'https://example.invalid/x.git'
    const clone = (name, url = NET) => {
      const d = path.join(root, name)
      git(root, 'clone', '-q', origin, d)
      if (url) git(d, 'remote', 'set-url', 'origin', url)
      return d
    }
    clone('sach')
    const coCommit = clone('co-commit')
    fs.writeFileSync(path.join(coCommit, 'moi.txt'), 'x')
    git(coCommit, 'add', '.')
    git(coCommit, 'commit', '-qm', 'chua day')
    fs.writeFileSync(path.join(clone('co-file-moi'), 'nhap.txt'), 'việc dở chưa add')
    clone('noi-day-tai-may', null) // nơi đẩy lên là một đường dẫn trên máy
    const long = clone('long') // repo ngoài sạch, nhưng bên trong (phần bị bỏ qua) có repo riêng chỉ nằm trên máy
    fs.appendFileSync(path.join(long, '.git', 'info', 'exclude'), 'vendor/\n')
    fs.mkdirSync(path.join(long, 'vendor', 'lib'), { recursive: true })
    git(path.join(long, 'vendor', 'lib'), 'init', '-q', '-b', 'main')
    fs.writeFileSync(path.join(long, 'vendor', 'lib', 'c.txt'), 'x')
    git(path.join(long, 'vendor', 'lib'), 'add', '.')
    git(path.join(long, 'vendor', 'lib'), 'commit', '-qm', 'c')
    const rieng = path.join(root, 'rieng')
    fs.mkdirSync(rieng)
    git(rieng, 'init', '-q', '-b', 'main')
    fs.writeFileSync(path.join(rieng, 'b.txt'), 'x')
    git(rieng, 'add', '.')
    git(rieng, 'commit', '-qm', 'b')
    git(origin, 'worktree', 'add', '-q', '-b', 'wt', path.join(root, 'wt'))
    const r = quet({ roots: [root], cwd, now: later })
    assert.deepEqual(names(r.removed), ['sach'])
    assert.deepEqual(fs.readdirSync(root).sort(), ['co-commit', 'co-file-moi', 'long', 'noi-day-tai-may', 'rieng', 'wt'])
    const why = Object.fromEntries(r.kept.map((x) => [path.basename(x.path), x.why]))
    assert.match(why['co-commit'], /chưa đẩy lên/)
    assert.match(why['co-file-moi'], /file mới/)
    assert.match(why['noi-day-tai-may'], /chỉ nằm trên máy/)
    assert.match(why.long, /chỉ nằm trên máy/)
    assert.match(why.rieng, /chỉ nằm trên máy/)
    assert.match(why.wt, /worktree/)
    for (const f of ['co-commit/moi.txt', 'co-file-moi/nhap.txt', 'long/vendor/lib/c.txt', 'rieng/b.txt', 'wt/a.txt']) assert.equal(fs.existsSync(path.join(root, f)), true, f)
  })

  test('thư mục cũ đang có tiến trình đứng bên trong ⇒ giữ nguyên, không mất file nào', { skip: process.platform !== 'win32' }, async () => {
    const root = tmp()
    const dang = path.join(root, 'dang-dung')
    fs.mkdirSync(path.join(dang, 'con'), { recursive: true })
    fs.writeFileSync(path.join(dang, 'con', 'a.txt'), 'x')
    const child = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 30000)'], { cwd: dang, stdio: 'ignore', windowsHide: true })
    try {
      await new Promise((r) => setTimeout(r, 500))
      const r = quet({ roots: [root], cwd, now: later })
      assert.deepEqual(r.removed, [])
      assert.match(r.kept[0].why, /đang được dùng/)
      assert.equal(fs.existsSync(path.join(dang, 'con', 'a.txt')), true)
    } finally {
      child.kill()
    }
  })

  test('liên kết tắt tới thư mục khác ⇒ giữ, thư mục đích không mất gì', () => {
    const dich = tmp()
    fs.writeFileSync(path.join(dich, 'quy.txt'), 'x')
    const root = tmp()
    fs.symlinkSync(dich, path.join(root, 'lk'), 'junction')
    const r = quet({ roots: [root], cwd, now: later })
    assert.deepEqual(r.removed, [])
    assert.match(r.kept[0].why, /liên kết tắt/)
    assert.equal(fs.existsSync(path.join(dich, 'quy.txt')), true)
  })

  test('có mốc bật (lượt tự quét): đồ có từ trước mốc không bao giờ bị đụng dù cũ tới đâu; đồ tạo sau mốc thì dọn như thường', () => {
    const root = mixed() // mọi thứ vừa tạo ra lúc này
    const truoc = quet({ roots: [root], cwd, now: later, since: Date.now() + 60000 }) // bật tự dọn SAU khi đống này đã có
    assert.deepEqual(truoc.removed, [])
    assert.deepEqual(truoc.kept, [])
    assert.equal(truoc.before, 4)
    assert.deepEqual(fs.readdirSync(root).sort(), ['cu', 'lai', 'le.png', 'moi'])
    const sau = quet({ roots: [root], cwd, now: later, since: Date.now() - 3600000 }) // đống này sinh ra sau khi bật
    assert.equal(sau.before, 0)
    assert.deepEqual(names(sau.removed), ['cu', 'lai', 'le.png', 'moi'])
    assert.deepEqual(fs.readdirSync(root), [])
  })

  test('mốc bật không phải số ⇒ không chạy (không bao giờ rơi về quét không mốc)', () => {
    assert.throws(() => quet({ roots: [mixed()], cwd, since: Number.NaN }), /mốc --tu/)
    // Gọi qua dòng lệnh luôn kèm --thu: lỡ phần kiểm mốc bị làm hỏng thì bài này cũng chỉ liệt kê, không xoá gì trên máy thật.
    const script = fileURLToPath(new URL('./don.mjs', import.meta.url))
    // Gọi hàm: 0 = không truyền mốc (user bảo dọn cả đồ cũ); mọi mốc khác trước ngày tính năng ra đời đều bị từ chối.
    for (const bad of [-5, 1, Date.UTC(2020, 0, 1), Number.POSITIVE_INFINITY]) {
      assert.throws(() => quet({ roots: [], cwd, since: bad }), /mốc --tu/, String(bad))
    }
    // '', ' ', '0', '0x0' qua Number() đều ra 0 ("không mốc"); mốc trước ngày tính năng ra đời cũng coi như không mốc ⇒ tất cả phải bị từ chối.
    const tails = [[], ['abc'], [''], [' '], ['0'], ['-0'], ['0x0'], ['1'], ['-5'], ['1e15'], [String(Date.UTC(2020, 0, 1))], ['--ngay', '7']]
    for (const args of tails.map((t) => ['--quet', '--thu', '--tu', ...t])) {
      const r = spawnSync(process.execPath, [script, ...args], { encoding: 'utf8', windowsHide: true })
      assert.equal(r.status, 2, JSON.stringify(args))
      assert.match(r.stderr, /mốc --tu/)
      assert.equal(r.stdout, '', 'không được liệt kê hay dọn gì khi mốc sai')
    }
  })

  test('số ngày dưới 1 ⇒ không chạy (tránh xoá đồ đang dùng)', () => {
    assert.throws(() => quet({ roots: [mixed()], cwd, days: 0 }), /từ 1 trở lên/)
    assert.throws(() => quet({ roots: [], cwd, days: Number.NaN }), /từ 1 trở lên/)
  })
})

describe('don --worktrees: tự dọn worktree sạch đã gộp, giữ worktree đang dùng/chưa gộp/ngoài .claude/worktrees/có file ignored nhạy cảm', () => {
  test('sweepWorktrees: dọn worktree đã gộp + leftover trong .claude/worktrees (kể cả có dist/), xoá nhánh bằng -d; giữ main, dirty, unmerged, locked, ngoài .claude/worktrees, có .env bị ignore và mới hoạt động', () => {
    const repoDir = tmp()
    git(repoDir, 'init', '-q', '-b', 'main')
    fs.writeFileSync(path.join(repoDir, 'a.txt'), 'a\n')
    fs.writeFileSync(path.join(repoDir, '.gitignore'), '.env\ndist/\n')
    git(repoDir, 'add', 'a.txt', '.gitignore')
    git(repoDir, 'commit', '-qm', 'init')

    const wMergedOld = path.join(repoDir, '.claude', 'worktrees', 'merged-old')
    const wBuildOnly = path.join(repoDir, '.claude', 'worktrees', 'build-only')
    const wEnvIgnored = path.join(repoDir, '.claude', 'worktrees', 'has-env')
    const wMergedFresh = path.join(repoDir, '.claude', 'worktrees', 'merged-fresh')
    const wGitMetaFresh = path.join(repoDir, '.claude', 'worktrees', 'git-meta-fresh')
    const wDirty = path.join(repoDir, '.claude', 'worktrees', 'dirty')
    const wUnmerged = path.join(repoDir, '.claude', 'worktrees', 'unmerged')
    const wLocked = path.join(repoDir, '.claude', 'worktrees', 'locked')
    const wLeftover = path.join(repoDir, '.claude', 'worktrees', 'leftover-old')
    const wOutside = path.join(tmp(), 'outside-wt')

    for (const [dir, br] of [
      [wMergedOld, 'feat/merged-old'],
      [wBuildOnly, 'feat/build-only'],
      [wEnvIgnored, 'feat/has-env'],
      [wMergedFresh, 'feat/merged-fresh'],
      [wGitMetaFresh, 'feat/git-meta-fresh'],
      [wDirty, 'feat/dirty'],
      [wUnmerged, 'feat/unmerged'],
      [wLocked, 'feat/locked'],
      [wOutside, 'feat/outside'],
    ]) {
      git(repoDir, 'worktree', 'add', '-q', '-b', br, dir)
    }
    fs.mkdirSync(path.join(wBuildOnly, 'dist'), { recursive: true })
    fs.writeFileSync(path.join(wBuildOnly, 'dist', 'bundle.js'), 'console.log(1)\n')
    fs.writeFileSync(path.join(wEnvIgnored, '.env'), 'SECRET=1\n')
    fs.writeFileSync(path.join(wDirty, 'draft.txt'), 'do')
    fs.writeFileSync(path.join(wUnmerged, 'b.txt'), 'b\n')
    git(wUnmerged, 'add', 'b.txt')
    git(wUnmerged, 'commit', '-qm', 'rieng')
    git(repoDir, 'worktree', 'lock', wLocked)
    fs.mkdirSync(wLeftover, { recursive: true })
    fs.writeFileSync(path.join(wLeftover, 'cache.txt'), 'stale')

    const now = Date.now()
    const oldDate = new Date(now - 2 * 3600_000)
    const freshDate = new Date(now - 2 * 60_000)
    const setTreeTime = (dir, d) => {
      for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
        const sub = path.join(dir, e.name)
        if (e.isDirectory() && e.name === '.git') continue
        if (e.isDirectory()) setTreeTime(sub, d)
        else fs.utimesSync(sub, d, d)
      }
      fs.utimesSync(dir, d, d)
    }
    const setMetaTime = (name, d) => {
      const gd = path.join(repoDir, '.git', 'worktrees', name)
      if (!fs.existsSync(gd)) return
      setTreeTime(gd, d)
    }
    for (const d of [wMergedOld, wBuildOnly, wEnvIgnored, wLeftover, wGitMetaFresh, wOutside]) setTreeTime(d, oldDate)
    for (const name of ['merged-old', 'build-only', 'has-env', 'git-meta-fresh', 'outside-wt']) setMetaTime(name, oldDate)
    setTreeTime(wMergedFresh, freshDate)
    const metaIndex = path.join(repoDir, '.git', 'worktrees', 'git-meta-fresh', 'index')
    fs.utimesSync(metaIndex, freshDate, freshDate)

    const stampByMtime = (st) => st.mtimeMs
    const dryRun = sweepWorktrees(repoDir, { dry: true, minAgeMin: 30, cwd: repoDir, now, stamp: stampByMtime })
    assert.deepEqual(dryRun.removed.map((x) => path.basename(x.path)).sort(), ['build-only', 'leftover-old', 'merged-old'])
    assert.equal(fs.existsSync(wMergedOld), true, '--thu không xoá')

    const realRun = sweepWorktrees(repoDir, { dry: false, minAgeMin: 30, cwd: repoDir, now, stamp: stampByMtime })
    assert.deepEqual(realRun.removed.map((x) => path.basename(x.path)).sort(), ['build-only', 'leftover-old', 'merged-old'])
    assert.equal(realRun.removed.find((x) => path.basename(x.path) === 'merged-old').branchDeleted, true)
    assert.equal(fs.existsSync(wMergedOld), false)
    assert.equal(fs.existsSync(wBuildOnly), false)
    assert.equal(fs.existsSync(wLeftover), false)

    const keptByName = Object.fromEntries(realRun.kept.map((x) => [path.basename(x.path), x.why]))
    assert.match(keptByName['merged-fresh'], /hoạt động.*phút gần đây/)
    assert.match(keptByName['git-meta-fresh'], /hoạt động.*phút gần đây/)
    assert.match(keptByName['has-env'], /ignored?|\.gitignore/i)
    assert.match(keptByName['outside-wt'], /ngoài \.claude\/worktrees/)
    assert.match(keptByName.dirty, /thay đổi chưa commit/)
    assert.match(keptByName.unmerged, /chưa gộp/)
    assert.match(keptByName.locked, /khoá/)
    for (const stay of [repoDir, wEnvIgnored, wMergedFresh, wGitMetaFresh, wDirty, wUnmerged, wLocked, wOutside]) {
      assert.equal(fs.existsSync(stay), true)
    }

    const withAll = sweepWorktrees(repoDir, { dry: false, minAgeMin: 30, all: true, cwd: repoDir, now, stamp: stampByMtime })
    assert.deepEqual(withAll.removed.map((x) => path.basename(x.path)), ['outside-wt'])
    assert.equal(fs.existsSync(wOutside), false)
  })

  test('CLI --worktrees [repo] [--thu] [--tuoi <phut>] [--tat-ca]: chạy thật và từ chối cờ/tuổi sai', () => {
    const repoDir = tmp()
    git(repoDir, 'init', '-q', '-b', 'main')
    fs.writeFileSync(path.join(repoDir, 'a.txt'), 'a\n')
    git(repoDir, 'add', 'a.txt')
    git(repoDir, 'commit', '-qm', 'init')
    const wt = path.join(repoDir, '.claude', 'worktrees', 'old-cli')
    const wtOut = path.join(tmp(), 'cli-outside')
    git(repoDir, 'worktree', 'add', '-q', '-b', 'feat/old-cli', wt)
    git(repoDir, 'worktree', 'add', '-q', '-b', 'feat/cli-outside', wtOut)

    const script = fileURLToPath(new URL('./don.mjs', import.meta.url))
    const ok = spawnSync(process.execPath, [script, '--worktrees', repoDir, '--thu', '--tuoi', '0'], { encoding: 'utf8', windowsHide: true })
    assert.equal(ok.status, 0, ok.stderr)
    assert.match(ok.stdout, /sẽ dọn worktree:.*old-cli/)
    assert.match(ok.stdout, /giữ:.*cli-outside.*ngoài \.claude\/worktrees/)
    assert.equal(fs.existsSync(wt), true, '--thu không xoá')

    const clean = spawnSync(process.execPath, [script, '--worktrees', repoDir, '--tuoi', '0'], { encoding: 'utf8', windowsHide: true })
    assert.equal(clean.status, 0, clean.stderr)
    assert.match(clean.stdout, /đã dọn worktree:.*old-cli/)
    assert.equal(fs.existsSync(wt), false)
    assert.equal(fs.existsSync(wtOut), true, 'mặc định giữ worktree ngoài .claude/worktrees')

    const cleanAll = spawnSync(process.execPath, [script, '--worktrees', repoDir, '--tuoi', '0', '--tat-ca'], { encoding: 'utf8', windowsHide: true })
    assert.equal(cleanAll.status, 0, cleanAll.stderr)
    assert.match(cleanAll.stdout, /đã dọn worktree:.*cli-outside/)
    assert.equal(fs.existsSync(wtOut), false)

    const bad = spawnSync(process.execPath, [script, '--worktrees', repoDir, '--tuoi', '-1'], { encoding: 'utf8', windowsHide: true })
    assert.equal(bad.status, 2)
  })

  test('nhận diện nhánh đã cherry-pick vào main (kể cả khi main đã đi tiếp) nhưng từ chối nếu vẫn còn commit chưa chép', () => {
    const repoDir = tmp()
    git(repoDir, 'init', '-q', '-b', 'main')
    fs.writeFileSync(path.join(repoDir, 'a.txt'), 'a\n')
    git(repoDir, 'add', 'a.txt')
    git(repoDir, 'commit', '-qm', 'init')

    const wCp = path.join(repoDir, '.claude', 'worktrees', 'cp-done')
    const wExtra = path.join(repoDir, '.claude', 'worktrees', 'cp-partial')
    git(repoDir, 'worktree', 'add', '-q', '-b', 'feat/cp-done', wCp)
    git(repoDir, 'worktree', 'add', '-q', '-b', 'feat/cp-partial', wExtra)

    fs.writeFileSync(path.join(wCp, 'cp.txt'), 'cherry\n')
    git(wCp, 'add', 'cp.txt')
    git(wCp, 'commit', '-qm', 'feat cherry')
    const shaCp = git(wCp, 'rev-parse', 'HEAD').trim()

    fs.writeFileSync(path.join(wExtra, 'p1.txt'), 'p1\n')
    git(wExtra, 'add', 'p1.txt')
    git(wExtra, 'commit', '-qm', 'p1')
    const shaP1 = git(wExtra, 'rev-parse', 'HEAD').trim()
    fs.writeFileSync(path.join(wExtra, 'p2.txt'), 'p2\n')
    git(wExtra, 'add', 'p2.txt')
    git(wExtra, 'commit', '-qm', 'p2')

    git(repoDir, 'cherry-pick', shaCp, shaP1)
    fs.writeFileSync(path.join(repoDir, 'other.txt'), 'khac\n')
    git(repoDir, 'add', 'other.txt')
    git(repoDir, 'commit', '-qm', 'main moved ahead')

    const r = sweepWorktrees(repoDir, { dry: false, minAgeMin: 0, cwd: repoDir })
    assert.deepEqual(r.removed.map((x) => path.basename(x.path)), ['cp-done'])
    assert.equal(r.removed[0].branchDeleted, true)
    assert.equal(fs.existsSync(wCp), false)
    assert.equal(fs.existsSync(wExtra), true)
    assert.match(r.kept.find((x) => path.basename(x.path) === 'cp-partial').why, /chưa gộp/)
  })

  test('monorepo build con + .eslintcache được dọn với skippedBuild; giữ .env/DB/.envrc/credentials/sqlite-wal, repo trong .cache/build, .next mới sửa và data/out không có manifest', () => {
    const repoDir = tmp()
    git(repoDir, 'init', '-q', '-b', 'main')
    fs.writeFileSync(path.join(repoDir, 'a.txt'), 'a\n')
    fs.mkdirSync(path.join(repoDir, 'src'), { recursive: true })
    fs.writeFileSync(path.join(repoDir, 'src', 'new.js'), 'const x = 1\n')
    fs.mkdirSync(path.join(repoDir, 'deploy', 'build'), { recursive: true })
    fs.writeFileSync(path.join(repoDir, 'deploy', 'build', 'Dockerfile'), 'FROM node:22\n')
    for (const mf of ['web/package.json', 'app/Cargo.toml', 'server/package.json', 'a/package.json']) {
      fs.mkdirSync(path.dirname(path.join(repoDir, mf)), { recursive: true })
      fs.writeFileSync(path.join(repoDir, mf), mf.endsWith('.toml') ? '[package]\nname="app"\n' : '{"name":"sub"}\n')
    }
    fs.mkdirSync(path.join(repoDir, '.next', 'server'), { recursive: true })
    fs.writeFileSync(path.join(repoDir, '.next', 'server', 'page.js'), 'export default {}\n')
    fs.writeFileSync(path.join(repoDir, '.gitignore'), 'node_modules/\ndist/\n.astro/\n.wrangler/\ntarget/\nbuild/\n.cache/\n.next/\nout/\n.eslintcache\n.env\n*.sqlite\n')
    git(repoDir, 'add', 'a.txt', 'src/new.js', 'web/package.json', 'app/Cargo.toml', 'server/package.json', 'a/package.json', '.gitignore')
    git(repoDir, 'add', '-f', 'deploy/build/Dockerfile', '.next/server/page.js')
    git(repoDir, 'commit', '-qm', 'init')

    const wMono = path.join(repoDir, '.claude', 'worktrees', 'mono-build')
    const wSubEnv = path.join(repoDir, '.claude', 'worktrees', 'sub-env')
    const wSubDb = path.join(repoDir, '.claude', 'worktrees', 'sub-db')
    const wBuildEnv = path.join(repoDir, '.claude', 'worktrees', 'build-env')
    const wDistEnv = path.join(repoDir, '.claude', 'worktrees', 'dist-env')
    const wDistCred = path.join(repoDir, '.claude', 'worktrees', 'dist-cred')
    const wDistWal = path.join(repoDir, '.claude', 'worktrees', 'dist-wal')
    const wBuildDb = path.join(repoDir, '.claude', 'worktrees', 'build-db')
    const wWrangler = path.join(repoDir, '.claude', 'worktrees', 'wrangler-db')
    const wBuildNestedRepo = path.join(repoDir, '.claude', 'worktrees', 'build-nested-repo')
    const wCacheRepo = path.join(repoDir, '.claude', 'worktrees', 'cache-repo')
    const wFreshNext = path.join(repoDir, '.claude', 'worktrees', 'fresh-next')
    const wDataOut = path.join(repoDir, '.claude', 'worktrees', 'data-out')
    const wNamedBuild = path.join(repoDir, '.claude', 'worktrees', 'build')
    const wFreshNm = path.join(repoDir, '.claude', 'worktrees', 'fresh-nm')

    for (const [dir, br] of [
      [wMono, 'feat/mono-build'],
      [wSubEnv, 'feat/sub-env'],
      [wSubDb, 'feat/sub-db'],
      [wBuildEnv, 'feat/build-env'],
      [wDistEnv, 'feat/dist-env'],
      [wDistCred, 'feat/dist-cred'],
      [wDistWal, 'feat/dist-wal'],
      [wBuildDb, 'feat/build-db'],
      [wWrangler, 'feat/wrangler-db'],
      [wBuildNestedRepo, 'feat/build-nested-repo'],
      [wCacheRepo, 'feat/cache-repo'],
      [wFreshNext, 'feat/fresh-next'],
      [wDataOut, 'feat/data-out'],
      [wNamedBuild, 'feat/named-build'],
      [wFreshNm, 'feat/fresh-nm'],
    ]) {
      git(repoDir, 'worktree', 'add', '-q', '-b', br, dir)
    }

    for (const rel of ['web/node_modules/pkg/index.js', 'web/dist/app.js', 'web/.astro/types.d.ts', 'app/target/debug/bin', '.eslintcache']) {
      const f = path.join(wMono, rel)
      fs.mkdirSync(path.dirname(f), { recursive: true })
      fs.writeFileSync(f, 'build-art\n')
    }
    fs.mkdirSync(path.join(wSubEnv, 'web'), { recursive: true })
    fs.writeFileSync(path.join(wSubEnv, 'web', '.env'), 'KEY=1\n')
    fs.mkdirSync(path.join(wSubDb, 'server'), { recursive: true })
    fs.writeFileSync(path.join(wSubDb, 'server', 'dev.sqlite'), 'sqlite')
    fs.writeFileSync(path.join(wBuildEnv, 'deploy', 'build', '.env'), 'PROD_KEY=1\n')
    fs.mkdirSync(path.join(wDistEnv, 'server', 'dist'), { recursive: true })
    fs.writeFileSync(path.join(wDistEnv, 'server', 'dist', '.env'), 'SECRET=1\n')
    fs.mkdirSync(path.join(wDistCred, 'server', 'dist'), { recursive: true })
    fs.writeFileSync(path.join(wDistCred, 'server', 'dist', 'credentials.json'), '{"secret":"x"}\n')
    fs.mkdirSync(path.join(wDistWal, 'server', 'dist'), { recursive: true })
    fs.writeFileSync(path.join(wDistWal, 'server', 'dist', 'dev.sqlite-wal'), 'wal')
    fs.mkdirSync(path.join(wBuildDb, 'a', 'build'), { recursive: true })
    fs.writeFileSync(path.join(wBuildDb, 'a', 'build', 'dev.sqlite'), 'sqlite')
    fs.mkdirSync(path.join(wWrangler, 'web', '.wrangler', 'state', 'v3', 'd1'), { recursive: true })
    fs.writeFileSync(path.join(wWrangler, 'web', '.wrangler', 'state', 'v3', 'd1', 'db.sqlite'), 'sqlite')
    const nestedRepo = path.join(wBuildNestedRepo, 'build', '_deps', 'lib-src')
    fs.mkdirSync(nestedRepo, { recursive: true })
    git(nestedRepo, 'init', '-q')
    const cacheRepo = path.join(wCacheRepo, 'tools', '.cache', 'dep')
    fs.mkdirSync(cacheRepo, { recursive: true })
    git(cacheRepo, 'init', '-q')
    fs.mkdirSync(path.join(wDataOut, 'data', 'out'), { recursive: true })
    fs.writeFileSync(path.join(wDataOut, 'data', 'out', 'results.csv'), 'a,b\n')
    fs.mkdirSync(path.join(wFreshNm, 'node_modules', 'pkg'), { recursive: true })
    fs.writeFileSync(path.join(wFreshNm, 'node_modules', 'pkg', 'index.js'), 'old\n')

    const now = Date.now()
    const oldDate = new Date(now - 2 * 3600_000)
    const freshDate = new Date(now - 2 * 60_000)
    const setTreeTime = (dir, d) => {
      for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
        const sub = path.join(dir, e.name)
        if (e.isDirectory() && e.name === '.git') continue
        if (e.isDirectory()) setTreeTime(sub, d)
        else fs.utimesSync(sub, d, d)
      }
      fs.utimesSync(dir, d, d)
    }
    const allWts = [wMono, wSubEnv, wSubDb, wBuildEnv, wDistEnv, wDistCred, wDistWal, wBuildDb, wWrangler, wBuildNestedRepo, wCacheRepo, wFreshNext, wDataOut, wNamedBuild, wFreshNm]
    for (const d of allWts) setTreeTime(d, oldDate)
    for (const name of ['mono-build', 'sub-env', 'sub-db', 'build-env', 'dist-env', 'dist-cred', 'dist-wal', 'build-db', 'wrangler-db', 'build-nested-repo', 'cache-repo', 'fresh-next', 'data-out', 'build', 'fresh-nm']) {
      const gd = path.join(repoDir, '.git', 'worktrees', name)
      if (fs.existsSync(gd)) setTreeTime(gd, oldDate)
    }
    fs.utimesSync(path.join(wFreshNext, '.next', 'server', 'page.js'), freshDate, freshDate)
    fs.utimesSync(path.join(wNamedBuild, 'src', 'new.js'), freshDate, freshDate)
    fs.utimesSync(path.join(wFreshNm, 'node_modules'), freshDate, freshDate)

    const stampByMtime = (st) => st.mtimeMs
    const r = sweepWorktrees(repoDir, { dry: false, minAgeMin: 30, cwd: repoDir, now, stamp: stampByMtime })
    assert.deepEqual(r.removed.map((x) => path.basename(x.path)), ['mono-build'])
    assert.equal(r.removed[0].skippedBuild, true)
    assert.equal(fs.existsSync(wMono), false)

    const keptByName = Object.fromEntries(r.kept.map((x) => [path.basename(x.path), x.why]))
    assert.match(keptByName['sub-env'], /\.gitignore.*web\/\.env/)
    assert.match(keptByName['sub-db'], /\.gitignore.*server\/dev\.sqlite/)
    assert.match(keptByName['build-env'], /\.gitignore.*deploy\/build\/\.env/)
    assert.match(keptByName['dist-env'], /\.gitignore.*server\/dist\/\.env/)
    assert.match(keptByName['dist-cred'], /\.gitignore.*server\/dist\/credentials\.json/)
    assert.match(keptByName['dist-wal'], /\.gitignore.*server\/dist\/dev\.sqlite-wal/)
    assert.match(keptByName['build-db'], /\.gitignore.*a\/build\/dev\.sqlite/)
    assert.match(keptByName['wrangler-db'], /\.gitignore.*web\/\.wrangler/)
    assert.match(keptByName['build-nested-repo'], /repo hoặc worktree lồng bên trong/)
    assert.match(keptByName['cache-repo'], /repo hoặc worktree lồng bên trong/)
    assert.match(keptByName['fresh-next'], /hoạt động.*phút gần đây/)
    assert.match(keptByName['data-out'], /\.gitignore.*data\/out\//)
    assert.match(keptByName.build, /hoạt động.*phút gần đây/)
    assert.match(keptByName['fresh-nm'], /hoạt động.*phút gần đây/)
    for (const stay of [wSubEnv, wSubDb, wBuildEnv, wDistEnv, wDistCred, wDistWal, wBuildDb, wWrangler, wBuildNestedRepo, wCacheRepo, wFreshNext, wDataOut, wNamedBuild, wFreshNm]) {
      assert.equal(fs.existsSync(stay), true)
    }
  })

  test('rác tạm AI an toàn trên worktree đã gộp được dọn; rác bảo vệ, file nhạy cảm và code chưa commit vẫn bị từ chối', () => {
    const repoDir = repo()
    fs.writeFileSync(path.join(repoDir, '.gitignore'), '.env\n.claude/.env\n')
    git(repoDir, 'add', '.gitignore')
    git(repoDir, 'commit', '-qm', 'ignore env')

    const wShots = path.join(repoDir, '.claude', 'worktrees', 'shots-only')
    const wSweep = path.join(repoDir, '.claude', 'worktrees', 'sweep-shots')
    const wSoChot = path.join(repoDir, '.claude', 'worktrees', 'has-so-chot')
    const wClaudeMd = path.join(repoDir, '.claude', 'worktrees', 'has-claude-md')
    const wShotKey = path.join(repoDir, '.claude', 'worktrees', 'has-shot-key')
    const wShotEnv = path.join(repoDir, '.claude', 'worktrees', 'has-shot-env')
    const wSrcMoi = path.join(repoDir, '.claude', 'worktrees', 'has-src-moi')
    const wTracked = path.join(repoDir, '.claude', 'worktrees', 'tracked-dirty')
    const wIgnoredClaudeEnv = path.join(repoDir, '.claude', 'worktrees', 'ignored-claude-env')

    for (const [dir, br] of [
      [wShots, 'feat/shots-only'],
      [wSweep, 'feat/sweep-shots'],
      [wSoChot, 'feat/has-so-chot'],
      [wClaudeMd, 'feat/has-claude-md'],
      [wShotKey, 'feat/has-shot-key'],
      [wShotEnv, 'feat/has-shot-env'],
      [wSrcMoi, 'feat/has-src-moi'],
      [wTracked, 'feat/tracked-dirty'],
      [wIgnoredClaudeEnv, 'feat/ignored-claude-env'],
    ]) {
      git(repoDir, 'worktree', 'add', '-q', '-b', br, dir)
    }

    for (const d of [wShots, wSweep]) {
      fs.mkdirSync(path.join(d, '.claude', 'shots-gb'), { recursive: true })
      fs.writeFileSync(path.join(d, '.claude', 'shots-gb', 'a.png'), 'png')
      fs.mkdirSync(path.join(d, '.claude', 'xem-thu-shots'), { recursive: true })
      fs.writeFileSync(path.join(d, '.claude', 'xem-thu-shots', 'b.png'), 'png')
      fs.writeFileSync(path.join(d, 'tsconfig.node.tsbuildinfo'), '{}')
    }
    fs.mkdirSync(path.join(wSoChot, '.claude', 'so-chot', 'chung'), { recursive: true })
    fs.writeFileSync(path.join(wSoChot, '.claude', 'so-chot', 'chung', 'x.md'), 'keep')
    fs.mkdirSync(path.join(wClaudeMd, '.claude'), { recursive: true })
    fs.writeFileSync(path.join(wClaudeMd, '.claude', 'CLAUDE.md'), '# keep')
    fs.mkdirSync(path.join(wShotKey, '.claude', 'shots'), { recursive: true })
    fs.writeFileSync(path.join(wShotKey, '.claude', 'shots', 'credentials.json'), '{"secret":1}\n')
    fs.mkdirSync(path.join(wShotEnv, '.claude', 'shots'), { recursive: true })
    fs.writeFileSync(path.join(wShotEnv, '.claude', 'shots', '.env'), 'SECRET=1\n')
    fs.mkdirSync(path.join(wSrcMoi, 'src'), { recursive: true })
    fs.writeFileSync(path.join(wSrcMoi, 'src', 'moi.ts'), 'export const x = 1\n')
    fs.writeFileSync(path.join(wTracked, 'a.txt'), 'edited')
    fs.mkdirSync(path.join(wIgnoredClaudeEnv, '.claude'), { recursive: true })
    fs.writeFileSync(path.join(wIgnoredClaudeEnv, '.claude', '.env'), 'SECRET=1\n')

    const resDon = don(wShots, { cwd: repoDir })
    assert.equal(resDon.ok, true, resDon.line)
    assert.equal(fs.existsSync(wShots), false)

    for (const blocked of [wSoChot, wClaudeMd, wShotKey, wSrcMoi, wTracked]) {
      const c = classify(blocked, { cwd: repoDir })
      assert.match(c.refuse, /chưa commit/, blocked)
      assert.equal(fs.existsSync(blocked), true)
    }
    assert.match(classify(wShotEnv, { cwd: repoDir }).refuse, /\.claude\/shots\/\.env/)
    assert.equal(don(wShotEnv, { cwd: repoDir }).ok, false)

    const rSweep = sweepWorktrees(repoDir, { dry: false, minAgeMin: 0, cwd: repoDir, t3Root: null })
    assert.deepEqual(rSweep.removed.map((x) => path.basename(x.path)), ['sweep-shots'])
    assert.equal(fs.existsSync(wSweep), false)
    const keptByName = Object.fromEntries(rSweep.kept.map((x) => [path.basename(x.path), x.why]))
    assert.match(keptByName['ignored-claude-env'], /\.claude\/\.env/)
    assert.match(keptByName['has-shot-env'], /\.claude\/shots\/\.env/)
    assert.equal(fs.existsSync(wIgnoredClaudeEnv), true)
    assert.equal(fs.existsSync(wShotEnv), true)
  })

  test('nhận diện nhánh đã squash-merge vào main (kể cả khi main đi tiếp) và giữ nhánh còn thay đổi chưa squash', () => {
    const repoDir = repo()
    const wSqOk = path.join(repoDir, '.claude', 'worktrees', 'squash-ok')
    const wSqPartial = path.join(repoDir, '.claude', 'worktrees', 'squash-partial')
    git(repoDir, 'worktree', 'add', '-q', '-b', 'feat/squash-ok', wSqOk)
    git(repoDir, 'worktree', 'add', '-q', '-b', 'feat/squash-partial', wSqPartial)

    fs.writeFileSync(path.join(wSqOk, 'f1.txt'), 'one\n')
    git(wSqOk, 'add', 'f1.txt')
    git(wSqOk, 'commit', '-qm', 's1')
    fs.writeFileSync(path.join(wSqOk, 'f2.txt'), 'two\n')
    git(wSqOk, 'add', 'f2.txt')
    git(wSqOk, 'commit', '-qm', 's2')

    fs.writeFileSync(path.join(wSqPartial, 'p1.txt'), 'p1\n')
    git(wSqPartial, 'add', 'p1.txt')
    git(wSqPartial, 'commit', '-qm', 'p1')

    git(repoDir, 'merge', '--squash', 'feat/squash-ok')
    git(repoDir, 'commit', '-qm', 'squash feat/squash-ok')
    fs.writeFileSync(path.join(repoDir, 'other.txt'), 'ahead\n')
    git(repoDir, 'add', 'other.txt')
    git(repoDir, 'commit', '-qm', 'main ahead')

    const r = sweepWorktrees(repoDir, { dry: false, minAgeMin: 0, cwd: repoDir, t3Root: null })
    assert.deepEqual(r.removed.map((x) => path.basename(x.path)), ['squash-ok'])
    assert.equal(r.removed[0].branchDeleted, true)
    assert.equal(fs.existsSync(wSqOk), false)
    assert.equal(fs.existsSync(wSqPartial), true)
    assert.match(r.kept.find((x) => path.basename(x.path) === 'squash-partial').why, /chưa gộp/)
  })

  test('sweepWorktrees tự dọn worktree sạch trong t3Root (~/.t3/worktrees) không cần --tat-ca, vẫn giữ outside-wt', () => {
    const repoDir = repo()
    const t3Dir = tmp()
    const wT3 = path.join(t3Dir, 'MyRepo', 't3-abc')
    const wOutside = path.join(tmp(), 'outside-wt')
    fs.mkdirSync(path.dirname(wT3), { recursive: true })
    git(repoDir, 'worktree', 'add', '-q', '-b', 't3/abc', wT3)
    git(repoDir, 'worktree', 'add', '-q', '-b', 'feat/outside', wOutside)

    const r = sweepWorktrees(repoDir, { dry: false, minAgeMin: 0, all: false, cwd: repoDir, t3Root: t3Dir })
    assert.deepEqual(r.removed.map((x) => path.basename(x.path)), ['t3-abc'])
    assert.equal(fs.existsSync(wT3), false)
    assert.equal(fs.existsSync(wOutside), true)
    assert.match(r.kept.find((x) => path.basename(x.path) === 'outside-wt').why, /ngoài \.claude\/worktrees và ~\/\.t3\/worktrees/)
  })

  test('matchesPathInText & selectHolderPids chỉ chọn tiến trình build/dev đúng worktree, loại trừ chính mình/tổ tiên/IDE/harness', () => {
    const target = 'C:\\repo\\.claude\\worktrees\\wt-a'
    assert.equal(matchesPathInText('node "C:\\repo\\.claude\\worktrees\\wt-a\\node_modules\\.bin\\vite"', target), true)
    assert.equal(matchesPathInText('--root=C:/repo/.claude/worktrees/wt-a', target), true)
    assert.equal(matchesPathInText('node "C:\\repo\\.claude\\worktrees\\wt-a-2\\vite.js"', target), false)
    assert.equal(matchesPathInText('D:\\other\\C:\\repo\\.claude\\worktrees\\wt-a', target), false)

    const procs = [
      { ProcessId: 100, ParentProcessId: 1, Name: 't3-code.exe', ExecutablePath: 'C:\\t3\\t3-code.exe', CommandLine: `"C:\\t3\\t3-code.exe" "${target}"` },
      { ProcessId: 200, ParentProcessId: 100, Name: 'powershell.exe', ExecutablePath: '', CommandLine: `pwsh -WorkingDirectory "${target}"` },
      { ProcessId: 300, ParentProcessId: 200, Name: 'node.exe', ExecutablePath: 'C:\\Program Files\\nodejs\\node.exe', CommandLine: 'node hooks/don.test.mjs' },
      { ProcessId: 400, ParentProcessId: 100, Name: 'Code.exe', ExecutablePath: 'C:\\VSCode\\Code.exe', CommandLine: `"C:\\VSCode\\Code.exe" "${target}"` },
      { ProcessId: 500, ParentProcessId: 100, Name: 'explorer.exe', ExecutablePath: 'C:\\Windows\\explorer.exe', CommandLine: target },
      { ProcessId: 600, ParentProcessId: 100, Name: 'node.exe', ExecutablePath: 'C:\\Program Files\\nodejs\\node.exe', CommandLine: `node "C:\\app\\claude-code\\cli.js" "${target}"` },
      { ProcessId: 700, ParentProcessId: 100, Name: 'node.exe', ExecutablePath: 'C:\\Program Files\\nodejs\\node.exe', CommandLine: `node "${target}\\node_modules\\.bin\\vite"` },
      { ProcessId: 701, ParentProcessId: 700, Name: 'esbuild.exe', ExecutablePath: `${target}\\node_modules\\esbuild.exe`, CommandLine: `${target}\\node_modules\\esbuild.exe --service` },
      { ProcessId: 702, ParentProcessId: 100, Name: 'node.exe', ExecutablePath: 'C:\\Program Files\\nodejs\\node.exe', CommandLine: `node "${target}-2\\server.js"` },
    ]
    assert.deepEqual(selectHolderPids(procs, target, 300).sort(), [700, 701])
  })

  test('trên Windows: tự dừng tiến trình node giữ khoá worktree đã gộp và dọn sạch không hỏi', { skip: process.platform !== 'win32' }, async () => {
    const repoDir = repo()
    const wt = path.join(repoDir, '.claude', 'worktrees', 'locked-by-proc')
    git(repoDir, 'worktree', 'add', '-q', '-b', 'feat/locked-by-proc', wt)
    const realWt = fs.realpathSync.native(wt)
    const child = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 30000)', path.join(realWt, 'dummy')], { cwd: realWt, stdio: 'ignore', windowsHide: true })
    try {
      await new Promise((r) => setTimeout(r, 500))
      const res = don(wt, { cwd: repoDir })
      assert.equal(res.ok, true, res.line)
      assert.equal(fs.existsSync(wt), false)
    } finally {
      try { child.kill() } catch { /* đã bị don dừng */ }
    }
  })

  test('vá #1 & #4: chặn .claude/commands/private.md, build/release.ps1 chưa ignore, .claude/so-chot trong .claude/ bị ignore và node_modules/.cache/dev.db', () => {
    const repoNoIgnore = repo()
    const wCmd = path.join(repoNoIgnore, '.claude', 'worktrees', 'cmd-untracked')
    const wBuildPs = path.join(repoNoIgnore, '.claude', 'worktrees', 'build-ps1')
    git(repoNoIgnore, 'worktree', 'add', '-q', '-b', 'feat/cmd-untracked', wCmd)
    git(repoNoIgnore, 'worktree', 'add', '-q', '-b', 'feat/build-ps1', wBuildPs)
    fs.mkdirSync(path.join(wCmd, '.claude', 'commands'), { recursive: true })
    fs.writeFileSync(path.join(wCmd, '.claude', 'commands', 'private.md'), '# private\n')
    fs.mkdirSync(path.join(wBuildPs, 'build'), { recursive: true })
    fs.writeFileSync(path.join(wBuildPs, 'build', 'release.ps1'), 'Write-Output 1\n')

    assert.match(classify(wCmd, { cwd: repoNoIgnore }).refuse, /chưa commit/)
    assert.match(classify(wBuildPs, { cwd: repoNoIgnore }).refuse, /chưa commit/)
    assert.equal(don(wCmd, { cwd: repoNoIgnore }).ok, false)
    assert.equal(don(wBuildPs, { cwd: repoNoIgnore }).ok, false)
    assert.equal(fs.existsSync(path.join(wCmd, '.claude', 'commands', 'private.md')), true)
    assert.equal(fs.existsSync(path.join(wBuildPs, 'build', 'release.ps1')), true)

    const repoDir = repo()
    fs.writeFileSync(path.join(repoDir, '.gitignore'), '.claude/\nnode_modules/\n')
    git(repoDir, 'add', '.gitignore')
    git(repoDir, 'commit', '-qm', 'ignore claude and node_modules')

    const wIgnoredCmd = path.join(repoDir, '.claude', 'worktrees', 'ignored-claude-cmd')
    const wIgnoredSoChot = path.join(repoDir, '.claude', 'worktrees', 'ignored-claude-sochot')
    const wNmDb = path.join(repoDir, '.claude', 'worktrees', 'nm-cache-db')
    const wClaudeAllowed = path.join(repoDir, '.claude', 'worktrees', 'ignored-claude-shots')
    const wNmClean = path.join(repoDir, '.claude', 'worktrees', 'nm-clean')

    for (const [dir, br] of [
      [wIgnoredCmd, 'feat/ignored-claude-cmd'],
      [wIgnoredSoChot, 'feat/ignored-claude-sochot'],
      [wNmDb, 'feat/nm-cache-db'],
      [wClaudeAllowed, 'feat/ignored-claude-shots'],
      [wNmClean, 'feat/nm-clean'],
    ]) {
      git(repoDir, 'worktree', 'add', '-q', '-b', br, dir)
    }

    fs.mkdirSync(path.join(wIgnoredCmd, '.claude', 'commands'), { recursive: true })
    fs.writeFileSync(path.join(wIgnoredCmd, '.claude', 'commands', 'private.md'), '# private\n')
    fs.mkdirSync(path.join(wIgnoredSoChot, '.claude', 'so-chot'), { recursive: true })
    fs.writeFileSync(path.join(wIgnoredSoChot, '.claude', 'so-chot', 'decision.md'), 'keep')
    fs.mkdirSync(path.join(wNmDb, 'node_modules', '.cache'), { recursive: true })
    fs.writeFileSync(path.join(wNmDb, 'node_modules', '.cache', 'dev.db'), 'sqlite')
    fs.mkdirSync(path.join(wClaudeAllowed, '.claude', 'shots'), { recursive: true })
    fs.writeFileSync(path.join(wClaudeAllowed, '.claude', 'shots', 'ok.png'), 'png')
    fs.mkdirSync(path.join(wNmClean, 'node_modules', 'pkg'), { recursive: true })
    fs.writeFileSync(path.join(wNmClean, 'node_modules', 'pkg', 'index.js'), 'export {}\n')

    assert.match(classify(wIgnoredCmd, { cwd: repoDir }).refuse, /\.claude\/commands\/private\.md/)
    assert.match(classify(wIgnoredSoChot, { cwd: repoDir }).refuse, /\.claude\/so-chot\/decision\.md/)
    assert.match(classify(wNmDb, { cwd: repoDir }).refuse, /node_modules\/\.cache\/dev\.db/)
    assert.equal(don(wIgnoredCmd, { cwd: repoDir }).ok, false)
    assert.equal(don(wIgnoredSoChot, { cwd: repoDir }).ok, false)
    assert.equal(don(wNmDb, { cwd: repoDir }).ok, false)
    assert.equal(fs.existsSync(path.join(wIgnoredCmd, '.claude', 'commands', 'private.md')), true)
    assert.equal(fs.existsSync(path.join(wIgnoredSoChot, '.claude', 'so-chot', 'decision.md')), true)
    assert.equal(fs.existsSync(path.join(wNmDb, 'node_modules', '.cache', 'dev.db')), true)

    const r = sweepWorktrees(repoDir, { dry: false, minAgeMin: 0, cwd: repoDir, t3Root: null })
    assert.deepEqual(r.removed.map((x) => path.basename(x.path)).sort(), ['ignored-claude-shots', 'nm-clean'])
  })

  test('vá #2: chặn nhánh có feat + revert (net diff rỗng so với merge-base) khi main đi tiếp, không nhận nhầm là đã squash', () => {
    const repoDir = repo()
    const wRev = path.join(repoDir, '.claude', 'worktrees', 'feat-revert')
    git(repoDir, 'worktree', 'add', '-q', '-b', 'feat/revert-empty', wRev)

    fs.writeFileSync(path.join(wRev, 'temp.txt'), 'v1\n')
    git(wRev, 'add', 'temp.txt')
    git(wRev, 'commit', '-qm', 'feat')
    fs.rmSync(path.join(wRev, 'temp.txt'))
    git(wRev, 'add', '-A')
    git(wRev, 'commit', '-qm', 'revert')

    fs.writeFileSync(path.join(repoDir, 'other.txt'), 'ahead\n')
    git(repoDir, 'add', 'other.txt')
    git(repoDir, 'commit', '-qm', 'main ahead')

    assert.match(classify(wRev, { cwd: repoDir }).refuse, /chưa gộp/)
    const r = sweepWorktrees(repoDir, { dry: false, minAgeMin: 0, cwd: repoDir, t3Root: null })
    assert.deepEqual(r.removed, [])
    assert.equal(fs.existsSync(wRev), true)
    assert.notEqual(git(repoDir, 'branch', '--list', 'feat/revert-empty').trim(), '')
  })

  test('vá #3: worktree bị locked kèm file shots không bị xoá gì; worktree có file lạ cùng shots vẫn bị chặn nguyên vẹn', () => {
    const repoDir = repo()
    const wLock = path.join(repoDir, '.claude', 'worktrees', 'locked-with-shots')
    const wLate = path.join(repoDir, '.claude', 'worktrees', 'late-with-shots')
    git(repoDir, 'worktree', 'add', '-q', '-b', 'feat/locked-shots', wLock)
    git(repoDir, 'worktree', 'add', '-q', '-b', 'feat/late-shots', wLate)

    for (const d of [wLock, wLate]) {
      fs.mkdirSync(path.join(d, '.claude', 'shots'), { recursive: true })
      fs.writeFileSync(path.join(d, '.claude', 'shots', 'shot.png'), 'png')
    }
    git(repoDir, 'worktree', 'lock', wLock)
    fs.writeFileSync(path.join(wLate, 'late-edit.txt'), 'draft')

    const rLock = don(wLock, { cwd: repoDir })
    assert.equal(rLock.ok, false)
    assert.match(rLock.line, /khoá/)
    assert.equal(fs.existsSync(path.join(wLock, '.claude', 'shots', 'shot.png')), true)

    const rLate = don(wLate, { cwd: repoDir })
    assert.equal(rLate.ok, false)
    assert.match(rLate.line, /chưa commit/)
    assert.equal(fs.existsSync(path.join(wLate, 'late-edit.txt')), true)
    assert.equal(fs.existsSync(path.join(wLate, '.claude', 'shots', 'shot.png')), true)
  })

  test('vá #5 & #6: tokenizer tôn trọng dấu nháy, nhận CurrentDirectory, lọc riêng từng con cháu và trả thứ tự con trước cha', () => {
    const target = 'C:\\repo\\.claude\\worktrees\\wt-a'
    assert.equal(matchesPathInText('node "C:/repo/.claude/worktrees/wt-a active/server.js"', target), false)
    assert.equal(matchesPathInText('node "C:/repo/.claude/worktrees/wt-a/server.js"', target), true)
    assert.equal(matchesPathInText('--root="C:/repo/.claude/worktrees/wt-a"', target), true)

    const procs = [
      { ProcessId: 10, ParentProcessId: 1, Name: 't3-code.exe', ExecutablePath: 'C:\\t3\\t3-code.exe', CommandLine: `"C:\\t3\\t3-code.exe" "${target}"`, CurrentDirectory: target },
      { ProcessId: 20, ParentProcessId: 10, Name: 'node.exe', ExecutablePath: 'C:\\Program Files\\nodejs\\node.exe', CommandLine: 'node server.cjs', CurrentDirectory: target },
      { ProcessId: 21, ParentProcessId: 20, Name: 'esbuild.exe', ExecutablePath: 'C:\\tools\\esbuild.exe', CommandLine: 'esbuild.exe --service', CurrentDirectory: '' },
      { ProcessId: 22, ParentProcessId: 20, Name: 'Code.exe', ExecutablePath: 'C:\\VSCode\\Code.exe', CommandLine: 'Code.exe', CurrentDirectory: target },
      { ProcessId: 23, ParentProcessId: 20, Name: 'node.exe', ExecutablePath: 'C:\\Program Files\\nodejs\\node.exe', CommandLine: 'node "C:\\app\\claude-code\\cli.js"', CurrentDirectory: target },
      { ProcessId: 24, ParentProcessId: 20, Name: 'node.exe', ExecutablePath: 'C:\\Program Files\\nodejs\\node.exe', CommandLine: 'node other.js', CurrentDirectory: `${target} active` },
      { ProcessId: 30, ParentProcessId: 10, Name: 'node.exe', ExecutablePath: 'C:\\Program Files\\nodejs\\node.exe', CommandLine: `node "${target} active/server.js"`, CurrentDirectory: 'C:\\' },
    ]
    assert.deepEqual(selectHolderPids(procs, target, 999), [21, 20])
  })

  test('vá #6 (Windows live): tự dừng node giữ khoá chỉ bằng cwd mà không có đường dẫn trong CommandLine', { skip: process.platform !== 'win32' }, async () => {
    const repoDir = repo()
    const wt = path.join(repoDir, '.claude', 'worktrees', 'locked-by-cwd-only')
    git(repoDir, 'worktree', 'add', '-q', '-b', 'feat/locked-by-cwd-only', wt)
    const realWt = fs.realpathSync.native(wt)
    const child = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 30000)'], { cwd: realWt, stdio: 'ignore', windowsHide: true })
    try {
      await new Promise((r) => setTimeout(r, 500))
      const res = don(wt, { cwd: repoDir })
      assert.equal(res.ok, true, res.line)
      assert.equal(fs.existsSync(wt), false)
    } finally {
      try { child.kill() } catch { /* đã bị don dừng */ }
    }
  })

  test('vá #7: sweepWorktrees(repoA) không dọn nhầm worktree của repoB nếu đường dẫn T3 bị tái sử dụng', () => {
    const repoA = repo()
    const repoB = repo()
    const t3Dir = tmp()
    const wtShared = path.join(t3Dir, 'X', 'wt-1')
    const wtMoved = path.join(tmp(), 'wt-moved')
    fs.mkdirSync(path.dirname(wtShared), { recursive: true })
    git(repoA, 'worktree', 'add', '-q', '-b', 't3/a1', wtShared)
    fs.renameSync(wtShared, wtMoved)
    git(repoB, 'worktree', 'add', '-q', '-b', 't3/b1', wtShared)

    const r = sweepWorktrees(repoA, { dry: false, minAgeMin: 0, all: false, cwd: repoA, t3Root: t3Dir })
    assert.deepEqual(r.removed, [])
    assert.equal(fs.existsSync(wtShared), true)
    assert.match(r.kept[0].why, /repo git khác/)
  })

  test('vá review v2 #1 & #4: chặn .claude/evidence/release.ps1 (script trong thư mục tạm) và node_modules/service/dev.db (lồng sâu)', () => {
    const repoDir = repo()
    fs.writeFileSync(path.join(repoDir, '.gitignore'), 'node_modules/\n')
    git(repoDir, 'add', '.gitignore')
    git(repoDir, 'commit', '-qm', 'ignore node_modules')

    const wPs1 = path.join(repoDir, '.claude', 'worktrees', 'evidence-ps1')
    const wPng = path.join(repoDir, '.claude', 'worktrees', 'evidence-png')
    const wNmNestedDb = path.join(repoDir, '.claude', 'worktrees', 'nm-nested-db')
    const wNmClean = path.join(repoDir, '.claude', 'worktrees', 'nm-nested-clean')
    for (const [dir, br] of [
      [wPs1, 'feat/ev-ps1'],
      [wPng, 'feat/ev-png'],
      [wNmNestedDb, 'feat/nm-nested-db'],
      [wNmClean, 'feat/nm-nested-clean'],
    ]) {
      git(repoDir, 'worktree', 'add', '-q', '-b', br, dir)
    }

    fs.mkdirSync(path.join(wPs1, '.claude', 'evidence'), { recursive: true })
    fs.writeFileSync(path.join(wPs1, '.claude', 'evidence', 'release.ps1'), 'Write-Output "secret"\n')
    fs.mkdirSync(path.join(wPng, '.claude', 'evidence'), { recursive: true })
    fs.writeFileSync(path.join(wPng, '.claude', 'evidence', 'proof.png'), 'png')
    fs.mkdirSync(path.join(wNmNestedDb, 'node_modules', 'service'), { recursive: true })
    fs.writeFileSync(path.join(wNmNestedDb, 'node_modules', 'service', 'dev.db'), 'sqlite')
    fs.mkdirSync(path.join(wNmClean, 'node_modules', 'service'), { recursive: true })
    fs.writeFileSync(path.join(wNmClean, 'node_modules', 'service', 'index.js'), 'export {}\n')

    assert.match(classify(wPs1, { cwd: repoDir }).refuse, /chưa commit/)
    assert.equal(don(wPs1, { cwd: repoDir }).ok, false)
    assert.equal(fs.existsSync(path.join(wPs1, '.claude', 'evidence', 'release.ps1')), true)

    assert.match(classify(wNmNestedDb, { cwd: repoDir }).refuse, /node_modules\/service\/dev\.db/)
    assert.equal(don(wNmNestedDb, { cwd: repoDir }).ok, false)
    assert.equal(fs.existsSync(path.join(wNmNestedDb, 'node_modules', 'service', 'dev.db')), true)

    const r = sweepWorktrees(repoDir, { dry: false, minAgeMin: 0, cwd: repoDir, t3Root: null })
    assert.deepEqual(r.removed.map((x) => path.basename(x.path)).sort(), ['evidence-png', 'nm-nested-clean'])
  })

  test('vá review v2 #2 & v3: không nhận nhầm squash-merge khi repo dùng merge driver ours hoặc TEXT viết hoa (.gitattributes / merge.default / ghi đè text)', () => {
    for (const mode of ['attr', 'default', 'upper-attr', 'upper-default', 'override-text']) {
      const repoDir = repo()
      if (mode === 'attr') {
        git(repoDir, 'config', 'merge.ours.driver', 'true')
        fs.writeFileSync(path.join(repoDir, '.gitattributes'), 'cfg.txt merge=ours\n')
      } else if (mode === 'default') {
        git(repoDir, 'config', 'merge.ours.driver', 'true')
        git(repoDir, 'config', 'merge.default', 'ours')
      } else if (mode === 'upper-attr') {
        git(repoDir, 'config', 'merge.TEXT.driver', 'true')
        fs.writeFileSync(path.join(repoDir, '.gitattributes'), 'cfg.txt merge=TEXT\n')
      } else if (mode === 'upper-default') {
        git(repoDir, 'config', 'merge.TEXT.driver', 'true')
        git(repoDir, 'config', 'merge.default', 'TEXT')
      } else {
        git(repoDir, 'config', 'merge.text.driver', 'true')
        fs.writeFileSync(path.join(repoDir, '.gitattributes'), 'cfg.txt merge=text\n')
      }
      fs.writeFileSync(path.join(repoDir, 'cfg.txt'), 'base\n')
      git(repoDir, 'add', '.')
      git(repoDir, 'commit', '-qm', 'base cfg')

      const wt = path.join(repoDir, '.claude', 'worktrees', `ours-${mode}`)
      git(repoDir, 'worktree', 'add', '-q', '-b', `feat/ours-${mode}`, wt)
      fs.writeFileSync(path.join(wt, 'cfg.txt'), 'feat-value\n')
      git(wt, 'commit', '-qam', 'feat change')

      fs.writeFileSync(path.join(repoDir, 'cfg.txt'), 'main-value\n')
      git(repoDir, 'commit', '-qam', 'main change')

      assert.match(classify(wt, { cwd: repoDir }).refuse, /chưa gộp/, mode)
      const r = sweepWorktrees(repoDir, { dry: false, minAgeMin: 0, cwd: repoDir, t3Root: null })
      assert.deepEqual(r.removed, [], mode)
      assert.equal(fs.existsSync(wt), true, mode)
      assert.notEqual(git(repoDir, 'branch', '--list', `feat/ours-${mode}`).trim(), '', mode)
    }
  })

  test('vá review v2 #3: nhánh xoá dự phòng từ chối và giữ nguyên file nếu git gỡ dở làm mất metadata và còn file bên trong; vẫn dọn được nếu chỉ còn thư mục rỗng', () => {
    const repoDir = repo()
    const wtDirtyLoss = path.join(repoDir, '.claude', 'worktrees', 'partial-loss-dirty')
    const wtEmptyLoss = path.join(repoDir, '.claude', 'worktrees', 'partial-loss-empty')
    git(repoDir, 'worktree', 'add', '-q', '-b', 'feat/partial-loss-dirty', wtDirtyLoss)
    git(repoDir, 'worktree', 'add', '-q', '-b', 'feat/partial-loss-empty', wtEmptyLoss)

    const cDirty = classify(wtDirtyLoss, { cwd: repoDir })
    assert.equal(cDirty.kind, 'worktree')
    const rDirty = removeWorktreeDir(cDirty, wtDirtyLoss, {
      killHolders: false,
      gitRun: () => {
        fs.rmSync(path.join(wtDirtyLoss, '.git'), { force: true })
        fs.writeFileSync(path.join(wtDirtyLoss, 'late-after-meta-loss.txt'), 'new-data\n')
        return { status: 255, stdout: '', stderr: 'error: simulated partial remove\n' }
      },
    })
    assert.equal(rDirty.ok, false, rDirty.line)
    assert.match(rDirty.line, /từ chối/)
    assert.equal(fs.existsSync(path.join(wtDirtyLoss, 'late-after-meta-loss.txt')), true)

    const cEmpty = classify(wtEmptyLoss, { cwd: repoDir })
    assert.equal(cEmpty.kind, 'worktree')
    const rEmpty = removeWorktreeDir(cEmpty, wtEmptyLoss, {
      killHolders: false,
      gitRun: () => {
        for (const e of fs.readdirSync(wtEmptyLoss)) fs.rmSync(path.join(wtEmptyLoss, e), { recursive: true, force: true })
        return { status: 255, stdout: '', stderr: 'error: failed to delete: Permission denied\n' }
      },
    })
    assert.equal(rEmpty.ok, true, rEmpty.line)
    assert.equal(fs.existsSync(wtEmptyLoss), false)
  })

  test('vá review v2 #5: chặn path traversal (..), chặn con chạy repo khác khi thiếu cwd, và luôn dừng con trước cha bất kể thứ tự CIM', () => {
    const target = 'C:\\repo\\wt'
    assert.equal(matchesPathInText('node "C:/repo/wt/../other/worker.js"', target), false)
    assert.equal(matchesPathInText('node "C:/repo/wt/./sub/worker.js"', target), true)

    const procs = [
      { ProcessId: 21, ParentProcessId: 20, Name: 'esbuild.exe', ExecutablePath: 'C:\\repo\\wt\\node_modules\\esbuild.exe', CommandLine: 'esbuild.exe --service', CurrentDirectory: target },
      { ProcessId: 20, ParentProcessId: 10, Name: 'node.exe', ExecutablePath: 'C:\\Program Files\\nodejs\\node.exe', CommandLine: 'node server.js', CurrentDirectory: target },
      { ProcessId: 22, ParentProcessId: 20, Name: 'node.exe', ExecutablePath: 'C:\\Program Files\\nodejs\\node.exe', CommandLine: 'node "C:/another-repo/worker.js"', CurrentDirectory: '' },
      { ProcessId: 23, ParentProcessId: 20, Name: 'node.exe', ExecutablePath: 'C:\\Program Files\\nodejs\\node.exe', CommandLine: 'node --config=C:/another-repo/cfg.js', CurrentDirectory: '' },
      { ProcessId: 24, ParentProcessId: 20, Name: 'esbuild.exe', ExecutablePath: 'C:\\tools\\esbuild.exe', CommandLine: 'esbuild.exe --service', CurrentDirectory: '' },
      { ProcessId: 25, ParentProcessId: 20, Name: 'node.exe', ExecutablePath: 'C:\\Program Files\\nodejs\\node.exe', CommandLine: 'node C:/other/worker.js --config=C:/repo/wt/config.js', CurrentDirectory: '' },
      { ProcessId: 26, ParentProcessId: 20, Name: 'node.exe', ExecutablePath: 'C:\\Program Files\\nodejs\\node.exe', CommandLine: 'node //server/share/other/worker.js', CurrentDirectory: '' },
      { ProcessId: 30, ParentProcessId: 10, Name: 'node.exe', ExecutablePath: 'C:\\Program Files\\nodejs\\node.exe', CommandLine: 'node "C:/repo/wt/../other/worker.js"', CurrentDirectory: 'C:\\' },
    ]
    const pids = selectHolderPids(procs, target, 999)
    assert.equal(pids.includes(22), false, 'không chọn con ở repo khác khi thiếu cwd')
    assert.equal(pids.includes(23), false, 'không chọn con có cờ đường dẫn repo khác khi thiếu cwd')
    assert.equal(pids.includes(25), false, 'không chọn con chạy script ngoài kèm --config trong target khi thiếu cwd')
    assert.equal(pids.includes(26), false, 'không chọn con chạy đường dẫn UNC viết dấu / khi thiếu cwd')
    assert.equal(pids.includes(30), false, 'không chọn tiến trình path traversal')
    assert.equal(pids.includes(24), true, 'vẫn giữ con không lộ đường dẫn ngoài')
    assert.ok(pids.indexOf(21) < pids.indexOf(20), `con 21 phải trước cha 20: ${JSON.stringify(pids)}`)
    assert.ok(pids.indexOf(24) < pids.indexOf(20), `con 24 phải trước cha 20: ${JSON.stringify(pids)}`)
  })

  test('vá review v2 #6 (Windows live): giữ nguyên ký tự Unicode tiếng Việt trong CurrentDirectory khi dừng node giữ khoá', { skip: process.platform !== 'win32' }, async () => {
    const repoDir = repo()
    const wt = path.join(repoDir, '.claude', 'worktrees', 'ổ-test-cwd')
    git(repoDir, 'worktree', 'add', '-q', '-b', 'feat/unicode-cwd', wt)
    const realWt = fs.realpathSync.native(wt)
    const child = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 30000)'], { cwd: realWt, stdio: 'ignore', windowsHide: true })
    try {
      await new Promise((r) => setTimeout(r, 500))
      const res = don(wt, { cwd: repoDir })
      assert.equal(res.ok, true, res.line)
      assert.equal(fs.existsSync(wt), false)
    } finally {
      try { child.kill() } catch { /* đã bị don dừng */ }
    }
  })
})

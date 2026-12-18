import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { kitPull } from './kit-pull.mjs'

const git = (dir, ...a) => {
  const r = spawnSync('git', ['-C', dir, ...a], { encoding: 'utf8', windowsHide: true })
  if (r.status !== 0) throw new Error(r.stderr)
  return r.stdout.trim()
}
const commit = (dir, file, text) => { fs.writeFileSync(path.join(dir, file), text); git(dir, 'add', file); git(dir, 'commit', '-qm', text) }

// GitHub giả (repo bare) + máy này (bản clone) + một máy khác để đẩy bản mới
function world() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'kit-pull-'))
  const origin = path.join(root, 'origin.git'), may = path.join(root, 'may'), khac = path.join(root, 'khac')
  spawnSync('git', ['init', '-q', '--bare', '-b', 'main', origin], { windowsHide: true })
  for (const d of [may, khac]) {
    spawnSync('git', ['clone', '-q', origin, d], { windowsHide: true })
    git(d, 'config', 'user.email', 't@t'); git(d, 'config', 'user.name', 't'); git(d, 'checkout', '-q', '-B', 'main')
  }
  commit(khac, 'a.txt', 'v1'); git(khac, 'push', '-q', 'origin', 'main')
  git(may, 'pull', '-q', 'origin', 'main')
  return { may, khac }
}
const pushNew = (w, text = 'v2') => { commit(w.khac, 'a.txt', text); git(w.khac, 'push', '-q', 'origin', 'main') }

test('GitHub có bản mới ⇒ kéo về', () => {
  const w = world(); pushNew(w)
  assert.match(kitPull(w.may), /^đã kéo bản mới/)
  assert.equal(fs.readFileSync(path.join(w.may, 'a.txt'), 'utf8'), 'v2')
  assert.equal(kitPull(w.may), 'đã mới nhất')
})

test('đang sửa dở ⇒ không đụng', () => {
  const w = world(); pushNew(w)
  fs.writeFileSync(path.join(w.may, 'a.txt'), 'đang sửa')
  assert.equal(kitPull(w.may), 'bỏ qua: có file đang sửa dở')
  assert.equal(fs.readFileSync(path.join(w.may, 'a.txt'), 'utf8'), 'đang sửa')
})

test('file mới chưa theo dõi không chặn việc kéo', () => {
  const w = world(); pushNew(w)
  fs.writeFileSync(path.join(w.may, 'rieng.txt'), 'x')
  assert.match(kitPull(w.may), /^đã kéo bản mới/)
  assert.ok(fs.existsSync(path.join(w.may, 'rieng.txt')))
})

test('máy có commit chưa đẩy, hoặc rẽ nhánh ⇒ bỏ qua, giữ nguyên', () => {
  const w = world()
  commit(w.may, 'b.txt', 'của máy')
  assert.equal(kitPull(w.may), 'bỏ qua: máy này có commit chưa đẩy lên')
  pushNew(w)
  assert.equal(kitPull(w.may), 'bỏ qua: máy này và GitHub đã rẽ nhánh khác nhau')
  assert.equal(fs.readFileSync(path.join(w.may, 'a.txt'), 'utf8'), 'v1')
})

test('không ở nhánh main ⇒ bỏ qua', () => {
  const w = world(); pushNew(w)
  git(w.may, 'checkout', '-q', '-b', 'thu')
  assert.match(kitPull(w.may), /^bỏ qua: đang ở nhánh "thu"/)
})

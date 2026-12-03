// Chọn đúng hook của kit để cho phép trong Codex [06pz]: chỉ hook trong <CODEX_HOME>/hooks.json, lệnh trỏ vào thư mục hooks của kit.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import path from 'node:path'
import { pickKitHooks, trustEdit } from './codex-trust.mjs'

const enc = (s) => `powershell.exe -NoLogo -EncodedCommand ${Buffer.from(s, 'utf16le').toString('base64')}`
const H = path.resolve('/Users/U/.codex-2') // đường dẫn theo máy chạy test (Windows: C:\Users\U\.codex-2)
const HF = path.join(H, 'hooks.json')
const hook = (o) => ({ key: `${HF}:pre_tool_use:0:0`, sourcePath: HF, enabled: true, currentHash: 'sha256:aa', trustStatus: 'untrusted', command: enc("& node 'C:/Users/U/.claude/hooks/flow-gate.mjs' bash"), ...o })

test('chọn hook của kit chưa cho phép/đã đổi; bỏ hook đã cho phép, hook của user, hook ở file khác', () => {
  const list = { data: [{ hooks: [
    hook({}),
    hook({ key: 'k2', trustStatus: 'modified', currentHash: 'sha256:bb' }),
    hook({ key: 'k3', trustStatus: 'trusted' }),
    hook({ key: 'k4', command: 'node C:/tools/my-hook.mjs' }), // hook riêng của user
    hook({ key: 'k5', sourcePath: path.join(path.resolve('/Users/U/.codex'), 'hooks.json') }), // tài khoản khác
    hook({ key: 'k6', trustStatus: 'untrusted', currentHash: 'md5:x' }), // hash lạ ⇒ không ghi
    hook({ key: 'k7', command: "node 'C:/Users/U/.claude/hooks-custom/my.mjs'" }), // thư mục cùng tiền tố, không phải của kit
  ] }, { hooks: [hook({})] }] } // cùng hook lặp ở cwd khác ⇒ một lần
  const r = pickKitHooks(list, { codexHome: H, kitHooksDir: 'C:/Users/U/.claude/hooks' })
  assert.deepEqual(r.trust.map((h) => h.key), [`${HF}:pre_tool_use:0:0`, 'k2'])
  assert.equal(r.total, 4) // k1, k2, k3, k6
})

test('báo hook của kit user đã tắt; lệnh không mã hoá (macOS) vẫn nhận ra', () => {
  const list = { data: [{ hooks: [hook({ key: 'a', enabled: false, trustStatus: 'trusted', command: 'node "/Users/u/.claude/hooks/flow-gate.mjs" bash', sourcePath: '/Users/u/.codex/hooks.json' })] }] }
  const r = pickKitHooks(list, { codexHome: '/Users/u/.codex', kitHooksDir: '/Users/u/.claude/hooks' })
  assert.equal(r.disabled.length, 1)
  assert.equal(r.trust.length, 0)
})

test('trustEdit ghi hooks.state theo kiểu upsert, đúng tên trường của app-server', () => {
  assert.deepEqual(trustEdit([{ key: 'k', currentHash: 'sha256:aa' }]), {
    edits: [{ keyPath: 'hooks.state', value: { k: { trusted_hash: 'sha256:aa' } }, mergeStrategy: 'upsert' }],
    filePath: null, expectedVersion: null, reloadUserConfig: true,
  })
})

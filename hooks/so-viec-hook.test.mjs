// Sổ việc [spme]: chạy thật ba hook và nhiều tiến trình ghi cùng lúc, trên home tạm.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import path from 'node:path'
import { spawnSync, spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import * as so from './lib/so-viec.mjs'
import { T, T0, may } from './lib/fixtures/t3-gia.mjs'

const HOOKS = path.dirname(fileURLToPath(import.meta.url))

const chayHook = (home, file, args, input, extra = {}) => {
  const r = spawnSync(process.execPath, [path.join(HOOKS, file), ...args], {
    input: JSON.stringify(input), encoding: 'utf8', windowsHide: true, timeout: 30_000,
    env: { ...process.env, HOME: home, USERPROFILE: home, T3CODE_THREAD_ID: T, PASEO_AGENT_ID: '', ...extra },
  })
  return r.stdout ? JSON.parse(r.stdout) : null
}

test('ba hook thật: nhắc khi nhận tin, giữ lại khi dừng (kể cả stop_hook_active), chặn push khi có tin chưa đọc', (t) => {
  const m = may(t); const bay = Date.now(); const phut = (bay - T0) / 60_000
  m.nhanTin('aaaa0001', 'sửa nút lưu', phut - 1); m.nhanTin('bbbb0002', 'thêm báo cáo', phut - 0.5)
  const n = chayHook(m.home, 'reply-vietnamese.mjs', [], { session_id: 's', prompt: 'thêm báo cáo' })
  assert.match(n.hookSpecificOutput.additionalContext, /Tin chưa ghi sổ: \[aaaa0001\]/)
  const s = chayHook(m.home, 'flow-gate.mjs', ['stop'], { cwd: m.home, stop_hook_active: true })
  assert.equal(s.decision, 'block'); assert.match(s.reason, /bbbb0002/)
  assert.equal(chayHook(m.home, 'flow-gate.mjs', ['stop'], { cwd: m.home, agent_id: 'phu' }), null)
  m.nhanTin('cccc0003', 'khoan đừng đẩy', phut)
  const bash = (command) => chayHook(m.home, 'flow-gate.mjs', ['bash'], { cwd: m.home, tool_name: 'Bash', tool_input: { command } })
  assert.equal(bash('git stash push -m x')?.hookSpecificOutput?.permissionDecision, undefined)
  const p = bash('git push origin main')
  assert.equal(p.hookSpecificOutput.permissionDecision, 'deny'); assert.match(p.hookSpecificOutput.permissionDecisionReason, /khoan đừng đẩy/)
  assert.doesNotMatch(JSON.stringify(bash('git push origin main')) ?? '', /khoan đừng đẩy/)
})

test('kho T3 hỏng ⇒ phiên vẫn dừng và nhận tin được, có nói là sổ không đọc được', (t) => {
  const m = may(t)
  m.db.exec('DROP TABLE orchestration_v2_projection_messages')
  assert.match(chayHook(m.home, 'reply-vietnamese.mjs', [], { prompt: 'x' }).hookSpecificOutput.additionalContext, /Sổ việc tạm không đọc được/)
  assert.equal(chayHook(m.home, 'flow-gate.mjs', ['stop'], { cwd: m.home }), null)
})

test('nhiều tiến trình ghi cùng lúc: không mất việc, không trùng số', async (t) => {
  const m = may(t); const phut = (Date.now() - T0) / 60_000
  m.nhanTin('aaaa0001', 'a', phut)
  const env = { ...process.env, HOME: m.home, USERPROFILE: m.home, T3CODE_THREAD_ID: T }
  const ma = await Promise.all(Array.from({ length: 12 }, (_, i) => new Promise((ok) => {
    spawn(process.execPath, [path.join(HOOKS, 'so-viec.mjs'), 'them', `việc song song ${i}`], { env, windowsHide: true, stdio: 'ignore' }).on('exit', ok)
  })))
  assert.deepEqual([...new Set(ma)], [0])
  const s = so.xem(T, { home: m.home })
  assert.deepEqual(s.mo.map((v) => v.so), Array.from({ length: 12 }, (_, i) => i + 1))
  assert.equal(new Set(s.mo.map((v) => v.ten)).size, 12)
})

test('sổ việc giữ lượt dừng đầu thì các cổng cũ vẫn được chạy sau đó', (t) => {
  const m = may(t); const phut = (Date.now() - T0) / 60_000
  m.nhanTin('aaaa0001', 'a', phut)
  so.khiTin(T, 'a', { home: m.home }); so.nhan(T, ['aaaa'], { viec: ['việc một'] }, { home: m.home })
  assert.equal(chayHook(m.home, 'flow-gate.mjs', ['stop'], { cwd: m.home, stop_hook_active: false }).decision, 'block')
  so.doi(T, 1, 'xong', 'đã làm và kiểm xong', {}, { home: m.home })
  assert.deepEqual(so.dungLai(T, { home: m.home }), { lyDo: null, daGiu: true })
  assert.deepEqual(so.dungLai(T, { home: m.home }), { lyDo: null, daGiu: false })
})

test('nhận đúng lệnh khó đảo', async () => {
  const { khoDao } = await import('./flow-gate.mjs')
  for (const c of ['git push', 'git --git-dir .git --work-tree . push', 'pnpm -F app publish --tag x', 'pnpm --userconfig du-an.npmrc publish', 'git --config-env a=B push', 'git -C x push origin stash', 'npm --workspace app publish', 'CI=1 pnpm publish', `yarn workspace app ${'np'}m publish`, 'pnpm --silent publish', 'pnpm recursive publish', 'pnpm -r publish', `${'np'}x wrangler deploy`, 'yarn dlx vercel --prod', 'pnpm dlx wrangler deploy', 'cd a && vercel --prod', 'gh pr merge 3', 'gh release create v1', 'supabase db push', 'node ~/.claude/hooks/release.mjs cf']) assert.ok(khoDao(c), c)
  for (const c of ['git log --grep=push', 'pnpm test -- publish', 'pnpm run publish-docs', 'pnpm view publish', 'pnpm --userconfig du-an.npmrc view publish', 'pnpm --silent view publish', 'git show push', 'git --git-dir push status', 'git stash push -m x', 'git commit -m "fix push"', 'npm test', 'echo deploy', 'gh pr view 3', 'npm run build']) assert.ok(!khoDao(c), c)
})

test('Codex trong T3 dùng chung một tiến trình, không có T3CODE_THREAD_ID: hook và lệnh ghi sổ tự tra ra đúng phiên', (t) => {
  const m = may(t); const phut = (Date.now() - T0) / 60_000
  m.noiCodex('codex-phien-1')
  m.nhanTin('aaaa0001', 'sửa nút lưu', phut - 1); m.nhanTin('bbbb0002', 'thêm báo cáo', phut - 0.5)
  const codex = { session_id: 'codex-phien-1', turn_id: 'luot-1', model: 'gpt-6-luna' }; const khong = { T3CODE_THREAD_ID: '' }
  const n = chayHook(m.home, 'reply-vietnamese.mjs', [], { ...codex, prompt: 'thêm báo cáo' }, khong)
  assert.match(n.hookSpecificOutput.additionalContext, /Tin chưa ghi sổ: \[aaaa0001\]/)
  assert.match(chayHook(m.home, 'flow-gate.mjs', ['stop'], { ...codex, cwd: m.home }, khong).reason, /bbbb0002/)
  const cli = spawnSync(process.execPath, [path.join(HOOKS, 'so-viec.mjs'), 'nhan', 'aaaa,bbbb', '--viec', 'sửa nút lưu'], {
    encoding: 'utf8', windowsHide: true, env: { ...process.env, HOME: m.home, USERPROFILE: m.home, PASEO_AGENT_ID: '', ...khong, CODEX_THREAD_ID: 'codex-phien-1' } })
  assert.equal(cli.status, 0, cli.stderr)
  assert.deepEqual(so.xem(T, { home: m.home }).mo.map((v) => v.ten), ['sửa nút lưu'])
  // Codex chạy ngoài T3, hoặc phiên lạ ⇒ không đụng sổ của ai.
  const la = chayHook(m.home, 'reply-vietnamese.mjs', [], { ...codex, session_id: 'phien-la', prompt: 'x' }, khong)
  assert.doesNotMatch(la.hookSpecificOutput.additionalContext, /[Ss]ổ việc|SỔ VIỆC/)
})

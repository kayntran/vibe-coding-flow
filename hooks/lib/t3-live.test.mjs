import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { spawnSync } from 'node:child_process'
import { ready } from './lane-ready.mjs'
import { markSession, seenDir } from './kit-seen.mjs'

const execHook = (home, thread, hook, mode, data) => {
  const script = fileURLToPath(new URL('../' + hook, import.meta.url))
  const res = spawnSync(process.execPath, [script, mode], {
    input: JSON.stringify(data), encoding: 'utf8', windowsHide: true, timeout: 15000,
    env: { ...process.env, HOME: home, USERPROFILE: home, T3CODE_THREAD_ID: thread, PASEO_AGENT_ID: '', FLOW_T3_MODE: 'doi-chieu',
      FLOW_KIT_ROOT: home,
      FLOW_DISPATCH_LOG: path.join(home, 'test.log') },
  })
  assert.equal(res.status, 0, res.stderr)
  return JSON.parse(res.stdout || '{}')
}

async function waiting(t, thread) {
  const home = fs.mkdtempSync(path.join(process.env.FLOW_TMP || os.tmpdir(), 't3-real-hooks-'))
  t.after(() => fs.rmSync(home, { recursive: true, force: true }))
  await ready(home, 'private', () => [{ name: 'private-lane', deps: [] }], {}, () => Date.now() - 301000, { thread, home })
  return home
}

test('Gemini chính nhận nhắc khi đã qua đầu lượt, chỉ một lần và không báo cho con', async t => {
  const thread = 'mcp:test-gemini'
  const home = await waiting(t, thread)
  const fire = id => execHook(home, id, 'agy-hook.mjs', 'pre-invocation', { invocationNum: 3, cwd: home })
  assert.deepEqual(fire('thread:delegated-task:child'), {})
  const result = fire(thread)
  assert.match(result.injectSteps?.[0]?.systemMessage?.systemMessage ?? '', /Còn 1 làn/)
  assert.doesNotMatch(JSON.stringify(result), /private-lane/)
  assert.deepEqual(fire(thread), {})
})

test('phiên dài nhận chính sách mới một lần qua lệnh shell, kể cả khi chưa có tin nhắn mới', async t => {
  const home = fs.mkdtempSync(path.join(process.env.FLOW_TMP || os.tmpdir(), 'active-policy-'))
  t.after(() => fs.rmSync(home, {recursive:true,force:true}))
  const session = 'claude-fixture'
  const file = path.join(home, 'skills/flow-t3/SKILL.md')
  fs.mkdirSync(path.dirname(file),{recursive:true})
  fs.writeFileSync(file,'old')
  markSession(session,{root:home,dir:seenDir(home)})
  fs.writeFileSync(file,'new policy')
  const run = () => execHook(home, 'thread-main', 'flow-dispatch.mjs','commit',{
    session_id:session,hook_event_name:'PreToolUse',tool_name:'Bash',tool_input:{command:'git status'},cwd:home
  })
  assert.match(run().hookSpecificOutput.additionalContext,/skill flow-t3/)
  assert.deepEqual(run(),{})
})

test('Claude/Codex: hỏng sổ hạn mức vẫn nhận nhắc ở lệnh shell', async t => {
  const thread = 'mcp:test-shell'
  const home = await waiting(t, thread)
  const dir = path.join(home, '.t3', 'userdata')
  fs.mkdirSync(dir, { recursive: true })
  fs.writeFileSync(path.join(dir, 'settings.json'), JSON.stringify({ providerInstances: [{ id: 'cx', driver: 'codex' }] }))
  fs.mkdirSync(path.join(home, '.claude', 'cache', 't3-flow.sqlite'))
  const fire = () => execHook(home, thread, 'flow-dispatch.mjs', 'commit',
    { hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command: 'git status' }, cwd: home })
  assert.match(fire().hookSpecificOutput?.additionalContext ?? '', /Còn 1 làn/)
  assert.deepEqual(fire(), {})
})

test('cùng lúc cần nhắc cập nhật tiến độ và giao việc thì giữ đủ hai lời nhắc', async t => {
  const thread = 'mcp:test-combined'
  const home = await waiting(t, thread)
  const init = spawnSync('git', ['init', '-b', 'feat/x'], { cwd: home, windowsHide: true, encoding: 'utf8' })
  assert.equal(init.status, 0, init.stderr)
  const file = path.join(home, 'docs', 'specs', 'feat', 'progress.md')
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, '# Tiến độ\nTrạng thái: đang làm\nNhánh / worktree: feat/x\nPha 2\n')
  const before = new Date(Date.now() - 3600000)
  fs.utimesSync(file, before, before)
  const result = execHook(home, thread, 'flow-dispatch.mjs', 'commit',
    { hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command: 'git commit -m test' }, cwd: home })
  assert.match(result.hookSpecificOutput.additionalContext, /progress\.md[\s\S]*Còn 1 làn/)
})

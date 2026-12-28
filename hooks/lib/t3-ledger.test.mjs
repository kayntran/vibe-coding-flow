import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { sample, transaction, reservations, logChoice, attachTask, finishTask, report, ledgerFile } from './t3-ledger.mjs'
import { deliveryNotice, reconcile } from './t3-ledger.mjs'
import { liveThreads } from './t3-execution.mjs'

const now = Date.now()
const job = {
  now,
  role: 'coder',
  lane: 1,
  mode: 'doi-chieu',
  key: 'project-PRIVATE-job',
  chosen: { providerInstanceId: 'c', model: 'gpt-6.2-sol' },
  proposed: { providerInstanceId: 'g', model: 'gemini-helium' },
}
const sqlite = process.getBuiltinModule?.('node:sqlite')
function fixture(t) {
  const home = fs.mkdtempSync(path.join(process.env.FLOW_TMP || os.tmpdir(), 'ledger-test-'))
  t.after(() => fs.rmSync(home, { recursive: true, force: true }))
  return { home, tx: (fn) => transaction(fn, { now, home }) }
}

test('hai tiến trình giành cùng mã việc, đúng một nơi được giao', { skip: !sqlite }, async (t) => {
  const { home, tx } = fixture(t)
  const url = new URL('./t3-ledger.mjs', import.meta.url).href
  const code =
    'import {transaction,logChoice} from ' +
    JSON.stringify(url) +
    ';transaction(db=>logChoice(db,' +
    JSON.stringify(job) +
    '),{home:process.argv[1]})'
  const start = () =>
    new Promise((resolve, reject) => {
      execFile(process.execPath, ['--input-type=module', '-e', code, home], { windowsHide: true }, (error, stdout, stderr) =>
        error ? reject({ error, stderr }) : resolve(stdout),
      )
    })
  const results = await Promise.allSettled([start(), start()])
  assert.equal(results.filter((x) => x.status === 'fulfilled').length, 1)
  assert.match(results.find((x) => x.status === 'rejected').reason.stderr, /đã giữ chỗ/)
  assert.equal(tx((db) => report(db, now)).pending.length, 1)
  assert.ok(!fs.readFileSync(ledgerFile(home)).includes('PRIVATE-job'))
})

test('giữ chỗ có hạn, không chạy trùng, không cho kết thúc sai mã', { skip: !sqlite }, (t) => {
  const { home, tx } = fixture(t)
  const id = tx((db) => logChoice(db, job))
  assert.equal(
    tx((db) => reservations(db, now).get('c')),
    1,
  )
  assert.equal(
    tx((db) => reservations(db, now).has('g')),
    false,
  )
  assert.equal(
    tx((db) => reservations(db, now + 300001).size),
    0,
  )
  assert.throws(() => tx((db) => logChoice(db, job)), /giữ chỗ/)
  assert.throws(() => tx((db) => finishTask(db, id, 'dat', now, home)), /taskId/)
  tx((db) => attachTask(db, id, 'node:delegated-task:example'))
  assert.throws(() => tx((db) => attachTask(db, id, 'node:delegated-task:other')))
  assert.equal(tx((db) => finishTask(db, id, 'loi', now, home)).verifiedTarget, null)
  assert.throws(() => tx((db) => finishTask(db, id, 'dat', now, home)))
  assert.equal(tx((db) => report(db, now)).groups[0].measured, 0)
  assert.equal(
    tx((db) => reservations(db, now).size),
    0,
  )
  assert.notEqual(
    tx((db) => logChoice(db, job)),
    id,
  )
})

test('đích thực chỉ lấy từ T3, từ chối khi đang chạy, báo model khác', { skip: !sqlite }, (t) => {
  const { home, tx } = fixture(t)
  const id = tx((db) => logChoice(db, job))
  tx((db) => attachTask(db, id, 'node:delegated-task:x'))
  const dir = path.join(home, '.t3', 'userdata')
  fs.mkdirSync(dir, { recursive: true })
  const db = new sqlite.DatabaseSync(path.join(dir, 'statev2.sqlite'))
  try {
    db.exec(`CREATE TABLE orchestration_v2_projection_provider_threads(provider_thread_id,provider_instance_id);
      CREATE TABLE orchestration_v2_projection_provider_turns(provider_thread_id,thread_id,payload_json,status,started_at);
      INSERT INTO orchestration_v2_projection_provider_threads VALUES (1,'c');
      INSERT INTO orchestration_v2_projection_provider_turns VALUES (1,'thread:delegated-task:x','{"model":"gpt-6-luna"}','running',10);`)
    assert.throws(() => tx((d) => finishTask(d, id, 'dat', now, home)), /chưa dừng/)
    db.exec("UPDATE orchestration_v2_projection_provider_turns SET status='completed'")
    assert.equal(tx((d) => finishTask(d, id, 'dat', now, home)).verifiedTarget, false)
    assert.equal(tx((d) => report(d, now)).groups[0].mismatches, 1)
  } finally {
    db.close()
  }
})

test('đã gửi không đồng nghĩa đã chạy, không tính đạt khi T3 chưa tạo lượt', { skip: !sqlite }, t => {
  const { home, tx } = fixture(t)
  const id = tx(db => logChoice(db, job))
  tx(db => attachTask(db, id, 'node:delegated-task:queued'))
  const dir = path.join(home, '.t3', 'userdata')
  fs.mkdirSync(dir, { recursive: true })
  const db = new sqlite.DatabaseSync(path.join(dir, 'statev2.sqlite'))
  try {
    db.exec(`CREATE TABLE orchestration_v2_projection_provider_threads(provider_thread_id,provider_instance_id);
      CREATE TABLE orchestration_v2_projection_provider_turns(provider_thread_id,thread_id,payload_json,status,started_at);
      CREATE TABLE orchestration_v2_projection_runs(thread_id,status,requested_at);
      INSERT INTO orchestration_v2_projection_provider_threads VALUES (1,'c');
      INSERT INTO orchestration_v2_projection_provider_turns VALUES (1,'thread:delegated-task:queued','{}','completed',5);
      INSERT INTO orchestration_v2_projection_runs VALUES ('thread:delegated-task:queued','running',10);`)
    const summary = tx(d => report(d, now + 301000, home))
    assert.equal(summary.pending[0].state, 'sent')
    assert.equal(summary.pending[0].needsCheck, true)
    assert.equal(summary.recent[0].state, 'sent')
    assert.throws(() => tx(d => finishTask(d, id, 'huy', now, home)), /chưa dừng/)
    db.exec("UPDATE orchestration_v2_projection_runs SET status='interrupted'")
    assert.throws(() => tx(d => finishTask(d, id, 'dat', now, home)), /bằng chứng/)
    assert.equal(tx(d => finishTask(d, id, 'huy', now, home)).verifiedTarget, null)
    assert.equal(tx(d => report(d, now, home)).groups[0].cancelled, 1)
  } finally { db.close() }
})

test('khớp UUID, cảnh báo một lần, không đếm đôi phiên thật và không giữ tải khi đã xong', {skip:!sqlite}, t=>{
  const {home,tx}=fixture(t)
  const id=tx(db=>logChoice(db,{...job,parent:'main'}))
  const dir=path.join(home,'.t3','userdata')
  fs.mkdirSync(dir,{recursive:true})
  const db=new sqlite.DatabaseSync(path.join(dir,'statev2.sqlite'))
  const thread='thread:delegated-task:command%3Amcp%3Axyz%3Adelegate-task%3A'+id
  try {
    db.exec(`CREATE TABLE orchestration_v2_projection_subagents(child_thread_id,thread_id,origin);
      CREATE TABLE orchestration_v2_projection_runs(thread_id,status,requested_at,provider_instance_id,provider_thread_id,payload_json);
      CREATE TABLE orchestration_v2_projection_provider_threads(provider_thread_id,provider_instance_id);
      CREATE TABLE orchestration_v2_projection_provider_turns(provider_thread_id,thread_id,payload_json,status,started_at);
      INSERT INTO orchestration_v2_projection_provider_threads VALUES(1,'g');
      INSERT INTO orchestration_v2_projection_runs VALUES ('main','running',1,'other',NULL,'{}'),('main','queued',2,'other',NULL,'{}')`)
    db.prepare("INSERT INTO orchestration_v2_projection_subagents VALUES (?,'other','app_owned')").run(thread)
    db.prepare(`INSERT INTO orchestration_v2_projection_runs VALUES (?,'running',1,'g',1,'{"modelSelection":{"model":"gemini-helium"}}')`).run(thread)
    tx(d=>reconcile(d,now,home))
    assert.equal(tx(d=>d.prepare('SELECT thread FROM work').get().thread),null)
    db.exec("UPDATE orchestration_v2_projection_subagents SET thread_id='main'")
    tx(d=>reconcile(d,now,home))
    assert.equal(tx(d=>d.prepare('SELECT thread FROM work').get().thread),thread)
    const sent=tx(d=>attachTask(d,id,thread,home))
    assert.equal(sent.verifiedTarget,null)
    assert.equal(sent.mismatch,true)
    db.prepare(`INSERT INTO orchestration_v2_projection_provider_turns VALUES (1,?,'{"model":"gemini-helium"}','running',2)`).run(thread)
    assert.match(deliveryNotice('main',{home,now}),/khác lúc giao/)
    assert.equal(deliveryNotice('main',{home,now:now+16000}),null)
    assert.deepEqual(tx(d=>reservations(d,now,liveThreads(home))),new Map([['g',1],['other',1]]))
    db.exec("UPDATE orchestration_v2_projection_runs SET status='completed' WHERE provider_thread_id=1")
    assert.equal(tx(d=>reservations(d,now,liveThreads(home),reconcile(d,now,home).ended)).has('g'),false)
    assert.equal(tx(d=>finishTask(d,id,'dat',now,home)).result,'lech')
    assert.equal(tx(d=>report(d,now,home)).groups[0].passed,0)
  } finally {db.close()}
})

test('mẫu trùng chỉ ghi một lần, tách kỳ và loại mẫu quá 24 giờ', { skip: !sqlite }, (t) => {
  const { tx } = fixture(t)
  const read = (at, reset, left) =>
    tx((db) => sample(db, new Map([['c', { at, windows: [{ valid: true, id: 'w', kind: 'weekly', left, reset }] }]]), now))
  read(now - 86401000, 11, 100)
  read(now - 5000, 10, 95)
  read(now - 5000, 11, 76)
  read(now - 5000, 11, 76)
  assert.equal(read(now, 11, 50).get('c').get('w:11'), 76)
  assert.equal(
    tx((db) => db.prepare('SELECT count(*) n FROM samples').get().n),
    4,
  )
})

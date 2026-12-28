import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { coordinationReport, coordinatorNotice, syncCoordinators, transferCoordinator, teamHint } from './t3-coordinators.mjs'
import { transaction } from './t3-ledger.mjs'
import { markSession, seenDir } from './kit-seen.mjs'

const sqlite = process.getBuiltinModule?.('node:sqlite')
const opt = { skip: !sqlite }
const now = Date.now()
function setup(t) {
  const home = fs.mkdtempSync(path.join(process.env.FLOW_TMP || os.tmpdir(), 'coord-'))
  const data = path.join(home, '.t3', 'userdata')
  fs.mkdirSync(data, { recursive: true })
  const db = new sqlite.DatabaseSync(path.join(data, 'statev2.sqlite'))
  t.after(() => { db.close(); fs.rmSync(home, { recursive:true, force:true }) })
  db.exec(`
    CREATE TABLE projection_projects(project_id, title, workspace_root, archived_at, deleted_at);
    INSERT INTO projection_projects VALUES ('p','P','dir1',NULL,NULL),('q','Q','dir2',NULL,NULL),('empty','E','dir3',NULL,NULL);
    CREATE TABLE orchestration_v2_projection_threads(project_id,thread_id,created_at,archived_at,deleted_at,payload_json,active_provider_thread_id);
    CREATE TABLE orchestration_v2_projection_runs(thread_id,run_id,ordinal,requested_at,status);
    CREATE TABLE orchestration_v2_projection_provider_threads(provider_thread_id,payload_json);
    CREATE TABLE orchestration_v2_projection_turn_items(thread_id,type,status,updated_at,payload_json);
  `)
  const add = (projectId,id,offset,by='user',rel=null,status='completed') => {
    const at = new Date(now+offset).toISOString()
    db.prepare('INSERT INTO orchestration_v2_projection_threads VALUES (?,?,?,NULL,NULL,?,?)')
      .run(projectId,id,at,JSON.stringify({createdBy:by,lineage:{relationshipToParent:rel}}),id)
    db.prepare('INSERT INTO orchestration_v2_projection_runs VALUES (?,?,1,?,?)').run(id,id,at,status)
    db.prepare('INSERT INTO orchestration_v2_projection_provider_threads VALUES (?,?)')
      .run(id,JSON.stringify({nativeThreadRef:{nativeId:id}}))
  }
  add('p','worker',-5000,'agent','subagent')
  add('p','thread:delegated-task:child',-4000,'agent','subagent')
  add('p','first',-3000)
  add('p','next',-2000,'user','fork','running')
  add('q','other',-2000)
  add('empty','system',-9000,'system')
  const opts={home,now,root:home,file:path.join(home,'missing.db')}
  const get=id=>syncCoordinators(opts).find(x=>x.projectId===id)
  return {db,add,opts,get}
}

test('CLI phiên đích nhận vai, đổi lại từ cùng dự án, từ chối worker hoặc dự án khác',opt,t=>{
  const {get,opts}=setup(t)
  const run = (thread,...args)=>spawnSync(process.execPath, [fileURLToPath(new URL('../t3.mjs', import.meta.url)), 'dieu-phoi', ...args], {
    env:{...process.env, HOME:opts.home, USERPROFILE:opts.home, T3CODE_THREAD_ID:thread, PASEO_AGENT_ID:'', LOCALAPPDATA:opts.home},
    windowsHide:true, encoding:'utf8', timeout:15000,
  })
  assert.equal(get('p').threadId,'first')
  const team = JSON.parse(run('next','--doi').stdout)
  assert.deepEqual([team.threadId,team.state,team.here,team.current.length],['first','idle',false,1])
  const moved=run('next','--nhan')
  assert.equal(moved.status,0,moved.stderr)
  assert.equal(JSON.parse(moved.stdout).threadId,'next')
  assert.notEqual(run('worker','--nhan').status,0)
  assert.notEqual(run('next','--chuyen','other').status,0)
  assert.equal(JSON.parse(run('next','--chuyen','first').stdout).threadId,'first')
  const report=JSON.parse(run('first','--tu',new Date(now-60000).toISOString()).stdout)
  assert.equal(report.projects.find(p=>p.projectId==='p').threadId,'first')
})

test('lời hỏi không chuyển vai, không nhận lệnh lẫn trong nội dung khác',()=>{
  assert.match(teamHint('Chuyển điều phối sang đây!'), /--nhan/)
  assert.match(teamHint('Làm điều phối'), /--nhan/)
  assert.match(teamHint('Ai đang điều phối?'), /--doi/)
  assert.doesNotMatch(teamHint('Kiểm tra đội'), /--nhan/)
  assert.equal(teamHint('[T3 Code: msg] làm điều phối'),'')
})

test('Flow Monitor kiểm dự án, phiên cũ, phiên con, không ghi đè lần chuyển mới', opt,t=>{
  const {get,opts}=setup(t)
  const run=(...args)=>spawnSync(process.execPath,[fileURLToPath(new URL('../t3-monitor-lead.mjs',import.meta.url)),...args],{
    env:{...process.env,HOME:opts.home,USERPROFILE:opts.home},windowsHide:true,encoding:'utf8',timeout:15000,
  })
  assert.equal(get('p').threadId,'first')
  for(const id of ['worker','other','bad/id']) assert.notEqual(run('p','first',id).status,0)
  assert.equal(JSON.parse(run('p','first','next').stdout).threadId,'next')
  assert.notEqual(run('p','first','first').status,0)
  opts.now = Date.now()
  assert.equal(get('p').threadId,'next')
  assert.equal(run('p','next','first').status,0)
  opts.now = Date.now()
  assert.equal(get('p').threadId,'first')
})

test('giữ phiên đầu dù có phiên mới hoạt động, chỉ chuyển theo yêu cầu trong cùng dự án',opt,t=>{
  const {get,opts,db}=setup(t)
  assert.equal(get('p').threadId,'first')
  assert.equal(get('p').state,'idle')
  assert.equal(get('p').activeRoots,1)
  assert.equal(get('q').threadId,'other')
  for(const dest of ['worker','thread:delegated-task:child','other','absent']) {
    assert.throws(()=>transferCoordinator('first',dest,opts),/cùng dự án/)
  }
  assert.throws(()=>transferCoordinator('worker','first',opts))
  assert.equal(transferCoordinator('next','next',opts).threadId,'next')
  assert.equal(get('p').state,'active')
  db.exec("UPDATE orchestration_v2_projection_runs SET status='completed' WHERE thread_id='next'")
  assert.equal(get('p').threadId,'next')
  db.exec("UPDATE orchestration_v2_projection_threads SET archived_at=1 WHERE thread_id='next'")
  assert.equal(get('p').threadId,'first')
  assert.equal(get('q').threadId,'other')
  assert.equal(transaction(d=>d.prepare("SELECT count(*) n FROM coordinator_events WHERE reason='transfer'").get().n,opts),1)
})

test('dự án chưa có phiên chờ lần đầu, không tạo worker, không giữ dự án đã xóa',opt,t=>{
  const {get,db,add}=setup(t)
  assert.equal(get('empty').state,'missing')
  assert.equal(get('empty').threadId,null)
  assert.equal(db.prepare('SELECT count(*) n FROM orchestration_v2_projection_threads').get().n,6)
  add('empty','new',0)
  assert.equal(get('empty').threadId,'new')
  db.exec("UPDATE projection_projects SET deleted_at=1 WHERE project_id='empty'")
  assert.equal(get('empty'),undefined)
})

test('nhận lại phiên nhập đã có lượt người dùng trước khi chọn nhầm phiên khác, tôn trọng chuyển tay',opt,t=>{
  const {db,add,opts,get}=setup(t)
  add('p','import:claudeAgent:main',-9000,'system',null,'running')
  add('p','import:unopened',-11000,'system')
  add('p','import:child',-13000,'system','subagent')
  assert.equal(get('p').threadId,'first')
  db.exec('CREATE TABLE orchestration_v2_projection_messages(thread_id,role,created_at,payload_json)')
  const input = (id,source) => db.prepare('INSERT INTO orchestration_v2_projection_messages VALUES (?,?,?,?)')
    .run(id,'user',new Date(now-6000).toISOString(),JSON.stringify({createdBy:'user',creationSource:source}))
  input('import:unopened','server')
  input('import:child','web')
  assert.equal(get('p').threadId,'first')
  input('import:claudeAgent:main','mobile')
  assert.equal(get('p').threadId,'import:claudeAgent:main')
  assert.equal(get('p').activeRoots,2)
  transferCoordinator('import:claudeAgent:main','first',opts)
  assert.equal(get('p').threadId,'first')
})

test('phiên nhập chỉ dùng sau này không lấy vai từ phiên đầu', opt,t=>{
  const {db,add,get}=setup(t)
  add('p','import:old',-8000,'system')
  assert.equal(get('p').threadId,'first')
  db.exec('CREATE TABLE orchestration_v2_projection_messages(thread_id,role,created_at,payload_json)')
  db.prepare('INSERT INTO orchestration_v2_projection_messages VALUES (?,?,?,?)').run('import:old','user',
    new Date(now-1000).toISOString(),JSON.stringify({createdBy:'user',creationSource:'web'}))
  assert.equal(get('p').threadId,'first')
})

test('đổi vai giữa lượt kể cả khi phiên nghỉ, nhắc một lần, không nhắc worker',opt,t=>{
  const {opts}=setup(t)
  assert.match(coordinatorNotice('first',opts),/Bạn là phiên điều phối/)
  assert.match(coordinatorNotice('next',opts),/phiên điều phối Flow khác/)
  assert.equal(coordinatorNotice('next',opts),null)
  assert.equal(coordinatorNotice('worker',opts),null)
  assert.equal(coordinatorNotice('thread:delegated-task:child',opts),null)
  transferCoordinator('first','next',opts)
  assert.match(coordinatorNotice('first',opts),/phiên điều phối Flow khác/)
  assert.match(coordinatorNotice('next',opts),/Bạn là phiên điều phối/)
})

test('đối chiếu worker thật, không cộng xem thử, lỗi chỉ giữ loại, thiếu Monitor không mất điều phối',opt,t=>{
  const {db,opts,add}=setup(t)
  const file = path.join(opts.home,'skills/flow-t3/SKILL.md')
  fs.mkdirSync(path.dirname(file),{recursive:true})
  fs.writeFileSync(file,'test')
  markSession('next',{dir:seenDir(opts.home),root:opts.home})
  add('p','thread:delegated-task:unlinked',-500,'agent','subagent','failed')
  db.prepare("INSERT INTO orchestration_v2_projection_turn_items VALUES ('first','error','failed',?,?)")
    .run(new Date(now).toISOString(),JSON.stringify({failure:{class:'usage_limit',message:'PRIVATE'}}))
  transaction(d=>d.exec(`INSERT INTO work (id,state,role,mode,thread,model,actualModel,account,actualAccount,at)
    VALUES ('abc','dat','recon','tiet-kiem','thread:delegated-task:child','m','m','a','a',${now}),
    ('def','preview','coder','doi-chieu',NULL,'m','m','a','a',${now})`),opts)
  const report=coordinationReport(opts)
  const p=report.projects.find(x=>x.projectId==='p')
  assert.equal(p.current[0].skill,'current')
  assert.equal(p.workers.total,2)
  assert.equal(p.workers.confirmed,1)
  assert.equal(p.workers.unlinked,1)
  assert.equal(p.workers.failed,1)
  assert.equal(p.errors.usage_limit,1)
  assert.equal(report.monitor.available,false)
  assert.equal(p.history,null)
  assert.doesNotMatch(JSON.stringify(report),/PRIVATE|dir1|private-lane/)
})

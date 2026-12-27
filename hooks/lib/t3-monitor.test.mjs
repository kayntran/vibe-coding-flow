import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { readMonitor } from './t3-monitor.mjs'

const sqlite = process.getBuiltinModule?.('node:sqlite')
function fixture(t) {
  const dir = mkdtempSync(join(process.env.FLOW_TMP || tmpdir(), 'monitor-'))
  const file = join(dir, 'fixture.db')
  const db = new sqlite.DatabaseSync(file)
  t.after(() => { db.close(); rmSync(dir, { recursive: true, force: true }) })
  db.exec(`CREATE TABLE runs(project_id, parent_id, origin, status, vendor, account_id,
    session_id, sent_at, started_at, ended_at);
    CREATE TABLE usage_events(session_id, vendor, account_id, at, input_tokens,
      cache_read_tokens, cache_write_tokens, output_tokens);`)
  return { db, file, read: () => readMonitor({ file, since: 10, now: 50 }) }
}

test('mỗi sự kiện chỉ thuộc một dự án và đúng khoảng chạy', { skip: !sqlite }, t => {
  const { db, read } = fixture(t)
  db.exec(`INSERT INTO runs VALUES
    ('a','private','flow','failed','v','private','s',10,11,30),
    ('a','','user','interrupted','v','private','s',12,12,25),
    ('b','','user','cancelled','v','private','s',25,25,50),
    ('c','','user','completed','v','other','s',1,1,40),
    ('C:/private','','user','running','v','private','z',15,15,NULL);
    INSERT INTO usage_events VALUES
    ('s','v','private',9,99,0,0,0),
    ('s','v','private',10,1,NULL,NULL,NULL),
    ('s','v','private',12,5,0,NULL,2),
    ('s','v','private',20,7,3,NULL,NULL),
    ('s','v','private',25,2,NULL,NULL,NULL),
    ('s','v','private',50,NULL,NULL,3,4),
    ('s','v','private',51,99,0,0,0),
    ('s','v','other',20,8,NULL,NULL,NULL),
    ('s','x','private',20,4,NULL,NULL,NULL),
    ('s','v','',20,8,NULL,NULL,NULL),
    ('','v','private',20,16,NULL,NULL,NULL),
    ('z','v','private',20,32,NULL,NULL,NULL);`)
  const result = read()
  assert.equal(result.available, true)
  assert.equal(result.lastSeenAt, 50)
  assert.doesNotMatch(JSON.stringify(result), /private|other/)
  const byId = Object.fromEntries(result.projects.map(p => [p.projectId, p]))
  assert.deepEqual(byId.a, { projectId: 'a', runs: 2, workers: 1, flowRuns: 1,
    failed: 1, interrupted: 1, cancelled: 0, events: 2,
    inputTokens: 12, cacheReadTokens: 3, cacheWriteTokens: null, outputTokens: 2 })
  assert.equal(byId.b.cancelled, 1)
  assert.equal(byId.b.cacheWriteTokens, 3)
  assert.equal(byId.b.inputTokens, null)
  assert.equal(byId.c.runs, 0)
  assert.equal(byId.c.inputTokens, 8)
  assert.equal(result.unattributed.runs, 1)
  assert.equal(result.unattributed.events, 6)
  assert.equal(result.unattributed.inputTokens, 63)
})

test('kho trống, lần thấy gần nhất ngoài cửa sổ, khóa và sai schema', { skip: !sqlite }, t => {
  const { db, read, file } = fixture(t)
  assert.equal(read().lastSeenAt, null)
  db.exec('CREATE TABLE app_spans(to_at); INSERT INTO app_spans VALUES (7),(99)')
  assert.equal(read().lastSeenAt, 7)
  db.exec('BEGIN EXCLUSIVE')
  assert.equal(read().reason, 'busy')
  db.exec('ROLLBACK; DROP TABLE usage_events')
  assert.deepEqual(read(), { available: false, reason: 'schema', lastSeenAt: null, projects: [] })
  const missing = file + '.missing'
  assert.equal(readMonitor({ file: missing }).reason, 'missing')
  assert.equal(existsSync(missing), false)
})

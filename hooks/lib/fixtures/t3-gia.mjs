// Kho tin T3 giả cho test sổ việc: thư mục home tạm, tự dọn.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import * as so from '../so-viec.mjs'

const { DatabaseSync } = process.getBuiltinModule('node:sqlite')
export const T = '11111111-aaaa-4bbb-8ccc-000000000001'
export const T0 = Date.parse('2026-12-31T08:00:00.000Z')
export const luc = (phut) => T0 + phut * 60_000

export function may(t, { bat = true } = {}) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'so-viec-'))
  const dir = path.join(home, '.t3', 'userdata')
  fs.mkdirSync(dir, { recursive: true })
  const db = new DatabaseSync(path.join(dir, 'statev2.sqlite'))
  db.exec(`CREATE TABLE orchestration_v2_projection_threads(thread_id TEXT PRIMARY KEY);
    CREATE TABLE orchestration_v2_projection_runs(run_id TEXT PRIMARY KEY, thread_id TEXT, status TEXT);
    CREATE TABLE orchestration_v2_projection_messages(message_id TEXT PRIMARY KEY, thread_id TEXT, run_id TEXT, role TEXT, created_at TEXT, payload_json TEXT);
    CREATE TABLE orchestration_v2_projection_provider_threads(provider_thread_id TEXT PRIMARY KEY, thread_id TEXT, updated_at TEXT, payload_json TEXT, driver TEXT)`)
  const phien = (id) => db.prepare('INSERT OR IGNORE INTO orchestration_v2_projection_threads VALUES (?)').run(id)
  phien(T)
  t.after(() => { db.close(); fs.rmSync(home, { recursive: true, force: true, maxRetries: 5 }) })
  const luot = (run, status) => db.prepare('INSERT INTO orchestration_v2_projection_runs VALUES (?,?,?) ON CONFLICT(run_id) DO UPDATE SET status=excluded.status').run(run, T, status)
  const nhanTin = (id, text, phut, { run = 'r1', by = 'user', status = 'running', them = {}, thread = T } = {}) => {
    luot(run, status)
    db.prepare("INSERT INTO orchestration_v2_projection_messages VALUES (?,?,?,'user',?,?)").run(id, thread, run, new Date(luc(phut)).toISOString(), JSON.stringify({ text, createdBy: by, ...them }))
  }
  /** Codex dùng chung tiến trình: T3 chỉ lưu mã phiên Codex ứng với phiên T3 nào. */
  const noiCodex = (ma, thread = T) => db.prepare('INSERT INTO orchestration_v2_projection_provider_threads VALUES (?,?,?,?,?)')
    .run(`p-${ma}`, thread, new Date(T0).toISOString(), JSON.stringify({ nativeThreadRef: { driver: 'codex', nativeId: ma } }), 'codex')
  if (bat) so.bat(true, { home })
  const o = (phut) => ({ home, now: luc(phut) })
  return { home, db, phien, luot, nhanTin, noiCodex, o }
}

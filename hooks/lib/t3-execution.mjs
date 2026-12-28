// Đọc đúng metadata điều phối, không đọc nội dung giao việc hoặc câu trả lời.
import os from 'node:os'
import path from 'node:path'
import { normModel } from './t3.mjs'

export const stopped = status => ['completed','failed','interrupted','cancelled','rolled_back'].includes(status)

function withState(home = os.homedir(), read) {
  let db
  try {
    db = new (process.getBuiltinModule('node:sqlite').DatabaseSync)(
      path.join(home, '.t3','userdata','statev2.sqlite'), { readOnly: true, timeout: 75 })
    db.exec('PRAGMA query_only=ON; PRAGMA busy_timeout=75; BEGIN')
    return read(db)
  } catch { return null } finally { db?.close() }
}

function readTask(db, thread) {
  let run
  try {
    run = db.prepare(`SELECT status, requested_at, provider_instance_id account,
      json_extract(payload_json,'$.modelSelection.model') model
      FROM orchestration_v2_projection_runs WHERE thread_id=? ORDER BY requested_at DESC LIMIT 1`).get(thread)
  } catch {
    // Bản cũ không ghi đích của lượt.
    if (db.prepare("SELECT 1 FROM sqlite_master WHERE name='orchestration_v2_projection_runs'").get()) {
      run = db.prepare('SELECT status, requested_at FROM orchestration_v2_projection_runs WHERE thread_id=? ORDER BY requested_at DESC LIMIT 1').get(thread)
    }
  }
  const turn = db.prepare(`SELECT p.provider_instance_id AS account, json_extract(t.payload_json,'$.model') AS model, t.status
    FROM orchestration_v2_projection_provider_turns t JOIN orchestration_v2_projection_provider_threads p USING(provider_thread_id)
    WHERE t.thread_id=? AND (? IS NULL OR t.started_at>=?) ORDER BY t.started_at DESC LIMIT 1`).get(thread, run?.requested_at ?? null, run?.requested_at ?? null)
  if (!turn) return run ? { status: run.status, started: false, plannedAccount:run.account, plannedModel:run.model } : null
  return { ...turn, started: true, status: run?.status ?? turn.status, plannedModel:run?.model }
}

export function observeTask(thread, home) {
  return thread ? withState(home, db => readTask(db, thread)) : null
}

export function checkTarget(row, actual) {
  const account = actual?.account ?? actual?.plannedAccount
  const model = normModel(actual?.model ?? actual?.plannedModel)
  const mismatch = Boolean((account && row.account !== account) || (model && normModel(row.model) !== model))
  return { verifiedTarget: actual?.started && actual.account && normModel(actual.model) ? !mismatch : null,
    ...(mismatch ? { mismatch, expected:[row.account,row.model], observed:[account,model],
      warning:'Đích T3 khác Flow. Kiểm tra chỉ định và phần đã làm, không tự giao trùng.' } : {}) }
}

// Một phiên có nhiều tin chờ vẫn chỉ chiếm một chỗ. Cộng cả việc ngoài kit, kể cả phiên chính.
export function liveThreads(home) {
  return withState(home, db => {
    const rows = db.prepare(`SELECT r.thread_id, coalesce(p.provider_instance_id,r.provider_instance_id) account
      FROM orchestration_v2_projection_runs r LEFT JOIN orchestration_v2_projection_provider_threads p
        ON p.provider_thread_id=r.provider_thread_id
      WHERE r.status IN ('queued','preparing','starting','running','waiting')
      ORDER BY r.status='queued' DESC,r.requested_at`).all()
    return new Map(rows.filter(r => r.account).map(r => [r.thread_id,r.account]))
  })
}

// T3 mã hoá command_id có đuôi clientRequestId. Chỉ nối đúng UUID và phiên cha, không đoán theo giờ/model.
export function pendingEvidence(home, rows) {
  if (!rows.length) return []
  return withState(home, db => {
    const evidence = []
    const hasSubs = db.prepare("SELECT 1 FROM sqlite_master WHERE name='orchestration_v2_projection_subagents'").get()
    for (const row of rows) {
      let thread = row.thread
      if (!thread && row.parent && hasSubs) {
        const suffix = '%3Adelegate-task%3A' + row.id
        const matches = db.prepare(`SELECT child_thread_id FROM orchestration_v2_projection_subagents
          WHERE thread_id=? AND origin='app_owned' AND child_thread_id IS NOT NULL
          AND substr(child_thread_id,-length(?))=? LIMIT 2`).all(row.parent,suffix,suffix)
        if (matches.length === 1) thread = matches[0].child_thread_id
      }
      if (thread) evidence.push({ row, thread, actual:readTask(db,thread) })
    }
    return evidence
  }) ?? []
}

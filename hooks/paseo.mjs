#!/usr/bin/env node
// paseo: chọn provider/model/mode cho AI phụ chạy thành phiên Paseo (chốt r7eq3pns, 3ak3vbv0). Chỉ đọc cấu hình, không gọi Paseo.
//   on                          exit 0 + "có" khi phiên này chạy trong Paseo (biến PASEO_AGENT_ID), exit 1 + "không" khi không
//   pick <vai> [--host claude|codex]   JSON cho mcp__paseo__create_agent:
//        { provider, modelLine?, thinkingOptionId, modeId, agentFile?, account? }
//        provider đủ dạng "<provider>/<model>" khi biết id (Codex); Claude chỉ biết tên dòng (sonnet/opus/haiku) ⇒ provider "claude",
//        modelLine = dòng: AI gọi mcp__paseo__list_models claude một lần, lấy id đầu tiên bắt đầu "claude-<dòng>-" (danh sách mới nhất trước).
//   codex-provider              id provider Paseo của tài khoản Codex còn lượt (sổ ~/.claude/cache/codex-het-luot.json)
//   het-luot <provider> "<chữ lỗi>"  phiên Codex trong Paseo báo hết lượt ⇒ ghi sổ tới giờ mở lại, in provider kế tiếp để mở lại phiên
// Tài khoản Codex ↔ provider Paseo: ~/.paseo/config.json agents.providers — "codex" (CODEX_HOME mặc định ~/.codex) và các mục
// extends:"codex" có env.CODEX_HOME (vd codex-avonyikesie ⇒ ~/.codex-2). Không đọc giá trị khoá nào.
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { homeKey, label, markSpent, order, readState, statePath } from './lib/codex-accounts.mjs'
import { loadRoles, resolve as resolveModel } from './lib/models.mjs'

const KIT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

export const inPaseo = (env = process.env) => Boolean(env.PASEO_AGENT_ID)

// CODEX_HOME trong config Paseo: mở rộng ~ và %USERPROFILE%/$HOME; còn tương đối ⇒ bỏ (không đoán thư mục).
function expandHome(p, home) {
  const s = String(p).replace(/^~(?=$|[\\/])/, home).replace(/%USERPROFILE%|\$HOME\b|\$\{HOME\}/gi, home)
  return path.isAbsolute(s) ? path.resolve(s) : null
}

/** [{ id, home }] — provider Codex đang bật trong Paseo kèm thư mục tài khoản của nó. */
export function codexProviders({ home = os.homedir(), env = process.env } = {}) {
  const file = path.join(env.PASEO_HOME || path.join(home, '.paseo'), 'config.json')
  let providers = {}
  try { providers = JSON.parse(fs.readFileSync(file, 'utf8'))?.agents?.providers ?? {} } catch {}
  const dirOf = (p) => (p?.env?.CODEX_HOME ? expandHome(p.env.CODEX_HOME, home) : path.join(home, '.codex'))
  const out = []
  if (providers.codex?.enabled !== false && dirOf(providers.codex)) out.push({ id: 'codex', home: dirOf(providers.codex) })
  for (const [id, p] of Object.entries(providers)) {
    if (id !== 'codex' && p?.extends === 'codex' && p?.enabled !== false && dirOf(p)) out.push({ id, home: dirOf(p) })
  }
  return out
}

/** Provider Codex còn lượt: theo thứ tự trong Paseo, bỏ tài khoản đang ghi hết lượt; hết cả ⇒ cái mở lại sớm nhất. */
export function codexProvider({ home = os.homedir(), env = process.env, now = Date.now(), file = statePath(home) } = {}) {
  const list = codexProviders({ home, env })
  if (!list.length) throw new Error('Paseo không có provider Codex nào đang bật')
  const { list: ordered } = order(list.map((p) => p.home), readState(file), now)
  const first = list.find((p) => homeKey(p.home) === homeKey(ordered[0]))
  return { id: first.id, account: label(first.home) }
}

/** Provider trong lệnh có thể kèm model ("codex-b/gpt-x", đúng như `pick` in) ⇒ lấy phần id. */
export const providerId = (s) => String(s ?? '').split('/')[0]

const CODEX_ONLY = new Set(['code-reviewer', 'security-reviewer', 'plan-reviewer'])

export function pick(role, { host, home = os.homedir(), env = process.env, kit = KIT, platform = process.platform } = {}) {
  const roles = loadRoles(path.join(kit, 'kit', 'roles.json'))
  const r = roles.roles?.[role]
  if (!r) throw new Error(`không có vai "${role}" trong kit/roles.json`)
  // Bảng v3: app đầu tiên trong chain mà Paseo chạy được (claude/codex) [vb2x]; vai kiểu cũ (không chain) giữ luật cũ.
  const chainHost = (r.chain ?? []).map((s) => String(s).split(':')[0]).find((x) => (x === 'claude' || x === 'codex') && r.models?.[x])
  const h = host ?? chainHost ?? (CODEX_ONLY.has(role) && r.models?.codex ? 'codex' : r.models?.claude ? 'claude' : 'codex')
  if (!r.models?.[h]) throw new Error(`vai "${role}" không có model cho ${h}`)
  // Chọn theo hạng của vai, CHỈ trong host h (không bật allowFallbackHost): provider "codex/<id>" không bao giờ nhận id của Factory; thiếu hạng ⇒ hạ hạng + warnings.
  // Codex nhiều tài khoản: danh sách model riêng từng tài khoản ⇒ chọn theo tài khoản của provider sẽ chạy (không ghi id của tài khoản khác).
  const cx = h === 'codex' && platform !== 'win32' ? codexProvider({ home, env }) : null
  const cxHome = cx ? codexProviders({ home, env }).find((p) => p.id === cx.id)?.home : null
  const m = resolveModel(h, role, { home, env: cxHome ? { ...env, CODEX_HOME: cxHome } : env, roles })
  const agentFile = path.join(kit, 'agents', `${role}.md`)
  const base = {
    thinkingOptionId: m.effort ?? undefined,
    // Ghi code ⇒ "auto" (Claude: bộ phân loại duyệt quyền; Codex: quyền mặc định trong workspace). Không dùng Bypass/Full Access:
    // luật chặn của kit vẫn là lớp chính, nhưng không mở thêm quyền khi chưa cần.
    modeId: 'auto',
    ...(fs.existsSync(agentFile) ? { agentFile } : {}),
    ...(m.warnings?.length ? { warnings: m.warnings } : {}),
  }
  if (h === 'codex') {
    // Windows: phiên Codex trong Paseo dùng sandbox "elevated" của user, chưa duyệt UAC thì không đọc được file (chốt 8338)
    // ⇒ viaPaseo:false: chạy ngầm qua review-ext.mjs / codex-run.mjs, không create_agent.
    if (platform === 'win32') return { ...base, viaPaseo: false, use: 'review-ext.mjs --model codex | codex-run.mjs exec' }
    return { ...base, viaPaseo: true, provider: `${cx.id}${m.model ? `/${m.model}` : ''}`, account: cx.account }
  }
  return { ...base, viaPaseo: true, provider: 'claude', modelLine: m.model }
}

// ---------- tach: phiên mới mở bằng create_agent ⇒ tách khỏi phiên tạo ra nó (chốt goky) ----------
// Paseo coi phiên tạo bằng create_agent là phiên con: hộp hỏi, lúc xong, lúc lỗi đều báo về phiên cha ⇒ phiên cha (thường rất dài)
// bị đánh thức mỗi lần, tốn token, còn user không thấy hộp hỏi. Mặc định tách; giữ làm con khi background:true (AI phụ ẩn)
// hoặc labels["flow.giu-con"] (phiên cũ cần chờ kết quả). Phiên tạo trên máy khác (serverId) ⇒ không tự tách được, nhắc AI.

/** Quyết định từ dữ liệu hook PostToolUse: { agentId, serverId? } cần tách, hoặc null. */
export function tachTarget(input) {
  if (!/^mcp__paseo__create_agent$/.test(input?.tool_name ?? '')) return null
  const ti = input.tool_input ?? {}
  if (ti.background === true || ti.labels?.['flow.giu-con']) return null
  const raw = typeof input.tool_response === 'string' ? input.tool_response : JSON.stringify(input.tool_response ?? '')
  const id = /agentId\\*"\s*:\s*\\*"([0-9a-f-]{36})/.exec(raw)?.[1]
  if (!id) return null
  return { agentId: id, serverId: ti.serverId || undefined }
}

export function tachHook({ stdin = fs.readFileSync(0, 'utf8'), env = process.env, run = spawnSync } = {}) {
  let input
  try { input = JSON.parse(stdin) } catch { return '' }
  const t = tachTarget(input)
  if (!t) return ''
  let msg
  if (t.serverId) {
    msg = `Phiên ${t.agentId} mở trên máy khác nên chưa tự tách được. Bàn giao thì tách tay: ssh sang máy đó chạy \`paseo agent detach ${t.agentId}\`.`
  } else {
    const cli = env.PASEO_CLI || 'paseo'
    const r = run(cli, ['agent', 'detach', t.agentId], { encoding: 'utf8', shell: process.platform === 'win32', windowsHide: true, timeout: 20_000 })
    msg = r.status === 0
      ? `Đã tự tách phiên ${t.agentId} khỏi phiên này: hộp hỏi và lúc xong hiện ở chính phiên đó cho user, không báo về đây. Bàn giao xong thì thôi, không nhắn tiếp trừ khi user bảo. (Cần chờ kết quả thì lần sau tạo kèm labels {"flow.giu-con":"1"}.)`
      : `Chưa tách được phiên ${t.agentId} (${(r.stderr || r.error?.message || '').trim().split('\n')[0]}). Chạy tay: \`paseo agent detach ${t.agentId}\`.`
  }
  return JSON.stringify({ hookSpecificOutput: { hookEventName: 'PostToolUse', additionalContext: msg } })
}

// tach-minh (hook SessionStart): phiên con tự tách mình ra lúc vừa mở — phủ cả khi phiên cha còn chạy hook/luật cũ (hook chỉ nạp
// lúc mở phiên). Phiên ẩn (AI phụ, background) không có trong `agent ls` mặc định ⇒ không bị tách.
export function tachMinh({ env = process.env, run = spawnSync } = {}) {
  const me = env.PASEO_AGENT_ID?.trim()
  if (!me) return ''
  const cli = env.PASEO_CLI || 'paseo'
  const opt = { encoding: 'utf8', shell: process.platform === 'win32', windowsHide: true, timeout: 8_000 }
  const ls = run(cli, ['agent', 'ls', '--json'], opt)
  if (ls.status !== 0) return ''
  let list
  try { list = JSON.parse(ls.stdout) } catch { return '' }
  const self = (Array.isArray(list) ? list : list?.agents ?? []).find((a) => a?.id === me)
  const labels = self?.labels ?? {}
  if (!labels['paseo.parent-agent-id'] || labels['flow.giu-con']) return ''
  if (run(cli, ['agent', 'detach', me], opt).status !== 0) return ''
  const msg = 'Phiên này vừa được tự tách khỏi phiên đã mở nó (chốt goky): hộp hỏi hiện cho user ngay tại đây; không báo cáo, không nhắn về phiên cũ trừ khi user bảo.'
  return JSON.stringify({ hookSpecificOutput: { hookEventName: 'SessionStart', additionalContext: msg } })
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [cmd, a, ...rest] = process.argv.slice(2)
  try {
    if (cmd === 'tach') {
      try { const out = tachHook(); if (out) console.log(out) } catch {} // hook: lỗi thì cho qua, không chặn
    } else if (cmd === 'tach-minh') {
      try { const out = tachMinh(); if (out) console.log(out) } catch {}
    } else if (cmd === 'on') {
      const yes = inPaseo()
      console.log(yes ? 'có' : 'không')
      process.exitCode = yes ? 0 : 1
    } else if (cmd === 'pick') {
      const i = rest.indexOf('--host')
      console.log(JSON.stringify(pick(a, i >= 0 ? { host: rest[i + 1] } : {}), null, 2))
    } else if (cmd === 'codex-provider') {
      const c = codexProvider()
      console.log(`${c.id} (tài khoản ${c.account})`)
    } else if (cmd === 'het-luot') {
      const p = codexProviders().find((x) => x.id === providerId(a))
      if (!p) throw new Error(`không có provider Codex "${a}" trong Paseo`)
      const until = markSpent(p.home, rest.join(' '))
      const next = codexProvider()
      console.log(`Codex: tài khoản ${label(p.home)} hết lượt tới ${new Date(until).toLocaleString('vi-VN')} ⇒ dùng ${next.id} (tài khoản ${next.account}).`)
    } else throw new Error('dùng: paseo.mjs tach | tach-minh (hook) | on | pick <vai> [--host claude|codex] | codex-provider | het-luot <provider> "<chữ lỗi>"')
  } catch (e) {
    process.stderr.write(`lỗi: ${e.message}\n`)
    process.exitCode = 2
  }
}

// Đọc biên nhận (receipt) cuối bài của worker — dùng chung cho flow-gate (SubagentStop) và worker-run.
// Một dòng: return=<kết quả>; paths=…; checks=…; shared=…; decided=…; unchecked=…; blocker=…; stop
// Vai đòi "3 mục" (cờ receipt3 trong kit/roles.json) phải ghi đủ shared (đã đổi gì dùng chung) · decided (quyết định tự chọn) ·
// unchecked (chưa làm/chưa kiểm): chưa có thì ghi "không", để trống hoặc chép nguyên mẫu (… / <…>) là thiếu.
// Biên nhận phải là dòng không rỗng CUỐI CÙNG của báo cáo (khối nhiều dòng: dòng cuối của khối là dòng cuối báo cáo; chữ cùng dòng sau "; stop" thì vẫn nhận).
// Lời dặn mẫu ở đầu báo cáo, đoạn trích giữa báo cáo, dòng nằm trong khối ``` / ~~~ hoặc trích dẫn `>` đều không phải biên nhận: worker bị chèn chỉ dẫn
// có thể chép một biên nhận "done" vào giữa (hoặc trong khối mã/trích dẫn) rồi kết thúc bằng lời báo chưa xong.

export const RETURN_VALUES = ['done_with_concerns', 'done', 'needs_context', 'blocked', 'green', 'red'] // green|red là của test-runner
export const RECEIPT_RE = new RegExp(`return=(${RETURN_VALUES.join('|')})\\b`)
export const RECEIPT3_KEYS = ['shared', 'decided', 'unchecked']
const KEYS = ['return', 'paths', 'checks', ...RECEIPT3_KEYS, 'blocker']
const KEY_AT = new RegExp(`(?:^|[;\\n])\\s*(${KEYS.join('|')})\\s*=`, 'g') // mốc đầu mỗi mục: chỉ khoá đã biết mới cắt, dấu ; trong giá trị không cắt
const KEY_LINE = new RegExp(`^\\s*(?:${KEYS.join('|')})\\s*=`)
// Worker đã dừng hẳn (cần thêm thông tin / bị kẹt): hỏi thêm 3 mục không giúp gì nên không đòi.
const NO_3 = new Set(['needs_context', 'blocked'])

// Từng dòng: có nằm trong khối mã (``` hoặc ~~~, kể cả dòng rào) hoặc trích dẫn (`>` đầu dòng) không. Khối mã chưa đóng kéo tới hết văn bản.
function quotedLines(lines) {
  let fence = null
  return lines.map((l) => {
    const f = /^\s*(`{3,}|~{3,})/.exec(l)?.[1]
    if (fence) { if (f && f[0] === fence[0] && f.length >= fence.length) fence = null; return true }
    if (f) { fence = f; return true }
    return /^\s*>/.test(l)
  })
}

// Biên nhận ở cuối báo cáo -> { index (vị trí `return=` trong text), seg (từ return= tới hết khối), value } | null.
// Khối = từ return= tới hết dòng, cộng các dòng liền sau mà mở đầu bằng một khoá (worker tách mỗi mục một dòng); khối phải chạm dòng không rỗng cuối cùng.
export function findReceipt(text) {
  if (typeof text !== 'string') return null
  const starts = [], lines = []
  let pos = 0
  for (const l of text.split('\n')) { starts.push(pos); lines.push(l.replace(/\r$/, '')); pos += l.length + 1 }
  const quoted = quotedLines(lines)
  let last = lines.length - 1
  while (last >= 0 && !lines[last].trim()) last--
  if (last < 0 || quoted[last]) return null
  for (let i = last; i >= 0; i--) {
    const m = quoted[i] ? null : RECEIPT_RE.exec(lines[i])
    if (!m) continue
    let n = 1
    while (i + n < lines.length && !quoted[i + n] && KEY_LINE.test(lines[i + n])) n++
    if (i + n - 1 === last) return { index: starts[i] + m.index, seg: [lines[i].slice(m.index), ...lines.slice(i + 1, i + n)].join('\n'), value: m[1] }
  }
  return null
}

const unwrap = (v) => v.trim().replace(/^[`*_"'“”]+|[`*_"'“”]+$/g, '').trim()
// Mục coi như chưa ghi: rỗng, chỉ dấu câu/chấm lửng (… ... ? -), hoặc chép nguyên chỗ trống mẫu <…>.
const isBlank = (v) => v === undefined || /^[\s.…?\-–—_*`]*$/.test(v) || /^<[^<>]*>$/.test(v.trim())

// parseReceipt(text, { need3 }) -> { return, fields, missing }
//   return  : giá trị return= của biên nhận cuối, không có thì null
//   fields  : { paths, checks, shared, decided, unchecked, blocker } mục nào có trong biên nhận (đã bỏ "; stop", dấu nháy/in đậm bao ngoài)
//   missing : need3 ⇒ trong shared|decided|unchecked mục nào thiếu hoặc trống/chưa điền (không có biên nhận ⇒ thiếu cả ba);
//             return=needs_context|blocked ⇒ luôn []; không need3 ⇒ luôn []
export function parseReceipt(text, { need3 = false } = {}) {
  const none = { return: null, fields: {}, missing: need3 ? [...RECEIPT3_KEYS] : [] }
  const found = findReceipt(text)
  if (!found) return none
  const { seg } = found
  const hits = [...seg.matchAll(KEY_AT)]
  const fields = {}
  hits.forEach((h, i) => {
    let v = seg.slice(h.index + h[0].length, hits[i + 1]?.index ?? seg.length)
    if (i === hits.length - 1) v = v.replace(/(?:^|;)\s*stop\b[\s\S]*$/i, '') // đuôi "; stop" (và lời thừa sau nó) không thuộc mục cuối
    if (h[1] !== 'return') fields[h[1]] = unwrap(v)
  })
  const ret = found.value
  const missing = need3 && !NO_3.has(ret) ? RECEIPT3_KEYS.filter((k) => isBlank(fields[k])) : []
  return { return: ret, fields, missing }
}

// Tập vai đòi biên nhận 3 mục: vai có receipt:true và receipt3:true. Bảng vai chưa khai cờ receipt3 ở vai nào
// (bảng cũ) ⇒ mọi vai receipt:true trừ test-runner (nó chỉ trả return=green|red).
export function receipt3Roles(reg) {
  const roles = Object.entries(reg?.roles ?? {})
  const flagged = roles.some(([, r]) => r && Object.hasOwn(r, 'receipt3'))
  return new Set(roles.filter(([name, r]) => r?.receipt === true && (flagged ? r.receipt3 === true : name !== 'test-runner')).map(([name]) => name))
}

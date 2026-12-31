// Che khoá khi sổ việc trích lại tin của user. Mẫu khoá đã biết hoặc câu đưa khoá ⇒ giấu cả dòng; cụm ký tự ngẫu nhiên ⇒ chỉ giấu cụm đó.
import { scanLine } from './secrets.mjs'

// Dấu hiệu đưa khoá: "mật khẩu: abc12345", "API_KEY=…", "token là …"; hoặc một cụm dài lẫn chữ hoa, chữ thường và số.
const GAN = /(?:mật khẩu|mat khau|pass(?:word|wd)?|pwd|\bpin|\botp)\s*(?:là|la|is|[=:])\s*(?:\S{3,}|\S*\d)|(?:token|secret|api[ _-]?key|kho[aá]|khóa|\bkey)\s*(?:là|la|is|[=:])\s*(?:\S{4,}|\S*\d)/iu
const CUM = /[A-Za-z0-9_-]{24,}/g
const ngauNhien = (s) => /[a-z]/.test(s) && /[A-Z]/.test(s) && /\d/.test(s)

const che = (dong) => (scanLine(dong).length || GAN.test(dong) ? '[dòng có khoá, đã ẩn]' : dong.replace(CUM, (c) => (ngauNhien(c) ? '[đã ẩn]' : c)))
export const hideKeys = (text) => String(text).split(/\r?\n/).map(che).join('\n')

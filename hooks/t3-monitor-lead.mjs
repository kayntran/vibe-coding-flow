// Chỉ dùng khi người dùng chọn một phiên chính trong Flow Monitor.
import { transferCoordinator } from './lib/t3-coordinators.mjs'

const [projectId, threadId, target, ...extra] = process.argv.slice(2)
const valid = id => typeof id === 'string' && /^[a-zA-Z0-9_:.%~-]{1,1024}$/.test(id)
if (!valid(projectId) || !valid(target) || (threadId !== '' && !valid(threadId)) || extra.length) process.exit(2)
try {
  const result = transferCoordinator(target, target, { expected: { projectId, threadId } })
  process.stdout.write(JSON.stringify(result))
} catch {
  process.exitCode = 1
}

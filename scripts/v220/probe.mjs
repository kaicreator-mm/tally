// Count actual test summaries. Node can otherwise report an empty file as a pass.
import {run} from 'node:test'
import {resolve} from 'node:path'
import {writeSync} from 'node:fs'
const files = process.argv.slice(2).map(name => resolve(name))
const pending = new Set(files)
const stats = {discovered:0, passed:0, failed:0, skipped:0}
let ok = false
for await (const {type,data} of run({files,timeout:60000})) {
  if (type === 'test:fail') console.error(data.name,data.details.error?.message)
  if (type !== 'test:summary') continue
  if (!data.file) { ok = data.success; continue }
  const c = data.counts
  if (c.tests && pending.delete(resolve(data.file))) {
    stats.discovered += c.tests
    stats.passed += c.passed
    stats.failed += c.failed + c.cancelled
    stats.skipped += c.skipped + c.todo
  }
}
const reason = !ok || stats.failed ? 'TEST_FAILED' : pending.size || !stats.discovered ? 'EMPTY_FILE'
  : stats.skipped || stats.passed !== stats.discovered ? 'INCOMPLETE' : 'PASS'
writeSync(3,JSON.stringify({...stats,reason}))
process.exitCode = reason === 'PASS' ? 0 : 1

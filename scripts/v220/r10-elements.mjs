// Read the contract envelope from stdin. Never evaluate descriptor strings.
import {readFileSync} from 'node:fs'
import {createHash} from 'node:crypto'
import assert from 'node:assert/strict'
import {pathToFileURL} from 'node:url'
export function auditProgress(envelope){
  assert.equal(envelope.ok,true)
  const r=envelope.result
  assert.equal(r.id,'ui.progress.mountProgress')
  assert.equal(r.use,'mount')
  assert.deepEqual(r.runtime,['browser'])
  assert.deepEqual(r.inputs,[{id:'ui.progress.mountProgress.args',revision:1}])
  assert.deepEqual(r.outputs,[{id:'progress-view',revision:1}])
  assert.deepEqual(r.signature.result.methods,['update','destroy'])
  assert.deepEqual(r.signature.result.calls.update.parameters.map(p=>p.name),['id','state'])
  assert.deepEqual(r.effects,['dom','host-callback'])
  return {descriptor:r.id,version:r.packageVersion,digest:createHash('sha256').update(JSON.stringify(r)).digest('hex')}
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)
  console.log(JSON.stringify(auditProgress(JSON.parse(readFileSync(0,'utf8')))))

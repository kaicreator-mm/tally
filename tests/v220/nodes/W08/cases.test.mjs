import test from 'node:test'
import assert from 'node:assert/strict'
import {draftKey,preview} from '../../../../apps/tally-web/src/features/v220/editor/index.ts'
const file={subject:'a',projectId:'p',versionId:'v',phase:'implementation',taskId:'D2',path:'src/a',baseTree:'a'.repeat(40),blob:'b'.repeat(40),text:'old',writable:true}
test('no cross-version draft reuse or silent rebase of a stale edit',()=>{
 assert.notEqual(draftKey(file),draftKey({...file,versionId:'new'}))
 for(const bad of [{blob:'different'},{baseTree:'new'},{writable:false},{path:'../src'},{projectId:'other'}])
  assert.throws(()=>preview(file,{...file,...bad},'new','why'))
 assert.throws(()=>preview(file,file,'bin\0','why'))
 assert.equal(preview(file,file,'new','why').expectedBlob,file.blob)
})

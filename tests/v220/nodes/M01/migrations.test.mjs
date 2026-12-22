import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {createNew,openKnown,migration} from '../../../../apps/tally-host/src/storage/index.ts'

const table=name=>migration(name,tx=>tx.run('CREATE TABLE IF NOT EXISTS '+name.replaceAll('/','_')+'(value TEXT)',[]))
const options=(directory,migrations)=>({directory,namespace:'tally',migrations})

test('ordered additive migrations open while unknown or reordered histories stay isolated',async t=>{
 const directory=mkdtempSync(join(tmpdir(),'tally-migration-sequence-'))
 t.after(()=>rmSync(directory,{recursive:true,force:true,maxRetries:50,retryDelay:50}))
 const a=table('a/1'),b=table('b/1'),x=table('x/1'),z=table('z/1')
 const created=createNew(options(join(directory,'base'),[a,b]))
 assert.equal(created.kind,'opened')
 created.store.close()
 const upgraded=openKnown(options(join(directory,'base'),[a,x,b]))
 assert.equal(upgraded.kind,'opened',JSON.stringify(upgraded))
 assert.ok(upgraded.store.snapshot().schema.includes('x/1'))
 upgraded.store.close()
 const unknown=createNew(options(join(directory,'unknown'),[a,z,b]))
 assert.equal(unknown.kind,'opened')
 unknown.store.close()
 const refused=openKnown(options(join(directory,'unknown'),[a,b]))
 assert.equal(refused.kind,'isolated')
 assert.equal(refused.reason,'UNREGISTERED_MIGRATION')
 const reordered=openKnown(options(join(directory,'base'),[b,x,a]))
 assert.equal(reordered.kind,'isolated')
 assert.equal(reordered.reason,'UNREGISTERED_MIGRATION')
})

import test from 'node:test'
import assert from 'node:assert/strict'
import {setup,attempt,a2,key} from './fixtures.mjs'
test('two requests of the same task can both have attempt number 1 and must paginate without loss',async t=>{
 const s=await setup()
 t.after(()=>s.space.remove())
 for(const a of [attempt(),a2({attemptNo:1})])await s.service.recordAttempt('id_owner',a)
 const all=await s.service.listAttempts('id_owner',key())
 assert.equal(all.data.length,2)
 const first=await s.service.listAttempts('id_owner',key(),{limit:1})
 assert.ok(first.nextCursor)
 const second=await s.service.listAttempts('id_owner',key(),{limit:1,cursor:first.nextCursor})
 assert.deepEqual([...first.data,...second.data].map(r=>r.attempt.attemptId).sort(),['att_1','att_2'])
 assert.equal(second.nextCursor,undefined)
})

test('a stream that exceeds its initial reported size cannot open as verified truncated bytes',async t=>{
 const {artifact,put}=await import('./fixtures.mjs')
 const {createAttempts}=await import('../../../../apps/tally-host/src/attempts/index.ts')
 const s=await setup()
 t.after(()=>s.space.remove())
 await s.service.recordAttempt('id_owner',attempt())
 await put(s,artifact('report_1'),'0123456789')
 const r=createAttempts({store:s.store,...s.base,objects:{...s.objects,stat:async()=>({size:8})}},{maxInlineBytes:8})
 await assert.rejects(r.openRef('id_owner','report_1'),e=>e.status===413)
})

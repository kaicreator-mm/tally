// R8.1 C12 (#780) regression tests for the two coordinator-approved acceptance fixes:
// 1) next.ts review-evidence first card for a task/check must directly locate that check's route/label
//    without hardcoding SHA or project name and without implying overall acceptance.
// 2) Shell URL -> continuity scope ref/repoId propagation (parseContinuityHashScope in client.ts,
//    registry.ts consumption) and client.next forwarding of explicit ref/repoId, preserving slow-switch guard.
import test from 'node:test'
import assert from 'node:assert/strict'

import {createContinuityNextService} from '../../../../../apps/tally-host/src/continuity/next.ts'
import {Refusal} from '../../../../../apps/tally-host/src/ports/index.ts'
import * as clientMod from '../../../../../apps/tally-web/src/features/v220/continuity/client.ts'
import {nextOkOf} from '../C08/fixtures.mjs'

const tk=(taskId,projectId='p1',versionId='v1')=>({projectId,versionId,phase:'implementation',taskId})

function snapshotWith(taskId){
  const k=tk(taskId)
  return {
    revision:3,
    anchor:{baseSha:'1'.repeat(40),headSha:'2'.repeat(40),treeSha:'3'.repeat(40),observedAt:'2026-12-25T12:00:00.000Z',bindingRevision:1,planDigest:'a'.repeat(64),revision:3},
    coverage:{status:'complete',truncated:false,invisible:[],deleted:[],drafts:[],gaps:[]},
    confirmedAt:'2026-12-25T12:00:00.000Z',
    tasks:[{taskKey:k,progress:'UNKNOWN',reconciliation:'INCOMPLETE',evidenceIds:[]}],
    activeHandoffs:[],leaseRefs:[],pendingDecisions:[],
    suggestions:[{action:'review-evidence',label:'核对任务证据与验收条件（进度不等于授权或可运行）',taskKey:{...k},href:'#/workbench'}],
    previousRevision:2,
  }
}

function makeCtx(){
  return {actor:undefined,traceId:'tr-c12-reg',request:{method:'POST',path:'/api/v1/continuity/next',origin:'http://127.0.0.1:4179',body:{}}}
}

for(const taskId of ['W02','SDK-DIGEST-CHECK-42']){
  test(`next.ts first suggestion card for ${taskId} directly locates check route/label without implying acceptance`,async()=>{
    const snap=snapshotWith(taskId)
    let lastQuery=null
    const service={
      async apply(){throw new Refusal(422,'INVALID_INPUT')},
      async state(_ctx,q){lastQuery=q;return snap},
    }
    const nextSvc=createContinuityNextService({service},{origin:'http://127.0.0.1:4179'})
    const res=await nextSvc.next(makeCtx(),{projectId:'p1',versionId:'v1',scope:{projectId:'p1',versionId:'v1',ref:'task/some-branch'},intent:{kind:'continue_next'},lang:'zh'})
    assert.equal(res.status,'ok')
    assert.ok(res.cards.length>0,'expected cards')
    const c0=res.cards[0]
    assert.equal(c0.taskKey?.taskId,taskId)
    assert.ok(String(c0.href).includes('taskId='+encodeURIComponent(taskId))||String(c0.href).includes('taskId='+taskId),'card href must target specific task route, got '+c0.href)
    assert.notEqual(c0.href,'#/workbench')
    assert.equal(c0.target?.kind,'task')
    assert.equal(c0.target?.href,c0.href)
    assert.ok(String(c0.title).includes(taskId),'card title must identify the specific check '+taskId+', got '+c0.title)
    assert.ok(String(c0.nextSuggestion?.label||'').length>0,'nextSuggestion.label non-empty')
    assert.ok(String(c0.nextSuggestion?.href||'').includes('taskId='),'nextSuggestion.href must be task-specific')
    assert.ok(res.suggestions.some(x=>x.action==='review-evidence'&&x.label===snap.suggestions[0].label&&x.taskKey?.taskId===taskId),'legacy snapshot suggestion label preserved for J10/C07 contract')
    assert.ok(String(res.suggestions[0]?.href||'').includes('taskId='),'top suggestion href must be task-specific')
    assert.ok(String(res.next[0]?.href||'').includes('taskId='),'next[0].href must be task-specific')
    // Never implies overall verification / execution authorization.
    assert.equal(c0.executable,false)
    assert.equal(c0.autoApplicable,false)
    assert.equal(c0.ready,false)
    assert.equal(res.readOnly,true)
    assert.equal(res.dispatched,false)
    assert.equal(res.executed,false)
    // Non-main ref scope passed to state query so next reads matching Snapshot scope.
    assert.equal(lastQuery?.ref,'task/some-branch')
  })
}

test('parseContinuityHashScope extracts repoId and ref safely from hash query (client.ts export)',()=>{
  const fn=clientMod.parseContinuityHashScope
  assert.equal(typeof fn,'function','client.ts must export parseContinuityHashScope')
  assert.deepEqual(fn('#/projects?projectId=p&versionId=v&repoId=repo-tally-branch&ref=task%2Ftally-i779-r8-web-element-adoption'),{repoId:'repo-tally-branch',ref:'task/tally-i779-r8-web-element-adoption'})
  assert.deepEqual(fn('#/workbench?ref=468e0ecafc231b1ffad8394626d525250949fdb8'),{ref:'468e0ecafc231b1ffad8394626d525250949fdb8'})
  assert.deepEqual(fn('#/projects'),{})
  // Unsafe values never enter scope.
  const bad=fn('#/projects?repoId=bad/repo&ref=https%3A%2F%2Fevil.example%2Fx')
  assert.deepEqual(bad,{})
  const spaceRef=fn('#/projects?ref=bad%20ref')
  assert.deepEqual(spaceRef,{})
})

test('client.next forwards explicit repoId/ref on scope and omits them when not given (default parity preserved)',async()=>{
  const bodies=[]
  const fetchLike=async(url,init)=>{
    if(url.endsWith('/session'))return {status:200,text:async()=>JSON.stringify({session:{csrfToken:'csrf-t'}})}
    const b=JSON.parse(init.body)
    bodies.push(b)
    const sc=b.scope||{}
    const base=nextOkOf({scope:{projectId:sc.projectId||'p1',versionId:sc.versionId||'v1',repoId:sc.repoId||'r1',ref:sc.ref||'main'}})
    return {status:200,text:async()=>JSON.stringify(base)}
  }
  const client=clientMod.createContinuityClient({fetchLike,csrfToken:'csrf-t'})
  await client.next({scope:{projectId:'p1',versionId:'v1',repoId:'repo-tally-branch',ref:'task/tally-i779-r8-web-element-adoption'},intent:{kind:'continue_next'}})
  assert.equal(bodies[0].scope?.ref,'task/tally-i779-r8-web-element-adoption')
  assert.equal(bodies[0].scope?.repoId,'repo-tally-branch')
  await client.next({scope:{projectId:'p1',versionId:'v1'},intent:{kind:'continue_next'}})
  assert.equal('ref' in (bodies[1].scope||{}),false,'default next scope must not inject ref when absent')
  await client.next({scope:{projectId:'p1',versionId:'v1',repoId:'r1',ref:'main'},intent:{kind:'continue_next'}})
  assert.equal('ref' in (bodies[2].scope||{}),false,'ref=main next scope must also stay {projectId,versionId} for C08 direct HTTP cardId parity')
  assert.equal('repoId' in (bodies[2].scope||{}),false)
})

test('slow-switch guard invalidates prior scope token when ref-scoped scopeKey changes (slow-switch protection non-regression)',()=>{
  const g=clientMod.createScopeRequestGuard()
  const t1=g.begin(JSON.stringify(['p1','v1','repo-tally-branch','main']))
  const t2=g.begin(JSON.stringify(['p1','v1','repo-tally-branch','task/tally-i779-r8-web-element-adoption']))
  assert.equal(g.isCurrent(t1),false)
  assert.equal(g.isCurrent(t2),true)
})

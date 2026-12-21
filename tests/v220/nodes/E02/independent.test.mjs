import test from 'node:test'
import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {writeFileSync} from 'node:fs'
import {join} from 'node:path'
import {required,passing,failed,CANDIDATE} from '../B03/fixtures.mjs'
import {openStore,scratchHere} from '../H04/fixtures.mjs'
import {sealCandidate,createVerifier,VERIFICATION,readGit} from '../../../../apps/tally-host/src/verifier/index.ts'
import {publisher} from '../../../../apps/tally-host/src/verifier/publish.ts'
const piece={task:'a',builder:'builder-1',base:'0'.repeat(40),writes:['src/app'],...CANDIDATE}
const seal=(parts=[piece])=>sealCandidate('orders-v1',parts,CANDIDATE,['src/app/x'])
async function setup(t){
 const tmp=scratchHere();t.after(tmp.remove)
 const {store,other}=await openStore(tmp.directory,VERIFICATION)
 const x={observations:passing(),independent:true,actor:'verifier-1',required:required(),candidate:seal()}
 const make=s=>createVerifier(s,()=>structuredClone(x))
 return {store,other,x,v:make(store),again:make(other)}
}
test('overlapping, stale, escaping or incompatible joint candidates never seal',()=>{
 for(const patch of [{},{base:'9'.repeat(40),writes:['doc']},{writes:['src/app/child']},{writes:['../file']}])
  assert.throws(()=>seal([piece,{...piece,task:'b',...patch}]))
 assert.equal(seal([piece,{...piece,task:'b',writes:['doc']}]).parts.length,2)
 assert.throws(()=>sealCandidate('orders-v1',[piece],CANDIDATE,['untracked']))
})
test('real git tree changes after a failed check, dirty trees are refused',t=>{
 const tmp=scratchHere();t.after(tmp.remove)
 const git=(...args)=>execFileSync('git',args,{cwd:tmp.directory,encoding:'utf8'}).trim()
 git('init','-q');const file=join(tmp.directory,'check.mjs')
 const check=code=>{
  writeFileSync(file,'process.exit('+code+')')
  git('add','check.mjs');git('-c','user.name=fixture','-c','user.email=test@example.invalid','commit','-qm','case')
  return readGit(tmp.directory,'local')
 }
 const first=check(1);assert.throws(()=>execFileSync(process.execPath,[file]))
 const next=check(0);execFileSync(process.execPath,[file])
 assert.notEqual(first.tree,next.tree);assert.notEqual(first.commit,next.commit)
 writeFileSync(file,'');assert.throws(()=>readGit(tmp.directory,'local'))
})
test('append-only reports preserve first failure and reject self-review or wrong tree',async t=>{
 const {v,again,x}=await setup(t),c=seal()
 x.observations.held[0]=failed('bad','export.snapshot',['rows','single-file'])
 assert.equal(v.verifyIndependent(c,'one').outcome,'NOT_PASSED')
 x.observations=passing()
 assert.equal(again.verifyIndependent(c,'two').outcome,'PASS')
 assert.equal(v.eligible(c),false)
 assert.deepEqual(v.history(c.series).map(r=>r.run),['one','two'])
 x.actor=piece.builder;assert.throws(()=>v.verifyIndependent(c,'self'))
 x.actor='verifier-1';x.required.candidate.tree='c'.repeat(40)
 assert.throws(()=>v.verifyIndependent(c,'wrong'))
})
test('unknown push is reconciled, review and approval remain separately bound',async t=>{
 const {v,store,other}=await setup(t),c=seal()
 v.verifyIndependent(c,'one')
 let calls=0,seen=null
 const facts={authorized:true,seal:c.digest,reviewer:'reviewer',approved:false,owner:false}
 const make=db=>publisher(db,v,()=>facts,{send:()=>{calls++;throw Error('lost')},lookup:()=>seen})
 assert.equal((await make(store).publishReviewed(c,'push')).state,'UNKNOWN')
 assert.equal((await make(other).publishReviewed(c,'push')).state,'UNKNOWN')
 assert.equal(calls,1)
 seen={seal:c.digest,action:'push',...CANDIDATE}
 assert.equal((await make(store).publishReviewed(c,'push')).state,'OBSERVED')
 assert.equal(calls,1)
 await assert.rejects(make(store).publishReviewed(c,'merge'))
 facts.seal='other';await assert.rejects(make(store).publishReviewed(c,'draft'))
})
test('a new tree must meet the full contract before a separate review and merge receipt',async t=>{
 const {x,v,store}=await setup(t),prior=seal()
 x.observations.held[0]=failed('old','export.snapshot',['rows','single-file'])
 v.verifyIndependent(prior,'fail')
 const head={...CANDIDATE,tree:'e'.repeat(40),commit:'f'.repeat(40)}
 const c=sealCandidate(prior.series,[{...piece,...head}],head,['src/app/x'])
 x.candidate=c;x.required=required({candidate:head})
 x.observations=passing()
 assert.throws(()=>v.verifyIndependent(c,'stale'))
 for(const o of x.observations.held)Object.assign(o.binding,head)
 v.verifyIndependent(c,'good')
 assert.equal(v.eligible(c),true)
 const {candidatePort,order}=await import('../../../../apps/tally-host/src/adapters/candidate/index.ts')
 const seen=[],send=async m=>seen.push(m)
 const port=candidatePort(Object.fromEntries(order.map(k=>[k,send])),async m=>({...m,approved:true,pr:5,reviewer:'independent'}))
 const facts={authorized:true,seal:c.digest,approved:true,owner:false,reviewer:'independent'}
 const pub=publisher(store,v,()=>facts,port)
 for(const a of order.slice(0,3))await pub.publishReviewed(c,a)
 await assert.rejects(pub.publishReviewed(c,'merge'))
 facts.owner=true;await pub.publishReviewed(c,'merge')
 assert.deepEqual(seen.map(x=>x.action),order)
 assert.equal(v.history(c.series)[0].outcome,'NOT_PASSED')
})
test('a different reviewer cannot spend a previous approval and in-place changes invalidate readback',async t=>{
 const {v,store}=await setup(t),c=seal()
 v.verifyIndependent(c,'review1')
 const a={authorized:true,seal:c.digest,approved:true,owner:true,reviewer:'reviewer1'}
 const calls=[]
 const p=publisher(store,v,()=>a,{send:(_,action)=>{calls.push(action)},lookup:(_,action)=>{
  if(action==='merge')a.owner=false
  return {action,seal:c.digest,...CANDIDATE,approved:true,pr:5,reviewer:a.reviewer}
 }})
 for(const action of ['push','draft','review'])await p.publishReviewed(c,action)
 a.reviewer='reviewer2'
 await assert.rejects(p.publishReviewed(c,'merge'),/REVIEW/)
 assert.deepEqual(calls,['push','draft','review'])
 a.reviewer='reviewer1'
 await assert.rejects(p.publishReviewed(c,'merge'),/APPROVAL|AUTH_CHANGED/)
 assert.equal(calls.length,4)
})
test('actor aliases cannot publish',async t=>{
 const {v,store}=await setup(t),c=seal()
 v.verifyIndependent(c,'review1')
 const a={authorized:true,seal:c.digest,approved:true,owner:true,reviewer:' BUILDER-1 '}
 const calls=[]
 const p=publisher(store,v,()=>a,{send:(_,action)=>calls.push(action),lookup:(_,action)=>({action,seal:c.digest,...CANDIDATE,approved:true,pr:5,reviewer:a.reviewer})})
 await assert.rejects(p.publishReviewed(c,'push'),/SELF/)
 assert.deepEqual(calls,[])
})

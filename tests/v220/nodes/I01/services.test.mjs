import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {createHash} from 'node:crypto'
import {registerMigrations,registerRoutes} from '../../../../apps/tally-host/src/routes/index.ts'
import {createNew} from '../../../../apps/tally-host/src/storage/index.ts'
import {browser,ORIGIN,PASSWORD} from '../H01/fixtures.mjs'

async function setup(t,services={}){
 const directory=mkdtempSync(join(tmpdir(),'tally-services-'))
 const {store}=createNew({directory,namespace:'tally',migrations:registerMigrations()})
 t.after(()=>{store.close();rmSync(directory,{recursive:true,force:true})})
 const host=registerRoutes(store,{origin:ORIGIN,...services}),client=browser(host)
 const post=(path,body)=>client.send('POST','/api/v1/'+path,body)
 const get=(path,query)=>host.handle({method:'GET',path:'/api/v1/'+path,cookie:client.cookie,query})
 const actor=(await post('session',{name:'alice',password:PASSWORD,firstRun:true})).body.session.accountId
 const p='/api/v1/projects'
 const projectId=(await client.command(p,{commandId:'p',scope:{kind:'GLOBAL'},action:'createProject',payload:{name:'Orders'}})).body.evidenceRefs[0]
 const versionId=(await client.command(p+'/'+projectId+'/versions',{commandId:'v',scope:{kind:'PROJECT',projectId,versionId:null},action:'createVersion',payload:{canonicalVersion:'2.2'}})).body.evidenceRefs[0]
 return {actor,get,post,projectId,versionId,client}
}
const reply=(scope,value)=>({scope,value})
test('profile probe is tied to login, exact settings, revision and one use, with readback',async t=>{
 let config,probes=0,saves=0,drop=false
 const profiles={
  read:scope=>reply(scope,[config]),
  probe:(scope,x)=>{probes++;return reply(scope,x.url==='https://api.deepseek.com')},
  save:(scope,x)=>{saves++;if(!drop)config={...x,revision:x.revision+1,hasKey:false,keySource:null};return reply(scope,true)}
 }
 const {projectId,post,get}=await setup(t,{profiles})
 config={projectId,kind:'LLM',alias:'local',url:'https://api.deepseek.com',model:'deepseek-flash',
  revision:1,hasKey:false,keySource:null}
 assert.deepEqual((await get('settings',{projectId})).body.items,[config])
 assert.equal((await post('check',{...config,secret:'disallowed'})).status,422)
 assert.equal((await post('check',{...config,projectId:'elsewhere'})).status,403)
 const denied=await post('check',{...config,url:'https://other.example'})
 assert.equal(denied.body.passed,false)
 const proof=(await post('check',config)).body
 assert.equal(probes,2)
 assert.equal(proof.passed,true)
 const input={...config,checkId:proof.checkId}
 assert.equal((await post('settings',{...input,model:'deepseek-v4-pro'})).status,409)
 assert.equal(saves,0)
 const checked={...config,checkId:(await post('check',config)).body.checkId}
 const replies=await Promise.all([post('settings',checked),post('settings',checked)])
 assert.deepEqual(replies.map(x=>x.status).sort(),[200,409])
 assert.equal(config.revision,2)
 assert.equal(saves,1)
 assert.equal((await post('settings',input)).status,409)
 drop=true
 assert.equal((await post('settings',{...config,checkId:null})).status,409)
 config={...config,token:'not-for-client'}
 const invalid=await get('settings',{projectId})
 assert.notEqual(invalid.status,200)
 assert.ok(!JSON.stringify(invalid.body).includes('not-for-client'))
})
test('test evidence, runtime and recovery previews cannot cross scope or confer deployment',async t=>{
 const row={caseId:'c',task:'T1',expected:'1',actual:'0',state:'failed',report:'r',candidate:'v2',qa:'qa'}
 let seen,wrong=false
 const history=[{source:'ref',actor:'qa',decision:'hold',time:'2026-12-21'}]
 const release={candidate:null,tree:'',artifact:'',report:'',target:'test',baseline:'v1',eligible:false,independent:false,
  staged:false,conflict:false,unknown:true,permit:null,effects:[]}
 const {actor,get,post,projectId,versionId}=await setup(t,{
  evidence:scope=>{seen=scope;return reply(wrong?{...scope,versionId:'other'}:scope,[row])},
  runtime:scope=>reply(scope,{runtime:{live:'v1',checks:[{id:'api',healthy:false}]},history,release}),
  inspect:(scope,op)=>reply(scope,{effects:[op],digest:'d'.repeat(64)})
 })
 const qa={projectId,versionId,phase:'testing'},ops={...qa,phase:'operations'}
 assert.equal((await get('evidence',ops)).status,422)
 assert.equal((await get('evidence',{...qa,projectId:'other'})).status,403)
 assert.equal(seen,undefined)
 assert.deepEqual((await get('evidence',qa)).body.items,[row])
 assert.deepEqual(seen,{actor,...qa})
 wrong=true
 assert.equal((await get('evidence',qa)).status,409)
 wrong=false;row.accessToken='redacted'
 assert.notEqual((await get('evidence',qa)).status,200)
 assert.deepEqual((await get('runtime',ops)).body.history,history)
 assert.equal((await get('runtime',{...ops,inspect:'switch'})).status,422)
 assert.deepEqual((await get('runtime',{...ops,inspect:'rollback'})).body.effects,['rollback'])
 assert.equal((await post('switch',{...ops,snapshot:release})).status,503)
})
test('specification decisions are distinct from task publication and bind the live selected bytes',async t=>{
 const content='orders',path='architecture/orders.md',hash=createHash('sha256').update(content).digest('hex')
 const doc={path,hash,content,review:hash,approved:true,sources:['source'],tasks:['A1'],counterexamples:[]}
 const view={scope:'Orders',revision:'1',list:[doc],selected:[path],frozen:true}
 const actions=[]
 const {get,post,projectId,versionId}=await setup(t,{
  specifications:scope=>reply(scope,view),
  decideSpec:(scope,cmd)=>{actions.push(cmd);return reply(scope,true)}
 })
 const q={projectId,versionId,phase:'architecture'}
 assert.deepEqual((await get('specifications',q)).body,view)
 const change={...q,revision:'1',action:'publish',pins:[{path,hash}]}
 const send=(overrides={})=>post('spec-action',{...change,...overrides})
 for(const input of [{pins:[]},{revision:'older'},{pins:[{path,hash:'a'.repeat(64)}]},{action:'approve'},{actor:'other'}])
  assert.notEqual((await send(input)).status,200)
 doc.approved=false
 assert.notEqual((await send()).status,200)
 assert.equal(actions.length,0)
 assert.equal((await send({action:'review'})).status,200)
 doc.approved=true
 assert.equal((await send()).status,200)
 assert.equal((await post('publish',change)).status,503)
 doc.content+='!'
 assert.notEqual((await send()).status,200)
 assert.deepEqual(actions.map(x=>x.action),['review','publish'])
})
test('session history can reach older threads without disclosing message bodies',async t=>{
 const {get,post,projectId,versionId}=await setup(t)
 for(let i=0;i<51;i++)assert.equal((await post('threads',{kind:'TASK',key:{projectId,versionId,phase:'testing',taskId:'T'+i}})).status,200)
 const first=(await get('thread-index',{})).body
 assert.equal(first.items.length,50)
 assert.ok(first.after)
 const next=(await get('thread-index',{updated:String(first.after.updated),id:first.after.id})).body
 assert.equal(next.after,null)
 const all=[...first.items,...next.items]
 assert.equal(new Set(all.map(x=>x.id)).size,51)
 assert.ok(all.every(x=>!('messages' in x)))
 assert.equal((await get('thread-index',{updated:'NaN'})).status,422)
})
test('a host offering just one workflow still returns scoped facts in the other stages',async t=>{
 let calls=0
 const {projectId,versionId,get,post}=await setup(t,{workflows:()=>{calls++;return null}})
 const scope={projectId,versionId,phase:'operations'}
 assert.equal((await get('stage',{...scope,phase:'not-a-phase'})).status,422)
 assert.equal(calls,0)
 assert.equal((await get('stage',scope)).body.reason,'NO_PLANNER')
 assert.equal((await post('plan',scope)).status,503)
})
test('a probe from another login of the same account cannot authorize a save',async t=>{
 let saved=0,config
 const {projectId,post}=await setup(t,{profiles:{
  read:scope=>reply(scope,[config]),probe:scope=>reply(scope,true),save:scope=>{saved++;return reply(scope,true)}
 }})
 config={projectId,kind:'Agent',address:'agent.example',alias:'agent',port:443,credential:'device',revision:1,policy:'PIN'}
 const proof=await post('check',config)
 assert.equal(proof.body.passed,true)
 assert.equal((await post('session',{name:'alice',password:PASSWORD})).status,200)
 assert.equal((await post('settings',{...config,checkId:proof.body.checkId})).status,409)
 assert.equal(saved,0)
})

test('DAG patch uses only the trusted proposal for the exact revision and conversation interval',async t=>{
 let count=0,stale=true
 const policy=()=>({revision:7,allowedFields:[],deleted:false,graphExists:true,blocked:false,frozen:false})
 const {post,projectId,versionId}=await setup(t,{policy,proposePatch:(s,w)=>{
  count++
  const {kind,...scope}=s.target
  assert.equal(w.intervalDigest,s.intervalDigest)
  assert.equal(s.revision,7)
  return {revision:7,intervalDigest:stale?'bad':w.intervalDigest,patch:{op:'remove',key:{...scope,taskId:'D2'}}}
 }})
 const thread=(await post('threads',{kind:'DAG',projectId,versionId,phase:'implementation'})).body
 const path='threads/'+thread.id
 const msg=(await post(path+'/messages',{after:0,message:{schemaVersion:1,clientMessageId:'user',event:{kind:'text',text:'revise'}}})).body
 assert.equal(msg.messages[0].clientMessageId,'user')
 const cmd={commandId:'r5',expectedRevision:msg.revision,expectedCheckpoint:0,throughSeq:msg.last,formPatch:{},targetRevision:7}
 assert.equal((await post(path+'/complete',cmd)).status,409)
 stale=false
 const r=await post(path+'/complete',cmd)
 assert.equal(r.status,200)
 assert.equal(r.body.rounds.length,1)
 assert.equal(r.body.rounds[0].reason,'REQUESTED')
 assert.deepEqual((await post(path+'/complete',cmd)).body,r.body)
 assert.equal(count,2)
})

test('date filter honors the supplied browser zone and rejects an unknown one',async t=>{
 const {get}=await setup(t)
 assert.equal((await get('tasks',{from:'2026-12-22',timeZone:'Asia/Yangon'})).status,200)
 assert.equal((await get('tasks',{from:'2026-12-22',timeZone:'bad/zone'})).status,422)
})

test('a current graph proposal and its consumed request commit together, resetting approval',async t=>{
 const {scenario}=await import('../H06/fixture.mjs')
 const {createConversations}=await import('../../../../apps/tally-host/src/conversations/index.ts')
 const {bindWorkflow}=await import('../../../../apps/tally-host/src/routes/workflow.ts')
 const directory=mkdtempSync(join(tmpdir(),'tally-stage-'))
 const {store}=createNew({directory,namespace:'tally',migrations:registerMigrations()})
 t.after(()=>{store.close();rmSync(directory,{recursive:true,force:true})})
 const s=scenario(store,{})
 s.design('Product');s.design('L2');s.freeze()
 s.facts.actor='author'
 const {actor,projectId,versionId,phase}=s.facts
 const w=bindWorkflow(store,null,{actor,projectId,versionId,phase},{planner:[()=>s.facts,()=>s.source,{}],rules:()=>({exit:'A02'})})
 const chat=createConversations(store,{now:()=>100,access:()=>({allowedFields:[],revision:1,graphExists:true})})
 const thread=chat.getOrCreate(actor,{kind:'DAG',projectId,versionId,phase})
 chat.append(actor,thread.id,0,{schemaVersion:1,clientMessageId:'edit',event:{kind:'text',text:'rewrite goal'}})
 const cp=chat.completeWithPatch(actor,thread.id,{commandId:'revise',expectedRevision:1,expectedCheckpoint:0,throughSeq:1,formPatch:{},targetRevision:1},
  ()=>({op:'reviseGoal',key:s.graph.nodes[0].key,goal:'new goal'}))
 const initial=w.patch(w.planner.read())
 chat.append(actor,thread.id,1,{schemaVersion:1,clientMessageId:'edit2',event:{kind:'text',text:'amend'}})
 const revisedRequest=chat.completeWithPatch(actor,thread.id,{commandId:'amend',expectedRevision:3,expectedCheckpoint:1,throughSeq:2,formPatch:{},targetRevision:1},
  ()=>({op:'reviseGoal',key:s.graph.nodes[0].key,goal:'amended goal'}))
 const proposal=w.patch(w.planner.read())
 assert.ok(proposal.diff.changes.includes('SUPERSEDED '+cp.request.requestId))
 assert.throws(()=>proposal.apply(initial.diff.digest))
 assert.throws(()=>proposal.apply('forged'))
 assert.equal(w.planner.read().frozen,true)
 const revised=proposal.apply(proposal.diff.digest)
 assert.equal(revised.graph.revision,2)
 assert.equal(revised.graph.nodes[0].goal,'amended goal')
 assert.equal(revised.review,null)
 assert.equal(revised.approval,null)
 assert.equal(revised.frozen,false)
 assert.equal(w.patch(revised),null)
 assert.throws(()=>proposal.apply(proposal.diff.digest))
 const row=store.select('SELECT body FROM dispatch_requests WHERE id=?',[cp.request.requestId],1)[0]
 assert.equal(JSON.parse(row.body).state,'SUPERSEDED')
 assert.equal(JSON.parse(row.body).reason,revisedRequest.request.requestId)
 const current=store.select('SELECT body FROM dispatch_requests WHERE id=?',[revisedRequest.request.requestId],1)[0]
 assert.equal(JSON.parse(current.body).state,'REVISED')
})

test('QA requests and design comments are scoped, reasoned requests against the exact evidence',async t=>{
 const row={caseId:'case',task:'D2',expected:'A',actual:'B',state:'FAIL',report:'rep',candidate:'tree',qa:'waiting'}
 const hash=createHash('sha256').update('content').digest('hex')
 const file={path:'spec.md',hash,content:'content',approved:false,review:null,sources:['input'],tasks:['D2'],counterexamples:[]}
 const calls=[]
 const write=(scope,cmd,token)=>{calls.push([scope.phase,cmd.action,cmd.reason,token.id]);return reply(scope,true)}
 const {projectId,versionId,post}=await setup(t,{evidence:s=>reply(s,[row]),decideEvidence:write,decideSpec:write,
  specifications:s=>reply(s,{scope:'Orders',revision:'1',selected:['spec.md'],list:[file],frozen:false})})
 const qa={projectId,versionId,phase:'testing',row,action:'return',reason:'reproduce B'}
 assert.equal((await post('qa-action',{...qa,row:{...row,candidate:'other'}})).status,409)
 assert.equal((await post('qa-action',{...qa,action:'accept'})).status,422)
 assert.equal((await post('qa-action',qa)).status,200)
 const spec={projectId,versionId,phase:'architecture',action:'comment',revision:'1',pins:[{path:file.path,hash}],reason:'input needed'}
 assert.equal((await post('spec-action',{...spec,action:'freeze'})).status,409)
 assert.equal((await post('spec-action',spec)).status,200)
 assert.deepEqual(calls.map(x=>x.slice(0,3)),[['testing','return','reproduce B'],['architecture','comment','input needed']])
 assert.equal(new Set(calls.map(x=>x[3])).size,2)
})

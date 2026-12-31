// Production Web and Host on loopback. Only external services are fixtures.
// --live uses the Host's DeepSeek client for synthetic handoffs, never a real repository.
import assert from 'node:assert/strict'
import {once} from 'node:events'
import {spawn} from 'node:child_process'
import {randomUUID} from 'node:crypto'
import {resolve} from 'node:path'
import {fileURLToPath} from 'node:url'
import {registerRoutes,withCutover,serveWeb} from '../../../../apps/tally-host/src/routes/index.ts'
import {CUTOVER,initialize,writer} from '../../../../apps/tally-host/src/cutover/index.ts'
import {freePort,openTempStore,seedRegistry,seedProject,seedGitHubFake,GH_H1,REPO,taskKey,hex64} from '../R81/C06/fixtures.mjs'

assert(process.argv.slice(2).every(x=>['--live','--software'].includes(x)),'Unsupported test option')
const software=process.argv.includes('--software')
const live=process.argv.includes('--live')
assert(!(live&&software),'Live testing is limited to synthetic handoff text')
if(live&&!process.env.DEEPSEEK_API_KEY)throw Error('BLOCKED_DEEPSEEK_API_KEY_REQUIRED')
const cleanup=[]
const t={after:f=>cleanup.unshift(f)}
const model=live?(process.env.TALLY_TEST_MODEL||'deepseek-flash'):'deepseek-flash'
const port=await freePort(),origin='http://127.0.0.1:'+port
const {store}=openTempStore(t,{migrations:withCutover(CUTOVER)})
try{
 const generation=initialize(store,'c'.repeat(64))
 const scope={projectId:'p1',versionId:'v1',repoId:'r1',ref:'main'}
 const external=seedGitHubFake()
 const provider=live?{}:{directEnv:{DEEPSEEK_API_KEY:'fixture-only-key'},directFetch:async(url,init)=>{
  if(url.endsWith('/models'))return Response.json({object:'list',data:[{id:model,object:'model',owned_by:'deepseek'}]})
  assert(url.endsWith('/chat/completions'))
  const complete=init.body.includes(GH_H1)
  const analysis={project:'p1',version:'v1',repository:REPO,ref:'main',head:complete?GH_H1:'',tasks:['T1'],
   done:'Design',progress:'Ready',remaining:'Implement',questions:complete?[]:['Missing SHA']}
  if(software){
   const req=JSON.parse(JSON.parse(init.body).messages[0].content)
   const coverage=req.engineering.node.criteria
   const task=req.engineering.node.key.taskId
   const checks=coverage.map(id=>({id,...Object.fromEntries(req.schema.fields.slice(1).map(f=>[f,'evidence '+f]))}))
   return Response.json({id:'cmp-123',object:'chat.completion',created:1766500000,model,choices:[{index:0,
    message:{role:'assistant',content:JSON.stringify({coverage,checks,risks:[],questions:[],deliverable:'trial '+task,passed:true})},
    finish_reason:'stop'}]})
  }
  return Response.json({id:'cmp-123',object:'chat.completion',created:1766500000,model,
   choices:[{index:0,message:{role:'assistant',content:JSON.stringify(analysis)},finish_reason:'stop'}]})
 }}
 const verification=async({task,candidate})=>({candidate,task,run:randomUUID(),summary:'fixture check',passed:true,failed:[],reproduction:'fixture only'})
 const host=registerRoutes(writer(store,generation),{origin,githubTransport:external.transport,...provider,
  ...(software?{projectMode:true,verifyEngineering:verification}:{})})
 const server=serveWeb(host,resolve('apps/tally-web/dist'))
 server.listen(port,'127.0.0.1')
 await once(server,'listening')
 cleanup.unshift(()=>{server.closeAllConnections();server.close()})
 const password=randomUUID()
 const headers={origin,'content-type':'application/json'}
 async function post(path,data){
  const r=await fetch(origin+'/api/v1/'+path,{method:'POST',headers,body:JSON.stringify(data)})
  const body=await r.json()
  assert(r.ok,path+' '+r.status+' '+body.error?.code)
  if(path==='session'){
   headers.cookie=r.headers.get('set-cookie').split(';')[0]
   headers['x-csrf-token']=body.session.csrfToken
  }
  return body
 }
 const owner=(await post('session',{name:'owner',password,firstRun:true})).session.accountId
 const cfg={projectId:'@services',kind:'LLM',alias:'deepseek',url:'https://api.deepseek.com',model,revision:0}
 const probe=await post('shared/check',cfg)
 assert(probe.passed,'BLOCKED_MODEL_PROBE')
 await post('shared/services',{...cfg,checkId:probe.checkId})
 seedRegistry(store)
 seedProject(store,{owner})
 if(software){
  if(process.env.TALLY_R106_PIN==='1'){
   const target={projectId:'p1',versionId:'v1'}
   const type='software.development'
   const response=await fetch(origin+'/api/v1/engineering?'+new URLSearchParams({...target,previewType:type}),{headers})
   assert.equal(response.status,200)
   const plan=await response.json()
   assert.deepEqual(plan.nodes.map(n=>n.id),['PRD','ARCH','D1','IT','Q1','Q2','Q3','QA'])
   await post('engineering',{...target,action:'pin',revision:plan.revision,type,facets:[],digest:plan.digest,confirm:true})
  }
  const {scryptHasher}=await import('../../../../apps/tally-host/src/session/index.ts')
  assert.equal(store.transact(store.snapshot().revision,tx=>{
   tx.run('INSERT INTO accounts VALUES (?,?,?,?,?,?)',['reviewer','reviewer',scryptHasher().hash(password),'[]',0,new Date().toISOString()])
   tx.run('INSERT INTO grants VALUES (?,?,?)',['p1','reviewer','write'])
  }).kind,'applied')
 }else{
  const a={schemaVersion:1,attemptId:'att-chat',requestId:'req-chat',attemptNo:1,claim:'clm-chat',
   target:{kind:'TASK',key:taskKey()},executor:{mode:'ci',adapterId:'local-ci',capabilities:['unit'],writeSet:['src/a.ts']},
   profileId:'prof-chat',profileRevision:1,policyRevision:1,inputDigest:hex64('chat'),workspace:'ws-chat',
   startedAt:'2026-12-25T11:00:00.000Z',endedAt:'2026-12-25T11:05:00.000Z',exitCode:1,outputs:[]}
  assert.equal(store.transact(store.snapshot().revision,tx=>tx.run(
   'INSERT INTO attempts(attempt_id,request_id,attempt_no,subject,project_id,version_id,phase,task_id,finished,record,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)',
   [a.attemptId,a.requestId,1,owner,'p1','v1','implementation','T1',1,JSON.stringify(a),a.startedAt])).kind,'applied')
  const prev=await post('continuity/preview',{...scope,revision:0,sources:[{kind:'githubRef',repository:REPO,ref:'main'}]})
  await post('continuity/apply',{...scope,previewId:prev.previewId,sourceDigest:prev.sourceDigest,expectedRevision:prev.expectedRevision,requestId:'apply-chat',decisions:[]})
 }
 const child=spawn(process.env.R91_PYTHON||(process.platform==='win32'?'python':'python3'),[fileURLToPath(new URL(software?(process.env.TALLY_R105_GENERAL==='1'?'../R10/general-ui.py':'software-ui.py'):'chat.py',import.meta.url)),origin,GH_H1],
  {env:Object.fromEntries(Object.entries(process.env).filter(([k])=>k.toUpperCase()!=='DEEPSEEK_API_KEY')),stdio:['pipe','inherit','inherit']})
 child.stdin.end(password)
 assert.equal((await once(child,'exit'))[0],0)
 if(software&&process.env.TALLY_R105_GENERAL!=='1'){
  const ids=['PRD','ARCH','D1','IT','Q1','Q2','Q3','QA']
  const keys=store.select('SELECT body FROM dispatch_requests',[],100)
   .map(r=>JSON.parse(r.body).target?.key).filter(k=>k?.projectId==='p1'&&ids.includes(k.taskId))
  assert.equal(keys.length,8)
  assert.equal(new Set(keys.map(k=>JSON.stringify(k))).size,8)
  assert.deepEqual(keys.map(k=>k.taskId).sort(),[...ids].sort())
  assert.equal(keys.find(k=>k.taskId==='IT').phase,'implementation')
 }
 if(!software){
  const records=store.select('SELECT record FROM handoff_dialog ORDER BY rev',[],4).map(r=>JSON.parse(r.record))
  assert.deepEqual(records.map(r=>[r.revision,r.confirmed]),[[1,false],[2,false],[3,true]])
  assert(records[0].evidence.issues.length>0)
  assert.deepEqual(records[2].evidence.issues,[])
  assert.deepEqual(records[2].evidence.keys,[taskKey()])
  console.log('R91_CHAT_PASS',live?'LIVE_MODEL':'FIXTURE_MODEL','FIXTURE_GITHUB')
 }
}finally{for(const f of cleanup)f()}

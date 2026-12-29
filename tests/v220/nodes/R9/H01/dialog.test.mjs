import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {registerMigrations,registerRoutes} from '../../../../../apps/tally-host/src/routes/index.ts'
import {createNew} from '../../../../../apps/tally-host/src/storage/index.ts'
import {browser,ORIGIN,PASSWORD} from '../../H01/fixtures.mjs'

function setup(t,services={}){
 const directory=mkdtempSync(join(tmpdir(),'tally-cli-status-'))
 const {store}=createNew({directory,namespace:'tally',migrations:registerMigrations()})
 t.after(()=>{store.close();rmSync(directory,{recursive:true,force:true,maxRetries:50,retryDelay:50})})
 const host=registerRoutes(store,{origin:ORIGIN,...services}),client=browser(host)
 return {host,client,store}
}
import {dialog,blockers} from '../../../../../apps/tally-host/src/continuity/handoff/dialog.ts'
import {instances} from '../../../../../apps/tally-host/src/integrations/agent-discovery/index.ts'
const scope={projectId:'project',versionId:'v9'},head='a'.repeat(40)
const input={scope,id:'dialog',requestId:'one',expected:0,prompt:'project v9 org/repo feature '+head+' T01'}
const candidate={project:'project',version:'v9',repository:'org/repo',ref:'feature',head,tasks:['T01'],done:'x',progress:'y',remaining:'z',questions:[]}
function fixture(t){
 const {store}=setup(t)
 return {store,actor:'user',authorize:async()=>{},analyze:async()=>JSON.stringify(candidate),
 verify:async()=>({basis:'first',issues:[],keys:[{...scope,phase:'implementation',taskId:'T01'}]})}
}
test('clarify, replace, reverify on confirm, replay without a second receipt',async t=>{
 const ports=fixture(t)
 const first=await dialog(ports,{...input,prompt:'incomplete'})
 assert.equal(first.evidence.issues.length,1)
 const confirm={scope,id:'dialog',expected:1,requestId:'confirm',confirm:true}
 await assert.rejects(dialog(ports,confirm),/CONFLICT/)
 const r=await dialog(ports,{...input,expected:1,requestId:'two'})
 assert.equal(r.evidence.issues.length,0)
 confirm.expected=2
 await assert.rejects(dialog({...ports,verify:async()=>({...await ports.verify(),basis:'moved'})},confirm),/CONFLICT/)
 const result=await dialog(ports,confirm)
 assert.equal(result.confirmed,true)
 assert.equal(result.revision,3)
 assert.deepEqual(await dialog(ports,confirm),result)
 await assert.rejects(dialog(ports,{...input,expected:3}),/CONFLICT/)
})
test('duplicate model fields, changed scope and revoked access fail closed',async t=>{
 const ports=fixture(t)
 await assert.rejects(dialog({...ports,analyze:async()=>'{"project":"other",'+JSON.stringify(candidate).slice(1)},input),/DUPLICATE_FIELD/)
 await dialog(ports,input)
 await assert.rejects(dialog(ports,{...input,requestId:'two',expected:1,scope:{...scope,versionId:'v8'}}),/CONFLICT/)
 await assert.rejects(dialog({...ports,authorize:async()=>{throw Error('DENIED')}},input),/DENIED/)
})
test('agent processes deduplicate child workers and omit arguments',()=>{
 const rows=['Codex.exe','codex','ZCODE','node'].map((name,i)=>({name,pid:i+1,parent:i,start:'now',args:'secret'}))
 assert.deepEqual(instances(rows).map(x=>x.agent),['codex','zcode'])
 assert.ok(!JSON.stringify(instances(rows)).includes('secret'))
})
test('service and process reads require sign-in',async t=>{
 const {host,client}=setup(t)
 for(const path of ['shared/services','agent-instances','shared/repositories']){
  assert.equal((await host.handle({method:'GET',path:'/api/v1/'+path})).status,401)
 }
 await client.send('POST','/api/v1/session',{name:'alice',password:PASSWORD,firstRun:true})
 for(const path of ['shared/services','agent-instances']){
  assert.equal((await host.handle({method:'GET',path:'/api/v1/'+path,cookie:client.cookie})).status,200)
 }
})

import {seedRegistry,seedProject} from '../../R81/C06/fixtures.mjs'
test('owner configures one model before projects exist, then two projects use it through Host dialog',async t=>{
 const calls=[],key='sk-test-1234567890abcdef'
 const {store,client}=setup(t,{directEnv:{},directFetch:async(url,init)=>{
  calls.push({url,auth:init.headers.authorization})
  if(url.endsWith('/models'))return Response.json({object:'list',data:[{id:'deepseek-flash',object:'model',owned_by:'deepseek'}]})
  const project=init.body.includes('alpha')?'alpha':'beta'
  return Response.json({id:'cmp-123',object:'chat.completion',created:1766500000,model:'deepseek-flash',
   choices:[{index:0,message:{role:'assistant',content:JSON.stringify({...candidate,project,questions:['Confirm evidence']})},finish_reason:'stop'}]})
 },githubTransport:async path=>({status:200,body:JSON.stringify(path==='/user'?{login:'admin'}:[{full_name:'org/one'},{full_name:'org/two'}])})})
 const post=(name,data)=>client.send('POST','/api/v1/'+name,data)
 const owner=(await post('session',{name:'alice',password:PASSWORD,firstRun:true})).body.session.accountId
 const config={projectId:'@services',kind:'LLM',alias:'deepseek',url:'https://api.deepseek.com',model:'deepseek-flash',revision:0,key}
 const probe=await post('shared/check',config)
 assert.equal(probe.body.passed,true,JSON.stringify(probe.body))
 const save=await post('shared/services',{...config,checkId:probe.body.checkId})
 assert.equal(save.status,200,JSON.stringify(save.body))
 assert.equal(JSON.stringify(save.body).includes(key),false)
 const repos=await client.send('GET','/api/v1/shared/repositories')
 assert.deepEqual(repos.body.repositories,['org/one','org/two'])
 seedRegistry(store,{repoName:'org/repo'})
 for(const projectId of ['alpha','beta']){
  const versionId='v-'+projectId
  seedProject(store,{projectId,versionId,owner})
  const data={projectId,versionId,id:projectId,requestId:'one',expected:0,prompt:projectId+' v9 org/repo feature '+head+' T01'}
  const result=await post('handoff/dialog',data)
  assert.equal(result.status,200,JSON.stringify(result.body))
  assert.equal(result.body.analysis.project,projectId)
  assert.ok(result.body.evidence.issues.includes('Confirm evidence'))
  const {prompt,...rest}=data
  assert.equal((await post('handoff/dialog',{...rest,requestId:'two',expected:1,confirm:true})).status,409)
 }
 assert.equal(calls.filter(x=>x.url.endsWith('/chat/completions')).length,2)
 assert.ok(calls.every(x=>x.auth==='Bearer '+key))
})

test('handoff checks exact dependency keys, held claims, unfinished attempts and unavailable reads',()=>{
 const taskKey={...scope,phase:'implementation',taskId:'T01'},other={...taskKey,projectId:'other'}
 const dep={...taskKey,taskId:'T00'}
 const fact={taskKey:dep,progress:'VERIFIED',reconciliation:'CURRENT'}
 const free={leaseStateKnown:true,gaps:[],leases:[],runs:[]}
 const check=(facts,tasks=[fact])=>blockers(taskKey,[dep],tasks,{...free,...facts})
 assert.deepEqual(check({leases:[{taskKey:other}],runs:[{taskKey:other}]}),[])
 assert.equal(check({leases:[{taskKey}],runs:[{taskKey}]}).length,2)
 assert.equal(check({leaseStateKnown:false}).length,1)
 assert.equal(check({gaps:['ATTEMPTS_READ_UNAVAILABLE']}).length,1)
 assert.equal(check({},[{...fact,reconciliation:'STALE'}]).length,1)
 assert.equal(check({},[{...fact,taskKey:{...dep,phase:'testing'}}]).length,1)
})

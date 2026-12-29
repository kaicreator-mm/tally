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
import {dialog} from '../../../../../apps/tally-host/src/continuity/handoff/dialog.ts'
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

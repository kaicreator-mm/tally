import {scryptHasher} from '../../../../apps/tally-host/src/session/index.ts'
import {locked,valid} from '../../../../apps/tally-host/src/domains/state.ts'
import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {registerMigrations,registerRoutes} from '../../../../apps/tally-host/src/routes/index.ts'
import {createNew,openKnown} from '../../../../apps/tally-host/src/storage/index.ts'
import {businessDigest,waiting} from '../../../../apps/tally-host/src/routes/engineering.ts'
import {browser,ORIGIN,PASSWORD} from '../H01/fixtures.mjs'
const base='/api/v1/'
test('General project checkpoints, invalidation, review and delivery',async t=>{
 const directory=mkdtempSync(join(tmpdir(),'r91-'))
 let {store}=createNew({directory,namespace:'tally',migrations:registerMigrations()})
 t.after(()=>{store.close();rmSync(directory,{recursive:true,force:true})})
 const host=registerRoutes(store,{origin:ORIGIN}),client=browser(host)
 const check=(r,status=200)=>{assert.equal(r.status,status,JSON.stringify(r.body));return r.body}
 check(await client.send('POST',base+'session',{name:'owner',password:PASSWORD,firstRun:true}))
 async function make(name){
  const projectId=check(await client.command(base+'projects',{commandId:'create-'+name,action:'createProject',scope:{kind:'GLOBAL'},payload:{name}}),202).evidenceRefs[0]
  const versionId=check(await client.command(base+'projects/'+projectId+'/versions',{commandId:'version-'+name,action:'createVersion',scope:{kind:'PROJECT',projectId,versionId:null},payload:{canonicalVersion:'v1'}}),202).evidenceRefs[0]
  return {projectId,versionId}
 }
 const a=await make('General'),s={project:a.projectId,version:a.versionId}
 const read=async s=>check(await host.handle({method:'GET',path:base+'engineering',query:s,cookie:client.cookie,origin:ORIGIN}))
 const post=async(s,action,args,status)=>check(await client.send('POST',base+'engineering',{...s,revision:(await read(s)).revision,action,...args}),status)
 const reviewer=browser(host)
 const hash=scryptHasher().hash(PASSWORD)
 const seeded=store.transact(store.snapshot().revision,tx=>{
  tx.run('INSERT INTO accounts VALUES(?,?,?,?,?,?)',['reviewer','reviewer',hash,'[]',0,new Date().toISOString()])
  tx.run('INSERT INTO grants VALUES(?,?,?)',[s.project,'reviewer','write'])
 })
 assert.equal(seeded.kind,'applied')
 check(await reviewer.send('POST',base+'session',{name:'reviewer',password:PASSWORD}))
 const type='engineering.general'
 const plan=await read({...a,previewType:type})
 assert.equal(plan.nodes.length,12)
 assert.deepEqual(plan.locks.map(x=>x.id),['engineering'])
 await post(a,'pin',{type,digest:plan.digest,facets:[],confirm:true})
 const record=async(step,status=200,who=client,note='choice A\nchoice B')=>check(await who.send('POST',base+'engineering',{
  ...a,revision:(await read(a)).revision,action:'recordStep',digest:plan.digest,step,note,evidence:'artifact#123'
 }),status)
 const report={task:'report',body:'conclusions',label:'report1'}
 await post(a,'produce',report,409)
 await record('verify',422)
 for(const {id} of plan.nodes){
  if(id==='options')await record(id,422,client,'same\nsame')
  if(id==='verify')await record(id,403)
  await record(id,200,id==='verify'?reviewer:client)
 }
 const candidate=await post(a,'produce',report)
 const output=(await read(a)).outputs[0]
 assert.equal(JSON.parse(output.body).journal.verify.actor,'reviewer')
 await record('options',200,client,'third\nfourth')
 const state=(await read(a)).workflow
 assert.ok(state.find(x=>x.id==='feasibility').entry)
 assert.equal(state.find(x=>x.id==='verify').entry,null)
 await post(a,'accept',{id:candidate.id,sha:output.sha,reason:'stale'},409)
 for(const node of state.filter(n=>!n.entry))await record(node.id,200,node.id==='verify'?reviewer:client)
 for(const task of ['report','milestone']){
  const created=await post(a,'produce',{...report,task,label:task+'2'})
  const row=(await read(a)).outputs.find(o=>o.id===created.id)
  await post(a,'accept',{id:row.id,sha:row.sha,reason:'reviewed'})
 }
 store.close()
 ;({store}=openKnown({directory,namespace:'tally',migrations:registerMigrations()}))
 assert.equal(locked(store,s).planDigest,plan.digest)
 assert.equal(store.select('SELECT journal FROM general_history ORDER BY revision DESC LIMIT 1',[],1).length,1)
})
import {readFileSync} from 'node:fs'
import {resolve,registry} from '../../../../apps/tally-host/src/domains/catalog.ts'
import {upstream} from '../../../../packages/tally-software-business/src/extension.ts'
test('software pins retain phases, graph, stable QA joins and replay of R10.4',()=>{
 const old=JSON.parse(readFileSync(new URL('legacy-plan.json',import.meta.url)))
 assert.equal(valid(old),true)
 const current=resolve(registry,'software.development',[],'legacy')
 const graph=p=>p.nodes.filter(n=>n.skill.startsWith('software.')).map(({id,phase,parents})=>[id,phase,parents])
 assert.equal(graph(old).find(n=>n[0]==='IT')[1],'testing')
 assert.deepEqual(graph(current),graph(old).map(([id,phase,parents])=>[id,id==='IT'?'implementation':phase,parents]))
 assert.deepEqual(upstream('Q3'),['PRD','ARCH','D1','IT','Q1'])
 assert.deepEqual(upstream('QA'),['PRD','ARCH','D1','IT','Q1','Q2','Q3'])
 assert.equal(current.knowledge.length,8)
 assert.equal(valid(current),true)
 assert.equal(valid({...old,type:'engineering.general'}),false)
 assert.equal(resolve(registry,'data.dataset',[],'empty').knowledge.some(c=>c.key.startsWith('software.')),false)
})

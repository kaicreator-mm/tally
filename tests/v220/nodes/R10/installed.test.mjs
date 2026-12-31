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
test('Host preview, confirmation, conflict, real FIT worker, reviewed knowledge and persistence',async t=>{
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
 const a=await make('Dataset'),b=await make('Model')
 const read=async s=>check(await host.handle({method:'GET',path:base+'engineering',query:s,cookie:client.cookie,origin:ORIGIN}))
 const post=async(s,action,args,status)=>check(await client.send('POST',base+'engineering',{...s,revision:(await read(s)).revision,action,...args}),status)
 const s={project:a.projectId,version:a.versionId}
 const preview=()=>read({...a,previewType:'data.dataset'})
 const proposal=await preview()
 assert.deepEqual((await read(a)).domains,['engineering','software'])
 assert.equal(proposal.revision,0)
 const pin={type:'data.dataset',facets:[],digest:proposal.digest,confirm:true}
 await post(a,'pin',{...pin,digest:'stale'},409)
 const save=()=>client.send('POST',base+'engineering',{...a,revision:0,action:'pin',...pin})
 assert.deepEqual((await Promise.all([save(),save()])).map(r=>r.status).sort(),[200,409])
 assert.equal((await read(a)).extension.plan.digest,pin.digest)
 assert.equal((await read({...a,knowledge:'data.D'})).status,'TRUNCATED')
 await post(a,'configure',{domains:['engineering']},409)
 const sample={id:'1',role:'FIT',group:'a',origin:'local',source:'你好',target:'မင်္ဂလာပါ',direction:'zh-my'}
 await post(a,'produce',{task:'screen-fit',label:'invalid',body:'bad input'},409)
 await post(a,'produce',{task:'screen-fit',label:'legacy',body:JSON.stringify(sample)},409)
 const source={kind:'local',locator:'fixture',license:'CC0',purpose:'FIT',revision:'1'}
 const held={...sample,id:'held',source:'private',role:'INDEPENDENT_EVAL'}
 await post(a,'produce',{task:'screen-fit',label:'blocked',body:JSON.stringify({source,rows:[sample],protected:[held]})})
 const blocked=(await read(a)).outputs[0]
 assert.equal(blocked.kind,'report')
 assert.ok(!JSON.stringify(blocked).includes('private'))
 assert.ok(JSON.parse(blocked.body).freezeBlocked)
 await post(a,'produce',{task:'screen-fit',label:'fit1',body:JSON.stringify({source,rows:[sample],protected:[]})})
 const row=(await read(a)).outputs[0]
 assert.equal(row.kind,'dataset')
 await post(a,'accept',{id:row.id,sha:row.sha,reason:'fixture'})
 assert.equal(store.select('SELECT state FROM domain_attempts ORDER BY rowid DESC LIMIT 1',[],1)[0].state,'complete')
 const lesson=await post(a,'lesson',{domain:'data',note:'unicode မြန်မာ',limit:'fixture only'})
 await post(a,'reviewLesson',{id:lesson.id},403)
 assert.equal((await preview()).digest,pin.digest)
 const reviewer=browser(host)
 const hash=scryptHasher().hash(PASSWORD)
 const seeded=store.transact(store.snapshot().revision,tx=>{
  tx.run('INSERT INTO accounts VALUES(?,?,?,?,?,?)',['reviewer','reviewer',hash,'[]',0,new Date().toISOString()])
  tx.run('INSERT INTO grants VALUES(?,?,?)',[s.project,'reviewer','write'])
 })
 assert.equal(seeded.kind,'applied')
 check(await reviewer.send('POST',base+'session',{name:'reviewer',password:PASSWORD}))
 check(await reviewer.send('POST',base+'engineering',{...a,action:'reviewLesson',id:lesson.id,revision:(await read(a)).revision}))
 assert.notEqual((await preview()).digest,pin.digest)
 assert.equal((await read(a)).extension.plan.digest,pin.digest)
 await post(b,'configure',{domains:['engineering','model']})
 await post(b,'link',{source:s.project,sourceVersion:s.version,id:row.id,kind:'dataset',task:'recipe'})
 const model=await read({...b,previewType:'model.finetune'})
 assert.deepEqual(model.missing,['training'])
 await post(b,'pin',{...pin,type:'model.finetune',digest:model.digest})
 await post(b,'produce',{task:'recipe',label:'recipe',body:'{}'},409)
 await post(b,'unpin',{digest:model.digest,confirm:true})
 assert.equal((await read(b)).extension.plan,null)
 const {items:history}=await read({...b,history:'plans'})
 assert.equal(history[0].digest,null)
 await post(b,'restorePlan',{digest:model.digest,confirm:true,targetRevision:history[1].revision})
 assert.equal((await read(b)).extension.plan.digest,model.digest)
 const operation=JSON.stringify({target:{kind:'TASK',key:a},state:'UNKNOWN'})
 store.transact(store.snapshot().revision,tx=>tx.run('INSERT INTO dispatch_requests VALUES(?,?,?,?,?)',['x','x','x',1,operation]))
 await post(a,'unpin',{digest:pin.digest,confirm:true},409)
 store.transact(store.snapshot().revision,tx=>tx.run('DELETE FROM grants WHERE project_id=?',[a.projectId]))
 check(await host.handle({method:'GET',path:base+'engineering',query:{...b,previewType:'model.finetune'},cookie:client.cookie,origin:ORIGIN}),403)
 store.close()
 ;({store}=openKnown({directory,namespace:'tally',migrations:registerMigrations()}))
 assert.equal(locked(store,s).planDigest,pin.digest)
 assert.equal(valid(locked(store,s)),true)
 assert.equal(valid({...locked(store,s),type:'other'}),false)
})

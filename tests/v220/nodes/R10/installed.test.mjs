import {createHash} from 'node:crypto'
import {scryptHasher} from '../../../../apps/tally-host/src/session/index.ts'
import {locked,valid} from '../../../../apps/tally-host/src/domains/state.ts'
import {previousRegistry,resolve,sha} from '../../../../apps/tally-host/src/domains/catalog.ts'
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
 const originalProof=store.select(
  'SELECT proof,review FROM engineering_outputs WHERE id=?',[row.id],1)[0]
 assert.ok(originalProof)
 try{
  for(const tamper of [
   (proof)=>{proof.evidence.screen.batchReportDigest='0'.repeat(64)},
   (proof)=>{proof.evidence.input='0'.repeat(64)},
   (proof)=>{proof.evidence.screen.batch.source.license='tampered'}
  ]){
   const proof=JSON.parse(originalProof.proof)
   tamper(proof)
   const encoded=JSON.stringify(proof)
   const review=JSON.parse(originalProof.review)
   review.proofDigest=createHash('sha256').update(encoded).digest('hex')
   const changed=store.transact(store.snapshot().revision,tx=>{
    tx.run('UPDATE engineering_outputs SET proof=?,review=? WHERE id=?',[encoded,JSON.stringify(review),row.id])
   })
   assert.equal(changed.kind,'applied')
   check(await host.handle({method:'GET',path:base+'engineering',query:{...a,manifest:row.id,sha:row.sha},cookie:client.cookie,origin:ORIGIN}),409)
   check(await host.handle({method:'GET',path:base+'engineering',query:{...b,previewType:'model.finetune'},cookie:client.cookie,origin:ORIGIN}),409)
  }
 }finally{
  const restored=store.transact(store.snapshot().revision,tx=>{
   tx.run('UPDATE engineering_outputs SET proof=?,review=? WHERE id=?',[originalProof.proof,originalProof.review,row.id])
  })
  assert.equal(restored.kind,'applied')
 }
 const model=await read({...b,previewType:'model.finetune'})
 assert.deepEqual(model.missing,[])
 await post(b,'pin',{...pin,type:'model.finetune',digest:model.digest})
 await post(b,'produce',{task:'recipe',label:'recipe',body:'{}'},409)
 const dev=[{...sample,role:'DEV_SELECTION',id:'dev',group:'dev',source:'早安'}]
 const spec={base:'copy-prior-v1',tokenizer:'unicode-char-v1',seed:1,device:'cpu',steps:4,rank:2,recovery:true,dev}
 const train=async(label,args,status=200)=>post(b,'produce',{task:'recipe',label,body:JSON.stringify({...spec,...args})},status)
 await train('pause',{pause:true})
 const paused=(await read(b)).outputs[0]
 assert.equal(JSON.parse(paused.body).state,'paused')
 await post(b,'accept',{id:paused.id,sha:paused.sha,reason:'halfway checkpoint is not a final model'},409)
 await train('wrong',{seed:2,resume:paused.id},409)
 await train('resume',{resume:`  ${paused.id}  `})
 const trained=(await read(b)).outputs[0]
 assert.equal(trained.kind,'model')
 await train('duplicate',{resume:paused.id},409)
 await train('full',{})
 const full=JSON.parse((await read(b)).outputs[0].body)
 assert.deepEqual(JSON.parse(trained.body).E1,full.E1)
 assert.equal(full.E1.length,2)
 await post(b,'accept',{id:trained.id,sha:trained.sha,reason:'CPU only'})
 const c=await make('Score')
 await post(c,'link',{source:b.projectId,sourceVersion:b.versionId,id:trained.id,kind:'model',task:'score-dev'})
 const scoring=await read({...c,previewType:'model.evaluate'})
 await post(c,'pin',{...pin,type:'model.evaluate',digest:scoring.digest})
 await post(c,'produce',{task:'score-dev',label:'dev',body:JSON.stringify(dev)})
 assert.deepEqual(JSON.parse((await read(c)).outputs[0].body).selection,full.E2)
 await post(c,'produce',{task:'score-dev',label:'replay',body:JSON.stringify({replay:{dev,retention:[]}})})
 const evaluation=(await read(c)).outputs[0]
 assert.equal(JSON.parse(evaluation.body).scope,'FULL_CPU_REPLAY')
 await post(c,'accept',{id:evaluation.id,sha:evaluation.sha,reason:'reproduced'})
 const study=await make('Research')
 await post(study,'link',{source:c.projectId,sourceVersion:c.versionId,id:evaluation.id,kind:'report',task:'compare'})
 const previewStudy=await read({...study,previewType:'research.study'})
 await post(study,'pin',{...pin,type:'research.study',digest:previewStudy.digest})
 const design={hypothesis:'test',protocol:'p',budget:1,minQuality:90,maxFailures:1,baseline:'a',candidate:'b',
  samples:[{id:'s',scenario:'travel',direction:'all',terms:[]}]}
 await post(study,'produce',{task:'register-study',label:'design',body:JSON.stringify(design)})
 const prereg=(await read(study)).outputs[0]
 const compare={task:'compare',registration:prereg.id,label:'negative',body:JSON.stringify(['a','b'].map((arm,i)=>({
  arm,sample:'s',budget:1,protocol:'p',quality:95-i,ms:2,mib:1,output:''})))}
 await post(study,'produce',compare,409)
 await post(study,'accept',{id:prereg.id,sha:prereg.sha,reason:'fixed'})
 await post(study,'produce',compare)
 const negative=(await read(study)).outputs[0]
 assert.equal(JSON.parse(negative.body).status,'NEGATIVE')
 assert.equal(JSON.parse(negative.body).sources[0].sha,evaluation.sha)
 await post(study,'accept',{id:negative.id,sha:negative.sha,reason:'retain failure'})
 await post(study,'produce',{task:'register-study',label:'stop-design',body:JSON.stringify(design)})
 const stop=(await read(study)).outputs[0]
 await post(study,'accept',{id:stop.id,sha:stop.sha,reason:'stop at one failure'})
 await post(study,'produce',{...compare,label:'stopped',registration:stop.id,body:JSON.stringify([
  {sample:'s',arm:'a',budget:1,protocol:'p',failure:'timeout'}])})
 assert.equal(JSON.parse((await read(study)).outputs[0].body).status,'STOPPED')
 await post(study,'produce',{...compare,label:'retry',registration:stop.id},409)
 await post(b,'unpin',{digest:model.digest,confirm:true})
 assert.equal((await read(b)).extension.plan,null)
 const {items:history}=await read({...b,history:'plans'})
 assert.equal(history[0].digest,null)
 await post(b,'restorePlan',{digest:model.digest,confirm:true,targetRevision:history[1].revision})
 assert.equal((await read(b)).extension.plan.digest,model.digest)
 const historical=await make('Historical Data')
 const historicalScope={project:historical.projectId,version:historical.versionId}
 const legacyPlan=resolve(previousRegistry,'data.dataset',[],sha([]))
 const legacySeed=store.transact(store.snapshot().revision,tx=>{
  tx.run('INSERT INTO domain_plans VALUES(?,?,?,?,?)',[historical.projectId,historical.versionId,1,'owner',JSON.stringify(legacyPlan)])
  tx.run('INSERT OR REPLACE INTO engineering_profiles VALUES(?,?,?,?,?)',[historical.projectId,historical.versionId,1,JSON.stringify(['engineering','data']),'[]'])
 })
 assert.equal(legacySeed.kind,'applied')
 const legacyRead=await read(historical)
 assert.equal(legacyRead.extension.plan.digest,legacyPlan.planDigest)
 assert.ok(legacyRead.extension.plan.locks.some(lock=>lock.id==='data'&&lock.version==='0.1.0'))
 await post(historical,'produce',{task:'report',label:'legacy-report',body:'historical project remains operable'})
 await post(historical,'produce',{task:'screen-fit',label:'legacy-fit',body:JSON.stringify(sample)})
 const legacyFit=(await read(historical)).outputs[0]
 assert.equal(legacyFit.kind,'dataset')
 await post(historical,'accept',{id:legacyFit.id,sha:legacyFit.sha,reason:'legacy data 0.1.0'})
 await read({...historical,manifest:legacyFit.id,sha:legacyFit.sha})
 assert.equal((await read(historical)).extension.plan.digest,legacyPlan.planDigest)
 const operation=JSON.stringify({target:{kind:'TASK',key:a},state:'UNKNOWN'})
 store.transact(store.snapshot().revision,tx=>tx.run('INSERT INTO dispatch_requests VALUES(?,?,?,?,?)',['x','x','x',1,operation]))
 await post(a,'unpin',{digest:pin.digest,confirm:true},409)
 const replayRevision=(await read(c)).revision
 store.transact(store.snapshot().revision,tx=>tx.run('DELETE FROM grants WHERE project_id=?',[a.projectId]))
 check(await client.send('POST',base+'engineering',{...c,revision:replayRevision,action:'produce',task:'score-dev',label:'replay-after-revoke',body:JSON.stringify({replay:{dev,retention:[]}})}),403)
 check(await host.handle({method:'GET',path:base+'engineering',query:{...b,previewType:'model.finetune'},cookie:client.cookie,origin:ORIGIN}),403)
 check(await host.handle({method:'GET',path:base+'engineering',query:b,cookie:client.cookie,origin:ORIGIN}),403)
 check(await host.handle({method:'GET',path:base+'engineering',query:{...b,manifest:trained.id,sha:trained.sha},cookie:client.cookie,origin:ORIGIN}),403)
 check(await host.handle({method:'GET',path:base+'engineering',query:c,cookie:client.cookie,origin:ORIGIN}),403)
 const searched=check(await host.handle({method:'GET',path:base+'engineering',query:{...b,search:'resume'},cookie:client.cookie,origin:ORIGIN}))
 assert.ok(!JSON.stringify(searched).includes(trained.id))
 check(await host.handle({method:'GET',path:base+'engineering',query:study,cookie:client.cookie,origin:ORIGIN}),403)
 store.close()
 ;({store}=openKnown({directory,namespace:'tally',migrations:registerMigrations()}))
 assert.equal(locked(store,s).planDigest,pin.digest)
 assert.equal(locked(store,historicalScope).planDigest,legacyPlan.planDigest)
 assert.equal(valid(locked(store,historicalScope)),true)
 assert.equal(valid(locked(store,s)),true)
 assert.equal(valid({...locked(store,s),type:'other'}),false)
})

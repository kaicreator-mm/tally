import {createHash} from 'node:crypto'
import {targetKey} from '../../../../packages/tally-contracts/src/teams/index.ts'
import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {registerMigrations,registerRoutes} from '../../../../apps/tally-host/src/routes/index.ts'
import {createNew} from '../../../../apps/tally-host/src/storage/index.ts'
import {businessDigest,waiting} from '../../../../apps/tally-host/src/routes/engineering.ts'
import {browser,ORIGIN,PASSWORD} from '../H01/fixtures.mjs'
const base='/api/v1/'
test('two projects, wait, FIT, bound recipe, negative finding and stable provenance',async t=>{
 const directory=mkdtempSync(join(tmpdir(),'r91-'))
 const {store}=createNew({directory,namespace:'tally',migrations:registerMigrations()})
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
 check(await host.handle({method:'GET',path:base+'engineering',query:a}),401)
 await post(a,'configure',{domains:['engineering','data']})
 await post(b,'configure',{domains:['engineering','model','research']})
 const link={source:a.projectId,sourceVersion:a.versionId,task:'recipe',kind:'dataset',id:''}
 await post(b,'link',link)
 assert.ok(waiting(store,{...b,taskId:'recipe'}))
 assert.equal(waiting(store,{...b,taskId:'compare'}),false)
 await post(a,'link',{...link,source:b.projectId,sourceVersion:b.versionId},409)
 const recipe={task:'recipe',label:'recipe1',body:'{"max_steps":5,"max_new_tokens":16}'}
 await post(b,'produce',recipe,409)
 await post(b,'produce',{task:'compare',label:'dev',body:'[[10,9],[11,10]]'})
 const sample={id:'1',role:'FIT',group:'a',origin:'local',source:'你好',target:'မင်္ဂလာပါ',direction:'zh-my'}
 await post(a,'produce',{task:'screen-fit',label:'bad',body:JSON.stringify({...sample,role:'DEV'})},422)
 await post(a,'produce',{task:'screen-fit',label:'fit1',body:JSON.stringify(sample)})
 const row=(await read(a)).outputs[0]
 assert.equal(row.kind,'dataset')
 const manifest={...a,manifest:row.id,sha:row.sha}
 const rejected=async q=>check(await host.handle({method:'GET',path:base+'engineering',query:q,cookie:client.cookie,origin:ORIGIN}),409)
 await rejected(manifest)
 assert.deepEqual((await read({...b,search:'fit1'})).items,[])
 await post(b,'link',{...link,id:row.id},409)
 await post(a,'accept',{id:row.id,sha:'wrong',reason:'review'},409)
 await post(a,'accept',{id:row.id,sha:row.sha,reason:'fixture only'})
 const found=await read({...b,search:'FIT1'})
 assert.deepEqual(found.items.map(x=>x.id),[row.id])
 assert.equal('body' in found.items[0],false)
 assert.deepEqual((await read({...a,search:'fit1'})).items,[])
 await rejected({...manifest,...b})
 await rejected({...manifest,sha:'bad'})
 const receipt=await read(manifest)
 assert.equal(receipt.manifest.files[0].sha256,row.sha)
 assert.equal(receipt.manifest.files[0].bytes,Buffer.byteLength(row.body))
 assert.equal(receipt.ref.project,a.projectId)
 await post(b,'link',{...link,id:row.id})
 assert.equal(waiting(store,{...b,taskId:'recipe'}),false)
 await post(b,'produce',recipe)
 const snapshot=await read(b)
 const result=JSON.parse(snapshot.outputs[0].body)
 assert.equal(result.training_authorized,false)
 assert.deepEqual(result.fit,[row.id])
 assert.equal(result.stages.length,11)
 assert.equal(JSON.parse(snapshot.outputs[1].body).meanDelta,-1)
 assert.equal((await read(a)).refs[0].project,b.projectId)
 await post(b,'unlink',{...link,id:row.id})
 await post(b,'accept',{id:snapshot.outputs[0].id,sha:snapshot.outputs[0].sha,reason:'changed inputs'},409)
 await post(a,'produce',{task:'QA',label:'fake'},422)
 await post(a,'produce',{task:'screen-fit',label:'duplicate',body:[sample,sample].map(x=>JSON.stringify(x)).join('\n')})
 assert.equal((await read(a)).outputs[0].kind,'report')
 const c=await make('Generic')
 await post(c,'configure',{domains:['engineering']})
 await post(c,'produce',{task:'QA',label:'fake'},422)
 await post(c,'produce',{task:'milestone',label:'Research complete',body:'Negative finding'})
 const m=(await read(c)).outputs[0]
 await post(c,'accept',{id:m.id,sha:m.sha,reason:'Observed regression'})
 await post(b,'link',{source:c.projectId,sourceVersion:c.versionId,id:m.id,kind:'milestone',task:'report'})
 assert.equal((await read(b)).links[0].id,m.id)
 await post(b,'produce',{task:'report',label:'Conclusion',body:'Hold adoption'})
 assert.ok((await read(b)).outputs[0].inputs.includes(m.id))
 await post(c,'produce',{task:'milestone',label:m.label,body:'replaced'},409)
 check(await client.send('POST',base+'engineering',{...a,revision:0,action:'configure',domains:['engineering']}),409)

 // Simulate completed software receipts, then change the inputs after QA.
 const soft=await make('Software')
 const candidate='c'.repeat(64)
 const initial=businessDigest(store,'builder',{...soft,phase:'testing',taskId:'QA'})
 assert.ok(initial)
 const inserted=store.transact(store.snapshot().revision,tx=>{
  for(const task of ['D1','IT','Q1','Q2','Q3','QA']){
   const key={...soft,phase:['D1','IT'].includes(task)?'implementation':'testing',taskId:task}
   const proof={businessDigest:initial,actor:task==='QA'?'qa':'builder',instruction:'ACCEPT '+candidate,candidate,task,output:'release',plan:'p',report:'a'.repeat(64),inputDigest:'b'.repeat(64)}
   tx.run('INSERT INTO chat_thread VALUES(?,?,?,?,?,?,?,?,?)',[task,proof.actor,targetKey({kind:'TASK',key}),'{}',1,1,1,1,1])
   tx.run('INSERT INTO chat_outbox VALUES(?,?,?,?)',[task,task,1,'{}'])
   tx.run('INSERT INTO dispatch_requests VALUES(?,?,?,?,?)',[task,task,task,1,JSON.stringify({state:'CHANGED',id:task,proof})])
  }
 })
 assert.equal(inserted.kind,'applied')
 const release={task:'QA',label:'build-1'}
 await post(soft,'produce',release)
 const old=(await read(soft)).outputs[0]
 const review={id:old.id,sha:old.sha,reason:'review'}
 const pending={...link,task:'D1'}
 await post(soft,'link',pending)
 await post(soft,'accept',review,409)
 await post(soft,'produce',{...release,label:'build-2'},409)
 await post(soft,'link',{...pending,id:row.id})
 await post(soft,'accept',review,409)
 await post(soft,'produce',{...release,label:'build-3'},409)
 assert.equal((await read(soft)).outputs[0].review,null)
 await post(soft,'unlink',{...pending,id:row.id})
 await post(soft,'link',{...pending,id:row.id,task:'QA'})
 await post(soft,'produce',{...release,label:'build-4'},409)
 store.transact(store.snapshot().revision,tx=>tx.run('DELETE FROM grants WHERE project_id=?',[a.projectId]))
 assert.deepEqual((await read({...b,search:'fit1'})).items,[])
 check(await host.handle({method:'GET',path:base+'engineering',query:manifest,cookie:client.cookie,origin:ORIGIN}),403)
 await post(soft,'produce',{...release,label:'build-5'},403)
 await post(soft,'produce',{task:'milestone',label:'Unrelated',body:'Independent'})
})

test('all artifact kinds preserve exact bytes and search uses only the latest 1000 delivered rows',async t=>{
 const directory=mkdtempSync(join(tmpdir(),'r925-'))
 const {store}=createNew({directory,namespace:'tally',migrations:registerMigrations()})
 t.after(()=>{store.close();rmSync(directory,{recursive:true,force:true})})
 const host=registerRoutes(store,{origin:ORIGIN}),client=browser(host)
 const check=(r,status=200)=>{assert.equal(r.status,status,JSON.stringify(r.body));return r.body}
 check(await client.send('POST',base+'session',{name:'owner',password:PASSWORD,firstRun:true}))
 const projectId=check(await client.command(base+'projects',{commandId:'r925-project',action:'createProject',scope:{kind:'GLOBAL'},payload:{name:'Manifest matrix'}}),202).evidenceRefs[0]
 const versionId=check(await client.command(base+'projects/'+projectId+'/versions',{commandId:'r925-v1',action:'createVersion',scope:{kind:'PROJECT',projectId,versionId:null},payload:{canonicalVersion:'v1'}}),202).evidenceRefs[0]
 const siblingVersion=check(await client.command(base+'projects/'+projectId+'/versions',{commandId:'r925-v2',action:'createVersion',scope:{kind:'PROJECT',projectId,versionId:null},expectedRevision:1,payload:{canonicalVersion:'v2'}}),202).evidenceRefs[0]
 const scope={projectId,versionId}
 const read=async(query,status=200)=>check(await host.handle({method:'GET',path:base+'engineering',query,cookie:client.cookie,origin:ORIGIN}),status)
 const digest=body=>createHash('sha256').update(Buffer.from(body,'utf8')).digest('hex')
 const kinds=['dataset','report','software','model','recipe','milestone']
 const bodies=Object.fromEntries(kinds.map(kind=>[kind,kind==='model'
  ?'{"reference":"model-fixed-id","digest":"abc"}\r\n'
  :`${kind} 你好 မင်္ဂလာပါ Café\r\nsecond line\r\n`]))
 const inserted=store.transact(store.snapshot().revision,tx=>{
  for(const kind of kinds){
   const body=bodies[kind]
   tx.run('INSERT INTO engineering_outputs VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)',
    [`artifact-${kind}`,projectId,versionId,kind,`Artifact ${kind}`,'milestone','owner','[]',body,digest(body),'{}','{"actor":"owner"}','2026-01-01T00:00:00.000Z'])
  }
  for(let i=0;i<=1000;i++){
   const body=`body-${i}`,label=i===0?'oldest-needle':`common ${i}`
   tx.run('INSERT INTO engineering_outputs VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)',
    [`bulk-${i}`,projectId,versionId,'report',label,'milestone','owner','[]',body,digest(body),'{}','{"actor":"owner"}','2026-01-01T00:00:00.000Z'])
  }
 })
 assert.equal(inserted.kind,'applied')
 for(const kind of kinds){
  const id=`artifact-${kind}`,body=bodies[kind],sha=digest(body),query={...scope,manifest:id,sha}
  const first=await read(query),second=await read(query)
  assert.deepEqual(second,first)
  assert.equal(first.manifest.schema,'domain-artifact/v2')
  assert.equal(first.manifest.packageId,id)
  assert.equal(first.manifest.handoffId,id)
  assert.deepEqual(first.manifest.scope,{projectId,versionId})
  assert.equal(first.manifest.source.id,id)
  assert.equal(first.manifest.source.version,sha)
  assert.equal(first.manifest.source.kind,kind==='dataset'?'dataset':'document')
  assert.equal(first.manifest.files.length,1)
  assert.equal(first.manifest.files[0].path,kind+(kind==='dataset'?'.jsonl':'.txt'))
  assert.equal(first.manifest.files[0].kind,kind)
  assert.equal(first.manifest.files[0].sha256,sha)
  assert.equal(first.manifest.files[0].bytes,Buffer.byteLength(body,'utf8'))
  assert.equal(first.ref.project,projectId)
  assert.equal(first.ref.version,versionId)
  assert.equal(first.ref.id,id)
  assert.equal(second.ref.sha256,first.ref.sha256)
  if(kind==='model'){
   assert.equal(first.manifest.files[0].path,'model.txt')
   assert.equal(JSON.stringify(first.manifest).toLowerCase().includes('weight'),false)
  }
 }
 const report=bodies.report
 await read({...scope,manifest:'artifact-report',sha:'0'.repeat(64)},409)
 store.transact(store.snapshot().revision,tx=>tx.run('UPDATE engineering_outputs SET body=? WHERE id=?',['tampered','artifact-report']))
 await read({...scope,manifest:'artifact-report',sha:digest(report)},409)
 const found=await read({projectId,versionId:siblingVersion,search:'common'})
 assert.equal(found.items.length,50)
 assert.equal(found.more,true)
 assert.equal(found.limited,true)
 assert.equal(found.items.some(x=>x.id==='bulk-0'),false)
 const oldest=await read({projectId,versionId:siblingVersion,search:'oldest-needle'})
 assert.deepEqual(oldest.items,[])
 assert.equal(oldest.limited,true)
 const current=await read({...scope,search:'common'})
 assert.deepEqual(current.items,[])
 assert.equal(current.limited,false)
})

import test from 'node:test'
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {mkdtempSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {registerMigrations,registerRoutes} from '../../../../apps/tally-host/src/routes/index.ts'
import {createNew} from '../../../../apps/tally-host/src/storage/index.ts'
import {browser,ORIGIN,PASSWORD} from '../H01/fixtures.mjs'

const base='/api/v1/'
const hash=body=>createHash('sha256').update(body).digest('hex')
const design={hypothesis:'freeze the accepted plan',protocol:'p1',budget:1,minQuality:90,maxFailures:1,baseline:'a',candidate:'b',
 samples:[{id:'s',scenario:'general',direction:'all',terms:[]}]}
const observations=JSON.stringify(['a','b'].map(arm=>({arm,sample:'s',budget:1,protocol:'p1',quality:95,ms:2,mib:1,output:''})))

async function fixture(t){
 const directory=mkdtempSync(join(tmpdir(),'r109-research-'))
 const {store}=createNew({directory,namespace:'tally',migrations:registerMigrations()})
 t.after(()=>{store.close();rmSync(directory,{recursive:true,force:true})})
 const host=registerRoutes(store,{origin:ORIGIN}),client=browser(host)
 const check=(r,status=200)=>{assert.equal(r.status,status,JSON.stringify(r.body));return r.body}
 check(await client.send('POST',base+'session',{name:'owner',password:PASSWORD,firstRun:true}))
 const make=async name=>{
  const projectId=check(await client.command(base+'projects',{commandId:'create-'+name,action:'createProject',scope:{kind:'GLOBAL'},payload:{name}}),202).evidenceRefs[0]
  const versionId=check(await client.command(base+'projects/'+projectId+'/versions',{commandId:'version-'+name,action:'createVersion',scope:{kind:'PROJECT',projectId,versionId:null},payload:{canonicalVersion:'v1'}}),202).evidenceRefs[0]
  return {projectId,versionId}
 }
 const read=async(s,status=200)=>check(await host.handle({method:'GET',path:base+'engineering',query:s,cookie:client.cookie,origin:ORIGIN}),status)
 const post=async(s,action,args,status=200)=>check(await client.send('POST',base+'engineering',{...s,revision:(await read(s)).revision,action,...args}),status)
 const pin=async(scope,facets=[])=>{
  const proposal=await read({...scope,previewType:'research.study',...(facets.length?{facets:facets.join(',')}:{})})
  await post(scope,'pin',{type:'research.study',facets,digest:proposal.digest,confirm:true})
 }
 const scope=await make('Research')
 await post(scope,'configure',{domains:['engineering','research']})
 await pin(scope)
 await post(scope,'produce',{task:'register-study',label:'accepted-design',body:JSON.stringify(design)})
 const registration=(await read(scope)).outputs[0]
 await post(scope,'accept',{id:registration.id,sha:registration.sha,reason:'freeze synthetic protocol'})
 return {store,client,check,make,read,post,pin,scope,registration:()=>store.select('SELECT * FROM engineering_outputs WHERE id=?',[registration.id],1)[0]}
}

test('cross-project registrations and registrations from another locked plan cannot authorize observations',async t=>{
 const f=await fixture(t),other=await f.make('Other')
 await f.pin(other)
 await f.post(other,'produce',{task:'compare',registration:f.registration().id,label:'cross-project',body:observations},409)
 await f.post(f.scope,'unpin',{digest:(await f.read(f.scope)).extension.plan.digest,confirm:true})
 await f.pin(f.scope,['translation'])
 await f.post(f.scope,'produce',{task:'compare',registration:f.registration().id,label:'wrong-plan',body:observations},409)
})

test('an accepted registration cannot be used after its original input proof is tampered',async t=>{
 const f=await fixture(t),row=f.registration(),proof=JSON.parse(row.proof)
 proof.evidence.input='0'.repeat(64)
 const changed=f.store.transact(f.store.snapshot().revision,tx=>{
  tx.run('UPDATE engineering_outputs SET proof=? WHERE id=?',[JSON.stringify(proof),row.id])
 })
 assert.equal(changed.kind,'applied')
 await f.post(f.scope,'produce',{task:'compare',registration:row.id,label:'proof-tamper',body:observations},409)
})

test('changing an accepted design and reattaching its review SHA cannot bypass the frozen body digest',async t=>{
 const f=await fixture(t),row=f.registration(),body=JSON.parse(row.body)
 body.design.hypothesis='changed after acceptance'
 const encoded=JSON.stringify(body),sha=hash(encoded),review=JSON.parse(row.review)
 review.sha=sha
 const changed=f.store.transact(f.store.snapshot().revision,tx=>{
  tx.run('UPDATE engineering_outputs SET body=?,sha=?,review=? WHERE id=?',[encoded,sha,JSON.stringify(review),row.id])
 })
 assert.equal(changed.kind,'applied')
 await f.post(f.scope,'produce',{task:'compare',registration:row.id,label:'body-tamper',body:observations},409)
})

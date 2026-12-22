import test from 'node:test'
import assert from 'node:assert/strict'
import {DatabaseSync} from 'node:sqlite'
import {HOST_CORE} from '../../../../apps/tally-host/src/storage/schema.ts'
import {scryptHasher} from '../../../../apps/tally-host/src/session/password.ts'
import {createBindings,probeCli,profileSettings,SETTINGS} from '../../../../apps/tally-host/src/integrations/index.ts'

function fixture(){
  let time=1,n=0,reply=null
  const retired=[],target={subject:'me',project:'p',repoId:'123',account:'atlas',revision:1,expires:1000,connection:'enterprise'}
  const device={
    async begin(){return {handle:'handle'+(++n),expires:100,verificationUri:'https://github.com/login/device',userCode:'CODE'}},
    async poll(){return reply},
    revoke(ref){retired.push(ref)}
  }
  const identity={repoId:'123',account:'atlas',credentialRef:'binding-ref',revision:1,expires:800}
  const service=createBindings({now:()=>time,device,lookup:()=>({...target}),integrations:{
    async github(){return identity},async woodpecker(){return identity}}})
  return {service,identity,target,retired,respond:v=>{reply=v},clock:t=>{time=t}}
}
test('cancel, expiry, old response, mismatched repository and changed revision cannot authorize',async()=>{
  const {service,identity,retired,respond,clock,target}=fixture()
  const first=await service.beginDeviceAuth('me','p')
  let release
  respond(new Promise(resolve=>{release=resolve}))
  const inFlight=service.poll('me',first.id)
  service.cancel('me',first.id)
  release(identity)
  await assert.rejects(inFlight,/EXPIRED/)
  assert.ok(retired.includes('binding-ref'))
  const next=await service.beginDeviceAuth('me','p')
  await assert.rejects(()=>service.poll('stranger',next.id),/EXPIRED/)
  respond(null)
  assert.equal((await service.poll('me',next.id)).status,'pending')
  clock(100)
  await assert.rejects(()=>service.poll('me',next.id),/EXPIRED/)
  clock(2)
  const last=await service.beginDeviceAuth('me','p')
  respond({...identity,repoId:'456'})
  await assert.rejects(()=>service.poll('me',last.id),/IDENTITY/)
  respond(identity)
  const good=await service.beginDeviceAuth('me','p')
  const result=await service.poll('me',good.id)
  assert.equal(result.status,'bound')
  assert.doesNotMatch(JSON.stringify(result),/binding-ref|CODE|handle/)
  target.revision++
  assert.throws(()=>service.readIdentity('me','p','github',1),/STALE/)
})
test('approved providers only, same identity on recheck, no silent rebinding of old attempts',async()=>{
  const {service,identity,clock}=fixture()
  await assert.rejects(()=>service.probeBinding('me','p','constructor'),/PROVIDER/)
  const check=await service.probeBinding('me','p','woodpecker')
  assert.equal(check.account,'atlas')
  assert.equal(service.readIdentity('me','p','woodpecker',1).repoId,'123')
  identity.account='wrong'
  await assert.rejects(()=>service.probeBinding('me','p','woodpecker'),/IDENTITY/)
  assert.throws(()=>service.readIdentity('me','p','woodpecker',1))
  clock(9999)
  await assert.rejects(()=>service.beginDeviceAuth('me','p'))
})
test('fixed CLI probe and safe failure for missing capabilities',()=>{
  assert.throws(()=>probeCli({},'shell'),/CLI/)
  assert.throws(()=>probeCli({git:'git'},'git'),/CLI/)
  assert.throws(()=>probeCli({git:process.execPath},'git'),/CLI/)
})
test('password and preferences persist through the host tables, rotation invalidates old sessions',()=>{
  const sql=new DatabaseSync(':memory:')
  const tx={run:(s,p)=>sql.prepare(s).run(...p),get:(s,p)=>sql.prepare(s).get(...p)}
  for(const m of [...HOST_CORE,...SETTINGS])m.apply(tx)
  const hash=scryptHasher(),old='old password',next='changed password'
  tx.run('INSERT INTO accounts VALUES(?,?,?,?,?,?)',['a','account',hash.hash(old),'[]',3,'today'])
  tx.run('INSERT INTO sessions VALUES(?,?,?,?,?,?,?)',['t','s','a','csrf','today','tomorrow',3])
  const settings=profileSettings({transact:(revision,fn)=>({kind:'applied',value:fn(tx)})},hash)
  const prefs={language:'en',background:'system',agentConcurrency:4}
  assert.deepEqual(settings.savePreferences('a',0,prefs),prefs)
  assert.throws(()=>settings.savePreferences('a',0,{...prefs,background:'javascript:x'}))
  for(const bad of [0,7,2.5,'3'])
    assert.throws(()=>settings.savePreferences('a',0,{...prefs,agentConcurrency:bad}))
  // Language and background stay intact when only the concurrency changes, and an old caller that
  // omits agentConcurrency preserves the stored value.
  assert.deepEqual(settings.savePreferences('a',0,{language:'zh-CN',background:'dark',agentConcurrency:6}),
    {language:'zh-CN',background:'dark',agentConcurrency:6})
  assert.deepEqual(settings.savePreferences('a',0,{language:'zh-CN',background:'dark'}),
    {language:'zh-CN',background:'dark',agentConcurrency:6})
  assert.equal(tx.get('SELECT agent_concurrency FROM preferences WHERE account_id=?',['a']).agent_concurrency,6)
  assert.throws(()=>settings.rotatePassword('a',0,'wrong',next))
  assert.equal(tx.get('SELECT COUNT(*) AS n FROM sessions',[]).n,1)
  settings.rotatePassword('a',0,old,next)
  assert.equal(tx.get('SELECT COUNT(*) AS n FROM sessions',[]).n,0)
  const row=tx.get('SELECT * FROM accounts',[])
  assert.equal(row.session_epoch,4)
  assert.equal(hash.verify(next,row.password_hash),true)
})
test('preferences/2 migrates old preference rows without losing language or background',()=>{
  const sql=new DatabaseSync(':memory:')
  const tx={run:(s,p)=>sql.prepare(s).run(...p),get:(s,p)=>sql.prepare(s).get(...p)}
  for(const m of HOST_CORE)m.apply(tx)
  const old=SETTINGS.find(m=>m.id==='preferences/1')
  const next=SETTINGS.find(m=>m.id==='preferences/2')
  assert.ok(old&&next)
  old.apply(tx)
  tx.run('INSERT INTO preferences(account_id,language,background) VALUES(?,?,?)',['a','en','dark'])
  next.apply(tx)
  assert.deepEqual({...tx.get('SELECT language,background,agent_concurrency FROM preferences WHERE account_id=?',['a'])},
    {language:'en',background:'dark',agent_concurrency:3})
  assert.equal(SETTINGS.filter(m=>m.module==='preferences').length,2)
})
test('a stale device or revoked connection cannot be rebound by a pending or late provider response',async()=>{
  const {service,respond,target,retired}=fixture()
  const challenge=await service.beginDeviceAuth('me','p')
  let resolve
  respond(new Promise(r=>{resolve=r}))
  const pending=service.poll('me',challenge.id)
  target.revision++
  resolve(null)
  await assert.rejects(pending,/EXPIRED/)
  assert.deepEqual(retired,['handle1'])
  target.revision--
  await assert.rejects(()=>service.poll('me',challenge.id),/EXPIRED/)
  await service.probeBinding('me','p','github')
  target.revision++
  assert.throws(()=>service.readIdentity('me','p','github',1),/STALE/)
  target.revision--
  assert.throws(()=>service.readIdentity('me','p','github',1),/STALE/)
})
test('provider cancellation errors never echo opaque credentials',async()=>{
  const service=createBindings({
    now:()=>1,lookup:()=>({subject:'me',project:'p',repoId:'123',account:'atlas',revision:1,expires:900,connection:'connection'}),
    device:{begin:async()=>({handle:'do-not-echo',verificationUri:'https://github.com/login/device',userCode:'CODE',expires:500}),
      revoke:ref=>{throw Error(ref)}}
  })
  const {id}=await service.beginDeviceAuth('me','p')
  assert.throws(()=>service.cancel('me',id),/^Error: PROVIDER_UNAVAILABLE$/)
  await assert.rejects(()=>service.poll('me',id),/EXPIRED/)
})
test('a CLI prerelease cannot impersonate a stable version',async t=>{
 if(process.platform==='win32')return
 const {mkdtempSync,writeFileSync,rmSync}=await import('node:fs')
 const {tmpdir}=await import('node:os')
 const {join}=await import('node:path')
 const dir=mkdtempSync(join(tmpdir(),'probe-'))
 t.after(()=>rmSync(dir,{recursive:true,force:true}))
 const codex=join(dir,'codex')
 writeFileSync(codex,'#!/bin/sh\necho codex-cli 0.172.0-alpha.2+build.7\n',{mode:0o700})
 assert.equal(probeCli({codex},'codex').version,'0.172.0-alpha.2+build.7')
})

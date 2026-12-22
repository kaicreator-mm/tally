import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {registerMigrations,registerRoutes} from '../../../../apps/tally-host/src/routes/index.ts'
import {createNew} from '../../../../apps/tally-host/src/storage/index.ts'
import {browser,ORIGIN,PASSWORD} from '../H01/fixtures.mjs'

function setup(t,services={}){
 const directory=mkdtempSync(join(tmpdir(),'tally-cli-status-'))
 const {store}=createNew({directory,namespace:'tally',migrations:registerMigrations()})
 t.after(()=>{store.close();rmSync(directory,{recursive:true,force:true,maxRetries:50,retryDelay:50})})
 const host=registerRoutes(store,{origin:ORIGIN,...services}),client=browser(host)
 return {host,client}
}

test('cli-status is authenticated, read-only and ignores HTTP paths',async t=>{
 const {host,client}=setup(t)
 assert.ok(host.routes.some(route=>route.method==='GET'&&route.path==='/api/v1/cli-status'))
 assert.equal(host.routes.some(route=>route.method!=='GET'&&route.path==='/api/v1/cli-status'),false)
 const denied=await host.handle({method:'GET',path:'/api/v1/cli-status'})
 assert.equal(denied.status,401)
 await client.send('POST','/api/v1/session',{name:'alice',password:PASSWORD,firstRun:true})
 const secret='/private/http/codex'
 const response=await host.handle({method:'GET',path:'/api/v1/cli-status',cookie:client.cookie,
  query:{path:secret,file:secret,id:'codex'}})
 assert.equal(response.status,200)
 assert.deepEqual(response.body.items.map(row=>row.id),['git','gh','codex','zcode'])
 const text=JSON.stringify(response.body)
 assert.equal(text.includes(secret),false)
 assert.equal(text.includes('"path"'),false)
 for(const row of response.body.items){
  assert.equal(typeof row.id,'string')
  assert.equal(typeof row.available,'boolean')
  if(row.available)assert.match(row.version,/^\d+\.\d+/)
  else assert.equal(row.error,'CLI_UNAVAILABLE')
 }
 assert.equal(response.body.items.find(row=>row.id==='codex').available,false)
})

test('codex and zcode are available only from trusted host opts, never query input',async t=>{
 if(process.platform==='win32')return
 const {mkdtempSync,writeFileSync,rmSync}=await import('node:fs')
 const {tmpdir}=await import('node:os')
 const {join}=await import('node:path')
 const dir=mkdtempSync(join(tmpdir(),'tally-trusted-cli-'))
 t.after(()=>rmSync(dir,{recursive:true,force:true,maxRetries:50,retryDelay:50}))
 const codex=join(dir,'codex')
 writeFileSync(codex,'#!/bin/sh\necho "codex-cli 0.172.0"\n',{mode:0o700})
 const untrusted=setup(t)
 await untrusted.client.send('POST','/api/v1/session',{name:'alice',password:PASSWORD,firstRun:true})
 const ignored=await untrusted.host.handle({method:'GET',path:'/api/v1/cli-status',cookie:untrusted.client.cookie,
  query:{path:codex,codex}})
 assert.equal(ignored.status,200)
 assert.equal(ignored.body.items.find(row=>row.id==='codex').available,false)
 const trusted=setup(t,{cli:{codex}})
 await trusted.client.send('POST','/api/v1/session',{name:'alice',password:PASSWORD,firstRun:true})
 const allowed=await trusted.host.handle({method:'GET',path:'/api/v1/cli-status',cookie:trusted.client.cookie})
 assert.equal(allowed.status,200)
 assert.deepEqual(allowed.body.items.find(row=>row.id==='codex'),{id:'codex',available:true,version:'0.172.0'})
 assert.equal(JSON.stringify(allowed.body).includes(dir),false)
})

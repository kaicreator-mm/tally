import test from 'node:test'
import assert from 'node:assert/strict'
import {CLI_TOOLS,clearCliInventoryCache,cliInventory,cliInventoryAsync,probeCli} from '../../../../apps/tally-host/src/integrations/index.ts'

test('cli inventory reports ids, availability, versions or CLI_UNAVAILABLE without leaking paths',()=>{
 const privatePath='/private/host/codex'
 const rows=cliInventory({codex:privatePath,zcode:'relative/zcode',git:process.execPath})
 assert.deepEqual(rows.map(row=>row.id),[...CLI_TOOLS])
 const serialized=JSON.stringify(rows)
 assert.equal(serialized.includes(privatePath),false)
 assert.equal(serialized.includes(process.execPath),false)
 for(const row of rows){
  assert.equal(typeof row.id,'string')
  assert.equal(typeof row.available,'boolean')
  if(row.available)assert.match(row.version,/^\d+\.\d+/)
  else{assert.equal(row.available,false);assert.equal(row.error,'CLI_UNAVAILABLE');assert.equal('version' in row,false)}
 }
 // Only fixed system Git/Gh candidates exist by default; codex/zcode need trusted opts.
 const defaults=cliInventory({})
 assert.ok(defaults.find(row=>row.id==='codex')?.available===false)
 assert.ok(defaults.find(row=>row.id==='zcode')?.available===false)
 assert.throws(()=>probeCli({codex:'relative/codex'},'codex'),/CLI_UNAVAILABLE/)
 assert.throws(()=>probeCli({codex:process.execPath},'codex'),/CLI_UNAVAILABLE/)
 if(process.platform==='win32')assert.throws(()=>probeCli({zcode:'C:\\Program Files\\ZCode\\ZCode.exe'},'zcode'),/CLI_UNAVAILABLE/)
})

test('inventory probes once per trusted configuration during the TTL and reopens after expiry',t=>{
 t.after(()=>clearCliInventoryCache())
 clearCliInventoryCache()
 let calls=0
 const probe=(_approved,id)=>{calls++;return {id,version:'1.2.3',capability:'version'}}
 const executable=process.platform==='win32'?'C:\\trusted\\cache-test\\codex.exe':'/trusted/cache-test/codex'
 const first=cliInventory({codex:executable},1_000,probe)
 const initialCalls=calls
 assert.ok(initialCalls>0)
 assert.deepEqual(cliInventory({codex:executable},29_999,probe),first)
 assert.equal(calls,initialCalls,'a refresh inside 30 seconds must not spawn more CLI processes')
 first[0]={id:'git',available:false,error:'CLI_UNAVAILABLE'}
 assert.equal(cliInventory({codex:executable},29_999,probe)[0].available,true,'callers cannot mutate cached rows')
 const expired=cliInventory({codex:executable},31_000,probe)
 assert.equal(calls,initialCalls*2)
 assert.equal(expired.find(row=>row.id==='codex').version,'1.2.3')
})

test('trusted host options can enable codex and zcode probes',async t=>{
 if(process.platform==='win32')return
 const {mkdtempSync,writeFileSync,rmSync}=await import('node:fs')
 const {tmpdir}=await import('node:os')
 const {join}=await import('node:path')
 const dir=mkdtempSync(join(tmpdir(),'probe-inventory-'))
 t.after(()=>rmSync(dir,{recursive:true,force:true}))
 const codex=join(dir,'codex'),zcode=join(dir,'zcode')
 writeFileSync(codex,'#!/bin/sh\necho "codex-cli 0.172.0-alpha.2+build.7"\n',{mode:0o700})
 writeFileSync(zcode,'#!/bin/sh\necho "zcode 1.4.2"\n',{mode:0o700})
 const rows=cliInventory({codex,zcode})
 const by=id=>rows.find(row=>row.id===id)
 assert.deepEqual(by('codex'),{id:'codex',available:true,version:'0.172.0-alpha.2+build.7'})
 assert.deepEqual(by('zcode'),{id:'zcode',available:true,version:'1.4.2'})
 assert.equal(JSON.stringify(rows).includes(dir),false)
})

test('trusted Node ZCode entrypoint supports version and help measurement',{skip:process.platform!=='win32'},async t=>{
 const {mkdtempSync,writeFileSync,readFileSync,realpathSync,rmSync}=await import('node:fs')
 const {createHash}=await import('node:crypto')
 const {tmpdir}=await import('node:os')
 const {join}=await import('node:path')
 const {measureCli}=await import('../../../../apps/tally-host/src/agent-adapters/index.ts')
 const dir=mkdtempSync(join(tmpdir(),'probe-zcode-script-'))
 t.after(()=>rmSync(dir,{recursive:true,force:true}))
 const zcode=join(dir,'zcode.cjs')
 writeFileSync(zcode,"if(process.argv[2]==='version')console.log('0.18.4');else if(process.argv[2]==='--help')console.log('zcode help');else process.exitCode=2\n")
 const canonical=realpathSync.native(zcode)
 const sha=bytes=>createHash('sha256').update(bytes).digest('hex')
 const pin={adapter:'zcode',version:'0.18.4',binary:sha(readFileSync(zcode)),help:sha(Buffer.from('zcode help\n')),stdin:true,argv:['--model','{model}','-']}
 assert.deepEqual(probeCli({zcode},'zcode'),{id:'zcode',version:'0.18.4',capability:'version'})
 assert.equal(measureCli(zcode,pin).version,'0.18.4')
 assert.deepEqual(cliInventory({zcode}).find(row=>row.id==='zcode'),{id:'zcode',available:true,version:'0.18.4'})
 clearCliInventoryCache()
 assert.deepEqual((await cliInventoryAsync({zcode})).find(row=>row.id==='zcode'),{id:'zcode',available:true,version:'0.18.4'})
 clearCliInventoryCache()
})

// Probe trusted command inventory over installed HTTP. Never start model jobs here.
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {execFileSync,spawnSync} from 'node:child_process'
import {mkdtempSync,rmSync,realpathSync} from 'node:fs'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {fileURLToPath,pathToFileURL} from 'node:url'
import {freePort} from '../R81/C06/fixtures.mjs'

const cli={}
if(process.env.TALLY_TEST_CODEX)cli.codex=process.env.TALLY_TEST_CODEX
if(process.env.TALLY_TEST_ZCODE_CLI)cli.zcode=process.env.TALLY_TEST_ZCODE_CLI
assert(Object.keys(cli).length,'Set the absolute path of at least one CLI')
const child=process.argv[2]==='--child'
assert(child?process.argv.length===7:process.argv.length===2,'Unsupported test option')
if(child){
 const [,root,dest,location,pin]=process.argv.slice(2)
 assert(root&&dest.startsWith(root)&&location.startsWith(root))
 const password=randomUUID()
 const {startInstalled}=await import(pathToFileURL(join(dest,'scripts/v220/package/start.mjs')).href)
 for(const mode of ['init','open']){
  const {origin,stop}=await startInstalled({mode,location,pin,port:await freePort()},()=>({cli}))
  try{
   const api=origin+'/api/v1/'
   assert.equal((await fetch(api+'cli-status')).status,401)
   const session=await fetch(api+'session',{method:'POST',headers:{origin,'content-type':'application/json'},
    body:JSON.stringify({name:'probe',password,...(mode==='init'?{firstRun:true}:{})})})
   assert.equal(session.status,200)
   const headers={origin,cookie:session.headers.get('set-cookie').split(';')[0]}
   const response=await fetch(api+'cli-status?codex=untrusted&zcode=untrusted',{headers})
   assert.equal(response.status,200)
   const {items}=await response.json()
   for(const id of Object.keys(cli)){
    const row=items.find(item=>item.id===id)
    assert(row?.available,id+' unavailable')
    assert.match(row.version,/^\d+\.\d+/)
    assert(!JSON.stringify(items).includes(cli[id]))
    console.log(mode,id,row.version)
   }
   const instances=await fetch(api+'agent-instances',{headers})
   assert.equal(instances.status,200)
   const observation=await instances.json()
   assert(Array.isArray(observation.rows))
   console.log(mode,'instances',observation.status,observation.rows.length)
  }finally{await stop()}
 }
 console.log('R91_INSTALLED_CLI_INVENTORY_PASS')
}else{
 const root=mkdtempSync(join(realpathSync(tmpdir()),'r91-cli-'))
 try{
  const dest=join(root,'install'),location=join(root,'db')
  const result=execFileSync(process.execPath,['scripts/v220/package/stage.mjs',dest],{encoding:'utf8'})
  const {pin}=JSON.parse(result.trim().split('\n').at(-1))
  // The installed SQLite native module stays loaded until the child exits on Windows.
  const run=spawnSync(process.execPath,[fileURLToPath(import.meta.url),'--child',root,dest,location,pin],{stdio:'inherit',timeout:120000})
  if(run.error)throw run.error
  assert.equal(run.status,0,'installed CLI child failed')
 }finally{rmSync(root,{recursive:true,force:true,maxRetries:50,retryDelay:100})}
}

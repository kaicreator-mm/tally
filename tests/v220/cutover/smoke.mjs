import {spawn,spawnSync} from 'node:child_process'
import {createServer} from 'node:net'
import {randomUUID} from 'node:crypto'
import {once} from 'node:events'
import {createInterface} from 'node:readline'
import {join} from 'node:path'
import {mkdirSync,mkdtempSync,readFileSync,rmSync,writeFileSync,realpathSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {fileURLToPath} from 'node:url'
import assert from 'node:assert/strict'
import {childEnv} from '../../../scripts/v220/verify-env.mjs'
import {verify} from '../../../scripts/v220/package/integrity.mjs'
const repo=fileURLToPath(new URL('../../../',import.meta.url))
export async function installed(browser=false){
 const root=realpathSync.native(mkdtempSync(join(tmpdir(),'tally-stage-'))),out=join(root,'install'),db=join(root,'data')
 const node=process.execPath,entry=join(out,'scripts/v220/package/start.mjs')
 const env=childEnv({PATH:process.env.PATH,HOME:root,TEMP:root,TMP:root,SystemRoot:process.env.SystemRoot})
 const isolated={cwd:root,env,encoding:'utf8',timeout:24000}
 let child
 async function start(mode,pin){
  const s=createServer()
  s.listen(0,'127.0.0.1');await once(s,'listening')
  const port=String(s.address().port)
  await new Promise(r=>s.close(r))
  child=spawn(node,[entry,mode,db,port,pin],{...isolated,stdio:['pipe','pipe','inherit']})
  const lines=createInterface({input:child.stdout})
  const line=await lines[Symbol.asyncIterator]().next()
  assert.ok(line.value,'installed host exited before ready')
  const ready=JSON.parse(line.value)
  assert.equal(ready.pin,pin)
  assert.equal(ready.generation,1)
  assert.equal(ready.origin,'http://127.0.0.1:'+port)
  return ready.origin
 }
 async function stop(){
  const wait=once(child,'exit')
  child.stdin.end()
  assert.deepEqual(await wait,[0,null])
  child=undefined
 }
 try{
  const packed=spawnSync(node,[join(repo,'scripts/v220/package/stage.mjs'),out],isolated)
  assert.equal(packed.status,0,packed.stderr?.slice(-620))
  const {pin,files}=JSON.parse(packed.stdout.trim().split('\n').at(-1))
  verify(out,pin)
  const manifest=JSON.parse(readFileSync(join(out,'integrity.json')))
  assert.equal(manifest.files.length,files)
  assert.equal(manifest.files.some(([p])=>/^(experiments|web\/v2|tests|\.git)\/|^packages\/.*\.mjs$|\.tgz$|\.map$/.test(p)&&!p.startsWith('node_modules/')),false)
  const first=await start('init',pin)
  const page=await fetch(first+'/app/')
  assert.equal(page.status,200)
  assert.match(await page.text(),/\/app\/assets\//)
  if(browser){
   // Use a disposable browser profile. Never forward the operator's AppData.
   const profile=process.platform==='win32'?{APPDATA:join(root,'Roaming'),LOCALAPPDATA:join(root,'Local'),USERPROFILE:root}:{}
   if(profile.APPDATA&&profile.LOCALAPPDATA){mkdirSync(profile.APPDATA);mkdirSync(profile.LOCALAPPDATA)}
   const proof=spawnSync(process.env.PYTHON??'python3',[join(repo,'tests/v220/journeys/browser.py')],{
    ...isolated,env:{...env,...profile,CHROMIUM_PATH:process.env.CHROMIUM_PATH,TALLY_EMPTY_TEST_ORIGIN:first}})
   assert.equal(proof.status,0,(proof.stdout+proof.stderr).slice(-900))
   assert.match(proof.stdout,/FIRST_RUN_PROJECT_VERSION_CHAT_REOPEN_OK/)
  }else{
   const r=await fetch(first+'/api/v1/session',{method:'POST',headers:{origin:first,'content-type':'application/json'},
    body:JSON.stringify({name:'local',password:randomUUID(),firstRun:true})})
   assert.equal(r.status,200)
   const cookie=r.headers.get('set-cookie').split(';')[0],{session}=await r.json()
   const headers={cookie,origin:first,'x-csrf-token':session.csrfToken,'content-type':'application/json'}
   const create=await fetch(first+'/api/v1/projects',{method:'POST',headers,body:JSON.stringify({schemaVersion:1,
    action:'createProject',commandId:randomUUID(),expectedRevision:0,scope:{kind:'GLOBAL'},payload:{name:'Installed'}})})
   assert.equal(create.status,202)
   await stop()
   const endpoint=await start('open',pin)
   const back=await fetch(endpoint+'/api/v1/projects',{headers:{cookie}})
   assert.equal(back.status,200)
   assert.deepEqual((await back.json()).data.map(x=>x.name),['Installed'])
  }
  await stop()
  writeFileSync(join(out,'web/index.html'),'unexpected')
  assert.throws(()=>verify(out,pin),/UNVERIFIED_PACKAGE/)
  const bad=spawnSync(node,[entry,'open',db,'19171',pin],isolated)
  assert.notEqual(bad.status,0)
  assert.match(bad.stderr,/UNVERIFIED_PACKAGE/)
  return {pin,files,browser,restored:!browser,driftRefused:true}
 }finally{
  if(child&&child.exitCode===null){const end=once(child,'exit');child.kill();await end}
  rmSync(root,{recursive:true,force:true})
 }
}
if(process.argv[1]===fileURLToPath(import.meta.url))console.log(JSON.stringify(await installed(process.argv.includes('--browser'))))

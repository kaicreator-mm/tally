// From the candidate root, run node --test ../review-W01-red.mjs.
// Can also run after copying into tests/v220/nodes/W01/ (all imports are relative to W01).
import test from 'node:test'
import assert from 'node:assert/strict'
import {pathToFileURL} from 'node:url'
import {resolve} from 'node:path'
const here=pathToFileURL(resolve('tests/v220/nodes/W01')+'/')
const {fakeHttp,ok,P_Q,session,settle,versionsRead}=await import(new URL('./fixtures.mjs',here))
const {createShell,createHashRoutePort}=await import(new URL('../../../../apps/tally-web/src/shell/index.ts',here))
const {taskHref}=await import(new URL('../../../../apps/tally-web/src/features/v220/workbench/index.ts',here))
async function start(){
  const http=fakeHttp()
  http.on('GET','/session',ok({session:session()}))
  http.on('GET','/projects',ok(P_Q))
  for(const p of ['p','q'])http.on('GET','/projects/'+p+'/versions',ok(versionsRead(p,'v1','v2')))
  const writes=[]
  let hash='#/workbench',changed
  const routePort=createHashRoutePort({getHash:()=>hash,setHash:h=>{writes.push(h);hash=h},addEventListener:(_,fn)=>changed=fn,removeEventListener:()=>{}})
  const shell=createShell({http,routePort})
  shell.start();await settle()
  return {shell,writes,hash:()=>hash,click:async href=>{hash=href;changed();await settle()}}
}
const link=(projectId,versionId)=>taskHref({projectId,versionId,phase:'implementation',taskId:'D2'})
for(const [from,p,v] of [[null,'p','v1'],['p','q','v1'],['p','p','v2'],['p','p','v1']]){
  test('task deep link survives '+(from??'no selection')+' -> '+p+'/'+v,async()=>{
    const app=await start()
    if(from){await app.shell.selectProject(from);await app.shell.selectVersion('v1')}
    const href=link(p,v)
    await app.click(href)
    assert.deepEqual(app.shell.getState().selection,{projectId:p,versionId:v})
    assert.equal(app.hash(),href)
  })
}
test('manual picker changes must clear the old taskId',async()=>{
  const app=await start()
  await app.shell.selectProject('p');await app.shell.selectVersion('v1')
  await app.click(link('p','v1'))
  assert.equal(app.hash(),link('p','v1'))
  await app.shell.selectVersion('v2')
  assert.equal(app.hash(),'#/implementation?projectId=p&versionId=v2')
  await app.click(link('p','v2'))
  await app.shell.selectProject('q')
  assert.equal(app.hash(),'#/implementation?projectId=q')
})

test('component links survive restore and clear the release on version change',async()=>{
 const app=await start()
 const url='#/components?projectId=p&versionId=v1&component=CSV&release=2'
 await app.click(url)
 assert.equal(app.hash(),url)
 assert.equal(app.shell.getState().route.release,'2')
 await app.shell.selectVersion('v2')
 assert.equal(app.hash(),'#/components?projectId=p&versionId=v2')
})

test('a complete settings link does not insert intermediate history entries',async()=>{
 const app=await start()
 await app.click('#/projects')
 app.writes.length=0
 const href='#/settings?projectId=p&versionId=v2'
 await app.click(href)
 assert.equal(app.hash(),href)
 assert.deepEqual(app.writes,[])
 await app.click('#/projects')
 assert.equal(app.hash(),'#/projects')
})

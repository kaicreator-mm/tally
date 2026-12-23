// DEPLOY and runtime: content-addressed pins with sha256 manifests, a controlled node:http static
// server (CSP on every response, /healthz with the real pin), port-occupancy behavior, stop-only-self,
// health failure, rollback with verified sha256, and cold reopen from disk.
import test from 'node:test'
import assert from 'node:assert/strict'
import {createServer} from 'node:http'
import {get} from 'node:http'
import {readFileSync} from 'node:fs'
import {join} from 'node:path'
import {once} from 'node:events'
import {deployedProject,fullProject,validFiles,fakeModel,tmpRun} from './fixtures.mjs'
import {openSimulationProject,sha256,startStaticServer,probeHealth} from '../../../../apps/tally-host/src/simulation-project/index.ts'

const httpGet=(port,path='/')=>new Promise((resolve,reject)=>{
  const req=get({host:'127.0.0.1',port,path,timeout:2000},res=>{
    const chunks=[];res.on('data',c=>chunks.push(c))
    res.on('end',()=>resolve({status:res.statusCode,headers:res.headers,body:Buffer.concat(chunks).toString('utf8')}))
  })
  req.on('error',reject);req.on('timeout',()=>{req.destroy();reject(new Error('timeout'))})
})

test('deploy writes a sha256 manifest and the server serves exactly those bytes with CSP',async t=>{
  const {sim,pin}=await deployedProject(t)
  const artifacts=sim.deployArtifacts()
  assert.equal(artifacts.pin,pin)
  assert.match(pin,/^[0-9a-f]{16}$/,'pin is content-addressed')
  assert.deepEqual([...artifacts.files.map(f=>f.path)].sort(),['app.js','csv.js','index.html','styles.css'])
  for(const f of artifacts.files){
    const onDisk=readFileSync(join(artifacts.deployDir,pin,f.path))
    assert.equal(sha256(onDisk),f.sha256,f.path+' manifest sha256 must match the pinned bytes')
  }
  const manifest=JSON.parse(readFileSync(join(artifacts.deployDir,pin,'manifest.json'),'utf8'))
  assert.equal(manifest.manifestSha256,artifacts.manifestSha256)
  assert.equal(manifest.pin,pin)
  const started=await sim.serveStart({host:'127.0.0.1',port:0})
  assert.equal(started.ok,true,started.reasons?.join(','))
  const port=started.port
  const index=await httpGet(port,'/')
  assert.equal(index.status,200)
  assert.equal(index.body,validFiles()['index.html'])
  assert.equal(index.headers['content-type'],'text/html; charset=utf-8')
  assert.equal(index.headers['content-security-policy'],"default-src 'self'; connect-src 'none'")
  assert.equal(index.headers['x-content-type-options'],'nosniff')
  const css=await httpGet(port,'/styles.css')
  assert.equal(css.headers['content-type'],'text/css; charset=utf-8')
  // /healthz answers with the real deployed pin, not a canned string.
  const healthBody=await httpGet(port,'/healthz')
  assert.equal(healthBody.status,200)
  assert.equal(JSON.parse(healthBody.body).pin,pin)
  // Hostile requests are answered by the server itself, never the filesystem: the status is a
  // refusal (400 when the raw path keeps hostile characters, 404 after URL dot-segment
  // normalization) and the manifest whitelist means no other path can ever serve bytes.
  const traversal=await httpGet(port,'/%2e%2e/etc/passwd')
  assert.ok(traversal.status===400||traversal.status===404,'encoded traversal must be refused, got '+String(traversal.status))
  assert.ok(traversal.body==='not found\n'||traversal.body==='bad path\n','a refused path never leaks file bytes')
  assert.equal((await httpGet(port,'/index.html%%')).status,400,'invalid percent-encoding is refused')
  assert.equal((await httpGet(port,'/csv.test.mjs')).status,404,'the model test file is not served')
  assert.equal((await httpGet(port,'/unknown.js')).status,404)
  const badMethod=await new Promise((resolve,reject)=>{
    const req=get({host:'127.0.0.1',port,path:'/',method:'POST',timeout:2000},res=>{res.resume();res.on('end',()=>resolve(res.statusCode))})
    req.on('error',reject);req.on('timeout',()=>{req.destroy();reject(new Error('timeout'))})
  })
  assert.equal(badMethod,405)
  await sim.serveStop()
})

test('EADDRINUSE is refused: the module never replaces the existing listener',async t=>{
  const {sim}=await deployedProject(t)
  const blocker=createServer((_req,res)=>res.end('blocker'))
  blocker.listen(0,'127.0.0.1')
  await once(blocker,'listening')
  const port=blocker.address().port
  const first=await sim.serveStart({host:'127.0.0.1',port})
  assert.equal(first.ok,false,'a busy port must not be taken over')
  assert.deepEqual(first.reasons,['LISTEN_EADDRINUSE'])
  const still=await httpGet(port,'/')
  assert.equal(still.body,'blocker','the original listener is untouched')
  // Retry on a free port still works after the refused attempt.
  const retry=await sim.serveStart({host:'127.0.0.1',port:0})
  assert.equal(retry.ok,true,retry.reasons?.join(','))
  await sim.serveStop()
  await new Promise(done=>blocker.close(done))
})

test('stop only stops itself; another server is unaffected',async t=>{
  const a=await deployedProject(t)
  const startedA=await a.sim.serveStart({host:'127.0.0.1',port:0})
  assert.equal(startedA.ok,true)
  const other=createServer((_req,res)=>res.end('other'))
  other.listen(0,'127.0.0.1')
  await once(other,'listening')
  const otherPort=other.address().port
  await a.sim.serveStop()
  await assert.rejects(()=>httpGet(startedA.port,'/'),{code:'ECONNREFUSED'})
  const still=await httpGet(otherPort,'/')
  assert.equal(still.body,'other')
  const stopAgain=await a.sim.serveStop()
  assert.equal(stopAgain.ok,false,'stopping twice is a refusal, not a fake success')
  assert.deepEqual(stopAgain.reasons,['NOT_RUNNING'])
  await new Promise(done=>other.close(done))
})

test('health fails honestly when nothing is listening, and waitHealthy times out',async t=>{
  const {sim,pin}=await deployedProject(t)
  const down=await sim.health()
  assert.equal(down.ok,false)
  assert.deepEqual(down.reasons,['NOT_RUNNING'])
  const started=await sim.serveStart({host:'127.0.0.1',port:0})
  const up=await sim.health({timeoutMs:1500})
  assert.equal(up.ok,true)
  assert.equal(up.pin,pin)
  await sim.serveStop()
  const refused=await sim.health({timeoutMs:1000})
  assert.equal(refused.ok,false)
  assert.deepEqual(refused.reasons,['NOT_RUNNING'],'a stopped server is reported, not faked')
  // Probe level: a genuinely dead port answers a real socket-level error (ECONNREFUSED, or an
  // immediate ECONNRESET depending on the Windows loopback stack).
  const probe=await probeHealth(started.port,'/healthz',1000)
  assert.equal(probe.ok,false)
  assert.ok(probe.reasons[0].startsWith('HEALTH_ECONN'),probe.reasons[0])
  const waited=await sim.waitUntilHealthy({timeoutMs:600,intervalMs:100})
  assert.equal(waited.ok,false,'cannot fake health of a stopped server')
})

test('rollback refuses fake targets, and a verified previous pin re-serves after rollback',async t=>{
  const {sim,pin}=await deployedProject(t)
  const store=sim.deploymentStore()
  const started=await sim.serveStart({host:'127.0.0.1',port:0})
  assert.equal(started.ok,true)
  assert.equal(started.pin,pin)
  // No previous deployment exists: an honest refusal, not a fake switch.
  const none=sim.rollbackTo()
  assert.equal(none.ok,false)
  assert.deepEqual(none.reasons,['NO_ROLLBACK_TARGET'])
  // An unverifiable pin directory can never be restored.
  const fake=sim.rollbackTo('0'.repeat(16))
  assert.equal(fake.ok,false)
  assert.ok(fake.reasons.some(r=>r.startsWith('ROLLBACK_TARGET_UNVERIFIABLE')))
  // Refusals leave the running server and the active pin untouched.
  assert.equal((await sim.health({timeoutMs:1500})).pin,pin)
  assert.equal((await httpGet(started.port,'/styles.css')).body,validFiles()['styles.css'])
  await sim.serveStop()
  // Store level: a second deployment with changed bytes, then a verified rollback switch.
  const changed=validFiles({'styles.css':'body{background:#222}\n'})
  const second=store.deployFromBytes({files:changed,commit:store.active().manifest.commit,
    tree:store.active().manifest.tree,now:Date.now()+1})
  assert.equal(second.ok,true)
  assert.notEqual(second.pin,pin)
  const serveSecond=await startStaticServer({store,host:'127.0.0.1',port:0})
  assert.equal(serveSecond.ok,true)
  assert.equal((await httpGet(serveSecond.port,'/styles.css')).body,changed['styles.css'])
  const rolled=store.rollbackTo(pin)
  assert.equal(rolled.ok,true,rolled.reasons?.join(','))
  assert.equal(rolled.to,pin)
  await serveSecond.server.stop()
  const serveFirst=await startStaticServer({store,host:'127.0.0.1',port:0})
  assert.equal(serveFirst.ok,true)
  assert.equal((await httpGet(serveFirst.port,'/styles.css')).body,validFiles()['styles.css'])
  await serveFirst.server.stop()
})

test('cold reopen: phase, attempts, lastTest, deployment and events survive a restart',async t=>{
  const {sim,runDir,pin}=await deployedProject(t)
  const started=await sim.serveStart({host:'127.0.0.1',port:0})
  const port=started.port
  assert.equal((await httpGet(port,'/healthz')).status,200)
  await sim.serveStop()
  const eventsBefore=sim.events().length
  // Reopen from the same runDir with a fresh model fixture (never used on DONE).
  const reopened=openSimulationProject({runDir,model:fakeModel([])})
  assert.equal(reopened.ok,true,reopened.reasons?.join(','))
  const sim2=reopened.value
  assert.equal(sim2.state().phase,'DONE')
  assert.equal(sim2.state().deployedPin,pin)
  assert.equal(sim2.state().testedAttempt,1)
  assert.equal(sim2.events().length,eventsBefore,'events.jsonl restores the evidence log')
  assert.ok(sim2.specArtifacts()?.responseId)
  assert.equal(sim2.buildArtifacts()?.commit,sim.buildArtifacts()?.commit)
  assert.equal(sim2.testArtifacts()?.exitCode,0)
  assert.equal(sim2.deployArtifacts()?.pin,pin)
  // The server is not auto-restarted; starting it again serves the restored pin and passes health.
  const refused=await sim2.health()
  assert.equal(refused.ok,false)
  const restart=await sim2.serveStart({host:'127.0.0.1',port:0})
  assert.equal(restart.ok,true,restart.reasons?.join(','))
  const healthy=await sim2.waitUntilHealthy({timeoutMs:4000,intervalMs:100})
  assert.equal(healthy.ok,true,healthy.reasons?.join(','))
  assert.equal(healthy.pin,pin)
  const served=await sim2.verifyServed()
  assert.equal(served.ok,true,served.reasons?.join(','))
  await sim2.serveStop()
})

test('cold reopen refuses tampered evidence instead of trusting it',async t=>{
  const {sim,runDir}=await fullProject(t)
  await sim.implement({files:validFiles()})
  await sim.runTests()
  const state=JSON.parse(readFileSync(join(runDir,'state.json'),'utf8'))
  // Tamper with the TAP log on disk.
  const logPath=join(runDir,'03-test','attempt-1.tap.log')
  const {writeFileSync}=await import('node:fs')
  writeFileSync(logPath,Buffer.from('tampered tap'))
  const reopened=openSimulationProject({runDir,model:fakeModel([])})
  assert.equal(reopened.ok,false,'a tampered test log must block reopen')
  assert.ok(reopened.reasons.some(r=>r==='TAP_LOG_DIGEST_DRIFT'||r==='TAP_LOG_MISSING'))
  void state
})

test('reopen of an unknown directory fails with clear reasons, never a fake project',async t=>{
  const dir=tmpRun(t,'empty')
  const r=openSimulationProject({runDir:dir,model:fakeModel([])})
  assert.equal(r.ok,false)
  assert.deepEqual(r.reasons,['NO_SNAPSHOT'])
})

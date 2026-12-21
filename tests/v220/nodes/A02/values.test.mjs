import test from 'node:test'
import assert from 'node:assert/strict'
import * as c from '../../../../packages/tally-contracts/src/index.ts'
const evidence={schemaVersion:1,subject:'validator-1',commit:'a'.repeat(40),tree:'b'.repeat(40),contractRevision:'c7',
  obligation:'unit',target:'T1',environment:'linux-node24',run:'r9'}
const profile={schemaVersion:1,profileId:'p1',revision:2,source:'CODEX_CLI',model:'gpt-x',parameters:{reasoning:'low'},
  inputLimit:8192,timeoutSec:120,credentialRef:'cred://models/1',enabled:true}
const local={...profile,source:'LOCAL_COMPAT',endpoint:{host:'127.0.0.1',port:8080,path:'/v1'}}
const key={projectId:'P',versionId:'v1',phase:'implementation',taskId:'D2'}
const refused=(parse,value)=>{const r=parse(value);assert.equal(r.ok,false);return r.error.path}

test('evidence is keyed by subject, commit, tree, contract, obligation, target, environment and run',()=>{
  const r=c.parseEvidenceKey(evidence)
  assert.equal(r.ok,true)
  assert.deepEqual(Object.keys(r.value).sort(),['commit','contractRevision','environment','obligation','run','schemaVersion','subject','target','tree'])
})
test('short, uppercase, mixed or partial Git identities are refused',()=>{
  assert.equal(refused(c.parseEvidenceKey,{...evidence,commit:'abc'}),'commit')
  assert.equal(refused(c.parseEvidenceKey,{...evidence,commit:'A'.repeat(40)}),'commit')
  assert.equal(refused(c.parseEvidenceKey,{...evidence,commit:'a'.repeat(41)}),'commit')
  assert.equal(refused(c.parseEvidenceKey,{...evidence,tree:'c'.repeat(64)}),'tree')
  assert.equal(refused(c.parseEvidenceKey,{...evidence,run:' '}),'run')
  assert.equal(refused(c.parseEvidenceKey,{...evidence,proof:'signed'}),'$')
  assert.equal(c.parseEvidenceKey({...evidence,commit:'c'.repeat(64),tree:'d'.repeat(64)}).ok,true)
})
test('a profile keeps an opaque credential reference and bounded limits',()=>{
  const r=c.parseProfile(profile)
  assert.deepEqual([r.ok,r.value.credentialRef,r.value.inputLimit,r.value.timeoutSec,r.value.source,r.value.endpoint],
    [true,'cred://models/1',8192,120,'CODEX_CLI',undefined])
  assert.deepEqual(c.parseProfile(local).value.endpoint,{host:'127.0.0.1',port:8080,path:'/v1'})
  assert.equal(c.parseProfile({...profile,source:'OFF'}).ok,true)
})
test('the local-compat endpoint is pinned to loopback, a legal port and /v1',()=>{
  for(const [endpoint,path] of [[{host:'localhost',port:8080,path:'/v1'},'endpoint'],[{host:'127.0.0.1',port:0,path:'/v1'},'endpoint.port'],
    [{host:'127.0.0.1',port:65536,path:'/v1'},'endpoint.port'],[{host:'127.0.0.1',port:8080,path:'/v2'},'endpoint'],
    [{host:'10.0.0.5',port:8080,path:'/v1'},'endpoint'],[{host:'127.0.0.1',port:8080.5,path:'/v1'},'endpoint.port'],
    [{host:'127.0.0.1',port:8080,path:'/v1',token:'x'},'endpoint']])
    assert.equal(refused(c.parseProfile,{...local,endpoint}),path,JSON.stringify(endpoint))
  assert.equal(refused(c.parseProfile,{...profile,source:'LOCAL_COMPAT'}),'endpoint')
  assert.equal(refused(c.parseProfile,{...local,source:'CODEX_CLI'}),'endpoint')
})
test('model names, limits, timeouts and raw credentials are refused',()=>{
  for(const model of ['','a'.repeat(49),'-lead','has space','模型'])assert.equal(refused(c.parseProfile,{...profile,model}),'model')
  for(const inputLimit of [0,2048,'8192'])assert.equal(refused(c.parseProfile,{...profile,inputLimit}),'inputLimit')
  for(const timeoutSec of [9,601,10.5,'120'])assert.equal(refused(c.parseProfile,{...profile,timeoutSec}),'timeoutSec')
  assert.equal(refused(c.parseProfile,{...profile,credentialRef:'sk-'+'A'.repeat(20)}),'credentialRef')
  assert.equal(refused(c.parseProfile,{...profile,credentialRef:'ghp_'+'A'.repeat(20)}),'credentialRef')
  assert.equal(refused(c.parseProfile,{...profile,parameters:{token:'Bearer abc'}}),'parameters.token')
  assert.equal(refused(c.parseProfile,{...profile,parameters:{nested:{a:1}}}),'parameters.nested')
  assert.equal(refused(c.parseProfile,{...profile,source:'REMOTE'}),'source')
  assert.equal(refused(c.parseProfile,{...profile,enabled:'yes'}),'enabled')
  assert.equal(refused(c.parseProfile,{...profile,revision:-1}),'revision')
  assert.equal(refused(c.parseProfile,{...profile,extra:1}),'$')
  assert.equal(c.parseProfile({...profile,credentialRef:undefined}).ok,false)
})
test('an unscheduled intent is not a Task until it is bound to a version',()=>{
  assert.equal(c.parseTaskKey(key).ok,true)
  for(const [diff,path] of [[{versionId:null},'versionId'],[{versionId:''},'versionId'],[{phase:'planning'},'phase'],
    [{taskId:' '},'taskId'],[{projectId:'P',rev:1},'$']])
    assert.equal(refused(c.parseTaskKey,{...key,...diff}),path)
  assert.deepEqual([...c.PHASES],['requirements','architecture','implementation','testing','operations'])
  assert.equal(c.parsePhase('operations').ok,true)
  assert.equal(c.parsePhase('Operations').ok,false)
})

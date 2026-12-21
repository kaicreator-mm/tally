// The decision table of CORE §3 as one pure function: forced revocation and disable, project OFF,
// a lawful project PIN, then the inherited global revision. Nothing degrades to another profile.
import test from 'node:test'
import assert from 'node:assert/strict'
import {NOW,load} from './fixtures.mjs'

const rev=(n,extra={})=>({schemaVersion:1,profileId:'p1',revision:n,source:'LOCAL_COMPAT',model:'m1',parameters:{},inputLimit:8192,
  timeoutSec:60,credentialRef:'cred_local_1',enabled:true,endpoint:{host:'127.0.0.1',port:8000+n,path:'/v1'},configDigest:'d'+n,
  checkId:'check_'+n,savedBy:'id_0001',savedAt:NOW,...extra})
const line=(latest,extra={})=>{
  const revisions={}
  for(let n=1;n<=latest;n++)revisions[n]=rev(n,extra[n]??{})
  return {profileId:'p1',latest,revisions}
}
const INHERIT={projectId:'proj',revision:3,mode:'INHERIT',pin:null,boundBy:'id_0001',boundAt:NOW}
const PIN=(revision,policyRevision=1)=>({projectId:'proj',revision:policyRevision,mode:'PIN',pin:{profileId:'p1',revision},boundBy:'id_0001',boundAt:NOW})
const OFF={projectId:'proj',revision:1,mode:'OFF',pin:null,boundBy:'id_0001',boundAt:NOW}
const BASE=['reach','identity','model']
const facts=(over={})=>({access:'write',policy:INHERIT,line:line(2),credential:true,approved:true,check:{checkId:'check_2',probes:BASE},
  needs:{},...over})
const unavailable=(reason,action,policyRevision=3)=>({kind:'unavailable',code:'MODEL_UNAVAILABLE',reason,action,policyRevision})
const uses=(source,revision,policyRevision=3)=>({kind:'use',source,profile:rev(revision),policyRevision,checkId:'check_2'})

const table=[
  ['no profile was ever saved: OFF by default, the entry repairs it, and the project policy is not consulted',
    facts({line:null,policy:OFF}),unavailable('NOT_CONFIGURED','saveProfile',1)],
  ['the subject holds no access to the project now: revoked before any other rule, even under a lawful PIN',
    facts({access:null,policy:PIN(1)}),unavailable('ACCESS_REVOKED',null,1)],
  ['project OFF resolves OFF although a valid global revision exists',facts({policy:OFF}),unavailable('PROJECT_OFF','bindPolicy',1)],
  ['a lawful PIN resolves exactly the revision it names, not the newest one',facts({policy:PIN(1)}),
    {kind:'use',source:'PIN',profile:rev(1),policyRevision:1,checkId:'check_2'}],
  ['a PIN to a revision the host never saved is invalid and does not fall back to inheriting',
    facts({policy:PIN(9)}),unavailable('PIN_INVALID','bindPolicy',1)],
  ['no bound policy and nothing saved: the project is judged at policy revision zero',facts({line:null,policy:null}),unavailable('NOT_CONFIGURED','saveProfile',0)],
  ['no bound policy and no access: revoked at policy revision zero',facts({access:null,policy:null}),unavailable('ACCESS_REVOKED',null,0)],
  ['INHERIT takes the global revision',facts({policy:INHERIT}),uses('INHERIT',2)],
  ['no bound policy is the inherited default',facts({policy:null}),uses('INHERIT',2,0)],
  ['forced disable outranks a lawful PIN: the newest revision disabled makes a PIN to an enabled older revision unavailable',
    facts({policy:PIN(1),line:line(3,{3:{enabled:false}})}),unavailable('PROFILE_DISABLED','saveProfile',1)],
  ['forced disable outranks the inherited revision likewise',facts({line:line(3,{3:{enabled:false}})}),unavailable('PROFILE_DISABLED','saveProfile')],
  ['a revision that is off by itself is off, even when a newer one is enabled',facts({policy:PIN(2),line:line(3,{2:{source:'OFF'}})}),
    unavailable('PROFILE_DISABLED','saveProfile',1)],
  ['the global revision naming a revision that is not stored is invalid, not inherit-from-what-exists',
    facts({line:{profileId:'p1',latest:7,revisions:{1:rev(1),2:rev(2)}}}),unavailable('GLOBAL_INVALID','saveProfile')],
  ['a credential that cannot be injected now leaves the profile unavailable',facts({credential:false}),unavailable('CREDENTIAL_UNAVAILABLE','saveProfile')],
  ['a binding whose approval the host withdrew is a revoked service, judged before any check',facts({approved:false}),unavailable('NOT_APPROVED','approveBinding')],
  ['no valid check leaves the profile unavailable',facts({check:null}),unavailable('CHECK_STALE','checkProfile')],
  ['a need the check did not verify is a missing capability',facts({needs:{generation:true},check:{checkId:'c',probes:BASE}}),
    unavailable('CAPABILITY_MISSING','checkProfile')],
  ['the same need is met by a check that verified it',
    facts({needs:{generation:true,tools:true},check:{checkId:'c',probes:[...BASE,'generation','tools']}}),
    {kind:'use',source:'INHERIT',profile:rev(2),policyRevision:3,checkId:'c'}],
  ['input beyond the effective limit is refused with the limit named, after the profile is otherwise usable',
    facts({needs:{inputTokens:16384}}),{kind:'unavailable',code:'CONTEXT_INSUFFICIENT',reason:'CONTEXT_INSUFFICIENT',action:null,policyRevision:3,
      limit:8192}],
]

test('the decision table resolves in the order of CORE §3, one rule at a time',async()=>{
  const {decide}=await load('model-policy/index.ts')
  for(const [name,input,expected] of table)assert.deepEqual(decide(input),expected,name)
})

test('the first rule that applies wins: each rule is placed above the ones it outranks',async()=>{
  const {decide}=await load('model-policy/index.ts')
  const reason=f=>decide(f).reason
  // Revoked beats OFF, PIN, inherit, disable, credential and check.
  const revoked={access:null,policy:OFF,line:line(1,{1:{enabled:false}}),credential:false,approved:true,check:null}
  assert.equal(reason(revoked),'ACCESS_REVOKED')
  assert.equal(reason({...revoked,access:'read'}),'PROJECT_OFF','project OFF beats disable, credential and check')
  assert.equal(reason({...revoked,access:'read',policy:PIN(9)}),'PIN_INVALID','an invalid pin is named before the profile is judged')
  assert.equal(reason({...revoked,access:'read',policy:PIN(1)}),'PROFILE_DISABLED','disable beats credential and check')
  assert.equal(reason({...revoked,access:'read',policy:PIN(1),line:line(1)}),'CREDENTIAL_UNAVAILABLE','credential beats check')
  assert.equal(reason({...revoked,access:'read',policy:PIN(1),line:line(1),credential:true}),'CHECK_STALE')
  assert.equal(reason({...revoked,access:'read',policy:PIN(1),line:line(1),credential:true,approved:false}),'NOT_APPROVED','an approval judged before the check')
})

test('a request outside any project judges only the inherited revision',async()=>{
  const {decide}=await load('model-policy/index.ts')
  assert.equal(decide(facts({access:undefined,policy:null})).policyRevision,null)
  assert.deepEqual(decide(facts({access:undefined,policy:null,line:null})),unavailable('NOT_CONFIGURED','saveProfile',null))
})

test('the probes a request needs are fixed by the source of the profile: a local endpoint is asked for reach, identity and model, a CLI for its version',async()=>{
  const {requiredProbes}=await load('model-policy/index.ts')
  assert.deepEqual(requiredProbes('LOCAL_COMPAT',{}),BASE)
  assert.deepEqual(requiredProbes('LOCAL_COMPAT',{generation:true}),[...BASE,'generation'])
  assert.deepEqual(requiredProbes('LOCAL_COMPAT',{tools:true,inputTokens:10}),[...BASE,'tools'])
  assert.deepEqual(requiredProbes('CODEX_CLI',{generation:true}),['version','generation'])
})

test('decide is pure: it reads the facts and changes none of them',async()=>{
  const {decide}=await load('model-policy/index.ts')
  const input=facts({policy:PIN(1),needs:{inputTokens:10}})
  const before=structuredClone(input)
  const first=decide(input),second=decide(input)
  assert.deepEqual(input,before)
  assert.deepEqual(first,second)
})

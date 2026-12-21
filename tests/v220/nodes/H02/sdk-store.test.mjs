// The SDK store switch. The SDK's own workflow store is opened by create-new once, on an explicit
// first creation, and by open-known afterwards against an identity kept outside the store.
import test from 'node:test'
import assert from 'node:assert/strict'
import {existsSync,readFileSync,rmSync,writeFileSync} from 'node:fs'
import {join} from 'node:path'
import {pathToFileURL} from 'node:url'
import {fingerprints,host,load,scratch} from './fixtures.mjs'

const SDK=await import(pathToFileURL(join(host,'node_modules/@kaicreator/domain-harness/dist/index.js')).href)
const ok=value=>({kind:'accepted',value})
const deny=code=>({kind:'rejected',code})
const take=reply=>{if(reply.kind!=='accepted')throw Error(reply.code);return reply.value}

// A declared memory domain and a host policy, as an application that uses the durable workflow
// store would hand them over. Values are test input.
const integer={id:'cents',version:1,encode:value=>value,
  decode:value=>typeof value==='number'&&Number.isSafeInteger(value)&&value>=0?ok(value):deny('SCOPE_DENIED')}
const scope={kind:'user',id:'probe'}
const domain={id:'catalog',pin:'v1',fields:{budget:{codec:integer,scopes:['user'],maxEntries:8,retentionMs:60000,
  confirm:c=>c.origin==='user'&&c.provenance[0]?.sourceId==='budget'
    ?ok({value:c.value,confirmation:{status:'confirmed',source:c.provenance[0]}}):deny('SCOPE_DENIED')}}}
const declarations=SDK.DurableRebindManifest.declare(r=>r.memory(domain))

function input(space,{enabled=true,hostConfirms=true}={}){
  return {enabled,namespace:'tally',storeId:'probe',declarations,
    path:join(space.directory,'workflows.sqlite'),identityFile:join(space.directory,'workflow-identity.json'),
    policy:{currentOwner:()=>({id:'host',hostId:'local',processId:process.pid,incarnationNonce:'one'}),
      authorize:()=>ok(undefined),trustedNow:()=>ok({wallMs:1000,sourceId:'host-clock'}),
      confirmContinuity:hostConfirms?()=>ok(undefined):()=>deny('SCOPE_DENIED'),
      verifyCurrentness:async()=>deny('SCOPE_DENIED'),confirmExclusiveMaintenance:()=>ok(undefined),confirmFormerStopped:()=>deny('SCOPE_DENIED')}}
}

test('a switched-off SDK store is never opened and never created',async()=>{
  const space=scratch()
  try{
    const {createSdkStore,openKnownSdkStore}=await load()
    const options=input(space,{enabled:false})
    assert.deepEqual(await createSdkStore(options),{kind:'disabled'})
    assert.deepEqual(await openKnownSdkStore(options),{kind:'disabled'})
    assert.deepEqual(space.files(),[])
  }finally{space.remove()}
})

test('the first creation saves the store identity outside the store, and happens only once',async()=>{
  const space=scratch()
  let store
  try{
    const {createSdkStore}=await load()
    const options=input(space)
    const created=await createSdkStore(options)
    assert.equal(created.kind,'opened')
    store=created.store
    assert.deepEqual([created.created,created.identity.storeId,created.identity.namespace],[true,'probe','tally'])
    const saved=JSON.parse(readFileSync(options.identityFile,'utf8'))
    assert.deepEqual(saved,created.identity)
    assert.deepEqual(take(store.inspectIdentity()),saved)
    assert.notEqual(options.identityFile,options.path)
    store.close()
    store=undefined
    assert.deepEqual(space.files(),['workflow-identity.json','workflows.sqlite'])
    const before=fingerprints(space.directory)
    assert.deepEqual(await createSdkStore(options),{kind:'refused',reason:'IDENTITY_SAVED',code:null},
      'a saved identity means the store was created: a second creation would replace it')
    assert.deepEqual(fingerprints(space.directory),before)
  }finally{store?.close();space.remove()}
})

test('open-known reopens the store against the saved identity and reads the same identity back',async()=>{
  const space=scratch()
  let store
  try{
    const {createSdkStore,openKnownSdkStore}=await load()
    const options=input(space)
    const created=await createSdkStore(options)
    store=created.store
    store.close()
    const opened=await openKnownSdkStore(options)
    store=opened.kind==='opened'?opened.store:undefined
    assert.equal(opened.kind,'opened')
    assert.deepEqual([opened.created,opened.identity],[false,created.identity])
    assert.deepEqual(take(store.inspectIdentity()),created.identity)
  }finally{store?.close();space.remove()}
})

test('a saved identity that was changed, or belongs to another path, isolates the store instead of opening it',async()=>{
  const space=scratch()
  try{
    const {createSdkStore,openKnownSdkStore}=await load()
    const options=input(space)
    const created=await createSdkStore(options)
    created.store.close()
    for(const patch of [{generation:created.identity.generation+1},{path:join(space.directory,'elsewhere.sqlite')}]) {
      writeFileSync(options.identityFile,JSON.stringify({...created.identity,...patch}))
      const result=await openKnownSdkStore(options)
      assert.deepEqual([result.kind,result.reason,result.code],['isolated','CONTINUITY_UNPROVEN','RESTORE_UNPROVEN'],JSON.stringify(patch))
    }
  }finally{space.remove()}
})

test('without a saved identity open-known isolates the store and creates nothing',async()=>{
  const space=scratch()
  let nested
  try{
    const {createSdkStore,openKnownSdkStore}=await load()
    const options=input(space)
    assert.deepEqual(await openKnownSdkStore(options),{kind:'isolated',reason:'IDENTITY_UNKNOWN',code:null})
    assert.deepEqual(space.files(),[])
    // A first creation at a place where a store already lies is refused only once its identity was
    // saved: without that identity nobody may decide whether the file is the current store.
    const elsewhere=input(space)
    elsewhere.path=join(space.directory,'elsewhere.sqlite')
    elsewhere.identityFile=join(space.directory,'elsewhere-identity.json')
    nested=await createSdkStore(elsewhere)
    assert.equal(nested.kind,'opened')
    nested.store.close()
    rmSync(elsewhere.identityFile)
    assert.deepEqual(await openKnownSdkStore(elsewhere),{kind:'isolated',reason:'IDENTITY_UNKNOWN',code:null})
    assert.equal(existsSync(elsewhere.path),true,'the store without an identity is left as it is, not removed')
  }finally{nested?.store.close();space.remove()}
})

test('the host policy keeps the last word on continuity',async()=>{
  const space=scratch()
  try{
    const {createSdkStore,openKnownSdkStore}=await load()
    const created=await createSdkStore(input(space))
    created.store.close()
    const refused=await openKnownSdkStore(input(space,{hostConfirms:false}))
    assert.deepEqual([refused.kind,refused.reason,refused.code],['isolated','SDK_REFUSED','RESTORE_UNPROVEN'])
  }finally{space.remove()}
})

test('a damaged identity file is not an identity',async()=>{
  const space=scratch()
  try{
    const {openKnownSdkStore}=await load()
    const options=input(space)
    writeFileSync(options.identityFile,'{"storeId":')
    const result=await openKnownSdkStore(options)
    assert.deepEqual([result.kind,result.reason],['isolated','IDENTITY_UNKNOWN'])
    assert.deepEqual(space.files(),['workflow-identity.json'])
  }finally{space.remove()}
})

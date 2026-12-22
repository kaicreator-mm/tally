// The parent owns a separate, stateful authority. Every outgoing operation and read crosses IPC.
// This worker never reads SDK tables and never grants itself a predecessor's lease.
import {once} from 'node:events'
import {join} from 'node:path'
import {randomUUID} from 'node:crypto'
import {createSdkStore,openKnownSdkStore} from '../../../../apps/tally-host/src/storage/index.ts'
import {bindOperation,operationManifest,operationPin} from '../../../../apps/tally-host/src/operations/sdk.ts'

const ok=value=>({kind:'accepted',value}),no=code=>({kind:'rejected',code})
const [init]=await once(process,'message')
const {dir,kind,old,stopped,known,minimum}=init
const send=msg=>new Promise((resolve,reject)=>process.send(msg,e=>e?reject(e):resolve()))
const rpc=async message=>{
  const reply=once(process,'message')
  await send(message)
  return (await reply)[0]
}
const authority={minimumRevision:minimum,slot:'charge',authorized:true,owner:true,continuous:true,qualified:true,remaining:100,
  expectedKey:old?.key??'order1',subject:'test',runId:old?.runId??null,operationId:old?.operationId??null,delivered:null}
const codec={id:'amount',version:1,encode:x=>x,decode:x=>Number.isSafeInteger(x)&&x>0?ok(x):no('CODEC_INVALID')}
const adapter={providerId:'local',adapterId:'order',adapterPin:'order-v1',input:codec,descriptor:codec,output:codec,
  resourceNamespace:()=> 'fixture',resourceKey:()=> 'shared',replay:'never',makeReadback:(_ref,input)=>input,
  async dispatch(ref,input){
    const data={key:authority.expectedKey,runId:authority.runId,operationId:ref.operationId,input}
    if(kind==='before')await rpc({type:'before',data})
    return rpc({type:'submit',data})
  },
  readback:ref=>rpc({type:'observe',operationId:ref.original.operationId}),
  classify:(ref,r)=>r.status==='COMPLETE'&&r.value===ref.descriptor?
    ok({kind:'committed',operationId:ref.original.operationId,receiptRef:'receipt-'+ref.original.operationId}):{kind:'unknown',code:'PROVIDER_UNKNOWN'}}
const manifest=operationManifest(adapter)
const who={id:'controller',hostId:'fixture',processId:process.pid,incarnationNonce:randomUUID()}
const opts={enabled:true,path:join(dir,'workflow.sqlite'),identityFile:join(dir,'outside.json'),namespace:'tally',storeId:'orders',
  declarations:manifest,limits:{activeSliceMs:1000,localOperationMs:2000},policy:{
    currentOwner:()=>who,authorize:()=>ok(),trustedNow:()=>ok({wallMs:Date.now(),sourceId:'host'}),
    confirmContinuity:identity=>JSON.stringify(known)===JSON.stringify(identity)?ok():no('RESTORE_UNPROVEN'),
    confirmFormerStopped:previous=>stopped.includes(previous.processId)?ok():no('OWNER_UNPROVEN'),
    confirmExclusiveMaintenance:()=>ok(),verifyCurrentness:async()=>no('RESTORE_UNPROVEN')}}
const spec={pin:{definitionId:'order-action',version:'1',packageId:'tally-test',packageDigest:'a'.repeat(64),schemaVersion:1,
    codecId:codec.id,codecVersion:1,codecManifestDigest:'0'.repeat(64)},
  input:codec,state:codec,output:codec,memory:{},manifest,limits:{maxCalls:40,maxSteps:60,maxDepth:3},
  control:()=>({limits:{maxWork:4000000,maxActiveMs:9000,maxWallMs:30000,maxSettlementMs:500,maxNoProgress:5,maxEvents:100,maxActiveScopes:4},
    knowledge:{maxItems:10,equal:Object.is,current:()=>({epoch:1,context:{scope:'orders',revisions:new Map()}})},current:()=>true}),
  completion:{goal:'place order',requiredKnowledge:[],terminalReads:0,validate:()=>({status:'COMPLETE',value:undefined})}}
const state=()=>({...authority})
let store
async function run(){
  const opened=known?openKnownSdkStore(opts):createSdkStore(opts)
  if(opened.kind!=='opened')throw Error(opened.reason)
  store=opened.store
  await send({type:'identity',identity:opened.identity})
  spec.pin=operationPin(spec,'charge',adapter)
  const op=bindOperation(store,spec,'charge',adapter,state)
  async function start(key){
    authority.expectedKey=key;authority.operationId=null
    const r=await op.start({key,subject:'test',slot:'charge',input:7})
    authority.runId=r.id;authority.minimumRevision=r.revision
    await send({type:'start',run:r})
    return r
  }
  function deliver(run){
    const {resultRevision:revision,outcome}=op.readResult(run.id)
    let denied=false
    try{op.acknowledgeResult(run.id,revision+1)}catch(e){denied=e.message==='STALE'}
    if(!denied)throw Error('WRONG_REVISION_RELEASED')
    authority.delivered={revision,runId:run.id}
    const ack=op.acknowledgeResult(run.id,revision)
    return {revision,delivery:ack.delivery,phase:run.phase,value:outcome.value}
  }
  if(!old){
    const r=await start('order1')
    if(kind==='seed')return {type:'seeded',run:r}
    const value=await op.resume(r.id,r.revision)
    return {type:'finished',value:deliver(value)}
  }
  const current=store.inspect(old.runId)
  if(current.kind!=='accepted')throw Error('ROLLBACK')
  const r=current.value
  await send({type:'inspect',phase:r.phase,revision:r.revision})
  if(kind==='compete'){
    const other=await start('contender')
    await op.resume(other.id,other.revision)
    throw Error('CONTENDER_SUCCEEDED')
  }
  const recovered=await op.resume(r.id,r.revision)
  const proof=deliver(recovered)
  const next=await start('order2')
  return {type:'recovered',proof,next:deliver(await op.resume(next.id,next.revision))}
}
try{await send(await run())}
catch(e){await send({type:'blocked',reason:e.message})}
finally{store?.close();process.disconnect()}

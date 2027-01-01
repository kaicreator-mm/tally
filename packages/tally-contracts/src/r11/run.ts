import {canonical,parseManifestJSON} from '../extensions.ts'
import type {ArtifactPin,Attempt} from '../extensions.ts'
import type {Result,TaskKey} from '../index.ts'
import {id,requireValue,revision} from '../values.ts'
import {artifact,artifacts,artifactSequence,attemptOf,digest,invalid,literal,parsed,positive,record,sha256,taskKey,timestamp} from './common.ts'
import type {Digest} from './common.ts'

export type Recipe={id:string,version:string,digest:Digest}
export type RunSpecInput={
  schemaVersion:1,key:TaskKey,graphRevision:number,planDigest:Digest,sourceLock:Digest,base:ArtifactPin,
  tokenizer:ArtifactPin,adapter:ArtifactPin,recipe:Recipe,seed:number,precision:'BF16'|'FP16'|'FP32',
  effectiveBatch:{samples:number,tokens:number},stepBudget:number,codeDigest:Digest,environmentDigest:Digest
}
export type RunSpec=RunSpecInput&{runLock:Digest}
function runBody(x:unknown):RunSpecInput{
  const o=record(x,'schemaVersion key graphRevision planDigest sourceLock base tokenizer adapter recipe seed precision effectiveBatch stepBudget codeDigest environmentDigest')
  requireValue(o.schemaVersion===1,'schemaVersion')
  const r=record(o.recipe,'id version digest','recipe'),batch=record(o.effectiveBatch,'samples tokens','effectiveBatch')
  return {schemaVersion:1,key:taskKey(o.key,'key'),graphRevision:revision(o.graphRevision,'graphRevision'),
    planDigest:digest(o.planDigest,'planDigest'),sourceLock:digest(o.sourceLock,'sourceLock'),base:artifact(o.base,'base'),
    tokenizer:artifact(o.tokenizer,'tokenizer'),adapter:artifact(o.adapter,'adapter'),
    recipe:{id:id(r.id,'recipe.id'),version:id(r.version,'recipe.version'),digest:digest(r.digest,'recipe.digest')},
    seed:revision(o.seed,'seed'),precision:literal(o.precision,['BF16','FP16','FP32'] as const,'precision'),
    effectiveBatch:{samples:positive(batch.samples,'effectiveBatch.samples'),tokens:positive(batch.tokens,'effectiveBatch.tokens')},
    stepBudget:positive(o.stepBudget,'stepBudget'),codeDigest:digest(o.codeDigest,'codeDigest'),environmentDigest:digest(o.environmentDigest,'environmentDigest')}
}
export function createRunSpec(x:unknown):RunSpec{
  const value=runBody(x)
  return {...value,runLock:sha256({type:'R11.RunSpec',value})}
}
export function parseRunSpec(x:unknown):Result<RunSpec>{
  const structural=parsed(()=>{
    const o=record(x,'schemaVersion key graphRevision planDigest sourceLock base tokenizer adapter recipe seed precision effectiveBatch stepBudget codeDigest environmentDigest runLock')
    const {runLock,...rest}=o
    return {...runBody(rest),runLock:digest(runLock,'runLock')}
  })
  if(!structural.ok)return structural
  const {runLock,...rest}=structural.value
  return sha256({type:'R11.RunSpec',value:runBody(rest)})===runLock?structural:invalid('runLock')
}
export function parseRunSpecJSON(text:string):Result<RunSpec>{
  try{return parseRunSpec(parseManifestJSON(text))}catch{return invalid('$')}
}

export const RUN_EVENTS=['SUBMITTED','STARTED','PROGRESS','CHECKPOINT','LOST','RESUMED','COMPLETED','FAILED','CANCELLED'] as const
export type RunEvent={schemaVersion:1,effect:Digest,attempt:Attempt,deviceUuid:string,leaseEpoch:number,seq:number,
  type:typeof RUN_EVENTS[number],actualSteps:number,at:string,refs:ArtifactPin[]}
export function runEffect(attempt:Attempt):Digest{
  return sha256({key:attempt.key,graphRevision:attempt.graphRevision,attempt:attempt.attempt})
}
export function parseRunEvent(x:unknown):Result<RunEvent>{
  return parsed(()=>{
    const o=record(x,'schemaVersion effect attempt deviceUuid leaseEpoch seq type actualSteps at refs')
    requireValue(o.schemaVersion===1,'schemaVersion')
    const leaseEpoch=positive(o.leaseEpoch,'leaseEpoch'),seq=positive(o.seq,'seq'),actualSteps=revision(o.actualSteps,'actualSteps')
    const attempt=attemptOf(o.attempt,'attempt'),effect=digest(o.effect,'effect')
    requireValue(effect===runEffect(attempt),'effect')
    return {schemaVersion:1,effect,attempt,deviceUuid:id(o.deviceUuid,'deviceUuid'),
      leaseEpoch,seq,type:literal(o.type,RUN_EVENTS,'type'),actualSteps,at:timestamp(o.at,'at'),refs:artifacts(o.refs,'refs',true)}
  })
}
export function parseRunEventJSON(text:string):Result<RunEvent>{
  try{return parseRunEvent(parseManifestJSON(text))}catch{return invalid('$')}
}
export type EventReduction={kind:'IDEMPOTENT'|'ACCEPTED',event:RunEvent}|{kind:'READ_REQUIRED',fromSeq:number}
const NEXT_EVENTS:Record<typeof RUN_EVENTS[number],readonly typeof RUN_EVENTS[number][]>={
  SUBMITTED:['STARTED','LOST','CANCELLED'],
  STARTED:['PROGRESS','CHECKPOINT','LOST','COMPLETED','FAILED','CANCELLED'],
  PROGRESS:['PROGRESS','CHECKPOINT','LOST','COMPLETED','FAILED','CANCELLED'],
  CHECKPOINT:['PROGRESS','LOST','COMPLETED','FAILED','CANCELLED'],
  LOST:['RESUMED','COMPLETED','FAILED','CANCELLED'],
  RESUMED:['PROGRESS','CHECKPOINT','LOST','COMPLETED','FAILED','CANCELLED'],
  COMPLETED:[],FAILED:[],CANCELLED:[],
}
export function reduceRunEvent(current:RunEvent,incoming:unknown):EventReduction{
  const previous=parseRunEvent(current),next=parseRunEvent(incoming)
  if(!previous.ok||!next.ok)throw Error('INVALID_EVENT')
  const a=previous.value,b=next.value
  if(canonical(a)===canonical(b))return {kind:'IDEMPOTENT',event:a}
  if(a.effect!==b.effect||a.leaseEpoch!==b.leaseEpoch||a.deviceUuid!==b.deviceUuid||canonical(a.attempt)!==canonical(b.attempt))throw Error('CONFLICT')
  if(b.seq<=a.seq)throw Error('CONFLICT')
  if(!NEXT_EVENTS[a.type].includes(b.type))throw Error('CONFLICT')
  if(b.actualSteps<a.actualSteps)throw Error('CONFLICT')
  if(a.type==='LOST'&&['COMPLETED','FAILED','CANCELLED'].includes(b.type)&&b.refs.length===0)throw Error('CONFLICT')
  if(b.seq>a.seq+1)return {kind:'READ_REQUIRED',fromSeq:a.seq+1}
  return {kind:'ACCEPTED',event:b}
}

export type Checkpoint={schemaVersion:1,owner:string,effect:Digest,runLock:Digest,globalStep:number,optimizer:ArtifactPin,
  scheduler:ArtifactPin,scaler:ArtifactPin|null,samplingCursor:string,rng:ArtifactPin,shards:ArtifactPin[],shardBytes:number[],manifest:Digest}
function shardSizes(shards:unknown,bytes:unknown):number[]{
  requireValue(Array.isArray(shards)&&Array.isArray(bytes)&&shards.length>0&&shards.length===bytes.length,'shardBytes')
  return (bytes as unknown[]).map(v=>positive(v,'shardBytes'))
}
function checkpointBody(x:unknown):Omit<Checkpoint,'manifest'>{
  const o=record(x,'schemaVersion owner effect runLock globalStep optimizer scheduler scaler samplingCursor rng shards shardBytes')
  requireValue(o.schemaVersion===1,'schemaVersion')
  return {schemaVersion:1,owner:id(o.owner,'owner'),effect:digest(o.effect,'effect'),runLock:digest(o.runLock,'runLock'),
    globalStep:revision(o.globalStep,'globalStep'),optimizer:artifact(o.optimizer,'optimizer'),scheduler:artifact(o.scheduler,'scheduler'),
    scaler:o.scaler===null?null:artifact(o.scaler,'scaler'),samplingCursor:id(o.samplingCursor,'samplingCursor'),rng:artifact(o.rng,'rng'),
    shards:artifactSequence(o.shards,'shards'),shardBytes:shardSizes(o.shards,o.shardBytes)}
}
export function createCheckpoint(x:unknown):Checkpoint{
  const value=checkpointBody(x)
  return {...value,manifest:sha256({type:'R11.Checkpoint',value})}
}
export function parseCheckpoint(x:unknown):Result<Checkpoint>{
  const structural=parsed(()=>{
    const o=record(x,'schemaVersion owner effect runLock globalStep optimizer scheduler scaler samplingCursor rng shards shardBytes manifest')
    const {manifest,...rest}=o
    return {...checkpointBody(rest),manifest:digest(manifest,'manifest')}
  })
  if(!structural.ok)return structural
  const {manifest,...rest}=structural.value
  return sha256({type:'R11.Checkpoint',value:checkpointBody(rest)})===manifest?structural:invalid('manifest')
}
export function parseCheckpointJSON(text:string):Result<Checkpoint>{
  try{return parseCheckpoint(parseManifestJSON(text))}catch{return invalid('$')}
}

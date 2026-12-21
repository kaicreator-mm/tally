// The switch for the SDK's own workflow store. It is off unless an application turns it on. On the
// first, explicit creation the store is made with create-new and the identity it reports is saved
// outside it. Afterwards it is opened with open-known against that saved identity alone: the SDK's
// continuity hook denies any store that is not the one whose identity was saved, and the identity
// read back after opening is compared with it again.
import {existsSync,readFileSync,renameSync,writeFileSync} from 'node:fs'
import {ClientWorkflowStoreElement} from '@kaicreator/domain-harness'
import type {DurableRebindManifest,DurableStoreLimits,KnownStoreIdentity,TrustedHostPolicy} from '@kaicreator/domain-harness'

export type SdkStoreInput={
  // Off: nothing is opened and nothing is created.
  enabled:boolean
  path:string
  // Where the identity is kept. It is a different file from the store.
  identityFile:string
  namespace:string
  storeId:string
  declarations:DurableRebindManifest
  policy:TrustedHostPolicy
  limits?:Readonly<Partial<DurableStoreLimits>>
}
export type SdkOpened={kind:'opened',store:ClientWorkflowStoreElement,identity:KnownStoreIdentity,created:boolean}
export type SdkDisabled={kind:'disabled'}
export type SdkRefused={kind:'refused',reason:'IDENTITY_SAVED'|'STORE_EXISTS'|'SDK_REFUSED',code:string|null}
export type SdkIsolated={kind:'isolated',reason:'IDENTITY_UNKNOWN'|'CONTINUITY_UNPROVEN'|'IDENTITY_MISMATCH'|'SDK_REFUSED',
  code:string|null}

const FIELDS=['storeId','namespace','path','generation','manifestDigest','policyRevision','policyDigest'] as const
// Two identities are the same store only when every field agrees.
export const sameIdentity=(left:KnownStoreIdentity,right:KnownStoreIdentity):boolean=>
  FIELDS.every(field=>left[field]===right[field])

// Null when there is no identity to open by: none was saved, or what is there is not one.
function savedIdentity(file:string):KnownStoreIdentity|null {
  let text:string
  try{text=readFileSync(file,'utf8')}catch{return null}
  let parsed:unknown
  try{parsed=JSON.parse(text)}catch{return null}
  if(parsed===null||typeof parsed!=='object')return null
  const record=parsed as Record<string,unknown>
  return FIELDS.every(field=>field==='generation'||field==='policyRevision'?Number.isSafeInteger(record[field]):typeof record[field]==='string')
    ?parsed as KnownStoreIdentity:null
}

function optionsOf(input:SdkStoreInput,continuity:TrustedHostPolicy['confirmContinuity']){
  const policy:TrustedHostPolicy={...input.policy,confirmContinuity:continuity}
  return {path:input.path,namespace:input.namespace,storeId:input.storeId,policy,declarations:input.declarations,
    ...(input.limits===undefined?{}:{limits:input.limits})}
}
const codeOf=(reply:{code?:string}):string|null=>reply.code??null

export function createSdkStore(input:SdkStoreInput):SdkOpened|SdkDisabled|SdkRefused {
  if(!input.enabled)return {kind:'disabled'}
  // A saved identity means the store was created before. A second creation would replace it.
  if(savedIdentity(input.identityFile)!==null)return {kind:'refused',reason:'IDENTITY_SAVED',code:null}
  if(existsSync(input.path))return {kind:'refused',reason:'STORE_EXISTS',code:null}
  const created=ClientWorkflowStoreElement.open(optionsOf(input,input.policy.confirmContinuity),'create-new')
  if(created.kind!=='accepted')return {kind:'refused',reason:'SDK_REFUSED',code:codeOf(created)}
  const reported=created.value.inspectIdentity()
  if(reported.kind!=='accepted'){created.value.close();return {kind:'refused',reason:'SDK_REFUSED',code:codeOf(reported)}}
  try{
    const temporary=`${input.identityFile}.tmp`
    writeFileSync(temporary,JSON.stringify(reported.value))
    renameSync(temporary,input.identityFile)
  }catch(error){created.value.close();throw error}
  return {kind:'opened',store:created.value,identity:reported.value,created:true}
}

export function openKnownSdkStore(input:SdkStoreInput):SdkOpened|SdkDisabled|SdkIsolated {
  if(!input.enabled)return {kind:'disabled'}
  const known=savedIdentity(input.identityFile)
  if(known===null)return {kind:'isolated',reason:'IDENTITY_UNKNOWN',code:null}
  let denied=false
  // The store is asked to vouch for itself against the saved identity first; the host policy keeps
  // the last word after that.
  const continuity:TrustedHostPolicy['confirmContinuity']=identity=>{
    if(!sameIdentity(identity,known)){denied=true;return {kind:'rejected',code:'RESTORE_UNPROVEN'}}
    return input.policy.confirmContinuity(identity)
  }
  const opened=ClientWorkflowStoreElement.open(optionsOf(input,continuity),'open-known')
  if(opened.kind!=='accepted')return {kind:'isolated',reason:denied?'CONTINUITY_UNPROVEN':'SDK_REFUSED',code:codeOf(opened)}
  const reported=opened.value.inspectIdentity()
  if(reported.kind!=='accepted'){opened.value.close();return {kind:'isolated',reason:'IDENTITY_MISMATCH',code:codeOf(reported)}}
  if(!sameIdentity(reported.value,known)){opened.value.close();return {kind:'isolated',reason:'IDENTITY_MISMATCH',code:null}}
  return {kind:'opened',store:opened.value,identity:known,created:false}
}

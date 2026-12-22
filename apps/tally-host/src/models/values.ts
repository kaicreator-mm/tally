// A profile as a client proposes it, judged by the contract; the digest a check is bound to; the
// redacted difference between two revisions; and how one probe's answer is judged.
import {parseProfile} from '../../../../packages/tally-contracts/src/index.ts'
import type {Id,Profile,Result} from '../../../../packages/tally-contracts/src/index.ts'
import {canonicalJson,sha256Hex} from '../../../../packages/tally-contracts/src/teams/index.ts'
import type {Binding,ProbeKind,ProbeResult} from './ports.ts'

// The contract's profile without the identity the host assigns: exactly the fields a client states.
export type Config=Omit<Profile,'profileId'|'revision'>
// One immutable revision of a profile, as stored and as answered.
export type ProfileRevision=Profile&{configDigest:string,checkId:Id|null,savedBy:Id,savedAt:string}
export type ProbeLine={kind:ProbeKind,status:number|null,latencyMs:number|null,hint:string|null,ok:boolean}
// What a check states: who ran it, for which configuration, against which connection, until when,
// and what each probe answered. A status, a latency and a hint per probe, and nothing else.
export type CheckReceipt={schemaVersion:1,checkId:Id,subject:Id,profileId:Id|null,profileRevision:number|null,configDigest:string,
  binding:Binding|null,checkedAt:string,expiresAt:string,probes:ProbeLine[],passed:boolean}
export type Change={field:string,before:unknown,after:unknown}

const FIELDS=['schemaVersion','source','model','parameters','inputLimit','timeoutSec','credentialRef','enabled','endpoint'] as const
const invalid=(path:string):Result<never>=>({ok:false,error:{code:'INVALID_INPUT',path,retryable:false}})

// Parses a candidate with the contract's own rules. The contract wants an identity; a placeholder
// stands in for it and is dropped again. The identity is the host's to assign, so a candidate that
// states one is not a candidate.
export function configOf(candidate:unknown):Result<Config>{
  if(candidate===null||typeof candidate!=='object'||Array.isArray(candidate))return invalid('$')
  if(!Object.keys(candidate).every(name=>(FIELDS as readonly string[]).includes(name)))return invalid('$')
  return parseProfile({...candidate,profileId:'candidate',revision:0})
}

// The digest a check is bound to: every field of the configuration. The model, the parameters, the
// limits, the reference and the connection all count, so changing any one of them leaves the old
// check bound to something else. Whether the profile is enabled does not count: a disabled profile
// needs no check.
export async function configDigest(config:Config,executable?:string):Promise<string>{
  const bound={...(config.source==='CODEX_CLI'?{executable:executable??null}:{}),schemaVersion:config.schemaVersion,source:config.source,model:config.model,parameters:config.parameters,
    inputLimit:config.inputLimit,timeoutSec:config.timeoutSec,
    ...(config.credentialRef===undefined?{}:{credentialRef:config.credentialRef}),
    ...(config.endpoint===undefined?{}:{endpoint:config.endpoint})}
  return sha256Hex(canonicalJson(bound))
}

// The configuration of a stored revision, without what the host added when it saved it.
export function configOfRevision(revision:ProfileRevision):Config{
  return {schemaVersion:1,source:revision.source,model:revision.model,parameters:revision.parameters,
    inputLimit:revision.inputLimit,timeoutSec:revision.timeoutSec,enabled:revision.enabled,
    ...(revision.credentialRef===undefined?{}:{credentialRef:revision.credentialRef}),
    ...(revision.endpoint===undefined?{}:{endpoint:revision.endpoint})}
}

// What changed between two revisions, field by field, as the settings page shows it. The credential
// appears as its reference; nothing else of it exists here to show.
export function redactedDiff(before:Profile,after:Profile):Change[]{
  const changes:Change[]=[]
  for(const field of ['source','model','parameters','inputLimit','timeoutSec','credentialRef','enabled'] as const){
    if(JSON.stringify(before[field])!==JSON.stringify(after[field]))
      changes.push({field,before:before[field]??null,after:after[field]??null})
  }
  // Host and path are fixed by the contract, so the port is the whole difference of a connection.
  if(JSON.stringify(before.endpoint)!==JSON.stringify(after.endpoint))
    changes.push({field:'endpoint.port',before:before.endpoint?.port??null,after:after.endpoint?.port??null})
  return changes
}

// How the answer to one probe is judged. A redirect is never a way forward, whoever answers with it.
export function judged(kind:ProbeKind,result:ProbeResult):ProbeLine{
  const status=result.status
  const ok=status!==null&&(kind==='version'?status===0
    :kind==='reach'?status<500&&(status<300||status>=400)
    :kind==='model'?status===200&&result.hint==='MODEL_LISTED'
    :kind==='tools'?status===200&&result.hint==='TOOLS_OK'
    :kind==='generation'?status===200&&result.hint==='GENERATION_OK':status===200)
  return {kind,status,latencyMs:result.latencyMs,hint:result.hint,ok}
}

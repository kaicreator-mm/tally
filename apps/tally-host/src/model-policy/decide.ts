// The decision table of CORE §3 as pure functions. A request names a subject, maybe a project and
// what it needs; the table says which profile revision that leads to, or why none can be used. The
// order is fixed: forced revocation, then the project's own decision (OFF, a lawful PIN), then the
// inherited global revision; then, on the revision that leads to, forced disable, the credential, the
// check and the effective limit. Nothing degrades to another profile.
import type {Access,Id} from '../ports/index.ts'
import type {ProbeKind,ProfileRevision} from '../models/index.ts'

export type PolicyMode='INHERIT'|'OFF'|'PIN'
export type PolicyRecord={projectId:Id,revision:number,mode:PolicyMode,pin:{profileId:Id,revision:number}|null,boundBy:Id,boundAt:string}
export type Needs={generation?:boolean,tools?:boolean,inputTokens?:number}
// The profile line as stored: one identity, its revisions, and which of them is newest.
export type Line={profileId:Id,latest:number,revisions:Readonly<Record<number,ProfileRevision>>}
export type Facts={
  // The access the subject holds on the project now. Undefined when the request is not in a project.
  access?:Access|null
  // The project's policy as bound now. Null when none is bound: the project inherits.
  policy:PolicyRecord|null
  line:Line|null
  // Whether the host can inject the credential the revision names, now.
  credential:boolean
  // Whether the service the revision connects to is still one the host approved.
  approved:boolean
  // The check that covers the revision now, and the probes it verified.
  check:{checkId:Id,probes:readonly ProbeKind[]}|null
  needs:Needs
}
type Code='MODEL_UNAVAILABLE'|'CONTEXT_INSUFFICIENT'
// Why a request cannot be served, where it is repaired, and the policy revision that was judged.
export type Unavailable={code:Code,reason:Id,action:Id|null,policyRevision:number|null,limit?:number}
export type Stopped={kind:'unavailable',code:Code,reason:Id,action:Id|null,policyRevision:number|null,limit?:number}
export type Use={kind:'use',source:'PIN'|'INHERIT',profile:ProfileRevision,policyRevision:number|null,checkId:Id}
export type Verdict=Use|Stopped
// What steps one to four come to: a revision, or a verdict already reached.
export type Nomination={profile:ProfileRevision,source:'PIN'|'INHERIT',policyRevision:number|null}|{verdict:Stopped}

const BIND='bindPolicy' as Id,SAVE='saveProfile' as Id,CHECK='checkProfile' as Id
const APPROVE='approveBinding' as Id,NOT_APPROVED='NOT_APPROVED' as Id
const REVOKED='ACCESS_REVOKED' as Id,NOT_CONFIGURED='NOT_CONFIGURED' as Id,PROJECT_OFF='PROJECT_OFF' as Id,PIN_INVALID='PIN_INVALID' as Id
const GLOBAL_INVALID='GLOBAL_INVALID' as Id,PROFILE_DISABLED='PROFILE_DISABLED' as Id,CREDENTIAL_UNAVAILABLE='CREDENTIAL_UNAVAILABLE' as Id
const CHECK_STALE='CHECK_STALE' as Id,CAPABILITY_MISSING='CAPABILITY_MISSING' as Id,CONTEXT='CONTEXT_INSUFFICIENT' as Id
const off=(profile:ProfileRevision):boolean=>profile.source==='OFF'||!profile.enabled

// The probes a request needs, fixed by the source of the profile. Generation and tools are needed
// only by a request that says so.
export function requiredProbes(source:ProfileRevision['source'],needs:Needs):ProbeKind[]{
  const fixed:readonly ProbeKind[]=source==='CODEX_CLI'?['version']:['reach','identity','model']
  return [...fixed,...(needs.generation?['generation' as const]:[]),...(needs.tools?['tools' as const]:[])]
}

// Why a request cannot be served, and where it is repaired.
type Stop=(code:Code,reason:Id,action:Id|null,limit?:number)=>Stopped
const stopper=(policyRevision:number|null):Stop=>(code,reason,action,limit)=>({kind:'unavailable',code,reason,action,policyRevision,...(limit===undefined?{}:{limit})})

// Steps one to four: which revision the policy leads to, or why none can.
export function nominated(facts:Facts):Nomination{
  const stopped=stopper(facts.policy?.revision??(facts.access!==undefined?0:null))
  // Forced revocation: the subject holds no access to the project now.
  if(facts.access===null)return {verdict:stopped('MODEL_UNAVAILABLE',REVOKED,null)}
  // Nothing was ever saved: OFF by default, whatever the project says, and the entry repairs it.
  const {line}=facts
  if(line===null)return {verdict:stopped('MODEL_UNAVAILABLE',NOT_CONFIGURED,SAVE)}
  if(facts.policy?.mode==='OFF')return {verdict:stopped('MODEL_UNAVAILABLE',PROJECT_OFF,BIND)}
  if(facts.policy?.mode==='PIN'){
    const {pin}=facts.policy
    const named=pin===null?undefined:line.revisions[pin.revision]
    // A pin names one revision of one profile. Anything else is not a lawful pin.
    if(pin===null||named===undefined||named.profileId!==pin.profileId)
      return {verdict:stopped('MODEL_UNAVAILABLE',PIN_INVALID,BIND)}
    return {profile:named,source:'PIN',policyRevision:facts.policy.revision}
  }
  const inherited=line.revisions[line.latest]
  if(inherited===undefined)return {verdict:stopped('MODEL_UNAVAILABLE',GLOBAL_INVALID,SAVE)}
  return {profile:inherited,source:'INHERIT',policyRevision:facts.policy?.revision??(facts.access!==undefined?0:null)}
}

export function decide(facts:Facts):Verdict{
  const found=nominated(facts)
  if('verdict' in found)return found.verdict
  const {profile,source,policyRevision}=found,{line}=facts
  const stopped=stopper(policyRevision)
  // Forced disable outranks a lawful pin and the inherited default alike: the newest revision of the
  // line says whether the profile is disabled, and a revision that is off by itself is off.
  const newest=line?.revisions[line.latest]
  if(line===null||newest===undefined||off(newest)||off(profile))return stopped('MODEL_UNAVAILABLE',PROFILE_DISABLED,SAVE)
  if(!facts.credential)return stopped('MODEL_UNAVAILABLE',CREDENTIAL_UNAVAILABLE,SAVE)
  // The host connects to approved bindings only: an approval withdrawn is a revoked service.
  if(!facts.approved)return stopped('MODEL_UNAVAILABLE',NOT_APPROVED,APPROVE)
  const {check}=facts
  if(check===null)return stopped('MODEL_UNAVAILABLE',CHECK_STALE,CHECK)
  const required=requiredProbes(profile.source,facts.needs)
  if(!required.every(kind=>check.probes.includes(kind)))return stopped('MODEL_UNAVAILABLE',CAPABILITY_MISSING,CHECK)
  // The effective limit is judged last: only a profile that is otherwise usable names a limit.
  if((facts.needs.inputTokens??0)>profile.inputLimit)return stopped('CONTEXT_INSUFFICIENT',CONTEXT,null,profile.inputLimit)
  return {kind:'use',source,profile,policyRevision,checkId:check.checkId}
}

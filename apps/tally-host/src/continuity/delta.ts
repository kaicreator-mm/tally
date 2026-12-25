// R8.1 C02 pure delta, digest and coverage helpers.
// Side-effect-free except for crypto hashing and C01 parseObservation validation. No clock, no
// filesystem, no network. Head-change classification never assumes fast-forward without evidence.
import {createHash} from 'node:crypto'
import {parseObservation} from '../../../../packages/tally-contracts/src/continuity/index.ts'
import {id} from '../../../../packages/tally-contracts/src/values.ts'
import {smartBodyExcerpt} from '../../../../packages/tally-engineering-business/src/continuity/material-brief.ts'
import type {Coverage,ImportSourceKind,Observation,Scope} from '../../../../packages/tally-contracts/src/continuity/index.ts'

export type HeadRelation='initial'|'unchanged'|'fast_forward'|'force_push'|'diverged'|'rewound'|'missing'|'unknown'
export type CompareShape={status:'ahead'|'behind'|'diverged'|'identical',aheadBy:number,behindBy:number,mergeBaseSha:string|null}

const SECRET_REPLACE=/(?:bearer\s+\S+|gh[pousr]_[A-Za-z0-9]{10,}|github_pat_\S+|\bsk-[A-Za-z0-9]{12,}|token=\S*|password=\S*|-----BEGIN [A-Z ]*PRIVATE KEY)/gi
const SECRET_TEST=/(?:bearer\s|gh[pousr]_[A-Za-z0-9]{10,}|github_pat_|\bsk-[A-Za-z0-9]{12,}|token=|password=|-----BEGIN [A-Z ]*PRIVATE KEY)/i

function sortValue(value:unknown):unknown{
  if(Array.isArray(value))return value.map(sortValue)
  if(value!==null&&typeof value==='object'){
    const out:Record<string,unknown>={}
    for(const k of Object.keys(value as Record<string,unknown>).sort()){
      const v=(value as Record<string,unknown>)[k]
      if(v!==undefined)out[k]=sortValue(v)
    }
    return out
  }
  return value===undefined?null:value
}

export function canonicalJson(value:unknown):string{
  return JSON.stringify(sortValue(value))
}

export function sha256Hex(text:string):string{
  return createHash('sha256').update(text,'utf8').digest('hex')
}

export function digestOf(value:unknown):string{
  return sha256Hex(canonicalJson(value))
}

export function emptyCoverage():Coverage{
  return {status:'complete',truncated:false,invisible:[],deleted:[],drafts:[],gaps:[]}
}

const uniq=(list:readonly string[]):string[]=>[...new Set(list)]

// Merge Coverage values preserving C01 parseCoverage invariants: status is partial iff gaps are
// non-empty (truncation always carries a gap), deleted and invisible stay disjoint, lists deduped.
export function combineCoverage(items:readonly Coverage[]):Coverage{
  const invisible=uniq(items.flatMap(c=>c.invisible))
  const hidden=new Set(invisible)
  const deleted=uniq(items.flatMap(c=>c.deleted)).filter(d=>!hidden.has(d))
  const drafts=uniq(items.flatMap(c=>c.drafts))
  const gaps=uniq(items.flatMap(c=>c.gaps))
  const truncated=items.some(c=>c.truncated)
  const partial=gaps.length>0||truncated||items.some(c=>c.status==='partial')
  if(partial&&gaps.length===0)gaps.push(truncated?'TRUNCATED':'INCOMPLETE')
  return {
    status:partial?'partial':'complete',truncated:partial?truncated:false,
    invisible:invisible.map(s=>id(s,'invisible')),deleted:deleted.map(s=>id(s,'deleted')),
    drafts:drafts.map(s=>id(s,'drafts')),gaps:(partial?gaps:[]).map(s=>id(s,'gaps')),
  }
}

export function classifyHeadChange(input:{
  previousSha:string|null|undefined
  currentSha:string|null
  comparison?:CompareShape|null
  comparisonFailed?:boolean
}):{relation:HeadRelation,fastForward:boolean,reason:string|null}{
  const {previousSha,currentSha,comparison}=input
  if(currentSha===null)return {relation:'missing',fastForward:false,reason:'REF_NOT_FOUND'}
  if(previousSha===null||previousSha===undefined||previousSha==='')return {relation:'initial',fastForward:true,reason:null}
  if(currentSha===previousSha)return {relation:'unchanged',fastForward:true,reason:null}
  if(comparison){
    if(comparison.behindBy>0){
      return comparison.status==='behind'
        ?{relation:'rewound',fastForward:false,reason:'NON_FAST_FORWARD'}
        :{relation:'diverged',fastForward:false,reason:'NON_FAST_FORWARD'}
    }
    if(comparison.status==='behind')return {relation:'rewound',fastForward:false,reason:'NON_FAST_FORWARD'}
    if(comparison.status==='diverged')return {relation:'diverged',fastForward:false,reason:'NON_FAST_FORWARD'}
    if(comparison.status==='identical')return {relation:'unchanged',fastForward:true,reason:null}
    if(comparison.status==='ahead'){
      // Even an 'ahead' label is distrusted when merge_base_commit is another commit than previous base.
      if(comparison.mergeBaseSha!==null&&comparison.mergeBaseSha!==previousSha)
        return {relation:'diverged',fastForward:false,reason:'NON_FAST_FORWARD'}
      return {relation:'fast_forward',fastForward:true,reason:null}
    }
  }
  return {relation:'unknown',fastForward:false,reason:'ANCESTRY_UNCONFIRMED'}
}

// Single-line text that satisfies C01 textOf + refuseSecrets (no control characters, no credential
// patterns, non-empty, bounded length).
export function sanitizeText(text:string,max:number):string{
  const cleaned=text.replace(/[\x00-\x1f\x7f]+/g,' ').replace(/\s+/g,' ').trim().replace(SECRET_REPLACE,'[redacted]').trim()
  let out=cleaned.slice(0,max).trim()
  if(out==='')out='[redacted]'
  if(SECRET_TEST.test(out))out='[redacted]'
  return out
}

// Redact secret values inside structured facts before JSON.stringify so JSON structure stays valid
// and refuseSecrets on changeSummary always passes. Strings and arrays are bounded. Long prose strings
// over 600 chars keep head context plus later explicit failure/gap windows instead of blind first-600 cut.
export function cleanFactValue(value:unknown,depth=0):unknown{
  if(depth>8)return '[depth-limit]'
  if(typeof value==='string'){
    if(value.length<=600)return sanitizeText(value,600)
    const ex=smartBodyExcerpt(value,560)
    return ex||sanitizeText(value,600)
  }
  if(typeof value==='number'||typeof value==='boolean'||value===null)return value
  if(Array.isArray(value))return value.slice(0,300).map(v=>cleanFactValue(v,depth+1))
  if(typeof value==='object'){
    const out:Record<string,unknown>={}
    for(const [k,v] of Object.entries(value as Record<string,unknown>)){
      if(v===undefined)continue
      out[k]=cleanFactValue(v,depth+1)
    }
    return out
  }
  return null
}

// Serialize facts into changeSummary (1..4096 chars, JSON object, C01 safe).
export function factsToSummary(facts:Record<string,unknown>):string{
  const cleaned=cleanFactValue(facts) as Record<string,unknown>
  let s=JSON.stringify(cleaned)
  if(s.length<=4000)return s
  // Keep identity-bearing scalar fields when a collection overflowed the summary budget.
  const compact:Record<string,unknown>={summaryTruncated:true}
  for(const [k,v] of Object.entries(cleaned)){
    if(typeof v==='string'||typeof v==='number'||typeof v==='boolean')compact[k]=v
  }
  s=JSON.stringify(compact)
  return s.length<=4000?s:JSON.stringify({summaryTruncated:true})
}

export function locatorSegment(s:string):string{
  if(s==='.')return '%2E'
  if(s==='..')return '%2E%2E'
  return encodeURIComponent(s)
}

export function locatorPath(parts:readonly string[]):string{
  return parts.map(locatorSegment).join('/')
}

// Build and validate an Observation against the frozen C01 parseObservation contract. Any schema
// violation is a programmer error and throws here rather than emitting an unparseable observation.
export function makeObservation(input:{
  sourceKind:ImportSourceKind
  stableId:string
  sourceRevision:string
  digest?:string
  observedAt:string
  scope:Scope
  locator:string
  coverage:Coverage
  facts?:Record<string,unknown>
  changeSummary?:string
}):Observation{
  const digest=input.digest??digestOf({stableId:input.stableId,sourceRevision:input.sourceRevision,facts:input.facts??null})
  const candidate:Observation={
    sourceKind:input.sourceKind,
    stableId:id(input.stableId,'stableId'),
    sourceRevision:sanitizeText(input.sourceRevision,256),
    digest,
    observedAt:input.observedAt,
    scope:input.scope,
    locator:input.locator,
    coverage:input.coverage,
    changeSummary:input.changeSummary!==undefined
      ?(input.changeSummary.length<=4000&&!SECRET_TEST.test(input.changeSummary)?input.changeSummary:factsToSummary(input.facts??{text:sanitizeText(input.changeSummary,3000)}))
      :factsToSummary(input.facts??{}),
    schemaVersion:1,
  }
  const parsed=parseObservation(candidate)
  if(!parsed.ok)throw new Error('Observation failed C01 parseObservation at '+parsed.error.path+': '+JSON.stringify(candidate.stableId))
  return parsed.value
}

// Decode structured facts produced by factsToSummary; returns null for plain prose summaries.
export function observationFacts(observation:Observation):Record<string,unknown>|null{
  const s=observation.changeSummary
  if(typeof s!=='string'||!s.startsWith('{'))return null
  try{
    const v:unknown=JSON.parse(s)
    return v!==null&&typeof v==='object'&&!Array.isArray(v)?v as Record<string,unknown>:null
  }catch{
    return null
  }
}

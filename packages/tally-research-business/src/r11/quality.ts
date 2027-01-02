// R11 bidirectional quality tables. Direction-level facts only; no automatic promotion.
// Canonical module lives here so R11 source verification stays loadable in the Woodpecker
// sparse checkout, which includes tally-research-business but omits tally-translation-business.
import {sha256} from '../../../tally-contracts/src/r11/common.ts'
import {requireValue} from '../../../tally-contracts/src/values.ts'
import type {Digest} from '../../../tally-contracts/src/r11/common.ts'

export const directions=['zh-my','my-zh']
export const DIRECTIONS=directions
// Same signature and NFC matching semantics as the R10 translation business export.
export function missingTerms(terms:string[],output:string){
  return terms.filter(term=>!output.normalize().includes(term.normalize()))
}
export type EvalSample={id:string,scenario:string,direction:string,terms:string[]}
export type EvalRun={sample:string,arm:string,protocol:string,budget:number,quality:number,ms:number,mib:number,output:string}
export type EvalFailure={sample:string,arm:string,protocol:string,budget:number,failure:string,ms?:number,mib?:number,output?:string}
export type AnyRun=EvalRun|EvalFailure
export type ArmNames={baseline:string,candidate:string}
export type DirectionPolicy={budgetEqual:boolean,minQuality?:number}
export type ArmRowStatus='OK'|'FAILED'|'MISSING'
export type ArmRow={status:ArmRowStatus,quality:number|null,ms:number|null,mib:number|null,outputDigest:Digest|null,missingTerms:string[]}
export type PairRow={id:string,scenario:string,direction:string,baseline:ArmRow,candidate:ArmRow,delta:number|null}
export type TermGap={sample:string,terms:string[]}
export type DirectionVerdict='BASELINE'|'CANDIDATE'|'TIE'|'INCOMPLETE'
export type DirectionEvaluation={direction:string,sampleIds:string[],rows:PairRow[],totalSamples:number,
  qualityDenominator:number,scoredSamples:{baseline:number,candidate:number},
  failures:{baseline:number,candidate:number},failureRate:{baseline:number,candidate:number},
  missing:{sample:string,arm:string}[],losses:string[],termMissing:TermGap[],eligible:boolean,degraded:boolean,
  scoredPairs:number,meanScoredDelta:number|null,verdict:DirectionVerdict,reason:string|null}

const EMPTY_OUTPUT_DIGEST=sha256('')

export function termGaps(terms:string[],output:string|null|undefined):string[]{
  requireValue(Array.isArray(terms)&&terms.every(term=>typeof term==='string'&&term.trim()!==''),'terms')
  return missingTerms(terms,output??'')
}

function sampleOf(x:unknown,path:string):EvalSample{
  requireValue(x!==null&&typeof x==='object'&&!Array.isArray(x),path)
  const o=x as Record<string,unknown>
  requireValue(typeof o.id==='string'&&o.id.trim()!==''&&typeof o.scenario==='string'&&o.scenario.trim()!==''
    &&typeof o.direction==='string'&&o.direction.trim()!==''&&Array.isArray(o.terms)
    &&o.terms.every(term=>typeof term==='string'&&term.trim()!==''),path)
  requireValue(new Set(o.terms as string[]).size===(o.terms as string[]).length,path)
  return {id:o.id,scenario:o.scenario,direction:o.direction,terms:[...(o.terms as string[])]}
}

function keyOf(run:AnyRun){return JSON.stringify([run.sample,run.arm])}

function indexRuns(runs:AnyRun[]):Map<string,AnyRun>{
  requireValue(Array.isArray(runs)&&runs.length>0,'runs')
  const index=new Map<string,AnyRun>()
  for(const run of runs){
    requireValue(run!==null&&typeof run==='object'&&!Array.isArray(run),'runs')
    requireValue(typeof run.sample==='string'&&run.sample.trim()!==''&&typeof run.arm==='string'&&run.arm.trim()!=='','runs')
    requireValue(typeof run.protocol==='string'&&run.protocol.trim()!==''&&typeof run.budget==='number'&&Number.isFinite(run.budget),'runs')
    const key=keyOf(run)
    requireValue(!index.has(key),'DUPLICATE_RUN')
    index.set(key,run)
  }
  return index
}

function failureMetric(run:EvalFailure,key:'ms'|'mib'):number|null{
  const value=run[key]
  if(value===undefined)return null
  requireValue(typeof value==='number'&&Number.isFinite(value)&&value>=0,`runs.${key}`)
  return value
}

function rowOf(sample:EvalSample,run:AnyRun|undefined):ArmRow{
  if(!run)return {status:'MISSING',quality:null,ms:null,mib:null,outputDigest:null,missingTerms:[]}
  if('failure' in run){
    requireValue(typeof run.failure==='string'&&run.failure.trim()!=='','runs.failure')
    // Failed outputs keep the empty translation for the fixed denominator and retain real resource consumption.
    return {status:'FAILED',quality:null,ms:failureMetric(run,'ms'),mib:failureMetric(run,'mib'),
      outputDigest:EMPTY_OUTPUT_DIGEST,missingTerms:termGaps(sample.terms,'')}
  }
  requireValue(typeof run.quality==='number'&&Number.isFinite(run.quality)&&run.quality>=0&&run.quality<=100,'runs.quality')
  requireValue(typeof run.ms==='number'&&Number.isFinite(run.ms)&&run.ms>=0,'runs.ms')
  requireValue(typeof run.mib==='number'&&Number.isFinite(run.mib)&&run.mib>=0,'runs.mib')
  requireValue(typeof run.output==='string','runs.output')
  return {status:'OK',quality:run.quality,ms:run.ms,mib:run.mib,outputDigest:sha256(run.output),missingTerms:termGaps(sample.terms,run.output)}
}

export function summarizeDirection(direction:string,sampleIds:string[],rows:PairRow[],minQuality:number,budgetEqual:boolean):DirectionEvaluation{
  requireValue(typeof direction==='string'&&direction.trim()!=='','direction')
  requireValue(typeof minQuality==='number'&&Number.isFinite(minQuality)&&minQuality>=0&&minQuality<=100,'minQuality')
  requireValue(typeof budgetEqual==='boolean','budgetEqual')
  requireValue(sampleIds.length===rows.length,'ROWS')
  const failures={baseline:0,candidate:0}
  const scoredSamples={baseline:0,candidate:0}
  const missing:{sample:string,arm:string}[]=[]
  const losses:string[]=[]
  const termMissing:TermGap[]=[]
  const deltas:number[]=[]
  let belowMin=false
  for(let i=0;i<rows.length;i++){
    const row=rows[i]!
    requireValue(row.id===sampleIds[i],'ROWS')
    if(row.baseline.status==='OK')scoredSamples.baseline++
    if(row.candidate.status==='OK')scoredSamples.candidate++
    if(row.baseline.status==='FAILED')failures.baseline++
    if(row.candidate.status==='FAILED')failures.candidate++
    if(row.baseline.status==='MISSING')missing.push({sample:row.id,arm:'baseline'})
    if(row.candidate.status==='MISSING')missing.push({sample:row.id,arm:'candidate'})
    if(row.baseline.status==='OK'&&row.candidate.status==='OK'){
      requireValue(typeof row.baseline.quality==='number'&&typeof row.candidate.quality==='number','ROWS')
      const delta=row.candidate.quality-row.baseline.quality
      requireValue(row.delta===delta,'ROWS')
      deltas.push(delta)
      if(delta<0)losses.push(row.id)
      if(row.candidate.quality<minQuality)belowMin=true
    }else requireValue(row.delta===null,'ROWS')
    if(row.candidate.missingTerms.length)termMissing.push({sample:row.id,terms:[...row.candidate.missingTerms]})
  }
  const totalSamples=rows.length
  const failureRate={baseline:totalSamples?failures.baseline/totalSamples:0,candidate:totalSamples?failures.candidate/totalSamples:0}
  const scoredPairs=deltas.length
  const meanScoredDelta=scoredPairs?deltas.reduce((sum,value)=>sum+value,0)/scoredPairs:null
  const eligible=missing.length===0&&failures.baseline===0&&failures.candidate===0&&!belowMin&&losses.length===0&&termMissing.length===0
  const degraded=losses.length>0||belowMin||(meanScoredDelta!==null&&meanScoredDelta<0)
  let verdict:DirectionVerdict='INCOMPLETE'
  let reason:string|null=null
  if(!budgetEqual){verdict='INCOMPLETE';reason='BUDGET_MISMATCH'}
  else if(missing.length){verdict='INCOMPLETE';reason='MISSING_ARM'}
  else if(failures.baseline>0){verdict='INCOMPLETE';reason='FAILURES'}
  else if(failures.candidate>0){verdict='BASELINE';reason='FAILED_SAMPLE'}
  else if(belowMin){verdict='BASELINE';reason='BELOW_MIN_QUALITY'}
  else if(losses.length||(meanScoredDelta!==null&&meanScoredDelta<0)){verdict='BASELINE';reason='REGRESSION'}
  else if(termMissing.length){verdict='BASELINE';reason='TERM_MISSING'}
  else if(meanScoredDelta!==null&&meanScoredDelta>0){verdict='CANDIDATE';reason=null}
  else if(meanScoredDelta===0){verdict='TIE';reason=null}
  else {verdict='INCOMPLETE';reason='NO_PAIRS'}
  return {direction,sampleIds:[...sampleIds],rows,totalSamples,qualityDenominator:totalSamples,scoredSamples,
    failures,failureRate,missing,losses,termMissing,eligible,degraded,scoredPairs,meanScoredDelta,verdict,reason}
}

export function evaluateDirections(
  design:{samples:EvalSample[],minQuality?:number},runs:AnyRun[],arms:ArmNames,policy:DirectionPolicy,
):DirectionEvaluation[]{
  requireValue(design!==null&&typeof design==='object'&&Array.isArray(design.samples)&&design.samples.length>0,'design.samples')
  requireValue(arms!==null&&typeof arms==='object'&&typeof arms.baseline==='string'&&arms.baseline.trim()!==''
    &&typeof arms.candidate==='string'&&arms.candidate.trim()!==''&&arms.baseline!==arms.candidate,'arms')
  requireValue(policy!==null&&typeof policy==='object'&&typeof policy.budgetEqual==='boolean','policy')
  const minQuality=policy.minQuality??design.minQuality
  requireValue(typeof minQuality==='number'&&Number.isFinite(minQuality)&&minQuality>=0&&minQuality<=100,'minQuality')
  const samples=design.samples.map((sample,index)=>sampleOf(sample,`samples[${index}]`))
  requireValue(new Set(samples.map(sample=>sample.id)).size===samples.length,'samples')
  const index=indexRuns(runs)
  return directions.map(direction=>{
    const scoped=samples.filter(sample=>sample.direction===direction)
    requireValue(scoped.length>0,'direction')
    const rows=scoped.map(sample=>{
      const baseline=rowOf(sample,index.get(JSON.stringify([sample.id,arms.baseline])))
      const candidate=rowOf(sample,index.get(JSON.stringify([sample.id,arms.candidate])))
      const delta=baseline.status==='OK'&&candidate.status==='OK'
        ?(candidate.quality as number)-(baseline.quality as number):null
      return {id:sample.id,scenario:sample.scenario,direction:sample.direction,baseline,candidate,delta}
    })
    return summarizeDirection(direction,scoped.map(sample=>sample.id),rows,minQuality,policy.budgetEqual)
  })
}

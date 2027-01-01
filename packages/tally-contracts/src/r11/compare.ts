import {parseManifestJSON} from '../extensions.ts'
import type {ArtifactPin} from '../extensions.ts'
import type {Result} from '../index.ts'
import {id,requireValue,revision} from '../values.ts'
import {artifact,digest,invalid,literal,parsed,positive,record,stringsInOrder} from './common.ts'
import type {Digest} from './common.ts'

export type MetricSet={digest:Digest,samples:number,failures:number}
export type ResultDTO={schemaVersion:1,runLock:Digest,model:ArtifactPin,adapter:ArtifactPin,trainingReceipt:Digest,
  arms:{baseline:ArtifactPin,candidate:ArtifactPin},dev:MetricSet,retention:MetricSet,failureDenominator:number,
  reloadEvidence:Digest,resources:{wallTimeMs:number,peakMemoryBytes:number,actualSteps:number},
  approval:{state:'PENDING'|'APPROVED'|'REJECTED',reviewDigest:Digest},replay:'FULL_CPU_REPLAY'|'MODEL_REPLAY'|'READ_ONLY'}
export {type ResultDTO as R11Result}
function metrics(x:unknown,path:string):MetricSet{
  const o=record(x,'digest samples failures',path),samples=positive(o.samples,path+'.samples'),failures=revision(o.failures,path+'.failures')
  requireValue(failures<=samples,path+'.failures')
  return {digest:digest(o.digest,path+'.digest'),samples,failures}
}
export function parseResult(x:unknown):Result<ResultDTO>{
  return parsed(()=>{
    const o=record(x,'schemaVersion runLock model adapter trainingReceipt arms dev retention failureDenominator reloadEvidence resources approval replay')
    requireValue(o.schemaVersion===1,'schemaVersion')
    const arms=record(o.arms,'baseline candidate','arms'),resources=record(o.resources,'wallTimeMs peakMemoryBytes actualSteps','resources')
    const approval=record(o.approval,'state reviewDigest','approval'),dev=metrics(o.dev,'dev'),retention=metrics(o.retention,'retention')
    const failureDenominator=positive(o.failureDenominator,'failureDenominator')
    requireValue(dev.digest!==retention.digest,'retention')
    requireValue(dev.samples<=failureDenominator&&retention.samples<=failureDenominator,'failureDenominator')
    return {schemaVersion:1,runLock:digest(o.runLock,'runLock'),model:artifact(o.model,'model'),adapter:artifact(o.adapter,'adapter'),
      trainingReceipt:digest(o.trainingReceipt,'trainingReceipt'),arms:{baseline:artifact(arms.baseline,'arms.baseline'),candidate:artifact(arms.candidate,'arms.candidate')},
      dev,retention,failureDenominator,reloadEvidence:digest(o.reloadEvidence,'reloadEvidence'),
      resources:{wallTimeMs:positive(resources.wallTimeMs,'resources.wallTimeMs'),peakMemoryBytes:revision(resources.peakMemoryBytes,'resources.peakMemoryBytes'),
        actualSteps:positive(resources.actualSteps,'resources.actualSteps')},
      approval:{state:literal(approval.state,['PENDING','APPROVED','REJECTED'] as const,'approval.state'),reviewDigest:digest(approval.reviewDigest,'approval.reviewDigest')},
      replay:literal(o.replay,['FULL_CPU_REPLAY','MODEL_REPLAY','READ_ONLY'] as const,'replay')}
  })
}
export function parseResultJSON(text:string):Result<ResultDTO>{
  try{return parseResult(parseManifestJSON(text))}catch{return invalid('$')}
}

export type Verdict='BASELINE'|'CANDIDATE'|'TIE'|'INCOMPLETE'
export type ArmEvaluation={outputDigest:Digest,metricDigest:Digest,failedSamples:number,totalSamples:number}
export type CompareDirection={direction:string,sampleIds:string[],baseline:ArmEvaluation,candidate:ArmEvaluation,
  budget:{baselineSteps:number,candidateSteps:number,baselineTokens:number,candidateTokens:number},verdict:Verdict}
export type CompareDTO={schemaVersion:1,baselineRunLock:Digest,candidateRunLock:Digest,protocolDigest:Digest,inputDigest:Digest|null,directions:CompareDirection[],
  winner:Verdict,recompute:'FULL_CPU_REPLAY'|'READ_ONLY',differenceDigest:Digest,incompleteReason:string|null}
function arm(x:unknown,path:string):ArmEvaluation{
  const o=record(x,'outputDigest metricDigest failedSamples totalSamples',path),totalSamples=positive(o.totalSamples,path+'.totalSamples')
  const failedSamples=revision(o.failedSamples,path+'.failedSamples')
  requireValue(failedSamples<=totalSamples,path+'.failedSamples')
  return {outputDigest:digest(o.outputDigest,path+'.outputDigest'),metricDigest:digest(o.metricDigest,path+'.metricDigest'),failedSamples,totalSamples}
}
export function parseCompare(x:unknown):Result<CompareDTO>{
  return parsed(()=>{
    const o=record(x,'schemaVersion baselineRunLock candidateRunLock protocolDigest inputDigest directions winner recompute differenceDigest incompleteReason')
    requireValue(o.schemaVersion===1,'schemaVersion')
    requireValue(Array.isArray(o.directions)&&o.directions.length>0,'directions')
    const directions=(o.directions as unknown[]).map((v,i):CompareDirection=>{
      const d=record(v,'direction sampleIds baseline candidate budget verdict',`directions[${i}]`),budget=record(d.budget,'baselineSteps candidateSteps baselineTokens candidateTokens',`directions[${i}].budget`)
      const baselineSteps=positive(budget.baselineSteps,`directions[${i}].budget.baselineSteps`),candidateSteps=positive(budget.candidateSteps,`directions[${i}].budget.candidateSteps`)
      const baselineTokens=positive(budget.baselineTokens,`directions[${i}].budget.baselineTokens`),candidateTokens=positive(budget.candidateTokens,`directions[${i}].budget.candidateTokens`)
      const verdict=literal(d.verdict,['BASELINE','CANDIDATE','TIE','INCOMPLETE'] as const,`directions[${i}].verdict`)
      requireValue((baselineSteps===candidateSteps&&baselineTokens===candidateTokens)||verdict==='INCOMPLETE',`directions[${i}].verdict`)
      const sampleIds=stringsInOrder(d.sampleIds,`directions[${i}].sampleIds`),baseline=arm(d.baseline,`directions[${i}].baseline`),candidate=arm(d.candidate,`directions[${i}].candidate`)
      requireValue(baseline.totalSamples===sampleIds.length&&candidate.totalSamples===sampleIds.length,`directions[${i}].sampleIds`)
      return {direction:id(d.direction,`directions[${i}].direction`),sampleIds,baseline,candidate,budget:{baselineSteps,candidateSteps,baselineTokens,candidateTokens},verdict}
    })
    requireValue(new Set(directions.map(d=>d.direction)).size===directions.length,'directions')
    const winner=literal(o.winner,['BASELINE','CANDIDATE','TIE','INCOMPLETE'] as const,'winner')
    const verdicts=new Set(directions.map(d=>d.verdict)),expected:Verdict=verdicts.size===1?directions[0]!.verdict:'INCOMPLETE'
    requireValue(winner===expected,'winner')
    requireValue((winner==='INCOMPLETE')===(o.incompleteReason!==null),'incompleteReason')
    const incompleteReason=o.incompleteReason===null?null:id(o.incompleteReason,'incompleteReason')
    const recompute=literal(o.recompute,['FULL_CPU_REPLAY','READ_ONLY'] as const,'recompute')
    requireValue(recompute==='READ_ONLY'||o.inputDigest!==null,'inputDigest')
    const baselineRunLock=digest(o.baselineRunLock,'baselineRunLock'),candidateRunLock=digest(o.candidateRunLock,'candidateRunLock')
    requireValue(baselineRunLock!==candidateRunLock,'candidateRunLock')
    return {schemaVersion:1,baselineRunLock,candidateRunLock,protocolDigest:digest(o.protocolDigest,'protocolDigest'),
      inputDigest:o.inputDigest===null?null:digest(o.inputDigest,'inputDigest'),directions,winner,recompute,differenceDigest:digest(o.differenceDigest,'differenceDigest'),incompleteReason}
  })
}
export function parseCompareJSON(text:string):Result<CompareDTO>{
  try{return parseCompare(parseManifestJSON(text))}catch{return invalid('$')}
}

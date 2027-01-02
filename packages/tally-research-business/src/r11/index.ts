// R11 paired evaluation and experiment replay. Reuses R10 register/report and fixes per-arm outputs, metrics and environment.
import {canonical} from '../../../tally-contracts/src/extensions.ts'
import type {ArtifactPin} from '../../../tally-contracts/src/extensions.ts'
import {artifact,digest,literal,sha256,stringsInOrder} from '../../../tally-contracts/src/r11/common.ts'
import type {Digest} from '../../../tally-contracts/src/r11/common.ts'
import {parseCompare} from '../../../tally-contracts/src/r11/compare.ts'
import type {ArmEvaluation,CompareDTO,CompareDirection,Verdict} from '../../../tally-contracts/src/r11/compare.ts'
import {exact,object,requireValue,revision} from '../../../tally-contracts/src/values.ts'
import {register,report} from './study-bridge.ts'
import {DIRECTIONS,evaluateDirections,summarizeDirection} from './quality.ts'
import type {AnyRun,ArmRow,DirectionEvaluation,EvalSample,PairRow} from './quality.ts'

type Design={hypothesis:string,protocol:string,baseline:string,candidate:string,budget:number,
  minQuality:number,maxFailures:number,samples:EvalSample[]}
export type Environment={id:string,version:string,digest:Digest}
export type EvaluationBudget={baselineSteps:number,candidateSteps:number,baselineTokens:number,candidateTokens:number}
export type CandidateRef={runLock:Digest,artifact:ArtifactPin}
export type EvaluationPins={dev:ArtifactPin,retention:ArtifactPin}
export type EvaluationArms={baseline:{outputDigest:Digest,metricDigest:Digest,environment:Environment},
  candidate:{outputDigest:Digest,metricDigest:Digest,environment:Environment}}
export type SideStatus='COMPLETE'|'STOPPED'|'INCOMPLETE'
export type EvaluationSide={status:SideStatus,sampleIds:string[],directions:CompareDirection[],pairs:DirectionEvaluation[],
  failureDenominator:number,failures:{baseline:number,candidate:number},failureRate:{baseline:number,candidate:number},
  verdict:Verdict,incompleteReason:string|null,digest:Digest}
export type EvaluationRecord={schemaVersion:1,kind:'R11.EvalRecord',design:Design,designDigest:Digest,protocolDigest:Digest,
  pins:EvaluationPins,sampleOrder:string[],sampleOrderDigest:Digest,candidate:CandidateRef,baseline:{runLock:Digest},
  environment:{baseline:Environment,candidate:Environment},budget:EvaluationBudget,arms:EvaluationArms,
  dev:EvaluationSide,retention:EvaluationSide,compare:CompareDTO,winner:Verdict,incompleteReason:string|null,
  differenceDigest:Digest,inputDigest:Digest,recordDigest:Digest}
export type EvaluationReference={protocolDigest?:Digest,candidate?:CandidateRef,recordDigest?:Digest,differenceDigest?:Digest}
export type EvaluationOutcome={ok:boolean,recompute:'FULL_CPU_REPLAY'|'READ_ONLY',inputDigest:Digest|null,
  completeRecompute:boolean,differences:string[],compare:CompareDTO|null}
export type ReevaluationOutcome={ok:boolean,recompute:'FULL_CPU_REPLAY',inputDigest:Digest,completeRecompute:boolean,
  differences:string[],match:boolean,record:EvaluationRecord|null,compare:CompareDTO|null}

const VERDICTS=['BASELINE','CANDIDATE','TIE','INCOMPLETE'] as const
const SIDE_STATUSES=['COMPLETE','STOPPED','INCOMPLETE'] as const
const CANDIDATE_PURPOSES=['TRAIN','DEV','CANDIDATE']
const RECORD_KEYS=['schemaVersion','kind','design','designDigest','protocolDigest','pins','sampleOrder','sampleOrderDigest',
  'candidate','baseline','environment','budget','arms','dev','retention','compare','winner','incompleteReason',
  'differenceDigest','inputDigest','recordDigest']
const EMPTY_OUTPUT_DIGEST=sha256('')

function label(x:unknown,path:string):string{
  requireValue(typeof x==='string'&&x.trim()!==''&&x.length<=512,path)
  return x
}
function digestOf(x:unknown,path:string):Digest{return digest(x,path)}
function positiveInt(x:unknown,path:string):number{
  const value=revision(x,path)
  requireValue(value>0,path)
  return value
}
function countOf(x:unknown,path:string):number{return revision(x,path)}
function finiteOf(x:unknown,path:string):number{
  requireValue(typeof x==='number'&&Number.isFinite(x),path)
  return x
}
function nullableFinite(x:unknown,path:string):number|null{return x===null?null:finiteOf(x,path)}
function designOf(x:unknown):Design{
  const raw=typeof x==='string'?x:JSON.stringify(x)
  requireValue(typeof raw==='string','design')
  return register(raw,true) as Design
}
function environmentOf(x:unknown,path:string):Environment{
  const o=exact(x,'id version digest',path)
  return {id:label(o.id,path+'.id'),version:label(o.version,path+'.version'),digest:digestOf(o.digest,path+'.digest')}
}
function environmentPairOf(x:unknown,path='environment'):{baseline:Environment,candidate:Environment}{
  const o=exact(x,'baseline candidate',path)
  return {baseline:environmentOf(o.baseline,path+'.baseline'),candidate:environmentOf(o.candidate,path+'.candidate')}
}
function rejectProtectedPin(pin:ArtifactPin,path:string){
  requireValue(pin.purpose!=='SEALED_TEST'&&pin.purpose!=='FIT'&&pin.role!=='SEALED_TEST'&&pin.role!=='FIT',path)
}
function candidateOf(x:unknown,path='candidate'):CandidateRef{
  const o=exact(x,'runLock artifact',path)
  const pin=artifact(o.artifact,path+'.artifact')
  rejectProtectedPin(pin,path+'.artifact')
  requireValue(CANDIDATE_PURPOSES.includes(pin.purpose),path+'.artifact.purpose')
  return {runLock:digestOf(o.runLock,path+'.runLock'),artifact:pin}
}
function pinsOf(x:unknown,path='pins'):EvaluationPins{
  const o=exact(x,'dev retention',path)
  const dev=artifact(o.dev,path+'.dev'),retention=artifact(o.retention,path+'.retention')
  rejectProtectedPin(dev,path+'.dev')
  rejectProtectedPin(retention,path+'.retention')
  requireValue(dev.purpose==='DEV',path+'.dev.purpose')
  requireValue(retention.purpose==='RETENTION',path+'.retention.purpose')
  requireValue(canonical(dev)!==canonical(retention),path)
  return {dev,retention}
}
function baselineOf(x:unknown,path='baseline'):{runLock:Digest}{
  return {runLock:digestOf(exact(x,'runLock',path).runLock,path+'.runLock')}
}
function budgetOf(x:unknown,path='budget'):EvaluationBudget{
  const o=exact(x,'baselineSteps candidateSteps baselineTokens candidateTokens',path)
  return {baselineSteps:positiveInt(o.baselineSteps,path+'.baselineSteps'),
    candidateSteps:positiveInt(o.candidateSteps,path+'.candidateSteps'),
    baselineTokens:positiveInt(o.baselineTokens,path+'.baselineTokens'),
    candidateTokens:positiveInt(o.candidateTokens,path+'.candidateTokens')}
}
function defaultBudget(design:Design):EvaluationBudget{
  requireValue(Number.isSafeInteger(design.budget)&&design.budget>0,'design.budget')
  return {baselineSteps:design.budget,candidateSteps:design.budget,baselineTokens:design.budget,candidateTokens:design.budget}
}
function armRowOf(x:unknown,path:string):ArmRow{
  const o=exact(x,'status quality ms mib outputDigest missingTerms',path)
  const status=literal(o.status,['OK','FAILED','MISSING'] as const,path+'.status')
  const quality=o.quality===null?null:finiteOf(o.quality,path+'.quality')
  if(quality!==null)requireValue(quality>=0&&quality<=100,path+'.quality')
  const ms=nullableFinite(o.ms,path+'.ms')
  if(ms!==null)requireValue(ms>=0,path+'.ms')
  const mib=nullableFinite(o.mib,path+'.mib')
  if(mib!==null)requireValue(mib>=0,path+'.mib')
  const outputDigest=o.outputDigest===null?null:digestOf(o.outputDigest,path+'.outputDigest')
  requireValue(Array.isArray(o.missingTerms),path+'.missingTerms')
  const missingTerms=(o.missingTerms as unknown[]).map((term,index)=>label(term,`${path}.missingTerms[${index}]`))
  return {status,quality,ms,mib,outputDigest,missingTerms}
}
function pairRowOf(x:unknown,path:string):PairRow{
  const o=exact(x,'id scenario direction baseline candidate delta',path)
  return {id:label(o.id,path+'.id'),scenario:label(o.scenario,path+'.scenario'),direction:label(o.direction,path+'.direction'),
    baseline:armRowOf(o.baseline,path+'.baseline'),candidate:armRowOf(o.candidate,path+'.candidate'),
    delta:nullableFinite(o.delta,path+'.delta')}
}
function countPair(x:unknown,path:string):{baseline:number,candidate:number}{
  const o=exact(x,'baseline candidate',path)
  return {baseline:countOf(o.baseline,path+'.baseline'),candidate:countOf(o.candidate,path+'.candidate')}
}
function ratePair(x:unknown,path:string):{baseline:number,candidate:number}{
  const o=exact(x,'baseline candidate',path)
  const baseline=finiteOf(o.baseline,path+'.baseline')
  const candidate=finiteOf(o.candidate,path+'.candidate')
  requireValue(baseline>=0&&baseline<=1&&candidate>=0&&candidate<=1,path)
  return {baseline,candidate}
}
function detailOf(x:unknown,path:string):DirectionEvaluation{
  const o=exact(x,'direction sampleIds rows totalSamples qualityDenominator scoredSamples failures failureRate missing losses termMissing eligible degraded scoredPairs meanScoredDelta verdict reason',path)
  const direction=label(o.direction,path+'.direction')
  const sampleIds=stringsInOrder(o.sampleIds,path+'.sampleIds')
  requireValue(Array.isArray(o.rows),path+'.rows')
  const rows=(o.rows as unknown[]).map((row,index)=>pairRowOf(row,`${path}.rows[${index}]`))
  requireValue(rows.length===sampleIds.length,path+'.rows')
  const totalSamples=positiveInt(o.totalSamples,path+'.totalSamples')
  requireValue(totalSamples===rows.length,path+'.totalSamples')
  const qualityDenominator=positiveInt(o.qualityDenominator,path+'.qualityDenominator')
  requireValue(qualityDenominator===totalSamples,path+'.qualityDenominator')
  const scored=exact(o.scoredSamples,'baseline candidate',path+'.scoredSamples')
  const scoredSamples={baseline:countOf(scored.baseline,path+'.scoredSamples.baseline'),
    candidate:countOf(scored.candidate,path+'.scoredSamples.candidate')}
  requireValue(scoredSamples.baseline<=totalSamples&&scoredSamples.candidate<=totalSamples,path+'.scoredSamples')
  const failures=countPair(o.failures,path+'.failures')
  const failureRate=ratePair(o.failureRate,path+'.failureRate')
  requireValue(Array.isArray(o.missing),path+'.missing')
  const missing=(o.missing as unknown[]).map((entry,index)=>{
    const item=exact(entry,'sample arm',`${path}.missing[${index}]`)
    return {sample:label(item.sample,`${path}.missing[${index}].sample`),arm:label(item.arm,`${path}.missing[${index}].arm`)}
  })
  requireValue(Array.isArray(o.losses),path+'.losses')
  const losses=(o.losses as unknown[]).map((entry,index)=>label(entry,`${path}.losses[${index}]`))
  requireValue(Array.isArray(o.termMissing),path+'.termMissing')
  const termMissing=(o.termMissing as unknown[]).map((entry,index)=>{
    const item=exact(entry,'sample terms',`${path}.termMissing[${index}]`)
    requireValue(Array.isArray(item.terms),`${path}.termMissing[${index}].terms`)
    return {sample:label(item.sample,`${path}.termMissing[${index}].sample`),
      terms:(item.terms as unknown[]).map((term,termIndex)=>label(term,`${path}.termMissing[${index}].terms[${termIndex}]`))}
  })
  requireValue(typeof o.eligible==='boolean'&&typeof o.degraded==='boolean',path)
  const scoredPairs=countOf(o.scoredPairs,path+'.scoredPairs')
  requireValue(scoredPairs<=totalSamples,path+'.scoredPairs')
  const meanScoredDelta=nullableFinite(o.meanScoredDelta,path+'.meanScoredDelta')
  const verdict=literal(o.verdict,VERDICTS,path+'.verdict')
  const reason=o.reason===null?null:label(o.reason,path+'.reason')
  return {direction,sampleIds,rows,totalSamples,qualityDenominator,scoredSamples,failures,failureRate,missing,losses,
    termMissing,eligible:o.eligible,degraded:o.degraded,scoredPairs,meanScoredDelta,verdict,reason}
}
function armEvalOf(x:unknown,path:string):ArmEvaluation{
  const o=exact(x,'outputDigest metricDigest failedSamples totalSamples',path)
  const totalSamples=positiveInt(o.totalSamples,path+'.totalSamples')
  const failedSamples=countOf(o.failedSamples,path+'.failedSamples')
  requireValue(failedSamples<=totalSamples,path+'.failedSamples')
  return {outputDigest:digestOf(o.outputDigest,path+'.outputDigest'),
    metricDigest:digestOf(o.metricDigest,path+'.metricDigest'),failedSamples,totalSamples}
}
function compareDirectionOf(x:unknown,path:string):CompareDirection{
  const o=exact(x,'direction sampleIds baseline candidate budget verdict',path)
  const b=exact(o.budget,'baselineSteps candidateSteps baselineTokens candidateTokens',path+'.budget')
  return {direction:label(o.direction,path+'.direction'),sampleIds:stringsInOrder(o.sampleIds,path+'.sampleIds'),
    baseline:armEvalOf(o.baseline,path+'.baseline'),candidate:armEvalOf(o.candidate,path+'.candidate'),
    budget:{baselineSteps:positiveInt(b.baselineSteps,path+'.budget.baselineSteps'),
      candidateSteps:positiveInt(b.candidateSteps,path+'.budget.candidateSteps'),
      baselineTokens:positiveInt(b.baselineTokens,path+'.budget.baselineTokens'),
      candidateTokens:positiveInt(b.candidateTokens,path+'.budget.candidateTokens')},
    verdict:literal(o.verdict,VERDICTS,path+'.verdict')}
}
function sideOf(x:unknown,path:string):EvaluationSide{
  const o=exact(x,'status sampleIds directions pairs failureDenominator failures failureRate verdict incompleteReason digest',path)
  const status=literal(o.status,SIDE_STATUSES,path+'.status')
  const sampleIds=stringsInOrder(o.sampleIds,path+'.sampleIds')
  requireValue(Array.isArray(o.directions),path+'.directions')
  const directions=(o.directions as unknown[]).map((entry,index)=>compareDirectionOf(entry,`${path}.directions[${index}]`))
  requireValue(Array.isArray(o.pairs),path+'.pairs')
  const pairs=(o.pairs as unknown[]).map((entry,index)=>detailOf(entry,`${path}.pairs[${index}]`))
  const failureDenominator=positiveInt(o.failureDenominator,path+'.failureDenominator')
  const failures=countPair(o.failures,path+'.failures')
  const failureRate=ratePair(o.failureRate,path+'.failureRate')
  const verdict=literal(o.verdict,VERDICTS,path+'.verdict')
  const incompleteReason=o.incompleteReason===null?null:label(o.incompleteReason,path+'.incompleteReason')
  const digestValue=digestOf(o.digest,path+'.digest')
  return {status,sampleIds,directions,pairs,failureDenominator,failures,failureRate,verdict,incompleteReason,digest:digestValue}
}
function armsOf(x:unknown,path='arms'):EvaluationArms{
  const o=exact(x,'baseline candidate',path)
  const arm=(value:unknown,armPath:string)=>{
    const item=exact(value,'outputDigest metricDigest environment',armPath)
    return {outputDigest:digestOf(item.outputDigest,armPath+'.outputDigest'),
      metricDigest:digestOf(item.metricDigest,armPath+'.metricDigest'),
      environment:environmentOf(item.environment,armPath+'.environment')}
  }
  return {baseline:arm(o.baseline,path+'.baseline'),candidate:arm(o.candidate,path+'.candidate')}
}

function sortedRuns(runs:AnyRun[]):AnyRun[]{
  return [...runs].sort((left,right)=>{
    const a=JSON.stringify([left.sample,left.arm]),b=JSON.stringify([right.sample,right.arm])
    return a<b?-1:a>b?1:0
  })
}
function reportRuns(runs:AnyRun[]):unknown[]{
  return runs.map((run,index)=>{
    requireValue(run!==null&&typeof run==='object'&&!Array.isArray(run),`runs[${index}]`)
    if('failure' in run){
      const keys=Object.keys(run)
      const allowed=['sample','arm','protocol','budget','failure','ms','mib','output']
      requireValue(keys.every(key=>allowed.includes(key)),`runs[${index}]`)
      requireValue(typeof run.failure==='string'&&run.failure.trim()!=='',`runs[${index}].failure`)
      if(run.ms!==undefined)requireValue(typeof run.ms==='number'&&Number.isFinite(run.ms)&&run.ms>=0,`runs[${index}].ms`)
      if(run.mib!==undefined)requireValue(typeof run.mib==='number'&&Number.isFinite(run.mib)&&run.mib>=0,`runs[${index}].mib`)
      if(run.output!==undefined)requireValue(run.output==='',`runs[${index}].output`)
      return {sample:run.sample,arm:run.arm,protocol:run.protocol,budget:run.budget,failure:run.failure}
    }
    return run
  })
}
function armEvaluation(detail:DirectionEvaluation,arm:'baseline'|'candidate'):ArmEvaluation{
  const rows=detail.rows
  const outputDigest=sha256({type:'R11.ArmOutput',arm,direction:detail.direction,
    rows:rows.map(row=>({id:row.id,outputDigest:row[arm].outputDigest}))})
  const metricDigest=sha256({type:'R11.ArmMetric',arm,direction:detail.direction,
    rows:rows.map(row=>({id:row.id,status:row[arm].status,quality:row[arm].quality,ms:row[arm].ms,mib:row[arm].mib,
      missingTerms:row[arm].missingTerms}))})
  return {outputDigest,metricDigest,failedSamples:rows.filter(row=>row[arm].status==='FAILED').length,totalSamples:rows.length}
}
function compareDirection(detail:DirectionEvaluation,budget:EvaluationBudget,verdict:Verdict=detail.verdict):CompareDirection{
  return {direction:detail.direction,sampleIds:[...detail.sampleIds],baseline:armEvaluation(detail,'baseline'),
    candidate:armEvaluation(detail,'candidate'),budget:{...budget},verdict}
}
function overallOf(details:DirectionEvaluation[]):{verdict:Verdict,incompleteReason:string|null}{
  if(details.some(detail=>detail.verdict==='INCOMPLETE')){
    const reasons=details.filter(detail=>detail.verdict==='INCOMPLETE').map(detail=>detail.reason)
    const reason=['BUDGET_MISMATCH','MISSING_ARM','FAILURES','NO_PAIRS'].find(item=>reasons.includes(item))??'INCOMPLETE'
    return {verdict:'INCOMPLETE',incompleteReason:reason}
  }
  const values=new Set(details.map(detail=>detail.verdict))
  if(values.size===1)return {verdict:details[0]!.verdict,incompleteReason:null}
  return {verdict:'INCOMPLETE',incompleteReason:'DIRECTION_DISAGREEMENT'}
}
function expectedSideOutcome(design:Design,pairs:DirectionEvaluation[],retentionVerdict:Verdict|null,isDev:boolean){
  const totalFailures=pairs.reduce((sum,item)=>sum+item.failures.baseline+item.failures.candidate,0)
  const stopped=totalFailures>=design.maxFailures
  const raw=overallOf(pairs)
  if(stopped)return {verdict:'INCOMPLETE' as Verdict,reason:'STOPPED' as string|null,status:'STOPPED' as SideStatus,stopped,raw}
  let verdict=raw.verdict
  let reason=raw.incompleteReason
  if(isDev&&verdict==='CANDIDATE'&&retentionVerdict!==null&&retentionVerdict!=='CANDIDATE'&&retentionVerdict!=='TIE'){
    verdict='INCOMPLETE'
    reason=retentionVerdict==='BASELINE'?'RETENTION_REGRESSION':'RETENTION_INCOMPLETE'
  }
  const status:SideStatus=verdict==='INCOMPLETE'?'INCOMPLETE':'COMPLETE'
  return {verdict,reason,status,stopped,raw}
}
function sideCore(side:Omit<EvaluationSide,'digest'>|EvaluationSide){
  return {status:side.status,sampleIds:side.sampleIds,directions:side.directions,pairs:side.pairs,
    failureDenominator:side.failureDenominator,failures:side.failures,failureRate:side.failureRate,
    verdict:side.verdict,incompleteReason:side.incompleteReason}
}
function sideDigest(side:Omit<EvaluationSide,'digest'>|EvaluationSide):Digest{
  return sha256({type:'R11.EvalSide',value:sideCore(side)})
}
function sideForDifference(side:EvaluationSide){
  return {...sideCore(side),digest:side.digest}
}
function buildSide(samples:EvalSample[],design:Design,runs:AnyRun[],budget:EvaluationBudget,
  options:{isDev:boolean,retentionVerdict:Verdict|null}):EvaluationSide{
  const budgetEqual=budget.baselineSteps===budget.candidateSteps&&budget.baselineTokens===budget.candidateTokens
  const pairs=evaluateDirections({samples,minQuality:design.minQuality},runs,{baseline:design.baseline,candidate:design.candidate},{budgetEqual})
  const outcome=expectedSideOutcome(design,pairs,options.retentionVerdict,options.isDev)
  const override=outcome.stopped||(options.isDev&&outcome.raw.verdict==='CANDIDATE'&&outcome.verdict==='INCOMPLETE')
  const directions=pairs.map(detail=>compareDirection(detail,budget,override?'INCOMPLETE':detail.verdict))
  const totalSamples=samples.length
  const bFailures=pairs.reduce((sum,item)=>sum+item.failures.baseline,0)
  const cFailures=pairs.reduce((sum,item)=>sum+item.failures.candidate,0)
  const failures={baseline:bFailures,candidate:cFailures}
  const failureRate={baseline:totalSamples?bFailures/totalSamples:0,candidate:totalSamples?cFailures/totalSamples:0}
  const core={status:outcome.status,sampleIds:samples.map(sample=>sample.id),directions,pairs,
    failureDenominator:totalSamples,failures,failureRate,verdict:outcome.verdict,incompleteReason:outcome.reason}
  return {...core,digest:sideDigest(core)}
}
function orderedRows(side:EvaluationSide,order:string[]):PairRow[]{
  const map=new Map<string,PairRow>()
  for(const detail of side.pairs)for(const row of detail.rows){
    requireValue(!map.has(row.id),'ROWS')
    map.set(row.id,row)
  }
  requireValue(map.size===order.length,'ROWS')
  return order.map(id=>{const row=map.get(id);requireValue(row!==undefined,'ROWS');return row})
}
function armSummary(rows:PairRow[],arm:'baseline'|'candidate',environment:Environment){
  return {outputDigest:sha256({type:'R11.ArmOutput',arm,order:rows.map(row=>row.id),
      rows:rows.map(row=>({id:row.id,outputDigest:row[arm].outputDigest}))}),
    metricDigest:sha256({type:'R11.ArmMetric',arm,order:rows.map(row=>row.id),
      rows:rows.map(row=>({id:row.id,status:row[arm].status,quality:row[arm].quality,ms:row[arm].ms,mib:row[arm].mib,
        missingTerms:row[arm].missingTerms}))}),
    environment}
}
function differenceCore(input:{baselineRunLock:Digest,candidate:CandidateRef,protocolDigest:Digest,designDigest:Digest,
  sampleOrder:string[],budget:EvaluationBudget,environment:{baseline:Environment,candidate:Environment},arms:EvaluationArms,
  pins:EvaluationPins,dev:EvaluationSide,retention:EvaluationSide,winner:Verdict,incompleteReason:string|null,inputDigest:Digest}){
  return {baseline:input.baselineRunLock,candidate:input.candidate,protocolDigest:input.protocolDigest,
    designDigest:input.designDigest,sampleOrder:input.sampleOrder,budget:input.budget,environment:input.environment,
    arms:input.arms,pins:input.pins,dev:sideForDifference(input.dev),retention:sideForDifference(input.retention),
    winner:input.winner,incompleteReason:input.incompleteReason,inputDigest:input.inputDigest}
}
function differenceDigestOf(value:ReturnType<typeof differenceCore>):Digest{
  return sha256({type:'R11.EvalDifference',value})
}
function parseInput(x:unknown){
  const o=object(x,'$')
  const keys=Object.keys(o)
  const required=['schemaVersion','design','pins','runs','retention','candidate','baseline','environment']
  requireValue(required.every(key=>Object.hasOwn(o,key))&&keys.every(key=>required.includes(key)||key==='budget'),'$')
  requireValue(o.schemaVersion===1,'schemaVersion')
  const design=designOf(o.design)
  requireValue(Array.isArray(o.runs)&&o.runs.length>0,'runs')
  const runs=o.runs as AnyRun[]
  report(design,JSON.stringify(reportRuns(runs)))
  const retention=exact(o.retention,'samples runs','retention')
  requireValue(Array.isArray(retention.samples)&&retention.samples.length>0,'retention.samples')
  requireValue(Array.isArray(retention.runs)&&retention.runs.length>0,'retention.runs')
  const retentionDesign=register(JSON.stringify({...design,samples:retention.samples}),true) as Design
  requireValue(!retentionDesign.samples.some(sample=>design.samples.some(dev=>dev.id===sample.id)),'retention.samples')
  const retentionRuns=retention.runs as AnyRun[]
  report(retentionDesign,JSON.stringify(reportRuns(retentionRuns)))
  const candidate=candidateOf(o.candidate)
  const baseline=baselineOf(o.baseline)
  requireValue(baseline.runLock!==candidate.runLock,'candidate.runLock')
  const pins=pinsOf(o.pins)
  const environment=environmentPairOf(o.environment)
  const budget=o.budget===undefined?defaultBudget(design):budgetOf(o.budget)
  return {design,runs,retentionDesign,retentionRuns,candidate,baseline,pins,environment,budget}
}
function buildRecord(x:unknown):EvaluationRecord{
  const input=parseInput(x)
  const {design,candidate,baseline,pins,environment,budget}=input
  const retention=buildSide(input.retentionDesign.samples,input.retentionDesign,input.retentionRuns,budget,{isDev:false,retentionVerdict:null})
  const dev=buildSide(design.samples,design,input.runs,budget,{isDev:true,retentionVerdict:retention.verdict})
  const sampleOrder=design.samples.map(sample=>sample.id)
  const devRows=orderedRows(dev,sampleOrder)
  const arms={baseline:armSummary(devRows,'baseline',environment.baseline),candidate:armSummary(devRows,'candidate',environment.candidate)}
  const designDigest=sha256(design)
  const protocolDigest=sha256({type:'R11.EvalProtocol',value:design})
  const sampleOrderDigest=sha256(sampleOrder)
  const normalized={schemaVersion:1,design,pins,runs:sortedRuns(input.runs),
    retention:{samples:input.retentionDesign.samples,runs:sortedRuns(input.retentionRuns)},
    candidate,baseline,environment,budget}
  const inputDigest=sha256({type:'R11.EvalInput',value:normalized})
  const winner=dev.verdict,incompleteReason=dev.incompleteReason
  const differenceDigest=differenceDigestOf(differenceCore({baselineRunLock:baseline.runLock,candidate,protocolDigest,
    designDigest,sampleOrder,budget,environment,arms,pins,dev,retention,winner,incompleteReason,inputDigest}))
  const compare:CompareDTO={schemaVersion:1,baselineRunLock:baseline.runLock,candidateRunLock:candidate.runLock,
    protocolDigest,inputDigest,directions:dev.directions,winner,recompute:'FULL_CPU_REPLAY',differenceDigest,incompleteReason}
  const checked=parseCompare(compare)
  requireValue(checked.ok,'compare')
  const body={schemaVersion:1 as const,kind:'R11.EvalRecord' as const,design,designDigest,protocolDigest,pins,sampleOrder,
    sampleOrderDigest,candidate,baseline,environment,budget,arms,dev,retention,compare,winner,incompleteReason,
    differenceDigest,inputDigest}
  return {...body,recordDigest:sha256({type:'R11.EvalRecord',value:body})}
}

export function evaluationRecordDigest(record:unknown):Digest{
  const o=object(record,'$')
  const {recordDigest:_ignored,...body}=o
  return sha256({type:'R11.EvalRecord',value:body})
}

function rowConsistent(row:PairRow):boolean{
  const checkArm=(arm:ArmRow)=>{
    if(arm.status==='OK')return typeof arm.quality==='number'&&typeof arm.ms==='number'&&typeof arm.mib==='number'&&typeof arm.outputDigest==='string'
    if(arm.status==='FAILED')return arm.quality===null&&(arm.ms===null||arm.ms>=0)&&(arm.mib===null||arm.mib>=0)
      &&arm.outputDigest===EMPTY_OUTPUT_DIGEST
    return arm.quality===null&&arm.ms===null&&arm.mib===null&&arm.outputDigest===null&&arm.missingTerms.length===0
  }
  if(!checkArm(row.baseline)||!checkArm(row.candidate))return false
  if(row.baseline.status==='OK'&&row.candidate.status==='OK')
    return row.delta===row.candidate.quality!-row.baseline.quality!
  return row.delta===null
}
function verifySide(side:EvaluationSide,design:Design,budget:EvaluationBudget,expectedIds:string[]|null,
  retentionVerdict:Verdict|null):{problems:string[],verdict:Verdict|undefined}{
  const problems:string[]=[]
  const budgetEqual=budget.baselineSteps===budget.candidateSteps&&budget.baselineTokens===budget.candidateTokens
  const rowMap=new Map<string,PairRow>()
  for(const detail of side.pairs)for(const row of detail.rows){
    if(rowMap.has(row.id))problems.push('rows')
    rowMap.set(row.id,row)
  }
  if(canonical(side.pairs.map(item=>item.direction))!==canonical(DIRECTIONS))problems.push('directions')
  if(expectedIds){
    if(canonical(side.sampleIds)!==canonical(expectedIds))problems.push('sampleIds')
  }
  const allRowIds=side.pairs.flatMap(detail=>detail.rows.map(row=>row.id))
  if(canonical([...allRowIds].sort())!==canonical([...side.sampleIds].sort()))problems.push('sampleIds')
  if(side.directions.length!==side.pairs.length)problems.push('directions')
  const recomputedPairs:DirectionEvaluation[]=[]
  for(const detail of side.pairs){
    if(canonical(detail.sampleIds)!==canonical(detail.rows.map(row=>row.id)))problems.push('rows')
    if(expectedIds){
      const expectedScope=design.samples.filter(sample=>sample.direction===detail.direction).map(sample=>sample.id)
      if(canonical(detail.sampleIds)!==canonical(expectedScope))problems.push('sampleIds')
    }else{
      const scope=side.sampleIds.filter(id=>rowMap.get(id)?.direction===detail.direction)
      if(canonical(detail.sampleIds)!==canonical(scope))problems.push('sampleIds')
    }
    for(const row of detail.rows){
      if(row.direction!==detail.direction)problems.push('rows')
      if(!rowConsistent(row))problems.push('rows')
      if(expectedIds){
        const sample=design.samples.find(item=>item.id===row.id)
        if(!sample||sample.scenario!==row.scenario||sample.direction!==row.direction)problems.push('rows')
      }
    }
    try{
      const recomputed=summarizeDirection(detail.direction,detail.sampleIds,detail.rows,design.minQuality,budgetEqual)
      recomputedPairs.push(recomputed)
      if(canonical(recomputed)!==canonical(detail))problems.push('pairs')
    }catch{
      recomputedPairs.push(detail)
      problems.push('pairs')
    }
  }
  const outcome=expectedSideOutcome(design,recomputedPairs,retentionVerdict,expectedIds!==null)
  const override=outcome.stopped||(expectedIds!==null&&outcome.raw.verdict==='CANDIDATE'&&outcome.verdict==='INCOMPLETE')
  const expectedDirections=recomputedPairs.map(detail=>compareDirection(detail,budget,override?'INCOMPLETE':detail.verdict))
  for(const expectedDirection of expectedDirections){
    const storedDirection=side.directions.find(item=>item.direction===expectedDirection.direction)
    if(!storedDirection||canonical(storedDirection)!==canonical(expectedDirection))problems.push('directions')
  }
  const total=side.pairs.reduce((sum,detail)=>sum+detail.rows.length,0)
  if(side.failureDenominator!==total)problems.push('denominator')
  const failures={baseline:recomputedPairs.reduce((sum,item)=>sum+item.failures.baseline,0),
    candidate:recomputedPairs.reduce((sum,item)=>sum+item.failures.candidate,0)}
  if(canonical(side.failures)!==canonical(failures))problems.push('failures')
  const failureRate={baseline:total?failures.baseline/total:0,candidate:total?failures.candidate/total:0}
  if(canonical(side.failureRate)!==canonical(failureRate))problems.push('failureRate')
  if(side.verdict!==outcome.verdict||side.incompleteReason!==outcome.reason)problems.push('verdict')
  if(side.status!==outcome.status)problems.push('status')
  const expectedCore={status:outcome.status,sampleIds:side.sampleIds,directions:expectedDirections,pairs:side.pairs,
    failureDenominator:total,failures,failureRate,verdict:outcome.verdict,incompleteReason:outcome.reason}
  if(side.digest!==sideDigest(expectedCore))problems.push('digest')
  return {problems,verdict:outcome.verdict}
}

export function reviewEvaluation(record:unknown,reference?:EvaluationReference):EvaluationOutcome{
  const differences:string[]=[]
  const add=(name:string)=>{if(!differences.includes(name))differences.push(name)}
  const outcome=(compare:CompareDTO|null):EvaluationOutcome=>({ok:differences.length===0,recompute:'READ_ONLY',
    inputDigest:null,completeRecompute:false,differences,compare:differences.length===0?compare:null})
  let o:Record<string,unknown>
  try{
    o=object(record,'record')
    const keys=Object.keys(o)
    requireValue(keys.length===RECORD_KEYS.length&&RECORD_KEYS.every(key=>Object.hasOwn(o,key)),'record')
    requireValue(o.schemaVersion===1&&o.kind==='R11.EvalRecord','record')
    if(evaluationRecordDigest(o)!==o.recordDigest)add('recordDigest')
  }catch{
    if(!differences.length)differences.push('record')
    return outcome(null)
  }
  let design:Design|undefined,candidate:CandidateRef|undefined,baseline:{runLock:Digest}|undefined
  let pins:EvaluationPins|undefined,environment:{baseline:Environment,candidate:Environment}|undefined,budget:EvaluationBudget|undefined
  let arms:EvaluationArms|undefined,dev:EvaluationSide|undefined,retention:EvaluationSide|undefined,sampleOrder:string[]|undefined
  try{design=designOf(o.design)}catch{add('design')}
  try{candidate=candidateOf(o.candidate)}catch{add('candidate')}
  try{baseline=baselineOf(o.baseline)}catch{add('baseline')}
  try{pins=pinsOf(o.pins)}catch{add('pins')}
  try{environment=environmentPairOf(o.environment)}catch{add('environment')}
  try{budget=budgetOf(o.budget)}catch{add('budget')}
  try{arms=armsOf(o.arms)}catch{add('arms')}
  try{dev=sideOf(o.dev,'dev')}catch{add('dev')}
  try{retention=sideOf(o.retention,'retention')}catch{add('retention')}
  try{sampleOrder=stringsInOrder(o.sampleOrder,'sampleOrder')}catch{add('sampleOrder')}
  try{
    digestOf(o.designDigest,'designDigest')
    digestOf(o.protocolDigest,'protocolDigest')
    digestOf(o.sampleOrderDigest,'sampleOrderDigest')
    digestOf(o.differenceDigest,'differenceDigest')
    digestOf(o.inputDigest,'inputDigest')
  }catch{add('digest')}
  if(design){
    const expectedDesignDigest=sha256(design)
    if(o.designDigest!==expectedDesignDigest)add('designDigest')
    if(o.protocolDigest!==sha256({type:'R11.EvalProtocol',value:design}))add('protocolDigest')
    if(sampleOrder){
      const ids=design.samples.map(sample=>sample.id)
      if(canonical(sampleOrder)!==canonical(ids))add('sampleOrder')
      if(o.sampleOrderDigest!==sha256(sampleOrder))add('sampleOrderDigest')
    }
  }
  if(candidate&&baseline&&candidate.runLock===baseline.runLock)add('candidate')
  let retentionVerdict:Verdict|undefined
  if(design&&retention&&budget){
    const checked=verifySide(retention,design,budget,null,null)
    retentionVerdict=checked.verdict
    if(checked.problems.length)add('retention')
  }
  if(design&&dev&&budget){
    const checked=verifySide(dev,design,budget,design.samples.map(sample=>sample.id),retentionVerdict??null)
    if(checked.problems.length)add('dev')
  }
  if(design&&arms&&environment&&dev&&budget){
    try{
      const devRows=orderedRows(dev,dev.sampleIds)
      const expected={baseline:armSummary(devRows,'baseline',environment.baseline),
        candidate:armSummary(devRows,'candidate',environment.candidate)}
      if(canonical(expected)!==canonical(arms))add('arms')
    }catch{add('arms')}
  }
  if(dev){
    if(o.winner!==dev.verdict)add('winner')
    if(o.incompleteReason!==dev.incompleteReason)add('incompleteReason')
  }
  if(design&&candidate&&baseline&&pins&&environment&&budget&&arms&&dev&&retention&&sampleOrder&&typeof o.inputDigest==='string'){
    try{
      const expectedDifference=differenceDigestOf(differenceCore({baselineRunLock:baseline.runLock,candidate,
        protocolDigest:o.protocolDigest as Digest,designDigest:o.designDigest as Digest,sampleOrder,budget,environment,
        arms,pins,dev,retention,winner:o.winner as Verdict,incompleteReason:o.incompleteReason as string|null,
        inputDigest:o.inputDigest as Digest}))
      if(expectedDifference!==o.differenceDigest)add('differenceDigest')
    }catch{add('differenceDigest')}
  }
  let rawCompare:Record<string,unknown>|null=null
  try{rawCompare=object(o.compare,'compare')}catch{add('compare')}
  if(rawCompare&&design&&candidate&&baseline&&budget&&dev&&environment&&arms){
    try{
      const expectedCompare:CompareDTO={schemaVersion:1,baselineRunLock:baseline.runLock,candidateRunLock:candidate.runLock,
        protocolDigest:o.protocolDigest as Digest,inputDigest:o.inputDigest as Digest,directions:dev.directions,
        winner:o.winner as Verdict,recompute:'FULL_CPU_REPLAY',differenceDigest:o.differenceDigest as Digest,
        incompleteReason:o.incompleteReason as string|null}
      if(canonical(rawCompare)!==canonical(expectedCompare))add('compare')
      if(!parseCompare(rawCompare).ok)add('compare')
      if(!parseCompare({...expectedCompare,recompute:'READ_ONLY',inputDigest:null}).ok)add('compare')
    }catch{add('compare')}
  }
  if(reference!==undefined){
    try{
      const ref=object(reference,'reference')
      requireValue(Object.keys(ref).every(key=>['protocolDigest','candidate','recordDigest','differenceDigest'].includes(key)),'reference')
      if(ref.protocolDigest!==undefined){
        digestOf(ref.protocolDigest,'reference.protocolDigest')
        if(ref.protocolDigest!==o.protocolDigest)add('protocolDigest')
      }
      if(ref.candidate!==undefined){
        const expectedCandidate=candidateOf(ref.candidate,'reference.candidate')
        if(!candidate||canonical(expectedCandidate)!==canonical(candidate))add('candidate')
      }
      if(ref.recordDigest!==undefined){
        digestOf(ref.recordDigest,'reference.recordDigest')
        if(ref.recordDigest!==o.recordDigest)add('recordDigest')
      }
      if(ref.differenceDigest!==undefined){
        digestOf(ref.differenceDigest,'reference.differenceDigest')
        if(ref.differenceDigest!==o.differenceDigest)add('differenceDigest')
      }
    }catch{add('reference')}
  }
  let compareView:CompareDTO|null=null
  if(differences.length===0&&rawCompare){
    try{
      const view={...(structuredClone(rawCompare) as unknown as CompareDTO),recompute:'READ_ONLY' as const,inputDigest:null}
      if(parseCompare(view).ok)compareView=view
    }catch{compareView=null}
  }
  return outcome(compareView)
}

function sameDigest(left:unknown,right:unknown):boolean{
  if(left===right)return true
  if(left===undefined||right===undefined)return false
  try{return canonical(left)===canonical(right)}catch{return false}
}
function diffRecords(expected:EvaluationRecord,record:unknown):string[]{
  const differences:string[]=[]
  const stored=record!==null&&typeof record==='object'&&!Array.isArray(record)?record as Record<string,unknown>:{}
  const fields=['schemaVersion','kind','design','designDigest','protocolDigest','pins','sampleOrder','sampleOrderDigest',
    'candidate','baseline','environment','budget','arms','dev','retention','compare','winner','incompleteReason',
    'differenceDigest','inputDigest','recordDigest'] as const
  for(const field of fields){
    if(!sameDigest(expected[field],stored[field]))differences.push(field)
  }
  return differences
}

export function freezeEvaluation(input:unknown):EvaluationRecord{
  return buildRecord(input)
}

function recordShapeProblems(record:unknown):string[]{
  try{
    const o=object(record,'record')
    const keys=Object.keys(o)
    requireValue(keys.length===RECORD_KEYS.length&&RECORD_KEYS.every(key=>Object.hasOwn(o,key)),'record')
    requireValue(o.schemaVersion===1&&o.kind==='R11.EvalRecord','record')
    return []
  }catch{return ['record']}
}

export function recomputeEvaluation(record:unknown,input:unknown):EvaluationOutcome{
  if(input===null||input===undefined)throw Error('INPUT_REQUIRED')
  const shape=recordShapeProblems(record)
  if(shape.length)return {ok:false,recompute:'FULL_CPU_REPLAY',inputDigest:null,completeRecompute:false,
    differences:shape,compare:null}
  const expected=buildRecord(input)
  const differences=diffRecords(expected,record)
  const ok=differences.length===0
  return {ok,recompute:'FULL_CPU_REPLAY',inputDigest:expected.inputDigest,
    completeRecompute:true,differences,compare:ok?expected.compare:null}
}

export function reevaluateEvaluation(record:unknown,input:unknown):ReevaluationOutcome{
  if(input===null||input===undefined)throw Error('INPUT_REQUIRED')
  const reviewed=reviewEvaluation(record)
  if(!reviewed.ok)throw Error('INVALID_RECORD')
  const stored=record as EvaluationRecord
  const candidate=candidateOf(object(input,'$').candidate)
  if(candidate.runLock!==stored.candidate.runLock){
    throw Error('CANDIDATE_MISMATCH')
  }
  if(canonical(candidate.artifact)!==canonical(stored.candidate.artifact)){
    throw Error('CANDIDATE_MISMATCH')
  }
  const expected=buildRecord(input)
  const differences=diffRecords(expected,stored)
  const ok=differences.length===0
  return {ok,recompute:'FULL_CPU_REPLAY',inputDigest:expected.inputDigest,completeRecompute:true,
    differences,match:ok,record:ok?expected:null,compare:ok?expected.compare:null}
}

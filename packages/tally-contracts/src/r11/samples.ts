import type {ArtifactPin} from '../extensions.ts'
import {createCheckpoint,runEffect} from './run.ts'
import {taskKey} from './common.ts'
import type {SourceLockInput} from './source.ts'
import type {RunSpecInput,RunEvent} from './run.ts'
import type {ResultDTO,CompareDTO} from './compare.ts'

const hex=(char:string)=>char.repeat(64)
export function sampleArtifact(id:string,sha:string,role='FIT',purpose='FIT'):ArtifactPin{
  return {project:'P',version:'v1',id,kind:'dataset',sha:hex(sha),schema:'artifact/v1',role,purpose,reviewDigest:hex('9')}
}
export const sampleSourceLockInput:SourceLockInput={
  schemaVersion:1,project:'P',version:'v1',
  artifacts:[sampleArtifact('fit-zh-mm','a'),sampleArtifact('dev-zh-mm','b','DEV','DEV'),sampleArtifact('retention-zh-mm','c','RETENTION','RETENTION')],
  licenseScope:'authorized-project-snapshot',reviewDigest:hex('1'),purposes:['FIT','DEV','RETENTION'],
  roles:['FIT','DEV','RETENTION'],directions:['zh-mm','mm-zh'],familyDigest:hex('2'),orderingVersion:'order-v1',
  filteringVersion:'filter-v1',loaderVersion:'loader-v1',denominators:{raw:12,families:4,directed:8},
}
const model=(id:string,sha:string)=>{const value=sampleArtifact(id,sha,'BASE','TRAIN');return {...value,kind:'model'}}
export const sampleRunSpecInput:RunSpecInput={
  schemaVersion:1,key:taskKey({projectId:'P',versionId:'v1',phase:'implementation',taskId:'R11-I01'},'key'),graphRevision:1,
  planDigest:hex('3'),sourceLock:hex('4'),base:model('hy-mt3-1.8b','5'),tokenizer:model('hy-mt3-tokenizer','6'),
  adapter:model('lora-r11','7'),recipe:{id:'D00',version:'1',digest:hex('8')},seed:42,precision:'BF16',
  effectiveBatch:{samples:2,tokens:4096},stepBudget:8,codeDigest:hex('a'),environmentDigest:hex('b'),
}
const sampleAttempt={key:sampleRunSpecInput.key,graphRevision:1,attempt:1,provider:'local',build:'build-v1',
  device:'v100-0',inputs:hex('4'),checkpoint:null}
export const sampleRunEvent:RunEvent={
  schemaVersion:1,effect:runEffect(sampleAttempt),attempt:sampleAttempt,deviceUuid:'GPU-00000000-0000-0000-0000-000000000000',leaseEpoch:1,
  seq:1,type:'STARTED',actualSteps:0,at:'2027-01-02T00:00:00Z',refs:[],
}
const checkpointBody={
  schemaVersion:1 as const,owner:'worker-1',effect:sampleRunEvent.effect,runLock:hex('d'),globalStep:4,
  optimizer:model('optimizer','1'),scheduler:model('scheduler','2'),scaler:null,samplingCursor:'4:0',rng:model('rng','3'),
  shards:[model('adapter-shard-0','4')],shardBytes:[1024],
}
export const sampleCheckpoint=createCheckpoint(checkpointBody)
export const sampleResult:ResultDTO={
  schemaVersion:1,runLock:hex('d'),model:model('hy-mt3-1.8b','5'),adapter:model('lora-r11','7'),trainingReceipt:hex('e'),
  arms:{baseline:model('baseline-output','a'),candidate:model('candidate-output','b')},
  dev:{digest:hex('1'),samples:4,failures:1},retention:{digest:hex('2'),samples:4,failures:0},failureDenominator:4,
  reloadEvidence:hex('f'),resources:{wallTimeMs:1000,peakMemoryBytes:2048,actualSteps:8},
  approval:{state:'PENDING',reviewDigest:hex('9')},replay:'FULL_CPU_REPLAY',
}
const evaluation=(output:string,metric:string)=>({outputDigest:hex(output),metricDigest:hex(metric),failedSamples:0,totalSamples:2})
export const sampleCompare:CompareDTO={
  schemaVersion:1,baselineRunLock:hex('c'),candidateRunLock:hex('d'),protocolDigest:hex('1'),inputDigest:hex('2'),
  directions:[{direction:'zh-mm',sampleIds:['sample-1','sample-2'],baseline:evaluation('3','4'),candidate:evaluation('5','6'),
    budget:{baselineSteps:8,candidateSteps:8,baselineTokens:32768,candidateTokens:32768},verdict:'TIE'}],
  winner:'TIE',recompute:'READ_ONLY',differenceDigest:hex('7'),incompleteReason:null,
}

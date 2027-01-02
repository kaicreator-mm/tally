import {createHash} from 'node:crypto'
import {readFileSync} from 'node:fs'
import {fileURLToPath} from 'node:url'
import {parseRunSpec,sha256} from '../../../tally-contracts/src/r11/index.ts'
import type {RunSpec} from '../../../tally-contracts/src/r11/index.ts'

export const FIXED_CPU_BACKEND={worker:'apps/tally-host/src/specialization/worker.py',trainAction:'cpu-fit',reloadAction:'score-dev'} as const
export const FIXED_CPU_CODE_FILE=fileURLToPath(new URL('../../../../apps/tally-host/src/specialization/model_cpu.py',import.meta.url))
export const FIXED_CPU_CODE_DIGEST=createHash('sha256').update(readFileSync(FIXED_CPU_CODE_FILE)).digest('hex')

const BASE='copy-prior-v1',TOKENIZER='unicode-char-v1',ADAPTER='low-rank-residual'
export type FixedRow={id:string,source:string,target:string,direction:string,role?:string,group?:string,origin?:string}
export type FixedRecipe={rank:number,recovery:boolean,samplingOrder:string[]}
export type FixedSpec={base:typeof BASE,tokenizer:typeof TOKENIZER,device:'cpu',steps:number,rank:number,seed:number,recovery:boolean,dev:FixedRow[],retention:FixedRow[]}
export type FixedTrainingOptions={workDir:string,pause?:boolean,resume?:boolean}
// Single TS -> entry.py contract: the object returned here is the JSON stdin request accepted by
// apps/tally-host/src/specialization/r11/train/entry.py, including the mapped worker spec.
export type FixedTrainingRequest={
 action:'train',run:RunSpec,recipe:FixedRecipe,fit:FixedRow[],spec:FixedSpec,inputs:string,
 samplingOrder:string[],precision:'FP32',adapter:typeof ADAPTER,workDir:string,pause?:boolean,resume?:boolean,
}
const check:(ok:unknown,message:string)=>asserts ok=(ok,message)=>{if(!ok)throw new Error(message)}
const intIn=(value:unknown,min:number,max:number)=>typeof value==='number'&&Number.isInteger(value)&&value>=min&&value<=max
const nonEmpty=(value:unknown):value is string=>typeof value==='string'&&value.length>0
const tokens=(value:string)=>[...value].length

export function createFixedTrainingRequest(run:RunSpec,recipe:FixedRecipe,fit:FixedRow[],dev:FixedRow[],retention:FixedRow[]=[],options:FixedTrainingOptions):FixedTrainingRequest{
 check(options&&typeof options==='object'&&!Array.isArray(options),'options must provide workDir')
 check(nonEmpty(options.workDir),'workDir must be a non-empty string')
 check(options.pause===undefined||typeof options.pause==='boolean','pause must be boolean')
 check(options.resume===undefined||typeof options.resume==='boolean','resume must be boolean')
 check(!(options.pause&&options.resume),'cannot pause a resume')
 const parsed=parseRunSpec(run)
 if(!parsed.ok)throw new Error(`run must be a valid RunSpec: ${parsed.error.path}`)
 const value=parsed.value
 check(value.codeDigest===FIXED_CPU_CODE_DIGEST,'codeDigest must match the fixed model_cpu.py')
 check(value.precision==='FP32','precision must be FP32')
 check(value.base.id===BASE,'base id must be copy-prior-v1')
 check(value.tokenizer.id===TOKENIZER,'tokenizer id must be unicode-char-v1')
 check(value.adapter.id===ADAPTER,'adapter id must be low-rank-residual')
 check(recipe&&typeof recipe==='object'&&!Array.isArray(recipe)&&Object.keys(recipe).sort().join(',')==='rank,recovery,samplingOrder','recipe must contain only rank, recovery and samplingOrder')
 check(value.recipe.digest===sha256(recipe),'recipe digest mismatch with run.recipe.digest')
 check(intIn(recipe.rank,1,4),'rank must be an integer between 1 and 4')
 check(typeof recipe.recovery==='boolean','recipe recovery must be boolean')
 check(Array.isArray(recipe.samplingOrder)&&recipe.samplingOrder.every(id=>typeof id==='string'),'recipe samplingOrder must be a string array')
 check(intIn(value.stepBudget,2,32),'stepBudget must be an integer between 2 and 32')
 check(intIn(value.seed,0,0xffffffff),'seed must be an integer between 0 and 2**32-1')
 check(value.effectiveBatch.samples===1,'effectiveBatch.samples must be 1')
 check(intIn(value.effectiveBatch.tokens,1,Number.MAX_SAFE_INTEGER),'effectiveBatch.tokens must be a positive integer')
 check(nonEmpty(value.sourceLock),'sourceLock must be a non-empty digest')
 check(Array.isArray(fit)&&fit.length>=1&&fit.length<=32,'fit must contain between 1 and 32 rows')
 check(Array.isArray(dev)&&Array.isArray(retention),'dev and retention must be arrays')
 const ids:string[]=[],directions=new Set<string>()
 for(const [group,rows] of [['fit',fit],['dev',dev],['retention',retention]] as const){
  for(const row of rows){
   check(row&&typeof row==='object'&&nonEmpty(row.id),`${group} row id must be non-empty`)
   check(nonEmpty(row.source)&&nonEmpty(row.target),`${group} row source and target must be non-empty`)
   check(nonEmpty(row.direction),`${group} row direction must be non-empty`)
   directions.add(row.direction)
   if(group==='fit'){ids.push(row.id);check(tokens(row.target)<=value.effectiveBatch.tokens,'fit supervised tokens exceed effectiveBatch.tokens')}
  }
 }
 check(new Set(ids).size===ids.length,'fit id values must be unique')
 check(recipe.samplingOrder.length===ids.length&&recipe.samplingOrder.every((id,index)=>id===ids[index]),'sampling order differs from the recipe-locked FIT order')
 check(directions.size===1,'fit direction must be consistent across fit, dev and retention')
 const request:FixedTrainingRequest={
  action:'train',run:value,recipe:{rank:recipe.rank,recovery:recipe.recovery,samplingOrder:[...recipe.samplingOrder]},
  fit,spec:{base:BASE,tokenizer:TOKENIZER,device:'cpu',steps:value.stepBudget,rank:recipe.rank,seed:value.seed,recovery:recipe.recovery,dev,retention},
  inputs:value.sourceLock,samplingOrder:ids,precision:'FP32',adapter:ADAPTER,workDir:options.workDir,
 }
 if(options.pause!==undefined)request.pause=options.pause
 if(options.resume!==undefined)request.resume=options.resume
 return request
}

import {sha256} from '../../../tally-contracts/src/r11/index.ts'
import type {RunSpec} from '../../../tally-contracts/src/r11/index.ts'

export const FIXED_CPU_BACKEND={worker:'apps/tally-host/src/specialization/worker.py',trainAction:'cpu-fit',reloadAction:'score-dev'} as const

const BASE='copy-prior-v1',TOKENIZER='unicode-char-v1',ADAPTER='low-rank-residual'
export type FixedRow={id:string,source:string,target:string,direction:string,role?:string,group?:string,origin?:string}
export type FixedTrainingRequest={
 spec:{base:typeof BASE,tokenizer:typeof TOKENIZER,device:'cpu',steps:number,rank:number,seed:number,recovery:boolean,dev:FixedRow[],retention:FixedRow[]},
 fit:FixedRow[],inputs:string,samplingOrder:string[],precision:'FP32',adapter:typeof ADAPTER,
}
const check:(ok:unknown,message:string)=>asserts ok=(ok,message)=>{if(!ok)throw new Error(message)}
const intIn=(value:unknown,min:number,max:number)=>typeof value==='number'&&Number.isInteger(value)&&value>=min&&value<=max
const nonEmpty=(value:unknown):value is string=>typeof value==='string'&&value.length>0
const tokens=(value:string)=>[...value].length

export function createFixedTrainingRequest(run:RunSpec,recipe:{rank:number,recovery:boolean,samplingOrder:string[]},fit:FixedRow[],dev:FixedRow[],retention:FixedRow[]=[]):FixedTrainingRequest{
 check(run&&typeof run==='object','run must be a RunSpec')
 check(run.precision==='FP32','precision must be FP32')
 check(run.base?.id===BASE,'base id must be copy-prior-v1')
 check(run.tokenizer?.id===TOKENIZER,'tokenizer id must be unicode-char-v1')
 check(run.adapter?.id===ADAPTER,'adapter id must be low-rank-residual')
 check(recipe&&typeof recipe==='object'&&!Array.isArray(recipe)&&Object.keys(recipe).sort().join(',')==='rank,recovery,samplingOrder','recipe must contain only rank, recovery and samplingOrder')
 check(run.recipe?.digest===sha256(recipe),'recipe digest mismatch with run.recipe.digest')
 check(intIn(recipe.rank,1,4),'rank must be an integer between 1 and 4')
 check(typeof recipe.recovery==='boolean','recipe recovery must be boolean')
 check(intIn(run.stepBudget,2,32),'stepBudget must be an integer between 2 and 32')
 check(intIn(run.seed,0,0xffffffff),'seed must be an integer between 0 and 2**32-1')
 check(run.effectiveBatch&&run.effectiveBatch.samples===1,'effectiveBatch.samples must be 1')
 check(intIn(run.effectiveBatch.tokens,1,Number.MAX_SAFE_INTEGER),'effectiveBatch.tokens must be a positive integer')
 check(nonEmpty(run.sourceLock),'sourceLock must be a non-empty digest')
 check(Array.isArray(fit)&&fit.length>=1&&fit.length<=32,'fit must contain between 1 and 32 rows')
 check(Array.isArray(dev)&&Array.isArray(retention),'dev and retention must be arrays')
 const ids:string[]=[],directions=new Set<string>()
 for(const [group,rows] of [['fit',fit],['dev',dev],['retention',retention]] as const){
  for(const row of rows){
   check(row&&typeof row==='object'&&nonEmpty(row.id),`${group} row id must be non-empty`)
   check(nonEmpty(row.source)&&nonEmpty(row.target),`${group} row source and target must be non-empty`)
   check(nonEmpty(row.direction),`${group} row direction must be non-empty`)
   directions.add(row.direction)
   if(group==='fit'){ids.push(row.id);check(tokens(row.target)<=run.effectiveBatch.tokens,'fit supervised tokens exceed effectiveBatch.tokens')}
  }
 }
 check(new Set(ids).size===ids.length,'fit id values must be unique')
 check(Array.isArray(recipe.samplingOrder)&&recipe.samplingOrder.length===ids.length&&recipe.samplingOrder.every((id,index)=>id===ids[index]),'sampling order differs from the recipe-locked FIT order')
 check(directions.size===1,'fit direction must be consistent across fit, dev and retention')
 return {spec:{base:BASE,tokenizer:TOKENIZER,device:'cpu',steps:run.stepBudget,rank:recipe.rank,seed:run.seed,recovery:recipe.recovery,dev,retention},
  fit,inputs:run.sourceLock,samplingOrder:ids,precision:'FP32',adapter:ADAPTER}
}

import {spawnSync} from 'node:child_process'
import {createHash} from 'node:crypto'
import {readFileSync} from 'node:fs'
import {fileURLToPath} from 'node:url'
import {createRunSpec,sampleArtifact,sampleRunSpecInput,sha256} from '../../../../../packages/tally-contracts/src/r11/index.ts'
import {createFixedTrainingRequest} from '../../../../../packages/tally-model-business/src/r11/index.ts'

export const root=fileURLToPath(new URL('../../../../../',import.meta.url))
export const entry=fileURLToPath(new URL('../../../../../apps/tally-host/src/specialization/r11/train/entry.py',import.meta.url))
export const reloadEntry=fileURLToPath(new URL('../../../../../apps/tally-host/src/specialization/r11/train/reload.py',import.meta.url))
export const checkpointPath=workDir=>`${workDir}/checkpoint`
export const resultPath=workDir=>`${workDir}/result.json`

export const recipe={rank:2,recovery:false,samplingOrder:['fit-1','fit-2']}
export const fit=[
  {id:'fit-1',group:'family-a',role:'FIT',origin:'local',direction:'zh-my',source:'甲',target:'က'},
  {id:'fit-2',group:'family-b',role:'FIT',origin:'local',direction:'zh-my',source:'甲乙',target:'ခ'},
]
export const dev=[{id:'dev-1',group:'family-c',role:'DEV_SELECTION',origin:'local',direction:'zh-my',source:'甲丙',target:'က'}]

const code=fileURLToPath(new URL('../../../../../apps/tally-host/src/specialization/model_cpu.py',import.meta.url))
const artifact=(id,kind)=>{const value=sampleArtifact(id,id==='copy-prior-v1'?'5':id==='unicode-char-v1'?'6':'7',kind==='model'?'BASE':kind==='tokenizer'?'TOKENIZER':'ADAPTER','TRAIN');return {...value,kind}}

export function makeRun(delta={},recipeDelta={}){
  const fixedRecipe={...recipe,...recipeDelta}
  return createRunSpec({
    ...sampleRunSpecInput,
    base:artifact('copy-prior-v1','model'),tokenizer:artifact('unicode-char-v1','tokenizer'),
    adapter:artifact('low-rank-residual','adapter'),
    recipe:{id:'cpu-char-sft',version:'1',digest:sha256(fixedRecipe)},
    seed:42,precision:'FP32',effectiveBatch:{samples:1,tokens:64},stepBudget:6,
    codeDigest:createHash('sha256').update(readFileSync(code)).digest('hex'),
    environmentDigest:sha256({schema:'r11-fixed-cpu-environment/v1'}),
    ...delta,
  })
}

export function request(workDir,delta={}){
  const {run,recipe:recipeBody,fit:fitRows,dev:devRows,retention:retentionRows,pause,resume,...extra}=delta
  if(Object.keys(extra).length)throw new Error('unsupported request override: '+Object.keys(extra).join(','))
  return createFixedTrainingRequest(run??makeRun(),recipeBody??recipe,fitRows??fit,devRows??dev,retentionRows??[],
    {workDir,pause,resume})
}

export function execute(script,input){
  return spawnSync(process.platform==='win32'?'python':'python3',['-I','-B',script],{
    cwd:root,input:JSON.stringify(input),encoding:'utf8',timeout:30000,
  })
}

export function train(input){
  const result=execute(entry,input)
  if(result.status!==0)throw new Error(`train exited ${result.status}: ${result.stderr}`)
  return JSON.parse(result.stdout)
}

export function reload(modelPath,devRows=dev){
  const result=execute(reloadEntry,{modelPath,dev:devRows})
  if(result.status!==0)throw new Error(`reload exited ${result.status}: ${result.stderr}`)
  return JSON.parse(result.stdout)
}

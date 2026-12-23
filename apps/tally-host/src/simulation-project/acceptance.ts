// TEST phase runner. One `node --test` process runs two files: the fixed host acceptance (a host-owned
// file in this source tree the model can never touch; its sha256 is pinned before and re-checked after
// the run) and the model's own csv.test.mjs. The child's exit code alone decides; the TAP output must
// also prove every fixed test actually executed, so an empty or skipping reply cannot sneak through.
import {spawn} from 'node:child_process'
import {readFileSync,writeFileSync} from 'node:fs'
import {dirname,join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {sha256} from './envelopes.ts'
import type {TestArtifacts} from './types.ts'

export const FIXED_TEST_NAMES=[
 'SIM-01 BOM','SIM-02 CRLF','SIM-03 comma','SIM-04 quote doubling','SIM-05 embedded newline',
 'SIM-06 full rows and columns','SIM-07 empty input','SIM-08 numbers','SIM-09 browser download bytes',
] as const
export const PROJECT_TEST_FILE='csv.test.mjs'

export function fixedAcceptancePath():string{
 return join(dirname(fileURLToPath(import.meta.url)),'host-acceptance','orders-csv.test.mjs')
}

// Curated child environment: nothing from the user's shell beyond what node itself needs on this OS,
// and never any model credentials (the module has none to give).
function childEnv(projectDir:string):Record<string,string>{
 const env:Record<string,string>={}
 for(const key of ['PATH','PATHEXT','SYSTEMROOT','COMSPEC','TEMP','TMP','NUMBER_OF_PROCESSORS','OS','windir']){
  const v=process.env[key]
  if(typeof v==='string')env[key]=v
 }
 env.SIM_PROJECT_DIR=projectDir
 return env
}
export type RunTestsOptions={hostOnly?:boolean,workspace:string,timeoutMs?:number,logPath:string}

export async function runAcceptance(opts:RunTestsOptions):Promise<TestArtifacts>{
 const started=Date.now()
 const fixedPath=fixedAcceptancePath()
 const reasons:string[]=[]
 let fixedBefore:string
 let fixedContent:string
 try{
  fixedContent=readFileSync(fixedPath,'utf8')
  fixedBefore=sha256(fixedContent)
 }
 catch(err){return blank(opts,started,['FIXED_ACCEPTANCE_UNREADABLE:'+(err instanceof Error?err.message:'io')])}
 // Self-check: the fixed file must still declare the tests it promises to the verdict logic.
 for(const name of FIXED_TEST_NAMES)if(!fixedContent.includes(name))reasons.push('FIXED_TESTS_DRIFT')
 const args=['--test','--test-reporter','tap',fixedPath,...(opts.hostOnly?[]:[join(opts.workspace,PROJECT_TEST_FILE)])]
 const exitCode=await new Promise<{code:number|null,signal:string|null,stdout:Buffer,stderr:Buffer,timeout:boolean}>(
  resolve=>{
   const child=spawn(process.execPath,args,{cwd:opts.workspace,env:childEnv(opts.workspace),shell:false})
   let out:Buffer=Buffer.alloc(0),err:Buffer=Buffer.alloc(0),timeout=false
   const timer=setTimeout(()=>{timeout=true;child.kill()},opts.timeoutMs??60_000)
   child.stdout.on('data',c=>{out=Buffer.concat([out,c])})
   child.stderr.on('data',c=>{err=Buffer.concat([err,c])})
   child.on('error',e=>{clearTimeout(timer);resolve({code:null,signal:null,stdout:out,stderr:Buffer.concat([err,Buffer.from(String(e.message))]),timeout})})
   child.on('close',(code,signal)=>{clearTimeout(timer);resolve({code,signal,stdout:out,stderr:err,timeout})})
  })
 const logBytes=Buffer.concat([exitCode.stdout,Buffer.from(`\n--stderr--\n`),exitCode.stderr])
 try{writeFileSync(opts.logPath,logBytes)}
 catch{reasons.push('TEST_LOG_UNAVAILABLE')}
 const tap=exitCode.stdout.toString('utf8')
 const fixedAfter=sha256(readFileSync(fixedPath))
 const fixedIntact=fixedAfter===fixedBefore
 if(!fixedIntact)reasons.push('FIXED_ACCEPTANCE_MODIFIED_DURING_RUN')
 if(exitCode.timeout)reasons.push('TEST_RUN_TIMEOUT')
 const passCount=/^# pass (\d+)$/m.exec(tap)?.[1]
 const failCount=/^# fail (\d+)$/m.exec(tap)?.[1]
 const found=FIXED_TEST_NAMES.filter(name=>tap.includes(name))
 const missing=FIXED_TEST_NAMES.filter(name=>!found.includes(name))
 if(missing.length>0)reasons.push('FIXED_TESTS_NOT_RUN:'+missing.join(','))
 if(!passCount||Number(passCount)<FIXED_TEST_NAMES.length||failCount!=='0'||/^# (?:skipped|todo|cancelled) [1-9]/m.test(tap))
  reasons.push('TEST_COUNTS_INCOMPLETE')
 if(exitCode.code!==0)reasons.push('EXIT_CODE_'+String(exitCode.code))
 return {
  attempt:0,workspace:opts.workspace,exitCode:exitCode.code,ok:reasons.length===0,
  at:started,durationMs:Date.now()-started,
  fixedSha256Before:fixedBefore,fixedSha256After:fixedAfter,fixedIntact,
  fixedNamesFound:[...found],missingFixedNames:[...missing],
  passCount:passCount?Number(passCount):null,failCount:failCount?Number(failCount):null,
  tapSha256:sha256(logBytes),signal:exitCode.signal,reasons:[...new Set(reasons)],
 }
}
function blank(opts:RunTestsOptions,started:number,reasons:string[]):TestArtifacts{
 return {attempt:0,workspace:opts.workspace,exitCode:null,ok:false,at:started,durationMs:Date.now()-started,
  fixedSha256Before:'',fixedSha256After:'',fixedIntact:false,fixedNamesFound:[],missingFixedNames:[...FIXED_TEST_NAMES],
  passCount:null,failCount:null,tapSha256:sha256(''),signal:null,reasons}
}

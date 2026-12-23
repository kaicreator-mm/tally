import {sources} from './fixtures.mjs'
import {spawnSync} from 'node:child_process'
import {mkdirSync,writeFileSync} from 'node:fs'
import {join} from 'node:path'
import {randomUUID} from 'node:crypto'
import {isDeepStrictEqual} from 'node:util'
import {digest} from '../../../packages/tally-engineering-business/v220.ts'

export const starter='export default function solve(input) { return null }\n'
const file='candidate/patch'
const runner=`import {readFileSync} from 'node:fs'
const {code,inputs}=JSON.parse(readFileSync(0,'utf8'))
const {default:solve}=await import('data:text/javascript;base64,'+Buffer.from(code).toString('base64'))
process.stdout.write(JSON.stringify(inputs.map(x=>({result:solve(x)}))))`
const env=Object.fromEntries(['PATH','SystemRoot','TEMP','TMP','HOME','USERPROFILE','DOCKER_CONFIG'].filter(k=>process.env[k]).map(k=>[k,process.env[k]]))
function cmd(program,args,cwd,input,extra={}){
 const result=spawnSync(program,args,{cwd,env:{...env,...extra},encoding:'utf8',input,
  timeout:15000,maxBuffer:262144,killSignal:'SIGKILL',windowsHide:true})
 if(result.error)throw Error('PROCESS_UNAVAILABLE')
 return result
}
export function sandbox(image){
 if(!/^sha256:[a-f0-9]{64}$/.test(image))throw Error('PIN_LOCAL_IMAGE_ID')
 const run=(code,inputs)=>{
  const name='tally-'+randomUUID()
  let res
  try{
   res=cmd('docker',['run','--rm','-i','--name',name,'--pull=never','--network=none',
    '--read-only','--cap-drop=ALL','--security-opt=no-new-privileges','--user=65534:65534',
    '--memory=128m','--cpus=1','--pids-limit=32','--entrypoint=node',image,
    '--input-type=module','-e',runner],undefined,JSON.stringify({code,inputs}))
  }catch{
   cmd('docker',['rm','-f',name])
   throw Error('SANDBOX_INTERRUPTED')
  }
  if([125,126,127].includes(res.status)||res.signal)throw Error('SANDBOX_UNAVAILABLE')
  return res.status===0?res.stdout:''
 }
 if(run('export default x=>x',[1])!=='[{"result":1}]')throw Error('SANDBOX_PREFLIGHT')
 return run
}
// The caller supplies only a constrained code proposal. Git operations and expected
// outputs stay with the host. This local path is for repository-owned fixtures only.
export function fixtureRunner(code,inputs){
 if(code!==starter&&!Object.values(sources).includes(code))throw Error('FIXTURE_ONLY')
 const res=cmd(process.execPath,['--input-type=module','-e',runner],undefined,JSON.stringify({code,inputs}))
 return res.status===0?res.stdout:''
}
export class CandidateAgent {
 constructor(root,run){
  this.root=root
  this.run=run
  mkdirSync(root)
  this.git('init','--quiet','--template=')
  mkdirSync(join(root,'candidate'))
  this.initial=this.commit(starter,'baseline')
 }
 git(...args){
  const r=cmd('git',['-c','core.autocrlf=false','-c','commit.gpgSign=false','-c','user.name=Tally R4',
   '-c','user.email=experiment@localhost',...args],this.root,undefined,{GIT_CONFIG_NOSYSTEM:'1',GIT_CONFIG_GLOBAL:process.platform==='win32'?'NUL':'/dev/null'})
  if(r.status!==0)throw Error('GIT_FAILED')
  return r.stdout
 }
 commit(code,label){
  writeFileSync(join(this.root,file),code)
  this.git('add','--',file)
  this.git('commit','--quiet','--allow-empty','-m',label)
  const commit=this.git('rev-parse','HEAD').trim(),tree=this.git('rev-parse','HEAD^{tree}').trim()
  if(this.git('show',commit+':'+file)!==code||this.git('status','--porcelain'))throw Error('CONTENT_DRIFT')
  return {commit,tree,source:digest(code)}
 }
 verify(code,task,n){
  const revision=this.commit(code,'candidate-'+n)
  return {...revision,run:randomUUID(),...score(this.run,this.git('show',revision.commit+':'+file),task)}
 }
}
export function score(run,code,task){
  const rows=[...task.examples,...task.checks]
  const output=run(code,rows.map(r=>r[0]))
  let got
  try{got=JSON.parse(output)}catch{got=[]}
  const failed=rows.flatMap((row,i)=>Array.isArray(got)&&got.length===rows.length&&
    isDeepStrictEqual(got[i],{result:row[1]})?[]:[i<task.examples.length?'example-'+(i+1):'hidden-'+(i+1-task.examples.length)])
  return {failed,passed:failed.length===0,outputDigest:digest(output)}
}

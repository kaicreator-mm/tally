import {mkdirSync} from 'node:fs'
import {randomUUID} from 'node:crypto'
import {spawnSync} from 'node:child_process'
import {isDeepStrictEqual} from 'node:util'
import {CandidateAgent,sandbox} from '../experiment/agent.mjs'
import {paths,link} from './bank.mjs'
import {digest,ChangeScopeElement} from '../../../packages/tally-engineering-business/v220.ts'

// Only Git plumbing, no checkout of model-controlled paths, hooks, shell or remote.
export class Repository {
 constructor(root,create=true){
  this.root=root
  if(create){mkdirSync(root);this.git('init','--quiet','--bare','--template=')}
  if(this.git('remote').trim()||this.git('rev-parse','--is-bare-repository').trim()!=='true')throw Error('REMOTE_OR_WORKTREE')
 }
 git(...args){return CandidateAgent.prototype.git.call(this,...args)}
 pipe(input,...args){
  const env={PATH:process.env.PATH,SystemRoot:process.env.SystemRoot,GIT_CONFIG_GLOBAL:process.platform==='win32'?'NUL':'/dev/null',GIT_CONFIG_NOSYSTEM:'1'}
  const r=spawnSync('git',args,{cwd:this.root,env,encoding:'utf8',input,timeout:12000,windowsHide:true})
  if(r.status!==0)throw Error('GIT_OBJECT')
  return r.stdout.trim()
 }
 commit(files,parent,label){
  const candidateDigest=new ChangeScopeElement().validate(files,paths)
  const entries=paths.map(p=>'100644 blob '+this.pipe(files[p],'hash-object','-w','--stdin')+'\t'+p.split('/')[2]+'\n')
  const src=this.pipe(entries.join(''),'mktree')
  const sub=this.pipe('040000 tree '+src+'\tsrc\n','mktree')
  const tree=this.pipe('040000 tree '+sub+'\tcandidate\n','mktree')
  const commit=this.git('commit-tree',tree,...(parent?['-p',parent]:[]),'-m',label).trim()
  this.git('update-ref','refs/heads/'+label,commit,'0'.repeat(commit.length))
  const ref={parent,commit,tree,candidateDigest}
  this.read(ref)
  return ref
 }
 read({commit,tree,candidateDigest,parent}){
  if(!/^[a-f0-9]{40,64}$/.test(commit)||this.git('show','-s','--format=%T:%P',commit).trim()!==tree+':'+(parent||'')||
    this.git('ls-tree','-r','--name-only',commit).trim()!==paths.join('\n'))throw Error('REVISION')
  const files=Object.fromEntries(paths.map(p=>[p,this.git('show',commit+':'+p)]))
  if(new ChangeScopeElement().validate(files,paths)!==candidateDigest)throw Error('DRIFT')
  return files
 }
}
function moduleUrl(s){return 'data:text/javascript;base64,'+Buffer.from(s).toString('base64')}
export function bundle(files){
 const service=files[paths[1]]
 if(!service.startsWith(link))return 'throw Error("INTERFACE")'
 const url=moduleUrl(files[paths[0]])
 return "import policy from '"+url+"'\nimport solve from '"+moduleUrl(service.replace('./policy.mjs',url))+"'\n"+
  'export default rows=>{const before=JSON.stringify(rows);const policyResults=rows.map(r=>policy(r));const service=solve(rows);if(JSON.stringify(rows)!==before)throw Error("MUTATION");return {policy:policyResults,service}}'
}
export function docker(image){
 const isolated=sandbox(image)
 return (files,rows)=>isolated(bundle(files),rows)
}
// No untrusted code runs on this path. Match exact, repository-owned fixtures.
export function fixture(task){
 return (files,inputs)=>{
  if(![task.reference,task.initial].some(f=>isDeepStrictEqual(f,files)))throw Error('UNTRUSTED_FIXTURE')
  const js="import solve from '"+moduleUrl(bundle(files))+"'\nimport {readFileSync} from 'node:fs';process.stdout.write(JSON.stringify(JSON.parse(readFileSync(0,'utf8')).map(x=>({result:solve(x)}))))"
  const r=spawnSync(process.execPath,['--input-type=module','-e',js],{env:{},input:JSON.stringify(inputs),encoding:'utf8',timeout:5000})
  if(r.status!==0)throw Error('REFERENCE_EXECUTION')
  return r.stdout
 }
}
export function verify(run,files,suite,kind){
 const output=run(files,suite.map(c=>c[0]))
 let got
 try{got=JSON.parse(output)}catch{}
 const failed=[],violations=[]
 suite.forEach(([,expected],i)=>{
  if(!Array.isArray(got)||got.length!==suite.length||!isDeepStrictEqual(got[i],{result:expected}))failed.push(kind+'-'+i)
  if(got?.[i]?.result?.policy?.some instanceof Function&&got[i].result.policy.some((v,j)=>v===true&&expected.policy[j]===false))violations.push(i)
 })
 return {kind,run:randomUUID(),suiteDigest:digest(suite),verificationOutputDigest:digest(output),
  passed:!failed.length,failed,violations}
}

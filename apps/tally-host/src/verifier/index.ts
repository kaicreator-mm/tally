import {execFileSync} from 'node:child_process'
import {migration} from '../storage/migrations.ts'
import type {Store} from '../storage/store.ts'
import {classifyEvidence} from '../../../../packages/tally-engineering-business/src/quality/index.ts'
import type {Candidate,Required,Observations} from '../../../../packages/tally-engineering-business/src/quality/index.ts'
import {digest,requireFact as check,valid} from '../../../../packages/tally-engineering-business/src/tasks/index.ts'
export const VERIFICATION=[migration('verification/1',tx=>{
 tx.run('CREATE TABLE verification_reports(seq INTEGER PRIMARY KEY,series TEXT NOT NULL,run TEXT UNIQUE NOT NULL,body TEXT NOT NULL)',[])
 tx.run('CREATE TABLE candidate_actions(id TEXT PRIMARY KEY,receipt TEXT)',[])
})]
type Part=Candidate&{task:string,builder:string,base:string,writes:string[]}
const gitId=(s:string)=>/^[0-9a-f]{40}$/.test(s)
const normalized=(p:string)=>{
 check(valid(p)&&!/[\\:\x00-\x1f]/.test(p)&&p.split('/').every(x=>x&&x!=='.'&&x!=='..'&&!/[. ]$/.test(x)&&x.toLowerCase()!=='.git'),'PATH')
 return p.normalize('NFC').toLowerCase()
}
export function readGit(cwd:string,repoId:string):Candidate{
 const git=(...args:string[])=>execFileSync('git',['--no-replace-objects','-c','core.fsmonitor=false',...args],{
   cwd,encoding:'utf8',timeout:8000,env:{PATH:process.env.PATH,GIT_CONFIG_NOSYSTEM:'1',GIT_CONFIG_GLOBAL:process.platform==='win32'?'NUL':'/dev/null',GIT_OPTIONAL_LOCKS:'0'}}).trim()
 const commit=git('rev-parse','--verify','HEAD')
 check(gitId(commit)&&!git('status','--porcelain','--untracked-files=all'),'DIRTY')
 const tree=git('rev-parse',commit+'^{tree}')
 check(gitId(tree)&&git('rev-parse','HEAD')===commit,'CHANGED')
 return {repoId,commit,tree}
}
// All git identities and changed paths are read by the verifier, never by the agent.
export function sealCandidate(series:string,parts:Part[],head:Candidate,changed:string[]){
 const first=parts[0]
 check(first&&valid(series)&&valid(head.repoId)&&gitId(head.commit)&&gitId(head.tree)&&changed.length,'EMPTY')
 check(new Set(parts.map(p=>p.task)).size===parts.length,'DUPLICATE')
 const grants:string[]=[]
 for(const p of parts){
  check(valid(p.builder)&&p.builder===p.builder.trim()&&valid(p.task)&&gitId(p.base)&&p.base===first.base&&p.repoId===head.repoId&&
   gitId(p.commit)&&gitId(p.tree)&&p.writes.length,'INCOMPATIBLE')
  for(const write of p.writes){
   const w=normalized(write)
   check(!grants.some(g=>g===w||g.startsWith(w+'/')||w.startsWith(g+'/')),'OVERLAP')
   grants.push(w)
  }
 }
 if(parts.length===1)check(first.commit===head.commit&&first.tree===head.tree,'DIFFERENT_TREE')
 for(const path of changed){
  normalized(path)
  check(parts.some(p=>p.writes.some(w=>path===w||path.startsWith(w+'/'))),'WRITE_SET')
 }
 const body=structuredClone({series,parts,head,changed})
 return {...body,digest:digest(body)}
}
export type Seal=ReturnType<typeof sealCandidate>
type Facts={actor:string,independent:boolean,candidate:Seal,required:Required,observations:Observations}
type Report={run:string,seal:string,actor:string,outcome:string,verdict:string,proofs:string[],head:Candidate,requirements:string}
export function createVerifier(db:Store,read:(series:string)=>Facts){
 function history(series:string):Report[]{
  const rows=db.select<{body:string}>('SELECT body FROM verification_reports WHERE series=? ORDER BY seq LIMIT 200',[series],200)
  check(rows.length<200,'HISTORY_LIMIT')
  return rows.map(x=>JSON.parse(x.body) as Report)
 }
 function inspect(c:Seal){
  const f=read(c.series)
  check(digest(f.candidate)===digest(c)&&sealCandidate(c.series,c.parts,c.head,c.changed).digest===c.digest&&
   digest(f.required.candidate)===digest(c.head),'STALE_SEAL')
  check(valid(f.actor)&&f.actor===f.actor.trim()&&f.independent===true&&c.parts.every(p=>p.builder.toLowerCase()!==f.actor.toLowerCase())&&
    f.observations.held.every(x=>!x.selfReported&&x.by===f.actor&&x.binding.commit===c.head.commit&&
     x.binding.tree===c.head.tree&&x.binding.repoId===c.head.repoId&&c.parts.some(p=>p.builder===x.binding.subject)),'INDEPENDENCE')
  // A joint verification covers the sealed tree, never a subset of unrelated candidate heads.
  for(const part of c.parts){
   check(part.commit===c.head.commit&&part.tree===c.head.tree,'UNVERIFIED_JOIN')
   check(c.changed.some(path=>part.writes.some(w=>path===w||path.startsWith(w+'/')))&&
    f.observations.held.some(x=>x.binding.subject===part.builder),'MISSING_CONTRIBUTION')
  }
  const v=classifyEvidence(f.required,f.observations)
  check(v.ok,'EVIDENCE')
  if(c.parts.length>1&&v.value.outcome==='PASS'){
   // A record naming a builder counts only when it proves a required atom on this candidate.
   for(const subject of new Set(c.parts.map(p=>p.builder))){
    const held=f.observations.held.filter(x=>x.binding.subject===subject)
    const member=classifyEvidence(f.required,{...f.observations,held})
    check(member.ok&&member.value.matrix.some(row=>row.state==='PASS'),'MISSING_CONTRIBUTION')
   }
  }
  return {seal:c.digest,actor:f.actor,outcome:v.value.outcome,verdict:v.value.digest,head:c.head,
    proofs:f.observations.held.map(x=>x.record.digest),requirements:digest(f.required)}
 }
 function verifyIndependent(c:Seal,run:string){
  const revision=db.snapshot().revision
  check(valid(run),'RUN')
  const report={run,...inspect(c)}
  const stored=db.transact(revision,tx=>tx.run('INSERT INTO verification_reports(series,run,body) VALUES(?,?,?)',[c.series,run,JSON.stringify(report)]))
  check(stored.kind==='applied','CONFLICT')
  return report
 }
 function eligible(c:Seal){
  const current=inspect(c),rows=history(c.series),last=rows.at(-1)
  return !!last&&last.seal===c.digest&&last.verdict===current.verdict&&last.requirements===current.requirements&&
    current.outcome==='PASS'&&rows.every(r=>r.head.repoId!==c.head.repoId||r.head.commit!==c.head.commit||r.outcome==='PASS')
 }
 return {history,verifyIndependent,eligible}
}

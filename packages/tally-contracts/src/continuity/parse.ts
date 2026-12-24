import type {Result} from '../values.ts'
import {parse,requireValue,id,ids,instant,revision,choose,object} from '../values.ts'
import type {Ref} from './types.ts'
import type {TaskKey,Phase} from '../index.ts'
import type {
  Scope,Anchor,ImportSource,Coverage,Observation,Proposal,ProposalMatch,ProposalConflict,NextSuggestion,
  Evidence,Handoff,Receipt,Snapshot,SnapshotTask,PendingDecision,
} from './types.ts'
import {
  IMPORT_SOURCE_KINDS,MATCH_BASES,EVIDENCE_KINDS,EVIDENCE_RESULTS,WORK_PROGRESS,RECONCILIATION_STATUS,REF_KINDS,
} from './types.ts'
import type {MatchBasis,EvidenceResult,WorkProgress,ReconciliationStatus} from './types.ts'

// Pure validators only: no clock, filesystem, network or random source is touched.
const PHASE_NAMES=['requirements','architecture','implementation','testing','operations'] as const satisfies readonly Phase[]
const HASH_HEX=/^[a-f0-9]{64}$/
const HANDLE=/^[A-Za-z0-9][A-Za-z0-9._-]*$/
const MEDIA=/^[\w.+-]+\/[\w.+-]+$/
const SECRET=/(?:bearer\s|gh[pousr]_[A-Za-z0-9]{10,}|github_pat_|\bsk-[A-Za-z0-9]{12,}|token=|password=|-----BEGIN [A-Z ]*PRIVATE KEY)/i
function refuse(check:unknown,path:string):asserts check{requireValue(check,path)}
const objectId=(x:unknown,path:string):string=>{const v=id(x,path);refuse(/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(v),path);return v}
function refuseSecrets(value:unknown,path:string):void{
  if(typeof value==='string')refuse(!SECRET.test(value),path)
  else if(Array.isArray(value))for(const item of value)refuseSecrets(item,path)
  else if(value!==null&&typeof value==='object')for(const [k,nested] of Object.entries(value))refuseSecrets(nested,path+'.'+k)
}
function parseRefInner(x:unknown):Result<Ref>{
  return parse(()=>{
    const o=shape(x,['kind','refId','label','digest','mediaType','origin'],[])
    const kind=choose(o.kind,REF_KINDS,'ref.kind')
    const refId=id(o.refId,'ref.refId'),origin=id(o.origin,'ref.origin')
    refuse(HANDLE.test(refId)&&refId.length<=128,'ref.refId')
    refuse(HANDLE.test(origin)&&origin.length<=128,'ref.origin')
    const label=id(o.label,'ref.label'),mediaType=id(o.mediaType,'ref.mediaType'),digest=id(o.digest,'ref.digest')
    refuse(label.trim().length>0&&label.length<=200,'ref.label')
    refuse(HASH_HEX.test(digest),'ref.digest')
    refuse(MEDIA.test(mediaType),'ref.mediaType')
    refuseSecrets([refId,origin,label,mediaType],'ref')
    return {kind,refId,label,digest,mediaType,origin}
  })
}
function parseRefValue(x:unknown,path:string):Ref{
  const r=parseRefInner(x)
  if(!r.ok)requireValue(false,path)
  return r.value
}

function shape(x:unknown,required:readonly string[],optional:readonly string[],path='$'):Record<string,unknown>{
  const o=object(x,path)
  for(const k of required)refuse(Object.hasOwn(o,k),path==='$'?k:path+'.'+k)
  for(const k of Object.keys(o))refuse(required.includes(k)||optional.includes(k),path==='$'?k:path+'.'+k)
  return o
}

function schemaVersionOf(o:Record<string,unknown>,path:string):{schemaVersion?:1}{
  if(!Object.hasOwn(o,'schemaVersion'))return {}
  refuse(o.schemaVersion===1,path==='$'?'schemaVersion':path+'.schemaVersion')
  return {schemaVersion:1}
}

function textOf(x:unknown,max:number,path:string):string{
  refuse(typeof x==='string'&&x.trim().length>0&&x.length<=max&&!/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(x),path)
  refuseSecrets(x,path)
  return x as string
}

function arrayOf(x:unknown,path:string,max=10000):unknown[]{
  refuse(Array.isArray(x)&&(x as unknown[]).length<=max,path)
  return x as unknown[]
}

// Repo-relative file path (or directory prefix with trailing '/'). Never absolute, no '..', '\\', drive or URL.
function repoPathEntry(x:unknown,path:string,allowDirPrefix:boolean):string{
  refuse(typeof x==='string'&&(x as string).length>0&&(x as string).length<=512,path)
  const raw=x as string
  refuse(!raw.includes('\\')&&!raw.includes('://')&&!raw.startsWith('/')&&!/^[A-Za-z]:/.test(raw)&&!/[\x00-\x1f\x7f]/.test(raw),path)
  const body=allowDirPrefix&&raw.endsWith('/')?raw.slice(0,-1):raw
  refuse(body.length>0,path)
  const parts=body.split('/')
  refuse(parts.every(p=>p!==''&&p!=='.'&&p!=='..'&&!p.endsWith('.')),path)
  return raw
}

// Branch or git ref name (or refs/heads/...), never a URL or control-character string.
function refName(x:unknown,path:string):string{
  refuse(typeof x==='string'&&(x as string).length>0&&(x as string).length<=255,path)
  const s = x as string
  refuse(s===s.trim(),path)
  return refNameChecked(s,path)
}
function refNameChecked(s:string,path:string):string{
  refuse(!s.includes('://')&&!/[\x00-\x1f\x7f\s]/.test(s)&&!s.startsWith('/')&&!s.endsWith('/')&&!s.includes('..'),path)
  return s
}

function taskKeyOf(x:unknown,path:string):TaskKey{
  const o=shape(x,['projectId','versionId','phase','taskId'],[],path)
  const projectId=id(o.projectId,path+'.projectId'),versionId=id(o.versionId,path+'.versionId')
  const phase=choose(o.phase,PHASE_NAMES,path+'.phase'),taskId=id(o.taskId,path+'.taskId')
  return {projectId,versionId,phase,taskId}
}

function sub<T>(r:Result<T>,path:string):T{
  if(!r.ok)requireValue(false,path)
  return r.value
}
function refOfField(x:unknown,path:string):Ref{
  return parseRefValue(x,path)
}

export const parseScope=(x:unknown):Result<Scope>=>parse(()=>{
  const o=shape(x,['projectId','versionId','repoId','ref'],['taskKey','actor','schemaVersion'])
  const projectId=id(o.projectId,'projectId'),versionId=id(o.versionId,'versionId'),repoId=id(o.repoId,'repoId')
  const ref=refName(o.ref,'ref')
  const out:Scope={projectId,versionId,repoId,ref}
  if(Object.hasOwn(o,'taskKey')){
    const tk=taskKeyOf(o.taskKey,'taskKey')
    refuse(tk.projectId===projectId&&tk.versionId===versionId,'taskKey')
    out.taskKey=tk
  }
  if(Object.hasOwn(o,'actor'))out.actor=id(o.actor,'actor')
  Object.assign(out,schemaVersionOf(o,'$'))
  return out
})
export const parseContinuityScope=parseScope

export const parseAnchor=(x:unknown):Result<Anchor>=>parse(()=>{
  const o=shape(x,['baseSha','headSha','treeSha','observedAt','bindingRevision','planDigest','revision'],['evidenceSha','schemaVersion'])
  const baseSha=o.baseSha===null?null:objectId(o.baseSha,'baseSha')
  const headSha=objectId(o.headSha,'headSha'),treeSha=objectId(o.treeSha,'treeSha')
  refuse(headSha.length===treeSha.length,'treeSha')
  if(baseSha!==null)refuse(baseSha.length===headSha.length,'baseSha')
  refuse(typeof o.planDigest==='string'&&HASH_HEX.test(o.planDigest),'planDigest')
  const out:Anchor={
    baseSha,headSha,treeSha,
    observedAt:instant(o.observedAt,'observedAt'),
    bindingRevision:revision(o.bindingRevision,'bindingRevision'),
    planDigest:o.planDigest as string,
    revision:revision(o.revision,'revision'),
  }
  if(Object.hasOwn(o,'evidenceSha'))out.evidenceSha=o.evidenceSha===null?null:objectId(o.evidenceSha,'evidenceSha')
  Object.assign(out,schemaVersionOf(o,'$'))
  return out
})

const ownerRepo=(x:unknown,path:string):string=>{
  refuse(typeof x==='string'&&(x as string).length<=200,path)
  const s=x as string
  refuse(/^[a-z\d_-][a-z\d._-]*\/[a-z\d_-][a-z\d._-]*$/i.test(s)&&!s.includes('..'),path)
  return s
}
const posInt=(x:unknown,path:string):number=>{
  refuse(typeof x==='number'&&Number.isSafeInteger(x)&&x>0,path)
  return x
}

export const parseImportSource=(x:unknown):Result<ImportSource>=>parse<ImportSource>(()=>{
  const base=object(x,'$')
  const kind=choose(base.kind,IMPORT_SOURCE_KINDS,'kind')
  const sv=schemaVersionOf(base,'$')
  const repoId=Object.hasOwn(base,'repoId')?{repoId:id(base.repoId,'repoId')}: {}
  const repository=()=>Object.hasOwn(base,'repository')?{repository:ownerRepo(base.repository,'repository')}: {}
  switch(kind){
    case 'githubRef':{
      shape(x,['kind','repository','ref'],['repoId','schemaVersion'])
      return {kind,repository:ownerRepo(base.repository,'repository'),ref:refName(base.ref,'ref'),...repoId,...sv}
    }
    case 'commit':{
      shape(x,['kind','sha'],['repository','repoId','schemaVersion'])
      return {kind,sha:objectId(base.sha,'sha'),...repository(),...repoId,...sv}
    }
    case 'pr':{
      shape(x,['kind','number'],['repository','repoId','draft','headSha','schemaVersion'])
      const draft=Object.hasOwn(base,'draft')?base.draft:undefined
      if(draft!==undefined)refuse(typeof draft==='boolean','draft')
      const headSha=Object.hasOwn(base,'headSha')?objectId(base.headSha,'headSha'):undefined
      return {kind,number:posInt(base.number,'number'),...repository(),...repoId,
        ...(draft!==undefined?{draft}:{}),...(headSha!==undefined?{headSha}:{}),...sv}
    }
    case 'issue':{
      shape(x,['kind','number'],['repository','repoId','schemaVersion'])
      return {kind,number:posInt(base.number,'number'),...repository(),...repoId,...sv}
    }
    case 'comment':{
      shape(x,['kind','commentId'],['number','repository','repoId','schemaVersion'])
      const number=Object.hasOwn(base,'number')?{number:posInt(base.number,'number')}: {}
      return {kind,commentId:posInt(base.commentId,'commentId'),...number,...repository(),...repoId,...sv}
    }
    case 'report':{
      shape(x,['kind','reportId'],['ref','schemaVersion'])
      return {kind,reportId:id(base.reportId,'reportId'),...(Object.hasOwn(base,'ref')?{ref:refOfField(base.ref,'ref')}:{}),...sv}
    }
    case 'worktree':{
      shape(x,['kind','alias'],['commit','dirty','schemaVersion'])
      refuse(typeof base.alias==='string'&&HANDLE.test(base.alias)&&(base.alias as string).length<=128,'alias')
      const commit=base.commit===undefined||base.commit===null?null:objectId(base.commit,'commit')
      let dirty:boolean
      if(commit===null){
        refuse(base.dirty!==false,'dirty')
        dirty=true
      }else{
        if(base.dirty!==undefined)refuse(typeof base.dirty==='boolean','dirty')
        dirty=base.dirty===undefined?false:base.dirty as boolean
      }
      const out:Extract<ImportSource,{kind:'worktree'}>={kind,alias:base.alias as string,dirty,...sv}
      if(base.commit!==undefined)out.commit=commit
      return out
    }
    case 'receipt':{
      shape(x,['kind','handoffId'],['attemptId','schemaVersion'])
      return {kind,handoffId:id(base.handoffId,'handoffId'),...(Object.hasOwn(base,'attemptId')?{attemptId:id(base.attemptId,'attemptId')}:{}),...sv}
    }
  }
})

const parseCoverage=(x:unknown,path:string):Coverage=>{
  const o=shape(x,['status','truncated','invisible','deleted','drafts','gaps'],[],path)
  const status=choose(o.status,['complete','partial'] as const,path+'.status')
  refuse(typeof o.truncated==='boolean',path+'.truncated')
  const invisible=ids(o.invisible,path+'.invisible'),deleted=ids(o.deleted,path+'.deleted')
  const drafts=ids(o.drafts,path+'.drafts'),gaps=ids(o.gaps,path+'.gaps')
  refuse(status==='partial'?gaps.length>0:gaps.length===0,path+'.gaps')
  const hidden=new Set(invisible)
  refuse(deleted.every(d=>!hidden.has(d)),path+'.deleted')
  return {status,truncated:o.truncated as boolean,invisible,deleted,drafts,gaps}
}

export const parseObservation=(x:unknown):Result<Observation>=>parse(()=>{
  const o=shape(x,['sourceKind','stableId','sourceRevision','digest','observedAt','scope','locator','coverage','changeSummary'],['schemaVersion'])
  const sourceKind=choose(o.sourceKind,IMPORT_SOURCE_KINDS,'sourceKind')
  refuse(typeof o.digest==='string'&&HASH_HEX.test(o.digest),'digest')
  const locator=textOf(o.locator,512,'locator')
  refuse(!locator.includes('://')&&!locator.startsWith('/')&&!/^[A-Za-z]:/.test(locator)
    &&locator.split('/').every(p=>p!==''&&p!=='.'&&p!=='..'),'locator')
  return {
    sourceKind,stableId:id(o.stableId,'stableId'),sourceRevision:textOf(o.sourceRevision,256,'sourceRevision'),
    digest:o.digest as string,observedAt:instant(o.observedAt,'observedAt'),
    scope:sub(parseScope(o.scope),'scope'),locator,coverage:parseCoverage(o.coverage,'coverage'),
    changeSummary:textOf(o.changeSummary,4096,'changeSummary'),...schemaVersionOf(o,'$'),
  }
})

function nextList(x:unknown,path:string,scope:Scope):NextSuggestion[]{
  return arrayOf(x,path).map((item,i)=>{
    const p=path+'['+i+']'
    const o=shape(item,['action','label'],['taskKey','href'],p)
    const action=id(o.action,p+'.action'),label=textOf(o.label,200,p+'.label')
    const out:NextSuggestion={action,label}
    if(Object.hasOwn(o,'taskKey')){
      const tk=taskKeyOf(o.taskKey,p+'.taskKey')
      refuse(tk.projectId===scope.projectId&&tk.versionId===scope.versionId,p+'.taskKey')
      out.taskKey=tk
    }
    if(Object.hasOwn(o,'href')){
      refuse(typeof o.href==='string'&&(o.href.startsWith('#/')||(o.href.startsWith('/')&&!o.href.startsWith('//'))),p+'.href')
      out.href=o.href as string
    }
    return out
  })
}

export const parseProposal=(x:unknown):Result<Proposal>=>parse(()=>{
  const o=shape(x,['previewId','scope','anchor','expectedRevision','sourceDigest','policyVersion','matches','unmatched','conflicts','gaps','next','expiresAt'],['schemaVersion'])
  const scope=sub(parseScope(o.scope),'scope'),anchor=sub(parseAnchor(o.anchor),'anchor')
  refuse(typeof o.sourceDigest==='string'&&HASH_HEX.test(o.sourceDigest),'sourceDigest')
  const matches:ProposalMatch[]=arrayOf(o.matches,'matches').map((item,i)=>{
    const p='matches['+i+']'
    const m=shape(item,['sourceId','taskKey','basis'],[],p)
    const taskKey=taskKeyOf(m.taskKey,p+'.taskKey')
    refuse(taskKey.projectId===scope.projectId&&taskKey.versionId===scope.versionId,p+'.taskKey')
    return {sourceId:id(m.sourceId,p+'.sourceId'),taskKey,basis:choose(m.basis,MATCH_BASES,p+'.basis') as MatchBasis}
  })
  const conflicts:ProposalConflict[]=arrayOf(o.conflicts,'conflicts').map((item,i)=>{
    const p='conflicts['+i+']'
    const c=shape(item,['sourceId','candidates','reason'],[],p)
    const candidates=arrayOf(c.candidates,p+'.candidates').map((k,j)=>taskKeyOf(k,p+'.candidates['+j+']'))
    refuse(candidates.length>0,p+'.candidates')
    return {sourceId:id(c.sourceId,p+'.sourceId'),candidates,reason:id(c.reason,p+'.reason')}
  })
  return {
    previewId:id(o.previewId,'previewId'),scope,anchor,expectedRevision:revision(o.expectedRevision,'expectedRevision'),
    sourceDigest:o.sourceDigest as string,policyVersion:id(o.policyVersion,'policyVersion'),matches,
    unmatched:ids(o.unmatched,'unmatched'),conflicts,gaps:ids(o.gaps,'gaps'),
    next:nextList(o.next,'next',scope),expiresAt:instant(o.expiresAt,'expiresAt'),...schemaVersionOf(o,'$'),
  }
})

export const parseEvidence=(x:unknown):Result<Evidence>=>parse(()=>{
  const o=shape(x,['evidenceId','taskKey','criterionId','sourceSha','treeSha','environment','command','result','ref','summary','kind'],['schemaVersion'])
  const sourceSha=objectId(o.sourceSha,'sourceSha'),treeSha=objectId(o.treeSha,'treeSha')
  refuse(sourceSha.length===treeSha.length,'treeSha')
  return {
    evidenceId:id(o.evidenceId,'evidenceId'),taskKey:taskKeyOf(o.taskKey,'taskKey'),criterionId:id(o.criterionId,'criterionId'),
    sourceSha,treeSha,environment:textOf(o.environment,200,'environment'),command:textOf(o.command,500,'command'),
    result:choose(o.result,EVIDENCE_RESULTS,'result') as EvidenceResult,ref:refOfField(o.ref,'ref'),
    summary:textOf(o.summary,4096,'summary'),kind:choose(o.kind,EVIDENCE_KINDS,'kind'),...schemaVersionOf(o,'$'),
  }
})

export const parseHandoff=(x:unknown):Result<Handoff>=>parse(()=>{
  const o=shape(x,['schemaVersion','handoffId','scope','taskKey','baseSha','planDigest','goal','writeSet','acceptance','sourceRefs','previousAttempts','gaps','returnFormat'],[])
  refuse(o.schemaVersion===1,'schemaVersion')
  const scope=sub(parseScope(o.scope),'scope'),taskKey=taskKeyOf(o.taskKey,'taskKey')
  refuse(taskKey.projectId===scope.projectId&&taskKey.versionId===scope.versionId,'taskKey')
  if(scope.taskKey)refuse(scope.taskKey.projectId===taskKey.projectId&&scope.taskKey.versionId===taskKey.versionId
    &&scope.taskKey.phase===taskKey.phase&&scope.taskKey.taskId===taskKey.taskId,'taskKey')
  refuse(typeof o.planDigest==='string'&&HASH_HEX.test(o.planDigest),'planDigest')
  const writeSet=arrayOf(o.writeSet,'writeSet').map((w,i)=>repoPathEntry(w,'writeSet['+i+']',true))
  refuse(new Set(writeSet).size===writeSet.length,'writeSet')
  const acceptance=arrayOf(o.acceptance,'acceptance',1000).map((a,i)=>textOf(a,4096,'acceptance['+i+']'))
  refuse(acceptance.length>0,'acceptance')
  const sourceRefs=arrayOf(o.sourceRefs,'sourceRefs').map((r,i)=>parseRefValue(r,'sourceRefs['+i+']'))
  return {
    schemaVersion:1,handoffId:id(o.handoffId,'handoffId'),scope,taskKey,baseSha:objectId(o.baseSha,'baseSha'),
    planDigest:o.planDigest as string,goal:textOf(o.goal,4096,'goal'),writeSet,acceptance,sourceRefs,
    previousAttempts:ids(o.previousAttempts,'previousAttempts'),gaps:ids(o.gaps,'gaps'),returnFormat:id(o.returnFormat,'returnFormat'),
  }
})

export const parseReceipt=(x:unknown):Result<Receipt>=>parse(()=>{
  const o=shape(x,['handoffId','attemptId','changedPaths','checks','openItems','links'],['sourceSha','treeSha','evidenceSha','schemaVersion'])
  const out:Receipt={
    handoffId:id(o.handoffId,'handoffId'),attemptId:id(o.attemptId,'attemptId'),
    changedPaths:arrayOf(o.changedPaths,'changedPaths').map((p,i)=>repoPathEntry(p,'changedPaths['+i+']',false)),
    checks:arrayOf(o.checks,'checks').map((c,i)=>{
      const p='checks['+i+']'
      const co=shape(c,['id','result'],[],p)
      return {id:id(co.id,p+'.id'),result:choose(co.result,EVIDENCE_RESULTS,p+'.result') as EvidenceResult}
    }),
    openItems:arrayOf(o.openItems,'openItems').map((s,i)=>textOf(s,1024,'openItems['+i+']')),
    links:arrayOf(o.links,'links').map((r,i)=>parseRefValue(r,'links['+i+']')),
  }
  for(const key of ['sourceSha','treeSha','evidenceSha'] as const){
    if(Object.hasOwn(o,key)){
      if(key==='sourceSha')out.sourceSha=o.sourceSha===null?null:objectId(o.sourceSha,'sourceSha')
      else if(key==='treeSha')out.treeSha=o.treeSha===null?null:objectId(o.treeSha,'treeSha')
      else out.evidenceSha=o.evidenceSha===null?null:objectId(o.evidenceSha,'evidenceSha')
    }
  }
  if(out.sourceSha!=null&&out.treeSha!=null)refuse(out.sourceSha.length===out.treeSha.length,'treeSha')
  Object.assign(out,schemaVersionOf(o,'$'))
  return out
})
export const parseContinuityReceipt=parseReceipt

export function isCompleteReceipt(r:Receipt):boolean{
  return r.sourceSha!=null&&r.treeSha!=null&&r.checks.length>0
}
export function receiptDisposition(r:Receipt):'READY'|'PENDING_VERIFICATION'{
  return isCompleteReceipt(r)?'READY':'PENDING_VERIFICATION'
}

export const parseSnapshot=(x:unknown):Result<Snapshot>=>parse(()=>{
  const o=shape(x,['revision','anchor','coverage','confirmedAt','tasks','activeHandoffs','leaseRefs','pendingDecisions','suggestions','previousRevision'],['schemaVersion'])
  const anchor=sub(parseAnchor(o.anchor),'anchor'),coverage=parseCoverage(o.coverage,'coverage')
  const tasks:SnapshotTask[]=arrayOf(o.tasks,'tasks').map((t,i)=>{
    const p='tasks['+i+']'
    const to=shape(t,['taskKey','evidenceIds','progress','reconciliation'],[],p)
    const evidenceIds=ids(to.evidenceIds,p+'.evidenceIds')
    const progress=choose(to.progress,WORK_PROGRESS,p+'.progress') as WorkProgress
    const reconciliation=choose(to.reconciliation,RECONCILIATION_STATUS,p+'.reconciliation') as ReconciliationStatus
    if(progress==='VERIFIED')refuse(evidenceIds.length>0,p+'.evidenceIds')
    return {taskKey:taskKeyOf(to.taskKey,p+'.taskKey'),evidenceIds,progress,reconciliation}
  })
  const activeHandoffs=arrayOf(o.activeHandoffs,'activeHandoffs').map((h,i)=>sub(parseHandoff(h),'activeHandoffs['+i+']'))
  const pendingDecisions:PendingDecision[]=arrayOf(o.pendingDecisions,'pendingDecisions').map((d,i)=>{
    const p='pendingDecisions['+i+']'
    const dobj=shape(d,['decisionId','kind','sourceIds','candidates'],[],p)
    return {
      decisionId:id(dobj.decisionId,p+'.decisionId'),kind:id(dobj.kind,p+'.kind'),sourceIds:ids(dobj.sourceIds,p+'.sourceIds'),
      candidates:arrayOf(dobj.candidates,p+'.candidates').map((k,j)=>taskKeyOf(k,p+'.candidates['+j+']')),
    }
  })
  const previousRevision=o.previousRevision===null?null:revision(o.previousRevision,'previousRevision')
  const rev=revision(o.revision,'revision')
  if(previousRevision!==null)refuse(previousRevision<rev,'previousRevision')
  const suggestions:NextSuggestion[]=arrayOf(o.suggestions,'suggestions').map((s,i)=>{
    const p='suggestions['+i+']'
    const so=shape(s,['action','label'],['taskKey','href'],p)
    const out:NextSuggestion={action:id(so.action,p+'.action'),label:textOf(so.label,200,p+'.label')}
    if(Object.hasOwn(so,'taskKey'))out.taskKey=taskKeyOf(so.taskKey,p+'.taskKey')
    if(Object.hasOwn(so,'href')){
      refuse(typeof so.href==='string'&&(so.href.startsWith('#/')||(so.href.startsWith('/')&&!so.href.startsWith('//'))),p+'.href')
      out.href=so.href as string
    }
    return out
  })
  return {
    revision:rev,anchor,coverage,confirmedAt:instant(o.confirmedAt,'confirmedAt'),tasks,activeHandoffs,
    leaseRefs:ids(o.leaseRefs,'leaseRefs'),pendingDecisions,suggestions,previousRevision,...schemaVersionOf(o,'$'),
  }
})

export function importSourceKey(s:ImportSource):string{
  switch(s.kind){
    case 'githubRef':return `githubRef:${s.repository}@${s.ref}`
    case 'commit':return `commit:${s.repository??''}:${s.sha}`
    case 'pr':return `pr:${s.repository??''}#${s.number}`
    case 'issue':return `issue:${s.repository??''}#${s.number}`
    case 'comment':return `comment:${s.repository??''}:${s.commentId}`
    case 'report':return `report:${s.reportId}`
    case 'worktree':return `worktree:${s.alias}`
    case 'receipt':return `receipt:${s.handoffId}:${s.attemptId??''}`
  }
}

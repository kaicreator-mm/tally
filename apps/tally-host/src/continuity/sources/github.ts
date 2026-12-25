// R8.1 C02 GitHub continuity source over the independent read-only GithubReadPort.
// First read and incremental read: branch head (full commit SHA + Tree SHA), fast-forward range
// commits via compare, PRs (head/merge commit/draft), issues with bidirectional dependencies,
// issue/PR comments revisions. Issues, PRs and comments are refreshed independently even when HEAD
// did not move (L2 reconciliation rule 1).
// Hard rules enforced here:
// - Read-only: never writes GitHub, never executes repository text, never treats unread pages or
//   `since`-filtered omissions as deletions.
// - Incomplete reads (rate limit, cut-short/repeated pages, failed dependencies/compare, 403
//   invisibility, cross-repo sources) produce partial coverage with non-empty gaps, watermarkCandidate
//   = null and canAdvanceWatermark = false.
// - Explicit 404 deletions are diagnosed in coverage.deleted (disjoint from invisible) without
//   stalling the branch watermark forever. Draft PRs are separated in coverage.drafts.
// - Force push / divergence / branch disappearance freeze automatic mapping (mappingFrozen = true),
//   preserve baseSha = previous head for baseline re-selection, and never advance watermark.

import {parseScope} from '../../../../../packages/tally-contracts/src/continuity/index.ts'
import type {ImportSource,Observation,Scope} from '../../../../../packages/tally-contracts/src/continuity/index.ts'
import type {GithubCommit,GithubIssueDetail,GithubPull,GithubReadPort} from '../../adapters/github/ports.ts'
import {classifyHeadChange,emptyCoverage,locatorPath,locatorSegment,makeObservation} from '../delta.ts'
import {sanitizeExcerptField} from '../../../../../packages/tally-engineering-business/src/continuity/material-brief.ts'
import {buildSourceResult,safeMessage} from './common.ts'
import type {PreviousWatermarkInput,SourceDiagnostic,SourceReadResult} from './types.ts'

const OBJECT_ID=/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/
const REPO_RE=/^([A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?)\/([A-Za-z0-9_.-]+)$/

export type GithubSourceInput={
  scope:Scope
  repository:string
  previous?:PreviousWatermarkInput|null
  sources?:readonly ImportSource[]
  includeDependencies?:boolean
  includeLists?:boolean
}
export type GithubSourceOptions={
  now?:()=>string
  maxDependencyIssues?:number
  maxCommits?:number
}

type RefusalLike={reason:string,retryable:boolean,status:number|null}

function isoInstant(s:string|null|undefined):string|null{
  if(typeof s!=='string')return null
  const t=Date.parse(s)
  return Number.isNaN(t)?null:new Date(t).toISOString()
}

const cmpStr=(a:string,b:string)=>a<b?-1:a>b?1:0
const sortedNums=(xs:readonly number[]):number[]=>[...new Set(xs)].sort((a,b)=>a-b)
const sortedStrings=(xs:readonly string[]):string[]=>[...new Set(xs)].sort(cmpStr)

export async function readGithubSource(
  port:GithubReadPort,
  input:GithubSourceInput,
  options:GithubSourceOptions={},
):Promise<SourceReadResult>{
  const observedAt=(()=>{
    const raw=options.now?options.now():new Date().toISOString()
    return isoInstant(raw)??new Date().toISOString()
  })()
  const scopeParsed=parseScope(input.scope)
  const repoMatch=typeof input.repository==='string'?REPO_RE.exec(input.repository):null
  const repoName=repoMatch?.[2]??''
  const repoSlug=repoMatch&&repoName!=='.'&&repoName!=='..'?`${(repoMatch[1]??'').toLowerCase()}/${repoName}`:null

  const prevHeadRaw=input.previous?.headSha??null
  const prevHead=typeof prevHeadRaw==='string'&&OBJECT_ID.test(prevHeadRaw)?prevHeadRaw:null
  const prevCursorRaw=isoInstant(input.previous?.cursor??null)
  const prevCursorMs=prevCursorRaw!==null?Date.parse(prevCursorRaw):null

  const baseResult=(code:string,diagnostics:SourceDiagnostic[],baseSha:string|null):SourceReadResult=>buildSourceResult({
    kind:'github',repository:repoSlug,ref:scopeParsed.ok?scopeParsed.value.ref:(typeof input.scope?.ref==='string'?input.scope.ref:''),
    headSha:null,treeSha:null,baseSha, cursor:null,observedAt,
    observations:[],gaps:[code],invisible:[],deleted:[],drafts:[],truncated:false,mappingFrozen:false,diagnostics,
  })

  if(!scopeParsed.ok||repoSlug===null){
    return baseResult('INVALID_INPUT',[{code:'INVALID_INPUT',retryable:false,status:422,resource:'scope',message:safeMessage('INVALID_SCOPE')}],prevHead)
  }
  const scope=scopeParsed.value
  const repo=repoSlug

  const gaps:string[]=[],invisible:string[]=[],deleted:string[]=[],drafts:string[]=[]
  const diagnostics:SourceDiagnostic[]=[]
  const observations:Observation[]=[]
  const excluded=new Set<string>()
  let truncated=false,mappingFrozen=false,maxCursorMs:number|null=prevCursorMs

  const seeTimestamp=(iso:string|null|undefined)=>{
    const norm=isoInstant(iso)
    if(norm===null)return
    const ms=Date.parse(norm)
    if(maxCursorMs===null||ms>maxCursorMs)maxCursorMs=ms
  }

  const refLocatorFor=(ref:string)=>locatorPath(['repos',repo,'git', 'ref',...ref.replace(/^refs\//,'').split('/')]) // avoid drive/URL prefixes
  const branchStableId=(ref:string)=>`github:ref:${repo}@${ref}`
  const commitStableId=(sha:string)=>`github:commit:${repo}:${sha}`
  const prStableId=(n:number)=>`github:pr:${repo}:${n}`
  const issueStableId=(n:number)=>`github:issue:${repo}:${n}`
  const commentStableId=(id:number)=>`github:comment:${repo}:${id}`

  const addDiag=(code:string,retryable:boolean,status:number|null,resource:string)=>{
    diagnostics.push({code,retryable,status,resource,message:safeMessage(code)})
  }
  const addGap=(code:string,opts:{retryable?:boolean,status?:number|null,resource?:string}={})=>{
    gaps.push(code)
    if(code==='PAGINATION_INCOMPLETE'||code==='REPEATED_PAGE'||code==='COMPARE_TRUNCATED'||code==='COMMITS_TRUNCATED')truncated=true
    addDiag(code,opts.retryable??false,opts.status??null,opts.resource??`repos/${repo}`)
  }
  const addRefusal=(r:RefusalLike,resource:string)=>{
    addGap(r.reason,{retryable:r.retryable,status:r.status,resource})
  }

  const commitObs=(c:GithubCommit):Observation=>makeObservation({
    sourceKind:'commit',stableId:commitStableId(c.sha),sourceRevision:c.sha,observedAt,scope,locator:locatorPath(['repos',repo,'commits',c.sha]),coverage:emptyCoverage(),
    facts:{kind:'commit',sha:c.sha,treeSha:c.treeSha,parentShas:c.parentShas,committedAt:c.committedAt,
      messageDigest:c.messageDigest,messageSummary:c.messageSummary},
  })
  const prObs=(p:GithubPull):Observation=>{
    if(p.draft)drafts.push(prStableId(p.number))
    seeTimestamp(p.updatedAt)
    return makeObservation({
      sourceKind:'pr',stableId:prStableId(p.number),sourceRevision:p.updatedAt??p.headSha,
      observedAt,scope,locator:locatorPath(['repos',repo,'pulls',String(p.number)]),coverage:emptyCoverage(),
      facts:{kind:'pr',number:p.number,state:p.state,draft:p.draft,headSha:p.headSha,headRef:p.headRef,
        baseRef:p.baseRef,mergeCommitSha:p.mergeCommitSha,mergedAt:p.mergedAt,updatedAt:p.updatedAt,title:p.title},
    })
  }
  const commentObs=(c:{id:number,issueNumber:number|null,createdAt:string|null,updatedAt:string|null,bodyDigest:string,bodyLength:number,author:string|null,excerpt?:string}):Observation=>{
    seeTimestamp(c.updatedAt??c.createdAt)
    const excerpt=typeof c.excerpt==='string'?sanitizeExcerptField(c.excerpt,560):''
    return makeObservation({
      sourceKind:'comment',stableId:commentStableId(c.id),
      sourceRevision:c.updatedAt??c.createdAt??String(c.id),
      observedAt,scope,locator:locatorPath(['repos',repo,'issues','comments',String(c.id)]),coverage:emptyCoverage(),
      facts:{kind:'comment',id:c.id,issueNumber:c.issueNumber,author:c.author,bodyDigest:c.bodyDigest,
        bodyLength:c.bodyLength,createdAt:c.createdAt,updatedAt:c.updatedAt,
        ...(excerpt?{excerpt}:{})},
    })
  }

  // 1. Branch ref head and Tree SHA.
  let headSha:string|null=null,treeSha:string|null=null,headCommit:GithubCommit|null=null
  const headRes=await port.head(repo,scope.ref)
  if(headRes.ok){
    headSha=headRes.value
    const cRes=await port.commit(repo,headSha)
    if(cRes.ok){treeSha=cRes.value.treeSha;headCommit=cRes.value}
    else addRefusal(cRes,locatorPath(['repos',repo,'commits',headSha]))
  }else{
    const refLoc=refLocatorFor(scope.ref)
    if(headRes.reason==='NOT_FOUND'){
      deleted.push(branchStableId(scope.ref))
      addGap('REF_NOT_FOUND',{retryable:false,status:headRes.status,resource:refLoc})
      if(prevHead!==null)mappingFrozen=true
    }else if(headRes.reason==='FORBIDDEN'||headRes.reason==='UNAUTHORIZED'){
      invisible.push(branchStableId(scope.ref))
      addRefusal(headRes,refLoc)
      if(prevHead!==null)mappingFrozen=true
    }else{
      addRefusal(headRes,refLoc)
    }
  }

  // 2. Compare previous base -> current head (only when heads differ and both exist).
  let relation='initial'
  let changedFiles:string[]=[]
  if(headSha===null)relation='missing'
  else if(prevHead===null){
    relation='initial'
    if(headCommit)observations.push(commitObs(headCommit))
  }else if(prevHead===headSha){
    relation='unchanged'
  }else{
    const cmp=await port.compare(repo,prevHead,headSha)
    if(!cmp.ok){
      if(cmp.reason==='NOT_FOUND'){
        relation='force_push'
        mappingFrozen=true
        addGap('NON_FAST_FORWARD',{retryable:false,status:cmp.status,resource:refLocatorFor(scope.ref)})
      }else{
        relation='unknown'
        mappingFrozen=true
        addGap('ANCESTRY_UNCONFIRMED',{retryable:cmp.retryable,status:cmp.status,resource:refLocatorFor(scope.ref)})
        addDiag(cmp.reason,cmp.retryable,cmp.status,refLocatorFor(scope.ref))
      }
    }else{
      const ci=classifyHeadChange({previousSha:prevHead,currentSha:headSha,comparison:cmp.value})
      relation=ci.relation
      if(!ci.fastForward){
        mappingFrozen=true
        addGap('NON_FAST_FORWARD',{retryable:false,status:null,resource:refLocatorFor(scope.ref)})
      }else{
        if(cmp.value.truncated)addGap('COMPARE_TRUNCATED',{retryable:true,status:null,resource:refLocatorFor(scope.ref)})
        const maxCommits=options.maxCommits??200
        const commits=cmp.value.commits
        if(commits.length>maxCommits)addGap('COMMITS_TRUNCATED',{retryable:false,status:null,resource:refLocatorFor(scope.ref)})
        for(const c of commits.slice(0,maxCommits))observations.push(commitObs(c))
        if(headCommit&&!commits.some(c=>c.sha===headCommit.sha))observations.push(commitObs(headCommit))
        changedFiles=sortedStrings(cmp.value.files.map(f=>f.path)).slice(0,300)
      }
    }
  }

  if(headSha!==null){
    observations.push(makeObservation({
      sourceKind:'githubRef',stableId:branchStableId(scope.ref),sourceRevision:headSha,
      observedAt,scope,locator:refLocatorFor(scope.ref),coverage:emptyCoverage(),
      facts:{kind:'githubRef',ref:scope.ref,headSha,treeSha,relation,previousHeadSha:prevHead,changedFiles},
    }))
  }

  // 3. Independent refresh of PRs, issues and comments even when HEAD did not move.
  const listIssues:GithubIssueDetail[]=[]
  if(input.includeLists!==false){
    const pulls=await port.pulls(repo,{state:'all',sort:'updated',direction:'desc'})
    if(pulls.ok){
      // pull list has no server-side `since`: every page was read, so every PR is current state.
      for(const p of pulls.value.items)observations.push(prObs(p))
    }else addRefusal(pulls,locatorPath(['repos',repo,'pulls']))

    const issues=await port.issues(repo,{state:'all',...(prevCursorRaw!==null?{since:prevCursorRaw}:{})})
    if(issues.ok)listIssues.push(...issues.value.items)
    else addRefusal(issues,locatorPath(['repos',repo,'issues']))

    const comments=await port.comments(repo,prevCursorRaw!==null?{since:prevCursorRaw}:{})
    if(comments.ok)for(const c of comments.value.items)observations.push(commentObs(c))
    else addRefusal(comments,locatorPath(['repos',repo,'issues','comments']))
  }

  // 4. Explicit ImportSource hints (commit, pr, issue, comment, githubRef).
  const explicitIssues:GithubIssueDetail[]=[]
  const explicitSources:readonly ImportSource[]=Array.isArray(input.sources)?input.sources:[]
  for(const s of explicitSources){
    if(s===null||typeof s!=='object')continue
    const kind=(s as {kind?:unknown}).kind
    if(kind!=='githubRef'&&kind!=='commit'&&kind!=='pr'&&kind!=='issue'&&kind!=='comment')continue
    const srcRepo=(s as {repository?:unknown}).repository
    if(typeof srcRepo==='string'&&srcRepo.toLowerCase()!==repo.toLowerCase()){
      addGap('SOURCE_REPO_MISMATCH',{retryable:false,status:null,resource:`repos/${repo}`})
      continue
    }
    if(kind==='commit'){
      const c=(s as Extract<ImportSource,{kind:'commit'}>)
      if(!OBJECT_ID.test(c.sha)){addGap('INVALID_INPUT',{retryable:false,status:422,resource:`repos/${repo}/commits`});continue}
      const r=await port.commit(repo,c.sha)
      if(r.ok)observations.push(commitObs(r.value))
      else if(r.reason==='NOT_FOUND'){
        deleted.push(commitStableId(c.sha));excluded.add(commitStableId(c.sha))
        addDiag('NOT_FOUND',false,r.status,locatorPath(['repos',repo,'commits',c.sha]))
      }else if(r.reason==='FORBIDDEN'||r.reason==='UNAUTHORIZED'){
        invisible.push(commitStableId(c.sha));excluded.add(commitStableId(c.sha))
        addRefusal(r,locatorPath(['repos',repo,'commits',c.sha]))
      }else addRefusal(r,locatorPath(['repos',repo,'commits',c.sha]))
    }else if(kind==='pr'){
      const p=(s as Extract<ImportSource,{kind:'pr'}>)
      const r=await port.pull(repo,p.number)
      if(r.ok)observations.push(prObs(r.value))
      else if(r.reason==='NOT_FOUND'){
        deleted.push(prStableId(p.number));excluded.add(prStableId(p.number))
        addDiag('NOT_FOUND',false,r.status,locatorPath(['repos',repo,'pulls',String(p.number)]))
      }else if(r.reason==='FORBIDDEN'||r.reason==='UNAUTHORIZED'){
        invisible.push(prStableId(p.number));excluded.add(prStableId(p.number))
        addRefusal(r,locatorPath(['repos',repo,'pulls',String(p.number)]))
      }else addRefusal(r,locatorPath(['repos',repo,'pulls',String(p.number)]))
    }else if(kind==='issue'){
      const i=(s as Extract<ImportSource,{kind:'issue'}>)
      const r=await port.issueDetail(repo,i.number)
      if(r.ok){
        explicitIssues.push(r.value)
        const cs=await port.issueComments(repo,i.number,prevCursorRaw!==null?{since:prevCursorRaw}:{})
        if(cs.ok)for(const c of cs.value.items)observations.push(commentObs(c))
        else addRefusal(cs,locatorPath(['repos',repo,'issues',String(i.number),'comments']))
      }else if(r.reason==='NOT_FOUND'){
        deleted.push(issueStableId(i.number));excluded.add(issueStableId(i.number))
        addDiag('NOT_FOUND',false,r.status,locatorPath(['repos',repo,'issues',String(i.number)]))
      }else if(r.reason==='FORBIDDEN'||r.reason==='UNAUTHORIZED'){
        invisible.push(issueStableId(i.number));excluded.add(issueStableId(i.number))
        addRefusal(r,locatorPath(['repos',repo,'issues',String(i.number)]))
      }else addRefusal(r,locatorPath(['repos',repo,'issues',String(i.number)]))
    }else if(kind==='comment'){
      const cm=(s as Extract<ImportSource,{kind:'comment'}>)
      const r=await port.comment(repo,cm.commentId)
      if(r.ok)observations.push(commentObs(r.value))
      else if(r.reason==='NOT_FOUND'){
        deleted.push(commentStableId(cm.commentId));excluded.add(commentStableId(cm.commentId))
        addDiag('NOT_FOUND',false,r.status,locatorPath(['repos',repo,'issues','comments',String(cm.commentId)]))
      }else if(r.reason==='FORBIDDEN'||r.reason==='UNAUTHORIZED'){
        invisible.push(commentStableId(cm.commentId));excluded.add(commentStableId(cm.commentId))
        addRefusal(r,locatorPath(['repos',repo,'issues','comments',String(cm.commentId)]))
      }else addRefusal(r,locatorPath(['repos',repo,'issues','comments',String(cm.commentId)]))
    }else if(kind==='githubRef'){
      const g=(s as Extract<ImportSource,{kind:'githubRef'}>)
      if(g.ref!==scope.ref){
        const r=await port.head(repo,g.ref)
        const loc=refLocatorFor(g.ref)
        if(r.ok){
          const c=await port.commit(repo,r.value)
          const t=c.ok?c.value.treeSha:null
          if(!c.ok)addRefusal(c,loc)
          observations.push(makeObservation({
            sourceKind:'githubRef',stableId:branchStableId(g.ref),sourceRevision:r.value,
            observedAt,scope,locator:loc,coverage:emptyCoverage(),
            facts:{kind:'githubRef',ref:g.ref,headSha:r.value,treeSha:t,relation:'explicit_ref',previousHeadSha:null,changedFiles:[]},
          }))
        }else if(r.reason==='NOT_FOUND'){
          deleted.push(branchStableId(g.ref));addDiag('NOT_FOUND',false,r.status,loc)
        }else addRefusal(r,loc)
      }
    }
  }

  // 5. Bidirectional dependencies for issues in this read, then one issue observation per issue number.
  const includeDeps=input.includeDependencies!==false
  const issueByNumber=new Map<number,GithubIssueDetail>()
  for(const i of listIssues)issueByNumber.set(i.number,i)
  for(const i of explicitIssues)issueByNumber.set(i.number,i)
  // Explicitly deleted/invisible issues are not emitted from any list either.
  for(const n of [...issueByNumber.keys()]){
    if(excluded.has(issueStableId(n)))issueByNumber.delete(n)
  }
  const nums=[...issueByNumber.keys()].sort((a,b)=>a-b)
  const maxDep=options.maxDependencyIssues??50
  const depMap=new Map<number,{blockedBy:number[],blocking:number[],complete:boolean}>()
  if(includeDeps){
    if(nums.length>maxDep){
      addGap('DEPENDENCY_SCOPE_TRUNCATED',{retryable:false,status:null,resource:`repos/${repo}/issues`})
    }
    for(const n of nums.slice(0,maxDep)){
      const loc=`repos/${repo}/issues/${n}/dependencies`
      const [b,bl]=await Promise.all([port.blockedBy(repo,n),port.blocking(repo,n)])
      if(!b.ok)addRefusal(b,loc)
      if(!bl.ok)addRefusal(bl,loc)
      depMap.set(n,{
        blockedBy:b.ok?sortedNums(b.value.items.map(x=>x.number)):[],
        blocking:bl.ok?sortedNums(bl.value.items.map(x=>x.number)):[],
        complete:b.ok&&bl.ok,
      })
    }
  }
  for(const n of nums){
    const i=issueByNumber.get(n)
    if(!i)continue
    seeTimestamp(i.updatedAt??i.createdAt)
    const d=depMap.get(n)
    const excerpt=typeof i.excerpt==='string'?sanitizeExcerptField(i.excerpt,560):''
    observations.push(makeObservation({
      sourceKind:'issue',stableId:issueStableId(n),
      sourceRevision:i.updatedAt??i.createdAt??`state-${i.state}`,
      observedAt,scope,locator:locatorPath(['repos',repo,'issues',String(n)]),coverage:emptyCoverage(),
      facts:{
        kind:'issue',number:i.number,state:i.state,stateReason:i.stateReason,title:i.title,labels:i.labels,
        bodyDigest:i.bodyDigest,bodyLength:i.bodyLength,updatedAt:i.updatedAt,
        ...(excerpt?{excerpt}:{}),
        dependencies:{blockedBy:d?.blockedBy??[],blocking:d?.blocking??[]},
        dependenciesComplete:includeDeps?(d?.complete??false):false,
      },
    }))
  }

  return buildSourceResult({
    kind:'github',repository:repo,ref:scope.ref,
    headSha,treeSha,baseSha:prevHead,
    cursor:maxCursorMs!==null?new Date(maxCursorMs).toISOString():null,
    observedAt,observations,gaps,invisible,deleted,drafts,truncated,mappingFrozen,diagnostics,excluded,
  })
}

export function createGithubContinuitySource(port:GithubReadPort,options:GithubSourceOptions={}):{
  read(input:GithubSourceInput):Promise<SourceReadResult>
}{
  return {read:(input:GithubSourceInput)=>readGithubSource(port,input,options)}
}

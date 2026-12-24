// R8.1 C02 local Git source: native read-only git CLI over registered workspaces only.
// Guarantees:
// - Workspace is resolved exclusively from (scope.repoId, alias) via the Host-injected registry port
//   workspacePath. Client-supplied filesystem paths are never accepted: alias must be a simple
//   identifier (HANDLE), and resolved root must exist, not be a drive/fs root, and BE the git work
//   tree root (never a subdirectory that would read parent files outside the registered root).
// - Strictly read-only git: --no-optional-locks + GIT_OPTIONAL_LOCKS=0 (never writes index stat cache
//   or .git locks), core.fsmonitor=false and core.hooksPath=<devNull> (fsmonitor hooks never run),
//   core.untrackedCache=false, --no-replace-objects, GIT_CONFIG_NOSYSTEM=1, GIT_CONFIG_GLOBAL=devNull,
//   clean minimal environment (ambient GIT_DIR / GIT_WORK_TREE cannot redirect reads), shell:false,
//   GIT_TERMINAL_PROMPT=0, timeout. Never runs checkout, switch, fetch, pull, reset, clean, restore,
//   merge, rebase, commit, stash, push or any repository script.
// - Staged / unstaged / untracked metadata only: paths, XY codes, git index/HEAD blob ids and stat
//   size/mtime metadata. Raw file bytes are NEVER read into observations (they stay in workspace).
// - Non-fast-forward (previous head missing or not an ancestor) freezes mapping and holds watermark.
//   Dirty worktree state is reported as worktree observations with dirty:true, committed:false while
//   watermarkCandidate tracks only the committed HEAD.
import {spawnSync} from 'node:child_process'
import {lstatSync,realpathSync,statSync} from 'node:fs'
import {isAbsolute,parse,resolve,sep} from 'node:path'
import type {Id} from '../../../../../packages/tally-contracts/src/values.ts'
import {parseScope} from '../../../../../packages/tally-contracts/src/continuity/index.ts'
import type {Observation,Scope} from '../../../../../packages/tally-contracts/src/continuity/index.ts'
import {digestOf,locatorPath,locatorSegment,makeObservation} from '../delta.ts'
import {buildSourceResult,safeMessage} from './common.ts'
import type {PreviousWatermarkInput,SourceDiagnostic,SourceReadResult} from './types.ts'

const HANDLE=/^[A-Za-z0-9][A-Za-z0-9._-]*$/
const OBJECT_ID=/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/
const DEV_NULL=process.platform==='win32'?'NUL':'/dev/null'

export type GitRunResult={status:number|null,stdout:string,stderr?:string}
export type LocalGitRunner=(cwd:string,args:readonly string[])=>GitRunResult
export type LocalGitPorts={
  // Maps an approved (repoId, rootRef/alias) to its registered directory. Never given a client path.
  workspacePath:(repoId:Id,rootRef:string)=>string|null|undefined
  runGit?:LocalGitRunner
}
export type LocalGitInput={
  scope:Scope
  alias:string
  previous?:PreviousWatermarkInput|null
}
export type LocalGitOptions={
  now?:()=>string
  timeoutMs?:number
  maxDeltaCommits?:number
}

const BASE_GIT_ARGS:readonly string[]=[
  '--no-replace-objects','--no-optional-locks',
  '-c','core.fsmonitor=false',
  '-c','core.untrackedCache=false',
  '-c',`core.hooksPath=${DEV_NULL}`,
]

function cleanGitEnv():NodeJS.ProcessEnv{
  const env:Record<string,string>={
    PATH:process.env.PATH??'',
    GIT_CONFIG_NOSYSTEM:'1',GIT_CONFIG_GLOBAL:DEV_NULL,
    GIT_OPTIONAL_LOCKS:'0',GIT_TERMINAL_PROMPT:'0',
    GIT_ASKPASS:DEV_NULL,LC_ALL:'C',
  }
  for(const k of ['SystemRoot','TEMP','TMP'] as const){const v=process.env[k];if(v)env[k]=v}
  return env
}

function defaultRunGit(timeoutMs:number):LocalGitRunner{
  return (cwd,args)=>{
    const r=spawnSync('git',[...args],{
      cwd,encoding:'utf8',shell:false,windowsHide:true,timeout:timeoutMs,maxBuffer:16*1024*1024,env:cleanGitEnv(),
    })
    return {status:r.status,stdout:typeof r.stdout==='string'?r.stdout:'',stderr:typeof r.stderr==='string'?r.stderr:''}
  }
}

const cmpStr=(a:string,b:string)=>a<b?-1:a>b?1:0
const sortedUnique=(xs:readonly string[]):string[]=>[...new Set(xs)].sort(cmpStr)

function insideRoot(root:string,full:string):boolean{
  const r=process.platform==='win32'?root.toLowerCase():root
  const f=process.platform==='win32'?full.toLowerCase():full
  return f===r||f.startsWith(r+sep)
}
const samePath=(a:string,b:string)=>process.platform==='win32'?a.toLowerCase()===b.toLowerCase():a===b

type Entry={
  path:string,xy:string,staged:boolean,unstaged:boolean,untracked:boolean,unmerged:boolean,
  headBlob:string,indexBlob:string,origPath:string|null,size:number|null,mtimeMs:number|null,presentOnDisk:boolean,
}

function safeSegments(p:string):string[]|null{
  if(typeof p!=='string'||p.length===0||p.length>1024||p.startsWith('/')||p.includes('\\')||/[\x00-\x1f\x7f]/.test(p))return null
  const parts=p.split('/')
  if(!parts.every(s=>s!==''&&s!=='.'&&s!=='..'))return null
  return parts
}

// Porcelain v2 with -z: NUL-separated records; rename/copy type 2 carries origPath as next token.
export function parsePorcelainV2Z(out:string,statFn?:(rel:string)=>{size:number|null,mtimeMs:number|null,presentOnDisk:boolean}):Entry[]{
  const tokens=out.split('\0')
  if(tokens.length>0&&tokens[tokens.length-1]==='')tokens.pop()
  const entries:Entry[]=[]
  const flagOf=(c:string|undefined)=>c!==undefined&&c!=='.'&&c!==' '
  const push=(base:{xy:string,headBlob:string,indexBlob:string,path:string,origPath:string|null,unmerged?:boolean})=>{
    const xy=base.xy.length>=2?base.xy.slice(0,2):'..'
    const untracked=base.xy==='??'
    const unmerged=base.unmerged===true
    const staged=!untracked&&!unmerged&&flagOf(xy[0])
    const unstaged=!untracked&&!unmerged&&flagOf(xy[1])
    let size:number|null=null,mtimeMs:number|null=null,presentOnDisk=true
    if(statFn&&!staged&&safeSegments(base.path)!==null){
      // Only unstaged/untracked metadata uses filesystem stat; raw bytes are never opened.
      const st=statFn(base.path)
      size=st.size;mtimeMs=st.mtimeMs;presentOnDisk=st.presentOnDisk
    }
    entries.push({
      path:base.path,xy,staged,unstaged,untracked,unmerged,
      headBlob:base.headBlob,indexBlob:base.indexBlob,origPath:base.origPath,size,mtimeMs,presentOnDisk,
    })
  }
  for(let i=0;i<tokens.length;i++){
    const line=tokens[i]
    if(!line)continue
    if(line.startsWith('1 ')){
      const p=line.split(' ')
      if(p.length<9)continue
      push({xy:p[1]??'..',headBlob:p[6]??'',indexBlob:p[7]??'',path:p.slice(8).join(' '),origPath:null})
    }else if(line.startsWith('2 ')){
      const p=line.split(' ')
      if(p.length<10)continue
      const origPath=i+1<tokens.length?(tokens[i+1]??null):null
      if(origPath!==null)i++
      push({xy:p[1]??'..',headBlob:p[6]??'',indexBlob:p[7]??'',path:p.slice(9).join(' '),origPath})
    }else if(line.startsWith('u ')){
      const p=line.split(' ')
      if(p.length<11)continue
      push({xy:p[1]??'UU',headBlob:'',indexBlob:'',path:p.slice(10).join(' '),origPath:null,unmerged:true})
    }else if(line.startsWith('? ')){
      push({xy:'??',headBlob:'',indexBlob:'',path:line.slice(2),origPath:null})
    }
  }
  entries.sort((a,b)=>cmpStr(a.path,b.path))
  return entries
}

// `git diff --name-status -z` tokens: status, path (or status, origPath, newPath for R/C).
export function parseNameStatusZ(out:string):{status:string,path:string}[]{
  if(out==='')return []
  const tokens=out.split('\0')
  if(tokens.length>0&&tokens[tokens.length-1]==='')tokens.pop()
  const outList:{status:string,path:string}[]=[]
  for(let i=0;i<tokens.length;){
    const st=tokens[i++]
    if(st===undefined)break
    if(st==='')continue
    const kind=st.slice(0,1)
    if(kind==='R'||kind==='C'){
      const dest=tokens[i+1]??tokens[i]??''
      i+=2
      if(dest)outList.push({status:kind,path:dest})
    }else{
      const p=tokens[i++]
      if(p!==undefined)outList.push({status:kind,path:p})
    }
  }
  return outList.filter(x=>safeSegments(x.path)!==null)
}

export async function readLocalGitSource(
  ports:LocalGitPorts,
  input:LocalGitInput,
  options:LocalGitOptions={},
):Promise<SourceReadResult>{
  const observedAt=(()=>{
    const raw=options.now?options.now():new Date().toISOString()
    const t=Date.parse(raw)
    return Number.isNaN(t)?new Date().toISOString():new Date(t).toISOString()
  })()
  const timeoutMs=options.timeoutMs??15000
  const runner:LocalGitRunner=ports.runGit??defaultRunGit(timeoutMs)
  const fullArgs=(args:readonly string[])=>[...BASE_GIT_ARGS,...args]
  const git=(cwd:string,args:readonly string[]):GitRunResult=>{
    try{
      const r=runner(cwd,fullArgs(args))
      return {status:r.status,stdout:typeof r.stdout==='string'?r.stdout:'',stderr:typeof r.stderr==='string'?r.stderr:''}
    }catch{
      // Never propagate runner exception text (may embed local paths or stderr).
      return {status:1,stdout:'',stderr:''}
    }
  }

  const prevHeadRaw=input.previous?.headSha??null
  const prevHead=typeof prevHeadRaw==='string'&&OBJECT_ID.test(prevHeadRaw)?prevHeadRaw:null
  const early=(code:string,refLabel:string):SourceReadResult=>buildSourceResult({
    kind:'local',repository:null,ref:refLabel,headSha:null,treeSha:null,baseSha:prevHead,cursor:null,observedAt,
    observations:[],gaps:[code],invisible:[],deleted:[],drafts:[],truncated:false,mappingFrozen:false,
    diagnostics:[{code,retryable:false,status:null,resource:'worktrees',message:safeMessage(code)}],
  })

  const scopeParsed=parseScope(input.scope)
  if(!scopeParsed.ok)return early('INVALID_INPUT',typeof input.scope?.ref==='string'?input.scope.ref:'')
  const scope=scopeParsed.value

  // Alias must be an identifier, never a filesystem path; refuse before touching registry or disk.
  if(typeof input.alias!=='string'||input.alias.length>128||!HANDLE.test(input.alias)){
    return early('INVALID_ALIAS',scope.ref)
  }
  const alias=input.alias

  let raw:string|null|undefined=null
  try{raw=ports.workspacePath(scope.repoId,alias)}catch{raw=null}
  if(!raw||typeof raw!=='string'||!isAbsolute(raw))return early('WORKSPACE_NOT_REGISTERED',scope.ref)

  let real:string
  try{
    real=realpathSync.native(raw)
    if(!statSync(real).isDirectory())return early('WORKSPACE_NOT_REGISTERED',scope.ref)
  }catch{return early('WORKSPACE_NOT_REGISTERED',scope.ref)}
  if(parse(real).root===real)return early('WORKSPACE_ROOT_REFUSED',scope.ref)

  // Confirm real git work tree whose root equals the registered workspace root.
  const inside=git(real,['rev-parse','--is-inside-work-tree'])
  if(inside.status!==0||inside.stdout.trim()!=='true')return early('NOT_A_GIT_WORKSPACE',scope.ref)
  const top=git(real,['rev-parse','--show-toplevel'])
  if(top.status!==0)return early('GIT_READ_FAILED',scope.ref)
  let topReal:string
  try{topReal=realpathSync.native(top.stdout.trim())}catch{return early('GIT_READ_FAILED',scope.ref)}
  if(!samePath(topReal,real)||!insideRoot(real,topReal))return early('WORKSPACE_ROOT_MISMATCH',scope.ref)

  const observations:Observation[]=[]
  const gaps:string[]=[],diagnostics:SourceDiagnostic[]=[],invisible:string[]=[],deleted:string[]=[],drafts:string[]=[]
  let truncated=false,mappingFrozen=false
  const addGap=(code:string,resource:string,retryable=false)=>{
    gaps.push(code)
    diagnostics.push({code,retryable,status:null,resource,message:safeMessage(code)})
  }

  // HEAD commit, Tree, parents, and checked-out branch (never moved).
  const headRes=git(real,['rev-parse','--verify','--quiet','HEAD'])
  const headSha=headRes.status===0&&OBJECT_ID.test(headRes.stdout.trim())?headRes.stdout.trim():null
  const symRes=git(real,['symbolic-ref','-q','HEAD'])
  const branchRef=symRes.status===0?symRes.stdout.trim():null
  const branch=branchRef&&branchRef.startsWith('refs/heads/')?branchRef.slice('refs/heads/'.length):null

  if(scope.ref!=='HEAD'){
    const expectedShort=scope.ref.replace(/^refs\/heads\//,'')
    if(branch===null||branch!==expectedShort){
      addGap('REF_MISMATCH','worktrees/'+locatorSegment(alias))
      mappingFrozen=true
    }
  }

  let treeSha:string|null=null,parentShas:string[]=[]
  if(headSha!==null){
    const tRes=git(real,['rev-parse',headSha+'^{tree}'])
    if(tRes.status===0&&OBJECT_ID.test(tRes.stdout.trim()))treeSha=tRes.stdout.trim()
    else addGap('GIT_READ_FAILED','worktrees/'+locatorSegment(alias))
    const pRes=git(real,['rev-list','--parents','-n','1',headSha])
    if(pRes.status===0){
      const toks=pRes.stdout.trim().split(/\s+/).filter(Boolean)
      parentShas=toks.slice(1).filter(t=>OBJECT_ID.test(t))
    }
  }

  // Committed delta / non-fast-forward detection before dirty worktree details.
  type Delta={from:string,to:string,paths:string[],changes:{status:string,path:string}[],commits:string[]}
  let committedDelta:Delta|null=null
  if(headSha!==null&&prevHead!==null&&prevHead!==headSha){
    const verifyBase=git(real,['rev-parse','--verify','--quiet',prevHead+'^{commit}'])
    const basePresent=verifyBase.status===0&&verifyBase.stdout.trim()===prevHead
    const anc=basePresent?git(real,['merge-base','--is-ancestor',prevHead,headSha]):null
    if(!basePresent||(anc!==null&&anc.status===1)){
      mappingFrozen=true
      addGap('NON_FAST_FORWARD','worktrees/'+locatorSegment(alias)+'/commits')
    }else if(anc===null||anc.status!==0){
      mappingFrozen=true
      addGap('ANCESTRY_UNCONFIRMED','worktrees/'+locatorSegment(alias)+'/commits',true)
    }else{
      const maxCommits=options.maxDeltaCommits??100
      const logRes=git(real,['log','--format=%H %T %P','--max-count='+String(maxCommits+1),`${prevHead}..${headSha}`])
      if(logRes.status!==0){
        mappingFrozen=true
        addGap('GIT_READ_FAILED','worktrees/'+locatorSegment(alias)+'/commits')
      }else{
        const rawCommits=logRes.stdout.split('\n').map(l=>l.trim()).filter(Boolean).map(line=>{
          const toks=line.split(/\s+/)
          return toks
        })
        if(rawCommits.length>maxCommits){
          truncated=true
          addGap('COMMITS_TRUNCATED','worktrees/'+locatorSegment(alias)+'/commits')
        }
        const chosen=rawCommits.slice(0,maxCommits).reverse()
        const commitInfos:{sha:string,treeSha:string,parentShas:string[]}[]=[]
        const commitIds:string[]=[]
        for(const toks of chosen){
          const cSha=toks[0],cTree=toks[1]
          if(cSha===undefined||cTree===undefined||!OBJECT_ID.test(cSha)||!OBJECT_ID.test(cTree))continue
          commitIds.push(cSha)
          commitInfos.push({sha:cSha,treeSha:cTree,parentShas:toks.slice(2).filter(t=>OBJECT_ID.test(t))})
        }
        const diffRes=git(real,['diff','--name-status','-z','--no-renames',prevHead,headSha])
        if(diffRes.status!==0){
          addGap('GIT_READ_FAILED','worktrees/'+locatorSegment(alias)+'/diff')
        }else{
          const changes=parseNameStatusZ(diffRes.stdout)
          committedDelta={
            from:prevHead,to:headSha,
            paths:sortedUnique(changes.map(c=>c.path)),
            changes:changes.map(c=>({status:c.status,path:c.path})),
            commits:commitIds,
          }
          for(const ci of commitInfos){
            observations.push(makeObservation({
              sourceKind:'commit',stableId:`local:commit:${ci.sha}`,sourceRevision:ci.sha,
              observedAt,scope,locator:locatorPath(['worktrees',alias,'commits',ci.sha]),coverage:{status:'complete',truncated:false,invisible:[],deleted:[],drafts:[],gaps:[]},
              facts:{kind:'commit',sha:ci.sha,treeSha:ci.treeSha,parentShas:ci.parentShas,committed:true},
            }))
          }
        }
      }
    }
  }else if(headSha!==null&&prevHead===null){
    // Initial read also emits the anchor HEAD commit observation (committed, with Tree SHA).
    observations.push(makeObservation({
      sourceKind:'commit',stableId:`local:commit:${headSha}`,sourceRevision:headSha,
      observedAt,scope,locator:locatorPath(['worktrees',alias,'commits',headSha]),coverage:{status:'complete',truncated:false,invisible:[],deleted:[],drafts:[],gaps:[]},
      facts:{kind:'commit',sha:headSha,treeSha,parentShas,committed:true},
    }))
  }

  // Worktree porcelain metadata (staged / unstaged / untracked / unmerged).
  const stRes=git(real,['status','--porcelain=v2','-z','--untracked-files=all'])
  let entries:Entry[]=[]
  let statFailed=false
  if(stRes.status!==0){
    addGap('GIT_READ_FAILED',locatorPath(['worktrees',alias,'status']))
  }else{
    const statFn=(rel:string)=>{
      const segs=safeSegments(rel)
      if(!segs)return {size:null,mtimeMs:null,presentOnDisk:false}
      const full=resolve(real,...segs)
      if(!insideRoot(real,full))return {size:null,mtimeMs:null,presentOnDisk:false}
      try{
        const st=lstatSync(full)
        return {size:st.size,mtimeMs:st.mtimeMs,presentOnDisk:true}
      }catch(e){
        const code=(e as {code?:string})?.code
        if(code==='ENOENT')return {size:null,mtimeMs:null,presentOnDisk:false}
        statFailed=true
        return {size:null,mtimeMs:null,presentOnDisk:false}
      }
    }
    entries=parsePorcelainV2Z(stRes.stdout,statFn)
    if(statFailed)addGap('GIT_READ_FAILED',locatorPath(['worktrees',alias,'status']))
  }

  const stagedPaths=sortedUnique(entries.filter(e=>e.staged).map(e=>e.path))
  const unstagedPaths=sortedUnique(entries.filter(e=>e.unstaged).map(e=>e.path))
  const untrackedPaths=sortedUnique(entries.filter(e=>e.untracked).map(e=>e.path))
  const unmergedPaths=sortedUnique(entries.filter(e=>e.unmerged).map(e=>e.path))
  const dirty=entries.length>0

  if(headSha===null){
    addGap('UNBORN_HEAD',locatorPath(['worktrees',alias,'status']))
  }

  const worktreeSummaryFacts={
    kind:'worktree',alias,headSha,treeSha,branch,dirty,committed:false,
    stagedCount:stagedPaths.length,unstagedCount:unstagedPaths.length,
    untrackedCount:untrackedPaths.length,unmergedCount:unmergedPaths.length,
    staged:stagedPaths,unstaged:unstagedPaths,untracked:untrackedPaths,unmerged:unmergedPaths,
    committedDelta,
  }
  observations.push(makeObservation({
    sourceKind:'worktree',stableId:`worktree:${scope.repoId}:${alias}`,
    sourceRevision:'sha256:'+digestOf({headSha,treeSha,dirty,stagedPaths,unstagedPaths,untrackedPaths,unmergedPaths}),
    observedAt,scope,locator:locatorPath(['worktrees',alias,'status']),
    coverage:{status:'complete',truncated:false,invisible:[],deleted:[],drafts:[],gaps:[]},
    facts:worktreeSummaryFacts,
  }))

  for(const e of entries){
    const parts=safeSegments(e.path)
    if(parts===null){
      addGap('UNSAFE_PATH',locatorPath(['worktrees',alias,'status']))
      continue
    }
    const eMeta={path:e.path,xy:e.xy,staged:e.staged,unstaged:e.unstaged,untracked:e.untracked,unmerged:e.unmerged,
      headBlob:e.headBlob,indexBlob:e.indexBlob,size:e.size,mtimeMs:e.mtimeMs,origPath:e.origPath}
    observations.push(makeObservation({
      sourceKind:'worktree',stableId:`worktree:${scope.repoId}:${alias}:${e.path}`,
      sourceRevision:'sha256:'+digestOf(eMeta),
      observedAt,scope,locator:locatorPath(['worktrees',alias,'files',...parts]),
      coverage:{status:'complete',truncated:false,invisible:[],deleted:[],drafts:[],gaps:[]},
      facts:{
        kind:'worktreePath',alias,path:e.path,xy:e.xy,staged:e.staged,unstaged:e.unstaged,
        untracked:e.untracked,unmerged:e.unmerged,dirty:true,committed:false,headSha,
        origPath:e.origPath,presentOnDisk:e.presentOnDisk,indexBlob:e.indexBlob||null,
      },
    }))
  }

  // Deterministic dirty metadata state key for local sourceDigest (same dirty state -> same digest).
  const stateKey={
    entries:entries.map(e=>({path:e.path,xy:e.xy,staged:e.staged,unstaged:e.unstaged,untracked:e.untracked,
      unmerged:e.unmerged,indexBlob:e.indexBlob,headBlob:e.headBlob,size:e.size,mtimeMs:e.mtimeMs})),
  }

  return buildSourceResult({
    kind:'local',repository:null,ref:scope.ref,headSha,treeSha,baseSha:prevHead,cursor:null,observedAt,
    observations,gaps,invisible,deleted,drafts,truncated,mappingFrozen,diagnostics,stateKey,
  })
}

export function createLocalGitSource(ports:LocalGitPorts,options:LocalGitOptions={}):{
  read(input:LocalGitInput):Promise<SourceReadResult>
}{
  return {read:(input:LocalGitInput)=>readLocalGitSource(ports,input,options)}
}

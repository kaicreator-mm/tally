// R8.1 C02 GitHub read-only extension adapter over any Transport (including createFetchTransport).
// Adds full commit/Tree reads, compare ancestry, PRs (head and merge commit), issue details, issue
// and repository comments, and paginated lists with repeated-page detection. Like client.ts, a
// cut-short list is never handed over as a whole list, and transport/header/body text never appears
// in a refusal. Raw file, issue, PR or comment text is never stored on returned objects: only sha256
// and byte lengths and secret-redacted single-line summaries/excerpts leave this module. Excerpt is a
// bounded (<=520 char) gap-preserving summary computed from the full body before serialization, never
// the unbounded body itself.
import {createHash} from 'node:crypto'
import type {Id} from '../../../../../packages/tally-contracts/src/index.ts'
import {smartBodyExcerpt} from './body-excerpt.ts'
import type {
  Answer,GithubComparison,GithubCommit,GithubComparisonFile,GithubComment,GithubIssueDetail,
  GithubListOptions,GithubPull,GithubReadPort,GithubTreeSummary,NativeIssue,Page,Refusal,Sourced,Transport,
} from './ports.ts'

export type GithubReadOptions={perPage?:number,timeoutMs?:number,maxPages?:number}

const API='https://api.github.com'
const DEFAULT_PER_PAGE=30,DEFAULT_TIMEOUT_MS=10000,DEFAULT_MAX_PAGES=100
const STATES=['open','closed'],LIST_STATES=['open','closed','all'],COMPARE_STATUS=['ahead','behind','diverged','identical']
const OBJECT_ID=/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/
const REPO=/^([A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?)\/([A-Za-z0-9_.-]+)$/
const REASON_ID=/^[a-z_]{1,40}$/
const SECRET=/(?:bearer\s+\S+|gh[pousr]_[A-Za-z0-9]{10,}|github_pat_[A-Za-z0-9_]+|\bsk-[A-Za-z0-9]{12,}|token=\S*|password=\S*|-----BEGIN [A-Z ]*PRIVATE KEY)/gi

class Unanswered extends Error{}
const refuse=(reason:Id,retryable:boolean,status:number|null,pages:number):Refusal=>({reason,retryable,status,pages})
const invalid=():Refusal=>refuse('INVALID_TARGET' as Id,false,422,0)
const malformedReason='MALFORMED' as Id

const sha256Hex=(s:string)=>createHash('sha256').update(s,'utf8').digest('hex')

// Single-line text without control characters, secret patterns or raw multi-line payloads.
function cleanText(input:string,max:number):string{
  const collapsed=input.replace(/[\x00-\x1f\x7f]+/g,' ').replace(/\s+/g,' ').trim()
  const redacted=collapsed.replace(SECRET,'[redacted]').trim()
  const sliced=redacted.slice(0,max).trim()
  return sliced.length>0?sliced:'[redacted]'
}

function isoOrNull(value:unknown):string|null{
  if(typeof value!=='string')return null
  const t=Date.parse(value)
  return Number.isNaN(t)?null:new Date(t).toISOString()
}

function byStatus(answer:Answer):Refusal{
  const {status}=answer
  if(status===404)return refuse('NOT_FOUND' as Id,false,status,0)
  if(status===401)return refuse('UNAUTHORIZED' as Id,false,status,0)
  if(status===403){
    if(answer.headers['x-ratelimit-remaining']==='0'||answer.headers['retry-after']!==undefined)
      return refuse('RATE_LIMITED' as Id,true,status,0)
    return refuse('FORBIDDEN' as Id,false,status,0)
  }
  if(status===429)return refuse('RATE_LIMITED' as Id,true,status,0)
  return refuse('UNAVAILABLE' as Id,true,status,0)
}

function repoOf(input:unknown):string|null{
  if(typeof input!=='string'||!REPO.test(input))return null
  const parts=REPO.exec(input) as RegExpExecArray,owner=parts[1]??'',name=parts[2]??''
  if(name==='.'||name==='..')return null
  return owner.toLowerCase()+'/'+name
}
const numberOk=(x:unknown):x is number=>typeof x==='number'&&Number.isSafeInteger(x)&&x>=1
const intOk=(x:unknown):x is number=>typeof x==='number'&&Number.isSafeInteger(x)&&x>=0
const isObj=(x:unknown):x is Record<string,unknown>=>x!==null&&typeof x==='object'&&!Array.isArray(x)

function json(text:string):unknown{
  try{return JSON.parse(text) as unknown}catch{return undefined}
}

function sameRepoSlug(slug:unknown,repo:string):boolean{
  if(typeof slug!=='string')return false
  const prefix=API+'/repos/'
  const listed=slug.startsWith(prefix)?slug.slice(prefix.length):slug.startsWith('/repos/')?slug.slice('/repos/'.length):''
  const r=repoOf(listed)
  return r!==null&&r===repo
}
// When repository_url (or issue_url repo part) is present it must point at the asked repository.
function repoMatches(value:Record<string,unknown>,repo:string):'ok'|'malformed'|'elsewhere'{
  if(value.repository_url===undefined)return 'ok'
  if(typeof value.repository_url!=='string')return 'malformed'
  const prefix=API+'/repos/'
  const listed=value.repository_url.startsWith(prefix)?value.repository_url.slice(prefix.length):''
  if(!REPO.test(listed))return 'malformed'
  return repoOf(listed)===repo?'ok':'elsewhere'
}

// Ref or object id segment inside compare/{base}...{head}: never upward traversal, whitespace or URL/query syntax.
function comparePart(input:unknown):string|null{
  if(typeof input!=='string'||input.length===0||input.length>255)return null
  if(/^[-./]/.test(input)||input.endsWith('/')||/\.\./.test(input))return null
  if(/[\s~^:?*[\]\\\x00-\x1f\x7f]/.test(input)||input.includes('@{')||input.includes('://'))return null
  return input.split('/').map(encodeURIComponent).join('/')
}

// Extract rel="next" target from a Link header (header names are lower case on Transport answers).
function nextLink(headers:Record<string,string>):string|null{
  const link=headers.link
  if(typeof link!=='string')return null
  for(const part of link.split(',')){
    const m=/^\s*<([^>]+)>\s*;\s*rel="next"\s*$/.exec(part)
    if(m&&m[1])return m[1]
  }
  return null
}

type ParsedItem<T>={ok:true,item:T,key:string}|{ok:false,reason:Id,retryable:boolean}
type PageShape<T>={items:T[],keys:string[]}
type PageParseResult<T>={ok:true,value:PageShape<T>}|{ok:false,reason:Id,retryable:boolean}

export function createGithubReadPort(transport:Transport,options:GithubReadOptions={}):GithubReadPort{
  const perPageDefault=numberOk(options.perPage)&&options.perPage<=100?options.perPage:DEFAULT_PER_PAGE
  const timeoutMs=numberOk(options.timeoutMs)?options.timeoutMs:DEFAULT_TIMEOUT_MS
  const maxPages=numberOk(options.maxPages)?options.maxPages:DEFAULT_MAX_PAGES

  type Got={ok:true,answer:Answer}|{ok:false,refusal:Refusal}
  async function ask(path:string):Promise<Got>{
    let timer:ReturnType<typeof setTimeout>|undefined
    let answer:Answer
    try{
      answer=await Promise.race([
        transport(path),
        new Promise<never>((_,reject)=>{
          timer=setTimeout(()=>reject(new Unanswered()),timeoutMs)
        }),
      ])
    }catch{
      return {ok:false,refusal:refuse('UNREACHABLE' as Id,true,null,0)}
    }finally{
      if(timer!==undefined)clearTimeout(timer)
    }
    if(answer===null||typeof answer!=='object'||typeof answer.status!=='number')return {ok:false,refusal:refuse('UNAVAILABLE' as Id,true,null,0)}
    if(answer.status!==200)return {ok:false,refusal:byStatus(answer)}
    return {ok:true,answer}
  }

  // Read a list to its last page, refusing repeated pages, non-advancing links and cut-short lists.
  async function listAll<T>(
    buildPath:(page:number,perPage:number)=>string,
    perPage:number,
    parsePage:(body:unknown)=>PageParseResult<T>,
  ):Promise<Sourced<Page<T>>>{
    const items:T[]=[]
    const seenKeys=new Set<string>()
    const seenBodies=new Set<string>()
    const seenPaths=new Set<string>()
    for(let page=1;;page++){
      const path=buildPath(page,perPage)
      if(seenPaths.has(path))return {ok:false,...refuse('REPEATED_PAGE' as Id,true,200,page-1)}
      seenPaths.add(path)
      const got=await ask(path)
      if(!got.ok){
        if(page===1)return {ok:false,...got.refusal}
        if(got.refusal.reason==='RATE_LIMITED')return {ok:false,...refuse('RATE_LIMITED' as Id,true,got.refusal.status,page-1)}
        return {ok:false,...refuse('PAGINATION_INCOMPLETE' as Id,true,got.refusal.status,page-1)}
      }
      const body=json(got.answer.body)
      if(!Array.isArray(body))return {ok:false,...refuse(malformedReason,true,200,page-1)}
      const next=nextLink(got.answer.headers)
      const bodyHash=sha256Hex(got.answer.body)
      if(next!==null){
        // Self link, repeated path or a `page=` parameter that does not move forward.
        try{
          const u=new URL(next,API)
          const nextPath=u.pathname+u.search
          if(nextPath===path||seenPaths.has(nextPath))return {ok:false,...refuse('REPEATED_PAGE' as Id,true,200,page-1)}
          const np=u.searchParams.get('page')
          if(np!==null&&/^\d+$/.test(np)&&Number(np)<=page)return {ok:false,...refuse('REPEATED_PAGE' as Id,true,200,page-1)}
        }catch{
          return {ok:false,...refuse(malformedReason,true,200,page-1)}
        }
        if(seenBodies.has(bodyHash))return {ok:false,...refuse('REPEATED_PAGE' as Id,true,200,page-1)}
      }
      seenBodies.add(bodyHash)
      const parsed=parsePage(body)
      if(!parsed.ok)return {ok:false,...refuse(parsed.reason,parsed.retryable,200,page-1)}
      const {items:pageItems,keys}=parsed.value
      const allAlreadySeen=pageItems.length>0&&keys.length===pageItems.length&&keys.every(k=>seenKeys.has(k))
      if(next!==null&&allAlreadySeen)return {ok:false,...refuse('REPEATED_PAGE' as Id,true,200,page-1)}
      for(let i=0;i<pageItems.length;i++){
        const key=keys[i],item=pageItems[i]
        if(key!==undefined&&!seenKeys.has(key)){seenKeys.add(key);items.push(item as T)}
      }
      if(page>=maxPages)return {ok:false,...refuse('PAGINATION_INCOMPLETE' as Id,true,200,page)}
      if(next===null)return {ok:true,value:{items,pages:page,perPage}}
    }
  }

  function query(params:Record<string,string|undefined>):string{
    const sp=new URLSearchParams()
    for(const [k,v] of Object.entries(params))if(v!==undefined)sp.set(k,v)
    const s=sp.toString()
    return s.length>0?'?'+s:''
  }
  const perPageOf=(o?:{perPage?:number})=>o?.perPage!==undefined&&numberOk(o.perPage)&&o.perPage<=100?o.perPage:perPageDefault
  const sinceOf=(o?:{since?:string|null})=>typeof o?.since==='string'&&isoOrNull(o.since)!==null?o.since:undefined

  type CommitParsed={ok:true,value:GithubCommit}|{ok:false}
  function commitOf(value:unknown):CommitParsed{
    if(!isObj(value)||typeof value.sha!=='string'||!OBJECT_ID.test(value.sha))return {ok:false}
    if(!isObj(value.commit)||!isObj(value.commit.tree))return {ok:false}
    const treeSha=value.commit.tree.sha
    if(typeof treeSha!=='string'||!OBJECT_ID.test(treeSha))return {ok:false}
    let parentShas:string[]=[]
    if(value.parents!==undefined){
      if(!Array.isArray(value.parents))return {ok:false}
      for(const p of value.parents){
        if(!isObj(p)||typeof p.sha!=='string'||!OBJECT_ID.test(p.sha))return {ok:false}
        parentShas.push(p.sha)
      }
    }
    const c=value.commit
    if(c.message!==undefined&&typeof c.message!=='string')return {ok:false}
    const message=typeof c.message==='string'?c.message:''
    const committer=isObj(c.committer)?c.committer:{}
    const author=isObj(c.author)?c.author:{}
    const committedAt=isoOrNull(committer.date)??isoOrNull(author.date)
    const firstLine=message.split('\n')[0]??''
    return {ok:true,value:{
      sha:value.sha,treeSha,parentShas,
      messageDigest:sha256Hex(message),messageSummary:cleanText(firstLine,200),committedAt,
    }}
  }

  function comparisonFileOf(value:unknown):GithubComparisonFile|null{
    if(!isObj(value)||typeof value.filename!=='string'||value.filename.length===0||typeof value.status!=='string')return null
    return {
      path:value.filename,status:value.status,
      previousPath:typeof value.previous_filename==='string'?value.previous_filename:null,
    }
  }

  function pullOf(value:unknown,repo:string):ParsedItem<GithubPull>{
    if(!isObj(value))return {ok:false,reason:malformedReason,retryable:true}
    const rm=repoMatches(value,repo)
    if(rm==='malformed')return {ok:false,reason:malformedReason,retryable:true}
    if(rm==='elsewhere')return {ok:false,reason:'ISSUE_ELSEWHERE' as Id,retryable:false}
    if(!numberOk(value.number)||!STATES.includes(value.state as string))return {ok:false,reason:malformedReason,retryable:true}
    if(typeof value.title!=='string'||!isObj(value.head)||!isObj(value.base))return {ok:false,reason:malformedReason,retryable:true}
    const head=value.head
    if(typeof head.sha!=='string'||!OBJECT_ID.test(head.sha)||typeof head.ref!=='string')
      return {ok:false,reason:malformedReason,retryable:true}
    if(value.draft!==undefined&&typeof value.draft!=='boolean')return {ok:false,reason:malformedReason,retryable:true}
    let mergeCommitSha:string|null=null
    if(value.merge_commit_sha!==undefined&&value.merge_commit_sha!==null){
      if(typeof value.merge_commit_sha!=='string'||!OBJECT_ID.test(value.merge_commit_sha))
        return {ok:false,reason:malformedReason,retryable:true}
      mergeCommitSha=value.merge_commit_sha
    }
    if((value.merged_at!==undefined&&value.merged_at!==null&&isoOrNull(value.merged_at)===null)
      ||(value.updated_at!==undefined&&value.updated_at!==null&&isoOrNull(value.updated_at)===null))
      return {ok:false,reason:malformedReason,retryable:true}
    return {ok:true,key:String(value.number),item:{
      number:value.number,repo,state:value.state as 'open'|'closed',
      draft:value.draft===true,headSha:head.sha,headRef:head.ref,
      baseRef:typeof value.base.ref==='string'?value.base.ref:'',
      mergeCommitSha,mergedAt:isoOrNull(value.merged_at),updatedAt:isoOrNull(value.updated_at),
      title:cleanText(value.title,300),
    }}
  }

  function issueDetailOf(value:unknown,repo:string):ParsedItem<GithubIssueDetail>{
    if(!isObj(value))return {ok:false,reason:malformedReason,retryable:true}
    const rm=repoMatches(value,repo)
    if(rm==='malformed')return {ok:false,reason:malformedReason,retryable:true}
    if(rm==='elsewhere')return {ok:false,reason:'ISSUE_ELSEWHERE' as Id,retryable:false}
    if(!numberOk(value.number)||!STATES.includes(value.state as string)||typeof value.title!=='string')
      return {ok:false,reason:malformedReason,retryable:true}
    if(value.labels!==undefined&&!Array.isArray(value.labels))return {ok:false,reason:malformedReason,retryable:true}
    const labels:string[]=[]
    for(const l of (value.labels as unknown[])??[]){
      if(typeof l==='string')labels.push(cleanText(l,100))
      else if(isObj(l)&&typeof l.name==='string')labels.push(cleanText(l.name,100))
    }
    const stateReason=typeof value.state_reason==='string'&&REASON_ID.test(value.state_reason)
      ?value.state_reason as Id:null
    const body=typeof value.body==='string'?value.body:''
    if(value.body!==undefined&&typeof value.body!=='string')return {ok:false,reason:malformedReason,retryable:true}
    const createdAt=isoOrNull(value.created_at),updatedAt=isoOrNull(value.updated_at)
    const excerpt=smartBodyExcerpt(body,520)
    return {ok:true,key:String(value.number),item:{
      number:value.number,repo,state:value.state as 'open'|'closed',stateReason,
      title:cleanText(value.title,300),labels,
      createdAt,updatedAt:updatedAt??createdAt,closedAt:isoOrNull(value.closed_at),
      bodyDigest:sha256Hex(body),bodyLength:Buffer.byteLength(body,'utf8'),
      ...(excerpt?{excerpt}:{}),
    }}
  }

  function commentOf(value:unknown,repo:string,fallbackIssue?:number):ParsedItem<GithubComment>{
    if(!isObj(value)||!numberOk(value.id))return {ok:false,reason:malformedReason,retryable:true}
    if(value.body!==undefined&&typeof value.body!=='string')return {ok:false,reason:malformedReason,retryable:true}
    const body=typeof value.body==='string'?value.body:''
    let issueNumber=fallbackIssue??null
    if(issueNumber===null&&typeof value.issue_url==='string'){
      const m=/\/issues\/(\d+)(?:$|[?#])/.exec(value.issue_url)
      if(m&&m[1]){const n=Number(m[1]);if(numberOk(n))issueNumber=n}
    }
    const author=isObj(value.user)&&typeof value.user.login==='string'?cleanText(value.user.login,100):null
    const excerpt=smartBodyExcerpt(body,520)
    return {ok:true,key:String(value.id),item:{
      id:value.id,repo,issueNumber,
      createdAt:isoOrNull(value.created_at),updatedAt:isoOrNull(value.updated_at),
      bodyDigest:sha256Hex(body),bodyLength:Buffer.byteLength(body,'utf8'),author,
      ...(excerpt?{excerpt}:{}),
    }}
  }

  function nativeIssueOf(value:unknown,repo:string):ParsedItem<NativeIssue>{
    if(!isObj(value)||!numberOk(value.number)||!STATES.includes(value.state as string))
      return {ok:false,reason:malformedReason,retryable:true}
    const reason=value.state_reason??null
    if(reason!==null&&!(typeof reason==='string'&&REASON_ID.test(reason)))return {ok:false,reason:malformedReason,retryable:true}
    const rm=repoMatches(value,repo)
    if(rm==='malformed')return {ok:false,reason:malformedReason,retryable:true}
    if(rm==='elsewhere')return {ok:false,reason:'ISSUE_ELSEWHERE' as Id,retryable:false}
    return {ok:true,key:String(value.number),item:{number:value.number,repo,state:value.state as 'open'|'closed',stateReason:reason as Id|null}}
  }

  function mapPage<T>(body:unknown,fn:(v:unknown)=>ParsedItem<T>,filter?:(v:unknown)=>boolean):PageParseResult<T>{
    if(!Array.isArray(body))return {ok:false,reason:malformedReason,retryable:true}
    const items:T[]=[],keys:string[]=[]
    for(const raw of body){
      if(filter&&!filter(raw))continue
      const p=fn(raw)
      if(!p.ok)return {ok:false,reason:p.reason,retryable:p.retryable}
      items.push(p.item);keys.push(p.key)
    }
    return {ok:true,value:{items,keys}}
  }

  const perPageQuery=(pp:number,extra:Record<string,string|undefined>)=>query({...extra,per_page:String(pp)})

  async function dependencyList(kind:'blocked_by'|'blocking',input:unknown,number:unknown):Promise<Sourced<Page<NativeIssue>>>{
    const repo=repoOf(input)
    if(repo===null||!numberOk(number))return {ok:false,...invalid()}
    return listAll(
      (page,pp)=>`/repos/${repo}/issues/${number}/dependencies/${kind}${perPageQuery(pp,{})}&page=${page}`,
      perPageDefault,body=>mapPage(body,v=>nativeIssueOf(v,repo)))
  }

  return {
    async issue(input,number){
      const repo=repoOf(input)
      if(repo===null||!numberOk(number))return {ok:false,...invalid()}
      const got=await ask(`/repos/${repo}/issues/${number}`)
      if(!got.ok)return {ok:false,...got.refusal}
      const body=json(got.answer.body)
      if(!isObj(body)||typeof body.repository_url!=='string')return {ok:false,...refuse(malformedReason,true,200,1)}
      const p=nativeIssueOf({...body,repository_url:body.repository_url},repo)
      if(!p.ok)return {ok:false,...refuse(p.reason,p.retryable,200,1)}
      if(p.item.number!==number)return {ok:false,...refuse(malformedReason,true,200,1)}
      return {ok:true,value:p.item,pages:1}
    },
    async head(input,ref){
      const repo=repoOf(input)
      if(repo===null||typeof ref!=='string'||ref.length===0||ref.length>512)return {ok:false,...invalid()}
      if(/^[-.]/.test(ref)||/[\\\s?#\u0000-\u001f\u007f]|\.\./.test(ref))return {ok:false,...invalid()}
      const path=ref.startsWith('refs/')?ref.slice('refs/'.length):ref.startsWith('heads/')?ref:'heads/'+ref
      const encoded=path.split('/').map(encodeURIComponent).join('/')
      const got=await ask(`/repos/${repo}/git/ref/${encoded}`)
      if(!got.ok)return {ok:false,...got.refusal}
      const body=json(got.answer.body)
      const object=isObj(body)?body.object:undefined
      const o=isObj(object)?object:{}
      if(o.type!=='commit')return {ok:false,...refuse('NOT_A_COMMIT' as Id,false,200,1)}
      if(typeof o.sha!=='string'||!OBJECT_ID.test(o.sha))return {ok:false,...refuse(malformedReason,true,200,1)}
      return {ok:true,value:o.sha,pages:1}
    },
    blockedBy:(repo,number)=>dependencyList('blocked_by',repo,number),
    blocking:(repo,number)=>dependencyList('blocking',repo,number),

    async commit(input,target){
      const repo=repoOf(input)
      if(repo===null||typeof target!=='string'||!OBJECT_ID.test(target))return {ok:false,...invalid()}
      const got=await ask(`/repos/${repo}/commits/${target}`)
      if(!got.ok)return {ok:false,...got.refusal}
      const parsed=commitOf(json(got.answer.body))
      if(!parsed.ok||parsed.value.sha!==target)return {ok:false,...refuse(malformedReason,true,200,1)}
      return {ok:true,value:parsed.value,pages:1}
    },

    // R8.2 T04 read-only git tree readback: GET /git/trees/{treeSha}, verifying returned sha matches
    // the requested tree and reporting the real entry count from the tree array. Never invents counts.
    async tree(input,treeShaInput):Promise<Sourced<GithubTreeSummary>>{
      const repo=repoOf(input)
      const target=typeof treeShaInput==='string'&&OBJECT_ID.test(treeShaInput)?treeShaInput.toLowerCase():null
      if(repo===null||target===null)return {ok:false,...invalid()}
      const got=await ask(`/repos/${repo}/git/trees/${target}`)
      if(!got.ok)return {ok:false,...got.refusal}
      const body=json(got.answer.body)
      if(!isObj(body)||typeof body.sha!=='string'||body.sha.toLowerCase()!==target||!Array.isArray(body.tree))
        return {ok:false,...refuse(malformedReason,true,200,1)}
      if(body.truncated!==undefined&&typeof body.truncated!=='boolean')return {ok:false,...refuse(malformedReason,true,200,1)}
      const entries:{path:string,type:string}[]=[]
      for(const raw of body.tree.slice(0,200)){
        if(!isObj(raw)||typeof raw.path!=='string')continue
        entries.push({path:raw.path.slice(0,300),type:typeof raw.type==='string'?raw.type:'blob'})
      }
      return {ok:true,value:{sha:target,entryCount:body.tree.length,truncated:body.truncated===true,entries},pages:1}
    },

    async compare(input,baseInput,headInput){
      const repo=repoOf(input),b=comparePart(baseInput),h=comparePart(headInput)
      if(repo===null||b===null||h===null)return {ok:false,...invalid()}
      const rootPath=`/repos/${repo}/compare/${b}...${h}`
      const first=await ask(rootPath)
      if(!first.ok)return {ok:false,...first.refusal}
      const commits:GithubCommit[]=[],files:GithubComparisonFile[]=[]
      const seenCommits=new Set<string>(),seenFiles=new Set<string>()
      let body=json(first.answer.body)
      if(!isObj(body))return {ok:false,...refuse(malformedReason,true,200,0)}
      const status=body.status,aheadBy=body.ahead_by,behindBy=body.behind_by
      if(typeof status!=='string'||!COMPARE_STATUS.includes(status)||!intOk(aheadBy)||!intOk(behindBy))
        return {ok:false,...refuse(malformedReason,true,200,0)}
      let mergeBaseSha:string|null=null
      if(body.merge_base_commit!==undefined&&body.merge_base_commit!==null){
        if(!isObj(body.merge_base_commit)||typeof body.merge_base_commit.sha!=='string'||!OBJECT_ID.test(body.merge_base_commit.sha))
          return {ok:false,...refuse(malformedReason,true,200,0)}
        mergeBaseSha=body.merge_base_commit.sha
      }
      const totalCommits=intOk(body.total_commits)?body.total_commits:aheadBy
      const absorb=(value:Record<string,unknown>):boolean=>{
        if(!Array.isArray(value.commits))return false
        for(const c of value.commits){
          const pc=commitOf(c)
          if(!pc.ok)return false
          if(!seenCommits.has(pc.value.sha)){seenCommits.add(pc.value.sha);commits.push(pc.value)}
        }
        if(value.files!==undefined){
          if(!Array.isArray(value.files))return false
          for(const f of value.files){
            const pf=comparisonFileOf(f)
            if(pf===null)return false
            const k=pf.path+' '+pf.status
            if(!seenFiles.has(k)){seenFiles.add(k);files.push(pf)}
          }
        }
        return true
      }
      if(!absorb(body))return {ok:false,...refuse(malformedReason,true,200,0)}
      const filesOmitted=!Array.isArray(body.files)
      let pages=1
      let next=nextLink(first.answer.headers)
      const seenBodies=new Set<string>([sha256Hex(first.answer.body)])
      while(next!==null){
        if(pages>=maxPages)return {ok:false,...refuse('PAGINATION_INCOMPLETE' as Id,true,200,pages)}
        pages++
        const path=`${rootPath}${perPageQuery(perPageDefault,{})}&page=${pages}`
        const got=await ask(path)
        if(!got.ok)return {ok:false,...refuse(got.refusal.reason==='RATE_LIMITED'?'RATE_LIMITED' as Id:'PAGINATION_INCOMPLETE' as Id,true,got.refusal.status,pages-1)}
        const hash=sha256Hex(got.answer.body)
        if(seenBodies.has(hash))return {ok:false,...refuse('REPEATED_PAGE' as Id,true,200,pages-1)}
        seenBodies.add(hash)
        const b2=json(got.answer.body)
        if(!isObj(b2)||!absorb(b2))return {ok:false,...refuse(malformedReason,true,200,pages-1)}
        next=nextLink(got.answer.headers)
      }
      const truncated=filesOmitted||totalCommits>commits.length
      return {ok:true,pages,value:{
        status:status as GithubComparison['status'],aheadBy,behindBy,mergeBaseSha,
        commits,files,totalCommits,truncated,
      }}
    },

    async pull(input,number){
      const repo=repoOf(input)
      if(repo===null||!numberOk(number))return {ok:false,...invalid()}
      const got=await ask(`/repos/${repo}/pulls/${number}`)
      if(!got.ok)return {ok:false,...got.refusal}
      const parsed=pullOf(json(got.answer.body),repo)
      if(!parsed.ok)return {ok:false,...refuse(parsed.reason,parsed.retryable,200,1)}
      if(parsed.item.number!==number)return {ok:false,...refuse(malformedReason,true,200,1)}
      return {ok:true,value:parsed.item,pages:1}
    },

    async pulls(input,opts:GithubListOptions={}){
      const repo=repoOf(input)
      if(repo===null)return {ok:false,...invalid()}
      const state=opts.state??'open'
      if(!LIST_STATES.includes(state))return {ok:false,...invalid()}
      const pp=perPageOf(opts)
      const base=`/repos/${repo}/pulls`
      const extra:Record<string,string|undefined>={state}
      if(opts.sort==='updated'||opts.sort==='created')extra.sort=opts.sort
      if(opts.direction==='asc'||opts.direction==='desc')extra.direction=opts.direction
      return listAll(
        (page)=>`${base}${query({...extra,per_page:String(pp),page:String(page)})}`,
        pp,body=>mapPage(body,v=>pullOf(v,repo)))
    },

    async issueDetail(input,number){
      const repo=repoOf(input)
      if(repo===null||!numberOk(number))return {ok:false,...invalid()}
      const got=await ask(`/repos/${repo}/issues/${number}`)
      if(!got.ok)return {ok:false,...got.refusal}
      const parsed=issueDetailOf(json(got.answer.body),repo)
      if(!parsed.ok)return {ok:false,...refuse(parsed.reason,parsed.retryable,200,1)}
      if(parsed.item.number!==number)return {ok:false,...refuse(malformedReason,true,200,1)}
      return {ok:true,value:parsed.item,pages:1}
    },

    async issues(input,opts:GithubListOptions={}){
      const repo=repoOf(input)
      if(repo===null)return {ok:false,...invalid()}
      const state=opts.state??'open'
      if(!LIST_STATES.includes(state))return {ok:false,...invalid()}
      const pp=perPageOf(opts),since=sinceOf(opts)
      const base=`/repos/${repo}/issues`
      return listAll(
        (page)=>`${base}${query({state,...(since!==undefined?{since}:{}),per_page:String(pp),page:String(page)})}`,
        pp,body=>mapPage(body,v=>issueDetailOf(v,repo),
          // GitHub's /issues includes pull requests; PRs are read through /pulls with head/merge data.
          raw=>!(isObj(raw)&&raw.pull_request!==undefined&&raw.pull_request!==null)))
    },

    async issueComments(input,number,opts={}){
      const repo=repoOf(input)
      if(repo===null||!numberOk(number))return {ok:false,...invalid()}
      const pp=perPageOf(opts),since=sinceOf(opts)
      const base=`/repos/${repo}/issues/${number}/comments`
      return listAll(
        (page)=>`${base}${query({...(since!==undefined?{since}:{}),per_page:String(pp),page:String(page)})}`,
        pp,body=>mapPage(body,v=>commentOf(v,repo,number)))
    },

    async comments(input,opts={}){
      const repo=repoOf(input)
      if(repo===null)return {ok:false,...invalid()}
      const pp=perPageOf(opts),since=sinceOf(opts)
      const base=`/repos/${repo}/issues/comments`
      return listAll(
        (page)=>`${base}${query({...(since!==undefined?{since}:{}),per_page:String(pp),page:String(page)})}`,
        pp,body=>mapPage(body,v=>commentOf(v,repo)))
    },

    async comment(input,commentId){
      const repo=repoOf(input)
      if(repo===null||!numberOk(commentId))return {ok:false,...invalid()}
      const got=await ask(`/repos/${repo}/issues/comments/${commentId}`)
      if(!got.ok)return {ok:false,...got.refusal}
      const parsed=commentOf(json(got.answer.body),repo)
      if(!parsed.ok)return {ok:false,...refuse(parsed.reason,parsed.retryable,200,1)}
      if(parsed.item.id!==commentId)return {ok:false,...refuse(malformedReason,true,200,1)}
      return {ok:true,value:parsed.item,pages:1}
    },
  }
}

// The GitHub REST API as the claims module sees it: a target judged before any request, every list
// read to the page that has no next, an issue checked for the repository it belongs to, a branch
// head read as it is. A failure is one of a few named reasons, with whether asking again can help.
import type {Id} from '../../../../../packages/tally-contracts/src/index.ts'
import type {Answer,Github,NativeIssue,Page,Refusal,Sourced,Transport} from './ports.ts'

export type GithubOptions={perPage?:number,timeoutMs?:number}
const API='https://api.github.com'
// More pages than this is not a dependency list anyone can call complete.
const MAX_PAGES=100
const DEFAULT_PER_PAGE=30,DEFAULT_TIMEOUT_MS=10000
const STATES=['open','closed'],REASONS=['completed','not_planned','reopened']
const OBJECT_ID=/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/
const REPO=/^([A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?)\/([A-Za-z0-9_.-]+)$/

class Unanswered extends Error{}
const refuse=(reason:Id,retryable:boolean,status:number|null,pages:number):Refusal=>({reason,retryable,status,pages})
const invalid=():Refusal=>refuse('INVALID_TARGET' as Id,false,422,0)
// The answers the service gives are a function of the status alone, never of the body.
function byStatus(answer:Answer):Refusal{
  const {status}=answer
  if(status===404)return refuse('NOT_FOUND' as Id,false,status,0)
  if(status===401)return refuse('UNAUTHORIZED' as Id,false,status,0)
  if(status===403)return answer.headers['x-ratelimit-remaining']==='0'?refuse('RATE_LIMITED' as Id,true,status,0):refuse('FORBIDDEN' as Id,false,status,0)
  if(status===429)return refuse('RATE_LIMITED' as Id,true,status,0)
  return refuse('UNAVAILABLE' as Id,true,status,0)
}
const refused=(refusal:Refusal,pages:number):Refusal=>({...refusal,pages})

type Repo=string
function repoOf(input:unknown):Repo|null{
  if(typeof input!=='string'||!REPO.test(input))return null
  const parts=REPO.exec(input) as RegExpExecArray,owner=parts[1]??'',name=parts[2]??''
  return name==='.'||name==='..'?null:owner.toLowerCase()+'/'+name
}
const numberOk=(input:unknown):input is number=>typeof input==='number'&&Number.isSafeInteger(input)&&input>=1
// A ref is one path after `git/ref/`: no step upward, no blank, no query or fragment, nothing a
// shell or a URL would read. `refs/heads/x` and `heads/x` go as stated; a bare branch name `x`
// is under `heads/`, as a branch is.
function refPath(input:unknown):string|null{
  if(typeof input!=='string'||input.length===0||input.length>512)return null
  if(/^[-.]/.test(input)||/[\\\s?#\u0000-\u001f\u007f]|\.\./.test(input))return null
  const path=input.startsWith('refs/')?input.slice('refs/'.length):input.startsWith('heads/')?input:'heads/'+input
  return path.split('/').map(encodeURIComponent).join('/')
}
function json(text:string):unknown{
  try{return JSON.parse(text) as unknown}catch{return undefined}
}
const sameRepo=(slug:string,repo:Repo)=>slug.toLowerCase()===repo

type Parsed={ok:true,value:NativeIssue}|{ok:false,reason:Id}
const MALFORMED:Id='MALFORMED' as Id,ELSEWHERE:Id='ISSUE_ELSEWHERE' as Id
const malformed:Parsed={ok:false,reason:MALFORMED}
// One issue as the API states it, checked for the repository it was asked from.
function issueOf(value:unknown,repo:Repo):Parsed{
  if(value===null||typeof value!=='object')return malformed
  const o=value as Record<string,unknown>
  if(!numberOk(o.number)||!STATES.includes(o.state as string)||typeof o.repository_url!=='string')return malformed
  const reason=o.state_reason??null
  if(reason!==null&&!(typeof reason==='string'&&REASONS.includes(reason)))return malformed
  const listed=o.repository_url.startsWith(API+'/repos/')?o.repository_url.slice((API+'/repos/').length):''
  if(!REPO.test(listed))return malformed
  // The same number in another repository is not the target: named, so the caller does not
  // mistake it for a malformed answer.
  if(!sameRepo(listed,repo))return {ok:false,reason:ELSEWHERE}
  return {ok:true,value:{number:o.number,repo,state:o.state as NativeIssue['state'],stateReason:reason as Id|null}}
}

// `Link: <…>; rel="next"` says another page is waiting. Nothing else does.
function hasNext(headers:Record<string,string>):boolean{
  const link=headers.link
  if(link===undefined)return false
  for(const part of link.split(',')){
    const match=/^\s*<[^>]+>\s*;\s*rel="next"\s*$/.exec(part)
    if(match)return true
  }
  return false
}

export function createGithub(transport:Transport,options:GithubOptions={}):Github{
  const perPage=numberOk(options.perPage)&&options.perPage<=100?options.perPage:DEFAULT_PER_PAGE
  const timeoutMs=numberOk(options.timeoutMs)?options.timeoutMs:DEFAULT_TIMEOUT_MS
  type Got={ok:true,answer:Answer}|{ok:false,refusal:Refusal}
  async function ask(path:string):Promise<Got>{
    let answer:Answer
    try{
      answer=await Promise.race([transport(path),new Promise<never>((_,reject)=>setTimeout(()=>reject(new Unanswered()),timeoutMs))])
    }catch{
      // The transport's own words stay with the transport.
      return {ok:false,refusal:refuse('UNREACHABLE' as Id,true,null,0)}
    }
    if(answer.status!==200)return {ok:false,refusal:byStatus(answer)}
    return {ok:true,answer}
  }
  async function list(kind:'blocked_by'|'blocking',input:unknown,number:unknown):Promise<Sourced<Page<NativeIssue>>>{
    const repo=repoOf(input)
    if(repo===null||!numberOk(number))return {...invalid(),ok:false}
    const base=`/repos/${repo}/issues/${number}/dependencies/${kind}`
    const items:NativeIssue[]=[]
    for(let page=1;;page++){
      const got=await ask(`${base}?per_page=${perPage}&page=${page}`)
      // A first page that cannot be read is that failure. A later one is a list cut short, and
      // what was read so far is not handed over as the list.
      if(!got.ok)return page===1?{ok:false,...got.refusal}
        :{ok:false,...refuse('PAGINATION_INCOMPLETE' as Id,true,got.refusal.status,page-1)}
      const body=json(got.answer.body)
      if(!Array.isArray(body))return {ok:false,...refuse('MALFORMED' as Id,true,200,page-1)}
      for(const value of body){
        const parsed=issueOf(value,repo)
        if(!parsed.ok)return {ok:false,...refuse(parsed.reason,false,200,page-1)}
        items.push(parsed.value)
      }
      // A list longer than anyone can call complete is not handed over as one.
      if(page>=MAX_PAGES)return {ok:false,...refuse('PAGINATION_INCOMPLETE' as Id,true,200,page)}
      if(!hasNext(got.answer.headers))return {ok:true,value:{items,pages:page,perPage}}
    }
  }
  return {
    async issue(input,number){
      const repo=repoOf(input)
      if(repo===null||!numberOk(number))return {ok:false,...invalid()}
      const got=await ask(`/repos/${repo}/issues/${number}`)
      if(!got.ok)return {ok:false,...got.refusal}
      const parsed=issueOf(json(got.answer.body),repo)
      if(parsed.ok&&parsed.value.number!==number)return {ok:false,...refuse('MALFORMED' as Id,true,200,1)}
      return parsed.ok?{ok:true,value:parsed.value}:{ok:false,...refuse(parsed.reason,parsed.reason==='MALFORMED',200,1)}
    },
    blockedBy:(input,number)=>list('blocked_by',input,number),
    blocking:(input,number)=>list('blocking',input,number),
    async head(input,ref){
      const repo=repoOf(input),path=refPath(ref)
      if(repo===null||path===null)return {ok:false,...invalid()}
      const got=await ask(`/repos/${repo}/git/ref/${path}`)
      if(!got.ok)return {ok:false,...got.refusal}
      const body=json(got.answer.body)
      const object=body!==null&&typeof body==='object'?(body as Record<string,unknown>).object:undefined
      const o=object!==null&&typeof object==='object'?(object as Record<string,unknown>):{}
      if(o.type!=='commit')return {ok:false,...refuse('NOT_A_COMMIT' as Id,false,200,1)}
      if(typeof o.sha!=='string'||!OBJECT_ID.test(o.sha))return {ok:false,...refuse('MALFORMED' as Id,true,200,1)}
      return {ok:true,value:o.sha,pages:1}
    },
  }
}

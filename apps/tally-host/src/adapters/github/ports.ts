// What the claims module needs from the native host of the tasks, and what answers it: issues,
// the dependencies an issue has in either direction, each read to its last page, and the head of
// a branch as it is now. A failure is a reason that says whether asking again can help; the text
// of a transport, a header or a body never passes through.
import type {Id} from '../../../../../packages/tally-contracts/src/index.ts'

// One raw answer of the REST API, as a transport hands it over: header names in lower case.
export type Answer={status:number,headers:Record<string,string>,body:string}
// A request path under the API root, with its query. The transport adds the credential.
export type Transport=(path:string)=>Promise<Answer>

export type NativeIssue={number:number,repo:string,state:'open'|'closed',stateReason:Id|null}
// A list read whole: every item, and how many pages it took.
export type Page<T>={items:T[],pages:number,perPage:number}
export type Refusal={reason:Id,retryable:boolean,status:number|null,pages:number}
// A success carries what was read (and, for a list or a head, how many pages it took); a failure
// carries its reason and how many whole pages were read before it.
export type Sourced<T>={ok:true,value:T,pages?:number}|({ok:false}&Refusal)

export type Github={
  issue(repo:string,number:number):Promise<Sourced<NativeIssue>>
  // What the issue is blocked by: the tasks that have to finish first.
  blockedBy(repo:string,number:number):Promise<Sourced<Page<NativeIssue>>>
  // What the issue blocks: the tasks waiting on it.
  blocking(repo:string,number:number):Promise<Sourced<Page<NativeIssue>>>
  // The commit a ref points at right now, as a full object id.
  head(repo:string,ref:string):Promise<Sourced<string>>
}

// R8.1 C02 independent read-only extension port. Raw file text, issue/PR/comment bodies and
// transport bodies/headers never cross this boundary: content is represented by sha256 digests,
// byte lengths and secret-redacted single-line summaries/excerpts (bounded excerpt <=520 chars),
// and commits carry full object ids.

export type GithubCommit={
  sha:string
  treeSha:string
  parentShas:string[]
  messageDigest:string
  messageSummary:string
  committedAt:string|null
}
export type GithubComparisonFile={path:string,status:string,previousPath:string|null}
export type GithubTreeSummaryEntry={path:string,type:string}
export type GithubTreeSummary={sha:string,entryCount:number,truncated:boolean,entries:GithubTreeSummaryEntry[]}
export type GithubComparison={
  status:'ahead'|'behind'|'diverged'|'identical'
  aheadBy:number
  behindBy:number
  mergeBaseSha:string|null
  commits:GithubCommit[]
  files:GithubComparisonFile[]
  totalCommits:number
  // True when the API cut the commits or files array short (e.g. >300 files or >250 commits without pages).
  truncated:boolean
}
export type GithubPull={
  number:number
  repo:string
  state:'open'|'closed'
  draft:boolean
  headSha:string
  headRef:string
  baseRef:string
  mergeCommitSha:string|null
  mergedAt:string|null
  updatedAt:string|null
  title:string
}
export type GithubIssueDetail={
  number:number
  repo:string
  state:'open'|'closed'
  stateReason:Id|null
  title:string
  labels:string[]
  createdAt:string|null
  updatedAt:string|null
  closedAt:string|null
  bodyDigest:string
  bodyLength:number
  excerpt?:string
}
export type GithubComment={
  id:number
  repo:string
  issueNumber:number|null
  createdAt:string|null
  updatedAt:string|null
  bodyDigest:string
  bodyLength:number
  author:string|null
  excerpt?:string
}
export type GithubListOptions={
  state?:'open'|'closed'|'all'
  since?:string|null
  sort?:'updated'|'created'
  direction?:'asc'|'desc'
  perPage?:number
}
export type GithubReadPort = Github & {
  commit(repo:string,sha:string):Promise<Sourced<GithubCommit>>
  compare(repo:string,base:string,head:string):Promise<Sourced<GithubComparison>>
  tree(repo:string,treeSha:string):Promise<Sourced<GithubTreeSummary>>
  pull(repo:string,number:number):Promise<Sourced<GithubPull>>
  pulls(repo:string,options?:GithubListOptions):Promise<Sourced<Page<GithubPull>>>
  issueDetail(repo:string,number:number):Promise<Sourced<GithubIssueDetail>>
  issues(repo:string,options?:GithubListOptions):Promise<Sourced<Page<GithubIssueDetail>>>
  issueComments(repo:string,number:number,options?:{since?:string|null,perPage?:number}):Promise<Sourced<Page<GithubComment>>>
  comments(repo:string,options?:{since?:string|null,perPage?:number}):Promise<Sourced<Page<GithubComment>>>
  comment(repo:string,commentId:number):Promise<Sourced<GithubComment>>
}

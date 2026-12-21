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

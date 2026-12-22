import type {Verdict,Candidate} from '../quality/index.ts'
import {digest,valid,requireFact as check} from '../tasks/index.ts'
type Subject={project:string,version:string,target:string,candidate:Candidate,report:string,artifact:string,
 runtime:string,baseline:string,rollback:string}
type Permit={key:string,owner:string,expires:number}
type Observed={key:string,artifact:string,actual:string,receipt:string,target:string}
type Facts={subject:Subject,quality:Verdict,installed:string,closure:boolean,permit:Permit|null,now:number,
 executed:boolean,observed:Observed|null}
export const deliveryKey=(s:Subject)=>digest({kind:'delivery',...s})
const allowed=(p:Permit|null,key:string,now:number)=>!!p&&valid(p.owner)&&p.key===key&&
 Number.isSafeInteger(now)&&now>=0&&Number.isSafeInteger(p.expires)&&now<p.expires
// Inputs come from the host's immutable inspection records, never from a client verdict.
export function assessDelivery(f:Facts){
 const {subject:s,quality:q,observed:o}=f,key=deliveryKey(s)
 const qualified=q.outcome==='PASS'&&q.matrix.length>0&&q.matrix.every(a=>a.state==='PASS')&&
  !q.blocking.states.length&&!q.blocking.gaps.length&&digest(q.candidate)===digest(s.candidate)&&
  s.report===q.digest&&[s.project,s.version,s.target,s.rollback,s.baseline].every(valid)&&
  /^[a-f0-9]{64}$/.test(s.artifact)&&s.runtime==='0.11.11'&&f.installed===s.artifact&&f.closure===true
 const authorized=qualified&&allowed(f.permit,key,f.now)
 const executed=authorized&&f.executed===true
 const published=executed&&!!o&&o.key===key&&o.target===s.target&&o.actual===s.version&&
  o.artifact===s.artifact&&valid(o.receipt)
 const state=!qualified?'BLOCKED':!authorized?'UNAUTHORIZED':!executed?'AUTHORIZED':published?'PUBLISHED':'UNKNOWN'
 return {state,key,qualified,authorized,executed,published,subject:structuredClone(s),receipt:published?o.receipt:null}
}
export function draftMaintenance(r:ReturnType<typeof assessDelivery>,next:string,feedback:string,author:string){
 check(r.published&&r.receipt&&deliveryKey(r.subject)===r.key&&next!==r.subject.version&&[next,feedback,author].every(valid),'RELEASE')
 const body={project:r.subject.project,version:r.subject.version,source:r.key,release:r.receipt,next,feedback,author}
 return {...body,draft:digest(body)}
}
export function freezeMaintenance(d:ReturnType<typeof draftMaintenance>,reviewer:string){
 const {draft,...body}=d
 check(draft===digest(body)&&valid(reviewer)&&reviewer.trim().toLowerCase()!==d.author.trim().toLowerCase(),'REVIEW')
 return {...d,reviewer,digest:digest({kind:'maintenance',draft,reviewer})}
}
type Frozen=ReturnType<typeof freezeMaintenance>
type Port={reserve:(id:string)=>boolean,send:(item:Frozen)=>Promise<void>|void,
 read:(id:string)=>Promise<{key:string,project:string,issue:number}|null>|{key:string,project:string,issue:number}|null}
export async function publishMaintenance(item:Frozen,p:Permit,now:number,port:Port){
 const {digest:key,reviewer,...d}=item
 check(allowed(p,key,now)&&freezeMaintenance(d,reviewer).digest===key,'AUTHORITY')
 if(port.reserve(key)===true){
  try{await port.send(structuredClone(item))}catch{/* reconcile below, never resend */}
 }
 const receipt=await port.read(key)
 if(!receipt)return {state:'UNKNOWN',key}
 check(receipt.key===key&&receipt.project===item.project&&Number.isSafeInteger(receipt.issue)&&receipt.issue>0,'MISMATCH')
 return {state:'OBSERVED',key,issue:receipt.issue}
}

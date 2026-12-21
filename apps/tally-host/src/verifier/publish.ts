import type {Store} from '../storage/store.ts'
import type {Seal,createVerifier} from './index.ts'
import {digest,requireFact as check,valid} from '../../../../packages/tally-engineering-business/src/tasks/index.ts'
import {order} from '../adapters/candidate/index.ts'
import type {Action} from '../adapters/candidate/index.ts'
type Authority={authorized:boolean,seal:string,reviewer:string,approved:boolean,owner:boolean}
type Receipt={action:Action,seal:string,repoId:string,commit:string,tree:string,pr?:number,reviewer?:string,approved?:boolean}
type Port={send:(c:Seal,action:Action,key:string)=>void|Promise<void>,lookup:(c:Seal,action:Action,key:string)=>Promise<Receipt|null>|Receipt|null}
export function publisher(db:Store,v:Pick<ReturnType<typeof createVerifier>,'eligible'>,authority:()=>Authority,port:Port){
 async function publishReviewed(c:Seal,action:Action){
  c=structuredClone(c)
  const pos=order.indexOf(action)
  check(pos>=0,'ACTION')
  const id=(step:Action)=>digest([c.digest,step]),key=id(action)
  const get=(step:Action)=>db.select<{receipt:string|null}>('SELECT receipt FROM candidate_actions WHERE id=?',[id(step)],1)[0]
  function allow(){
   const a=structuredClone(authority())
   check(a.seal===c.digest&&a.authorized===true&&v.eligible(c),'STALE')
   check(valid(a.reviewer)&&a.reviewer===a.reviewer.trim()&&!c.parts.some(p=>p.builder.toLowerCase()===a.reviewer.toLowerCase()),'SELF')
   if(action==='merge')check(a.owner===true&&a.approved===true,'APPROVAL')
   return a
  }
  const a=allow()
  function recheck(){
   check(digest(allow())===digest(a),'AUTH_CHANGED')
   let pr:number|undefined
   for(const prior of order.slice(0,pos)){
    const raw=get(prior)?.receipt
    check(raw,'PREDECESSOR')
    const r=JSON.parse(raw) as Receipt
    check(r.action===prior&&r.seal===c.digest&&r.repoId===c.head.repoId&&r.commit===c.head.commit&&r.tree===c.head.tree,'RECEIPT')
    if(prior==='draft'){
     check(Number.isSafeInteger(r.pr)&&Number(r.pr)>0,'PR')
     pr=r.pr
    }
    if(prior==='review')check(r.pr===pr&&r.approved===true&&r.reviewer===a.reviewer,'REVIEW')
   }
  }
  recheck()
  if(!get(action)){
   const r=db.transact(db.snapshot().revision,tx=>tx.run('INSERT INTO candidate_actions VALUES(?,NULL)',[key]))
   check(r.kind==='applied','CLAIMED')
   recheck()
   try{await port.send(structuredClone(c),action,key)}catch{/* only lookup is safe now */}
  }
  recheck()
  const seen=structuredClone(await port.lookup(structuredClone(c),action,key))
  recheck()
  if(!seen)return {state:'UNKNOWN',key}
  check(seen.action===action&&seen.seal===c.digest&&seen.repoId===c.head.repoId&&seen.tree===c.head.tree&&
    seen.commit===c.head.commit,'RECEIPT')
  if(pos>0)check(Number.isSafeInteger(seen.pr)&&Number(seen.pr)>0,'PR')
  if(pos>=2)check(seen.reviewer===a.reviewer&&seen.approved===true&&
    JSON.parse(get('draft')!.receipt!).pr===seen.pr,'REVIEW')
  const prior=get(action)?.receipt
  if(prior)check(digest(JSON.parse(prior))===digest(seen),'DRIFT')
  else{
   const r=db.transact(db.snapshot().revision,tx=>tx.run('UPDATE candidate_actions SET receipt=? WHERE id=? AND receipt IS NULL',[JSON.stringify(seen),key]))
   check(r.kind==='applied'&&digest(JSON.parse(get(action)!.receipt!))===digest(seen),'CONFLICT')
  }
  return {key,state:'OBSERVED',receipt:seen}
 }
 return {publishReviewed}
}

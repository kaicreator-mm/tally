import type {Store} from '../storage/store.ts'
import {migration} from '../storage/migrations.ts'
import {digest,requireFact as check,valid} from '../../../../packages/tally-engineering-business/src/tasks/index.ts'

export const DESIGNS=[migration('designs/1',tx=>{
  tx.run('CREATE TABLE design_events(scope TEXT, seq INTEGER, record TEXT NOT NULL, PRIMARY KEY(scope,seq))',[])
})]
export type Context={projectId:string,versionId:string,actor:string,head:string,rights:string[]}
export type Document={kind:'Product'|'L2',revision:number,content:string,sources:string[],criteria:string[],head:string}
type Stage='draft'|'requested'|'reviewed'|'approved'|'frozen'
type Decision={doc:Document,seq:number,actor:string,author:string,reviewer:string|null,owner:string|null,
  stage:Stage,digest:string,reason:string}
export function allowed(c:Context,right:string){
  check([c.actor,c.projectId,c.versionId].every(valid)&&/^[a-f0-9]{40}$/.test(c.head)&&c.rights.includes(right),'FORBIDDEN')
}
export function createDesigns(store:Store,context:()=>Context){
  function read(kind:Document['kind'],at?:number){
    const c=context()
    allowed(c,'read')
    const key=digest([c.projectId,c.versionId,kind])
    const row=store.select<{record:string}>('SELECT record FROM design_events WHERE scope=? AND seq<=? ORDER BY seq DESC LIMIT 1',
      [key,at??Number.MAX_SAFE_INTEGER],1)[0]
    return row?JSON.parse(row.record) as Decision:null
  }
  function decide(kind:Document['kind'],expected:number,action:'revise'|'requestReview'|'review'|'approve'|'freeze',
    reason:string,input:Document|string){
    const c=structuredClone(context())
    allowed(c,action)
    const key=digest([c.projectId,c.versionId,kind]),prev=read(kind)
    check(['Product','L2'].includes(kind)&&valid(reason)&&(prev?.seq??0)===expected,'STALE')
    const seq=expected+1,actor=c.actor
    let next:Decision
    if(action==='revise'){
      check(typeof input==='object'&&input.kind===kind&&input.revision===(prev?.doc.revision??0)+1&&
        input.head===c.head&&valid(input.content)&&input.sources.length&&input.sources.every(valid)&&
        input.criteria.length&&input.criteria.every(valid),'DESIGN')
      next={doc:structuredClone(input),seq,actor,author:actor,stage:'draft',digest:digest([key,input]),reason,reviewer:null,owner:null}
    }else{
      check(prev&&input===prev.digest&&prev.doc.head===c.head,'STALE')
      const from={requestReview:'draft',review:'requested',approve:'reviewed',freeze:'approved'}
      const to={requestReview:'requested',review:'reviewed',approve:'approved',freeze:'frozen'} as const
      check(prev.stage===from[action],'ORDER')
      if(action==='review')check(actor!==prev.author,'SELF_REVIEW')
      if(action==='freeze')check(prev.owner===actor,'OWNER')
      next={...prev,actor,seq,stage:to[action],reason,reviewer:action==='review'?actor:prev.reviewer,
        owner:action==='approve'?actor:prev.owner}
    }
    check(digest(c)===digest(context()),'STALE')
    const r=store.transact(store.snapshot().revision,tx=>{
      tx.run('INSERT INTO design_events VALUES(?,?,?)',[key,seq,JSON.stringify(next)])
    })
    check(r.kind==='applied','CONFLICT')
    return next
  }
  return {read,decide}
}

import type {Github} from '../adapters/github/index.ts'
import {loop} from '../claims/index.ts'
import type {EdgeView} from '../claims/index.ts'
import type {Command} from '../operations/index.ts'
import {digest,requireFact as check} from '../../../../packages/tally-engineering-business/src/tasks/index.ts'
export type Repository={repo:string,repoId:number}
export type Ticket={id:number,number:number,key:string,repoId:number,title:string,body:string,state:'open'|'closed'}
export type Publication=Repository&({kind:'issue',key:string,title:string,body:string}|
  {kind:'edge',blocked:number,blockerId:number,blocker:number})
export type Port={
  github:Pick<Github,'blocking'|'blockedBy'>,
  list:(repo:Repository,page:number)=>Promise<{items:Ticket[],next:boolean,repoId:number}>,
  // Wired only by the host. Each command is a dedicated H05 slot; no adapter-level retry.
  start:(command:Command<Publication>)=>Promise<unknown>
}
const integer=(x:number)=>Number.isSafeInteger(x)&&x>0
export async function tickets(port:Port,repo:Repository){
  const result=new Map<string,Ticket>(),ids=new Set<number>(),numbers=new Set<number>()
  for(let page=1;page<=100;page++){
    const {items,next,repoId}=await port.list({...repo},page)
    check(repoId===repo.repoId&&typeof next==='boolean'&&Array.isArray(items),'UNVERIFIED_REPO')
    for(const t of items){
      check(t.repoId===repoId&&integer(t.id)&&integer(t.number)&&!numbers.has(t.number)&&!ids.has(t.id)&&
        !result.has(t.key),'DUPLICATE_MAPPING')
      result.set(t.key,structuredClone(t));numbers.add(t.number);ids.add(t.id)
    }
    if(!next)return result
  }
  throw Error('PAGINATION')
}
export const edge=(from:string,to:string)=>JSON.stringify([from,to])
export function identify(repo:Repository,key:string,title:string){
  return {kind:'issue' as const,...repo,key,title,body:'<!-- tally-plan '+key+' -->'}
}
export async function compare(port:Port,repo:Repository,links:Map<string,Ticket>,expected:string[]){
  const names=new Map([...links].map(([k,v])=>[v.number,k]))
  const views:EdgeView[]=[],gaps:string[]=[]
  for(const [name,t] of links){
    const side=async(k:'blocking'|'blockedBy')=>{
      try{
        const res=await port.github[k](repo.repo,t.number)
        if(res.ok&&res.value.pages>0&&res.value.items.every(x=>x.repo===repo.repo&&names.has(x.number))&&
          new Set(res.value.items.map(i=>i.number)).size===res.value.items.length)return res.value
      }catch{/* missing evidence */}
      gaps.push(name+'/'+k)
      return null
    }
    views.push({subject:t.number,blockedBy:await side('blockedBy'),blocking:await side('blocking')})
  }
  const live=loop(views)
  const actual=live.edges.map(e=>edge(names.get(e.from)!,names.get(e.to)!))
  const missing=expected.filter(x=>!actual.includes(x)),extra=actual.filter(x=>!expected.includes(x))
  const reverse=extra.filter(x=>expected.includes(JSON.stringify(JSON.parse(x).reverse())))
  for(const u of live.unclosed)gaps.push('single/'+u.from+'>'+u.to)
  return {actual,missing,extra,reverse,gaps,receipt:digest({views,repo})}
}

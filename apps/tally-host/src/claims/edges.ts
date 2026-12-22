// The rules over native dependencies, as pure functions over what was read. An edge runs from the
// task that blocks to the task that is blocked; an edge counts only when both of its ends were
// read; the complete dependency of a task is every task up the chain; a chain that comes back to
// its start is a cycle.
import type {NativeIssue,Page} from '../adapters/github/index.ts'

// What was read about one issue. A page that could not be read is null.
export type EdgeView={subject:number,blockedBy:Page<NativeIssue>|null,blocking:Page<NativeIssue>|null}
// `from` blocks `to`: the frozen example A01 → A02 is A02 blocked by A01.
export type Edge={from:number,to:number}
export type Unclosed=Edge&{seenFrom:number}
export type Loop={edges:Edge[],unclosed:Unclosed[],unreadable:number[]}
export type Closure={blockers:number[],open:number[],cycle:number[]|null,unreadable:number[]}

// Every edge one view names, each from the side it was seen.
export function edgesOf(view:EdgeView):Edge[]{
  return [...(view.blockedBy?.items.map(item=>({from:item.number,to:view.subject}))??[]),
    ...(view.blocking?.items.map(item=>({from:view.subject,to:item.number}))??[])]
}

// The loop is closed where both ends name the same edge. An edge one end names and the other end
// does not is named as unclosed, with the side it was seen from. An issue whose page could not be
// read is a gap: nothing that touches it is counted or named.
export function loop(views:readonly EdgeView[]):Loop{
  const bySubject=new Map(views.map(view=>[view.subject,view]))
  const readable=(subject:number)=>{const view=bySubject.get(subject);return view!==undefined&&view.blockedBy!==null&&view.blocking!==null}
  const edges:Edge[]=[],unclosed:Unclosed[]=[],unreadable:number[]=[]
  const seen=new Set<string>()
  for(const view of views){
    if(view.blockedBy===null||view.blocking===null){unreadable.push(view.subject);continue}
    for(const edge of edgesOf(view)){
      const key=edge.from+'>'+edge.to
      if(seen.has(key))continue
      seen.add(key)
      if(!readable(edge.from)||!readable(edge.to))continue
      const from=bySubject.get(edge.from) as EdgeView,to=bySubject.get(edge.to) as EdgeView
      const atFrom=(from.blocking as Page<NativeIssue>).items.some(item=>item.number===edge.to)
      const atTo=(to.blockedBy as Page<NativeIssue>).items.some(item=>item.number===edge.from)
      if(atFrom&&atTo)edges.push(edge)
      else unclosed.push({...edge,seenFrom:view.subject})
    }
  }
  return {edges,unclosed,unreadable}
}

// Every task the start depends on, through tasks it depends on, each once. The walk follows what
// the blocked side read, so an edge named by one end alone is still followed, and named elsewhere.
// A blocker whose own pages could not be read stops the walk there and is named. A chain that
// returns to a task on its own path is a cycle, named by that path.
export function closure(start:number,views:readonly EdgeView[]):Closure{
  const bySubject=new Map(views.map(view=>[view.subject,view]))
  const blockers:number[]=[],open:number[]=[],unreadable:number[]=[]
  const done=new Set<number>(),onPath=new Set<number>()
  let cycle:number[]|null=null
  const visit=(subject:number,path:number[])=>{
    if(cycle)return
    const view=bySubject.get(subject)
    if(view===undefined)return
    onPath.add(subject)
    if(view.blockedBy===null){unreadable.push(subject);onPath.delete(subject);return}
    for(const item of view.blockedBy.items){
      const next=item.number
      if(onPath.has(next)){cycle=[...path,next];return}
      if(done.has(next))continue
      done.add(next)
      blockers.push(next)
      if(item.state!=='closed')open.push(next)
      visit(next,[...path,next])
      if(cycle)return
    }
    onPath.delete(subject)
  }
  visit(start,[start])
  return {blockers,open,cycle,unreadable}
}

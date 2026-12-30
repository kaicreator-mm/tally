import {useEffect,useRef,useState} from 'react'
import {layeredLayout} from '../../../elements/r107/ui/graph.mjs'
import type {NodeSpec} from './index.ts'

type Props={rows:NodeSpec[][],item:(n:NodeSpec)=>React.ReactNode,label?:(n:NodeSpec)=>string,en?:boolean}
export function DagCanvas({rows,item,label,en=false}:Props){
 const [down,rotate]=useState(false),[active,select]=useState('')
 const cards=useRef(new Map<string,HTMLElement>())
 const nodes=rows.flat(),layers=rows.map(row=>row.map(n=>n.key.taskId))
 const points=layeredLayout(layers,{width:266,height:210,gap:46,direction:down?'down':'right'})
 const current=nodes.find(n=>n.key.taskId===active)
 const before=current?.dependsOn.map(k=>k.taskId)??[]
 const after=current?nodes.filter(n=>n.dependsOn.some(k=>k.taskId===active)).map(n=>n.key.taskId):[]
 const neighbours=new Set([...before,...after])
 const breadth=Math.max(1,...layers.map(l=>l.length))
 const width=(down?breadth:rows.length)*312+2,height=(down?rows.length:breadth)*256+2
 function jump(id:string){
  const card=cards.current.get(id)
  if(!card)return
  card.focus({preventScroll:true})
  card.scrollIntoView({block:'nearest',inline:'center'})
 }
 useEffect(()=>{cards.current.get(active)?.scrollIntoView({block:'nearest',inline:'nearest'})},[down,active])
 const title=en?'Task dependencies':'任务依赖关系'
 return <div className="ux-dag">
  <div className="element-tools r9-tools">
   <button type="button" aria-pressed={down} onClick={()=>rotate(!down)}>{en?'Vertical layout':'纵向布局'}</button>
   <select aria-label={en?'Locate task':'定位任务'} value={current?active:''} onChange={e=>jump(e.target.value)}>
    <option value="" disabled>{en?'Locate task':'定位任务'}</option>
    {nodes.map(n=><option key={n.key.taskId} value={n.key.taskId}>{n.key.taskId} · {n.goal}</option>)}
   </select>
   <span>{en?'Layers':'层数'} {rows.length} · {en?'Tasks':'任务'} {nodes.length}</span>
  </div>
  <div className="ux-links" role="group" aria-label={title}>
   {current?<><strong>{active}</strong>
    {[before,after].map((ids,i)=><span key={i}>{i?(en?'Next':'后继'):(en?'Requires':'前置')} {ids.length?ids.map(id=>
     <button key={id} type="button" onClick={()=>jump(id)}>{id}</button>):'—'}</span>)}</>:
    (en?'Focus a card to trace dependencies. Use arrow keys to navigate.':'聚焦卡片查看依赖，用方向键切换节点。')}
  </div>
  <div className="task-canvas" role="region" aria-label={title} tabIndex={0} style={{overflow:'auto'}}>
   <div style={{width,height,position:'relative'}}>
    <svg aria-hidden="true" width="100%" height={height}>{nodes.map(n=>{
     const b=points.get(n.key.taskId)!
     return n.dependsOn.map(k=>{
      const a=points.get(k.taskId)!
      const d=down?'M'+(a.x+133)+' '+(a.y+210)+' V'+(b.y-23)+' H'+(b.x+133)+' V'+b.y+' l-4 -7 m4 7 l4 -7':
       'M'+(a.x+266)+' '+(a.y+105)+' H'+(b.x-23)+' V'+(b.y+105)+' H'+b.x+' l-7 -4 m7 4 l-7 4'
      return <path key={JSON.stringify([k.taskId,n.key.taskId])} d={d} data-trace={active===k.taskId||active===n.key.taskId} stroke="currentColor" fill="none"/>
     })
    })}</svg>
    {rows.map((row,i)=>row.map((n,j)=>{
     const id=n.key.taskId,a=points.get(id)!
     return <article key={id} tabIndex={0} aria-label={label?.(n)??id} data-related={neighbours.has(id)} aria-current={current===n}
      ref={el=>{if(el)cards.current.set(id,el);else cards.current.delete(id)}}
      onFocus={e=>{
       // Pointer focus precedes click. Expanding the trace here can move the pressed button.
       if(e.target===e.currentTarget||e.target.matches(":focus-visible"))select(id)
      }} onClick={()=>select(id)} onKeyDown={e=>{
       if(e.target!==e.currentTarget)return
       const delta:Record<string,number[]>={ArrowLeft:[-1,0],ArrowRight:[1,0],ArrowUp:[0,-1],ArrowDown:[0,1]}
       if(!delta[e.key])return
       e.preventDefault()
       const [x,y]=delta[e.key],layer=layers[i+(down?y:x)]
       if(layer)jump(layer[Math.min(j,layer.length-1)+(down?x:y)])
      }}
      style={{position:'absolute',left:a.x,top:a.y,padding:12,width:a.width,height:a.height,overflow:'auto',boxSizing:'border-box'}}>{item(n)}</article>
    }))}
   </div>
  </div>
 </div>
}

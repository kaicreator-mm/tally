import {useRef,type ReactNode} from 'react'

type Props={en:boolean,label:string,hint:string,query:string,change:(q:string)=>void,
 count:number,total:number,children?:ReactNode,extraActive?:boolean,resetExtra?:()=>void}

export function FilterBar({en,label,hint,query,change,count,total,children,extraActive,resetExtra}:Props){
 const input=useRef<HTMLInputElement>(null)
 return <>
  <div className="element-tools r9-tools ux-list-tools" role="group" aria-label={label}>
   <input ref={input} type="search" value={query} aria-label={label} placeholder={hint}
     maxLength={256} onChange={e=>change(e.target.value)}/>
   {children}
   <span role="status">{count} / {total}</span>
   <button type="button" disabled={!query&&!extraActive} onClick={()=>{
    change('');resetExtra?.();input.current?.focus()
   }}>{en?'Reset':'重置'}</button>
  </div>
  {total>0&&count===0&&<p className="list-empty">{en?'No matches. Try a shorter keyword or reset filters.':'没有匹配项，请缩短关键词或重置筛选。'}</p>}
 </>
}

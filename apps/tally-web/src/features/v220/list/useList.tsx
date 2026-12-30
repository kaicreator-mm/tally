import {useRef,useState,type ReactNode} from 'react'
import {pageOf} from '../../../elements/views.ts'

type Options<T>={en:boolean,search?:string,sorts:Record<string,string>,
 project:(row:T)=>Record<string,string|number|boolean>,actions?:ReactNode[],scope?:string,resetScope?:()=>void}
export function useList<T>(rows:readonly T[],{en,search,sorts,project,actions=[],scope='',resetScope}:Options<T>){
 const [query,find]=useState(''),[order,sort]=useState(''),[position,move]=useState({scope,page:1})
 const field=useRef<HTMLInputElement>(null)
 const orderField=useRef<HTMLSelectElement>(null)
 const go=(page:number)=>move({scope,page})
 const result=pageOf(rows,project,query,order.slice(1),order.startsWith('-'),position.scope===scope?position.page:1)
 const {items,page,pages,total}=result
 if(actions.length>3)throw Error('TOOLBAR_ACTION_LIMIT')
 const toolbar=<div className="element-tools r9-tools ux-list-tools" role="group" aria-label={en?'List controls':'列表工具'}>
  {search&&<input ref={field} type="search" aria-label={search} placeholder={search} value={query}
    onChange={e=>{find(e.target.value);go(1)}}/>}
  <select ref={orderField} aria-label={en?'Sort by':'排序方式'} value={order} onChange={e=>{sort(e.target.value);go(1)}}>
   <option value="">{en?'Original order':'原始顺序'}</option>
   {Object.entries(sorts).flatMap(([key,label])=>['+','-'].map(sign=>
    <option key={sign+key} value={sign+key}>{label} {sign==='+'?'↑':'↓'}</option>))}
  </select>
  {(query||order||resetScope)&&<button type="button" onClick={()=>{
    find('');sort('');resetScope?.();go(1);(field.current??orderField.current)?.focus()
   }}>{en?'Reset list':'重置列表'}</button>}
  <span role="status">{en?total+' results':'共 '+total+' 条'}</span>
  {pages>1&&<>
   <button type="button" disabled={page===1} onClick={()=>go(page-1)}>{en?'Previous':'上一页'}</button>
   <span>{page} / {pages}</span>
   <button type="button" disabled={page===pages} onClick={()=>go(page+1)}>{en?'Next':'下一页'}</button>
  </>}
  <div className="r9-actions">{actions}</div>

 </div>
 return {items,toolbar}
}

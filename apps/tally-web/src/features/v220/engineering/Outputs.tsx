import {useEffect,useRef,useState} from 'react'
import {Feedback} from '../shared/Feedback.tsx'

type Entry={id:string,project:string,version:string,kind:string,label:string,sha:string}
type Results={items:Entry[],more:boolean,limited:boolean}
export type OutputPorts={
 find:(term:string)=>Promise<Results>
 receipt:(id:string,sha:string)=>Promise<{manifest:unknown,ref:{sha256:string}}>
}

export function OutputFinder({en,find,title,pick}:{en:boolean,find:OutputPorts['find'],title:(x:Entry)=>string,pick:(x:Entry)=>boolean}){
 const [result,show]=useState<Results>(),[busy,lock]=useState(false),[failed,fail]=useState(false)
 const field=useRef<HTMLInputElement>(null)
 return <>
 <form role="search" onSubmit={async e=>{
  e.preventDefault()
  const term=field.current?.value.trim()
  if(!term||busy)return
  lock(true);fail(false);show(undefined)
  try{show(await find(term))}catch{fail(true)}finally{lock(false)}
 }}>
  <label>{en?'Find delivered inputs':'查找已交付输入'}<input type="search" ref={field} required maxLength={256} disabled={busy}
   placeholder={en?'Label, kind or SHA-256':'名称、类型或 SHA-256'} onChange={()=>{show(undefined);fail(false)}}/></label>
  <button disabled={busy}>{en?'Search':'查找'}</button>
  <button type="reset" disabled={busy} onClick={()=>{show(undefined);fail(false);field.current?.focus()}}>{en?'Clear':'清空'}</button>
 </form>
 {busy&&<Feedback pending={en?'Searching…':'正在查找…'}/>}
 {failed&&<Feedback problem={en?'Search failed or input changed. Refresh and try again.':'查找失败或输入已变化，请刷新后重试。'}/>}
 {result&&<>
  <p role="status">{en?'Matches in other versions':'其他版本匹配项'} · {result.items.length}{result.more?' +':''}
   {result.limited&&(en?' · Latest 1,000 deliveries only':' · 仅检索最近 1000 项交付')}</p>
  <ul>{result.items.map(row=><li key={row.id}>
   <button className="eng-secondary" type="button" onClick={()=>{if(!pick(row))fail(true)}}>
    {en?'Select':'选择'} · {title(row)} · {row.kind} · {row.label} · {row.sha.slice(0,12)}
   </button>
  </li>)}</ul>
 </>}
 </>
}

export function Manifest({en,row,receipt}:{en:boolean,row:Entry,receipt:OutputPorts['receipt']}){
 const [busy,lock]=useState(false),[failed,fail]=useState(false),[digest,set]=useState('')
 const live=useRef(false)
 useEffect(()=>{live.current=true;return ()=>{live.current=false}},[])
 return <>
  <button type="button" disabled={busy} onClick={async()=>{
   lock(true);fail(false);set('')
   try{
    const {manifest,ref}=await receipt(row.id,row.sha)
    if(!live.current)return
    const a=document.createElement('a')
    a.download=row.id+'.manifest.json'
    a.href=URL.createObjectURL(new Blob([JSON.stringify(manifest)+'\n'],{type:'application/json'}))
    a.click();setTimeout(()=>URL.revokeObjectURL(a.href),5000)
    set(ref.sha256)
   }catch{fail(true)}finally{lock(false)}
  }}>{en?'Download manifest':'下载校验清单'}</button>
  {busy&&<Feedback pending={en?'Checking output…':'正在校验成果…'}/>}
  {failed&&<Feedback problem={en?'Could not verify this delivery. Refresh and try again.':'无法核验该成果，请刷新后重试。'}/>}
  {digest&&<p role="status">{en?'Manifest':'清单'} SHA-256 · {digest}</p>}
 </>
}

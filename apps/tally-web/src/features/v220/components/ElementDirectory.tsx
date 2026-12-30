import {useState} from 'react'
import catalog from '../../../elements/r105/catalog.json'
import pin from '../../../elements/r105/pin.json'

export default function ElementDirectory({en}:{en:boolean}){
 const [query,setQuery]=useState(''),[layer,setLayer]=useState('')
 const words=query.toLowerCase().trim().split(/\s+/)
 const hits=catalog.filter(row=>(!layer||row.layer===layer)&&words.every(w=>JSON.stringify(row).toLowerCase().includes(w)))
 const clear=()=>{setQuery('');setLayer('')}
 return <section style={{overflowWrap:'anywhere'}}>
  <p className="list-hint">{en?'Read-only directory. Searching leaves project pins unchanged.':'只读查询，搜索不会安装组件或更改项目锁。'}</p>
  <div className="element-tools">
   <input type="search" maxLength={256} aria-label={en?'Search components':'搜索组件'} placeholder={en?'Name, interface or keyword':'名称、接口或关键词'} value={query} onChange={e=>setQuery(e.target.value)}/>
   <select aria-label={en?'Layer':'组件分类'} value={layer} onChange={e=>setLayer(e.target.value)}>
    <option value="">{en?'All layers':'全部分类'}</option>
    {[...new Set(catalog.map(x=>x.layer))].sort().map(x=><option key={x}>{x}</option>)}
   </select>
   <span role="status">{hits.length} / {pin.count}</span>
   <button type="button" onClick={clear} disabled={!query&&!layer}>{en?'Reset':'重置'}</button>
  </div>
  {!hits.length&&<p>{en?'No matches. Try a shorter keyword or reset filters.':'没有匹配项，请缩短关键词或重置筛选。'}</p>}
  {hits.map(x=><details key={x.id}>
   <summary>{x.family} · {x.symbol} · {x.use}</summary>
   <p>{en?x.layer:x.description} · {x.id}</p>
   <code>{x.package}{x.subpath==='.'?'':x.subpath.slice(1)} @ {x.packageVersion}</code>
   <p>{x.inputs.map(v=>v.id).join(', ')} → {x.outputs.map(v=>v.id).join(', ')}</p>
   <p>{x.runtime.join(', ')} · {x.effects.join(', ')||(en?'No declared effects':'无声明副作用')}</p>
  </details>)}
  <small>{pin.repository} · {pin.commit.slice(0,12)}</small>
 </section>
}

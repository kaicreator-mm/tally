import {FilterBar} from '../shared/FilterBar.tsx'
import {useState} from 'react'
import catalog from '../../../elements/r105/catalog.json'
import pin from '../../../elements/r105/pin.json'

const indexed=catalog.map(row=>({row,text:[row.id,row.family,row.layer,row.description,row.symbol,
 row.package,row.subpath,row.packageVersion,row.use,...row.aliases,...row.runtime,...row.effects,
 ...row.inputs.map(i=>i.id),...row.outputs.map(i=>i.id)].join(' ').toLowerCase()}))

export default function ElementDirectory({en}:{en:boolean}){
 const [query,setQuery]=useState(''),[layer,setLayer]=useState('')
 const words=query.toLowerCase().trim().split(/\s+/)
 const hits=indexed.filter(({row,text})=>(!layer||row.layer===layer)&&words.every(w=>text.includes(w))).map(x=>x.row)
 return <section style={{overflowWrap:'anywhere'}}>
  <p className="list-hint">{en?'Read-only directory. Searching leaves project pins unchanged.':'只读查询，搜索不会安装组件或更改项目锁。'}</p>
  <FilterBar en={en} label={en?'Search components':'搜索组件'} hint={en?'Name, interface or keyword':'名称、接口或关键词'}
   query={query} change={setQuery} count={hits.length} total={pin.count} extraActive={!!layer} resetExtra={()=>setLayer('')}>
   <select aria-label={en?'Layer':'组件分类'} value={layer} onChange={e=>setLayer(e.target.value)}>
    <option value="">{en?'All layers':'全部分类'}</option>
    {[...new Set(catalog.map(x=>x.layer))].sort().map(x=><option key={x}>{x}</option>)}
   </select>
  </FilterBar>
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

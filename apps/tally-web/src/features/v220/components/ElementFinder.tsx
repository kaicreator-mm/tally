import {useState} from 'react'
import {findElements} from '../../../elements/find.mjs'
import pin from '../../../elements/r3/pin.json'

export function ElementFinder({en}:{en:boolean}){
 const [query,search]=useState('')
 const entries=findElements(query)
 const title=en?'Search reusable elements':'搜索可复用能力'
 return <details className="element-finder">
  <summary>{en?'Domain Elements · Reuse candidates':'Domain Elements · 复用候选'}</summary>
  <p className="list-hint">{en?'Offline R3 index. Check the contract before use. No install or change to project pins.':
    '来自 R3 离线索引。采用前请核对契约。检索不会安装组件或修改项目锁。'}</p>
  <div className="element-tools">
   <input type="search" maxLength={512} aria-label={title} placeholder={en?'Chat, DAG, routing…':'对话、DAG、模型路由…'} value={query} onChange={e=>search(e.target.value)}/>
   <span role="status">{entries.length} / {findElements('').length}</span>
  </div>
  {!entries.length&&<p>{en?'No matches':'没有匹配的能力'}</p>}
  {entries.map(e=><details key={e.id}>
   <summary><code>{e.id}</code> · {e.summary}</summary>
   <p>{e.package}@{e.version} · {e.symbol}</p>
   {e.browser&&<p>{e.browser.entry} · {e.browser.symbol}</p>}
   <p>{e.inputContract} → {e.outputContract}</p>
   <p>{en?'Avoid':'不适用'} · {e.avoid}</p>
   <code>de describe {e.id}</code>
  </details>)}
  <p className="list-hint">{pin.repository} @ {pin.commit.slice(0,12)}</p>
 </details>
}

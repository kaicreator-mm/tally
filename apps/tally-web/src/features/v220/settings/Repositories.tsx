import {Feedback} from '../shared/Feedback.tsx'
import {useState} from 'react'
import {useList} from '../list/useList.tsx'
export type Repos={login:string,repositories:string[],complete:boolean}
export function Repositories({read,en}:{read:()=>Promise<Repos>,en:boolean}){
 const [data,set]=useState<Repos>(),[busy,lock]=useState(false),[failed,fail]=useState(false)
 const [org,choose]=useState('')
 const select=useList((data?.repositories??[]).filter(x=>!org||x.startsWith(org+'/')),
  {en,scope:org,search:en?'Find repository':'搜索仓库',sorts:{name:en?'Name':'名称'},project:name=>({name})})
 return <section><h3>GitHub {data?.login}</h3>
 <button disabled={busy} onClick={async()=>{
  lock(true);fail(false);set(undefined);choose('')
  try{set(await read())}catch{fail(true)}finally{lock(false)}
 }}>{en?'Sync repositories':'同步仓库'}</button>
 <Feedback pending={busy?(en?'Syncing repositories…':'正在同步仓库…'):''}
  problem={failed?(en?'Check the Host GitHub connection':'无法同步，请检查 Host 的 GitHub 连接'):''}/>
 {data&&<>
 <select aria-label={en?'Owner':'账号或组织'} value={org} onChange={e=>choose(e.target.value)}>
 <option value="">{en?'All owners':'全部账号和组织'}</option>
 {[...new Set(data.repositories.map(x=>x.split('/')[0]))].map(x=><option key={x}>{x}</option>)}</select>
 {!data.complete&&<p role="status">{en?'Partial results':'仅显示部分仓库'}</p>}
 {select.toolbar}
 {!select.items.length&&<p className="list-empty" role="status">{data.repositories.length?
  (en?'No matches. Check the owner or reset the list.':'没有匹配的仓库，请检查账号或重置列表。'):
  (en?'No repositories available.':'暂无可用仓库。')}</p>}
 <ul>{select.items.map(name=><li key={name}>{name} <a href={'#/project-new?repository='+encodeURIComponent(name)}>{en?'Create project':'新建项目'}</a></li>)}</ul>
 </>}</section>
}

import {Overview} from '../shared/Overview.tsx'
import {overview} from '../shared/overview.ts'
import {PHASE_LABELS,type PhaseName} from '../versions/model.ts'
import {Feedback} from '../shared/Feedback.tsx'
import {useList} from '../list/useList.tsx'
import {useState} from 'react'
import {projectTarget} from '../settings/index.ts'
import {labels} from '../../../i18n/v220/W02/index.ts'
import type {Lang} from '../../../i18n/v220/W02/index.ts'
import {ListPage,DataTable} from '../list/index.ts'
import type {Column} from '../list/index.ts'
export type Version={versionId:string,name:string,goal:string,acceptance?:string,phase:string,done?:number,total?:number,released?:boolean}
export type Project={projectId:string,name:string,repository:string,live:string|null,versions:Version[]}
type Actions={completeGoal?:(projectId:string,versionId:string,goal:string)=>Promise<Project>,addVersion:(id:string,name:string,goal:string,acceptance:string)=>Promise<Project>,
 bind:(id:string,repository:string)=>Promise<Project>,settings:(id:string,version:string)=>void,record?:(projectId:string,versionId:string)=>void,
 select:(project:string,version:string)=>Promise<{projectId:string,versionId:string}>,confirmed:(p:string,v:string)=>void}
const repo=(s:string)=>s.length===0||s.length<=4096&&/^[a-z\d_-][a-z\d._-]*\/[a-z\d_-][a-z\d._-]*$/i.test(s)
// Creating a project moved to its own page (#/project-new, ProjectCreateForm); this list names it
// in the actions of the heading and stays the place where a version is chosen.
export function ProjectList({initial,lang,ports,restore}:{restore?:{projectId:string,version:string},initial:Project[],lang:Lang,ports:Actions}){
 const t=labels[lang],[rows,replace]=useState(initial),[id,open]=useState(restore?.projectId??'')
 const en=lang==='en'
 const [category,choose]=useState('all')
 const {text}=overview(en)
 const unbound=rows.filter(r=>!r.repository),empty=rows.filter(r=>!r.versions.length)
 const subset=category==='unbound'?unbound:category==='empty'?empty:rows
 const list=useList(subset,{en,scope:category,resetScope:category==='all'?undefined:()=>choose('all'),actions:[
  <a key="new" href="#/project-new">{t[1]}</a>,
  <a key="import" href="#/project-import">{en?'Import existing project':'导入已有项目'}</a>,
  <a key="resume" href="#/project-resume">{en?'Resume':'项目接续'}</a>],search:en?'Find project or repository':'搜索项目或仓库',sorts:{name:t[5],versions:t[20]},
  project:r=>({name:r.name,repository:r.repository??'',live:r.live??'',versions:r.versions.length})})
 const p=rows.find(x=>x.projectId===id)
 if(p)return <><button onClick={()=>open('')}>{t[0]}</button>
 <VersionList restored={restore?.projectId===id?restore.version:undefined} key={id} p={p} ports={ports} lang={lang} replace={r=>replace(rows.map(x=>x===p?r:x))}/></>
 const columns:Column<Project>[]=[
  {key:'name',header:t[5],cell:r=><button type="button" onClick={()=>open(r.projectId)}>{r.name}</button>},
  {key:'versions',header:t[20],cell:r=>r.versions.length},
  {key:'live',header:t[22],cell:r=>r.live??'—'},
  {key:'repository',header:t[26],cell:r=>r.repository||text('unbound'),wrap:true},
 ]
 return <ListPage label={t[0]} title={null}>
  <Overview en={en} label={text('projects')} selected={category} choose={choose} items={[
   {id:'all',label:text('all'),count:rows.length},
   {id:'unbound',label:text('unbound'),count:unbound.length},
   {id:'empty',label:text('noVersion'),count:empty.length}
  ]}/>
  {list.toolbar}
  <DataTable rows={list.items} columns={columns} rowKey={r=>r.projectId}
   empty={rows.length&&!subset.length?text('empty'):rows.length?(en?'No matches':'没有匹配的项目'):lang==='en'?'No projects yet. Create one to begin.':'还没有项目，先新建一个。'}/>
 </ListPage>
}
export function VersionList({p,lang,ports,replace,restored}:{restored?:string,p:Project,lang:Lang,ports:Actions,replace:(p:Project)=>void}){
 const t=labels[lang],[error,set]=useState(''),[busy,lock]=useState(false),[version,pick]=useState(p.versions.find(x=>x.versionId===restored)?.versionId??'')
 const en=lang==='en'
 const {text}=overview(en)
 const [category,choose]=useState('all')
 const missing=p.versions.filter(v=>!v.goal?.trim()),defined=p.versions.filter(v=>v.goal?.trim())
 const subset=category==='missing'?missing:category==='defined'?defined:p.versions
 const phase=(v:Version)=>Object.hasOwn(PHASE_LABELS,v.phase)?PHASE_LABELS[v.phase as PhaseName][en?'en':'zh']:v.phase
 const list=useList(subset,{en,scope:category,resetScope:category==='all'?undefined:()=>choose('all'),search:en?'Find version, goal or phase':'搜索版本、目标或流程',
  sorts:{name:t[20],phase:en?'Phase':'流程'},project:v=>({name:v.name,goal:v.goal??'',phase:phase(v)??'',phaseId:v.phase??''})})
 const [saved,notify]=useState('')
 const [goalDrafts,saveGoal]=useState(new Map<string,string>())
 const selected=p.versions.find(v=>v.versionId===version)
 const id=p.projectId
 async function action(data?:FormData){
  if(busy)return
  lock(true);set('');notify('')
  try{
   if(!data){
    if(!p.versions.some(x=>x.versionId===version))throw Error()
    const r=await ports.select(id,version)
    if(r.projectId!==id||r.versionId!==version)throw Error()
    ports.confirmed(id,version);return
   }
   const repository=String(data.get('repository')??'').trim()
   if(data.has('missingGoal')){
    const vid=String(data.get('missingGoal')),goal=String(data.get('goal')).trim()
    if(!ports.completeGoal||!p.versions.some(x=>x.versionId===vid&&!x.goal)||!goal||goal.length>4096)throw Error()
    const r=await ports.completeGoal(id,vid,goal)
    if(r.projectId!==id||!r.versions.some(x=>x.versionId===vid&&x.goal===goal))throw Error()
    saveGoal(prev=>{const next=new Map(prev);next.delete(vid);return next})
    replace(r)
   }else if(data.has('repository')){
    if(!repo(repository))throw Error()
    const r=await ports.bind(id,repository)
    if(r.projectId!==id||r.repository!==repository)throw Error()
    replace(r)
   }else{
    const v=projectTarget(p,id,String(data.get('version'))),goal=String(data.get('goal')).trim(),acceptance=String(data.get('acceptance')??'').trim()
    if(!goal||goal.length>4096){set(lang==='en'?'Enter a goal of 1–4096 characters.':'目标长度须为 1–4096 个字符。');return}
    if(!acceptance||acceptance.length>4096){set(lang==='en'?'Enter acceptance criteria of 1–4096 characters.':'验收条件长度须为 1–4096 个字符。');return}
    const r=await ports.addVersion(id,v,goal,acceptance)
    if(r.projectId===id&&r.versions.some(x=>x.name===v&&!x.goal)){
     replace(r)
     set(lang==='en'?'Version created. Complete the missing goal in its row.':'版本已创建，请在版本行补填目标。')
     return
    }
    if(r.projectId!==id||r.versions.filter(x=>x.name===v&&x.goal===goal&&x.acceptance===acceptance).length!==1)throw Error()
    replace(r)
   }
   notify(en?'Saved':'已保存')
   pick('')
  }catch(err){set(err instanceof Error&&err.message==='VERSION'?(lang==='en'?'Version already exists or is invalid.':'版本已存在或格式无效。'):t[15])}finally{lock(false)}
 }
 const form=(e:React.FormEvent<HTMLFormElement>)=>{e.preventDefault();void action(new FormData(e.currentTarget))}
 const columns:Column<Version>[]=[
  {key:'name',header:t[20],wrap:true,cell:v=><><label><input type="radio" name="selected" checked={version===v.versionId}
   onChange={()=>pick(v.versionId)}/>{v.name}</label>{ports.record?<button type="button"
   onClick={()=>ports.record?.(p.projectId,v.versionId)}>{lang==='en'?'Version record':'版本记录'}</button>:null}</>},
  {key:'goal',header:t[3],wrap:true,cell:v=><>{v.goal}{!v.goal&&ports.completeGoal?<form onSubmit={form}>
   <input type="hidden" name="missingGoal" value={v.versionId}/><input name="goal" required aria-label={t[3]} maxLength={4096} value={goalDrafts.get(v.versionId)??''}
    onChange={e=>{const value=e.target.value;saveGoal(prev=>new Map(prev).set(v.versionId,value))}}/>
   <button>{lang==='en'?'Complete goal':'补填目标'}</button></form>:null}
   {v.acceptance?<small>{lang==='en'?'Acceptance: ':'验收条件：'}{v.acceptance}</small>:null}</>},
  {key:'phase',header:lang==='en'?'Phase':'流程',cell:phase},
  {key:'tasks',header:lang==='en'?'Tasks':'任务',cell:v=>v.total===undefined?'—':v.done+' / '+v.total},
  {key:'released',header:t[27],cell:v=>v.released===undefined?'—':v.released?t[27]:t[23]},
 ]
 return <fieldset className="ux-versions" disabled={busy} aria-busy={busy}><legend>{p.name} · {t[22]} {p.live??t[23]}</legend>
 <button onClick={()=>ports.settings(id,version)}>{t[21]}</button>
 <form className="ux-inline" onSubmit={form}><label>{t[26]}<input aria-label={t[26]} placeholder="owner/repo" required name="repository" defaultValue={p.repository}/></label><button>{t[11]}</button></form>
 <Overview en={en} label={text('versions')} selected={category} choose={choose} items={[
  {id:'all',label:text('allVersions'),count:p.versions.length},
  {id:'missing',label:text('missing'),count:missing.length},
  {id:'defined',label:text('defined'),count:defined.length}
 ]}/>
 {list.toolbar}
 <DataTable rows={list.items} columns={columns} rowKey={v=>v.versionId} className="version-rows"
  empty={p.versions.length&&!subset.length?text('empty'):p.versions.length?(en?'No matches':'没有匹配的版本'):lang==='en'?'No versions yet.':'暂无版本。'}/>
 {selected&&<p className="list-hint">{en?'Selected: ':'已选版本：'}{selected.name}</p>}
 <button disabled={!selected} onClick={()=>action()}>{t[25]}</button>
 <form className="ux-version-create" onSubmit={form}><label>{t[20]}<input name="version" required/></label><label>{t[3]}<input name="goal" required/></label>
 <label>{lang==='en'?'Acceptance criteria':'验收条件'}<input name="acceptance" required maxLength={4096}/></label>
 <button type="submit">{t[2]}</button></form>
 <Feedback pending={busy?(en?'Saving…':'正在保存…'):''} problem={error} message={saved}/></fieldset>
}

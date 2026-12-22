import {useState} from 'react'
import {projectTarget} from '../settings/index.ts'
import {labels} from '../../../i18n/v220/W02/index.ts'
import type {Lang} from '../../../i18n/v220/W02/index.ts'
export type Version={versionId:string,name:string,goal:string,acceptance?:string,phase:string,done?:number,total?:number,released?:boolean}
export type Project={projectId:string,name:string,repository:string,live:string|null,versions:Version[]}
type Actions={completeGoal?:(projectId:string,versionId:string,goal:string)=>Promise<Project>,create:(name:string,repository:string)=>Promise<Project>,addVersion:(id:string,name:string,goal:string,acceptance:string)=>Promise<Project>,
 bind:(id:string,repository:string)=>Promise<Project>,settings:(id:string,version:string)=>void,record?:(projectId:string,versionId:string)=>void,
 select:(project:string,version:string)=>Promise<{projectId:string,versionId:string}>,confirmed:(p:string,v:string)=>void}
const repo=(s:string)=>s.length===0||s.length<=4096&&/^[a-z\d_-][a-z\d._-]*\/[a-z\d_-][a-z\d._-]*$/i.test(s)
const normalizeName=(name:string)=>name.normalize('NFKC').trim()
const createError=(error:unknown,t:string,lang:Lang)=>{
 const code=error instanceof Error?error.message:''
 if(code==='NAME_REQUIRED')return lang==='en'?'Enter a project name.':'请输入项目名称。'
 if(code==='DUPLICATE_PROJECT'||code==='PROJECT_EXISTS')return lang==='en'?'This project already exists. Create a version in it instead.':'已存在同名项目，请在该项目内新建版本。'
 if(code==='REPOSITORY')return lang==='en'?'Leave repository blank or use owner/repo.':'仓库可留空；绑定远程仓库时请使用 owner/repo 格式。'
 return t
}
export function ProjectList({initial,lang,ports,restore}:{restore?:{projectId:string,version:string},initial:Project[],lang:Lang,ports:Actions}){
 const t=labels[lang],[rows,replace]=useState(initial),[id,open]=useState(restore?.projectId??''),[busy,lock]=useState(false),[error,set]=useState('')
 const p=rows.find(x=>x.projectId===id)
 async function create(data:FormData){
  const name=normalizeName(String(data.get('name'))),repository=String(data.get('repository')).trim()
  lock(true);set('')
  try{
   if(!name)throw Error('NAME_REQUIRED')
   if(rows.some(x=>normalizeName(x.name).toLowerCase()===name.toLowerCase()))throw Error('DUPLICATE_PROJECT')
   if(!repo(repository))throw Error('REPOSITORY')
   const r=await ports.create(name,repository)
   if(!r.projectId||r.name!==name||r.repository!==repository||rows.some(x=>x.projectId===r.projectId))throw Error()
   replace([...rows,r]);open(r.projectId)
  }catch(error){set(createError(error,t[15],lang))}finally{lock(false)}
 }
 if(p)return <><button onClick={()=>open('')}>{t[0]}</button>
 <VersionList restored={restore?.projectId===id?restore.version:undefined} key={id} p={p} ports={ports} lang={lang} replace={r=>replace(rows.map(x=>x===p?r:x))}/></>
 return <section><h2>{t[0]}</h2><table><thead><tr>{[t[5],t[20],t[22],t[26]].map(h=><th key={h}>{h}</th>)}</tr></thead>
 <tbody>{rows.map(r=><tr key={r.projectId}><td><button disabled={busy} onClick={()=>open(r.projectId)}>{r.name}</button></td>
 <td>{r.versions.length}</td><td>{r.live??'—'}</td><td>{r.repository}</td></tr>)}</tbody></table>
 <form onSubmit={e=>{e.preventDefault();void create(new FormData(e.currentTarget))}}>
 <label>{t[5]}<input name="name" required/></label><label>{lang==='en'?'Repository (optional, owner/repo)':'仓库（可选，owner/repo）'}<input placeholder="owner/repo" name="repository"/></label>
 <button disabled={busy}>{t[1]}</button></form><p role="status">{error}</p></section>
}
export function VersionList({p,lang,ports,replace,restored}:{restored?:string,p:Project,lang:Lang,ports:Actions,replace:(p:Project)=>void}){
 const t=labels[lang],[error,set]=useState(''),[busy,lock]=useState(false),[version,pick]=useState(p.versions.find(x=>x.versionId===restored)?.versionId??'')
 const id=p.projectId
 async function action(data?:FormData){
  lock(true);set('')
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
   pick('')
  }catch(err){set(err instanceof Error&&err.message==='VERSION'?(lang==='en'?'Version already exists or is invalid.':'版本已存在或格式无效。'):t[15])}finally{lock(false)}
 }
 const form=(e:React.FormEvent<HTMLFormElement>)=>{e.preventDefault();void action(new FormData(e.currentTarget))}
 return <fieldset disabled={busy}><legend>{p.name} · {t[22]} {p.live??t[23]}</legend>
 <button onClick={()=>ports.settings(id,version)}>{t[21]}</button>
 <form onSubmit={form}><input aria-label={t[26]} required name="repository" defaultValue={p.repository}/><button>{t[11]}</button></form>
 <table><tbody>{p.versions.map(v=><tr key={v.versionId}><td><label><input type="radio" name="selected" checked={version===v.versionId}
onChange={()=>pick(v.versionId)}/>{v.name}</label>{ports.record?<button type="button" onClick={()=>ports.record?.(p.projectId,v.versionId)}>{lang==='en'?'Version record':'版本记录'}</button>:null}</td><td>{v.goal||(!ports.completeGoal?null:<form onSubmit={form}>
 <input type="hidden" name="missingGoal" value={v.versionId}/><input name="goal" required aria-label={t[3]}/>
 <button>{lang==='en'?'Complete goal':'补填目标'}</button></form>)}{v.acceptance?<small>{lang==='en'?'Acceptance: ':'验收条件：'}{v.acceptance}</small>:null}</td><td>{v.phase}</td><td>{v.total===undefined?'—':v.done+' / '+v.total}</td><td>{v.released===undefined?'—':v.released?t[27]:t[23]}</td></tr>)}</tbody></table>
 <button disabled={!version} onClick={()=>action()}>{t[25]}</button>
 <form onSubmit={form}><label>{t[20]}<input name="version" required/></label><label>{t[3]}<input name="goal" required/></label>
 <label>{lang==='en'?'Acceptance criteria':'验收条件'}<input name="acceptance" required maxLength={4096}/></label>
 <button>{t[2]}</button></form><p role="status">{error}</p></fieldset>
}

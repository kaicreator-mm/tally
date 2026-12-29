import {useState} from 'react'
import {labels} from '../../../i18n/v220/W02/index.ts'
import type {Lang} from '../../../i18n/v220/W02/index.ts'
import {validateProjectInput,createErrorText} from './create.ts'
import type {CreateTarget,CreateActions} from './create.ts'
export type {CreateTarget,CreateActions} from './create.ts'

// Creating a project is its own page (#/project-new): the form checks the name against the projects
// the host shows, keeps the repository optional, and on success hands the identifier to the port
// that moves to the created project's version page.
export function ProjectCreateForm({projects,lang,ports}:{projects:readonly CreateTarget[],lang:Lang,ports:CreateActions}){
 const t=labels[lang],[busy,lock]=useState(false),[error,set]=useState('')
 async function create(data:FormData){
  lock(true);set('')
  try{
   const input=validateProjectInput(projects,String(data.get('name')),String(data.get('repository')).trim())
   const r=await ports.create(input.name,input.repository)
   if(!r.projectId||r.name!==input.name||r.repository!==input.repository||projects.some(x=>x.projectId===r.projectId))throw Error()
   ports.done(r.projectId)
  }catch(err){set(createErrorText(err,t[15],lang))}finally{lock(false)}
 }
 return <section className="project-create">
  <p><a href="#/projects">{lang==='en'?'Back to projects':'返回项目列表'}</a></p>
  <form onSubmit={e=>{e.preventDefault();void create(new FormData(e.currentTarget))}}>
   <label>{t[5]}<input name="name" required/></label>
   <label>{lang==='en'?'Repository (optional, owner/repo)':'仓库（可选，owner/repo）'}<input placeholder="owner/repo" name="repository" defaultValue={typeof location==='undefined'?'':new URLSearchParams(location.hash.split('?')[1]).get('repository')??''}/></label>
   <button disabled={busy}>{t[1]}</button>
  </form>
  <p role="status">{error}</p>
 </section>
}

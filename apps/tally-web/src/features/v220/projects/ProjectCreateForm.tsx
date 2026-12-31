import {Feedback} from '../shared/Feedback.tsx'
import {useId,useRef,useState} from 'react'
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
 const feedback=useId(),form=useRef<HTMLFormElement>(null)
 const [invalid,mark]=useState('')
 async function create(data:FormData){
  if(busy)return
  mark('')
  lock(true);set('')
  try{
   const input=validateProjectInput(projects,String(data.get('name')),String(data.get('repository')).trim())
   const r=await ports.create(input.name,input.repository)
   if(!r.projectId||r.name!==input.name||r.repository!==input.repository||projects.some(x=>x.projectId===r.projectId))throw Error()
   ports.done(r.projectId)
  }catch(err){
   const code=err instanceof Error?err.message:''
   const field=code==='REPOSITORY'?'repository':['NAME_REQUIRED','DUPLICATE_PROJECT','PROJECT_EXISTS'].includes(code)?'name':''
   mark(field);set(createErrorText(err,t[15],lang))
   if(field)requestAnimationFrame(()=>form.current?.querySelector<HTMLInputElement>('input[aria-invalid=true]')?.focus())
  }finally{lock(false)}
 }
 return <section className="project-create">
  <p><a href="#/projects">{lang==='en'?'Back to projects':'返回项目列表'}</a></p>
  <form ref={form} aria-busy={busy} onChange={()=>{mark('');set('')}} onSubmit={e=>{e.preventDefault();void create(new FormData(e.currentTarget))}}>
   <label>{t[5]}<input name="name" readOnly={busy} aria-invalid={invalid==="name"} aria-describedby={invalid==="name"?feedback:undefined} required/></label>
   <label>{lang==='en'?'Repository (optional, owner/repo)':'仓库（可选，owner/repo）'}<input readOnly={busy} aria-invalid={invalid==='repository'} aria-describedby={invalid==='repository'?feedback:undefined} placeholder="owner/repo" name="repository" defaultValue={typeof location==='undefined'?'':new URLSearchParams(location.hash.split('?')[1]).get('repository')??''}/></label>
   <button type="submit" disabled={busy}>{t[1]}</button>
  </form>
  <div id={feedback}><Feedback pending={busy?(lang==='en'?'Creating project…':'正在创建项目…'):''} problem={error}/></div>
 </section>
}

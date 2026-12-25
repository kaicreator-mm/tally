// AppShell: the page around the one main view. On top, the project with its version, then the sessions
// link and the account; on the left, the navigation in the order of the design; above the view, the
// breadcrumb. A page that needs a project or a version says so until one is selected; the actions of
// the scope are offered only where the host allowed them; what could not be read is named.
import {useEffect,useRef,useState,type ReactNode} from 'react'
import {NAVIGATION,contextOf,formatLocation} from '../index.ts'
import type {Context,Page,ReadEntry,Shell} from '../index.ts'
import {failureText,ShellContext,useShell,useShellState,useT} from './context.tsx'
import {SessionGuard} from './SessionGuard.tsx'
import type {Locale} from '../../i18n/v220/W01/index.ts'

// What renders for a page. The registry is wired by the integration task; until then a page says so.
export type Registry=Partial<Record<Page,(props:{shell:Shell})=>ReactNode>>

export function App({shell,locale='zh-CN',registry={}}:{shell:Shell,locale?:Locale,registry?:Registry}){
  return <ShellContext.Provider value={{shell,locale}}>
    <SessionGuard><AppShell registry={registry}/></SessionGuard>
  </ShellContext.Provider>
}

// The actions a page context offers, as the contract names them. They are enabled only where the host
// allowed them on the scope that is selected.
const ACTIONS:Record<Context,readonly string[]>={
  none:['createProject','savePreferences'],
  project:['bindProject','createVersion'],
  version:['draftGraph','freezeGraph','publishTask'],
}

export function AppShell({registry}:{registry:Registry}){
  const shell=useShell(),state=useShellState(),t=useT()
  const {page}=state.route
  const [menu,setMenu]=useState(false)
  const menuButton=useRef<HTMLButtonElement>(null)
  const navigation=useRef<HTMLElement>(null)
  // Arriving on a page puts the keyboard where the page begins; the narrow menu closes.
  useEffect(()=>{
    setMenu(false)
    document.getElementById('w01-main')?.focus({preventScroll:true})
  },[page])
  // The narrow menu opened: the keyboard is in it, on its first link. The navigation comes before the
  // menu button in the order of the page, so Tab from the button would have gone past it.
  useEffect(()=>{
    if(menu)navigation.current?.querySelector('a')?.focus()
  },[menu])
  const context=contextOf(page)??'none'
  const need=context!=='none'&&state.selection.projectId===null?'project'
    :context==='version'&&state.selection.versionId===null?'version':null
  const View=registry[page]
  let last:'workbench'|'engineering'|'resources'|null=null
  // A link of the shell names the page and what is selected, so that moving between pages keeps it.
  const scopeParams=state.selection.projectId!==null&&state.route.projectId===state.selection.projectId?{
    ...(state.route.repoId?{repoId:state.route.repoId}:{}),...(state.route.ref?{ref:state.route.ref}:{}),
  }:{}
  const to=(target:Page)=>formatLocation({page:target,...state.selection,...scopeParams})
  return <>
    <a className="w01-skip" href="#w01-main">{t('nav.skip')}</a>
    <div className="w01-shell">
      <aside id="w01-side" className={menu?'w01-side is-open':'w01-side'}
        onKeyDown={event=>{if(event.key==='Escape'){setMenu(false);menuButton.current?.focus()}}}>
        <div className="w01-side-top">
          <div className="w01-brand">{t('app.name')}</div>
          {/* On a narrow screen the open navigation covers the button that opened it; this closes it. */}
          <button type="button" className="w01-close" aria-controls="w01-side"
            onClick={()=>{setMenu(false);menuButton.current?.focus()}}>{t('nav.close')}</button>
        </div>
        {/* A link of the navigation closes the narrow menu, and the keyboard goes on where the page
            begins; for the page already open, nothing else would have taken it there. */}
        <nav ref={navigation} aria-label={t('nav.main')}
          onClick={()=>{setMenu(false);document.getElementById('w01-main')?.focus({preventScroll:true})}}>
          <ul className="w01-nav">
            {NAVIGATION.map(item=>{
              const heading=item.section!==last
              last=item.section
              return <li key={item.page}>
                {heading&&<div className="w01-nav-heading">{t('nav.section.'+item.section)}</div>}
                <a href={to(item.page)} aria-current={item.page===page?'page':undefined}>{t(item.label)}</a>
              </li>
            })}
          </ul>
        </nav>
      </aside>
      <div className="w01-body">
        <header className="w01-top">
          <button ref={menuButton} type="button" className="w01-menu" aria-expanded={menu} aria-controls="w01-side"
            onClick={()=>setMenu(!menu)}>{t('nav.menu')}</button>
          <ScopePicker/>
          <div className="w01-account">
            <a href={to('sessions')}>{t('nav.sessions')}</a>
            <a href={to('me')} aria-current={page==='me'?'page':undefined}>{t('session.me')}</a>
            <span className="w01-account-name">{state.session.phase==='signed-in'?state.session.session.name:''}</span>
            <button type="button" onClick={()=>{void shell.logout()}}>{t('session.signOut')}</button>
          </div>
        </header>
        <Breadcrumbs/>
        <main id="w01-main" className="w01-main" tabIndex={-1}>
          <h1>{t('nav.'+page)}</h1>
          {need==='project'?<Notice title={t('scope.needProject')} hint={t('scope.needProject.hint')} link="projects"/>
            :need==='version'?<Notice title={t('scope.needVersion')} hint={t('scope.needVersion.hint')}/>:null}
          {!View&&context!=='none'&&<Actions context={context}/>}
          <Reads/>
          {View?<View shell={shell}/>:<section className="w01-unregistered">
            <p>{t('page.unregistered')}</p>
            <p className="w01-hint">{t('page.unregistered.hint')}</p>
          </section>}
        </main>
      </div>
    </div>
  </>
}

function ScopePicker(){
  const shell=useShell(),state=useShellState(),t=useT()
  const {projectId,versionId}=state.selection
  const versions=projectId===null?[]:state.catalog.versions[projectId]??[]
  return <div className="w01-scope" role="group" aria-label={t('scope.label')}>
    <select aria-label={t('scope.project')} value={projectId??''} disabled={state.catalog.phase!=='ready'}
      onChange={event=>{void shell.selectProject(event.target.value===''?null:event.target.value)}}>
      <option value="">{state.catalog.phase==='ready'?t('scope.chooseProject'):t('common.loading')}</option>
      {state.catalog.projects.map(project=><option key={project.projectId} value={project.projectId}>{project.name}</option>)}
    </select>
    <span aria-hidden="true">›</span>
    <select aria-label={t('scope.version')} disabled={projectId===null} value={versionId??''}
      onChange={event=>{void shell.selectVersion(event.target.value===''?null:event.target.value)}}>
      <option value="">{projectId===null?t('scope.noProject'):state.catalog.loading?t('common.loading'):t('scope.chooseVersion')}</option>
      {/* A version is named by its canonical version; its identifier travels in the value and the location. */}
      {versions.map(version=><option key={version.versionId} value={version.versionId}>{version.canonicalVersion}</option>)}
    </select>
  </div>
}

function Breadcrumbs(){
  const state=useShellState(),t=useT()
  const {page}=state.route,{projectId,versionId}=state.selection
  const project=state.catalog.projects.find(item=>item.projectId===projectId)
  const version=versionId===null?undefined:(state.catalog.versions[projectId??'']??[]).find(item=>item.versionId===versionId)
  // A link of the shell names the page and what is selected, so that moving between pages keeps it.
  const scopeParams=projectId!==null&&state.route.projectId===projectId?{
    ...(state.route.repoId?{repoId:state.route.repoId}:{}),...(state.route.ref?{ref:state.route.ref}:{}),
  }:{}
  const to=(target:Page)=>formatLocation({page:target,...state.selection,...scopeParams})
  return <nav className="w01-crumbs" aria-label={t('nav.breadcrumb')}>
    <ol>
      <li><a href={to('workbench')}>{t('nav.workspace')}</a></li>
      {projectId!==null&&<li><a href={formatLocation({page:'projects',projectId,...scopeParams})}>{project?.name??projectId}</a></li>}
      {versionId!==null&&<li>{version?.canonicalVersion??versionId}</li>}
      <li aria-current="page">{t('nav.'+page)}</li>
    </ol>
  </nav>
}

function Notice({title,hint,link}:{title:string,hint:string,link?:'projects'}){
  const t=useT()
  return <section className="w01-notice" role="status">
    <p>{title}</p>
    <p className="w01-hint">{hint}</p>
    {link&&<a href={'#/'+link}>{t('scope.gotoProjects')}</a>}
  </section>
}

function Actions({context}:{context:Context}){
  const shell=useShell(),t=useT()
  return <section className="w01-actions" aria-label={t('actions.title')}>
    <h2>{t('actions.title')}</h2>
    {ACTIONS[context].map(action=>{
      const allowed=shell.allowed(action)
      return <button key={action} type="button" disabled={!allowed} title={allowed?undefined:t('actions.disabled')}>{action}</button>
    })}
  </section>
}

function Reads(){
  const shell=useShell(),state=useShellState(),t=useT()
  const says=(entry:ReadEntry):boolean=>{
    const partial=entry.value?.completeness.status==='partial'
    return entry.phase==='loading'||entry.phase==='failed'||partial
  }
  // A read is shown while it says something: that it is on its way, that it failed, or that it is only
  // partly there. One that is fully in says nothing, and puts up no card.
  const entries=Object.entries(state.reads).filter(([,entry])=>says(entry))
  if(entries.length===0)return null
  return <section className="w01-reads" aria-label={t('reads.title')}>
    {entries.map(([key,entry])=>{
      const partial=entry.value?.completeness.status==='partial'
      const retry=entry.phase==='failed'||partial
      return <div key={key} className="w01-read" data-key={key}>
        {entry.phase==='loading'&&<span className="w01-status" role="status">{t('common.loading')}</span>}
        {entry.failure&&<span className="w01-error" role="alert">{failureText(entry.failure,t)}</span>}
        {partial&&<span>{t('read.partial',{gaps:(entry.value?.completeness as {gaps:string[]}).gaps.join(', ')})}</span>}
        {retry&&<button type="button" onClick={()=>shell.retry()}>{t('common.retry')}</button>}
      </div>
    })}
  </section>
}

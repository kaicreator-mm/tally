// RoutePort: where the shell is and how it moves. A location is read into a page and its selection and
// written back on navigation; what renders for a page is a registry wired elsewhere. Each page says
// what it needs selected before it can show anything.
import {appendScopeParams,parseContinuityHashScope} from '../features/v220/continuity/client.ts'

export const PAGES=['architecture','components','implementation','me','operations','project-new','project-resume','project-import','handoff','exchange','projects','requirements','sessions',
  'settings','testing','workbench'] as const
export type Page=typeof PAGES[number]
export type Route={page:Page,projectId?:string,versionId?:string,taskId?:string,component?:string,release?:string,repoId?:string,ref?:string}
export type Context='none'|'project'|'version'
export type Section='workbench'|'engineering'|'resources'
export type NavItem={section:Section,page:Page,label:string}

// The left navigation, top to bottom, in the groups of the design.
export const NAVIGATION:readonly NavItem[]=[
  {section:'workbench',page:'workbench',label:'nav.workbench'},
  {section:'workbench',page:'projects',label:'nav.projects'},
  {section:'engineering',page:'requirements',label:'nav.requirements'},
  {section:'engineering',page:'architecture',label:'nav.architecture'},
  {section:'engineering',page:'implementation',label:'nav.implementation'},
  {section:'engineering',page:'testing',label:'nav.testing'},
  {section:'engineering',page:'operations',label:'nav.operations'},
  {section:'resources',page:'components',label:'nav.components'},
  {section:'resources',page:'settings',label:'nav.settings'},
]

// The five workflows take the version the subject chose; the components belong to a project.
export function contextOf(page:string):Context|null{
  if(page==='requirements'||page==='architecture'||page==='implementation'||page==='testing'||page==='operations')
    return 'version'
  if(page==='components')return 'project'
  return (PAGES as readonly string[]).includes(page)?'none':null
}

const SEGMENT=/^[a-z][a-z0-9-]{0,39}$/
// An identifier as the contract judges one: not blank, no control character, and never a route.
const opaque=(value:string):boolean=>value.trim()!==''&&!value.includes('/')&&!/[\x00-\x1f\x7f]/.test(value)&&value.length<=200

export function parseLocation(hash:string):Route{
  const [path='',query='']=(hash??'').replace(/^#\/?/,'').split('?')
  const [first='',second]=path.split('/')
  if((second!==undefined&&second!=='')||!SEGMENT.test(first))return {page:'workbench'}
  const known=(PAGES as readonly string[]).includes(first)
  const route:Route={page:known?first as Page:'workbench'}
  // An unknown page is the workbench, without whatever the location named.
  if(!known)return route
  for(const pair of query.split('&')){
    const at=pair.indexOf('=')
    if(at<1)continue
    let value:string
    try{value=decodeURIComponent(pair.slice(at+1))}catch{continue}
    if(!opaque(value))continue
    const key=pair.slice(0,at)
    if(key==='projectId'&&route.projectId===undefined)route.projectId=value
    else if(route.page==='components'&&key==='component'&&!route.component)route.component=value
    else if(route.page==='components'&&key==='release'&&!route.release)route.release=value
    else if(key==='taskId'&&route.taskId===undefined)route.taskId=value
    else if(key==='versionId'&&route.versionId===undefined)route.versionId=value
  }
  if(!route.projectId||!route.versionId||contextOf(route.page)!=='version')delete route.taskId
  if(!route.projectId||!route.versionId)delete route.component
  if(!route.component)delete route.release
  // Continuity scope params follow parseContinuityHashScope rules (ref may contain '/', unlike opaque ids).
  const contScope=parseContinuityHashScope(hash??'')
  if(contScope.repoId)route.repoId=contScope.repoId
  if(contScope.ref)route.ref=contScope.ref
  return route
}

// What a link names: a page, and what is selected of a project and a version; null names nothing.
export type Location={page:string,projectId?:string|null,versionId?:string|null,taskId?:string,component?:string,release?:string,repoId?:string,ref?:string}

export function formatLocation(route:Location):string{
  const page=(PAGES as readonly string[]).includes(route.page)?route.page:'workbench'
  const query:string[]=[]
  if(typeof route.projectId==='string'&&opaque(route.projectId))query.push('projectId='+encodeURIComponent(route.projectId))
  if(typeof route.versionId==='string'&&opaque(route.versionId))query.push('versionId='+encodeURIComponent(route.versionId))
  if(query.length===2&&contextOf(page)==='version'&&route.taskId&&opaque(route.taskId))query.push('taskId='+encodeURIComponent(route.taskId))
  if(query.length===2&&page==='components'&&route.component&&opaque(route.component)){
    query.push('component='+encodeURIComponent(route.component))
    if(route.release&&opaque(route.release))query.push('release='+encodeURIComponent(route.release))
  }
  const base='#/'+page+(query.length?'?'+query.join('&'):'')
  return appendScopeParams(base,{
    ...(route.repoId?{repoId:route.repoId}:{}),
    ...(route.ref?{ref:route.ref}:{}),
  })
}

export type RoutePort={
  current():Route
  open(route:Route):void
  subscribe(listener:(route:Route)=>void):()=>void
}
export type HashSource={
  getHash():string
  setHash(hash:string):void
  addEventListener(type:'hashchange',listener:()=>void):void
  removeEventListener(type:'hashchange',listener:()=>void):void
}

// The port over the fragment of the page: a link is a location, and a location changed outside the
// shell reaches it the same way as one it wrote itself. A fragment that is not a route, such as the
// main view the skip link names, is no location: the shell stays where it is.
export function createHashRoutePort(source:HashSource):RoutePort{
  const listeners=new Set<(route:Route)=>void>()
  let current:Route=parseLocation(source.getHash())
  const announce=()=>{
    if(!source.getHash().startsWith('#/'))return
    current=parseLocation(source.getHash())
    for(const listener of [...listeners])listener(current)
  }
  source.addEventListener('hashchange',announce)
  return {
    current:()=>current,
    open(route:Route){
      source.setHash(formatLocation(route))
      announce()
    },
    subscribe(listener){
      listeners.add(listener)
      return ()=>{listeners.delete(listener)}
    },
  }
}

export const sameRoute=(a:Route,b:Route):boolean=>a.page===b.page&&a.projectId===b.projectId&&a.versionId===b.versionId&&a.taskId===b.taskId&&a.component===b.component&&a.release===b.release&&a.repoId===b.repoId&&a.ref===b.ref

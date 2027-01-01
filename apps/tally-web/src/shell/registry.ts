import {Engineering} from '../features/v220/engineering/index.tsx'
import {followOutput} from '../features/v220/engineering/follow.ts'
import {HandoffChat} from '../features/v220/conversations/HandoffChat.tsx'
import {TaskHandoff} from '../features/v220/task-detail/TaskHandoff.tsx'
import {ElementFinder} from '../features/v220/components/ElementFinder.tsx'
import {rememberLocale,detectLocale} from '../i18n/index.ts'
import type {Registry,Shell,Http,Locale} from './views/index.tsx'
import {PAGES,formatLocation} from './route-port.ts'
import {Workbench} from '../features/v220/workbench/Workbench.tsx'
import {loadTasks,initial as initialTaskQuery} from '../features/v220/workbench/index.ts'
import {MePage} from '../features/v220/account/Me.tsx'
import {ProjectList} from '../features/v220/projects/index.tsx'
import {ProjectCreateForm} from '../features/v220/projects/ProjectCreateForm.tsx'
import type {Project} from '../features/v220/projects/index.tsx'
import {Settings} from '../features/v220/settings/Settings.tsx'
import type {Ports} from '../features/v220/settings/Settings.tsx'
import {ConversationPage,HistorySearch} from '../features/v220/conversations/ConversationPage.tsx'
import type {Thread} from '../features/v220/conversations/index.ts'
import {TaskPage} from '../features/v220/task-detail/TaskPage.tsx'
import {StageView} from '../features/v220/tasks/StageView.tsx'
import {SkipReviewForm,SkipStageView} from '../features/v220/tasks/SkipView.tsx'
import {skipScopeMatches} from '../features/v220/tasks/skip.ts'
import type {SkipStageModel} from '../features/v220/tasks/skip.ts'
import {Catalog} from '../features/v220/components/Catalog.tsx'
import {Editor} from '../features/v220/editor/Editor.tsx'
import {SpecViewer} from '../features/v220/specifications/SpecViewer.tsx'
import {TestEvidence} from '../features/v220/quality/TestEvidence.tsx'
import {Governance} from '../features/v220/governance/index.tsx'
import {Runtime,ReleaseGate} from '../features/v220/delivery/index.tsx'
import {validateFollowUp} from '../features/v220/delivery/model.ts'
import {VersionRecord} from '../features/v220/versions/index.tsx'
import type {VersionRecordData} from '../features/v220/versions/index.tsx'
import {parseTaskKey} from '../../../../packages/tally-contracts/src/index.ts'
import type {TaskKey} from '../../../../packages/tally-contracts/src/index.ts'
import {ContinuityResume} from '../features/v220/continuity/Resume.tsx'
import type {ResumeProjectOption} from '../features/v220/continuity/Resume.tsx'
import {ContinuityImport} from '../features/v220/continuity/Import.tsx'
import {RequirementContext} from '../features/v220/continuity/RequirementContext.tsx'
import {ExchangeChatEntry,ExchangeWorkspacePanel} from '../features/v220/continuity/ExchangeWorkspace.tsx'
import type {ImportProject} from '../features/v220/projects/import.ts'
import {parseContinuityHashScope,appendScopeParams,createContinuityClient} from '../features/v220/continuity/client.ts'
import {isSafeTargetHref} from '../../../../packages/tally-engineering-business/src/continuity/intent.ts'

type Chat=Parameters<typeof ConversationPage>[0]['initial']
type Task=Parameters<typeof TaskPage>[0]
type Stage=Parameters<typeof StageView>[0]
type StageGraph=Pick<Stage,'graph'|'status'|'reviewed'|'gaps'|'diff'>&{digest:string,kind?:'graph',engineering?:{candidate:string,hasVerifier:boolean,reviewer:string|null}}
type Row=Parameters<Task['open']>[0]
type Version={canonicalVersion:string,versionId:string}
type Detail={version:string,content:string,acceptance?:string|null}
type Local={kind:'local-only',name:string,page:string,projectId:string,versionId?:string,version?:string,goal?:string,
 access:string,repository:string|null,reason:string,rounds?:number,messages?:number,checkpoint?:number,lockRevision?:number|null}
const isLocal=(x:unknown):x is Local=>!!x&&typeof x==='object'&&'kind' in x&&x.kind==='local-only'
const scopeChangeHash=(page:'project-resume',projectId:string,versionId:string,opts:readonly ResumeProjectOption[],currentHash:string):string=>{
 const live=parseContinuityHashScope(currentHash)
 let currentPid:string|null=null
 try{currentPid=new URLSearchParams(currentHash.split('?')[1]??'').get('projectId')}catch{currentPid=null}
 const sameProject=projectId!==''&&projectId===(currentPid??'')
 const targetRepo=opts.find(x=>x.projectId===projectId)?.binding?.repoId
 return appendScopeParams(formatLocation({page,...(projectId?{projectId}:{}),...(versionId?{versionId}:{})}),{
  ...(targetRepo?{repoId:targetRepo}:sameProject&&live.repoId?{repoId:live.repoId}:{}),
  ...(sameProject&&live.ref?{ref:live.ref}:{}),
 })
}
type Preferences={language:Locale|null,background:'light'|'dark'|'system',agentConcurrency:number}
// Old hosts and rows predate agentConcurrency: normalize to the bounded default instead of failing.
function normalizePreferences(value:unknown):Preferences{
 const x=value&&typeof value==='object'?value as Partial<Record<keyof Preferences,unknown>>:{}
 const language=x.language==='zh-CN'||x.language==='en'?x.language:null
 const background=x.background==='light'||x.background==='dark'||x.background==='system'?x.background:'system'
 const agentConcurrency=typeof x.agentConcurrency==='number'&&Number.isSafeInteger(x.agentConcurrency)&&
  x.agentConcurrency>=1&&x.agentConcurrency<=6?x.agentConcurrency:3
 return {language,background,agentConcurrency}
}
type Header={name:string,projectId:string,access?:string,binding?:{repoId:string}|null}
type Node=import('react').ReactNode
const enc=encodeURIComponent
const query=(values:object)=>'?'+new URLSearchParams(Object.entries(values).map(([k,v])=>[k,String(v)])).toString()

export function registerPages(http:Http,React:typeof import('react'),locale:Locale):Registry{
 document.documentElement.lang=locale
 const h=React.createElement
 const zh=locale!=='en',lang=zh?'zh':'en',language=zh?'zh-CN' as const:'en' as const
 const message=(a:string,b:string)=>zh?a:b
 function Resource({load,deps=[]}:{load:()=>Promise<Node>,deps?:readonly unknown[]}){
  const [view,set]=React.useState<{body:Node}|null>(null),[count,retry]=React.useState(0)
  React.useEffect(()=>{
   let live=true
   load().then(body=>{if(live)set({body})},()=>{
    if(live)set({body:h('p',{role:'alert'},message('当前数据源不可用或无权限。','Source unavailable or access denied.'),
     h('button',{onClick:()=>{set(null);retry(x=>x+1)}},message('重试','Retry')))})
   })
   return ()=>{live=false}
  },[count,...deps])
  return view?view.body:h('p',{role:'status'},message('加载中…','Loading…'))
 }
 function applyPreference(pref:Preferences){
  const root=document.documentElement
  root.style.colorScheme=pref.background==='system'?'light dark':pref.background
  root.dataset.background=pref.background
  if(pref.language&&pref.language!==locale){
   rememberLocale(window.localStorage,pref.language)
   if(detectLocale({storage:window.localStorage})===pref.language)location.reload()
  }
 }
 const caches=new WeakMap<object,{files:Parameters<typeof Editor>[0]['drafts'],messages:NonNullable<Parameters<typeof ConversationPage>[0]['drafts']>,project?:{projectId:string,version:string}}>()
 function Root({shell}:{shell:Shell}){
  const s=shell.getState()
  const session=s.session.phase==='signed-in'?s.session.session.sessionId:null
  const [pref,set]=React.useState<Preferences|null>(null)
  React.useEffect(()=>{
   let live=true
   if(session)http.read('/account/preferences').then(r=>{
    const current=shell.getState().session
    if(!live||current.phase!=='signed-in'||current.session.sessionId!==session)return
    if(!r.ok){shell.sessionFailure?.(r.failure);return}
    const value=normalizePreferences(r.value)
    applyPreference(value)
    set(value)
   }).catch(()=>{})
   return ()=>{live=false;delete document.documentElement.dataset.background;document.documentElement.style.colorScheme=''}
  },[session])
  if(s.session.phase!=='signed-in')return null
  return h(Screen,{shell,pref,set,key:JSON.stringify([s.session.session.sessionId,s.selection,s.route.page,s.catalog.phase,s.catalog.projects])})
 }
 function Screen({shell,pref,set}:{shell:Shell,pref:Preferences|null,set:(x:Preferences)=>void}){
  const s=shell.getState(),page=s.route.page
  const [mode,change]=React.useState(''),[error,fail]=React.useState(false),[seq,refresh]=React.useState(0)
  const requested=React.useRef<Pick<Chat,'id'|'subject'|'projectId'|'versionId'|'phase'|'taskId'>|null>(null)
  const handoffRef=React.useRef('')
  const recordReturn=React.useRef('')
  const [hash,setHash]=React.useState(()=>location.hash)
  React.useEffect(()=>{const read=()=>setHash(location.hash);window.addEventListener('hashchange',read);return ()=>window.removeEventListener('hashchange',read)},[])
  const httpSessionKey=s.session.phase==='signed-in'?s.session.session.sessionId+'|'+s.session.session.csrfToken:''
  const shellHttp=React.useMemo(()=>({
   read:async(path:string)=>{
    const r=await http.read(path),active=shell.getState().session
    if(active.phase!=='signed-in'||httpSessionKey!==active.session.sessionId+'|'+active.session.csrfToken)throw Error('SESSION')
    if(!r.ok)shell.sessionFailure?.(r.failure)
    return r
   },
   write:async(path:string,body?:unknown,csrf?:string,method?:'POST'|'DELETE')=>{
    const r=await http.write(path,body,csrf??(httpSessionKey?httpSessionKey.split('|').slice(1).join('|'):undefined),method)
    const active=shell.getState().session
    if(active.phase!=='signed-in'||httpSessionKey!==active.session.sessionId+'|'+active.session.csrfToken)throw Error('SESSION')
    if(!r.ok)shell.sessionFailure?.(r.failure)
    return r
   },
  }),[http,shell,httpSessionKey])
  if(s.session.phase!=='signed-in')return null
  const login=s.session.session
  if(!caches.has(login))caches.set(login,{files:new Map(),messages:new Map()})
  const cache=caches.get(login)!,drafts=cache.files
  function checked<T extends Awaited<ReturnType<Http['read']>>>(result:T){
   const active=shell.getState().session
   if(active.phase!=='signed-in'||active.session!==login)throw Error('SESSION')
   if(!result.ok)shell.sessionFailure?.(result.failure)
   return result
  }
  const {accountId:subject,csrfToken}=s.session.session,{projectId:p,versionId:v}=s.selection
  const scope={projectId:p??'',versionId:v??''},phase={...scope,phase:page}
  async function request<T>(path:string,body?:unknown):Promise<T>{
   const state=shell.getState()
   if(state.session.phase!=='signed-in'||state.session.session.csrfToken!==csrfToken)throw Error('SESSION')
   const result=checked(body===undefined?await http.read('/'+path):await http.write('/'+path,body,csrfToken))
   if(!result.ok)throw Error(result.failure.code)
   if(result.value&&typeof result.value==='object'&&'items' in result.value&&Object.keys(result.value).length===1)return result.value.items as T
   return result.value as T
  }
  const btn=(title:string,click:()=>void)=>h('button',{type:'button',onClick:click},title)
  const go=(name:string)=>{fail(false);change(name);refresh(x=>x+1)}
  const openHref=(href:string)=>{
   if(!isSafeTargetHref(href)||!href.startsWith('#/'))return
   go('')
   if(location.hash===href)refresh(x=>x+1)
   else location.hash=href
  }
  const load=(fn:()=>Promise<Node>,deps:readonly unknown[]=[])=>h(Resource,{key:JSON.stringify([mode,seq,hash]),load:fn,deps})
  const open=(kind:string,id:string)=>go(kind+'/'+id)
  const back=btn(message('返回','Back'),()=>{const target=mode.startsWith('record/')?recordReturn.current:'';if(mode.startsWith('record/'))recordReturn.current='';go(target)})
  const openChat=(key?:TaskKey)=>{
   const target=key?{kind:'TASK',key}:{kind:'DAG',...phase}
   request<Chat>('threads',target).then(x=>{
    if(!x.id||x.subject!==subject||x.projectId!==p||x.versionId!==v||x.phase!==page||x.taskId!==(key?.taskId??''))throw Error('THREAD')
    requested.current=x
    open('chat',x.id)
   }).catch(()=>fail(true))
  }
  const head=(...children:Node[])=>h('section',null,mode?back:null,error?h('p',{role:'alert'},message('操作未确认，请重新核对。','Operation unconfirmed.')):null,...children)
  const ports:Ports={probe:c=>request('check',c),save:c=>request('settings',c),
   preferences:pref===null?undefined:async(language,background,agentConcurrency)=>{
    const result=normalizePreferences(await request<Preferences>('account/preferences',{language,background,agentConcurrency}))
    set(result);applyPreference(result)
   },
   rotate:(old,next)=>request('account/password',{old,next}),
   bindRepository:async repository=>{
    if(!p)throw Error('PROJECT')
    const result=await request<{bound?:unknown}>('settings',{projectId:p,action:'bind',repository})
    if(result?.bound!==true)throw Error('UNBOUND')
   },
   expired:()=>location.reload(),back:()=>history.back(),reload:()=>go(mode)}
  const local=(x:Local)=>{
   if(x.projectId!==p||x.versionId&&x.versionId!==v)throw Error('SCOPE')
   const reasons:Record<string,string>={
    NO_PLANNER:message('未连接规划服务。可在流程会话中保存摘要，暂不能生成或执行任务。','Planner not connected. Stage chat saves notes without creating or running tasks.'),
    NO_DESIGN_SOURCE:message('未连接设计文档库。以下是当前版本目标。','Design source not connected. The version goal appears below.'),
    NO_RUNTIME_SOURCE:message('未连接运行环境，无法核实健康状态或发起切换。','Runtime not connected. Health is unknown and switching is disabled.'),
    NO_EVIDENCE_SOURCE:message('未连接测试证据源，无法判定验收结果。','Test evidence unavailable. Acceptance is undecided.'),
    NO_SETTINGS_PROVIDER:message('未连接项目配置服务。账户偏好可单独保存。','Project configuration is unavailable. Account preferences can still be saved.'),
    NO_CATALOG:message('未连接组件目录，无法修改锁定版本。','Component catalog not connected. Pins cannot be changed.')
   }
   return h('section',{style:{overflowWrap:'anywhere'}},h('h3',null,[x.name,x.version].filter(Boolean).join(' · ')),
    h('p',null,reasons[x.reason]),x.goal?h('p',null,message('版本目标 · ','Version goal · '),x.goal):null,
    x.rounds!==undefined?h('p',null,message('会话摘要 ','Summaries '),x.rounds,message(' · 已整理消息 ',' · Messages summarized '),x.checkpoint,' / ',x.messages):null,
    x.lockRevision!=null?h('p',null,message('锁定修订 ','Lock revision '),x.lockRevision):null,
    x.page==='settings'?h('p',null,x.repository??message('仓库待绑定','Repository unbound'),' · ',x.access):null,
    btn(message('刷新','Refresh'),()=>go(mode)))
  }
  const project=async(x:Header):Promise<Project>=>{
   const base='projects/'+enc(x.projectId)+'/versions'
   const [versions,meta]=await Promise.all([request<{data:Version[]}>(base),request<Detail[]>('project-detail'+query({projectId:x.projectId}))])
   const record=(id:string)=>meta.find(r=>r.version===id)
   const read=(id:string)=>record(id)?.content??''
   return {projectId:x.projectId,name:x.name,repository:x.binding?.repoId??read(''),live:null,
    versions:versions.data.map(a=>({versionId:a.versionId,name:a.canonicalVersion,goal:read(a.versionId),
     acceptance:record(a.versionId)?.acceptance??undefined,phase:'—'}))}
  }
  const headers=async()=> (await request<{data:Header[]}>('projects')).data
  const get=async(id:string)=>{const x=(await headers()).find(x=>x.projectId===id);if(!x)throw Error('PROJECT');return project(x)}
  // Creating a project: the name goes through the same NFKC dedup and optional repository as before;
  // the repository, when given, is registered for the new project alone.
  const createProject=async(name:string,repository:string,commandId?:string):Promise<Project>=>{
   if(repository.length>4096)throw Error('REPOSITORY')
   const projectId=await command('projects','createProject',null,{name},0,commandId)
   if(repository.trim())await request('project-detail',{projectId,content:repository})
   return get(projectId)
  }
  const command=async(path:string,action:string,id:string|null,payload:object,expectedRevision=0,commandId:string=crypto.randomUUID())=>{
   const scope=id?{kind:'PROJECT',projectId:id,versionId:null}:{kind:'GLOBAL'}
   return (await request<{evidenceRefs:string[]}>(path,{schemaVersion:1,action,payload,scope,expectedRevision,commandId})).evidenceRefs[0]
  }
  if(mode.startsWith('record/')){
   const parts=mode.slice(7).split('/')
   const [recordProject,recordVersion]=parts
   if(parts.length!==2||!recordProject||!recordVersion)return head(h('p',{role:'alert'},message('版本记录范围无效','Invalid version record scope')))
   return head(load(async()=>{
    const data=await request<VersionRecordData>('version-record'+query({projectId:recordProject,versionId:recordVersion}))
    if(data.projectId!==recordProject||data.versionId!==recordVersion)throw Error('SCOPE')
    return h(VersionRecord,{key:JSON.stringify([recordProject,recordVersion]),data,lang:language==='en'?'en':'zh'})
   }))
  }
  if(page==='project-new'){
   return load(async()=>{
    const list=await headers()
    return h(ProjectCreateForm,{projects:list.map(x=>({projectId:x.projectId,name:x.name})),lang:language,ports:{
     create:createProject,
     done:projectId=>{cache.project={projectId,version:''};location.hash=formatLocation({page:'projects',projectId})},
    }})
   })
  }
  if(page==='project-import'){
   return load(async()=>{
    const list=await headers(),initial=await Promise.all(list.map(project))
    const rootRefOf=(b:unknown):string=>b&&typeof b==='object'&&'rootRef' in b&&typeof (b as {rootRef:unknown}).rootRef==='string'?(b as {rootRef:string}).rootRef:''
    const importProjects:ImportProject[]=list.map((hd,i)=>({projectId:hd.projectId,name:hd.name,
     repository:hd.binding?String(hd.binding.repoId):(initial[i]?.repository??''),
     versions:(initial[i]?.versions??[]).map(v=>({versionId:v.versionId,name:v.name})),
     binding:hd.binding?{repoId:String(hd.binding.repoId),rootRef:rootRefOf(hd.binding)}:null}))
    const contScope=parseContinuityHashScope(hash)
    const cc=createContinuityClient({http:shellHttp,csrfToken})
    return h(ContinuityImport,{projects:importProjects,lang:language,
     initialSelection:{...(p?{projectId:p}:{}),...(v?{versionId:v}:{}),...(contScope.repoId?{repoId:contScope.repoId}:{}),...(contScope.ref?{ref:contScope.ref}:{})},
     ports:{
      preview:async sel=>request('continuity/inventory',{projectId:sel.projectId,versionId:sel.versionId,repoId:sel.repoId,ref:sel.ref,...(sel.rootRef?{rootRef:sel.rootRef}:{})}),
      candidates:{
       preview:input=>cc.preview(input),
       getPreview:input=>cc.getPreview!(input),
       apply:input=>cc.apply(input),
      },
      bind:async input=>{
       if(!input.rootRef)throw Error('ROOT_REF')
       const rows=(await request<{data:{projectId:string,revision:number}[]}>('projects')).data
       const row=rows.find(x=>x.projectId===input.projectId)
       if(!row)throw Error('PROJECT')
       await command('projects/'+enc(input.projectId)+'/bindings','bindProject',input.projectId,{repoId:input.repoId,rootRef:input.rootRef,executor:'local-codex',environment:'local'},row.revision)
       return {projectId:input.projectId,repository:input.repoId}
      },
      done:(projectId:string,versionId:string,scope?:{repoId?:string,ref?:string})=>{
       location.hash=appendScopeParams(formatLocation({page:'project-resume',projectId,versionId}),{...(scope?.repoId?{repoId:scope.repoId}:{}),...(scope?.ref?{ref:scope.ref}:{})})
      },
     }})
   })
  }
  if(page==='projects'||page==='project-resume'){
   return load(async()=>{
    const list=await headers(),initial=await Promise.all(list.map(project))
    const resumeProjects:ResumeProjectOption[]=list.map((hd,i)=>({projectId:hd.projectId,name:hd.name,repository:initial[i]?.repository??'',
     binding:hd.binding?{repoId:String(hd.binding.repoId)}:null,
     versions:(initial[i]?.versions??[]).map(v=>({versionId:v.versionId,name:v.name}))}))
    const contScope=parseContinuityHashScope(hash)
    if(page==='project-resume')return h(ContinuityResume,{scope:{...(p?{projectId:p}:{}),...(v?{versionId:v}:{}),...(contScope.repoId?{repoId:contScope.repoId}:{}),...(contScope.ref?{ref:contScope.ref}:{})},projects:resumeProjects,subject,lang,http:shellHttp,csrfToken,
     autoLoad:Boolean(p),showActions:true,compact:true,draftStore:cache.messages,onOpenTarget:openHref,
     onScopeChange:(projectId:string,versionId:string)=>{location.hash=scopeChangeHash('project-resume',projectId,versionId,resumeProjects,location.hash)}})
    return h(ProjectList,{initial,restore:cache.project,lang:language,ports:{
     completeGoal:async(id,versionId,goal)=>{
      await request('project-detail',{projectId:id,versionId,content:goal})
      return get(id)
     },
     addVersion:async(id,canonicalVersion,goal,acceptance)=>{
      if(!goal.trim()||goal.length>4096)throw Error('GOAL')
      if(typeof acceptance!=='string'||!acceptance.trim()||acceptance.length>4096)throw Error('ACCEPTANCE')
      const record=(await request<{data:{projectId:string,revision:number}[]}>('projects')).data.find(x=>x.projectId===id)
      if(!record)throw Error('PROJECT')
      const versionId=await command('projects/'+enc(id)+'/versions','createVersion',id,{canonicalVersion},record.revision)
      try{await request('project-detail',{projectId:id,versionId,content:goal,acceptance})}
      catch{
       const row=await get(id)
       if(!row.versions.some(x=>x.versionId===versionId))throw Error('VERSION')
       return row
      }
      return get(id)
     },
     bind:async(projectId,repository)=>{
      const existing=await get(projectId)
      if(!existing.repository){
       await request('project-detail',{projectId,content:repository})
       return get(projectId)
      }
      await request('settings',{projectId,action:'bind',repository})
      const row=(await headers()).find(x=>x.projectId===projectId)
      if(row?.binding?.repoId!==repository)throw Error('UNBOUND')
      return project(row)
     },
     settings:(projectId,version)=>{cache.project={projectId,version};location.hash=formatLocation({page:'settings',projectId,...(version?{versionId:version}:{})})},
     record:(projectId,versionId)=>{cache.project={projectId,version:''};recordReturn.current='';go('record/'+projectId+'/'+versionId)},
     select:async(projectId,versionId)=>{
      if(!(await get(projectId)).versions.some(x=>x.versionId===versionId))throw Error('VERSION')
      return {projectId,versionId}
     },
     confirmed:(projectId,versionId)=>{location.hash=formatLocation({page:'requirements',projectId,versionId});location.reload()}
    }})
   })
  }
  const board=(stage?:string)=>load(async()=>{
   const projects=await Promise.all((await headers()).map(async x=>({...x,versions:(await request<{data:Version[]}>('projects/'+enc(x.projectId)+'/versions')).data})))
   return h(Workbench,{subject,projects,http:{...http,read:async path=>checked(await http.read(path))},
    timeZone:Intl.DateTimeFormat().resolvedOptions().timeZone,locale:language,stage,projectId:p??'',versionId:v??'',
    onScope:(projectId,versionId)=>openHref(formatLocation({page,projectId,versionId})),
    onNew:()=>openChat(),branchScope:parseContinuityHashScope(hash)})
  })
  if(page==='workbench')return board()
  if(page==='handoff'&&!mode)return load(async()=>{
   const projects=await Promise.all((await headers()).map(async x=>({...x,versions:(await request<{data:Version[]}>('projects/'+enc(x.projectId)+'/versions')).data})))
   return h(HandoffChat,{projects,...scope,en:language==='en',submit:b=>request('handoff/dialog',b),
    resume:async(key,ref)=>{
     const thread=await request<Chat>('threads',{kind:'TASK',key})
     if(thread.subject!==subject||thread.projectId!==key.projectId||thread.versionId!==key.versionId||
       thread.phase!==key.phase||thread.taskId!==key.taskId)throw Error('THREAD')
     requested.current=thread
     handoffRef.current=ref
     open('chat',thread.id)
    }})
  })
  if(page==='exchange'){
   if(!p||!v)return h('p',null,message('选择项目和版本后查看交接材料。','Choose a project and version to open handoff materials.'))
   const props={key:hash,scope:{subject,...scope,...parseContinuityHashScope(hash)},lang:language}
   return new URLSearchParams(hash.split('?')[1]??'').get('view')==='chat'
    ?h(ExchangeChatEntry,props):h(ExchangeWorkspacePanel,{...props,entryPoint:'workbench'})
  }
  if(page==='settings'){
   const background=pref?.background??'system',agentConcurrency=pref?.agentConcurrency??3
   return head(load(async()=>{
    const [profiles,cli]=await Promise.all([
     request<Parameters<typeof Settings>[0]['profiles']>('shared/services').catch(()=>null),
     request<unknown>('cli-status').catch(()=>null)])
    const shared:Ports={...ports,probe:c=>request('shared/check',c),save:c=>request('shared/services',c),
     instances:()=>request('agent-instances'),repositories:()=>request('shared/repositories')}
    return h(Settings,{driveProjects:s.catalog.projects,projectId:p??'',shared:true,subject,lang:language,ports:shared,profiles:profiles??[],background,agentConcurrency,
     accountName:login.name,...(profiles===null?{localOnly:true}:{}),...(cli===null?{cliFailed:true}:{cli})})
   },[pref]))
  }
  if(mode.startsWith('chat/'))return head(load(async()=>{
   const initial=await request<Chat>('threads/'+enc(mode.slice(5)))
   const expected=requested.current
   if(!expected||initial.id!==mode.slice(5)||initial.subject!==subject||
     (['id','subject','projectId','versionId','phase','taskId'] as const).some(k=>initial[k]!==expected[k]))throw Error('THREAD')
   let candidateVersions=(s.catalog.versions[initial.projectId]??[]).map(x=>x.versionId)
   if(!candidateVersions.length)candidateVersions=await request<{data:Version[]}>('projects/'+enc(initial.projectId)+'/versions').then(r=>r.data.map(x=>x.versionId)).catch(()=>[] as string[])
   let last=initial.last
   const chatContScope=page==='handoff'?{ref:handoffRef.current}:parseContinuityHashScope(hash)
   const chatScope={projectId:initial.projectId,versionId:initial.versionId,
    ...(chatContScope.repoId?{repoId:chatContScope.repoId}:{}),...(chatContScope.ref?{ref:chatContScope.ref}:{})}
   return h('div',{className:'c08-chat-view'},h(ConversationPage,{initial,drafts:cache.messages,lang,continuityHttp:shellHttp,continuityCsrf:csrfToken,candidateVersions,onOpenTarget:openHref,scope:chatScope,ports:{append:async(id,revision,message)=>{
     const next=await request<Chat>('threads/'+enc(id)+'/messages',{revision,after:last,message})
     if((['id','subject','projectId','versionId','phase','taskId'] as const).some(k=>next[k]!==expected[k])||next.revision<=revision||next.last<=last)throw Error('THREAD')
     last=next.last
     return next
    },
    finish:(id,body)=>request('threads/'+enc(id)+'/complete',body)}}),
    h('a',{href:formatLocation({page:'project-resume',...chatScope})},message('项目接续','Project continuity')),
    h('a',{href:formatLocation({page:'exchange',...chatScope})+'&view=chat'},message('交接材料','Handoff materials')))
  }))
  if(page==='me')return load(async()=>{
   type PreferencesResult=Parameters<typeof MePage>[0]['preferences']
   type TaskRow=Parameters<typeof MePage>[0]['tasks'][number]
   const timeZone=Intl.DateTimeFormat().resolvedOptions().timeZone
   const preferences=normalizePreferences(await request<PreferencesResult>('account/preferences'))
   const projects=await Promise.all((await headers()).map(async x=>({...x,
    versions:(await request<{data:Version[]}>('projects/'+enc(x.projectId)+'/versions')).data})))
   const read=async(path:string)=>checked(await http.read(path))
   const tasks:TaskRow[]=[]
   const seenCursors=new Set<string>()
   let cursor=''
   for(;;){
    const page=await loadTasks(read,{...initialTaskQuery(),cursor},projects,timeZone)
    tasks.push(...page.data)
    if(!page.nextCursor)break
    if(seenCursors.has(page.nextCursor))throw Error('PAGE')
    seenCursors.add(page.nextCursor);cursor=page.nextCursor
   }
   const batch=await request<{items:Thread[],after:{updated:number,id:string}|null}>('thread-index')
   if(!Array.isArray(batch.items))throw Error('HISTORY')
   const sessions:Thread[]=[],seenSessions=new Set<string>()
   for(const row of batch.items){
    if(!row||row.subject!==subject||typeof row.id!=='string'||seenSessions.has(row.id))throw Error('HISTORY')
    seenSessions.add(row.id);sessions.push(row)
   }
   const linkTo=(target:'settings'|'sessions')=>formatLocation({page:target,...(p?{projectId:p}:{}),...(v?{versionId:v}:{})})
   const openSession=(id:string)=>{
    const row=sessions.find(item=>item.id===id)
    if(!row)return
    requested.current=row
    open('chat',id)
   }
   return h(MePage,{subject,name:login.name,lang:language,preferences,ports,tasks,sessions,openSession,
    settingsHref:linkTo('settings'),sessionsHref:linkTo('sessions'),timeZone})
  })
  if(page==='sessions')return load(async()=>{
   type Index=Parameters<typeof HistorySearch>[0]['rows']
   type Cursor={updated:number,id:string}
   const rows:Index=[],seen=new Set<string>()
   let cursor:Cursor|null=null
   do{
    const batch:{items:Index,after:Cursor|null}=await request('thread-index'+(cursor?query(cursor):''))
    for(const row of batch.items){
     if(row.subject!==subject||seen.has(row.id))throw Error('HISTORY')
     rows.push(row);seen.add(row.id)
    }
    cursor=batch.after
    if(cursor&&(batch.items.at(-1)?.id!==cursor.id||batch.items.at(-1)?.updated!==cursor.updated))throw Error('CURSOR')
   }while(cursor)
   return h(HistorySearch,{rows,subject,lang,open:id=>{requested.current=rows.find(row=>row.id===id)??null;open('chat',id)}})
  })
  const stageParams=new URLSearchParams(hash.split('?')[1]??'')
  const graphPage=stageParams.get('view')==='dag'||stageParams.has('sourceId')
  if(page!=='components'&&!mode&&!s.route.taskId&&!graphPage){
   const domain=stageParams.get('view')==='engineering'||page==='operations'
   if(!domain)return head(btn(message('领域工作流','Domain workflow'),()=>openHref(formatLocation({page,...scope})+(p?'&':'?')+'view=engineering')),board(page))
   return load(async()=>{
    const all=await Promise.all((await headers()).map(project))
    const choices=all.flatMap(x=>x.versions.map(y=>({project:x.projectId,version:y.versionId,name:x.name+' · '+y.name,goal:y.goal,acceptance:y.acceptance??''})))
    const navigate=(page:string,x:{project:string,version:string})=>openHref(formatLocation({page,projectId:x.project,versionId:x.version})+'&view=engineering')
    const picker=h('label',null,message('项目与版本 ','Project version '),h('select',{value:v??'',onChange:(e:React.ChangeEvent<HTMLSelectElement>)=>{
     const item=choices.find(x=>x.version===e.target.value)
     if(item)navigate(page,item)
    }},h('option',{value:'',disabled:true},message('选择版本','Select version')),...choices.map(x=>h('option',{key:x.version,value:x.version},x.name))))
    if(!p||!v)return head(picker)
    type Snapshot=Parameters<typeof Engineering>[0]['initial']
    const read=()=>request<Snapshot>('engineering'+query(scope))
    const initial=await read()
    return head(picker,page==='operations'?null:btn(message('任务列表','Task list'),()=>openHref(formatLocation({page,...scope}))),
     h(Engineering,{key:JSON.stringify([p,v,page]),choices,scope:{project:p,version:v},initial,en:language==='en',view:page,navigate,
      outputs:{
       find:search=>request('engineering'+query({...scope,search})),
       receipt:(manifest,sha)=>request('engineering'+query({...scope,manifest,sha}))
      },
      preview:(previewType,facets)=>request('engineering'+query({...scope,previewType,facets:facets.join(',')})),
      save:async body=>{await request('engineering',{...scope,...body});return read()},
      follow:async(row,name,goal)=>{
       const scope=await followOutput({project:p,version:v},row,name,goal,
        message('核验输入与目标成果','Verify inputs and deliverables'),{
         createProject:async(name,commandId)=>{
          try{return (await createProject(name,'',commandId)).projectId}catch(e){throw Error('FOLLOW_PROJECT '+(e instanceof Error?e.message:''))}},
         createVersion:async(projectId,commandId)=>{
          try{return await command('projects/'+enc(projectId)+'/versions','createVersion',projectId,{canonicalVersion:'v1'},0,commandId)}
          catch(e){throw Error('FOLLOW_VERSION '+(e instanceof Error?e.message:''))}},
         saveDetail:async(scope,goal,acceptance)=>{
          try{await request('project-detail',{projectId:scope.project,versionId:scope.version,content:goal,acceptance})}
          catch(e){throw Error('FOLLOW_DETAIL '+(e instanceof Error?e.message:''))}},
         read:async scope=>{
          try{return await request('engineering'+query({projectId:scope.project,versionId:scope.version}))}catch(e){throw Error('FOLLOW_READ '+(e instanceof Error?e.message:''))}},
         write:async(scope,body)=>{await request('engineering',{projectId:scope.project,versionId:scope.version,...body})}
        })
       navigate('architecture',scope)
       location.reload() // Refresh the shell's project catalog before it validates the new scope.
      }}))
   })
  }
  if(!p||!v)return page==='components'?h(ElementFinder,{en:language==='en'}):board(page)
  if(page==='components')return load(async()=>{
   const first=await request<Local|Awaited<ReturnType<Parameters<typeof Catalog>[0]['ports']['load']>>>('components'+query(scope))
   if(isLocal(first))return h('section',{},local(first),h(ElementFinder,{en:language==='en'}))
   let initial=true
   return h(Catalog,{scope,subject,locale:language,ports:{load:async s=>{if(initial){initial=false;return first}return request('components'+query(s))},previewPin:b=>request('component-preview',b),
   lockComponent:(b,digest)=>request('component-lock',{...b,digest}),readLock:(s,revision)=>request('component-lock'+query({...s,revision}))}})
  })
  const suffix=mode.slice(mode.indexOf('/')+1)
  const taskId=mode.startsWith('task/')||mode.startsWith('edit/')||mode.startsWith('outgoing/')?suffix:!mode&&s.route.projectId===p&&s.route.versionId===v?s.route.taskId:null
  if(taskId){
   const parsed=parseTaskKey({...phase,taskId})
   if(!parsed.ok)return head(message('任务标识无效','Invalid task'))
   const key=parsed.value
   const leave=()=>{location.hash=formatLocation({page,...scope});go('')}
   return head(!mode?btn(message('流程','Stage'),leave):null,load(async()=>{
    if(mode.startsWith('edit/')){
     const read=()=>request<Parameters<typeof Editor>[0]['initial']>('workspace'+query(key))
     return h(Editor,{initial:await read(),drafts,read,lang,save:b=>request('patches',{...phase,key,body:b}),chat:()=>openChat(key)})
    }
    const {taskId,...rest}=key
    type Planning={revision:number,digest:string,dependsOn:TaskKey[],reviewed:boolean,approved:boolean,frozen:boolean}
    const detail=await request<{status:string,key:TaskKey,goal?:string,revision?:number,planning?:Planning}>('tasks/'+enc(taskId)+query(rest))
    if(!Object.keys(key).every(k=>detail.key[k as keyof TaskKey]===key[k as keyof TaskKey]))throw Error('SCOPE')
    const plan=detail.planning
    const taskContScope=parseContinuityHashScope(hash)
    const taskResumeScope={projectId:key.projectId,versionId:key.versionId,
     ...(taskContScope.repoId?{repoId:taskContScope.repoId}:{}),...(taskContScope.ref?{ref:taskContScope.ref}:{})}
    if(mode.startsWith('outgoing/'))return h(TaskHandoff,{key:JSON.stringify([key,taskResumeScope]),target:key,lang,options:{http:shellHttp,csrfToken,...taskResumeScope,autoLoad:false}})
    const taskBaseExtensions=h('section',{'aria-label':message('任务依赖与审核','Dependencies and review')},
     plan?h('div',null,
      h('p',null,'r'+plan.revision+' · '+(plan.frozen?message('已冻结','Frozen'):plan.approved?message('已批准','Approved'):plan.reviewed?message('已审核','Reviewed'):message('待审核','Review pending'))),
      ...plan.dependsOn.map(dep=>{
       if(dep.projectId!==p||dep.versionId!==v||!parseTaskKey(dep).ok)throw Error('SCOPE')
       const crossPhase=dep.phase!==page
       return h('button',{key:JSON.stringify(dep),onClick:()=>{
        if(!crossPhase){open('task',dep.taskId);return}
        go('')
        location.hash=formatLocation({page:dep.phase,projectId:dep.projectId,versionId:dep.versionId,taskId:dep.taskId})
       }},message('前置任务 ','Prerequisite ')+(crossPhase?dep.phase+' / ':'')+dep.taskId)
      }),
      !plan.frozen?btn(message('查看审核','Review'),()=>open('review',plan.digest)):null):null,
     page==='testing'?btn(message('任务测试与验收','Tests and acceptance'),()=>open('quality',taskId)):null,
     page==='operations'?btn(message('交付审批与恢复','Release and recovery'),()=>go('delivery')):null,
     page==='requirements'||page==='architecture'?btn(message('设计与蓝图','Specifications'),()=>go('spec')):null,
     h('a',{href:formatLocation({page:'exchange',...taskResumeScope})},message('交接材料','Handoff materials')),
     btn(message('交出任务','Hand off task'),()=>open('outgoing',taskId)),
     h('a',{href:formatLocation({page:'project-resume',...taskResumeScope})},message('项目接续','Project continuity')))
    const extensions=taskBaseExtensions
    if(detail.status==='DRAFT'||detail.status==='PLANNED')return h('article',null,
     h('h2',null,taskId,' · ',detail.status==='DRAFT'?message('草案','Draft'):message('待执行','Planned')),
     h('p',null,detail.goal),h('p',null,message('暂无执行记录','No runs yet')),
     btn(message('任务会话','Task chat'),()=>openChat(key)),extensions)
    const attempts:Task['attempts']=[]
    let cursor:string|undefined
    const seen=new Set<string>()
    do{
     const rows=await request<{data:{attempt:Task['attempts'][number]&{endedAt?:string,cancelled?:boolean,executor:{adapterId:string}}}[],nextCursor?:string}>('attempts'+query(cursor?{...key,cursor}:key))
     for(const {attempt:a} of rows.data)attempts.push({...a,adapter:a.executor.adapterId,status:a.cancelled===true?'CANCELLED':!a.endedAt?'RUNNING':a.exitCode===0?'EXITED':'FAILED'})
     cursor=rows.nextCursor
     if(cursor){if(seen.has(cursor))throw Error('CURSOR');seen.add(cursor)}
    }while(cursor)
    return h(TaskPage,{extensions,target:key,status:detail.status,attempts,lang,chat:openChat,edit:k=>open('edit',k.taskId),
     standaloneHandoff:true,
     load:async(id,group,cursor)=>{
      const r=await request<{data:(Row&{ref?:Row,entry?:{ref:Row}})[],nextCursor?:string}>('runs/'+enc(id)+'/'+group+(cursor?query({cursor}):''))
      return {rows:r.data.map(x=>{const ref=x.ref??x.entry?.ref;return {...x,label:ref?.label??x.commit??x.kind,refId:ref?.refId,digest:ref?.digest}}),next:r.nextCursor??null}
     },open:r=>request('refs/'+enc(r.refId??''))})
   }))
  }
  if(mode==='spec')return head(load(async()=>{
   type Spec=Parameters<typeof SpecViewer>[0]
   const data=await request<Omit<Spec,'navigate'|'perform'>>('specifications'+query(phase))
   if(isLocal(data))return local(data)
   return h(SpecViewer,{...data,frozen:data.frozen&&data.selected.length>0,lang,navigate:(kind,id)=>{
    if(kind==='architecture'){go('');location.hash=formatLocation({page:'architecture',...scope})}
    else open(kind,id)
   },feedback:async(action,revision,pins,reason)=>{
    await request('spec-action',{...phase,action,revision,pins,reason})
    go('spec')
   },perform:async(action,revision,pins)=>{
    await request('spec-action',{...phase,action,revision,pins})
    go('spec')
   }})
  }))
  if(mode==='quality'||mode.startsWith('quality/'))return head(load(async()=>{
   const rows=await request<Parameters<typeof TestEvidence>[0]['rows']|Local>('evidence'+query(phase))
   return isLocal(rows)?local(rows):h(TestEvidence,{rows:mode==='quality'?rows:rows.filter(row=>row.task===suffix),open,lang,decide:async(row,action,reason)=>{await request('qa-action',{...phase,row,action,reason});go('quality')}})
  }))
  if(mode.startsWith('publication/'))return head(load(async()=>{
   const data=await request<{digest:string,absent:string[],missing:string[],gaps:string[],extra:string[],complete:boolean,pending:string|null}>('publication'+query({...phase,digest:suffix}))
   if(data.digest!==suffix)throw Error('STALE')
   const publish=(cmd:object)=>request('publish',{...phase,digest:suffix,...cmd}).then(()=>go(mode),()=>fail(true))
   const safe=!data.gaps.length&&!data.extra.length&&!data.pending&&!error
   return h('article',null,h('h2',null,message('核对 GitHub 任务和依赖','Compare GitHub tasks and dependencies')),
    h('code',null,suffix),data.complete?message('一致','Matched'):null,
    h('pre',null,[...data.gaps,...data.extra,data.pending].filter(Boolean).join('\n')),
    ...data.absent.map(name=>h('button',{key:name,disabled:!safe,onClick:()=>publish({action:'task',name})},message('发布任务 ','Publish task ')+name)),
    ...data.missing.map(edge=>{
     const [from,to]=JSON.parse(edge)
     return h('button',{key:edge,disabled:!safe||!!data.absent.length,onClick:()=>publish({action:'edge',from,to})},message('建立依赖 ','Add dependency ')+from+' → '+to)
    }))
  }))
  if(mode==='delivery')return head(load(async()=>{
   type Report={canDeploy?:boolean,operationPin?:string,operations?:{action:string,state:string}[],runtime:Pick<Parameters<typeof Runtime>[0],'live'|'checks'>,release:Parameters<typeof ReleaseGate>[0]['value'],history:Parameters<typeof Governance>[0]['rows']}
   const x=await request<Report>('runtime'+query(phase))
   if(isLocal(x))return local(x)
   return h('section',null,h(Runtime,{...x.runtime,inspect:op=>open('inspect',op),lang}),
    x.operationPin?h('section',null,h('code',null,x.operationPin),...x.operations?.map(o=>
     h('p',{key:o.action},o.action+' · '+o.state,o.state==='UNKNOWN'?btn(message('核对原操作','Reconcile'),()=>{
      request('reconcile',{...phase,action:o.action,pin:x.operationPin}).then(()=>go('delivery'),()=>fail(true))
     }):null))??[]):null,
    h('fieldset',{disabled:x.canDeploy===false||!!x.operations?.length},
     h(ReleaseGate,{value:x.release,request:async snapshot=>{await request('switch',{...phase,snapshot});go('delivery')},lang})),
    h(Governance,{rows:x.history,open:id=>open('ref',id),lang,followUp:async(row,input)=>{
     const detail=validateFollowUp(row,input)
     const record=(await request<{data:{projectId:string,revision:number}[]}>('projects')).data.find(item=>item.projectId===p)
     if(!record)throw Error('PROJECT')
     const versionId=await command('projects/'+enc(p)+'/versions','createVersion',p,{canonicalVersion:detail.versionName},record.revision)
     if(typeof versionId!=='string'||!versionId)throw Error('VERSION')
     await request('project-detail',{projectId:p,versionId,content:detail.goal,acceptance:detail.acceptance})
     const data=await request<VersionRecordData>('version-record'+query({projectId:p,versionId}))
     if(data.projectId!==p||data.versionId!==versionId||data.version!==detail.versionName||
        data.goal!==detail.goal||data.acceptance!==detail.acceptance)throw Error('VERSION')
     recordReturn.current='delivery'
     go('record/'+p+'/'+versionId)
    }}))
  }))
  if(mode.startsWith('inspect/'))return head(load(async()=>{
   const data=await request<{effects:string[],digest:string,operationPin?:string,canDeploy?:boolean}>('runtime'+query({...phase,inspect:suffix}))
   return h('section',null,h('pre',null,data.effects.join('\n')),h('code',null,message('预览摘要 ','Preview digest ')+data.digest),
    data.canDeploy===false?message('只读预览','Read-only preview'):!data.operationPin?h('p',{role:'alert'},message('部署绑定缺失，禁止确认。','Deployment binding missing; confirmation is blocked.')):h('form',{onSubmit:(e:import('react').FormEvent<HTMLFormElement>)=>{
    e.preventDefault()
    const reason=String(new FormData(e.currentTarget).get('reason')??'').trim()
    if(!reason)return
    request(suffix,{...phase,digest:data.operationPin,reason}).then(()=>go('delivery'),()=>fail(true))
   }},h('label',null,message('恢复或回退依据','Recovery or rollback reason'),h('textarea',{name:'reason',required:true,maxLength:4096})),
   h('button',{type:'submit'},message('确认','Confirm')+' '+suffix)))
  }))
  if(mode.startsWith('skip-review/'))return head(load(async()=>{
   const digest=suffix
   const model=await request<StageGraph|SkipStageModel|null>('stage'+query(phase))
   if(!model||model.kind!=='skip'||model.digest!==digest)throw Error('SKIP')
   if(!skipScopeMatches(model,{projectId:p,versionId:v,phase:page}))throw Error('SCOPE')
   return h(SkipReviewForm,{skip:model,lang,back:()=>go(''),submit:async(action,reason)=>{
    const next=await request<{digest?:string}>('review',{...phase,action,digest,reason})
    if(!next||next.digest!==digest)throw Error('REVIEW')
    go('')
   }})
  }))
  if(mode.startsWith('review/'))return head(h('form',{onSubmit:(e:import('react').FormEvent<HTMLFormElement>)=>{
   e.preventDefault();const data=new FormData(e.currentTarget)
   request('review',{...phase,action:data.get('action'),digest:suffix,reason:data.get('reason')}).then(()=>go(''),()=>fail(true))
  }},h('code',null,suffix),h('select',{name:'action'},...['review','approve','freeze'].map(value=>h('option',{value,key:value},value))),
    h('input',{name:'reason',required:true,placeholder:message('决策依据','Reason')}),h('button',null,message('提交','Submit'))))
  if(mode)return head(load(async()=>h('pre',null,(await request<{value:string}>('refs/'+enc(suffix))).value)))
  const reqSourceId=(()=>{try{return new URLSearchParams(hash.split('?')[1]??'').get('sourceId')??''}catch{return ''}})()
  const reqContScope=parseContinuityHashScope(hash)
  const reqCandidateContext=page==='requirements'&&reqSourceId&&p&&v&&!mode
   ?h(RequirementContext,{projectId:p,versionId:v,...(reqContScope.repoId?{repoId:reqContScope.repoId}:{}),branchRef:reqContScope.ref||'main',sourceId:reqSourceId,lang:language==='en'?'en':'zh-CN',
    loadState:()=>createContinuityClient({http:shellHttp,csrfToken}).state({projectId:p,versionId:v,...(reqContScope.repoId?{repoId:reqContScope.repoId}:{}),ref:reqContScope.ref||'main'})})
   :null
  return head(h('a',{href:formatLocation({page,...scope,...reqContScope})},message('返回任务列表','Back to tasks')),
   h('a',{href:formatLocation({page:'exchange',...scope,...reqContScope})},message('交接材料','Handoff materials')),reqCandidateContext,btn(message('流程会话','Stage chat'),()=>openChat()),
   btn(message('设计与蓝图','Specifications'),()=>go('spec')),
   page==='testing'?btn(message('测试证据','Test evidence'),()=>go('quality')):null,
   page==='operations'?btn(message('交付与运行','Release and runtime'),()=>go('delivery')):null,
   load(async()=>{
    const model=await request<StageGraph|SkipStageModel|{kind:'stale',digest:string}|null>('stage'+query(phase))
    if(model?.kind==='stale')return h('section',null,
     h('p',null,message('需求或上游产物已变化，原审批已失效。请由原作者重新生成并送审。','Inputs changed. The author must regenerate the plan for a new review.')),
     btn(message('重新生成草案','Regenerate draft'),()=>{request('plan',{...phase,digest:model.digest}).then(()=>go(''),()=>fail(true))}))
    if(isLocal(model))return local(model)
    if(!model)return btn(message('生成草案','Generate draft'),()=>{request('plan',phase).then(()=>go(''),()=>fail(true))})
    if(model.kind==='skip'){
     if(!skipScopeMatches(model,{projectId:p,versionId:v,phase:page}))throw Error('SCOPE')
     return h(SkipStageView,{skip:model,lang,chat:()=>openChat(),review:()=>open('review',model.digest),
      reconfirm:async input=>{
       const next=await request<{projectId?:string,versionId?:string,phase?:string,digest?:string,previous?:string|null,review?:unknown,approval?:unknown}>(
        'skip-reconfirm',{...phase,digest:model.digest,...input})
       if(!next||next.projectId!==p||next.versionId!==v||next.phase!==page||next.previous!==model.digest||
        !next.digest||next.digest===model.digest||next.review!==null||next.approval!==null)throw Error('CONFIRM')
       go('')
      }})
    }
    if(model.graph.projectId!==p||model.graph.versionId!==v||model.graph.phase!==page)throw Error('SCOPE')
    const states=model.status as Record<string,{requestId?:string}>
    const svProps:Stage={
     ...model,lang,
     open:k=>open('task',k.taskId),chat:()=>openChat(),review:()=>open('review',model.digest),
     action:(action,revision,key,pin)=>request(action==='patch'?'patches':(action==='run'||action==='observe')?'dispatch':action==='cancel'?'cancel':'pause',{...phase,action,revision,key,pin,requestId:(action==='run'||action==='observe'||action==='pause'||action==='cancel')&&key?states[key.taskId]?.requestId:undefined}),
     reload:async()=>go(''),
    }
    return h('section',null,
     model.engineering&&!model.engineering.hasVerifier&&['implementation','testing'].includes(page)?
      h('p',{role:'status'},message('当前宿主没有接入验证器。可以生成候选，集成和验收必须等到独立检查接入。','No host verifier. Integration and acceptance require independent checks.')):null,
     model.engineering&&page==='testing'?h('p',null,message('独立复核人核对两份报告后，在 QA 任务会话的自由输入框逐字提交以下指令并完成，不要填入目标字段。','After checking both reports, the independent reviewer enters this exact command in the QA free-text box and completes the task. Leave the goal field empty. '),
      h('code',null,'ACCEPT '+model.engineering.candidate)):null,
     model.reviewed&&!model.engineering?btn(message('核对 GitHub','Check GitHub'),()=>open('publication',model.digest)):null,
     h(StageView,svProps)
    )
   }))
 }

 return Object.fromEntries(PAGES.map(page=>[page,Root]))
}

import {preferenceDraft} from './preferences.ts'
import {overview} from '../shared/overview.ts'
import {Pending} from '../shared/Feedback.tsx'
import {Instances,type InstanceReport} from './Instances.tsx'
import {Repositories,type Repos} from './Repositories.tsx'
import {useEffect,useRef,useState} from 'react'
import {labels} from '../../../i18n/v220/W02/index.ts'
import type {Lang} from '../../../i18n/v220/W02/index.ts'
import {kinds,concurrencyRange,saveConfig,validate,checked,validateAgentConcurrency,normalizeCli,ciState,validRepository,sdkInfo,projectLinks,validLlmUrl,validLlmModel,fieldsOf} from './index.ts'
import {DataTable} from '../list/index.ts'
import type {Column} from '../list/index.ts'
import type {Config,Probe,CliStatus} from './index.ts'
import {createBrowserExchangePorts} from './exchange.ts'
import type {ExchangeBrowserPorts} from './exchange.ts'
import {DriveExchange} from './DriveExchange.tsx'
export type Ports={
 repositories?:()=>Promise<Repos>,instances?:()=>Promise<InstanceReport>,
 probe:(value:Config)=>Promise<Probe>,save:(value:ReturnType<typeof saveConfig>)=>Promise<Config>,
 preferences?:(language:Lang,background:string,agentConcurrency:number)=>Promise<void>,
 rotate?:(old:string,next:string)=>Promise<void>,bindRepository?:(repository:string)=>Promise<void>,
 exchange?:ExchangeBrowserPorts,
 expired?:()=>void,back?:()=>void,reload?:()=>void
}
export function Account({ports,lang,subject='account',background='system',agentConcurrency=3,onPreferences}:{subject?:string,ports:Ports,lang:Lang,background?:string,agentConcurrency?:number,onPreferences?:(background:string,concurrency:number)=>void}){
 const t=labels[lang],[status,set]=useState(''),[busy,lock]=useState(false)
 const {text}=overview(lang==='en')
 const createDraft=()=>preferenceDraft(subject,{language:lang,background,concurrency:agentConcurrency})
 const [draft,replace]=useState(createDraft)
 const [values,show]=useState(()=>draft.read())
 const {language,background:backgroundValue,concurrency}=values
 const dirty=language!==lang||backgroundValue!==background||concurrency!==agentConcurrency
 useEffect(()=>{
  const next=createDraft()
  replace(next);show(next.read())
 },[subject,lang,background,agentConcurrency])
 const update=(next:typeof values)=>{set('');show(next)}
 const preferences=ports.preferences,rotate=ports.rotate
 const canPrefs=typeof preferences==='function',canRotate=typeof rotate==='function'
 return <section className="ux-account"><h2>{t[4]}</h2><form className="ux-preferences" aria-busy={busy} onSubmit={async e=>{
  e.preventDefault();if(busy)return;const data=new FormData(e.currentTarget)
  let concurrency:number
  try{concurrency=validateAgentConcurrency(data.get('agentConcurrency'))}catch{set(t[15]);return}
  if(!preferences){set(t[15]);return}
  lock(true)
  try{
   if(concurrency!==values.concurrency||data.get('language')!==language||data.get('background')!==backgroundValue)throw Error('PREFERENCES')
   await preferences(language,backgroundValue,concurrency)
   onPreferences?.(backgroundValue,concurrency);set(t[14])
  }catch{set(t[15])}finally{lock(false)}
 }}><label>{t[18]}<select name="language" value={language} disabled={busy} onChange={e=>update(draft.edit('language',e.target.value as Lang))}><option>zh-CN</option><option>en</option></select></label>
 <label>{t[19]}<select name="background" value={backgroundValue} disabled={busy} onChange={e=>update(draft.edit('background',e.target.value))}><option>system</option><option>dark</option><option>light</option></select></label>
 <label>{lang==='en'?'Max concurrent tasks':'最大并发任务数'}<select name="agentConcurrency" value={String(concurrency)} disabled={busy} onChange={e=>update(draft.edit('concurrency',Number(e.target.value)))}>
  {concurrencyRange.map(n=><option key={n} value={n}>{n}</option>)}</select></label>
 <div className="ux-pref-actions">
 <button type="submit" disabled={busy||!canPrefs}>{t[11]}</button>
 {dirty&&<><button type="button" disabled={busy} onClick={()=>update(draft.discard())}>{text('undo')}</button><span>{text('dirty')}</span></>}
 </div></form>
 {busy&&<Pending label={text('saving')}/>}
 <form onSubmit={async e=>{
   e.preventDefault();if(busy)return;const data=new FormData(e.currentTarget);e.currentTarget.reset()
   if(!rotate){set(t[15]);return}
   lock(true)
   try{await rotate(String(data.get('old')),String(data.get('next')));set(t[24]);ports.expired?.()}catch{set(t[15])}finally{lock(false)}
 }}><label>{lang==='en'?'Current password':'原密码'}<input name="old" required type="password" autoComplete="current-password"/></label>
 <label>{lang==='en'?'New password':'新密码'}<input name="next" required minLength={8} type="password" autoComplete="new-password"/></label>
 <button disabled={busy||!canRotate}>{t[16]}</button></form><p role="status">{status}</p></section>
}
export type SettingsProject={name?:string,repository?:string|null,access?:string}
type Section=typeof kinds[number]|'System'|'Drive'
type Props={driveProjects?:readonly {projectId:string,name:string}[],shared?:boolean,projectId:string,subject:string,lang:Lang,profiles:Config[],ports:Ports,background?:string,agentConcurrency?:number,
 localOnly?:boolean,project?:SettingsProject,cli?:CliStatus[]|unknown,cliFailed?:boolean,initialKind?:Section|'Account',accountName?:string}
export function Settings(p:Props){
 return <Panel key={JSON.stringify([p.subject,p.projectId,p.profiles.map(x=>x.revision),p.localOnly,p.initialKind])} {...p}/>
}
function CliList({rows,lang,failed,notLoaded,ids}:{rows:CliStatus[],lang:Lang,failed:boolean,notLoaded:boolean,ids?:readonly string[]}){
 const en=lang==='en'
 const shown=ids?rows.filter(row=>ids.includes(row.id)):rows
 const columns:Column<CliStatus>[]=[
  {key:'id',header:'CLI',cell:row=>row.id},
  {key:'status',header:en?'Status':'状态',cell:row=>row.available?(en?'Available':'可用'):'CLI_UNAVAILABLE'},
  {key:'version',header:en?'Version':'版本',cell:row=>row.available?row.version:'—'},
 ]
 return <section><h4>{en?'Local CLI inventory':'本地 CLI 清单'}</h4>
  {failed?<p role="alert">{en?'CLI status could not be read. Refresh to retry.':'CLI 状态读取失败，请刷新重试。'}</p>
   :notLoaded?<p role="note">{en?'CLI status has not been loaded yet.':'CLI 状态尚未读取。'}</p>:null}
  <DataTable rows={shown} columns={columns} rowKey={row=>row.id}/>
  <p>{en?'Only fixed host-approved executable paths are probed; paths are never shown or accepted from the browser.':'仅探测 Host 固定的白名单可执行路径；不显示路径，也不接受浏览器传入路径。'}</p></section>
}
function Panel({driveProjects,shared=false,projectId:contextProject,subject,lang,profiles,ports,background='system',agentConcurrency:initialConcurrency=3,
 localOnly=false,project,cli,cliFailed,initialKind,accountName}:Props){
 const t=labels[lang],en=lang==='en'
 const [kind,choose]=useState<string>(initialKind==='Account'?'System':initialKind??'LLM')
 const [data,update]=useState(profiles)
 const [probe,setProbe]=useState<Probe|null>(null),[status,set]=useState(''),[busy,lock]=useState(false)
 const [concurrency,setConcurrency]=useState(initialConcurrency),[prefStatus,setPrefStatus]=useState(''),[prefBusy,setPrefBusy]=useState(false)
 const [backgroundValue,setBackgroundValue]=useState(background)
 useEffect(()=>{setConcurrency(initialConcurrency);setBackgroundValue(background)},[initialConcurrency,background])
 const [boundRepo,setBoundRepo]=useState(project?.repository??''),[bindStatus,setBindStatus]=useState(''),[bindBusy,setBindBusy]=useState(false)
 // The write-only key lives in component state only: it is sent with check and save, never read
 // back, and dropped once the save is confirmed or the section changes.
 const [llmKey,setLlmKey]=useState(''),[removeKey,setRemoveKey]=useState(false)
 const current=useRef(0)
 const [driveId,selectDrive]=useState(contextProject)
 const projectId=shared?'@services':contextProject
 const hasProject=!!projectId
 // The LLM kind is configurable from nothing: with no stored row the form starts from the
 // implicit revision-0 draft the host also accepts. Every other kind stays honestly disabled.
 const draft:Config={projectId,kind:'LLM',alias:'',url:'',model:'',revision:0}
 const a=kind==='System'||!hasProject?undefined:
  (data.find(x=>x.kind===kind&&x.projectId===projectId)??(kind==='LLM'?draft:undefined))
 const view:Config=a??{projectId,kind:(kind as Config['kind']),alias:'',address:'',port:443,credential:'host',policy:'OFF',revision:0}
 const cliRows=normalizeCli(cli),notLoaded=cli===undefined&&cliFailed!==true
 const links=projectLinks(contextProject)
 function invalidate(){current.current++;setProbe(null);set('')}
 function edit(change:Partial<Config>){
  invalidate()
  if(!a)return
  update(data.some(x=>x===a)?data.map(x=>x===a?{...x,...change}:x):[...data,{...a,...change} as Config])
 }
 async function submit(save:boolean,wish?:{key?:string,removeKey?:boolean}){
  if(!a||busy)return
  const rev=++current.current
  lock(true);set('')
  try{
   if(save){
    const r=await ports.save(saveConfig(a,probe,wish??{}))
    if(rev!==current.current)return
    const fields=fieldsOf(a.kind)
    if(validate(r).revision!==a.revision+1||fields.filter(k=>k!=='revision').some(k=>r[k as keyof Config]!==a[k as keyof Config]))throw Error()
    update(data.some(x=>x===a)?data.map(x=>x===a?r:x):[...data,r])
    setProbe(null)
    if(a.kind==='LLM'){setLlmKey('');setRemoveKey(false)}
    set(t[14])
   }else{
    const clean=validate(a)
    const p=await ports.probe(a.kind==='LLM'?{...clean,...(llmKey?{key:llmKey}:{})}:clean)
    if(rev!==current.current)return
    if(!checked(a,p))throw Error()
    setProbe(p);set(t[13])
   }
  }catch(err){if(rev===current.current){setProbe(null);set(t[15]);if(err instanceof Error&&err.message==='SESSION_EXPIRED')ports.expired?.()}}
  finally{lock(false)}
 }
 const tabs:readonly Section[]=[...kinds,'Drive','System']
 const fallbackExchange=useRef<ExchangeBrowserPorts|null>(null)
 if(fallbackExchange.current===null)fallbackExchange.current=createBrowserExchangePorts()
 const drivePorts=ports.exchange??fallbackExchange.current
 const ci=ciState(a)
 const ghCli=cliRows.find(row=>row.id==='gh')
 const authStatus=!ghCli?.available?(en?'Not connected — this host exposes no GitHub device-auth session; gh CLI is unavailable.':'未连接 — 当前 Host 未提供 GitHub 设备认证会话；gh CLI 不可用。')
  :en?`Not connected — this host exposes no GitHub device-auth session (gh CLI ${ghCli.version} is available for host-side verification).`
  :`未连接 — 当前 Host 未提供 GitHub 设备认证会话（gh CLI ${ghCli.version} 可用于 Host 侧核验）。`
 const profileForm=<fieldset disabled={busy||!a}>
  <legend>{a?`${kind} · r${a.revision}`:`${kind} · ${!hasProject?(en?'select a project':'请先选择项目'):(en?'unconfigured':'未配置')}`}</legend>
  <label>{(kind==='CI'?(en?'Pipeline file':'流水线文件'):t[5])}<input value={view.alias} disabled={!a} onChange={e=>a&&edit({alias:e.target.value})}/></label>
  <label>{(kind==='CI'?(en?'CI server':'服务地址'):t[6])}<input value={view.address} disabled={!a} onChange={e=>a&&edit({address:e.target.value})}/></label>
  <label>{t[7]}<input type="number" min={1} max={65535} value={view.port} disabled={!a} onChange={e=>a&&edit({port:Number(e.target.value)})}/></label>
  <label>{t[8]}<select value={view.credential} disabled={!a} onChange={e=>a&&edit({credential:e.target.value as Config['credential']})}>
    {['device','host','none'].map((v,i)=><option key={v} value={v}>{t[i+31]}</option>)}</select></label>
  <label>{(kind==='CI'?(en?'Enabled state':'启用状态'):t[9])}<select value={view.policy} disabled={!a} onChange={e=>a&&edit({policy:e.target.value as Config['policy']})}>
    {['OFF','INHERIT','PIN'].map((v,i)=><option key={v} value={v}>{t[i+28]}</option>)}</select></label>
  <button type="button" disabled={busy||!a||view.policy==='OFF'} onClick={()=>submit(false)}>{t[10]}</button>
  <button type="button" disabled={busy||!a||(view.policy!=='OFF'&&!checked(view,probe))} onClick={()=>submit(true)}>{t[11]}</button>
  <p role="status">{status||(a?(view.policy==='OFF'?t[28]:t[12]):(!hasProject?(en?'Select a project first.':'请先选择项目。'):(en?'Profile unavailable.':'配置不可用。')))}</p>
  {!a?<p role="note">{!hasProject?en?'Select a project to read or save this project-scoped profile. CLI inventory, SDK information and System account remain available.':'请先选择项目后再读取或保存该项目配置。CLI 清单、SDK 信息与系统账户仍可使用。'
   :localOnly?en?'Project profile service is not connected (local-only), so this section cannot read or save profiles. Account preferences remain available under System.':'项目配置服务未连接（local-only），本分组无法读取或保存配置；仍可在系统账户中保存账户偏好。'
   :en?'No project profile was returned for this section. Check the project configuration service and retry.':'未返回该分组的项目配置，请检查项目配置服务后重试。'}</p>:null}
  {status===t[15]?<p role="alert">{en?'The change was not confirmed. Check the session, revision and connection, then retry.':'操作未确认，请核对登录、版本和连接后重试。'}</p>:null}
 </fieldset>
 // The direct LLM form: name, full URL, write-only key and model id. Availability is stated, a
 // value is never shown, and every save is bound to the fresh check it followed.
 const llmReady=kind==='LLM'&&hasProject&&/^[\p{L}\p{N}._ -]{1,64}$/u.test(view.alias)&&!!view.alias.trim()&&
  validLlmUrl(view.url??'')&&validLlmModel(view.model??'')
 const keyState=a?.kind==='LLM'?(en
  ?a.keySource==='user'?'A key is stored on this host.':a.keySource==='environment'?'The host environment provides DEEPSEEK_API_KEY.':'No key configured.'
  :a.keySource==='user'?'密钥已保存在本机。':a.keySource==='environment'?'Host 环境变量 DEEPSEEK_API_KEY 可用。':'未配置密钥。'):''
 const llmForm=kind==='LLM'?<fieldset disabled={busy||!a}>
  <legend>{`${kind} · ${!hasProject?(en?'select a project':'请先选择项目'):`r${view.revision}`}`}</legend>
  <label>{t[5]}<input value={view.alias} disabled={!a} onChange={e=>a&&edit({alias:e.target.value})}/></label>
  <label>{en?'Full URL':'完整 URL'}<input value={view.url??''} placeholder="https://api.deepseek.com" disabled={!a}
   onChange={e=>a&&edit({url:e.target.value})}/></label>
  <label>{en?'Model ID':'模型 ID'}<input value={view.model??''} placeholder="deepseek-flash" disabled={!a}
   onChange={e=>a&&edit({model:e.target.value})}/></label>
  <label>{en?'API key (write-only)':'API 密钥（仅写入）'}<input type="password" value={llmKey} autoComplete="new-password" disabled={!a}
   placeholder={en?'Type to replace; leave empty to keep':'输入即替换；留空保留'} onChange={e=>{invalidate();setLlmKey(e.target.value)}}/></label>
  <label><input type="checkbox" checked={removeKey} disabled={!a} onChange={e=>{invalidate();setRemoveKey(e.target.checked)}}/>
   {en?'Remove the stored key after save':'保存时移除本机密钥'}</label>
  <button type="button" disabled={busy||!llmReady}
   onClick={()=>submit(false,{...(llmKey?{key:llmKey}:{}),...(removeKey?{removeKey:true}:{})})}>{t[10]}</button>
  <button type="button" disabled={busy||!llmReady||!checked(view,probe)} onClick={()=>submit(true,{...(llmKey?{key:llmKey}:{}),...(removeKey?{removeKey:true}:{})})}>{t[11]}</button>
  <p role="status">{status||(a?keyState:(en?'Select a project first.':'请先选择项目。'))}</p>
  {a&&!llmReady?<p role="note">{en?'Enter a name, an https URL on the provider host and a model id to enable check and save.':'填写名称、服务主机上的 https 完整 URL 与模型 ID 后，才能检查或保存。'}</p>:null}
  {!a?<p role="note">{!hasProject?en?'Select a project to read or save this project-scoped profile. CLI inventory, SDK information and System account remain available.':'请先选择项目后再读取或保存该项目配置。CLI 清单、SDK 信息与系统账户仍可使用。'
   :en?'The direct provider did not return a profile for this project.':'直连服务未返回该项目的配置。'}</p>:null}
  {status===t[15]?<p role="alert">{en?'The change was not confirmed. Check the session, revision and connection, then retry.':'操作未确认，请核对登录、版本和连接后重试。'}</p>:null}
 </fieldset>:null
 return <section className="ux-settings"><h2>{shared?overview(en).text('shared'):hasProject?`${t[21]} · ${projectId}`:t[21]}</h2><nav className="ux-settings-sections" aria-label={en?'Settings sections':'设置分组'}>{tabs.map(k=>
  <button type="button" key={k} aria-pressed={kind===k} disabled={busy||prefBusy||bindBusy} onClick={()=>{invalidate();setLlmKey('');setRemoveKey(false);choose(k)}}>{k==='System'?t[4]:k}</button>)}</nav>
 {busy&&<Pending label={en?'Checking or saving configuration…':'正在检查或保存配置…'}/>}
 {!hasProject?<p role="status">{en?'No project selected. Project-scoped profile fields stay disabled until you choose a project; CLI inventory, SDK information, CI/GitHub guidance and System account remain available.':'未选择项目。项目配置字段在选择项目前不可用；仍可查看 CLI 清单、SDK 信息、CI/GitHub 指引与系统账户。'}</p>:null}
  {shared&&localOnly&&<p role="alert">{en?'Shared services unavailable':'共享服务不可用，请检查 Host 连接和账户权限'}</p>}
 {!shared&&localOnly&&kind!=='LLM'&&kind!=='Drive'?<p role="status">{en?'Project profile service is not connected (local-only). Project sections stay available for inspection and repair; account preferences can still be saved.':'项目配置服务未连接（local-only）。项目分组仍可查看与排查，账户偏好仍可保存。'}</p>:null}
 {kind==='System'?<section><h3>{en?'System account':'系统账户'}</h3>
  <dl><div><dt>{en?'Account':'账号'}</dt><dd>{accountName??subject}</dd></div><div><dt>{en?'Account ID':'账户标识'}</dt><dd>{subject}</dd></div></dl>
  <Account subject={subject} ports={ports} lang={lang} background={backgroundValue} agentConcurrency={concurrency} onPreferences={(nextBackground,nextConcurrency)=>{setBackgroundValue(nextBackground);setConcurrency(nextConcurrency)}}/></section>
 :<>
  {kind==='LLM'?<section><h3>LLM {en?'direct connection':'直连'}</h3><p>{en?'Model requests go straight from this host to the configured provider. The key is written once, kept only on the host and never displayed again; each check verifies the model id against the provider’s live model list.':'模型请求由本机直连所配置的服务。密钥仅写入一次，只保存在 Host 上，之后不再显示；每次检查都会用服务的模型列表核对模型 ID。'}</p></section>:null}
  {kind==='Agent'?<section><h3>Agent CLI</h3>
   <form onSubmit={async e=>{
    e.preventDefault();const raw=new FormData(e.currentTarget).get('agentConcurrency')
    let next:number
    try{next=validateAgentConcurrency(raw)}catch{setPrefStatus(t[15]);return}
    const preferences=ports.preferences
    if(!preferences){setPrefStatus(t[15]);return}
    setPrefBusy(true);setPrefStatus('')
    try{await preferences(lang,backgroundValue,next);setConcurrency(next);setPrefStatus(t[14])}
    catch(err){if(err instanceof Error&&err.message==='SESSION_EXPIRED')ports.expired?.();setPrefStatus(t[15])}
    finally{setPrefBusy(false)}
   }}><label>{en?'Max concurrent tasks':'最大并发任务数'}<select name="agentConcurrency" value={String(concurrency)} disabled={prefBusy}
    onChange={e=>setConcurrency(Number(e.target.value))}>{concurrencyRange.map(n=><option key={n} value={n}>{n}</option>)}</select></label>
    <button type="submit" disabled={prefBusy||!ports.preferences}>{en?'Save concurrency':'保存并发设置'}</button>
    <p role="status">{prefStatus}</p></form>
   {ports.instances&&<Instances subject={subject} read={ports.instances} en={en}/>}
   <CliList rows={cliRows} lang={lang} failed={cliFailed===true} notLoaded={notLoaded}/></section>:null}
  {kind==='CI'?<section><h3>CI</h3><dl>
   <div><dt>{en?'CI provider':'CI 服务'}</dt><dd>Woodpecker</dd></div>
   <div><dt>{en?'CI host':'服务地址'}</dt><dd>{ci.host??(en?'Unconfigured':'未配置')}</dd></div>
   <div><dt>{en?'Pipeline file':'流水线文件'}</dt><dd>{ci.pipeline??(en?'Unconfigured':'未配置')}</dd></div>
   <div><dt>{en?'Enabled state':'启用状态'}</dt><dd>{ci.configured?(ci.enabled?(en?'Enabled':'已启用'):(en?'Disabled':'已停用')):(en?'Unconfigured':'未配置')}</dd></div></dl>
   <p>{en?'Implementation tasks run unit tests; integration, system and smoke tasks share this build service.':'实现任务运行单元测试。集成、系统测试和冒烟任务使用同一构建服务。'}</p></section>:null}
  {kind==='GitHub'&&shared&&ports.repositories?<Repositories read={ports.repositories} en={en}/>:kind==='GitHub'?<section><h3>GitHub</h3><dl>
   <div><dt>{en?'GitHub repository':'GitHub 仓库'}</dt><dd>{boundRepo||(en?'Unbound':'未绑定')}</dd></div>
   <div><dt>{en?'Project':'项目'}</dt><dd>{project?.name??(projectId||(en?'No project selected':'未选择项目'))}</dd></div>
   <div><dt>{en?'Device auth':'设备认证'}</dt><dd>{authStatus}</dd></div></dl>
   <p>{en?'Device authorization is not simulated. Configure a trusted host connector and verify with gh auth status outside this page; no command is executed here.':'本页面不模拟设备授权，也不执行任意命令。请在 Host 侧配置可信连接器并用 gh auth status 核验认证状态。'}</p>
   <a href={links.projects}>{en?'Manage repository binding in projects':'在项目页管理仓库绑定'}</a>
   <form onSubmit={async e=>{
    e.preventDefault();const value=String(new FormData(e.currentTarget).get('repository')??'').trim()
    if(!hasProject){setBindStatus(en?'Select a project before binding a repository.':'请先选择项目后再绑定仓库。');return}
    if(!validRepository(value)){setBindStatus(en?'Use owner/repo format.':'请使用 owner/repo 格式。');return}
    const bind=ports.bindRepository
    if(!bind){setBindStatus(en?'Repository binding service is not connected.':'未连接仓库绑定服务。');return}
    setBindBusy(true);setBindStatus('')
    try{await bind(value);setBoundRepo(value);setBindStatus(t[14])}
    catch(err){if(err instanceof Error&&err.message==='SESSION_EXPIRED')ports.expired?.()
     setBindStatus(err instanceof Error&&err.message==='SOURCE_UNAVAILABLE'
      ?en?'Repository binding service is unavailable; manage the repository on the project page.':'仓库绑定服务不可用，请在项目页管理仓库绑定。':t[15])}
    finally{setBindBusy(false)}
   }}><label>{en?'GitHub repository':'GitHub 仓库'}<input name="repository" defaultValue={boundRepo} placeholder="owner/repo"/></label>
    <button type="submit" disabled={bindBusy||!ports.bindRepository||!hasProject}>{en?'Save repository':'保存仓库'}</button>
    <p role="status">{bindStatus}</p></form>
   <CliList rows={cliRows} lang={lang} failed={cliFailed===true} notLoaded={notLoaded} ids={['gh','git']}/></section>:null}
  {kind==='SDK'?<section><h3>{en?'SDK project':'SDK 项目'}</h3><dl>
   <div><dt>{en?'Dependency project':'依赖项目'}</dt><dd>{sdkInfo.displayName}</dd></div>
   <div><dt>{en?'Package':'包名'}</dt><dd><code>{sdkInfo.packageName}</code></dd></div>
   <div><dt>{en?'Locked version':'当前锁定版本'}</dt><dd>{sdkInfo.version}</dd></div>
   <div><dt>{en?'Core digest (SHA-256)':'核心包摘要（SHA-256）'}</dt><dd><code>{sdkInfo.coreDigest}</code></dd></div>
   <div><dt>{en?'Lock digest (SHA-256)':'锁文件摘要（SHA-256）'}</dt><dd><code>{sdkInfo.lockDigest}</code></dd></div>
   <div><dt>{en?'Lock integrity':'锁完整性'}</dt><dd><code>{sdkInfo.integrity}</code></dd></div></dl>
   <p>{en?'The SDK is managed as an independent project and supports the same five engineering phases.':'SDK 以独立项目管理，支持相同的五个工程环节。'}</p>
   <nav aria-label={en?'SDK links':'SDK 链接'}><a href={links.projects}>{en?'Open projects':'进入项目'}</a>{' · '}<a href={links.components}>{en?'Open components':'进入组件库'}</a></nav></section>:null}
  {kind==='Drive'?<>
   {driveProjects&&<label>{en?'Mapping project':'映射项目'}
    <select value={driveId} onChange={e=>selectDrive(e.target.value)}>
     <option value="">{en?'Choose project':'选择项目'}</option>
     {driveProjects.map(x=><option key={x.projectId} value={x.projectId}>{x.name}</option>)}
    </select>
   </label>}
   <DriveExchange key={driveId} projectId={driveId} lang={lang} ports={drivePorts} repoId={driveId===contextProject?project?.repository??'':''} {...(ports.expired?{onExpired:ports.expired}:{})}/></>:kind==='LLM'?llmForm:shared&&!a?null:profileForm}
 </>}
 <footer>{ports.reload?<button type="button" disabled={busy} onClick={()=>ports.reload?.()}>{en?'Refresh':'刷新'}</button>:null}
  <button type="button" disabled={busy||!ports.back} onClick={()=>ports.back?.()}>{t[17]}</button></footer></section>
}

import {DagCanvas} from './DagCanvas.tsx'
export {DagCanvas} from './DagCanvas.tsx'
import {Pending} from '../shared/Feedback.tsx'
import {useRef,useState} from 'react'
import {parseTaskKey} from '../../../../../../packages/tally-contracts/src/index.ts'
import type {Graph,NodeSpec,Status} from './index.ts'
import type {TaskKey} from '../../../../../../packages/tally-contracts/src/index.ts'
import {canRun,completion,isCompleted,layout} from './index.ts'
import {labels} from '../../../i18n/v220/W04/index.ts'
type Props={graph:Graph,status:Record<string,Status>,gaps:string[],reviewed:boolean,
 diff?:{digest:string,changes:string[],approved:boolean},lang?:keyof typeof labels,
 open:(k:TaskKey)=>void,chat:()=>void,review:()=>void,
 action:(name:'patch'|'run'|'pause'|'cancel'|'observe',revision:number,key?:TaskKey,pin?:string)=>Promise<void>,reload:()=>Promise<void>,
 renderGeminiNodeActions?:(k:TaskKey)=>React.ReactNode}
type Nodes={rows:NodeSpec[][],item:(n:NodeSpec)=>React.ReactNode,label?:(n:NodeSpec)=>string}
type Lang=keyof typeof labels
const text={
 zh:{progress:'阶段完成进度',completed:(n:number,m:number)=>`${n} / ${m} 完成`,reviewed:'已复核',
  reviewHint:'待复核：计划完成复核、批准与冻结前，执行保持阻断。',executor:'执行者',dependencies:'前置',dependents:'后继',
  gapLabel:'依赖缺口',gapList:'阻断原因',none:'无',
  gapHints:{REVIEW:'待复核：计划尚未完成复核、批准或冻结',RUN_AUTHORITY:'缺少执行授权（未连接派发能力）',
   INPUT_REJECTED:'任务输入未通过检查，请核对内容。',HISTORY_INVALID:'历史回执无法读取，请由宿主核对原始证据。',
   LEDGER_BUSY:'账本写入冲突，请先核实本次验证结果。',LEDGER_REFUSED:'账本未受理，请核实存储状态。',
   RECONCILE_REQUIRED:'存在未确认的验证请求。请由宿主核实外部执行记录，不能直接重复派发。',
   RECONCILED_NO_EFFECT:'已确认先前验证未产生外部效果，请在任务会话重新完成。',NEW_CHECKPOINT_REQUIRED:'确认后请重新完成任务会话，旧请求不会自动执行。',
   INVALID_PROPOSAL:'候选格式不合格。可在任务会话重新完成一次相同指令，系统会附上校验反馈。再次失败需补充信息。',
   CLARIFICATION:'请在任务会话回答澄清问题后重新完成。',NO_PROGRESS:'请在任务会话补充条件或新的证据后重新完成。',
   VERIFIER_RUN_REUSED:'验证编号已使用。请用新的独立运行回执复验。',STALE_CONTEXT:'执行期间输入已变化。请重新核对计划和前置结果。',
   NO_REQUEST:'尚无对应的派发请求',STALE:'授权或任务图已过期，需要重新确认',ALREADY_DISPATCHED:'已有派发记录，不能重复执行',
   OBSERVE_ONLY:'仅可核对状态，不能再次执行',UNAVAILABLE:'状态暂不可用'} as Record<string,string>,
  states:{READY:'就绪',BLOCKED:'已阻断',RUNNING:'执行中',PAUSED:'已暂停',START_REQUESTED:'启动请求中',CANCEL_REQUESTED:'取消请求中',CANCELLED:'已取消',
   CHANGED:'已运行并产生变更',NO_CHANGE:'已运行但无变更',EXITED:'进程已退出（成功未确认）',FAILED:'失败',UNKNOWN:'未知'} as Record<string,string>},
 en:{progress:'Stage completion progress',completed:(n:number,m:number)=>`${n} / ${m} completed`,reviewed:'Reviewed',
  reviewHint:'Review required: execution stays blocked until the plan is reviewed, approved and frozen.',executor:'Executor',dependencies:'Depends on',dependents:'Unblocks',
  gapLabel:'Gaps',gapList:'Blocking reasons',none:'none',
  gapHints:{REVIEW:'Review required: the plan is not reviewed, approved and frozen',RUN_AUTHORITY:'Execution authority missing (dispatch not connected)',
   INPUT_REJECTED:'Check the task input.',HISTORY_INVALID:'Ask the host to inspect the stored receipt.',
   LEDGER_BUSY:'Conflicting ledger updates. Verify the last outcome.',LEDGER_REFUSED:'Check the ledger status.',
   RECONCILE_REQUIRED:'Ask the host to verify the outstanding external operation before retrying.',
   RECONCILED_NO_EFFECT:'No effect confirmed. Complete a new task checkpoint.',NEW_CHECKPOINT_REQUIRED:'Complete a new task checkpoint after confirmation.',
   INVALID_PROPOSAL:'Invalid output. Complete the same instruction once with validation feedback. A further failure needs new information.',
   CLARIFICATION:'Answer the open questions in the task chat.',NO_PROGRESS:'Add a condition or new evidence in the task chat and complete it again.',
   VERIFIER_RUN_REUSED:'Run ID already used. Obtain a fresh independent verification.',STALE_CONTEXT:'Inputs changed during execution. Check the plan and prerequisites.',
   NO_REQUEST:'No dispatch request yet',STALE:'Authority or graph is stale; reconfirm',ALREADY_DISPATCHED:'Already dispatched; cannot run again',
   OBSERVE_ONLY:'Observe-only; execution is closed',UNAVAILABLE:'Status unavailable'} as Record<string,string>,
  states:{READY:'Ready',BLOCKED:'Blocked',RUNNING:'Running',PAUSED:'Paused',START_REQUESTED:'Start requested',CANCEL_REQUESTED:'Cancellation requested',CANCELLED:'Cancelled',
   CHANGED:'Ran with changes',NO_CHANGE:'Ran with no changes',EXITED:'Process exited (success unconfirmed)',FAILED:'Failed',UNKNOWN:'Unknown'} as Record<string,string>}
}
export function SerialList({rows,item,label}:Nodes){return <ol>{rows.flat().map(n=><li key={n.key.taskId} aria-label={label?.(n)}>{item(n)}</li>)}</ol>}
export function GraphDiff({changes}:{changes:string[]}){return <ul>{changes.map((c,i)=><li key={i}>{c}</li>)}</ul>}
export function StageView(p:Props){
 const {projectId,versionId,phase,revision}=p.graph
 return <Stage key={JSON.stringify([projectId,versionId,phase,revision])} {...p}/>
}
function Stage(p:Props){
 const field=useRef<HTMLInputElement>(null)
 const [refreshing,refresh]=useState(false)
 const [busy,set]=useState(false),[failedStatus,fail]=useState<Props['status']|null>(null)
 // Only a fresh Host snapshot releases the observe-only lock for an unconfirmed action.
 const error=failedStatus===p.status
 const lang:Lang=p.lang??'zh',t=labels[lang],cx=text[lang]
 const [query,search]=useState(''),[filter,choose]=useState('all')
 const [display,switchView]=useState<'dag'|'list'|null>(null)
 const en=lang==='en'
 const g=p.graph,ready=p.reviewed&&!p.gaps.length
 const valid=(k:TaskKey)=>parseTaskKey(k).ok&&k.projectId===g.projectId&&k.versionId===g.versionId&&k.phase===g.phase
 if(!g.nodes.every(n=>valid(n.key)&&n.dependsOn.every(valid)))return <p role="alert">{t[8]}</p>
 let view:ReturnType<typeof layout>
 try{view=layout(g.nodes)}catch{return <p role="alert">{t[9]}</p>}
 const {rows,mode}=view,{done,total}=completion(g.nodes,p.status)
 const stateText=(s?:Status)=>!s?'—':s.state==='PAUSE_REQUESTED'?t[7]:s.state
 const stateHint=(s?:Status)=>s&&s.state!=='PAUSE_REQUESTED'?cx.states[s.state.trim().toUpperCase()]:undefined
 const gapHint=(gap:string)=>cx.gapHints[gap]??cx.gapHints[gap.trim().toUpperCase()]
 const gapList=(gaps:string[])=><ul aria-label={cx.gapList}>{gaps.map(gap=><li key={gap}><code>{gap}</code>{gapHint(gap)?' · '+gapHint(gap):''}</li>)}</ul>
 const depsText=(n:NodeSpec)=>n.dependsOn.length?n.dependsOn.map(k=>k.taskId).join(' + '):cx.none
 const children=new Map<string,string[]>()
 for(const n of g.nodes)for(const dep of n.dependsOn){
  const ids=children.get(dep.taskId)??[]
  ids.push(n.key.taskId);children.set(dep.taskId,ids)
 }
 const nextText=(n:NodeSpec)=>children.get(n.key.taskId)?.join(', ')||cx.none
 const executorText=(n:NodeSpec)=>n.executor?.adapterId?n.executor.adapterId+(n.executor.mode?' · '+n.executor.mode:''):n.executor?.mode??'—'
 const cardLabel=(n:NodeSpec)=>{
  const s=p.status[n.key.taskId],hint=stateHint(s)
  return `${n.key.taskId} · ${n.goal} · ${stateText(s)}${hint?' · '+hint:''} · ${cx.executor} ${executorText(n)} · ${cx.dependencies} ${depsText(n)} · ${cx.dependents} ${nextText(n)}`
 }
 const needle=query.trim().toLowerCase()
 const filtered=!!needle||filter!=='all'
 const showGraph=!filtered&&(display??mode)==='dag'
 const matches=filtered?rows.flat().filter(n=>{
  const s=p.status[n.key.taskId]
  const include=filter==='all'||(filter==='active'&&['RUNNING','PAUSED','PAUSE_REQUESTED','START_REQUESTED','CANCEL_REQUESTED'].includes(s?.state??''))||(filter==='ready'&&ready&&s&&canRun(s)&&!s.observe)||
   (filter==='blocked'&&!isCompleted(s)&&!!(s?.gaps.length||s?.state==='BLOCKED'||s?.state==='FAILED'))||
   (filter==='done'&&isCompleted(s))
  return include&&[n.key.taskId,n.goal,executorText(n),s?.state,stateText(s),stateHint(s),...n.dependsOn.map(k=>k.taskId),...(children.get(n.key.taskId)??[]),...(s?.gaps??[])].join(' ').toLowerCase().includes(needle)
 }):[]
 async function send(name:'patch'|'run'|'pause'|'cancel'|'observe',key?:TaskKey){
  if(busy||error)return
  set(true)
  try{await p.action(name,g.revision,key,name==='patch'?p.diff?.digest:undefined);await p.reload()}catch{fail(p.status)}finally{set(false)}
 }
 const item=(n:NodeSpec)=>{
  const s=p.status[n.key.taskId],hint=stateHint(s)
  return <><button onClick={()=>p.open(n.key)}>{n.key.taskId} · {n.goal}</button>
   <div>{stateText(s)}</div>
   {hint&&<small>{hint}</small>}
   <div>{cx.executor} · {executorText(n)}</div>
   <small>{cx.dependencies} · {depsText(n)} · {cx.dependents} · {nextText(n)}</small>
   <small>{cx.gapLabel} · {s?.gaps.length?s.gaps.join(', '):cx.none}</small>
   {!!s?.gaps.length&&gapList(s.gaps)}
   {s?.observe&&<button disabled={busy||error} onClick={()=>send('observe',n.key)}>{lang==='en'?'Check status':'核对状态'}</button>}
   {s?.canCancel&&<button disabled={busy||error} onClick={()=>send('cancel',n.key)}>{lang==='en'?'Cancel run':'取消运行'}</button>}
   {s?.state==='RUNNING'&&(!s.observe||s.canPause)?<button disabled={busy||error} onClick={()=>send('pause',n.key)}>{t[6]}</button>:
    !s?.observe&&<button disabled={busy||error||!ready||!s||!canRun(s)} onClick={()=>send('run',n.key)}>{t[5]}</button>}
   {p.renderGeminiNodeActions?p.renderGeminiNodeActions(n.key):null}</>
 }
 return <section className="task-stage"><h2>{g.phase} · r{g.revision}</h2><button onClick={p.chat}>{t[mode==='empty'?0:1]}</button>
 {!p.reviewed&&<button onClick={p.review}>{t[3]}</button>}
 {!p.reviewed&&<p role="status">{cx.reviewHint}</p>}
 {p.reviewed&&<p>{cx.reviewed}</p>}
 {!!p.gaps.length&&<><p role="alert">{t[9]} · {p.gaps.join(', ')}</p>{gapList(p.gaps)}</>}
 <div><progress value={done} max={total||1} aria-label={cx.progress} aria-valuetext={cx.completed(done,total)}/>
 <span>{cx.completed(done,total)}</span></div>
 {p.diff&&<details><summary>{t[2]}</summary><GraphDiff changes={p.diff.changes}/>
 <button disabled={!p.diff.approved||!p.diff.digest||busy||error} onClick={()=>send('patch')}>{t[4]}</button></details>}
 {(busy||refreshing)&&<Pending label={refreshing?(en?'Refreshing status…':'正在刷新状态…'):(en?'Awaiting host confirmation…':'正在等待宿主确认…')}/>}
 {error&&<p role="alert">{t[10]} <button disabled={refreshing} onClick={async()=>{
  refresh(true)
  try{await p.reload()}catch{/* Keep actions locked until a new snapshot arrives. */}finally{refresh(false)}
 }}>{en?'Reload status':'重新读取状态'}</button></p>}
 {!!total&&<div className="element-tools r9-tools ux-list-tools">
  <input ref={field} type="search" placeholder={en?'Task, executor, status, dependency or gap':'搜索任务、执行者、状态、依赖或缺口'} aria-label={en?'Find tasks':'搜索任务'} value={query} onChange={e=>search(e.target.value)}/>
  <select aria-label={en?'Task status':'任务状态'} value={filter} onChange={e=>choose(e.target.value)}>
   <option value="all">{en?'All tasks':'全部任务'}</option>
   <option value="ready">{en?'Runnable':'可执行'}</option>
   <option value="active">{en?'In progress or paused':'进行中或已暂停'}</option>
   <option value="blocked">{en?'Gaps or failures':'有缺口或失败'}</option>
   <option value="done">{en?'Completed':'已完成'}</option>
  </select>
  {filtered?<><span role="status">{matches.length} / {total}</span>
   <button onClick={()=>{choose('all');search('');field.current?.focus()}}>{en?'Clear filters':'清除筛选'}</button></>:<>
   <button aria-pressed={showGraph} onClick={()=>switchView('dag')}>{en?'Graph':'依赖图'}</button>
   <button aria-pressed={!showGraph} onClick={()=>switchView('list')}>{en?'List':'列表'}</button></>}
 </div>}
 {filtered&&!matches.length?<p>{en?'No matching tasks':'没有匹配的任务'}</p>:showGraph?<DagCanvas en={en} rows={rows} item={item} label={cardLabel}/>:<SerialList rows={filtered?[matches]:rows} item={item} label={cardLabel}/>}</section>
}

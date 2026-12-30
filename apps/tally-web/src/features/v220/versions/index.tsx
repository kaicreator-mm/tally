import {Overview} from '../shared/Overview.tsx'
import {overview} from '../shared/overview.ts'
import {useState} from 'react'
import {Brief} from './Brief.tsx'
import {FilterBar} from '../shared/FilterBar.tsx'
import {PHASE_LABELS,SKIP_STATE_LABELS,STATE_LABELS,versionRecordFilename,versionRecordJson} from './model.ts'
import type {VersionRecordData} from './model.ts'
export type {VersionRecordData} from './model.ts'
import {DataTable} from '../list/index.ts'
import type {Column} from '../list/index.ts'
export type VersionRecordLang='zh'|'en'
type HistoryRow=Extract<NonNullable<VersionRecordData['runtime']>,{available:true}>['history'][number]
const copy={
 zh:{
  goal:'版本目标',missingGoal:'未填写版本目标',acceptance:'验收条件',missingAcceptance:'未填写验收条件',
  progress:'流程进度',phase:'流程',source:'来源',progressValue:'进度',
  planState:'计划状态',planTasks:'个任务',sourcePlan:'计划',sourceChat:'会话',sourceSkip:'跳过',rounds:'轮',messages:'条消息',
  snapshots:'变更与历史快照',noSnapshots:'暂无不可变计划快照。',limit:'每个流程最多显示',truncated:'快照超过上限，仅显示最早的部分。',
  reviewedBy:'审核',approvedBy:'批准',graph:'快照图',
  skippedPhases:'已跳过流程',skipDigest:'跳过摘要',skipReason:'跳过依据',skipEvidence:'核验依据',
  skipAuthor:'提交人',skipPrevious:'上一记录',skipContext:'上下文绑定',
  releases:'发布与运行记录',noRuntime:'未连接运行环境，暂无发布记录。',runtimeDown:'运行环境数据源暂不可用。',
  noReleases:'运行环境尚未返回发布记录。',release:'当前发布状态',history:'决策记录',time:'时间',sourceLabel:'来源',
  decision:'决策',actor:'执行者',candidate:'候选',baseline:'基线',target:'目标',eligible:'可发布',staged:'已预发布',
  export:'导出 JSON',exportHint:'在本地生成当前接口原始响应的 JSON 文件，不发起外部写入。'
 },
 en:{
  goal:'Version goal',missingGoal:'No version goal recorded',acceptance:'Acceptance criteria',
  missingAcceptance:'No acceptance criteria recorded',progress:'Phase progress',phase:'Phase',source:'Source',progressValue:'Progress',
  planState:'Plan state',planTasks:'tasks',sourcePlan:'Plan',sourceChat:'Chat',sourceSkip:'Skipped',rounds:'rounds',messages:'messages',
  snapshots:'Changes and immutable snapshots',noSnapshots:'No immutable plan snapshots yet.',limit:'Shown per phase',truncated:'Snapshots exceed the limit; only the earliest are shown.',
  reviewedBy:'Review',approvedBy:'Approval',graph:'Snapshot graph',
  skippedPhases:'Skipped phases',skipDigest:'Skip digest',skipReason:'Skip reason',skipEvidence:'Verified evidence',
  skipAuthor:'Author',skipPrevious:'Previous record',skipContext:'Context pin',
  releases:'Release and runtime records',noRuntime:'No runtime connected; no release records available.',runtimeDown:'Runtime source is temporarily unavailable.',
  noReleases:'The runtime provider returned no release records.',release:'Current release state',history:'Decision history',time:'Time',sourceLabel:'Source',
  decision:'Decision',actor:'Actor',candidate:'Candidate',baseline:'Baseline',target:'Target',eligible:'Eligible',staged:'Staged',
  export:'Export JSON',exportHint:'Creates a local JSON file of the exact API response; no external write is made.'
 }
}
export type ExportVersionRecord=(data:VersionRecordData,json:string,filename:string)=>void
export function downloadVersionRecord(data:VersionRecordData,onExport?:ExportVersionRecord){
 const json=versionRecordJson(data),filename=versionRecordFilename(data)
 if(onExport){onExport(data,json,filename);return}
 if(typeof document==='undefined')return
 const blob=new Blob([json],{type:'application/json'})
 const url=URL.createObjectURL(blob)
 const anchor=document.createElement('a')
 anchor.href=url
 anchor.download=filename
 anchor.rel='noopener'
 document.body.appendChild(anchor)
 anchor.click()
 anchor.remove()
 setTimeout(()=>URL.revokeObjectURL(url),0)
}
export function VersionRecord({data,lang='zh',onExport}:{data:VersionRecordData,lang?:VersionRecordLang,onExport?:ExportVersionRecord}){
 const t=copy[lang],skipped=data.phases.filter(row=>row.source==='skip'&&row.skip)
 const en=lang==='en',{text}=overview(en)
 const [query,filter]=useState('')
 const visible=data.snapshots.items.filter(s=>[PHASE_LABELS[s.phase][lang],s.phase,s.author,s.digest,STATE_LABELS[s.state][lang],s.state]
  .some(word=>word.toLowerCase().includes(query.trim().toLowerCase())))
 const progressColumns:Column<VersionRecordData['phases'][number]>[]=[
  {key:'phase',header:t.phase,cell:row=>PHASE_LABELS[row.phase][lang]},
  {key:'source',header:t.source,cell:row=>row.source==='plan'?t.sourcePlan:row.source==='skip'?t.sourceSkip:t.sourceChat},
  {key:'progress',header:t.progressValue,wrap:true,cell:row=>row.source==='skip'&&row.skip?row.skip.reason:row.source==='plan'&&row.plan?row.plan.tasks+' '+t.planTasks
   :t.sourceChat+' '+row.chat.rounds+' '+t.rounds+' · '+row.chat.messages+' '+t.messages},
  {key:'planState',header:t.planState,cell:row=>row.source==='skip'&&row.skip?SKIP_STATE_LABELS[row.skip.state][lang]:row.source==='plan'&&row.plan?STATE_LABELS[row.plan.state][lang]:'—'},
 ]
 const historyColumns:Column<HistoryRow>[]=[
  {key:'time',header:t.time,cell:row=>row.time},
  {key:'source',header:t.sourceLabel,cell:row=>row.source},
  {key:'decision',header:t.decision,cell:row=>row.decision},
  {key:'actor',header:t.actor,cell:row=>row.actor},
 ]
 return <section className="version-record">
  <h2>{data.project} · {data.version}</h2>
  <Brief entries={[{label:t.goal,value:data.goal||t.missingGoal},{label:t.acceptance,value:data.acceptance||t.missingAcceptance}]}/>
  <Overview en={en} label={t.progress} items={[
   {id:'plan',label:text('plans'),count:data.phases.filter(r=>r.source==='plan'&&r.plan).length},
   {id:'skip',label:text('skipped'),count:skipped.length},
   {id:'history',label:text('snapshots'),count:data.snapshots.items.length}
  ]}/>
  <button type="button" onClick={()=>downloadVersionRecord(data,onExport)}>{t.export}</button>
  <p>{t.exportHint}</p>
  <h3>{t.progress}</h3>
  <DataTable rows={data.phases} columns={progressColumns} rowKey={row=>row.phase}/>
  {skipped.length>0&&<section aria-label={t.skippedPhases}>
   <h3>{t.skippedPhases}</h3>
   <ul>{skipped.map(row=>{const skip=row.skip!;return <li key={row.phase}><article>
    <h4>{PHASE_LABELS[row.phase][lang]}</h4>
    <dl>
     <dt>{t.planState}</dt><dd>{SKIP_STATE_LABELS[skip.state][lang]}</dd>
     <dt>{t.skipDigest}</dt><dd><code>{skip.digest}</code></dd>
     <dt>{t.skipReason}</dt><dd>{skip.reason}</dd>
     <dt>{t.skipEvidence}</dt><dd>{skip.evidence.kind} · {skip.evidence.label} · <code>{skip.evidence.refId}</code> · <code>{skip.evidence.digest}</code> · {skip.evidence.mediaType} · {skip.evidence.origin}</dd>
     <dt>{t.skipAuthor}</dt><dd>{skip.author}</dd>
     <dt>{t.reviewedBy}</dt><dd>{skip.review?skip.review.actor+' · '+skip.review.reason:'—'}</dd>
     <dt>{t.approvedBy}</dt><dd>{skip.approval?skip.approval.actor+' · '+skip.approval.reason:'—'}</dd>
     {skip.previous&&<><dt>{t.skipPrevious}</dt><dd><code>{skip.previous}</code></dd></>}
     <dt>{t.skipContext}</dt><dd><code>{skip.context??'—'}</code></dd>
    </dl>
   </article></li>})}</ul>
  </section>}
  <h3>{t.snapshots}</h3>
  {(data.snapshots.items.length>1||query.length>0)&&<FilterBar en={en} label={text('filter')} hint={text('hint')} query={query} change={filter}
   count={visible.length} total={data.snapshots.items.length}/>}
  {data.snapshots.items.length===0?<p>{t.noSnapshots}</p>:<ol>{visible.map(snapshot=>
   <li key={snapshot.phase+'-'+snapshot.seq}>
    <details>
     <summary>{PHASE_LABELS[snapshot.phase][lang]} · #{snapshot.seq} · r{snapshot.revision} · {STATE_LABELS[snapshot.state][lang]} · {snapshot.tasks} {t.planTasks} · <code>{snapshot.digest.slice(0,12)}</code></summary>
     <p>{snapshot.author}{snapshot.review?' · '+t.reviewedBy+' '+snapshot.review.actor+': '+snapshot.review.reason:''}{snapshot.approval?' · '+t.approvedBy+' '+snapshot.approval.actor+': '+snapshot.approval.reason:''}</p>
     <p>{t.graph}</p>
     <pre>{JSON.stringify(snapshot.graph,null,2)}</pre>
    </details>
   </li>)}</ol>}
  {data.snapshots.truncated?<p role="status">{t.truncated} ({t.limit} {data.snapshots.perPhaseLimit})</p>:null}
  <h3>{t.releases}</h3>
  {data.runtime===null?<p>{t.noRuntime}</p>:data.runtime.available===false?<p role="status">{t.runtimeDown}</p>:<>
   {data.runtime.history.length===0?<p>{t.noReleases}</p>:<DataTable rows={data.runtime.history} columns={historyColumns}
    rowKey={(_row,index)=>String(index)}/>}
   <details>
    <summary>{t.release} · {data.runtime.release.candidate??data.runtime.release.baseline}</summary>
    <p>{t.target} {data.runtime.release.target} · {t.baseline} {data.runtime.release.baseline} · {t.candidate} {data.runtime.release.candidate??'—'}</p>
    <p>{t.eligible} {data.runtime.release.eligible?'✓':'—'} · {t.staged} {data.runtime.release.staged?'✓':'—'}</p>
    <pre>{JSON.stringify(data.runtime.release,null,2)}</pre>
   </details>
  </>}
 </section>
}

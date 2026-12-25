import {useState} from 'react'
import {
  initialImportState,selectImportProject,selectImportVersion,selectExistingBinding,updateImportSelection,
  previewImport,confirmImport,cancelImport,importErrorText,
} from '../projects/import.ts'
import type {ImportProject,ImportFlowState,ImportPreviewView,ImportPreviewPort,ImportBindPort} from '../projects/import.ts'
import type {Lang} from '../../../i18n/v220/W02/index.ts'
import {ContinuityPreview} from './Preview.tsx'
import type {PreviewConfirmPayload} from './Preview.tsx'
import type {CandidatePreviewDetail, ContinuityClient} from './client.ts'

export type ImportCandidatePorts={
  preview:ContinuityClient['preview']
  getPreview:NonNullable<ContinuityClient['getPreview']>
  apply:ContinuityClient['apply']
}

export type ContinuityImportPorts={
  preview:ImportPreviewPort
  bind:ImportBindPort
  cancel?:()=>void
  done?:(projectId:string,versionId:string,scope?:{repoId?:string,ref?:string})=>void
  candidates?:ImportCandidatePorts
}
export type ContinuityImportProps={
  projects:readonly ImportProject[]
  lang:Lang
  initialSelection?:Parameters<typeof initialImportState>[1]
  initialPreview?:ImportPreviewView|null
  ports:ContinuityImportPorts
}

// Existing-project onboarding / import: picks an existing project + version + repo + branch ref,
// previews read-only inventory (docs, build/test entry points, ADS capability and gaps, candidates)
// even without ADS, and binds only through the injected existing binding port after explicit confirmation.
// Cancel never calls bind. Brand-new projects stay on the original #/project-new page.
export function ContinuityImport({projects,lang,initialSelection,initialPreview,ports}:ContinuityImportProps){
  const en=lang==='en'
  const [state,setState]=useState<ImportFlowState>(()=>{
    const base=initialImportState(projects,initialSelection)
    return initialPreview?{...base,preview:initialPreview,stage:'previewed'}:base
  })
  const [busy,lock]=useState(false)
  const [candDetail,setCandDetail]=useState<CandidatePreviewDetail|null>(null)
  const [candBusy,setCandBusy]=useState(false)
  const [candNotice,setCandNotice]=useState('')
  const project=projects.find(p=>p.projectId===state.selection.projectId)
  const fallback=en?'Import action was not confirmed. Check selection and permissions.':'操作未确认，请核对选择、权限与绑定状态。'
  const previewState=state.preview?.bindingState??(project?.binding?'BOUND':'UNBOUND')

  const fetchCandidateDetail=async()=>{
    const cp=ports.candidates
    if(!cp)throw new Error('CANDIDATE_PORT_UNAVAILABLE')
    const sel=state.selection
    const scope={projectId:sel.projectId,versionId:sel.versionId,repoId:sel.repoId,ref:sel.ref}
    const rootRef=sel.rootRef?.trim()||(project?.binding&&project.binding.repoId===sel.repoId?project.binding.rootRef:'')
    const p=await cp.preview({scope,...(rootRef?{rootRef}:{}),github:false,includeCandidates:true})
    return cp.getPreview({previewId:String(p.previewId),scope})
  }
  const runLoadCandidates=async()=>{
    if(!ports.candidates||candBusy)return
    setCandBusy(true)
    try{setCandDetail(await fetchCandidateDetail());setCandNotice('')}
    catch(e){setCandNotice((en?'Candidate preview failed: ':'候选预览失败：')+(e instanceof Error?e.message:String(e)).slice(0,120))}
    finally{setCandBusy(false)}
  }
  const runCandidateApply=async(payload:PreviewConfirmPayload)=>{
    const cp=ports.candidates
    if(!cp)throw new Error('CANDIDATE_PORT_UNAVAILABLE')
    const sel=state.selection
    const scope={projectId:sel.projectId,versionId:sel.versionId,repoId:sel.repoId,ref:sel.ref}
    // New binding only via existing project binding service; never fabricate task keys or skip binding checks.
    if(!project?.binding||project.binding.repoId!==sel.repoId){
      if(!sel.rootRef?.trim())throw new Error('ROOT_REF')
      const next=await confirmImport(state,projects,ports)
      setState(cur=>({...next,stage:'previewed',preview:cur.preview}))
    }
    // Fresh preview after any binding change so bindingRevision / expectedRevision match Store.
    const p=await cp.preview({scope,...(sel.rootRef?{rootRef:sel.rootRef}:{}),github:false,includeCandidates:true})
    const snap=await cp.apply({
      scope,previewId:String(p.previewId),sourceDigest:p.sourceDigest,expectedRevision:p.expectedRevision,
      decisions:payload.decisions as unknown as Record<string,unknown>[],
    })
    setCandNotice((en?'Persisted via continuity apply, Snapshot revision r':'候选处理已持久化到接管快照，修订 r')+String(snap.revision))
    try{setCandDetail(await fetchCandidateDetail())}catch{/* keep confirmed detail on reload failure */}
  }
  const runCandidateCancel=()=>{
    // Pure local cancel: Preview resets its local decisions; no apply/bind ports called.
    setCandNotice(en?'Candidate edits cancelled. No business state changed.':'已取消候选本地修改，未产生任何业务变更。')
  }

  const runPreview=async()=>{
    lock(true)
    try{setState(await previewImport(state,projects,ports))}
    catch(e){setState(cur=>({...cur,error:importErrorText(e,fallback,lang)}))}
    finally{lock(false)}
  }
  const runConfirm=async()=>{
    lock(true)
    try{
      const next=await confirmImport(state,projects,ports)
      setState(next)
      ports.done?.(next.selection.projectId,next.selection.versionId,{repoId:next.selection.repoId,ref:next.selection.ref})
    }catch(e){setState(cur=>({...cur,error:importErrorText(e,fallback,lang)}))}
    finally{lock(false)}
  }
  const runCancel=()=>{
    setState(cur=>cancelImport(cur))
    ports.cancel?.()
  }
  const pv=state.preview
  const doneText=state.stage==='done'
    ?(state.bindingCreated?(en?'Import complete. Binding confirmed via the existing project service.':'导入完成，已绑定仓库。')
      :(en?'Import complete. Existing binding kept unchanged.':'导入完成，沿用原有绑定。'))
    :state.cancelled?(en?'Cancelled. No repository binding was created or changed.':'已取消，未产生任何仓库绑定。'):''

  return <section className="continuity-import">
    <h2>{en?'Import an existing project repository':'导入已有项目仓库'}</h2>
    <p><a href="#/project-new">{en?'New project':'新建项目'}</a></p>

    <label>{en?'Project':'项目'}
      <select aria-label={en?'Project':'项目'} value={state.selection.projectId} disabled={busy} onChange={e=>{
        try{setState(cur=>selectImportProject(cur,projects,e.target.value))}
        catch(err){setState(cur=>({...cur,error:importErrorText(err,fallback,lang)}))}
      }}>
        {projects.map(p=><option key={p.projectId} value={p.projectId}>{p.name}</option>)}
      </select>
    </label>

    <label>{en?'Version':'版本'}
      <select aria-label={en?'Version':'版本'} value={state.selection.versionId} disabled={busy} onChange={e=>{
        try{setState(cur=>selectImportVersion(cur,projects,e.target.value))}
        catch(err){setState(cur=>({...cur,error:importErrorText(err,fallback,lang)}))}
      }}>
        {(project?.versions??[]).map(v=><option key={v.versionId} value={v.versionId}>{v.name}</option>)}
      </select>
    </label>

    <label>{en?'Repository ID':'仓库标识'}
      <input aria-label={en?'Repository ID':'仓库标识'} name="repoId" value={state.selection.repoId} disabled={busy}
        onChange={e=>setState(cur=>updateImportSelection(cur,{repoId:e.target.value}))}/>
    </label>

    <label>{en?'Branch / ref':'分支'}
      <input aria-label={en?'Branch ref':'分支'} name="ref" value={state.selection.ref} disabled={busy}
        onChange={e=>setState(cur=>updateImportSelection(cur,{ref:e.target.value}))}/>
    </label>

    <label>{en?'Workspace alias':'工作区别名'}
      <input aria-label={en?'Workspace alias':'工作区别名'} name="rootRef" value={state.selection.rootRef??''} disabled={busy}
        placeholder={en?'approved rootRef alias (optional)':'已批准 rootRef 别名（可选）'}
        onChange={e=>setState(cur=>updateImportSelection(cur,{rootRef:e.target.value}))}/>
    </label>

    {project?.binding?<div className="existing-binding">
      <p>{en?'Existing binding':'已有绑定'}: {project.binding.repoId} ({project.binding.rootRef})</p>
      <button type="button" disabled={busy} onClick={()=>project&&setState(cur=>selectExistingBinding(cur,project))}>
        {en?'Use existing binding':'使用已有绑定'}
      </button>
    </div>:null}

    {previewState==='UNBOUND'?<section className="import-guidance">
      <h3>{en?'Unbound project guidance':'未绑定项目引导'}</h3>
      <p>{en
        ?'This project has no repository binding (未绑定). Preview is read-only and temporary. Confirming runs binding through the existing project service; cancelling creates no binding.'
        :'当前项目未绑定仓库。可先选择已批准的工作区别名进行只读预览；只有点击“确认导入”才会通过既有项目服务创建绑定，取消不会产生绑定。'}</p>
    </section>:<p className="binding-state">{en?'Using existing binding scope':'使用已有绑定范围'}</p>}

    <div className="import-actions">
      <button type="button" disabled={busy} onClick={()=>void runPreview()}>{en?'Preview inventory':'预览盘点'}</button>
      <button type="button" disabled={busy} onClick={()=>void runConfirm()}>{en?'Confirm import':'确认导入'}</button>
      <button type="button" disabled={busy} onClick={runCancel}>{en?'Cancel':'取消'}</button>
    </div>

    {pv?<div className="import-preview">
      <h3>{en?'Preview inventory':'盘点预览结果'}</h3>
      <section>
        <h4>{en?'Documentation':'说明文档'}</h4>
        {pv.inventory.docs.length?<ul>{pv.inventory.docs.map(d=><li key={d.path}>{d.path}{d.title?` — ${d.title}`:''}</li>)}</ul>
          :<p>{en?'No docs found':'未发现说明文档'}</p>}
      </section>
      <section>
        <h4>{en?'Build entry points':'构建入口'}</h4>
        {pv.inventory.buildEntries.length?<ul>{pv.inventory.buildEntries.map(b=><li key={b.command}>{b.command}</li>)}</ul>
          :<p>{en?'No build entry found':'未发现构建入口'}</p>}
      </section>
      <section>
        <h4>{en?'Test entry points':'测试入口'}</h4>
        {pv.inventory.testEntries.length?<ul>{pv.inventory.testEntries.map(t=><li key={t.command}>{t.command}</li>)}</ul>
          :<p>{en?'No test entry found':'未发现测试入口'}</p>}
      </section>
      <section>
        <h4>{en?'ADS capability':'ADS 能力'}</h4>
        {pv.inventory.ads.present
          ?<p>ADS {pv.inventory.ads.version??'unknown'} {pv.inventory.ads.capabilities?.join(', ')}</p>
          :<p>{en?'No ADS detected — preview of candidates is still available.':'未检测到 ADS，仍可预览候选（ADS_NOT_PRESENT），不会自动生成冻结任务。'}</p>}
        {(pv.inventory.ads.gaps.length||pv.inventory.gaps.length)?<ul>
          {[...new Set([...pv.inventory.ads.gaps,...pv.inventory.gaps])].map(g=><li key={g}>{g}</li>)}
        </ul>:null}
      </section>
      <section>
        <h4>{en?'Candidates':'候选清单'}</h4>
        {pv.candidates.length?<ul>{pv.candidates.map(c=><li key={c.candidateId} data-candidate-id={c.candidateId}>{c.title} ({c.sourcePath}){c.excerpt?<div style={{fontSize:'12px'}}>{c.excerpt}</div>:null}</li>)}</ul>
          :<p>{en?'No candidates discovered':'未发现候选线索'}</p>}
        {ports.candidates?<div className="import-candidate-review" data-testid="import-candidate-review">
          <p><button type="button" data-testid="import-load-candidates" disabled={candBusy||busy} onClick={()=>void runLoadCandidates()}>
            {en?'Load candidate review (classify / link / ignore)':'处理候选（编辑 / 关联 / 确认 / 忽略）'}
          </button></p>
          {candDetail?<ContinuityPreview value={candDetail} tasks={candDetail.tasks} lang={lang} compact
            onConfirm={runCandidateApply} onCancel={runCandidateCancel}/>:null}
          {candNotice?<p role="status" data-testid="import-candidate-status">{candNotice}</p>:null}
        </div>:null}
      </section>
    </div>:null}

    <p role="status">{state.error||doneText}</p>
  </section>
}

export {ContinuityImport as Import}
export default ContinuityImport

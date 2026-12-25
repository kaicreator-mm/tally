import {useEffect, useState} from 'react'
import {candidateRequirementContextFromState} from '../../../../../../packages/tally-engineering-business/src/continuity/candidate-confirmation.ts'

export type RequirementContextProps = {
  projectId: string
  versionId: string
  repoId?: string
  branchRef?: string
  sourceId: string
  lang?: string
  loadState: () => Promise<unknown>
}

// Read-only candidate context panel on the existing requirements page: reads confirmed Snapshot
// suggestions from Host via loadState; never creates tasks, never freezes DAG, never dispatches.
export function RequirementContext(props: RequirementContextProps) {
  const en = props.lang === 'en'
  const [state, setState] = useState<unknown>(null)
  const [err, setErr] = useState('')
  useEffect(() => {
    let live = true
    setErr('')
    props.loadState().then(s => { if (live) setState(s) }).catch(e => { if (live) setErr(e instanceof Error ? e.message : String(e)) })
    return () => { live = false }
    // Reload when scoped identity changes; loadState closure identity is not a trigger.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [props.projectId, props.versionId, props.repoId, props.branchRef, props.sourceId])

  const ctx = candidateRequirementContextFromState(state, props.sourceId)
  return <section
    className="requirement-candidate-context"
    data-testid="requirement-candidate-context"
    data-source-id={props.sourceId}
    data-found={ctx.found ? 'true' : 'false'}
    style={{border: '1px solid #c8d6e5', borderRadius: '4px', padding: '10px', margin: '10px 0', overflowWrap: 'anywhere'}}
  >
    <h3 style={{marginTop: 0, fontSize: '15px'}}>{en ? 'Confirmed candidate context' : '已确认候选上下文（来自接管快照）'}</h3>
    <p data-field="candidate-context-title"><strong>{en ? 'Candidate' : '候选需求'}</strong>：{ctx.found ? ctx.title : (en ? 'Source ' : '来源 ') + props.sourceId}</p>
    {ctx.found ? <p data-field="candidate-context-label" style={{fontSize: '12px'}}>{ctx.label}</p> : null}
    <p style={{fontSize: '12px'}}><strong>sourceId</strong>：<code>{props.sourceId}</code></p>
    <p style={{fontSize: '13px'}}>{en
      ? 'This candidate was manually confirmed in continuity Snapshot. It is not a formal task yet, and no task DAG was frozen or execution authorized. Use the existing requirement/plan flow on this page (generate draft, review, approve, freeze, publish) to form formal tasks; when planner or ADS capability is absent, complete that normal setup rather than fabricating taskKeys or skipping gates.'
      : '该候选已在接管确认中人工记录到连续性快照（Snapshot），尚未创建正式任务，也未冻结任务 DAG 或获得执行授权。下一步请在本需求页面通过既有需求/计划流程（生成草案 → 审核 → 批准 → 冻结 → 发布任务）形成正式任务；无规划服务或 ADS 条件时需先补齐正常规划入口，不能伪造 taskKey 或跳过审核门禁。'}</p>
    <p style={{fontSize: '13px'}}>{en
      ? 'Subsequent handoff and task dispatch still require a formal task (TaskKey) via the existing task/handoff entries. Handoff is refused by Host until a formal task exists; this flow never auto-skips that prerequisite or dispatches.'
      : '后续交接（Handoff）与任务派发仍需正式任务（TaskKey）并走既有任务详情/交接入口；在正式任务生成前交接会被 Host 拒绝，本流程不自动跳过前置条件，也不会自动派发。'}</p>
    {err ? <p role="status" style={{fontSize: '12px'}}>{err}</p> : null}
  </section>
}
export default RequirementContext

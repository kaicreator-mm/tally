// Pure view model and idempotent state-merge helpers for the R11 Task Chat panel.
// Browser-safe, JSX-free and deterministic. Merge helpers are pure and idempotent so React functional
// setState updaters never overwrite sibling proposals or drop receipts under out-of-order resolution.
import {
  PROPOSAL_TEMPLATES,checkScopeAuth,
} from '../../../../../../../../packages/tally-engineering-business/src/r11/index.ts'
import type {
  AuthContext,ChatState,DailySummary,ProposalTemplate,R14CapabilityReport,TemplateId,
} from '../../../../../../../../packages/tally-engineering-business/src/r11/index.ts'

export type Lang = 'zh'|'en'

export function capabilityBanner(cap: R14CapabilityReport, lang: Lang = 'zh'): {text:string,tone:'ok'|'warn',badge:string} {
  if (cap.connected) {
    return {
      tone: 'ok',
      badge: cap.completion,
      text: lang === 'zh'
        ? `已核验并接入 Domain Elements R14.1（${cap.componentVersion}）；提议仍须逐张确认，绝不直接训练。`
        : `Verified Domain Elements R14.1 connected (${cap.componentVersion}); every proposal still requires explicit confirmation and never starts training.`,
    }
  }
  return {
    tone: 'warn',
    badge: 'PARTIAL_NO_R14',
    text: lang === 'zh'
      ? `部分完成：未接入已核验的 R14.1（缺失或不兼容：${cap.missingCapabilities.join(', ') || cap.reasonCodes.join(', ') || 'none'}）。当前明确使用 PARTIAL_NO_R14 模式与确定性手动入口，手动入口始终可用。`
      : `Partial completion (PARTIAL_NO_R14): verified R14.1 is not connected (${cap.missingCapabilities.join(', ') || cap.reasonCodes.join(', ') || 'none'}). Deterministic manual fallback is active and manual entry is always available.`,
  }
}

export function authBanner(
  auth: AuthContext|undefined, langOrNow: Lang|number = 'zh', nowArg?: number,
): {revoked:boolean,code:string,text:string} {
  const lang: Lang = typeof langOrNow === 'number' ? 'zh' : langOrNow
  const now = typeof langOrNow === 'number' ? langOrNow : (nowArg ?? Date.now())
  const projectId = Array.isArray(auth?.projectIds) && auth.projectIds.length > 0 ? auth.projectIds[0]! : ''
  // Unified via checkScopeAuth: covers auth.revoked, auth.expiresAt <= now, invalid grant triple and scope.
  const check = checkScopeAuth(auth, projectId, auth?.versionId ?? '', now)
  const revoked = !check.ok
  return {
    revoked,
    code: check.ok ? 'OK' : check.code,
    text: revoked
      ? (lang === 'zh'
          ? `授权已撤销、已过期或已失效（${check.code}）：所有提议确认、字段修改、手动创建、摘要归档、撤回与记忆检索均已停用。`
          : `Authorization revoked, expired or invalid (${check.code}): proposal confirmation, field edits, manual creation, summary archive/withdraw and memory retrieval are all disabled.`)
      : (lang === 'zh' ? '授权有效' : 'Authorization valid'),
  }
}

function fieldLabelText(tpl: ProposalTemplate, name: string, lang: Lang): string {
  const f = tpl.fields.find(x => x.name === name)
  return f ? f.label[lang] : name
}

export function fieldValueText(value: unknown): string {
  return value === undefined || value === null ? '' : String(value)
}

// Unified with listProjectProposals: shares checkScopeAuth, grant triple filter and expiry rule.
export function proposalCardViews(state: ChatState, input: {auth:AuthContext,now:number,projectId?:string}, lang: Lang = 'zh') {
  const projectId = input.projectId ?? state.projectId
  const authCheck = checkScopeAuth(input.auth,projectId,state.versionId,input.now)
  if (!authCheck.ok) return []
  return state.proposals
    .filter(c => c.userId === input.auth.userId && c.projectId === projectId && c.versionId === state.versionId &&
      c.grantId === input.auth.grantId && c.grantEpoch === input.auth.epoch)
    .sort((a,b) => a.partIndex - b.partIndex || a.createdAt - b.createdAt || a.proposalId.localeCompare(b.proposalId))
    .map(c => {
      const tpl = PROPOSAL_TEMPLATES[c.templateId]
      const effectiveStatus = c.status === 'pending' && (!Number.isSafeInteger(c.expiresAt) || input.now >= c.expiresAt)
        ? 'expired' : c.status
      const fields = tpl.fields.map(f => {
        const schema = f.schema
        const options = Array.isArray(schema.enum) ? (schema.enum as string[]) : undefined
        return {
          name: f.name,
          label: fieldLabelText(tpl,f.name,lang),
          value: fieldValueText(c.values[f.name]),
          required: schema.required === true,
          disabled: effectiveStatus !== 'pending',
          ...(options ? {options} : {}),
        }
      })
      const confirmDisabled = effectiveStatus !== 'pending' || c.missingFields.length > 0 || !!c.dispatchBlock
      const confirmReason = effectiveStatus === 'expired' ? (lang==='zh'?'提议已过期，不会派发':'Proposal expired; never dispatched')
        : effectiveStatus === 'invalidated' ? (c.invalidReason ? `${lang==='zh'?'已失效':'Invalidated'}: ${c.invalidReason}` : (lang==='zh'?'提议已失效':'Proposal invalidated'))
        : effectiveStatus !== 'pending' ? (lang==='zh'?`状态：${effectiveStatus}`:`Status: ${effectiveStatus}`)
        : c.dispatchBlock ? (lang==='zh'?'目标任务不可见，已阻止':'Target task not visible; blocked')
        : c.missingFields.length ? (lang==='zh'?'请先补全必填字段':'Fill required fields first') : undefined
      return {
        proposalId: c.proposalId,
        origin: c.origin,
        title: `${tpl.label[lang]} · #${c.partIndex+1}`,
        fragment: c.fragment,
        templateId: c.templateId,
        action: c.action,
        ...(c.targetTaskId ? {targetTaskId:c.targetTaskId} : {}),
        ...(c.openedTaskId ? {openedTaskId:c.openedTaskId} : {}),
        status: c.status,
        effectiveStatus,
        invalidReason: c.invalidReason ?? null,
        missingFields: [...c.missingFields],
        fields,
        fieldsEditable: effectiveStatus === 'pending',
        confirmDisabled,
        ...(confirmReason ? {confirmReason} : {}),
        r14Badge: c.r14Connected ? 'R14_1' : 'MANUAL_FALLBACK · PARTIAL_NO_R14',
        completion: c.completion,
        expiresAt: c.expiresAt,
      }
    })
}

export function manualEntryFields(templateId: TemplateId, valuesOrLang?: Record<string,unknown>|string, lang: Lang = 'zh') {
  const actualLang: Lang = typeof valuesOrLang === 'string' ? (valuesOrLang === 'en' ? 'en' : 'zh') : lang
  const values = valuesOrLang && typeof valuesOrLang === 'object' ? valuesOrLang : {}
  const tpl = PROPOSAL_TEMPLATES[templateId] ?? PROPOSAL_TEMPLATES.general
  return tpl.fields.map(f => {
    const schema = f.schema
    const options = Array.isArray(schema.enum) ? (schema.enum as string[]) : undefined
    return {
      name: f.name,
      label: f.label[actualLang],
      value: fieldValueText(values[f.name]),
      required: schema.required === true,
      type: String(schema.type ?? 'string'),
      ...(options ? {options} : {}),
    }
  })
}

export function dailySummaryViews(input: {summaries:DailySummary[],auth?:AuthContext,now?:number}, lang: Lang = 'zh') {
  return input.summaries.map((s,idx) => {
    const notExpired = s.expiresAt === undefined || (Number.isSafeInteger(s.expiresAt) && (input.now === undefined || input.now < s.expiresAt))
    const canWithdraw = s.status === 'active' && notExpired && (!input.auth || (
      !input.auth.revoked &&
      input.auth.userId === s.partition.userId &&
      input.auth.grantId === s.grantId &&
      input.auth.epoch === s.grantEpoch
    ))
    return {
      summaryId: s.summaryId,
      version: s.version,
      title: `${s.partition.localDate} · ${s.partition.timeZone} · v${s.version}`,
      localDate: s.partition.localDate,
      timeZone: s.partition.timeZone,
      text: s.text,
      sourceText: s.sourceRefs.join(', '),
      sourceRefs: [...s.sourceRefs],
      taskRefs: [...s.taskRefs],
      status: s.status,
      clueNotice: lang === 'zh'
        ? '仅为带来源的线索（非任务状态、审批或训练指令），使用前已复核授权与版本。'
        : 'Source-attributed clue only (not task state, approval or a training instruction); authorization and version re-checked.',
      canWithdraw,
      rowKey: `${s.summaryId}:${idx}`,
    }
  })
}

// ---------------------------------------------------------------------------
// Pure, idempotent state-merge helpers (used with React functional setState and stateRef.current).
// They never overwrite sibling proposals, never drop task receipts and never duplicate audit entries.
// ---------------------------------------------------------------------------

function mergeAuditIdempotent(latestAudit: Array<Record<string,unknown>>, extra: Array<Record<string,unknown>>): Array<Record<string,unknown>> {
  const seen = new Set(latestAudit.map(a => JSON.stringify(a)))
  const out = [...structuredClone(latestAudit)]
  for (const entry of extra) {
    const key = JSON.stringify(entry)
    if (!seen.has(key)) { seen.add(key); out.push(structuredClone(entry)) }
  }
  return out
}

// Per-proposal rebase merge: applies ONLY the outcome for `proposalId` onto `latest`.
// Sibling cards' statuses and all previously committed receipts stay untouched.
export function mergeProposalOutcome(
  latest: ChatState, outcome: ChatState, proposalId: string, auditFromIndex = 0,
): ChatState {
  const next = structuredClone(latest)
  const outCard = outcome.proposals.find(p => p.proposalId === proposalId)
  if (outCard) {
    const idx = next.proposals.findIndex(p => p.proposalId === proposalId)
    if (idx >= 0) next.proposals[idx] = structuredClone(outCard)
    else next.proposals.push(structuredClone(outCard))
  }
  for (const t of outcome.tasks) {
    if (t.proposalId === proposalId && !next.tasks.some(x => x.proposalId === t.proposalId)) {
      next.tasks.push(structuredClone(t))
    }
  }
  next.audit = mergeAuditIdempotent(latest.audit, outcome.audit.slice(auditFromIndex))
  return next
}

// Merge for append-only operations (chat propose / manual proposal creation):
// appends new proposals/messages/tasks that do not yet exist in `latest`, never reverting existing cards.
export function mergeAppendOutcome(latest: ChatState, outcome: ChatState, auditFromIndex = 0): ChatState {
  const next = structuredClone(latest)
  for (const c of outcome.proposals) {
    if (!next.proposals.some(p => p.proposalId === c.proposalId)) next.proposals.push(structuredClone(c))
  }
  for (const m of outcome.messages) {
    if (!next.messages.some(x => x.messageId === m.messageId && x.userId === m.userId && x.grantId === m.grantId && x.grantEpoch === m.grantEpoch)) {
      next.messages.push(structuredClone(m))
    }
  }
  for (const t of outcome.tasks) {
    if (!next.tasks.some(x => x.proposalId === t.proposalId)) next.tasks.push(structuredClone(t))
  }
  next.audit = mergeAuditIdempotent(latest.audit, outcome.audit.slice(auditFromIndex))
  return next
}

// Merge for summary-oriented operations (archive / withdraw): updates summaries by summaryId and
// applies proposal invalidations from outcome without reverting consumed cards or dropping receipts.
export function mergeSummaryOutcome(latest: ChatState, outcome: ChatState, auditFromIndex = 0): ChatState {
  const next = structuredClone(latest)
  for (const s of outcome.summaries) {
    const idx = next.summaries.findIndex(x => x.summaryId === s.summaryId)
    if (idx >= 0) next.summaries[idx] = structuredClone(s)
    else next.summaries.push(structuredClone(s))
  }
  // Preserve terminal cards (consumed) from latest; apply outcome status only to non-consumed latest cards.
  for (const c of outcome.proposals) {
    const cur = next.proposals.find(x => x.proposalId === c.proposalId)
    if (cur && cur.status !== 'consumed' && (c.status === 'invalidated' || c.status === 'expired')) {
      next.proposals[next.proposals.indexOf(cur)] = structuredClone(c)
    }
  }
  next.audit = mergeAuditIdempotent(latest.audit, outcome.audit.slice(auditFromIndex))
  return next
}

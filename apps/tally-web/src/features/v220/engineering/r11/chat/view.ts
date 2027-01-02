// Pure view model for the R11 Task Chat panel. Browser-safe, JSX-free, deterministic and testable in Node.
import {
  PROPOSAL_TEMPLATES,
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

export function authBanner(auth: AuthContext|undefined, lang: Lang = 'zh'): {revoked:boolean,text:string} {
  const revoked = !auth || auth.revoked === true
  return {
    revoked,
    text: revoked
      ? (lang === 'zh'
          ? '授权已撤销或缺失：所有提议确认、字段修改、手动创建、摘要归档、撤回与记忆检索均已停用。'
          : 'Authorization revoked or missing: proposal confirmation, field edits, manual creation, summary archive/withdraw and memory retrieval are all disabled.')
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

export function proposalCardViews(state: ChatState, input: {auth:AuthContext,now:number,projectId?:string}, lang: Lang = 'zh') {
  if (!input.auth || typeof input.auth.userId !== 'string') return []
  const projectId = input.projectId ?? state.projectId
  // Cross-project / cross-version cards are never projected.
  if (!Array.isArray(input.auth.projectIds) || !input.auth.projectIds.includes(projectId)) return []
  const authRevoked = input.auth.revoked === true
  return state.proposals
    .filter(c => c.userId === input.auth.userId && c.projectId === projectId && c.versionId === input.auth.versionId)
    .sort((a,b) => a.partIndex - b.partIndex || a.createdAt - b.createdAt || a.proposalId.localeCompare(b.proposalId))
    .map(c => {
      const tpl = PROPOSAL_TEMPLATES[c.templateId]
      const expired = c.status === 'pending' && (typeof input.now !== 'number' || !Number.isSafeInteger(input.now) ||
        !Number.isSafeInteger(c.expiresAt) || input.now >= c.expiresAt)
      const effectiveStatus = c.status === 'pending'
        ? (authRevoked ? 'revoked' : (expired ? 'expired' : 'pending'))
        : c.status
      const fields = tpl.fields.map(f => {
        const schema = f.schema
        const options = Array.isArray(schema.enum) ? (schema.enum as string[]) : undefined
        return {
          name: f.name,
          label: fieldLabelText(tpl,f.name,lang),
          value: fieldValueText(c.values[f.name]),
          required: schema.required === true,
          disabled: authRevoked || effectiveStatus !== 'pending',
          ...(options ? {options} : {}),
        }
      })
      const confirmDisabled = authRevoked || effectiveStatus !== 'pending' || c.missingFields.length > 0 || !!c.dispatchBlock
      const confirmReason = authRevoked || effectiveStatus === 'revoked'
        ? (lang==='zh'?'授权已撤销，禁止确认':'Authorization revoked — confirmation disabled')
        : effectiveStatus === 'expired' ? (lang==='zh'?'提议已过期，不会派发':'Proposal expired; never dispatched')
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
        fieldsEditable: !authRevoked && effectiveStatus === 'pending',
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
    const canWithdraw = s.status === 'active' && (!input.auth || (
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

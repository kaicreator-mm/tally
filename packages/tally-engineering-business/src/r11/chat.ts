// R11-F01 Task Chat proposal session state machine.
// Pure, deterministic, browser-safe and model-free. Proposals are always pending cards until a user
// explicitly confirms them; confirmation only opens an existing Task identity or idempotently creates
// a Task in a non-running (waitingUser) state. It NEVER dispatches work and NEVER starts training.
import {sha256} from '../../../tally-contracts/src/r11/common.ts'
import {parseTaskKey} from '../../../tally-contracts/src/index.ts'
import type {TaskKey} from '../../../tally-contracts/src/index.ts'
import {inspectR14Capability,isForbiddenFieldKey} from './r14.ts'
import {PROPOSAL_TEMPLATES,TEMPLATE_DEFINITION_IDS,getTemplate,matchesFieldSchema,missingAndInvalidFields} from './templates.ts'
import type {
  AuthContext,ChatState,ProposalCard,R14Bindings,R14CapabilityReport,
  TaskPort,TemplateId,VisibleTask,
} from './types.ts'

export const CHAT_SCHEMA_VERSION = 1 as const
export const DEFAULT_PROPOSAL_TTL_MS = 30*60*1000

const clone = <T,>(v:T):T => structuredClone(v)

const R14_PHASES = new Set(['active','waitingUser','waitingExternal','waitingPrerequisite','failedRecoverable','completed','cancelled'])

export function createChatState(init: {projectId:string,versionId:string,timeZone?:string,proposalTtlMs?:number}): ChatState {
  return {
    schemaVersion: CHAT_SCHEMA_VERSION,
    projectId: init.projectId,
    versionId: init.versionId,
    timeZone: init.timeZone ?? 'UTC',
    proposalTtlMs: init.proposalTtlMs ?? DEFAULT_PROPOSAL_TTL_MS,
    proposals: [],
    messages: [],
    summaries: [],
    tasks: [],
    revokedSourceIds: [],
    audit: [],
  }
}

export function checkScopeAuth(auth: AuthContext|undefined|null, projectId: string, versionId: string, now = 0):
  {ok:true}|{ok:false,code:string} {
  if (!auth || typeof auth.userId !== 'string' || !auth.userId) return {ok:false,code:'AUTH_DENIED'}
  if (auth.revoked === true) return {ok:false,code:'AUTH_REVOKED'}
  if (typeof auth.expiresAt === 'number' && Number.isFinite(auth.expiresAt) && now >= auth.expiresAt) {
    return {ok:false,code:'AUTH_REVOKED'}
  }
  if (!Array.isArray(auth.projectIds) || !auth.projectIds.includes(projectId)) return {ok:false,code:'PROJECT_FORBIDDEN'}
  if (auth.versionId !== versionId) return {ok:false,code:'VERSION_MISMATCH'}
  return {ok:true}
}

function fallbackCapability(cap: R14CapabilityReport, extraCode: string): R14CapabilityReport {
  return {
    ...cap,connected:false,r14Connected:false,completion:'PARTIAL_NO_R14',mode:'MANUAL_FALLBACK',
    reasonCodes:[...cap.reasonCodes,extraCode],
  }
}

type Segment = {
  span: [number,number],
  fragment: string,
  templateId: TemplateId,
  op: 'new'|'continue',
  targetId?: string,
  targetVisible: boolean,
}

function extractPrefill(templateId: TemplateId, fragment: string): Record<string,unknown> {
  const values: Record<string,unknown> = {}
  if (templateId === 'train' || templateId === 'general') values.goal = fragment
  if (templateId === 'train') {
    if (!fragment.includes('双向')) {
      if (/缅中|my-zh|缅到/i.test(fragment)) values.direction = 'my-zh'
      else if (/中缅|zh-my|中到缅/i.test(fragment)) values.direction = 'zh-my'
    }
    const steps = fragment.match(/(\d+)\s*(?:步|steps?)/i)
    if (steps) values.maxSteps = Number(steps[1])
  } else if (templateId === 'intake') {
    if (/MM-Dict/i.test(fragment)) values.source = 'MM-Dict'
    else if (fragment.includes('三语')) values.source = 'trilingual'
    const purpose = fragment.match(/\b(FIT|DEV|RETENTION)\b/i)
    if (purpose) values.purpose = purpose[1]!.toUpperCase()
  }
  return values
}

function classifyFragment(
  fragment: string, span: [number,number],
  visibleTasks: VisibleTask[]|undefined, currentTaskId: string|undefined,
): Segment {
  const isContinue = /^(?:继续|续跑|接着|恢复)/.test(fragment) || /\b(?:continue|resume)\b/i.test(fragment)
  const mentionedVisible = visibleTasks?.find(v => typeof v.id === 'string' && v.id.length > 0 && fragment.includes(v.id))?.id
  const explicitToken = fragment.match(/task[-_][A-Za-z0-9_-]+/i)?.[0]
  const targetId = mentionedVisible ?? explicitToken ?? (isContinue ? currentTaskId : undefined)
  const hasTargetIntent = !!targetId && (isContinue || !!mentionedVisible || !!explicitToken)
  let templateId: TemplateId = 'general'
  if (/训练|微调|train|fine-?tune|lora/i.test(fragment)) templateId = 'train'
  else if (/导入|词典|intake|import|MM-Dict/i.test(fragment)) templateId = 'intake'
  const targetVisible = targetId ? (visibleTasks ? visibleTasks.some(v => v.id === targetId) : true) : false
  return {
    span,fragment,templateId,
    op: hasTargetIntent ? 'continue' : 'new',
    ...(hasTargetIntent && targetId ? {targetId} : {}),
    targetVisible,
  }
}

function segmentText(text: string, visibleTasks: VisibleTask[]|undefined, currentTaskId: string|undefined): Segment[] {
  const ranges: Array<[number,number]> = []
  const re = /[;；。\n]+|然后|另外/g
  let cursor = 0
  for (const m of text.matchAll(re)) {
    const s = m.index ?? 0
    const e = s + m[0].length
    if (s > cursor && text.slice(cursor,s).trim()) ranges.push([cursor,s])
    cursor = e
  }
  if (cursor < text.length && text.slice(cursor).trim()) ranges.push([cursor,text.length])
  return ranges.map(([s,e],i) => {
    const start = i === 0 ? 0 : ranges[i]![0]
    const end = i === ranges.length - 1 ? text.length : ranges[i+1]![0]
    return classifyFragment(text.slice(s,e).trim(),[start,end],visibleTasks,currentTaskId)
  })
}

function localPrefill(schema: {properties:Record<string,Record<string,unknown>>}, extracted: Record<string,unknown>, defaults: Record<string,unknown>): {values:Record<string,unknown>,fieldSources:Record<string,string>} {
  const values: Record<string,unknown> = {}
  const fieldSources: Record<string,string> = {}
  for (const [k,v] of Object.entries(extracted)) {
    if (Object.prototype.hasOwnProperty.call(schema.properties,k) && !isForbiddenFieldKey(k)) {
      values[k] = clone(v); fieldSources[k] = 'user'
    }
  }
  for (const [k,v] of Object.entries(defaults)) {
    if (!Object.prototype.hasOwnProperty.call(values,k) &&
        Object.prototype.hasOwnProperty.call(schema.properties,k) && !isForbiddenFieldKey(k) &&
        matchesFieldSchema(schema.properties[k]!,v)) {
      values[k] = clone(v); fieldSources[k] = 'default'
    }
  }
  return {values,fieldSources}
}

function defaultsForTemplate(defaults: Record<string,unknown>|undefined, templateId: TemplateId): Record<string,unknown> {
  if (!defaults || typeof defaults !== 'object') return {}
  const nested = (defaults as Record<string,unknown>)[templateId]
  if (nested && typeof nested === 'object' && !Array.isArray(nested)) return nested as Record<string,unknown>
  return defaults
}

function policyFor(templateId: TemplateId) {
  const template = PROPOSAL_TEMPLATES[templateId]
  return {schema: template.schema,inherit:{allowed: template.requiredFields.filter(f => !isForbiddenFieldKey(f))}}
}

function normalizeVisibleForR14(visible: VisibleTask[]|undefined) {
  const seen = new Set<string>()
  const out: Array<{id:string,revision:number,phase:string,allowedOps:string[]}> = []
  for (const v of visible ?? []) {
    if (!v || typeof v.id !== 'string' || !v.id || seen.has(v.id)) continue
    seen.add(v.id)
    out.push({
      id: v.id,
      revision: Number.isSafeInteger(v.revision) && (v.revision as number) >= 0 ? v.revision as number : 0,
      phase: v.phase && R14_PHASES.has(v.phase) ? v.phase : 'waitingUser',
      allowedOps: Array.isArray(v.allowedOps) ? v.allowedOps.filter(x => typeof x === 'string') : ['continue','read'],
    })
  }
  return out
}

function buildR14Doc(cardFields: {
  proposalId:string,definitionId:string,messageId:string,partKey:string,
  values:Record<string,unknown>,fieldSources:Record<string,string>,
  expiresAt:number,contextVersion:string,
}) {
  return {
    id: cardFields.proposalId,
    revision: 0,
    definitionRef: cardFields.definitionId,
    schemaVersion: '1',
    source: {messageId:cardFields.messageId,key:cardFields.partKey},
    values: clone(cardFields.values),
    fieldSources: clone(cardFields.fieldSources),
    expiresAt: cardFields.expiresAt,
    status: 'draft',
    contextVersion: cardFields.contextVersion,
  }
}

export function submitChatInput(state: ChatState, input: {
  messageId: string, text: string, now: number, auth: AuthContext, r14?: R14Bindings|null,
  visibleTasks?: VisibleTask[], currentTaskId?: string, defaults?: Record<string,unknown>, ttlMs?: number,
}) {
  const cap0 = inspectR14Capability(input.r14)
  const deny = (code: string) => ({
    ok:false as const,code,state,cards:[] as ProposalCard[],proposalIds:[] as string[],
    capability: cap0,completion: cap0.completion,r14Connected: cap0.connected,partial: !cap0.connected,
    dispatched:false as const,trainingTriggered:false as const,
  })
  if (typeof input.messageId !== 'string' || !input.messageId.trim() ||
      typeof input.text !== 'string' || !input.text.trim() ||
      !Number.isSafeInteger(input.now) || input.now < 0) return deny('INVALID_INPUT')
  const authCheck = checkScopeAuth(input.auth,state.projectId,state.versionId,input.now)
  if (!authCheck.ok) return deny(authCheck.code)

  const digest = sha256({messageId:input.messageId,text:input.text,versionId:state.versionId})
  const existingMsg = state.messages.find(m => m.messageId === input.messageId)
  if (existingMsg) {
    if (existingMsg.digest !== digest || existingMsg.userId !== input.auth.userId) return deny('MESSAGE_CONFLICT')
    const cards = state.proposals.filter(c => c.messageId === input.messageId)
    return {
      ok:true as const,code:'ALREADY_RECORDED',state,cards: clone(cards),proposalIds: cards.map(c=>c.proposalId),
      capability: cap0,completion: cap0.completion,r14Connected: cap0.connected,partial: !cap0.connected,
      dispatched:false as const,trainingTriggered:false as const,
    }
  }

  const segments = segmentText(input.text,input.visibleTasks,input.currentTaskId)
  if (!segments.length) return deny('EMPTY_INTENT')

  // Route all parts through R14 planRoutes together when R14 capability is verified.
  let rowsByKey: Map<string,any>|null = null
  let cap = cap0
  if (cap0.connected && input.r14) {
    try {
      const planInput = {
        v:1,messageId:input.messageId,origin:'tally-r11-chat',text:input.text,
        ...(input.currentTaskId ? {currentId:input.currentTaskId} : {}),
        visible: normalizeVisibleForR14(input.visibleTasks),
        definitions: [...new Set([...TEMPLATE_DEFINITION_IDS])],
        parts: segments.map((seg,i) => {
          const key = 'p'+i
          if (seg.op === 'continue' && seg.targetId) {
            return {key,op:'continue',ids:[seg.targetId],evidenceRefs:[input.messageId],span:seg.span,targetResolution:'EXPLICIT_TARGET'}
          }
          const defId = PROPOSAL_TEMPLATES[seg.templateId].definitionId
          return {key,op:'new',ids:[],evidenceRefs:[input.messageId],span:seg.span,targetResolution:'NONE',definitionRef:defId}
        }),
      }
      const plan = input.r14.planRoutes!(planInput)
      if (!plan || plan.v !== 1 || !Array.isArray(plan.rows) || plan.rows.length !== segments.length) {
        throw new Error('R14_PLAN_SHAPE')
      }
      rowsByKey = new Map(plan.rows.map((r:any) => [r.key,r]))
    } catch {
      rowsByKey = null
      cap = fallbackCapability(cap0,'PLAN_ROUTES_RUNTIME_FAILED')
    }
  }

  const next = clone(state)
  const created: ProposalCard[] = []
  const ttl = Number.isSafeInteger(input.ttlMs) && (input.ttlMs as number) > 0 ? input.ttlMs as number : state.proposalTtlMs
  const contextVersion = `${state.versionId}@${input.auth.grantId}:${input.auth.epoch}`

  segments.forEach((seg,i) => {
    const partKey = 'p'+i
    const proposalId = 'prop_' + sha256({projectId:state.projectId,versionId:state.versionId,userId:input.auth.userId,messageId:input.messageId,partKey}).slice(0,32)
    const template = PROPOSAL_TEMPLATES[seg.templateId]
    let action: 'CREATE'|'OPEN_EXISTING' = seg.op === 'continue' && seg.targetId ? 'OPEN_EXISTING' : 'CREATE'
    let targetTaskId = seg.targetId
    let expectedRevision: number|undefined
    let dispatchBlock: 'TARGET_NOT_VISIBLE'|undefined = !seg.targetVisible && seg.targetId ? 'TARGET_NOT_VISIBLE' : undefined

    if (rowsByKey) {
      const row = rowsByKey.get(partKey)
      if (row?.decision === 'NEW_TASK') {
        action = 'CREATE'
      } else if (row?.decision === 'EXISTING_TASK' || row?.decision === 'PASS_THROUGH') {
        action = 'OPEN_EXISTING'
        if (typeof row.target === 'string') targetTaskId = row.target
        if (Number.isSafeInteger(row.expectedRevision)) expectedRevision = row.expectedRevision
        if (targetTaskId && input.visibleTasks && !input.visibleTasks.some(v=>v.id===targetTaskId)) {
          dispatchBlock = 'TARGET_NOT_VISIBLE'
        }
      } else if (row?.decision === 'READ_ONLY' && typeof row.target === 'string') {
        action = 'OPEN_EXISTING'
        targetTaskId = row.target
        if (Number.isSafeInteger(row.expectedRevision)) expectedRevision = row.expectedRevision
      } else if (row?.decision === 'CLARIFY' && row.reason === 'hidden_target') {
        action = 'OPEN_EXISTING'
        dispatchBlock = 'TARGET_NOT_VISIBLE'
      }
    }

    const extracted = extractPrefill(seg.templateId,seg.fragment)
    const defs = defaultsForTemplate(input.defaults,seg.templateId)
    let values: Record<string,unknown>, fieldSources: Record<string,string>
    if (cap.connected && typeof input.r14?.prefillValues === 'function') {
      try {
        const pre = input.r14.prefillValues({schema:template.schema,user:extracted,inherited:{},defaults:defs})
        values = clone(pre.values)
        fieldSources = clone(pre.fieldSources)
      } catch { const local = localPrefill(template.schema,extracted,defs); values = local.values; fieldSources = local.fieldSources }
    } else {
      const local = localPrefill(template.schema,extracted,defs)
      values = local.values; fieldSources = local.fieldSources
    }

    const expiresAt = input.now + ttl
    const card: ProposalCard = {
      schemaVersion: CHAT_SCHEMA_VERSION,
      proposalId,
      revision: 0,
      userId: input.auth.userId,
      projectId: state.projectId,
      versionId: state.versionId,
      timeZone: state.timeZone,
      messageId: input.messageId,
      partKey,
      partIndex: i,
      span: clone(seg.span),
      fragment: seg.fragment,
      origin: 'chat',
      templateId: seg.templateId,
      action,
      ...(targetTaskId && action === 'OPEN_EXISTING' ? {targetTaskId} : {}),
      ...(expectedRevision !== undefined ? {expectedRevision} : {}),
      ...(dispatchBlock ? {dispatchBlock} : {}),
      status: 'pending',
      values,
      fieldSources,
      missingFields: action === 'CREATE' ? missingAndInvalidFields(template,values) : [],
      grantId: input.auth.grantId,
      grantEpoch: input.auth.epoch,
      contextVersion,
      createdAt: input.now,
      expiresAt,
      r14Connected: cap.connected,
      mode: cap.mode,
      completion: cap.completion,
      ...(cap.connected ? {r14Doc: buildR14Doc({
        proposalId,definitionId:template.definitionId,messageId:input.messageId,partKey,
        values,fieldSources,expiresAt,contextVersion,
      })} : {}),
    }
    next.proposals.push(card)
    created.push(card)
  })

  next.messages.push({
    messageId: input.messageId,
    userId: input.auth.userId,
    projectId: state.projectId,
    versionId: state.versionId,
    timeZone: state.timeZone,
    text: input.text,
    digest,
    createdAt: input.now,
    grantId: input.auth.grantId,
    grantEpoch: input.auth.epoch,
  })
  next.audit.push({kind:'chat-input',messageId:input.messageId,cards:created.length,now:input.now,r14Connected:cap.connected})

  return {
    ok:true as const,code:'OK',state: next,cards: clone(created),proposalIds: created.map(c=>c.proposalId),
    capability: cap,completion: cap.completion,r14Connected: cap.connected,partial: !cap.connected,
    dispatched:false as const,trainingTriggered:false as const,
  }
}

export function createManualProposal(state: ChatState, input: {
  templateId: TemplateId, fields: Record<string,unknown>, now: number, auth: AuthContext,
  entryId?: string, targetTaskId?: string, defaults?: Record<string,unknown>,
  visibleTasks?: VisibleTask[], ttlMs?: number, r14?: R14Bindings|null,
}) {
  const cap = inspectR14Capability(input.r14)
  const base = {manualEntryAvailable:true as const,completion:cap.completion,r14Connected:cap.connected}
  const authCheck = checkScopeAuth(input.auth,state.projectId,state.versionId,input.now)
  if (!authCheck.ok) return {ok:false as const,code:authCheck.code,state,missingFields:[] as string[],...base}
  const template = getTemplate(input.templateId)
  if (!template) return {ok:false as const,code:'UNKNOWN_TEMPLATE',state,missingFields:[] as string[],...base}
  if (!Number.isSafeInteger(input.now) || input.now < 0) return {ok:false as const,code:'INVALID_INPUT',state,missingFields:[] as string[],...base}
  const rawFields = input.fields && typeof input.fields === 'object' ? input.fields : {}
  for (const key of Object.keys(rawFields)) {
    if (key === '__proto__' || key === 'constructor' || key === 'prototype' ||
        isForbiddenFieldKey(key) || !Object.prototype.hasOwnProperty.call(template.schema.properties,key)) {
      return {ok:false as const,code:'UNKNOWN_FIELD',state,missingFields:[] as string[],...base}
    }
  }

  const values: Record<string,unknown> = {}
  const fieldSources: Record<string,string> = {}
  for (const [k,v] of Object.entries(defaultsForTemplate(input.defaults,template.templateId))) {
    if (Object.prototype.hasOwnProperty.call(template.schema.properties,k) && !isForbiddenFieldKey(k) &&
        matchesFieldSchema(template.schema.properties[k]!,v)) {
      values[k] = clone(v); fieldSources[k] = 'default'
    }
  }
  for (const [k,v] of Object.entries(rawFields)) {
    values[k] = clone(v); fieldSources[k] = 'user'
  }

  const targetTaskId = typeof input.targetTaskId === 'string' && input.targetTaskId.trim() ? input.targetTaskId : undefined
  const action: 'CREATE'|'OPEN_EXISTING' = targetTaskId ? 'OPEN_EXISTING' : 'CREATE'
  const hashInput: Record<string,unknown> = {
    projectId:state.projectId,versionId:state.versionId,userId:input.auth.userId,
    templateId:template.templateId,targetTaskId:targetTaskId ?? '',
  }
  if (input.entryId !== undefined) hashInput.entry = input.entryId
  else hashInput.values = values
  const proposalId = 'man_' + sha256(hashInput).slice(0,32)

  const existing = state.proposals.find(c => c.proposalId === proposalId)
  if (existing) {
    return {ok:true as const,code:'ALREADY_EXISTS',card:clone(existing),state,missingFields:[...existing.missingFields],
      manualEntryAvailable:true as const,completion:existing.completion,r14Connected:existing.r14Connected}
  }

  const ttl = Number.isSafeInteger(input.ttlMs) && (input.ttlMs as number) > 0 ? input.ttlMs as number : state.proposalTtlMs
  const expiresAt = input.now + ttl
  const contextVersion = `${state.versionId}@${input.auth.grantId}:${input.auth.epoch}`
  const targetVisible = targetTaskId ? (input.visibleTasks ? input.visibleTasks.some(v=>v.id===targetTaskId) : true) : false
  const missingFields = action === 'CREATE' ? missingAndInvalidFields(template,values) : []
  const card: ProposalCard = {
    schemaVersion: CHAT_SCHEMA_VERSION,
    proposalId,
    revision: 0,
    userId: input.auth.userId,
    projectId: state.projectId,
    versionId: state.versionId,
    timeZone: state.timeZone,
    messageId: 'manual:'+(input.entryId ?? sha256(values).slice(0,16)),
    partKey: 'manual',
    partIndex: 0,
    span: [0,1],
    fragment: String(values.goal ?? values.source ?? template.label.en),
    origin: 'manual',
    templateId: template.templateId,
    action,
    ...(targetTaskId ? {targetTaskId} : {}),
    ...(targetTaskId && !targetVisible ? {dispatchBlock:'TARGET_NOT_VISIBLE' as const} : {}),
    status: 'pending',
    values,
    fieldSources,
    missingFields,
    grantId: input.auth.grantId,
    grantEpoch: input.auth.epoch,
    contextVersion,
    createdAt: input.now,
    expiresAt,
    r14Connected: cap.connected,
    mode: cap.mode,
    completion: cap.completion,
    ...(cap.connected ? {r14Doc: buildR14Doc({
      proposalId,definitionId:template.definitionId,messageId:'manual:'+(input.entryId ?? 'entry'),partKey:'manual',
      values,fieldSources,expiresAt,contextVersion,
    })} : {}),
  }
  const next = clone(state)
  next.proposals.push(card)
  next.audit.push({kind:'manual-proposal',proposalId,now:input.now,r14Connected:cap.connected})
  return {
    ok:true as const,code:'OK',card:clone(card),state: next,missingFields:[...missingFields],
    manualEntryAvailable:true as const,completion:card.completion,r14Connected:card.r14Connected,
  }
}

function findMutableCard(state: ChatState, proposalId: string, now: number, auth: AuthContext):
  {error:string,mark?:'expired'|'invalidated',invalidReason?:string}|{card:ProposalCard} {
  const card = state.proposals.find(c => c.proposalId === proposalId)
  if (!card) return {error:'PROPOSAL_NOT_FOUND'}
  if (card.userId !== auth.userId) return {error:'AUTH_DENIED'}
  if (card.status === 'pending' && now >= card.expiresAt) return {error:'PROPOSAL_EXPIRED',mark:'expired'}
  if (card.status === 'expired') return {error:'PROPOSAL_EXPIRED'}
  if (card.status === 'cancelled') return {error:'PROPOSAL_CANCELLED'}
  if (card.status === 'invalidated') return {error:'PROPOSAL_INVALIDATED'}
  if (card.status === 'consumed') return {error:'PROPOSAL_ALREADY_CONSUMED'}
  if (card.grantId !== auth.grantId || card.grantEpoch !== auth.epoch) {
    return {error:'AUTH_GRANT_CHANGED',mark:'invalidated',invalidReason:'AUTH_GRANT_CHANGED'}
  }
  return {card}
}

function markCard(state: ChatState, proposalId: string, status: ProposalCard['status'], invalidReason?: string): ChatState {
  const next = clone(state)
  const card = next.proposals.find(c => c.proposalId === proposalId)!
  card.status = status
  if (invalidReason) card.invalidReason = invalidReason
  if (status === 'expired' && card.r14Doc) card.r14Doc.status = 'expired'
  return next
}

export function fillProposalFields(state: ChatState, input: {
  proposalId: string, patch: Record<string,unknown>, now: number, auth: AuthContext,
  r14?: R14Bindings|null, requestId?: string,
}) {
  const authCheck = checkScopeAuth(input.auth,state.projectId,state.versionId,input.now)
  if (!authCheck.ok) {
    let nextState = state
    if (authCheck.code === 'AUTH_REVOKED') {
      const c = state.proposals.find(p => p.proposalId === input.proposalId)
      if (c && c.userId === input.auth?.userId && c.status === 'pending') {
        nextState = markCard(state,input.proposalId,'invalidated','AUTH_REVOKED')
      }
    }
    return {ok:false as const,code:authCheck.code,state:nextState,card:null,missingFields:[] as string[],issues:[] as any[]}
  }
  const found = findMutableCard(state,input.proposalId,input.now,input.auth)
  if ('error' in found) {
    let nextState = state
    if (found.mark === 'expired') nextState = markCard(state,input.proposalId,'expired')
    else if (found.mark === 'invalidated') nextState = markCard(state,input.proposalId,'invalidated',found.invalidReason)
    const updated = nextState.proposals.find(c => c.proposalId === input.proposalId) ?? null
    return {ok:false as const,code:found.error,state:nextState,card:updated,missingFields:updated?.missingFields ?? [],issues:[] as any[]}
  }
  const current = found.card
  const template = PROPOSAL_TEMPLATES[current.templateId]
  const patch = input.patch && typeof input.patch === 'object' ? input.patch : {}
  const keys = Object.keys(patch)
  if (!keys.length) {
    return {ok:true as const,code:current.missingFields.length?'FIELDS_MISSING':'OK',state,card:clone(current),missingFields:[...current.missingFields],issues:[] as any[]}
  }
  for (const k of keys) {
    if (k === '__proto__' || k === 'constructor' || k === 'prototype' ||
        isForbiddenFieldKey(k) || !Object.prototype.hasOwnProperty.call(template.schema.properties,k)) {
      return {ok:false as const,code:'UNKNOWN_FIELD',state,card:clone(current),missingFields:[...current.missingFields],issues:[{path:k,code:'UNKNOWN_FIELD'}]}
    }
    if (!matchesFieldSchema(template.schema.properties[k]!,patch[k])) {
      return {ok:false as const,code:'INVALID_FIELD_VALUE',state,card:clone(current),missingFields:[...current.missingFields],issues:[{path:k,code:'INVALID_VALUE'}]}
    }
  }

  const cap = inspectR14Capability(input.r14)
  const next = clone(state)
  const card = next.proposals.find(c => c.proposalId === input.proposalId)!
  if (cap.connected && card.r14Doc && input.r14) {
    try {
      const requestId = input.requestId ?? `edit:${card.proposalId}:${card.r14Doc.revision}:${sha256(patch).slice(0,10)}`
      const fieldSources: Record<string,string> = {}
      for (const k of keys) fieldSources[k] = 'user'
      const res = input.r14.reduceProposal!({
        proposal: card.r14Doc,
        event: {kind:'edit',requestId,expectedRevision:card.r14Doc.revision,patch:clone(patch),fieldSources},
        now: input.now,
        policy: policyFor(card.templateId),
      })
      const blocking = (res.issues ?? []).filter((i:any) => i?.code !== 'REQUIRED')
      if (blocking.length || !res.next) {
        return {ok:false as const,code:'PROPOSAL_EDIT_REJECTED',state,card:clone(current),missingFields:[...current.missingFields],issues:blocking}
      }
      card.r14Doc = res.next
      card.values = clone(res.next.values)
      card.fieldSources = clone(res.next.fieldSources)
    } catch {
      return {ok:false as const,code:'PROPOSAL_EDIT_REJECTED',state,card:clone(current),missingFields:[...current.missingFields],issues:[{code:'R14_EDIT_FAILED'}]}
    }
  } else {
    for (const k of keys) {
      card.values[k] = clone(patch[k])
      card.fieldSources[k] = 'user'
    }
  }
  card.missingFields = current.action === 'CREATE' ? missingAndInvalidFields(template,card.values) : []
  card.revision += 1
  next.audit.push({kind:'proposal-edit',proposalId:card.proposalId,now:input.now,fields:keys})
  return {
    ok:true as const,code:card.missingFields.length?'FIELDS_MISSING':'OK',state:next,card:clone(card),
    missingFields:[...card.missingFields],issues:[] as any[],
  }
}

export function confirmProposal(state: ChatState, input: {
  proposalId: string, now: number, auth: AuthContext, r14?: R14Bindings|null,
  confirmationId?: string, visibleTasks?: VisibleTask[], taskPort?: TaskPort,
}) {
  const cap = inspectR14Capability(input.r14)
  const base = {dispatched:false as const,trainingTriggered:false as const}
  const fail = (code: string, st: ChatState = state, card: ProposalCard|null = null, extra: Record<string,unknown> = {}) => ({
    ok:false as const,code,state:st,card:card ? clone(card) : null,
    duplicate:false as const,created:false as const,openedExisting:false as const,
    completion:cap.completion,r14Connected:cap.connected,issues:[] as any[],...base,...extra,
  })

  const initialCard = state.proposals.find(c => c.proposalId === input.proposalId)
  if (!initialCard) return fail('PROPOSAL_NOT_FOUND')

  const authCheck = checkScopeAuth(input.auth,state.projectId,state.versionId,input.now)
  if (!authCheck.ok) {
    let st = state
    if (authCheck.code === 'AUTH_REVOKED' && initialCard.userId === input.auth?.userId && initialCard.status === 'pending') {
      st = markCard(state,input.proposalId,'invalidated','AUTH_REVOKED')
      st.audit.push({kind:'proposal-invalidated',proposalId:input.proposalId,reason:'AUTH_REVOKED',now:input.now})
    }
    const c = st.proposals.find(p => p.proposalId === input.proposalId) ?? null
    return fail(authCheck.code,st,c)
  }
  if (initialCard.userId !== input.auth.userId) return fail('AUTH_DENIED')
  if (initialCard.projectId !== state.projectId || initialCard.versionId !== state.versionId) return fail('PROJECT_FORBIDDEN')

  // Grant identity must still match the authorization that created the proposal.
  if (initialCard.grantId !== input.auth.grantId || initialCard.grantEpoch !== input.auth.epoch) {
    let st = state
    if (initialCard.status === 'pending') {
      st = markCard(state,input.proposalId,'invalidated','AUTH_GRANT_CHANGED')
      st.audit.push({kind:'proposal-invalidated',proposalId:input.proposalId,reason:'AUTH_GRANT_CHANGED',now:input.now})
    }
    const c = st.proposals.find(p => p.proposalId === input.proposalId) ?? null
    return fail('AUTH_GRANT_CHANGED',st,c)
  }

  // Duplicate confirmation is idempotent by proposal identity: returns the SAME Task, never calls port twice.
  if (initialCard.status === 'consumed') {
    return {
      ok:true as const,code:'ALREADY_OPENED',state,card:clone(initialCard),
      taskId:initialCard.openedTaskId,taskKey:initialCard.openedTaskKey ? clone(initialCard.openedTaskKey) : undefined,
      duplicate:true as const,created:false as const,
      openedExisting:initialCard.action === 'OPEN_EXISTING',
      completion:initialCard.completion,r14Connected:initialCard.r14Connected,
      ...base,
    }
  }
  if (initialCard.status === 'expired' || (initialCard.status === 'pending' && input.now >= initialCard.expiresAt)) {
    const st = initialCard.status === 'expired' ? state : markCard(state,input.proposalId,'expired')
    return fail('PROPOSAL_EXPIRED',st,st.proposals.find(c=>c.proposalId===input.proposalId) ?? null)
  }
  if (initialCard.status === 'invalidated') return fail('PROPOSAL_INVALIDATED',state,initialCard)
  if (initialCard.status === 'cancelled') return fail('PROPOSAL_CANCELLED',state,initialCard)

  const template = PROPOSAL_TEMPLATES[initialCard.templateId]

  if (initialCard.action === 'OPEN_EXISTING') {
    const visible = input.visibleTasks
    if (initialCard.dispatchBlock === 'TARGET_NOT_VISIBLE') return fail('TARGET_NOT_VISIBLE',state,initialCard)
    if (!initialCard.targetTaskId) return fail('TARGET_NOT_VISIBLE',state,initialCard)
    if (visible && !visible.some(v => v.id === initialCard.targetTaskId)) {
      return fail('TARGET_NOT_VISIBLE',state,initialCard)
    }
  } else {
    const missing = missingAndInvalidFields(template,initialCard.values)
    if (missing.length) return fail('MISSING_FIELDS',state,{...initialCard,missingFields:missing}, {issues:missing.map(m=>({path:m,code:'REQUIRED'}))})
  }

  // R14 reduceProposal preview -> confirm path for new task proposals.
  let r14CreateIntent: Record<string,any>|undefined
  let nextR14Doc: Record<string,any>|undefined
  if (input.r14 && cap.connected && initialCard.action === 'CREATE') {
    if (!initialCard.r14Doc) return fail('PROPOSAL_REJECTED',state,initialCard)
    try {
      const policy = policyFor(initialCard.templateId)
      let doc = initialCard.r14Doc
      if (doc.status !== 'previewed') {
        const pv = input.r14.reduceProposal!({
          proposal:doc,
          event:{kind:'preview',requestId:`preview:${initialCard.proposalId}:${doc.revision+1}`,expectedRevision:doc.revision,reviewRef:`review:${initialCard.proposalId}:${doc.revision+1}`},
          now:input.now,policy,
        })
        if (pv?.issues?.length || !pv?.next || pv.next.status !== 'previewed') {
          return fail('MISSING_FIELDS',state,initialCard,{issues:pv?.issues ?? []})
        }
        doc = pv.next
      }
      const cf = input.r14.reduceProposal!({
        proposal:doc,
        event:{
          kind:'confirm',
          requestId:input.confirmationId ? `confirm:${initialCard.proposalId}:${input.confirmationId}` : `confirm:${initialCard.proposalId}:${doc.revision}`,
          expectedRevision:doc.revision,reviewRef:doc.review?.ref,
        },
        now:input.now,policy,
      })
      if (cf?.issues?.length || !cf?.createIntent || cf.next?.status !== 'consumed') {
        return fail('PROPOSAL_REJECTED',state,initialCard,{issues:cf?.issues ?? []})
      }
      r14CreateIntent = clone(cf.createIntent)
      nextR14Doc = clone(cf.next)

      // R14 task-policy guard: created task lands in waitingUser (never auto-dispatched).
      const guard = input.r14.guardTransition!({
        instance:{taskId:'pending-open',revision:0,phase:'active'},
        event:{taskId:'pending-open',kind:'ask',expectedRevision:0},
        template:{transitions:[{from:'active',kind:'ask',to:'waitingUser'}]},
        evidence:[],now:input.now,
      })
      if (guard?.allowed !== true || guard?.nextPhase !== 'waitingUser') {
        return fail('GUARD_DENIED',state,initialCard)
      }
    } catch {
      return fail('PROPOSAL_REJECTED',state,initialCard,{issues:[{code:'R14_CONFIRM_FAILED'}]})
    }
  }

  const next = clone(state)
  const card = next.proposals.find(c => c.proposalId === input.proposalId)!
  const idempotencyKey = r14CreateIntent?.idempotencyKey
    ? String(r14CreateIntent.idempotencyKey)
    : (initialCard.action === 'OPEN_EXISTING' ? `open-existing:${card.proposalId}` : `create:${card.proposalId}`)

  let openedTaskId: string
  let rawTaskKey: {projectId:string,versionId:string,phase:typeof template.phase,taskId:string}
  let created = false

  if (card.action === 'OPEN_EXISTING') {
    const targetId = card.targetTaskId!
    const visibleEntry = input.visibleTasks?.find(v => v.id === targetId)
    openedTaskId = targetId
    rawTaskKey = {projectId:state.projectId,versionId:state.versionId,phase:template.phase,taskId:targetId}
    input.taskPort?.openExisting?.({
      idempotencyKey,targetTaskId:targetId,taskId:targetId,proposalId:card.proposalId,
      expectedRevision:card.expectedRevision ?? visibleEntry?.revision,
      readOnly:true,autoStart:false,trainingRequested:false,
    })
  } else {
    const candidateTaskId = 'task_' + sha256({projectId:state.projectId,proposalId:card.proposalId}).slice(0,24)
    rawTaskKey = {projectId:state.projectId,versionId:state.versionId,phase:template.phase,taskId:candidateTaskId}
    const ret = input.taskPort?.createOrGet?.({
      idempotencyKey,taskId:candidateTaskId,taskKey:{...rawTaskKey},proposalId:card.proposalId,
      values:clone(card.values),initialStatus:'waitingUser',autoStart:false,trainingRequested:false,
    })
    openedTaskId = ret && typeof ret.taskId === 'string' && ret.taskId ? ret.taskId : candidateTaskId
    rawTaskKey = {...rawTaskKey,taskId:openedTaskId}
    created = true
  }
  const parsedKey = parseTaskKey(rawTaskKey)
  if (!parsedKey.ok) return fail('INVALID_TASK_KEY',state,initialCard)
  const openedTaskKey: TaskKey = parsedKey.value

  const alreadyRecorded = next.tasks.some(t => t.proposalId === card.proposalId)
  if (!alreadyRecorded) {
    next.tasks.push({
      taskId:openedTaskId,
      taskKey:clone(openedTaskKey),
      proposalId:card.proposalId,
      userId:card.userId,
      projectId:state.projectId,
      versionId:state.versionId,
      values:clone(card.values),
      initialStatus:'waitingUser',
      status:'waitingUser',
      action:card.action,
      openedAt:input.now,
      idempotencyKey,
      autoStart:false,
    })
  }

  card.status = 'consumed'
  card.consumedAt = input.now
  card.openedTaskId = openedTaskId
  card.openedTaskKey = clone(openedTaskKey)
  if (r14CreateIntent) card.r14CreateIntent = r14CreateIntent
  if (nextR14Doc) card.r14Doc = nextR14Doc
  next.audit.push({kind:'task-opened',proposalId:card.proposalId,taskId:openedTaskId,now:input.now,created,r14Connected:cap.connected})

  return {
    ok:true as const,
    code:card.action === 'OPEN_EXISTING' ? 'TASK_OPENED' : 'TASK_CREATED',
    state:next,
    card:clone(card),
    taskId:openedTaskId,
    taskKey:clone(openedTaskKey),
    duplicate:false as const,
    created,
    openedExisting:card.action === 'OPEN_EXISTING',
    completion:card.completion,
    r14Connected:card.r14Connected,
    ...base,
  }
}

export function listProjectProposals(state: ChatState, input: {auth:AuthContext,now:number,projectId?:string}) {
  const projectId = input.projectId ?? state.projectId
  if (!input.auth || !Array.isArray(input.auth.projectIds) || !input.auth.projectIds.includes(projectId)) return []
  return clone(state.proposals
    .filter(c => c.userId === input.auth.userId && c.projectId === projectId && c.versionId === input.auth.versionId)
    .map(c => (c.status === 'pending' && input.now >= c.expiresAt ? {...c,status:'expired' as const} : c)))
}

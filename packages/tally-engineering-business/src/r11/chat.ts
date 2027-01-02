// R11-F01 Task Chat proposal session state machine (remediated after Round-1 review).
// Pure deterministic state transitions except explicit awaited TaskPort calls in confirmProposal.
// Proposals only become Tasks through an explicit caller-supplied TaskPort; no port or a failed/rejected
// port NEVER consumes a card and NEVER fabricates TASK_CREATED / TASK_OPENED. Never dispatches or trains.
import {sha256} from '../../../tally-contracts/src/r11/common.ts'
import {parseTaskKey,PHASES} from '../../../tally-contracts/src/index.ts'
import type {Phase,TaskKey} from '../../../tally-contracts/src/index.ts'
import {resolveR14Adapter,isForbiddenFieldKey} from './r14.ts'
import {PROPOSAL_TEMPLATES,TEMPLATE_DEFINITION_IDS,getTemplate,matchesFieldSchema,missingAndInvalidFields} from './templates.ts'
import type {
  AuthContext,ChatState,KnownVisibleTask,ProposalCard,ProposalStatus,R14CapabilityReport,
  TaskPort,TemplateId,VisibleTask,
} from './types.ts'

export const CHAT_SCHEMA_VERSION = 1 as const
export const DEFAULT_PROPOSAL_TTL_MS = 30*60*1000

const clone = <T,>(v:T):T => structuredClone(v)
const R14_PHASES = new Set(['active','waitingUser','waitingExternal','waitingPrerequisite','failedRecoverable','completed','cancelled'])
const TALLY_PHASES = new Set<string>(PHASES)

export function isValidNow(now: unknown): now is number {
  return typeof now === 'number' && Number.isSafeInteger(now) && now >= 0
}

export function isValidGrant(auth: AuthContext|undefined|null): boolean {
  return !!auth && typeof auth.grantId === 'string' && auth.grantId.trim().length > 0 &&
    Number.isSafeInteger(auth.epoch) && (auth.epoch as number) >= 0
}

export function createChatState(init: {projectId:string,versionId:string,timeZone?:string,proposalTtlMs?:number}): ChatState {
  const ttl = Number.isSafeInteger(init.proposalTtlMs) && (init.proposalTtlMs as number) > 0
    ? init.proposalTtlMs as number : DEFAULT_PROPOSAL_TTL_MS
  return {
    schemaVersion: CHAT_SCHEMA_VERSION,
    projectId: init.projectId,
    versionId: init.versionId,
    timeZone: init.timeZone ?? 'UTC',
    proposalTtlMs: ttl,
    proposals: [],
    messages: [],
    summaries: [],
    tasks: [],
    visibleTasks: {},
    revokedSourceIds: [],
    revokedSources: [],
    audit: [],
  }
}

export function checkScopeAuth(auth: AuthContext|undefined|null, projectId: string, versionId: string, now?: number):
  {ok:true}|{ok:false,code:string} {
  if (now !== undefined && !isValidNow(now)) return {ok:false,code:'INVALID_TIME'}
  if (!auth || typeof auth.userId !== 'string' || !auth.userId) return {ok:false,code:'AUTH_DENIED'}
  if (auth.revoked === true) return {ok:false,code:'AUTH_REVOKED'}
  if (!isValidGrant(auth)) return {ok:false,code:'AUTH_GRANT_INVALID'}
  if (auth.expiresAt !== undefined && (!Number.isFinite(auth.expiresAt) || (now !== undefined && now >= auth.expiresAt))) {
    return {ok:false,code:'AUTH_REVOKED'}
  }
  if (!Array.isArray(auth.projectIds) || !auth.projectIds.includes(projectId)) return {ok:false,code:'PROJECT_FORBIDDEN'}
  if (auth.versionId !== versionId) return {ok:false,code:'VERSION_MISMATCH'}
  return {ok:true}
}

function normalizeKnownVisible(list: VisibleTask[]|undefined): Record<string,KnownVisibleTask> {
  const out: Record<string,KnownVisibleTask> = {}
  for (const v of list ?? []) {
    if (!v || typeof v.id !== 'string' || !v.id || v.id === '__proto__' || v.id === 'constructor') continue
    out[v.id] = {
      id: v.id,
      revision: Number.isSafeInteger(v.revision) && (v.revision as number) >= 0 ? v.revision as number : 0,
      phase: typeof v.phase === 'string' && v.phase ? v.phase : 'active',
      ...(typeof v.status === 'string' && v.status ? {status: v.status} : {}),
      allowedOps: Array.isArray(v.allowedOps) ? v.allowedOps.filter(x => typeof x === 'string') : ['continue','read'],
      ...(typeof v.projectPhase === 'string' && TALLY_PHASES.has(v.projectPhase) ? {projectPhase: v.projectPhase} : {}),
    }
  }
  return out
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

// Splits on ; ； 。 newline, Chinese comma '，', English conjunction ' and ' (whitespace-delimited so
// words like 'brand' never split), and Chinese connectors 然后/另外. Spans always tile [0, text.length]
// contiguously so R14 planRoutes coverage validation passes.
function segmentText(text: string, visibleTasks: VisibleTask[]|undefined, currentTaskId: string|undefined): Segment[] {
  const ranges: Array<[number,number]> = []
  const re = /[;；。\n，,]+|\s+and\s+|然后|另外/gi
  let cursor = 0
  for (const m of text.matchAll(re)) {
    const s = m.index ?? 0
    const e = s + m[0].length
    if (s > cursor && text.slice(cursor,s).trim()) ranges.push([cursor,s])
    cursor = Math.max(cursor,e)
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

function pickSchemaValues(templateId: TemplateId, values: Record<string,unknown>, fieldSources: Record<string,string>):
  {values:Record<string,unknown>,fieldSources:Record<string,string>} {
  const tpl = PROPOSAL_TEMPLATES[templateId]
  const vOut: Record<string,unknown> = {}
  const sOut: Record<string,string> = {}
  for (const k of Object.keys(tpl.schema.properties)) {
    if (Object.prototype.hasOwnProperty.call(values,k) && values[k] !== undefined) {
      vOut[k] = clone(values[k])
      sOut[k] = typeof fieldSources[k] === 'string' && fieldSources[k] ? fieldSources[k] : 'user'
    }
  }
  return {values:vOut,fieldSources:sOut}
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

// Produces a clean draft R14 proposal document whose values/fieldSources mirror the card's values.
function toDraftR14Doc(card: ProposalCard, baseDoc?: Record<string,any>): Record<string,any> {
  const template = PROPOSAL_TEMPLATES[card.templateId]
  const picked = pickSchemaValues(card.templateId,card.values,card.fieldSources)
  const base: Record<string,any> = baseDoc ? clone(baseDoc) : {}
  const doc: Record<string,any> = {
    id: card.proposalId,
    revision: Number.isSafeInteger(base.revision) && base.revision >= 0 ? base.revision : 0,
    definitionRef: template.definitionId,
    schemaVersion: '1',
    source: {messageId: card.messageId,key: card.partKey},
    values: picked.values,
    fieldSources: picked.fieldSources,
    expiresAt: card.expiresAt,
    status: 'draft',
    contextVersion: typeof base.contextVersion === 'string' && base.contextVersion ? base.contextVersion : card.contextVersion,
  }
  if (Array.isArray(base.receipts)) doc.receipts = clone(base.receipts).slice(-32)
  if (base.derivedFrom !== undefined) doc.derivedFrom = clone(base.derivedFrom)
  return doc
}

export function submitChatInput(state: ChatState, input: {
  messageId: string, text: string, now: number, auth: AuthContext, r14?: import('./types.ts').R14Bindings|null,
  visibleTasks?: VisibleTask[], currentTaskId?: string, defaults?: Record<string,unknown>, ttlMs?: number,
}) {
  const adapter = resolveR14Adapter(input.r14)
  let cap = adapter.report
  const deny = (code: string) => ({
    ok:false as const,code,state,cards:[] as ProposalCard[],proposalIds:[] as string[],
    capability: cap,completion: cap.completion,r14Connected: cap.connected,partial: !cap.connected,
    dispatched:false as const,trainingTriggered:false as const,
  })
  if (!isValidNow(input.now)) return deny('INVALID_TIME')
  if (typeof input.messageId !== 'string' || !input.messageId.trim() || input.messageId.length > 256 ||
      typeof input.text !== 'string' || !input.text.trim()) return deny('INVALID_INPUT')
  const authCheck = checkScopeAuth(input.auth,state.projectId,state.versionId,input.now)
  if (!authCheck.ok) return deny(authCheck.code)

  const digest = sha256({messageId:input.messageId,text:input.text,versionId:state.versionId})
  // Message idempotency is scoped to (messageId, userId, projectId, versionId): another user reusing the
  // same client messageId string never collides with this user's message.
  const existingMsg = state.messages.find(m =>
    m.messageId === input.messageId && m.userId === input.auth.userId &&
    m.projectId === state.projectId && m.versionId === state.versionId)
  if (existingMsg) {
    if (existingMsg.digest !== digest || existingMsg.grantId !== input.auth.grantId || existingMsg.grantEpoch !== input.auth.epoch) {
      return deny('MESSAGE_CONFLICT')
    }
    const cards = state.proposals.filter(c =>
      c.messageId === input.messageId && c.userId === input.auth.userId &&
      c.grantId === input.auth.grantId && c.grantEpoch === input.auth.epoch && c.origin === 'chat')
    return {
      ok:true as const,code:'ALREADY_RECORDED',state,cards: clone(cards),proposalIds: cards.map(c=>c.proposalId),
      capability: cap,completion: cap.completion,r14Connected: cap.connected,partial: !cap.connected,
      dispatched:false as const,trainingTriggered:false as const,
    }
  }

  const segments = segmentText(input.text,input.visibleTasks,input.currentTaskId)
  if (!segments.length) return deny('EMPTY_INTENT')

  let rowsByKey: Map<string,any>|null = null
  if (cap.connected && adapter.fns.planRoutes) {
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
      const plan = adapter.fns.planRoutes(planInput)
      if (!plan || plan.v !== 1 || !Array.isArray(plan.rows) || plan.rows.length !== segments.length) {
        throw new Error('R14_PLAN_SHAPE')
      }
      rowsByKey = new Map(plan.rows.map((r:any) => [r.key,r]))
    } catch {
      rowsByKey = null
      cap = fallbackCapability(cap,'PLAN_ROUTES_RUNTIME_FAILED')
    }
  }

  const next = clone(state)
  if (Array.isArray(input.visibleTasks)) next.visibleTasks = normalizeKnownVisible(input.visibleTasks)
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
    const local = localPrefill(template.schema,extracted,defs)
    const values = local.values, fieldSources = local.fieldSources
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
  visibleTasks?: VisibleTask[], ttlMs?: number, r14?: import('./types.ts').R14Bindings|null,
}) {
  const cap = resolveR14Adapter(input.r14).report
  const base = {manualEntryAvailable:true as const,completion:cap.completion,r14Connected:cap.connected}
  if (!isValidNow(input.now)) return {ok:false as const,code:'INVALID_TIME',state,missingFields:[] as string[],...base}
  const authCheck = checkScopeAuth(input.auth,state.projectId,state.versionId,input.now)
  if (!authCheck.ok) return {ok:false as const,code:authCheck.code,state,missingFields:[] as string[],...base}
  if (input.entryId !== undefined && (typeof input.entryId !== 'string' || !input.entryId.trim() || input.entryId.length > 256)) {
    return {ok:false as const,code:'INVALID_ENTRY_ID',state,missingFields:[] as string[],...base}
  }
  const template = getTemplate(input.templateId)
  if (!template) return {ok:false as const,code:'UNKNOWN_TEMPLATE',state,missingFields:[] as string[],...base}
  const rawFields = input.fields && typeof input.fields === 'object' && !Array.isArray(input.fields) ? input.fields : {}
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
    grantId:input.auth.grantId,grantEpoch:input.auth.epoch,
    templateId:template.templateId,targetTaskId:targetTaskId ?? '',
  }
  // Disjoint namespaces for entryId mode vs content-addressed mode: cannot collide by JSON shape.
  if (input.entryId !== undefined) {
    hashInput.keyKind = 'entry-id'
    hashInput.entryId = input.entryId
  } else {
    hashInput.keyKind = 'content-addressed'
    hashInput.values = values
  }
  const proposalId = 'man_' + sha256(hashInput).slice(0,32)

  // Conflict: reusing an existing manual entryId under the same user+grant scope with different values
  // or template is a conflict (never silently return stale values and never create a second same-entry card).
  if (input.entryId !== undefined) {
    const sameEntry = state.proposals.find(c =>
      c.origin === 'manual' && c.entryId === input.entryId &&
      c.userId === input.auth.userId && c.projectId === state.projectId && c.versionId === state.versionId &&
      c.grantId === input.auth.grantId && c.grantEpoch === input.auth.epoch)
    if (sameEntry && (
      sameEntry.templateId !== template.templateId ||
      (sameEntry.targetTaskId ?? '') !== (targetTaskId ?? '') ||
      sha256(sameEntry.values) !== sha256(values)
    )) {
      return {ok:false as const,code:'ENTRY_ID_CONFLICT',card:clone(sameEntry),state,missingFields:[...sameEntry.missingFields],...base}
    }
  }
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
  // Manual cards carry a card-unique synthetic messageId that is never joined to chat messages by prefix.
  const card: ProposalCard = {
    schemaVersion: CHAT_SCHEMA_VERSION,
    proposalId,
    revision: 0,
    userId: input.auth.userId,
    projectId: state.projectId,
    versionId: state.versionId,
    timeZone: state.timeZone,
    messageId: 'manual-card:'+proposalId,
    ...(input.entryId !== undefined ? {entryId: input.entryId} : {}),
    partKey: 'manual',
    partIndex: 0,
    span: [0,1],
    fragment: String(values.goal ?? values.source ?? template.label.zh),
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
      proposalId,definitionId:template.definitionId,messageId:'manual-card:'+proposalId,partKey:'manual',
      values,fieldSources,expiresAt,contextVersion,
    })} : {}),
  }
  const next = clone(state)
  if (Array.isArray(input.visibleTasks)) next.visibleTasks = normalizeKnownVisible(input.visibleTasks)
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
  if (card.status === 'pending' && (!Number.isSafeInteger(card.expiresAt) || now >= card.expiresAt)) {
    return {error:'PROPOSAL_EXPIRED',mark:'expired'}
  }
  if (card.status === 'expired') return {error:'PROPOSAL_EXPIRED'}
  if (card.status === 'cancelled') return {error:'PROPOSAL_CANCELLED'}
  if (card.status === 'invalidated') return {error:'PROPOSAL_INVALIDATED'}
  if (card.status === 'consumed') return {error:'PROPOSAL_ALREADY_CONSUMED'}
  if (card.grantId !== auth.grantId || card.grantEpoch !== auth.epoch) {
    return {error:'AUTH_GRANT_CHANGED',mark:'invalidated',invalidReason:'AUTH_GRANT_CHANGED'}
  }
  return {card}
}

function markCard(state: ChatState, proposalId: string, status: ProposalStatus, invalidReason?: string): ChatState {
  const next = clone(state)
  const card = next.proposals.find(c => c.proposalId === proposalId)!
  card.status = status
  if (invalidReason) card.invalidReason = invalidReason
  if (status === 'expired' && card.r14Doc) card.r14Doc.status = 'expired'
  return next
}

export function fillProposalFields(state: ChatState, input: {
  proposalId: string, patch: Record<string,unknown>, now: number, auth: AuthContext,
  r14?: import('./types.ts').R14Bindings|null, requestId?: string,
}) {
  const cap = resolveR14Adapter(input.r14).report
  if (!isValidNow(input.now)) {
    const c = state.proposals.find(p=>p.proposalId===input.proposalId) ?? null
    return {ok:false as const,code:'INVALID_TIME',state,card:c,missingFields:c?.missingFields ?? [],issues:[] as any[],
      r14Connected:c?.r14Connected ?? cap.connected,completion:c?.completion ?? cap.completion}
  }
  const authCheck = checkScopeAuth(input.auth,state.projectId,state.versionId,input.now)
  if (!authCheck.ok) {
    let nextState = state
    if (authCheck.code === 'AUTH_REVOKED') {
      const c = state.proposals.find(p => p.proposalId === input.proposalId)
      if (c && c.userId === input.auth?.userId && c.status === 'pending') {
        nextState = markCard(state,input.proposalId,'invalidated','AUTH_REVOKED')
      }
    }
    const c = nextState.proposals.find(p=>p.proposalId===input.proposalId) ?? null
    return {ok:false as const,code:authCheck.code,state:nextState,card:c,missingFields:c?.missingFields ?? [],issues:[] as any[],
      r14Connected:c?.r14Connected ?? cap.connected,completion:c?.completion ?? cap.completion}
  }
  const found = findMutableCard(state,input.proposalId,input.now,input.auth)
  if ('error' in found) {
    let nextState = state
    if (found.mark === 'expired') nextState = markCard(state,input.proposalId,'expired')
    else if (found.mark === 'invalidated') nextState = markCard(state,input.proposalId,'invalidated',found.invalidReason)
    const updated = nextState.proposals.find(c => c.proposalId === input.proposalId) ?? null
    return {ok:false as const,code:found.error,state:nextState,card:updated,missingFields:updated?.missingFields ?? [],issues:[] as any[],
      r14Connected:updated?.r14Connected ?? cap.connected,completion:updated?.completion ?? cap.completion}
  }
  const current = found.card
  const template = PROPOSAL_TEMPLATES[current.templateId]
  const patch = input.patch && typeof input.patch === 'object' ? input.patch : {}
  const keys = Object.keys(patch)
  if (!keys.length) {
    return {ok:true as const,code:current.missingFields.length?'FIELDS_MISSING':'OK',state,card:clone(current),
      missingFields:[...current.missingFields],issues:[] as any[],r14Connected:current.r14Connected,completion:current.completion}
  }
  for (const k of keys) {
    if (k === '__proto__' || k === 'constructor' || k === 'prototype' ||
        isForbiddenFieldKey(k) || !Object.prototype.hasOwnProperty.call(template.schema.properties,k)) {
      return {ok:false as const,code:'UNKNOWN_FIELD',state,card:clone(current),missingFields:[...current.missingFields],
        issues:[{path:k,code:'UNKNOWN_FIELD'}],r14Connected:current.r14Connected,completion:current.completion}
    }
    if (!matchesFieldSchema(template.schema.properties[k]!,patch[k])) {
      return {ok:false as const,code:'INVALID_FIELD_VALUE',state,card:clone(current),missingFields:[...current.missingFields],
        issues:[{path:k,code:'INVALID_VALUE'}],r14Connected:current.r14Connected,completion:current.completion}
    }
  }

  const adapter = resolveR14Adapter(input.r14)
  const next = clone(state)
  const card = next.proposals.find(c => c.proposalId === input.proposalId)!

  if (adapter.report.connected && adapter.fns.reduceProposal) {
    try {
      const doc = toDraftR14Doc(current,card.r14Doc)
      const requestId = input.requestId ?? `edit:${card.proposalId}:${doc.revision}:${sha256(patch).slice(0,10)}`
      const fieldSources: Record<string,string> = {}
      for (const k of keys) fieldSources[k] = 'user'
      const res = adapter.fns.reduceProposal({
        proposal: doc,
        event: {kind:'edit',requestId,expectedRevision:doc.revision,patch:clone(patch),fieldSources},
        now: input.now,
        policy: policyFor(card.templateId),
      })
      const blocking = (res.issues ?? []).filter((i:any) => i?.code !== 'REQUIRED')
      if (blocking.length || !res.next) {
        return {ok:false as const,code:'PROPOSAL_EDIT_REJECTED',state,card:clone(current),missingFields:[...current.missingFields],
          issues:blocking,r14Connected:current.r14Connected,completion:current.completion}
      }
      card.r14Doc = clone(res.next)
      card.values = clone(res.next.values)
      card.fieldSources = clone(res.next.fieldSources)
      card.r14Connected = true
      card.mode = 'R14_1'
      card.completion = 'CONNECTED_R14_1'
    } catch {
      return {ok:false as const,code:'PROPOSAL_EDIT_REJECTED',state,card:clone(current),missingFields:[...current.missingFields],
        issues:[{code:'R14_EDIT_FAILED'}],r14Connected:current.r14Connected,completion:current.completion}
    }
  } else {
    // Manual mode: apply locally AND keep any existing r14Doc values/fieldSources synchronized.
    for (const k of keys) {
      card.values[k] = clone(patch[k])
      card.fieldSources[k] = 'user'
    }
    if (card.r14Doc) {
      card.r14Doc = toDraftR14Doc(card,card.r14Doc)
    }
    card.r14Connected = false
    card.mode = 'MANUAL_FALLBACK'
    card.completion = 'PARTIAL_NO_R14'
  }
  card.missingFields = current.action === 'CREATE' ? missingAndInvalidFields(template,card.values) : []
  card.revision += 1
  next.audit.push({kind:'proposal-edit',proposalId:card.proposalId,now:input.now,fields:keys,mode:card.mode})
  return {
    ok:true as const,code:card.missingFields.length?'FIELDS_MISSING':'OK',state:next,card:clone(card),
    missingFields:[...card.missingFields],issues:[] as any[],
    r14Connected:card.r14Connected,completion:card.completion,
  }
}

function extractPortTaskId(ret: unknown): string|undefined {
  if (typeof ret === 'string') return ret.trim() ? ret : undefined
  if (ret && typeof ret === 'object') {
    const r = ret as Record<string,unknown>
    if (typeof r.taskId === 'string' && r.taskId.trim()) return r.taskId
    if (typeof r.id === 'string' && r.id.trim()) return r.id
  }
  return undefined
}

export async function confirmProposal(state: ChatState, input: {
  proposalId: string, now: number, auth: AuthContext, r14?: import('./types.ts').R14Bindings|null,
  confirmationId?: string, visibleTasks?: VisibleTask[], taskPort?: TaskPort|null,
}): Promise<{
  ok: boolean, code: string, state: ChatState, card: ProposalCard|null,
  taskId?: string, taskKey?: TaskKey, duplicate: boolean, created: boolean, openedExisting: boolean,
  completion: string, r14Connected: boolean, dispatched: false, trainingTriggered: false, issues?: any[],
}> {
  const adapter = resolveR14Adapter(input.r14)
  const cap = adapter.report
  const base = {dispatched:false as const,trainingTriggered:false as const}

  const fail = (code: string, st: ChatState = state, card: ProposalCard|null = null,
    modeInfo?: {r14Connected:boolean,completion:string}, extra: Record<string,unknown> = {}) => ({
    ok:false as const,code,state:st,card:card ? clone(card) : null,
    duplicate:false as const,created:false as const,openedExisting:false as const,
    completion:modeInfo ? modeInfo.completion : (card ? card.completion : cap.completion),
    r14Connected:modeInfo ? modeInfo.r14Connected : (card ? card.r14Connected : cap.connected),
    issues:[] as any[],...base,...extra,
  })

  if (!isValidNow(input.now)) return fail('INVALID_TIME')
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

  if (initialCard.grantId !== input.auth.grantId || initialCard.grantEpoch !== input.auth.epoch) {
    let st = state
    if (initialCard.status === 'pending') {
      st = markCard(state,input.proposalId,'invalidated','AUTH_GRANT_CHANGED')
      st.audit.push({kind:'proposal-invalidated',proposalId:input.proposalId,reason:'AUTH_GRANT_CHANGED',now:input.now})
    }
    const c = st.proposals.find(p => p.proposalId === input.proposalId) ?? null
    return fail('AUTH_GRANT_CHANGED',st,c)
  }

  // Replay of an already consumed proposal returns its stored Task receipt without touching the port.
  if (initialCard.status === 'consumed') {
    return {
      ok:true as const,code:'ALREADY_OPENED',state,card:clone(initialCard),
      ...(initialCard.openedTaskId ? {taskId:initialCard.openedTaskId} : {}),
      ...(initialCard.openedTaskKey ? {taskKey:clone(initialCard.openedTaskKey)} : {}),
      duplicate:true as const,created:false as const,
      openedExisting:initialCard.action === 'OPEN_EXISTING',
      completion:initialCard.completion,r14Connected:initialCard.r14Connected,
      ...base,
    }
  }
  if (initialCard.status === 'expired' ||
      (initialCard.status === 'pending' && (!Number.isSafeInteger(initialCard.expiresAt) || input.now >= initialCard.expiresAt))) {
    const st = initialCard.status === 'expired' ? state : markCard(state,input.proposalId,'expired')
    return fail('PROPOSAL_EXPIRED',st,st.proposals.find(c=>c.proposalId===input.proposalId) ?? null)
  }
  if (initialCard.status === 'invalidated') return fail('PROPOSAL_INVALIDATED',state,initialCard)
  if (initialCard.status === 'cancelled') return fail('PROPOSAL_CANCELLED',state,initialCard)

  const template = PROPOSAL_TEMPLATES[initialCard.templateId]
  let receiptPhase: string = 'waitingUser'
  let receiptStatus: string = 'waitingUser'
  let openExpectedRevision: number|undefined
  let openProjectPhase: Phase = template.phase

  if (initialCard.action === 'OPEN_EXISTING') {
    const effectiveVisible = Array.isArray(input.visibleTasks) ? normalizeKnownVisible(input.visibleTasks) : state.visibleTasks
    const targetId = initialCard.targetTaskId
    const visibleEntry = targetId ? effectiveVisible[targetId] : undefined
    // Default deny unless target is explicitly present in current visibility information and not blocked.
    if (initialCard.dispatchBlock === 'TARGET_NOT_VISIBLE' || !targetId || !visibleEntry) {
      return fail('TARGET_NOT_VISIBLE',state,initialCard)
    }
    if (visibleEntry) {
      // Real target lifecycle phase and status (never hardcode waitingUser/template phase on existing task).
      receiptPhase = visibleEntry.phase
      receiptStatus = visibleEntry.status ?? visibleEntry.phase
      openExpectedRevision = visibleEntry.revision
      if (visibleEntry.projectPhase && TALLY_PHASES.has(visibleEntry.projectPhase)) {
        openProjectPhase = visibleEntry.projectPhase as Phase
      }
    } else {
      receiptPhase = 'active'
      receiptStatus = 'active'
      openExpectedRevision = initialCard.expectedRevision
    }
  } else {
    const missing = missingAndInvalidFields(template,initialCard.values)
    if (missing.length) return fail('MISSING_FIELDS',state,{...initialCard,missingFields:missing}, undefined,
      {issues:missing.map(m=>({path:m,code:'REQUIRED'}))})
  }

  const useR14 = adapter.report.connected
  const modeInfo = {r14Connected: useR14,completion: useR14 ? 'CONNECTED_R14_1' as const : 'PARTIAL_NO_R14' as const}

  // Pure pre-port computation (R14 reduceProposal preview->confirm for CREATE). Never mutates state yet.
  let createValues: Record<string,unknown> = clone(initialCard.values)
  let r14CreateIntent: Record<string,any>|undefined
  let nextR14Doc: Record<string,any>|undefined

  if (useR14) {
    if (initialCard.action === 'CREATE') {
      try {
        const policy = policyFor(initialCard.templateId)
        const draftDoc = toDraftR14Doc(initialCard,initialCard.r14Doc)
        const pv = adapter.fns.reduceProposal!({
          proposal:draftDoc,
          event:{
            kind:'preview',
            requestId:`preview:${initialCard.proposalId}:${draftDoc.revision+1}:${state.audit.length}`,
            expectedRevision:draftDoc.revision,
            reviewRef:`review:${initialCard.proposalId}:${draftDoc.revision+1}:${state.audit.length}`,
          },
          now:input.now,policy,
        })
        if (pv?.issues?.length || !pv?.next || pv.next.status !== 'previewed') {
          return fail('MISSING_FIELDS',state,initialCard,modeInfo,{issues:pv?.issues ?? []})
        }
        const cf = adapter.fns.reduceProposal!({
          proposal:pv.next,
          event:{
            kind:'confirm',
            requestId:`confirm:${initialCard.proposalId}:${input.confirmationId ?? (state.audit.length+':'+input.now)}`,
            expectedRevision:pv.next.revision,reviewRef:pv.next.review?.ref,
          },
          now:input.now,policy,
        })
        if (cf?.issues?.length || !cf?.createIntent || cf.next?.status !== 'consumed') {
          return fail('PROPOSAL_REJECTED',state,initialCard,modeInfo,{issues:cf?.issues ?? []})
        }
        r14CreateIntent = clone(cf.createIntent)
        nextR14Doc = clone(cf.next)
        createValues = clone(cf.createIntent.values)
        const guard = adapter.fns.guardTransition!({
          instance:{taskId:'pending-open',revision:0,phase:'active'},
          event:{taskId:'pending-open',kind:'ask',expectedRevision:0},
          template:{transitions:[{from:'active',kind:'ask',to:'waitingUser'}]},
          evidence:[],now:input.now,
        })
        if (guard?.allowed !== true || guard?.nextPhase !== 'waitingUser') {
          return fail('GUARD_DENIED',state,initialCard,modeInfo)
        }
      } catch {
        return fail('PROPOSAL_REJECTED',state,initialCard,modeInfo,{issues:[{code:'R14_CONFIRM_FAILED'}]})
      }
    } else if (initialCard.r14Doc) {
      nextR14Doc = toDraftR14Doc(initialCard,initialCard.r14Doc)
    }
  } else if (initialCard.r14Doc) {
    // Manual confirmation keeps r14Doc values synchronized with values.
    nextR14Doc = toDraftR14Doc(initialCard,initialCard.r14Doc)
    nextR14Doc.values = clone(createValues)
  }

  // A real TaskPort with the required method is mandatory for opening/creating a Task.
  const port: TaskPort|undefined = input.taskPort ?? undefined
  if (!port || (initialCard.action === 'CREATE' ? typeof port.createOrGet !== 'function' : typeof port.openExisting !== 'function')) {
    return fail('TASK_PORT_REQUIRED',state,initialCard,modeInfo)
  }

  const idempotencyKey = r14CreateIntent?.idempotencyKey
    ? String(r14CreateIntent.idempotencyKey)
    : (initialCard.action === 'OPEN_EXISTING' ? `open-existing:${initialCard.proposalId}` : `create:${initialCard.proposalId}`)

  const candidateTaskId = 'task_' + sha256({projectId:state.projectId,proposalId:initialCard.proposalId}).slice(0,24)
  const rawTaskKeyForReq = initialCard.action === 'OPEN_EXISTING'
    ? {projectId:state.projectId,versionId:state.versionId,phase:openProjectPhase,taskId:initialCard.targetTaskId!}
    : {projectId:state.projectId,versionId:state.versionId,phase:template.phase,taskId:candidateTaskId}

  // Await real port (supports sync and async ports). Never consume card until port succeeds.
  let ret: unknown
  try {
    if (initialCard.action === 'OPEN_EXISTING') {
      ret = await Promise.resolve(port.openExisting!({
        idempotencyKey,targetTaskId:initialCard.targetTaskId,taskId:initialCard.targetTaskId,
        proposalId:initialCard.proposalId,expectedRevision:openExpectedRevision,
        readOnly:true,autoStart:false,trainingRequested:false,
      }))
    } else {
      ret = await Promise.resolve(port.createOrGet!({
        idempotencyKey,taskId:candidateTaskId,taskKey:clone(rawTaskKeyForReq),proposalId:initialCard.proposalId,
        values:clone(createValues),initialStatus:'waitingUser',autoStart:false,trainingRequested:false,
      }))
    }
  } catch {
    // Async/sync failure: card stays pending and un-consumed, r14Doc stays unconsumed, state unchanged.
    return fail('TASK_PORT_FAILED',state,initialCard,modeInfo)
  }

  let openedTaskId: string
  let openedTaskKey: TaskKey
  if (initialCard.action === 'OPEN_EXISTING') {
    const targetId = initialCard.targetTaskId!
    const retId = extractPortTaskId(ret)
    if (retId !== undefined && retId !== targetId) {
      return fail('TASK_PORT_FAILED',state,initialCard,modeInfo)
    }
    openedTaskId = targetId
    const pk = parseTaskKey(rawTaskKeyForReq)
    if (!pk.ok) return fail('INVALID_TASK_KEY',state,initialCard,modeInfo)
    openedTaskKey = pk.value
  } else {
    const retId = extractPortTaskId(ret)
    if (!retId) {
      // Port returned no concrete task identity -> cannot claim TASK_CREATED.
      return fail('TASK_PORT_FAILED',state,initialCard,modeInfo)
    }
    openedTaskId = retId
    const pk = parseTaskKey({...rawTaskKeyForReq,taskId:openedTaskId})
    if (!pk.ok) return fail('INVALID_TASK_KEY',state,initialCard,modeInfo)
    openedTaskKey = pk.value
  }

  // Port succeeded: commit consumption and receipt atomically in next state.
  const next = clone(state)
  if (Array.isArray(input.visibleTasks)) next.visibleTasks = normalizeKnownVisible(input.visibleTasks)
  const card = next.proposals.find(c => c.proposalId === initialCard.proposalId)!
  const created = card.action === 'CREATE'

  const alreadyRecorded = next.tasks.some(t => t.proposalId === card.proposalId)
  if (!alreadyRecorded) {
    next.tasks.push({
      taskId:openedTaskId,
      taskKey:clone(openedTaskKey),
      proposalId:card.proposalId,
      userId:card.userId,
      projectId:state.projectId,
      versionId:state.versionId,
      values:clone(createValues),
      phase:card.action === 'OPEN_EXISTING' ? receiptPhase : 'waitingUser',
      initialStatus:card.action === 'OPEN_EXISTING' ? receiptStatus : 'waitingUser',
      status:card.action === 'OPEN_EXISTING' ? receiptStatus : 'waitingUser',
      action:card.action,
      openedAt:input.now,
      idempotencyKey,
      autoStart:false,
      grantId:input.auth.grantId,
      grantEpoch:input.auth.epoch,
    })
  }

  card.status = 'consumed'
  card.consumedAt = input.now
  card.openedTaskId = openedTaskId
  card.openedTaskKey = clone(openedTaskKey)
  card.values = clone(createValues)
  card.r14Connected = modeInfo.r14Connected
  card.mode = modeInfo.r14Connected ? 'R14_1' : 'MANUAL_FALLBACK'
  card.completion = modeInfo.completion as ProposalCard['completion']
  if (r14CreateIntent) card.r14CreateIntent = r14CreateIntent
  if (nextR14Doc) {
    nextR14Doc.values = clone(createValues)
    nextR14Doc.fieldSources = clone(card.fieldSources)
    card.r14Doc = nextR14Doc
  }
  next.audit.push({kind:'task-opened',proposalId:card.proposalId,taskId:openedTaskId,now:input.now,created,mode:card.mode})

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
  const authCheck = checkScopeAuth(input.auth,projectId,state.versionId,input.now)
  if (!authCheck.ok) return []
  return clone(state.proposals
    .filter(c => c.userId === input.auth.userId && c.projectId === projectId && c.versionId === state.versionId &&
      c.grantId === input.auth.grantId && c.grantEpoch === input.auth.epoch)
    .map(c => (c.status === 'pending' && (!Number.isSafeInteger(c.expiresAt) || input.now >= c.expiresAt) ? {...c,status:'expired' as const} : c)))
}

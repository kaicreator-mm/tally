// R11-F01 source-attributed daily memory & cross-day continuation.
// Summaries are partitioned by (user, project, version, localDate, timeZone), cite source message refs
// and digests, and are always clues only (never task state, approval or training instructions).
// Authorization is re-checked on every retrieval; revocation, withdrawal, source revocation, grant
// epoch change and version change all prevent old material from being reused. When R14.1 is connected,
// planMemory is additionally consulted over Host-pre-filtered candidates.
import {sha256} from '../../../tally-contracts/src/r11/common.ts'
import {inspectR14Capability} from './r14.ts'
import {checkScopeAuth} from './chat.ts'
import type {AuthContext,ChatState,DailySummary,R14Bindings,SummaryPartition} from './types.ts'

const DAY_MS = 24*60*60*1000
const clone = <T,>(v:T):T => structuredClone(v)

export function localDateOf(now: number, timeZone = 'UTC'): string {
  let parts: Intl.DateTimeFormatPart[]
  try {
    parts = new Intl.DateTimeFormat('en-US',{timeZone,year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(new Date(now))
  } catch {
    parts = new Intl.DateTimeFormat('en-US',{timeZone:'UTC',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(new Date(now))
  }
  const get = (t: string) => parts.find(p => p.type === t)?.value ?? '01'
  return `${get('year')}-${get('month')}-${get('day')}`
}

function scopeAuthResult(state: ChatState, auth: AuthContext|undefined|null, now: number, targetProjectId: string):
  {ok:true}|{ok:false,code:string} {
  if (!auth || typeof auth.userId !== 'string') return {ok:false,code:'AUTH_DENIED'}
  if (auth.revoked === true || (typeof auth.expiresAt === 'number' && now >= auth.expiresAt)) return {ok:false,code:'AUTH_REVOKED'}
  if (!Array.isArray(auth.projectIds) || !auth.projectIds.includes(state.projectId) || !auth.projectIds.includes(targetProjectId)) {
    return {ok:false,code:'PROJECT_FORBIDDEN'}
  }
  if (auth.versionId !== state.versionId) return {ok:false,code:'VERSION_MISMATCH'}
  return {ok:true}
}

function deniedMemory(state: ChatState, code: string, completion: string, r14Connected: boolean) {
  return {
    ok:false as const,code,state,summaries:[] as DailySummary[],pendingCards:[] as ChatState['proposals'],
    tasks:[] as ChatState['tasks'],cluesOnly:true as const,completion,r14Connected,
  }
}

function activeSummariesFor(state: ChatState, input: {
  now: number, auth: AuthContext, targetProjectId: string, date?: string|undefined, r14?: R14Bindings|null|undefined,
}): {summaries:DailySummary[],r14Used:boolean} {
  const {auth,now,targetProjectId} = input
  const cap = inspectR14Capability(input.r14)
  const revokedSet = new Set([...state.revokedSourceIds,...(auth.revokedRefs ?? [])])
  const candidates = state.summaries.filter(s =>
    s.status === 'active' &&
    s.partition.userId === auth.userId &&
    s.partition.projectId === targetProjectId &&
    s.partition.versionId === auth.versionId &&
    s.grantId === auth.grantId &&
    s.grantEpoch === auth.epoch &&
    s.observedAt <= now &&
    (input.date === undefined || s.partition.localDate === input.date) &&
    s.sourceRefs.every(ref => !revokedSet.has(ref)),
  )

  if (!cap.connected || !input.r14?.planMemory || !candidates.length) {
    return {summaries: clone(candidates),r14Used: false}
  }

  // Host already pre-filtered ACL/scope/grant; planMemory adds source-closure, supersede and budget filtering.
  const memScope = `${auth.userId}|${targetProjectId}|${auth.versionId}`
  const nonActiveIds = state.summaries.filter(s => s.status !== 'active').map(s => s.summaryId)
  const revokedRefs = [...new Set([...revokedSet,...nonActiveIds])]
  try {
    const records = candidates.map(s => ({
      id: s.summaryId,
      version: s.version,
      scope: memScope,
      layer: 'daily',
      subject: s.summaryId,
      key: s.partition.localDate,
      kind: 'inference',
      status: 'active',
      valueRef: s.text,
      sourceRefs: s.sourceRefs,
      observedAt: s.observedAt,
      cost: Math.max(1,s.text.length),
      ...(s.supersedes ? {supersedes: s.supersedes} : {}),
    }))
    const out = input.r14.planMemory({
      records,
      revokedRefs,
      query: {scope: memScope,layers: ['daily'],text: ''},
      liveTasks: [],
      now,
      budget: 1000000,
      reserved: 0,
      turns: [],
    })
    const selected = new Set<string>(Array.isArray(out?.selectedRefs) ? out.selectedRefs : [])
    return {summaries: clone(candidates.filter(s => selected.has(s.summaryId))),r14Used: true}
  } catch {
    // Host-side ACL filtering already ran; never fail open beyond Host-authorized candidates.
    return {summaries: clone(candidates),r14Used: false}
  }
}

export function archiveDailySummary(state: ChatState, input: {
  now: number, auth: AuthContext, timeZone?: string, r14?: R14Bindings|null,
}) {
  const cap = inspectR14Capability(input.r14)
  const authCheck = scopeAuthResult(state,input.auth,input.now,state.projectId)
  if (!authCheck.ok) return {ok:false as const,code:authCheck.code,state,summary:null,completion:cap.completion,r14Connected:cap.connected}
  const timeZone = input.timeZone ?? state.timeZone
  const localDate = localDateOf(input.now,timeZone)
  const partKey = [input.auth.userId,state.projectId,state.versionId,localDate,timeZone].join('|')
  const partition: SummaryPartition = {
    userId: input.auth.userId,projectId: state.projectId,versionId: state.versionId,
    localDate,timeZone,key: partKey,
  }

  const messages = state.messages.filter(m =>
    m.userId === input.auth.userId &&
    m.projectId === state.projectId &&
    m.versionId === state.versionId &&
    localDateOf(m.createdAt,timeZone) === localDate &&
    !state.revokedSourceIds.includes(m.messageId),
  )
  const dayCards = state.proposals.filter(c =>
    c.userId === input.auth.userId && c.projectId === state.projectId && c.versionId === state.versionId &&
    localDateOf(c.createdAt,timeZone) === localDate,
  )
  const dayTasks = state.tasks.filter(t =>
    t.userId === input.auth.userId && t.projectId === state.projectId && t.versionId === state.versionId &&
    localDateOf(t.openedAt,timeZone) === localDate,
  )

  const lines: string[] = [`${localDate} (${timeZone}) 来源摘要线索（非任务状态/审批/训练指令）：`]
  for (const m of messages) {
    const related = dayCards.filter(c => c.messageId === m.messageId)
    const tags = related.map(c => c.status === 'consumed' && c.openedTaskId ? `task:${c.openedTaskId}` : `${c.status}:${c.proposalId}`)
    lines.push(`- [src:${m.messageId}] ${m.text}${tags.length ? ' -> ' + tags.join(', ') : ''}`)
  }
  if (!messages.length) lines.push('- (无新增来源消息 / no new source messages)')
  if (dayTasks.length) lines.push(`- 已打开任务引用: ${dayTasks.map(t => t.taskId).join(', ')}`)

  const sourceRefs = messages.map(m => m.messageId)
  const sourceDigests: Record<string,string> = {}
  const sourceVersions: Record<string,string> = {}
  for (const m of messages) {
    sourceDigests[m.messageId] = m.digest
    sourceVersions[m.messageId] = m.versionId
  }

  const next = clone(state)
  const prior = next.summaries.filter(s => s.partition.key === partKey)
  const maxVersion = prior.reduce((acc,s) => Math.max(acc,s.version),0)
  const version = maxVersion + 1
  const prevActive = prior.find(s => s.status === 'active')
  for (const s of next.summaries) {
    if (s.partition.key === partKey && s.status === 'active') s.status = 'superseded'
  }

  const summary: DailySummary = {
    summaryId: 'sum_' + sha256({partition:partKey,version}).slice(0,32),
    version,
    partition,
    localDate,
    timeZone,
    text: lines.join('\n'),
    sourceRefs,
    taskRefs: dayTasks.map(t => t.taskId),
    proposalIds: dayCards.map(c => c.proposalId),
    sourceDigests,
    sourceVersions,
    grantId: input.auth.grantId,
    grantEpoch: input.auth.epoch,
    observedAt: input.now,
    createdAt: input.now,
    status: 'active',
    ...(prevActive ? {supersedes: prevActive.summaryId} : {}),
    clueOnly: true,
    authoritative: false,
    kind: 'daily-clue',
    r14Connected: cap.connected,
  }
  next.summaries.push(summary)
  next.audit.push({kind:'daily-summary',summaryId:summary.summaryId,version,now:input.now})
  return {ok:true as const,code:'OK',state:next,summary:clone(summary),completion:cap.completion,r14Connected:cap.connected}
}

export function withdrawSummary(state: ChatState, input: {summaryId:string,now:number,auth:AuthContext}) {
  const summary = state.summaries.find(s => s.summaryId === input.summaryId)
  if (!summary) return {ok:false as const,code:'SUMMARY_NOT_FOUND',state,summary:null}
  if (input.auth?.revoked || summary.partition.userId !== input.auth?.userId ||
      !input.auth?.projectIds?.includes(summary.partition.projectId)) {
    return {ok:false as const,code:'AUTH_DENIED',state,summary:clone(summary)}
  }
  if (summary.status === 'withdrawn') return {ok:true as const,code:'ALREADY_WITHDRAWN',state,summary:clone(summary)}
  const next = clone(state)
  const target = next.summaries.find(s => s.summaryId === input.summaryId)!
  target.status = 'withdrawn'
  target.withdrawnAt = input.now
  next.audit.push({kind:'summary-withdrawn',summaryId:input.summaryId,now:input.now})
  return {ok:true as const,code:'WITHDRAWN',state:next,summary:clone(target)}
}

export function revokeSourceRef(state: ChatState, input: {messageId:string,now:number,auth:AuthContext}) {
  const authCheck = checkScopeAuth(input.auth,state.projectId,state.versionId,input.now)
  if (!authCheck.ok) return {ok:false as const,code:authCheck.code,state}
  const next = clone(state)
  if (!next.revokedSourceIds.includes(input.messageId)) next.revokedSourceIds.push(input.messageId)
  for (const card of next.proposals) {
    if (card.messageId === input.messageId && card.status === 'pending') {
      card.status = 'invalidated'
      card.invalidReason = 'SOURCE_REVOKED'
    }
  }
  for (const s of next.summaries) {
    if (s.status === 'active' && s.sourceRefs.includes(input.messageId)) {
      s.status = 'revoked'
    }
  }
  next.audit.push({kind:'source-revoked',messageId:input.messageId,now:input.now})
  return {ok:true as const,code:'SOURCE_REVOKED',state:next}
}

export function listDailySummaries(state: ChatState, input: {
  now: number, auth: AuthContext, date?: string, projectId?: string, r14?: R14Bindings|null,
}) {
  const cap = inspectR14Capability(input.r14)
  const targetProjectId = input.projectId ?? state.projectId
  const auth = scopeAuthResult(state,input.auth,input.now,targetProjectId)
  if (!auth.ok) return deniedMemory(state,auth.code,cap.completion,cap.connected)
  const {summaries,r14Used} = activeSummariesFor(state,{
    now:input.now,auth:input.auth,targetProjectId,
    ...(input.date !== undefined ? {date:input.date} : {}),
    r14:input.r14,
  })
  return {ok:true as const,code:'OK',state,summaries,r14MemoryUsed:r14Used,cluesOnly:true as const,completion:cap.completion,r14Connected:cap.connected}
}

export function continueCrossDay(state: ChatState, input: {
  now: number, auth: AuthContext, projectId?: string, lookbackDays?: number, r14?: R14Bindings|null,
}) {
  const cap = inspectR14Capability(input.r14)
  const targetProjectId = input.projectId ?? state.projectId
  const auth = scopeAuthResult(state,input.auth,input.now,targetProjectId)
  if (!auth.ok) return deniedMemory(state,auth.code,cap.completion,cap.connected)

  const lookback = Number.isSafeInteger(input.lookbackDays) && (input.lookbackDays as number) > 0 ? input.lookbackDays as number : 7
  const timeZone = state.timeZone
  const today = localDateOf(input.now,timeZone)
  const minDate = localDateOf(input.now - lookback * DAY_MS,timeZone)
  const {summaries,r14Used} = activeSummariesFor(state,{
    now:input.now,auth:input.auth,targetProjectId,r14:input.r14,
  })
  const priorDays = summaries.filter(s => s.partition.localDate < today && s.partition.localDate >= minDate)

  const revokedSet = new Set([...state.revokedSourceIds,...(input.auth.revokedRefs ?? [])])
  const pendingCards = state.proposals.filter(c =>
    c.userId === input.auth.userId &&
    c.projectId === targetProjectId &&
    c.versionId === state.versionId &&
    c.status === 'pending' &&
    input.now < c.expiresAt &&
    c.grantId === input.auth.grantId &&
    c.grantEpoch === input.auth.epoch &&
    !c.dispatchBlock &&
    !revokedSet.has(c.messageId),
  )
  const tasks = state.tasks.filter(t => t.projectId === targetProjectId && t.versionId === state.versionId)

  return {
    ok:true as const,code:'OK',state,today,summaries:priorDays,pendingCards:clone(pendingCards),tasks:clone(tasks),
    r14MemoryUsed:r14Used,cluesOnly:true as const,completion:cap.completion,r14Connected:cap.connected,
  }
}

// R11-F01 source-attributed daily memory & cross-day continuation (remediated after Round-1 review).
// Every operation enforces userId + grantId + epoch isolation. Authorization and time are validated
// on entry; revocation is restricted to the owning user under the exact matching grant triple; cross-grant
// re-archival of an already-archived day is forbidden. When R14 planMemory is used, planner failures or
// malformed selections fail closed and NEVER report connected=true or leak unverified candidates.
import {sha256} from '../../../tally-contracts/src/r11/common.ts'
import {resolveR14Adapter} from './r14.ts'
import {checkScopeAuth,isValidNow} from './chat.ts'
import type {AuthContext,ChatState,DailySummary,R14Bindings,SummaryPartition} from './types.ts'

const DAY_MS = 24*60*60*1000
const clone = <T,>(v:T):T => structuredClone(v)

export function localDateOf(now: number, timeZone = 'UTC'): string {
  if (!isValidNow(now)) throw Object.assign(new RangeError('INVALID_TIME'),{code:'INVALID_TIME'})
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
  if (!isValidNow(now)) return {ok:false,code:'INVALID_TIME'}
  if (!auth || typeof auth.userId !== 'string') return {ok:false,code:'AUTH_DENIED'}
  if (auth.revoked === true || auth.expiresAt !== undefined) {
    if (auth.revoked === true || (auth.expiresAt !== undefined && (!Number.isFinite(auth.expiresAt) || now >= auth.expiresAt))) {
      return {ok:false,code:'AUTH_REVOKED'}
    }
  }
  if (!Array.isArray(auth.projectIds) || !auth.projectIds.includes(state.projectId) || !auth.projectIds.includes(targetProjectId)) {
    return {ok:false,code:'PROJECT_FORBIDDEN'}
  }
  if (auth.versionId !== state.versionId) return {ok:false,code:'VERSION_MISMATCH'}
  if (typeof auth.grantId !== 'string' || !auth.grantId.trim() || !Number.isSafeInteger(auth.epoch) || auth.epoch < 0) {
    return {ok:false,code:'AUTH_GRANT_INVALID'}
  }
  return {ok:true}
}

function isSourceRevokedForTriple(
  state: ChatState, auth: AuthContext|undefined, messageId: string,
  userId: string, grantId: string, grantEpoch: number,
): boolean {
  if (state.revokedSources.some(r =>
    r.messageId === messageId && r.userId === userId && r.grantId === grantId && r.grantEpoch === grantEpoch)) {
    return true
  }
  // Host-supplied per-request revocation list belongs to the current caller only.
  if (auth && auth.userId === userId && auth.grantId === grantId && auth.epoch === grantEpoch &&
      Array.isArray(auth.revokedRefs) && auth.revokedRefs.includes(messageId)) {
    return true
  }
  return false
}

function deniedMemory(state: ChatState, code: string, completion: string, r14Connected: boolean) {
  return {
    ok:false as const,code,state,summaries:[] as DailySummary[],pendingCards:[] as ChatState['proposals'],
    tasks:[] as ChatState['tasks'],cluesOnly:true as const,completion,r14Connected,
  }
}

type MemorySelection =
  | {ok:true,summaries:DailySummary[],r14Used:boolean,r14Connected:boolean,completion:'CONNECTED_R14_1'|'PARTIAL_NO_R14'}
  | {ok:false,code:'R14_PLAN_MEMORY_FAILED',summaries:DailySummary[],r14Used:false,r14Connected:false,completion:'PARTIAL_NO_R14'}

function activeSummariesFor(state: ChatState, input: {
  now: number, auth: AuthContext, targetProjectId: string, date?: string|undefined, r14?: R14Bindings|null|undefined,
}): MemorySelection {
  const {auth,now,targetProjectId} = input
  const adapter = resolveR14Adapter(input.r14)
  const candidates = state.summaries.filter(s =>
    s.status === 'active' &&
    s.partition.userId === auth.userId &&
    s.partition.projectId === targetProjectId &&
    s.partition.versionId === auth.versionId &&
    s.grantId === auth.grantId &&
    s.grantEpoch === auth.epoch &&
    s.observedAt <= now &&
    (s.expiresAt === undefined || (Number.isSafeInteger(s.expiresAt) && now < s.expiresAt)) &&
    (input.date === undefined || s.partition.localDate === input.date) &&
    s.sourceRefs.every(ref => !isSourceRevokedForTriple(state,auth,ref,s.partition.userId,s.grantId,s.grantEpoch)),
  )

  if (!adapter.report.connected || !adapter.fns.planMemory) {
    return {ok:true,summaries:clone(candidates),r14Used:false,r14Connected:false,completion:'PARTIAL_NO_R14'}
  }

  // Host pre-filters ACL/user/project/version/grant triple and source revocation, then consults planMemory.
  // Planner failure or malformed output NEVER falls back to reporting connected or returning candidates.
  const memScope = `${auth.userId}|${targetProjectId}|${auth.versionId}|${auth.grantId}|${auth.epoch}`
  const candidateIds = new Set(candidates.map(s => s.summaryId))
  try {
    const records = candidates.map(s => ({
      id: s.summaryId,
      version: s.version,
      scope: memScope,
      layer: 'daily',
      subject: s.summaryId,
      key: s.partition.localDate + ':' + s.summaryId,
      kind: 'inference',
      status: 'active',
      valueRef: s.text,
      sourceRefs: s.sourceRefs.map(ref => `${s.grantId}:${s.grantEpoch}:${ref}`),
      observedAt: s.observedAt,
      cost: Math.max(1,s.text.length),
      ...(s.supersedes && candidateIds.has(s.supersedes) ? {supersedes: s.supersedes} : {}),
    }))
    // Revocation refs encoded in the same scoped form as record sourceRefs so planMemory matches exactly.
    const scopedRevoked: string[] = []
    for (const s of candidates) {
      for (const ref of s.sourceRefs) {
        if (isSourceRevokedForTriple(state,auth,ref,s.partition.userId,s.grantId,s.grantEpoch)) {
          scopedRevoked.push(`${s.grantId}:${s.grantEpoch}:${ref}`)
        }
      }
    }
    const out = adapter.fns.planMemory({
      records,
      revokedRefs: scopedRevoked,
      query: {scope: memScope,layers: ['daily'],text: ''},
      liveTasks: [],
      now,
      budget: 1000000,
      reserved: 0,
      turns: [],
    })
    if (!out || !Array.isArray(out.selectedRefs) || !out.selectedRefs.every((x:unknown) => typeof x === 'string')) {
      return {ok:false,code:'R14_PLAN_MEMORY_FAILED',summaries:[],r14Used:false,r14Connected:false,completion:'PARTIAL_NO_R14'}
    }
    // Every selected id must be one of our Host-filtered candidates (hallucinated ids fail closed).
    for (const id of out.selectedRefs as string[]) {
      if (!candidateIds.has(id)) {
        return {ok:false,code:'R14_PLAN_MEMORY_FAILED',summaries:[],r14Used:false,r14Connected:false,completion:'PARTIAL_NO_R14'}
      }
    }
    const selected = new Set<string>(out.selectedRefs as string[])
    return {
      ok:true,summaries:clone(candidates.filter(s => selected.has(s.summaryId))),
      r14Used:true,r14Connected:true,completion:'CONNECTED_R14_1',
    }
  } catch {
    return {ok:false,code:'R14_PLAN_MEMORY_FAILED',summaries:[],r14Used:false,r14Connected:false,completion:'PARTIAL_NO_R14'}
  }
}

export function archiveDailySummary(state: ChatState, input: {
  now: number, auth: AuthContext, timeZone?: string, r14?: R14Bindings|null, ttlMs?: number,
}) {
  const cap = resolveR14Adapter(input.r14).report
  if (!isValidNow(input.now)) {
    return {ok:false as const,code:'INVALID_TIME',state,summary:null,completion:cap.completion,r14Connected:cap.connected}
  }
  const authCheck = scopeAuthResult(state,input.auth,input.now,state.projectId)
  if (!authCheck.ok) return {ok:false as const,code:authCheck.code,state,summary:null,completion:cap.completion,r14Connected:cap.connected}

  const timeZone = input.timeZone ?? state.timeZone
  const localDate = localDateOf(input.now,timeZone)
  const {userId,grantId} = input.auth
  const epoch = input.auth.epoch

  // Forbid cross-grant re-archival of a day partition that already has an active summary under another grant.
  const otherGrantActive = state.summaries.some(s =>
    s.partition.userId === userId && s.partition.projectId === state.projectId &&
    s.partition.versionId === state.versionId && s.localDate === localDate && s.timeZone === timeZone &&
    s.status === 'active' && (s.grantId !== grantId || s.grantEpoch !== epoch))
  if (otherGrantActive) {
    return {ok:false as const,code:'CROSS_GRANT_REARCHIVE',state,summary:null,completion:cap.completion,r14Connected:cap.connected}
  }

  const partKey = [userId,state.projectId,state.versionId,localDate,timeZone,grantId,String(epoch)].join('|')
  const partition: SummaryPartition = {
    userId,projectId:state.projectId,versionId:state.versionId,
    localDate,timeZone,grantId,grantEpoch:epoch,key:partKey,
  }

  // Aggregate ONLY source messages, cards and tasks from the exact same userId + grantId + epoch triple.
  const messages = state.messages.filter(m =>
    m.userId === userId && m.grantId === grantId && m.grantEpoch === epoch &&
    m.projectId === state.projectId && m.versionId === state.versionId &&
    localDateOf(m.createdAt,timeZone) === localDate &&
    !isSourceRevokedForTriple(state,input.auth,m.messageId,userId,grantId,epoch),
  )
  const dayCards = state.proposals.filter(c =>
    c.userId === userId && c.grantId === grantId && c.grantEpoch === epoch &&
    c.projectId === state.projectId && c.versionId === state.versionId &&
    localDateOf(c.createdAt,timeZone) === localDate,
  )
  const dayTasks = state.tasks.filter(t =>
    t.userId === userId && t.grantId === grantId && t.grantEpoch === epoch &&
    t.projectId === state.projectId && t.versionId === state.versionId &&
    localDateOf(t.openedAt,timeZone) === localDate,
  )

  const lines: string[] = [`${localDate} (${timeZone}) 来源摘要线索（非任务状态/审批/训练指令，授权 ${grantId}/${epoch}）：`]
  for (const m of messages) {
    const related = dayCards.filter(c => c.messageId === m.messageId && c.origin === 'chat')
    const tags = related.map(c => c.status === 'consumed' && c.openedTaskId ? `task:${c.openedTaskId}` : `${c.status}:${c.proposalId}`)
    lines.push(`- [src:${m.messageId}] ${m.text}${tags.length ? ' -> ' + tags.join(', ') : ''}`)
  }
  if (!messages.length) lines.push('- (本授权下无新增来源消息 / no new source messages under this grant)')
  if (dayTasks.length) lines.push(`- 已打开任务引用: ${dayTasks.map(t => t.taskId).join(', ')}`)

  const sourceRefs = messages.map(m => m.messageId)
  const sourceDigests: Record<string,string> = {}
  const sourceVersions: Record<string,string> = {}
  for (const m of messages) {
    sourceDigests[m.messageId] = m.digest
    sourceVersions[m.messageId] = m.versionId
  }

  const next = clone(state)
  const priorSameTriple = next.summaries.filter(s => s.partition.key === partKey)
  const maxVersion = priorSameTriple.reduce((acc,s) => Math.max(acc,s.version),0)
  const version = maxVersion + 1
  const prevActive = priorSameTriple.find(s => s.status === 'active')
  for (const s of next.summaries) {
    // Only supersede summaries in the exact same userId+grantId+epoch partition key.
    if (s.partition.key === partKey && s.grantId === grantId && s.grantEpoch === epoch && s.status === 'active') {
      s.status = 'superseded'
    }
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
    grantId,
    grantEpoch: epoch,
    observedAt: input.now,
    createdAt: input.now,
    ...(Number.isSafeInteger(input.ttlMs) && (input.ttlMs as number) > 0 ? {expiresAt: input.now + (input.ttlMs as number)} : {}),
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
  if (!isValidNow(input.now)) return {ok:false as const,code:'INVALID_TIME',state,summary:null}
  const summary = state.summaries.find(s => s.summaryId === input.summaryId)
  if (!summary) return {ok:false as const,code:'SUMMARY_NOT_FOUND',state,summary:null}
  const authCheck = checkScopeAuth(input.auth,summary.partition.projectId,summary.partition.versionId,input.now)
  if (!authCheck.ok) return {ok:false as const,code:authCheck.code,state,summary:clone(summary)}
  if (summary.partition.userId !== input.auth.userId ||
      summary.grantId !== input.auth.grantId || summary.grantEpoch !== input.auth.epoch) {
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
  if (!isValidNow(input.now)) return {ok:false as const,code:'INVALID_TIME',state}
  const authCheck = scopeAuthResult(state,input.auth,input.now,state.projectId)
  if (!authCheck.ok) return {ok:false as const,code:authCheck.code,state}
  if (typeof input.messageId !== 'string' || !input.messageId.trim()) {
    return {ok:false as const,code:'INVALID_INPUT',state}
  }
  // Find by full userId+grantId+epoch triple inside `find`: when multiple users/grants reuse the same
  // messageId string, each owner's own message record is found (never blocked by an earlier user's entry).
  // Missing match never creates a tombstone (blocks pre-poisoning) and never reveals cross-grant ownership.
  const msg = state.messages.find(m =>
    m.messageId === input.messageId && m.projectId === state.projectId && m.versionId === state.versionId &&
    m.userId === input.auth.userId && m.grantId === input.auth.grantId && m.grantEpoch === input.auth.epoch)
  if (!msg) return {ok:false as const,code:'SOURCE_NOT_FOUND',state}

  const next = clone(state)
  if (!next.revokedSourceIds.includes(input.messageId)) next.revokedSourceIds.push(input.messageId)
  if (!next.revokedSources.some(r =>
    r.messageId === msg.messageId && r.userId === msg.userId && r.grantId === msg.grantId && r.grantEpoch === msg.grantEpoch)) {
    next.revokedSources.push({
      messageId: msg.messageId,userId: msg.userId,grantId: msg.grantId,grantEpoch: msg.grantEpoch,revokedAt: input.now,
    })
  }
  for (const card of next.proposals) {
    // Only chat-origin cards sourced from this exact message under this exact user/grant triple are invalidated;
    // manual cards (origin === 'manual') and other users/grants are never touched.
    if (card.origin === 'chat' && card.messageId === msg.messageId &&
        card.userId === msg.userId && card.grantId === msg.grantId && card.grantEpoch === msg.grantEpoch &&
        card.status === 'pending') {
      card.status = 'invalidated'
      card.invalidReason = 'SOURCE_REVOKED'
    }
  }
  for (const s of next.summaries) {
    if (s.status === 'active' && s.sourceRefs.includes(input.messageId) &&
        s.partition.userId === msg.userId && s.grantId === msg.grantId && s.grantEpoch === msg.grantEpoch) {
      s.status = 'revoked'
    }
  }
  next.audit.push({kind:'source-revoked',messageId:input.messageId,now:input.now})
  return {ok:true as const,code:'SOURCE_REVOKED',state:next}
}

export function listDailySummaries(state: ChatState, input: {
  now: number, auth: AuthContext, date?: string, projectId?: string, r14?: R14Bindings|null,
}) {
  const cap = resolveR14Adapter(input.r14).report
  const targetProjectId = input.projectId ?? state.projectId
  const auth = scopeAuthResult(state,input.auth,input.now,targetProjectId)
  if (!auth.ok) return deniedMemory(state,auth.code,cap.completion,cap.connected)
  const res = activeSummariesFor(state,{
    now:input.now,auth:input.auth,targetProjectId,
    ...(input.date !== undefined ? {date:input.date} : {}),
    r14:input.r14,
  })
  if (!res.ok) {
    // Fail closed: never report connected=true or return unverified candidates on planMemory failure.
    return deniedMemory(state,res.code,'PARTIAL_NO_R14',false)
  }
  return {
    ok:true as const,code:'OK',state,summaries:res.summaries,r14MemoryUsed:res.r14Used,
    cluesOnly:true as const,completion:res.completion,r14Connected:res.r14Connected,
  }
}

export function continueCrossDay(state: ChatState, input: {
  now: number, auth: AuthContext, projectId?: string, lookbackDays?: number, r14?: R14Bindings|null,
}) {
  const cap = resolveR14Adapter(input.r14).report
  const targetProjectId = input.projectId ?? state.projectId
  const auth = scopeAuthResult(state,input.auth,input.now,targetProjectId)
  if (!auth.ok) return deniedMemory(state,auth.code,cap.completion,cap.connected)

  const lookback = Number.isSafeInteger(input.lookbackDays) && (input.lookbackDays as number) > 0 ? input.lookbackDays as number : 7
  const timeZone = state.timeZone
  const today = localDateOf(input.now,timeZone)
  const minDate = localDateOf(input.now - lookback * DAY_MS,timeZone)
  const res = activeSummariesFor(state,{
    now:input.now,auth:input.auth,targetProjectId,r14:input.r14,
  })
  if (!res.ok) {
    return deniedMemory(state,res.code,'PARTIAL_NO_R14',false)
  }
  const priorDays = res.summaries.filter(s => s.partition.localDate < today && s.partition.localDate >= minDate)

  const {userId,grantId} = input.auth
  const epoch = input.auth.epoch
  const pendingCards = state.proposals.filter(c =>
    c.userId === userId &&
    c.projectId === targetProjectId &&
    c.versionId === state.versionId &&
    c.grantId === grantId &&
    c.grantEpoch === epoch &&
    c.status === 'pending' &&
    input.now < c.expiresAt &&
    !c.dispatchBlock &&
    !isSourceRevokedForTriple(state,input.auth,c.messageId,userId,grantId,epoch),
  )
  // Tasks exposed in cross-day continuation are also isolated to exact caller userId+grantId+epoch.
  const tasks = state.tasks.filter(t =>
    t.projectId === targetProjectId && t.versionId === state.versionId &&
    t.userId === userId && t.grantId === grantId && t.grantEpoch === epoch)

  return {
    ok:true as const,code:'OK',state,today,summaries:priorDays,pendingCards:clone(pendingCards),tasks:clone(tasks),
    r14MemoryUsed:res.r14Used,cluesOnly:true as const,completion:res.completion,r14Connected:res.r14Connected,
  }
}

// Real browser harness for mounting the actual TaskChatPanel component with React 18 createRoot.
// Bundled by tests/v220/nodes/R11/F01/browser-build.mjs via esbuild into an IIFE for Chromium.
import React from 'react'
import {createRoot} from 'react-dom/client'
import type {Root} from 'react-dom/client'
import {TaskChatPanel} from '../../../../../apps/tally-web/src/features/v220/engineering/r11/chat/TaskChatPanel.tsx'
import {createChatState,submitChatInput} from '../../../../../packages/tally-engineering-business/src/r11/index.ts'
import type {AuthContext,TaskPort} from '../../../../../packages/tally-engineering-business/src/r11/index.ts'
// Virtual module supplied by browser-build.mjs: real verified Domain Elements R14.1 functions or null.
import {r14InBrowser} from 'virtual:r14-bindings'

declare global {
  interface Window {
    __f01?: Record<string,unknown>
  }
}

const w = window as any
const realDateNow = Date.now.bind(Date)
w.__clockOffsetMs = 0
w.__clockFrozenAt = undefined as number|undefined
Date.now = () => w.__clockFrozenAt !== undefined ? w.__clockFrozenAt : realDateNow() + (w.__clockOffsetMs || 0)
w.__freezeClockAt = (ms: number) => { w.__clockFrozenAt = ms }
w.__unfreezeClock = () => { w.__clockFrozenAt = undefined }
w.__setClockTo = (targetMs: number) => { w.__clockOffsetMs = targetMs - realDateNow() }
w.__resetClock = () => { w.__clockOffsetMs = 0 }
w.__portCalls = []
w.__portResolveOrder = []
w.__openTaskCalls = []
w.__stateUpdates = []
w.__lastChatState = null
w.__portControl = {delayMs: 40,failNext: null as null|string,delaysByMatch: {} as Record<string,number>}
w.__createdTasks = {}

function delayFor(values: Record<string,unknown>): number {
  const map = w.__portControl.delaysByMatch || {}
  const goal = String(values?.goal ?? values?.source ?? '')
  for (const key of Object.keys(map)) {
    if (goal.includes(key)) return map[key]
  }
  return w.__portControl.delayMs
}

const taskPort: TaskPort = {
  async createOrGet(req) {
    const entry = {op: 'create', taskId: req.taskId, proposalId: req.proposalId, values: JSON.parse(JSON.stringify(req.values)), at: Date.now(), failed: null as null|string}
    w.__portCalls.push(entry)
    await new Promise(resolve => setTimeout(resolve, delayFor(req.values)))
    w.__portResolveOrder.push(req.proposalId)
    if (w.__portControl.failNext) {
      entry.failed = w.__portControl.failNext
      const msg = w.__portControl.failNext
      w.__portControl.failNext = null
      throw new Error(msg)
    }
    w.__createdTasks[req.taskId] = {values: JSON.parse(JSON.stringify(req.values)), status: 'waitingUser'}
    return {taskId: req.taskId}
  },
  async openExisting(req) {
    const entry = {op: 'open', taskId: req.targetTaskId, proposalId: req.proposalId, at: Date.now(), failed: null as null|string}
    w.__portCalls.push(entry)
    await new Promise(resolve => setTimeout(resolve, w.__portControl.delayMs))
    if (w.__portControl.failNext) {
      entry.failed = w.__portControl.failNext
      const msg = w.__portControl.failNext
      w.__portControl.failNext = null
      throw new Error(msg)
    }
    return {taskId: req.targetTaskId}
  },
}

const DAY0 = Date.parse('2026-03-01T02:00:00.000Z')

const defaultAuth: AuthContext = {
  userId: 'u1',grantId: 'grant-1',epoch: 1,projectIds: ['p1'],versionId: 'v1',revoked: false,revokedRefs: [],
}

let root: Root|null = null
let current: Record<string,any> = {
  initialState: undefined as any,
  omitNow: false,
  useR14: true,
  hasR14: r14InBrowser !== null,
  auth: defaultAuth as AuthContext,
  now: DAY0 as number,
  timeZone: 'UTC' as string,
  projectId: 'p1' as string,
  versionId: 'v1' as string,
  taskPortProvided: true,
  mountKey: 0,
  visibleTasks: [
    {id: 'task-real-1',revision: 7,phase: 'active',status: 'running',allowedOps: ['continue','read'],projectPhase: 'testing'},
  ] as any[],
}

function renderNow() {
  if (!root) return
  const useR = current.useR14 && current.hasR14
  const props: Record<string,unknown> = {
    key: current.mountKey + ':' + (current.taskPortProvided ? 'port' : 'noport'),
    projectId: current.projectId,
    versionId: current.versionId,
    timeZone: current.timeZone,
    auth: current.auth,
    r14: useR ? r14InBrowser : null,
    visibleTasks: current.visibleTasks,
    taskPort: current.taskPortProvided ? taskPort : undefined,
    lang: 'zh',
    onStateChange: (s: any) => {
      w.__lastChatState = JSON.parse(JSON.stringify(s))
      w.__stateUpdates.push(JSON.parse(JSON.stringify(s)))
    },
    onOpenTask: (id: string) => { w.__openTaskCalls.push(id) },
  }
  if (!current.omitNow) props.now = current.now
  if (current.initialState) props.initialState = current.initialState
  root.render(React.createElement(TaskChatPanel as any, props))
}

w.__mountF01 = (opts: Record<string,unknown> = {}) => {
  w.__portCalls = []
  w.__portResolveOrder = []
  w.__openTaskCalls = []
  w.__stateUpdates = []
  w.__lastChatState = null
  w.__portControl = {delayMs: 40,failNext: null,delaysByMatch: {}}
  w.__createdTasks = {}
  let seeded: any = undefined
  if (typeof opts.seedTtlMs === 'number') {
    const baseState = createChatState({projectId: 'p1', versionId: 'v1', timeZone: 'UTC'})
    seeded = submitChatInput(baseState, {
      messageId: 'seed-' + Math.floor(realDateNow()).toString(36),
      text: typeof opts.seedText === 'string' ? opts.seedText : '用中缅语料训练 8 步',
      now: Date.now(), auth: defaultAuth, r14: opts.useR14 === false ? null : r14InBrowser,
      ttlMs: opts.seedTtlMs,
    }).state
  }
  current = {
    ...current,
    initialState: seeded ?? (opts.initialState ? opts.initialState : undefined),
    omitNow: !!opts.omitNow,
    useR14: opts.useR14 !== undefined ? !!opts.useR14 : true,
    auth: opts.auth ? {...defaultAuth,...opts.auth} as AuthContext : {...defaultAuth},
    now: typeof opts.now === 'number' ? opts.now : DAY0,
    timeZone: typeof opts.timeZone === 'string' ? opts.timeZone : 'UTC',
    projectId: typeof opts.projectId === 'string' ? opts.projectId : 'p1',
    versionId: typeof opts.versionId === 'string' ? opts.versionId : 'v1',
    taskPortProvided: opts.taskPortProvided !== undefined ? !!opts.taskPortProvided : true,
    mountKey: current.mountKey + 1,
  }
  if (!root) root = createRoot(document.getElementById('root')!)
  renderNow()
}

// Patch props WITHOUT changing mountKey so React updates the existing mounted tree via re-render.
w.__patchF01 = (patch: Record<string,unknown> = {}) => {
  if (patch.omitNow !== undefined) current.omitNow = !!patch.omitNow
  if (patch.auth && typeof patch.auth === 'object') current.auth = {...current.auth,...(patch.auth as object)} as AuthContext
  if (patch.useR14 !== undefined) current.useR14 = !!patch.useR14
  if (typeof patch.now === 'number') current.now = patch.now
  if (patch.visibleTasks) current.visibleTasks = patch.visibleTasks as any[]
  if (patch.taskPortProvided !== undefined) {
    current.taskPortProvided = !!patch.taskPortProvided
    current.mountKey = current.mountKey + 1 // remount for port-presence variant
  }
  renderNow()
}

// Auto-mount a real component on initial page load so selectors exist immediately.
w.__mountF01({})

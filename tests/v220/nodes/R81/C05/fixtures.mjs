import {createHash} from 'node:crypto'
import {createMemoryHandoffStore} from '../../../../../apps/tally-host/src/continuity/handoff.ts'
import {parseHandoff, parseReceipt, parseAnchor} from '../../../../../packages/tally-contracts/src/continuity/index.ts'

export const hex64 = label => createHash('sha256').update(String(label)).digest('hex')
export const sha40 = label => createHash('sha1').update(String(label)).digest('hex')

export const H0 = sha40('c05-base-h0')
export const H1 = sha40('c05-head-h1')
export const H2 = sha40('c05-head-h2')
export const T0 = sha40('c05-tree-t0')
export const T1 = sha40('c05-tree-t1')
export const T2 = sha40('c05-tree-t2')
export const PLAN = hex64('c05-plan-digest')
export const NOW = '2026-12-25T06:00:00.000Z'
export const ORIGIN = 'https://tally.local'
export const REPO = 'kaicreator-mm/tally'

export const SCOPE = Object.freeze({projectId: 'p1', versionId: 'v1', repoId: 'r1', ref: 'task/tally-v220-r81-continuity'})
export const OTHER_VERSION_SCOPE = Object.freeze({projectId: 'p1', versionId: 'v2', repoId: 'r1', ref: 'main'})
export const FOREIGN_SCOPE = Object.freeze({projectId: 'p2', versionId: 'v9', repoId: 'r9', ref: 'main'})

export const TASK_C04 = Object.freeze({projectId: 'p1', versionId: 'v1', phase: 'implementation', taskId: 'C04'})
export const TASK_C05 = Object.freeze({projectId: 'p1', versionId: 'v1', phase: 'implementation', taskId: 'C05'})
export const TASK_C06 = Object.freeze({projectId: 'p1', versionId: 'v1', phase: 'implementation', taskId: 'C06'})
export const TASK_V2 = Object.freeze({projectId: 'p1', versionId: 'v2', phase: 'implementation', taskId: 'C05'})
export const FOREIGN_TASK = Object.freeze({projectId: 'p2', versionId: 'v9', phase: 'implementation', taskId: 'Z99'})

export function makeAnchor(overrides = {}) {
  const a = {
    baseSha: H0, headSha: H1, treeSha: T1, observedAt: NOW,
    bindingRevision: 1, planDigest: PLAN, revision: 5,
    ...overrides,
  }
  const p = parseAnchor(a)
  if (!p.ok) throw new Error('bad anchor fixture: ' + p.error.path)
  return p.value
}

export function makeRef(id, overrides = {}) {
  return {
    kind: 'report',
    refId: id,
    label: 'Report ' + id,
    digest: hex64('ref:' + id),
    mediaType: 'text/markdown',
    origin: 'local-reporter',
    ...overrides,
  }
}

export const PUBLIC_REF = makeRef('ref-c05-public')
export const DENIED_REF = makeRef('ref-c05-denied', {label: 'DENIED_REF_SECRET_LABEL_5521'})
export const PRIVATE_REF = makeRef('ref-c05-private', {label: 'PRIVATE_REF_SECRET_LABEL_6632', private: true, visibility: 'private'})

export function makeHandoff(overrides = {}) {
  const h = {
    schemaVersion: 1,
    handoffId: 'ho-c05-0001',
    scope: {...SCOPE},
    taskKey: {...TASK_C05},
    baseSha: H0,
    planDigest: PLAN,
    goal: '外部回交与差异预览',
    writeSet: ['packages/tally-engineering-business/src/continuity/report.ts', 'tests/v220/nodes/R81/C05/'],
    acceptance: ['verify:unit', 'typecheck:host'],
    sourceRefs: [PUBLIC_REF],
    previousAttempts: [],
    gaps: [],
    returnFormat: 'receipt-v1',
    ...overrides,
  }
  const p = parseHandoff(h)
  if (!p.ok) throw new Error('bad handoff fixture: ' + p.error.path)
  return p.value
}

export function storeHandoff(store, handoff, overrides = {}) {
  store.putIfAbsent({
    handoff,
    requestKey: 'req-key:' + handoff.handoffId,
    requestDigest: hex64('req-digest:' + handoff.handoffId),
    owner: 'u1',
    revision: 5,
    mode: 'execute',
    lang: 'zh-CN',
    createdAt: NOW,
    context: {},
    ...overrides,
  })
  return handoff
}

export function makeReceipt(overrides = {}) {
  const r = {
    schemaVersion: 1,
    handoffId: 'ho-c05-0001',
    attemptId: 'att-c05-0001',
    sourceSha: H1,
    treeSha: T1,
    changedPaths: ['packages/tally-engineering-business/src/continuity/report.ts'],
    checks: [{id: 'verify:unit', result: 'PASS'}],
    openItems: [],
    links: [PUBLIC_REF],
    ...overrides,
  }
  return r
}

export function makeTaskSpecs() {
  return [
    {
      taskKey: {...TASK_C04},
      title: '交接包与执行提示词',
      criteria: ['verify:unit'],
      writeSet: ['apps/tally-web/src/features/v220/continuity/Handoff.tsx'],
      issue: 780,
      prNumbers: [781],
    },
    {
      taskKey: {...TASK_C05},
      title: '外部回交与差异预览',
      criteria: ['verify:unit'],
      writeSet: ['packages/tally-engineering-business/src/continuity/report.ts', 'tests/v220/nodes/R81/C05/'],
      issue: 905,
      prNumbers: [905],
    },
    {
      taskKey: {...TASK_C06},
      title: '事务接管与中断恢复',
      criteria: ['verify:unit'],
      writeSet: ['apps/tally-host/src/continuity/store.ts'],
      issue: 906,
      prNumbers: [906],
    },
  ]
}

export function ctxFor(subject = 'u1', overrides = {}) {
  const {request: reqOverrides, ...rest} = overrides
  return {
    request: {method: 'POST', path: '/continuity/receipt', origin: ORIGIN, csrf: 'csrf-ok', ...(reqOverrides ?? {})},
    traceId: 'trace-c05',
    actor: subject,
    ...rest,
  }
}

export function makePorts(overrides = {}) {
  const access = {u1: 'write', u2: 'read'}
  const handoffs = overrides.handoffs ?? createMemoryHandoffStore()
  const calls = {listEvidence: 0, githubReads: 0, localReads: 0, dispatch: 0, apply: 0}
  const base = {
    handoffs,
    projects: {
      find: async id => (id === 'p1' ? {projectId: 'p1', name: 'P1', binding: {repoId: 'r1', rootRef: 'root-1', revision: 1}, revision: 3} : null),
      versions: async id => (id === 'p1' ? [{versionId: 'v1'}, {versionId: 'v2'}] : []),
      access: async (pid, who) => (pid === 'p1' ? (access[who] ?? null) : null),
    },
    repositories: {
      find: async id => (id === 'r1' ? {repoId: 'r1', name: REPO} : null),
    },
    anchor: async () => makeAnchor(),
    resolveTasks: async () => makeTaskSpecs(),
    listEvidence: async () => { calls.listEvidence++; return [] },
    clock: () => NOW,
    dispatch: () => { calls.dispatch++ },
    apply: () => { calls.apply++ },
  }
  const {state: _s, ...rest} = overrides
  return {ports: {...base, ...rest}, handoffs, calls, access}
}

export function previewRequest(overrides = {}) {
  return {
    scope: {...SCOPE},
    revision: 5,
    requestId: 'req-c05-' + Math.random().toString(36).slice(2, 12),
    ...overrides,
  }
}

export async function assertRefusal(promise, status, code) {
  try {
    await promise
  } catch (err) {
    if (!err || typeof err !== 'object' || !('status' in err)) throw err
    if (err.status !== status) {
      throw new Error(`expected status ${status}, got ${err.status} (${err.code}): ${err.stack || err.message}`)
    }
    if (code && err.code !== code) {
      throw new Error(`expected code ${code}, got ${err.code}`)
    }
    return err
  }
  throw new Error(`expected Refusal ${status} ${code || ''}, but promise resolved`)
}

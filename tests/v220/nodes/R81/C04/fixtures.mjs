import {createHash} from 'node:crypto'

export const hex64 = label => createHash('sha256').update(String(label)).digest('hex')
export const sha40 = label => createHash('sha1').update(String(label)).digest('hex')

export const H1 = sha40('c04-base-h1')
export const H2 = sha40('c04-head-h2')
export const T1 = sha40('c04-tree-t1')
export const PLAN = hex64('c04-plan-digest')
export const NOW = '2026-12-25T04:30:00.000Z'
export const ORIGIN = 'https://tally.local'

export const TASK_KEY = Object.freeze({projectId: 'p1', versionId: 'v1', phase: 'implementation', taskId: 'C04'})
export const OTHER_TASK_KEY = Object.freeze({projectId: 'p1', versionId: 'v1', phase: 'implementation', taskId: 'C05'})
export const FOREIGN_TASK_KEY = Object.freeze({projectId: 'p2', versionId: 'v9', phase: 'testing', taskId: 'Z99'})
export const DEP_KEY = Object.freeze({projectId: 'p1', versionId: 'v1', phase: 'implementation', taskId: 'C01'})

export const SCOPE = Object.freeze({projectId: 'p1', versionId: 'v1', repoId: 'r1', ref: 'task/tally-v220-r81-continuity'})

export function makeRef(id, overrides = {}) {
  return {
    kind: 'report',
    refId: id,
    label: `Report ${id}`,
    digest: hex64('ref:' + id),
    mediaType: 'text/markdown',
    origin: 'local-verifier',
    ...overrides,
  }
}

export const PUBLIC_REF = makeRef('ref-public-1', {label: '公开验收报告'})
export const ALLOWED_SECOND_REF = makeRef('ref-reader-open', {label: '公开复核说明', kind: 'link', mediaType: 'text/html'})
export const DENIED_REF = makeRef('ref-denied-1', {label: 'DENIED_SECRET_REF_LABEL_9911'})
export const SECOND_USER_DENIED_REF = makeRef('ref-owner-only', {label: 'OWNER_ONLY_REF_LABEL_7722'})
export const PRIVATE_REF = makeRef('ref-private-1', {label: 'PRIVATE_MARKED_REF_LABEL_3355', private: true, visibility: 'private'})
export const CROSS_PROJECT_REF = makeRef('ref-foreign-proj', {label: 'FOREIGN_PROJECT_REF_LABEL_4488', projectId: 'p-foreign'})

export const CROSS_PROJECT_REF_SAFE = {...CROSS_PROJECT_REF}
delete CROSS_PROJECT_REF_SAFE.projectId

export function makeEvidence(id, overrides = {}) {
  return {
    evidenceId: id,
    taskKey: TASK_KEY,
    criterionId: 'verify:unit',
    sourceSha: H1,
    treeSha: T1,
    environment: 'local-node24-win32',
    command: 'verify:unit',
    result: 'PASS',
    ref: PUBLIC_REF,
    summary: `Summary ${id}`,
    kind: 'RECEIPT',
    ...overrides,
  }
}

export function baseInput(overrides = {}) {
  return {
    scope: {...SCOPE},
    task: {
      taskKey: {...TASK_KEY},
      title: '交接包与执行提示词',
      goal: '基于已知任务生成精简 Markdown 与 JSON 交接包，支持无 Tally 回交',
      writeSet: ['tests/v220/nodes/R81/C04/', 'packages/tally-engineering-business/src/continuity/handoff.ts', 'tests/v220/nodes/R81/C04/'],
      dependsOn: [{...DEP_KEY}],
      criteria: [{id: 'verify:unit', text: '单元测试通过'}, '中文验收条件保持不变'],
      commandIds: ['typecheck:business'],
      rev: 3,
    },
    baseSha: H1,
    currentHeadSha: H1,
    planDigest: PLAN,
    commandIds: ['verify:unit', 'verify:unit'],
    sourceRefs: [PUBLIC_REF, ALLOWED_SECOND_REF],
    evidence: [
      makeEvidence('ev-rec-pass'),
      makeEvidence('ev-claim-pass', {kind: 'CLAIM', result: 'PASS', summary: '执行者自称测试全绿'}),
    ],
    attempts: [
      {attemptId: 'att-2', taskKey: TASK_KEY, status: 'FAILED', exitCode: 1, summary: '首次类型检查未通过，缺少返回类型'},
      {attemptId: 'att-1', taskKey: TASK_KEY, status: 'EXITED', exitCode: 0},
    ],
    failureExperience: ['首次类型检查未通过，缺少返回类型'],
    gaps: ['OPEN_ITEM_1'],
    mode: 'execute',
    lang: 'zh-CN',
    handoffId: 'ho-c04-fixture-001',
    ...overrides,
  }
}

export function taskResolution(overrides = {}) {
  const input = baseInput()
  const {task, ...rest} = input
  return {
    ...task,
    ...rest,
    ...overrides,
  }
}

export function handoffRequest(overrides = {}) {
  return {
    scope: {...SCOPE},
    taskKey: {...TASK_KEY},
    revision: 5,
    requestId: 'req-c04-0001',
    mode: 'execute',
    lang: 'zh-CN',
    ...overrides,
  }
}

export function ctxFor(subject = 'u1', overrides = {}) {
  const {request: reqOverrides, ...rest} = overrides
  return {
    request: {method: 'POST', path: '/continuity/handoff', origin: ORIGIN, csrf: 'csrf-ok', ...(reqOverrides ?? {})},
    traceId: 'trace-c04',
    actor: subject,
    ...rest,
  }
}

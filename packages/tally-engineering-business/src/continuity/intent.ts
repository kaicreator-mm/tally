// R8.1 C07 project conversation intent and project-next view contracts (pure, browser-safe, model-free).
// Explicit project operation rules only: never calls an LLM, never executes shell or external tasks,
// never dispatches from pasted text, never echoes private prompt text or secrets in results. Ordinary
// chat messages stay on the original conversation transport; this module is for the explicit project
// operation entry (POST /api/v1/continuity/next and explicit action cards) only.
import type {Id, TaskKey} from '../../../tally-contracts/src/index.ts'
import {parseTaskKey} from '../../../tally-contracts/src/index.ts'
import {parseScope} from '../../../tally-contracts/src/continuity/index.ts'
import type {Anchor, NextSuggestion, Scope} from '../../../tally-contracts/src/continuity/index.ts'
import {redactHandoffText} from './handoff.ts'

export const PROJECT_INTENT_KINDS = ['continue_next', 'inspect_local_agent', 'view_blockers', 'generate_handoff', 'recent_prs'] as const
export type ProjectIntentKind = typeof PROJECT_INTENT_KINDS[number]
export type ProjectIntentLang = 'zh' | 'en'

export const PROJECT_INTENT_ACTIONS: Record<ProjectIntentKind, string> = {
  continue_next: 'continue-next',
  inspect_local_agent: 'inspect-local-agent',
  view_blockers: 'view-blockers',
  generate_handoff: 'generate-handoff',
  recent_prs: 'recent-prs',
}

export const PROJECT_INTENT_LABELS: Record<ProjectIntentLang, Record<ProjectIntentKind, string>> = {
  zh: {
    continue_next: '继续推进',
    inspect_local_agent: '检查本地 Agent 成果',
    view_blockers: '查看阻塞',
    generate_handoff: '生成交接',
    recent_prs: '查看最近 PR',
  },
  en: {
    continue_next: 'Continue',
    inspect_local_agent: 'Check local agent results',
    view_blockers: 'View blockers',
    generate_handoff: 'Generate handoff',
    recent_prs: 'Recent PRs',
  },
}

export function intentUiLang(lang?: unknown): ProjectIntentLang {
  return typeof lang === 'string' && lang.trim().toLowerCase().startsWith('en') ? 'en' : 'zh'
}

export function projectIntentLabel(kind: ProjectIntentKind, lang?: unknown): string {
  return PROJECT_INTENT_LABELS[intentUiLang(lang)][kind]
}

export function isProjectIntentKind(value: unknown): value is ProjectIntentKind {
  return typeof value === 'string' && (PROJECT_INTENT_KINDS as readonly string[]).includes(value)
}

const KIND_ALIASES: Record<string, ProjectIntentKind> = {
  continue_next: 'continue_next', 'continue-next': 'continue_next', next: 'continue_next', continue: 'continue_next',
  resume: 'continue_next', resume_next: 'continue_next', 'resume-next': 'continue_next',
  inspect_local_agent: 'inspect_local_agent', 'inspect-local-agent': 'inspect_local_agent',
  local_agent: 'inspect_local_agent', 'local-agent': 'inspect_local_agent',
  check_local_agent: 'inspect_local_agent', 'check-local-agent': 'inspect_local_agent',
  view_blockers: 'view_blockers', 'view-blockers': 'view_blockers', blockers: 'view_blockers',
  generate_handoff: 'generate_handoff', 'generate-handoff': 'generate_handoff', handoff: 'generate_handoff',
  'export-handoff': 'generate_handoff',
  recent_prs: 'recent_prs', 'recent-prs': 'recent_prs', prs: 'recent_prs', 'recent-pr': 'recent_prs',
  'recent-pull-requests': 'recent_prs', 'pull-requests': 'recent_prs',
}

const EXACT_COMPACT: Record<string, ProjectIntentKind> = {}
function registerExact(kind: ProjectIntentKind, phrases: readonly string[]): void {
  for (const p of phrases) EXACT_COMPACT[p.replace(/\s+/g, '').toLowerCase()] = kind
}
registerExact('continue_next', [
  '继续推进', '接着推进', '继续', '下一步', '下一步做什么', '接下来做什么', '继续下一步', '继续推进下一步',
  '继续干活', '往下做', '接着做', '接着往下做', '推进', '请继续推进下一步',
  'continue', 'continue next', 'continue next task', 'continue the next task', 'continue with the next task',
  'continue work', 'continue working', 'keep going', 'next step', 'what is next', "what's next", 'next task', 'proceed', 'resume work',
])
registerExact('inspect_local_agent', [
  '检查本地 Agent 成果', '检查本地agent成果', '本地 Agent 成果', '本地agent成果', '检查本地成果',
  '看看本地 Agent 的结果', '查看本地 Agent 成果', '检查本地 Agent 产出',
  'check local agent results', 'inspect local agent results', 'inspect local agent output',
  'check local agent output', 'check local agent work', 'check local agent progress',
  'review local agent results', 'local agent results',
])
registerExact('view_blockers', [
  '查看阻塞', '查看阻塞原因', '阻塞', '有什么阻塞', '看看阻塞', '列出阻塞', '阻塞原因',
  '现在卡在哪里', '卡在哪里', '哪里卡住了', '卡住了',
  'view blockers', 'show blockers', 'list blockers', 'what blockers', 'blockers',
  'what is blocking', "what's blocking", "what's blocking us", 'what is blocking us', 'why blocked',
])
registerExact('generate_handoff', [
  '生成交接', '生成交接包', '导出交接', '导出交接提示词', '生成 handoff', '生成交接提示词', '交接', '交接提示词',
  'generate handoff', 'create a handoff', 'create handoff', 'export handoff', 'export handoff prompt',
  'build handoff', 'handoff', 'handoff prompt', 'make a handoff',
])
registerExact('recent_prs', [
  '查看最近 PR', '查看最近PR', '最近 PR', '最近的 PR', '最近 PR 列表', '最近合并请求', '查看最近合并请求', '最近拉取请求',
  'recent PRs', 'recent PR', 'recent pull requests', 'show recent pull requests', 'show recent PRs',
  'latest PRs', 'latest PR', 'list PRs', 'list pull requests', 'recent pull request',
])

const SIGNAL_RULES: Record<ProjectIntentKind, readonly RegExp[]> = {
  continue_next: [
    /(?:继续|接着|往下)\s*(?:推进|做|执行|干)?/, /下一步/,
    /\bcontinue\b/, /\bkeep\s+going\b/, /\bnext\s+(?:step|task)\b/, /\bwhat(?:'s|\s+is)\s+next\b/, /\bresume\s+work\b/, /\bproceed\b/,
  ],
  inspect_local_agent: [
    /本地\s*agent\s*(?:成果|结果|产出|工作|进展)/i, /检查\s*本地\s*(?:agent\s*)?(?:成果|结果|产出|改动)/i, /看看\s*本地\s*agent/i,
    /\b(?:check|inspect|review|show|view)\b[^.\n]{0,32}\blocal\s+agent\b/, /\blocal\s+agent\s+(?:results?|output|work|progress)\b/,
  ],
  view_blockers: [
    /阻塞/, /卡(?:在|住)/,
    /\bblockers?\b/, /\bblocking\b/, /\bblocked\b/,
  ],
  generate_handoff: [
    /交接/, /\bhand\s*off\b/,
  ],
  recent_prs: [
    /最近\s*(?:的\s*)?(?:pr|合并请求|拉取请求)/i, /查看\s*(?:最近|最新)?\s*(?:pr|合并请求|拉取请求)/i,
    /\brecent\s+(?:prs?|pull\s+requests?)\b/, /\blatest\s+(?:prs?|pull\s+requests?)\b/,
    /\b(?:show|view|list|check)\s+(?:recent\s+|latest\s+)?(?:prs|pull\s+requests)\b/,
  ],
}

export type ProjectIntentResolution =
  | {status: 'matched', kind: ProjectIntentKind, lang: ProjectIntentLang, rule: string, matchedBy: 'kind' | 'exact' | 'rule'}
  | {
      status: 'clarify'
      reason: 'INTENT_REQUIRED' | 'AMBIGUOUS_INTENT' | 'UNCLEAR_INTENT' | 'UNSUPPORTED_INTENT' | 'PASTED_CONTENT_NOT_DISPATCHED'
      candidates: ProjectIntentKind[]
      lang: ProjectIntentLang
    }

const isObj = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v)

function stripPolite(s: string): string {
  return s
    .replace(/^(?:请问|请帮我|请|麻烦你|麻烦|帮我|please\s+|can\s+you\s+|could\s+you\s+|would\s+you\s+)+/i, '')
    .replace(/(?:一下|一下呢|好吗|好吗？|[?？!！。.,，\s])+$/g, '')
    .trim()
}

export function resolveProjectIntent(input: unknown, options?: {lang?: unknown}): ProjectIntentResolution {
  const lang = intentUiLang(options?.lang)
  let kindRaw: unknown
  let textRaw: unknown
  let origin: string | undefined
  if (typeof input === 'string') {
    textRaw = input
  } else if (isObj(input)) {
    kindRaw = input.kind
    textRaw = input.text !== undefined ? input.text : input.query
    origin = typeof input.origin === 'string' ? input.origin : undefined
  } else {
    return {status: 'clarify', reason: 'INTENT_REQUIRED', candidates: [...PROJECT_INTENT_KINDS], lang}
  }

  if (kindRaw !== undefined) {
    if (typeof kindRaw !== 'string' || !kindRaw.trim()) {
      return {status: 'clarify', reason: 'UNSUPPORTED_INTENT', candidates: [...PROJECT_INTENT_KINDS], lang}
    }
    const trimmed = kindRaw.trim()
    const mapped = KIND_ALIASES[trimmed] ?? KIND_ALIASES[trimmed.toLowerCase()]
    if (!mapped) return {status: 'clarify', reason: 'UNSUPPORTED_INTENT', candidates: [...PROJECT_INTENT_KINDS], lang}
    return {status: 'matched', kind: mapped, lang, rule: 'explicit-kind', matchedBy: 'kind'}
  }

  if (typeof textRaw !== 'string') {
    return {status: 'clarify', reason: 'INTENT_REQUIRED', candidates: [...PROJECT_INTENT_KINDS], lang}
  }
  const trimmed = textRaw.trim()
  if (!trimmed) return {status: 'clarify', reason: 'INTENT_REQUIRED', candidates: [...PROJECT_INTENT_KINDS], lang}

  // Pasted material, code blocks and multi-line logs/reports are data, never auto-dispatched commands.
  const nonEmptyLines = trimmed.split(/\r?\n/).map(l => l.trim()).filter(Boolean)
  if (origin === 'paste' || trimmed.includes('```') || nonEmptyLines.length >= 3 || trimmed.length > 280) {
    return {status: 'clarify', reason: 'PASTED_CONTENT_NOT_DISPATCHED', candidates: [...PROJECT_INTENT_KINDS], lang}
  }

  const norm = trimmed.replace(/\s+/g, ' ').toLowerCase()
  const stripped = stripPolite(norm)
  const kindKey = KIND_ALIASES[norm] ?? KIND_ALIASES[norm.replace(/\s+/g, '')] ?? KIND_ALIASES[stripped]
  if (kindKey) return {status: 'matched', kind: kindKey, lang, rule: 'kind-string', matchedBy: 'exact'}

  for (const candidate of [stripped, norm]) {
    const compact = candidate.replace(/\s+/g, '')
    const hit = EXACT_COMPACT[compact]
    if (hit) return {status: 'matched', kind: hit, lang, rule: 'exact-phrase', matchedBy: 'exact'}
  }

  const matchedKinds = PROJECT_INTENT_KINDS.filter(kind => SIGNAL_RULES[kind].some(re => re.test(stripped) || re.test(norm)))
  if (matchedKinds.length === 1) {
    const kind = matchedKinds[0] as ProjectIntentKind
    return {status: 'matched', kind, lang, rule: 'bilingual-rule', matchedBy: 'rule'}
  }
  if (matchedKinds.length > 1) return {status: 'clarify', reason: 'AMBIGUOUS_INTENT', candidates: matchedKinds, lang}
  return {status: 'clarify', reason: 'UNCLEAR_INTENT', candidates: [...PROJECT_INTENT_KINDS], lang}
}

// Discoverable aliases for downstream workbench/CLI callers (C08/C09).
export const classifyProjectIntent = resolveProjectIntent
export const parseProjectIntent = resolveProjectIntent

export const PROJECT_NEXT_CLARIFY_REASONS = [
  'PROJECT_REQUIRED', 'VERSION_REQUIRED', 'MULTIPLE_VERSIONS', 'TASK_REQUIRED',
  'INTENT_REQUIRED', 'AMBIGUOUS_INTENT', 'UNCLEAR_INTENT', 'UNSUPPORTED_INTENT', 'PASTED_CONTENT_NOT_DISPATCHED',
] as const
export type ProjectNextClarifyReason = typeof PROJECT_NEXT_CLARIFY_REASONS[number]

export type ClarificationOption = {
  id: string
  label: string
  projectId?: string
  versionId?: string
  intent?: ProjectIntentKind
}

export type ProjectNextTarget = {
  kind: 'projects' | 'versions' | 'workbench' | 'task' | 'handoff' | 'preview' | 'sources' | 'prs' | 'conversation'
  href: string
  projectId?: string
  versionId?: string
  taskKey?: TaskKey
}

export type RecentPullItem = {
  number: number
  title: string
  state: string
  draft: boolean
  headSha: string | null
  updatedAt: string | null
  repository: string | null
  externalUrl: string | null
  sourceRef: string
}

export type ProjectNextC06Binding = {
  method: 'GET' | 'POST'
  path: string
  scope: Scope
  revision: number
  intent: ProjectIntentKind
  taskKey?: TaskKey
}

export type ProjectNextCard = {
  cardId: string
  kind: string
  intent: ProjectIntentKind
  action: string
  title: string
  summary: string
  scope: Scope
  taskKey?: TaskKey
  priority: number
  ready: boolean
  basis: string[]
  reasons: string[]
  evidenceRefs: string[]
  gaps: string[]
  href: string
  target: ProjectNextTarget
  links: {kind: 'internal' | 'external-pr', label: string, href: string}[]
  externalUrl?: string
  c06: ProjectNextC06Binding
  nextSuggestion: NextSuggestion
  executable: false
  autoApplicable: false
  executionRoute: 'existing-claim-dispatch'
}

export type ProjectNextOk = {
  schemaVersion: 1
  kind: 'NEXT_RECOMMENDATION'
  status: 'ok'
  intent: ProjectIntentKind
  intentLabel: string
  scope: Scope
  revision: number
  requestedRevision: number | null
  initialized: boolean
  anchor: Anchor | null
  suggestions: NextSuggestion[]
  next: NextSuggestion[]
  cards: ProjectNextCard[]
  basis: string[]
  gaps: string[]
  href: string
  target: ProjectNextTarget
  prs: RecentPullItem[]
  handoff: {taskKey: TaskKey, mode: 'execute' | 'review', href: string} | null
  clarification: null
  traceId: string
  requestId?: string
  readOnly: true
  dispatched: false
  executed: false
}

export type ProjectNextClarify = {
  schemaVersion: 1
  kind: 'NEXT_CLARIFICATION'
  status: 'clarify'
  reason: ProjectNextClarifyReason
  questions: string[]
  options: ClarificationOption[]
  scopeInput: {projectId?: string, versionId?: string, repoId?: string, ref?: string}
  intentKind?: ProjectIntentKind
  cards: ProjectNextCard[]
  suggestions: NextSuggestion[]
  next: NextSuggestion[]
  gaps: string[]
  href: string
  target: ProjectNextTarget
  clarification: {reason: ProjectNextClarifyReason, questions: string[], options: ClarificationOption[]}
  traceId: string
  requestId?: string
  readOnly: true
  dispatched: false
  executed: false
}

export type ProjectNextResult = ProjectNextOk | ProjectNextClarify

export type ProjectNextRequest = {
  scope: {
    projectId?: string
    versionId?: string
    repoId?: string
    ref?: string
    taskKey?: TaskKey
  }
  revision?: number
  intent: {kind: ProjectIntentKind, origin?: string, mode?: 'execute' | 'review'} | {text: string, origin: string}
  taskKey?: TaskKey
  requestId?: string
  candidateVersions?: string[]
  lang?: string
}

const SAFE_ID_RE = /^[^\x00-\x1f\x7f/\\]{1,200}$/

export function isSafeTargetHref(href: unknown): href is string {
  return typeof href === 'string' && href.length > 2 && href.length <= 600 &&
    !/[\x00-\x1f\x7f]/.test(href) && !/\s/.test(href) &&
    (href.startsWith('#/') || (href.startsWith('/') && !href.startsWith('//'))) &&
    !/^#?\/(?:\/|\\)/.test(href)
}

export function safeExternalPrUrl(value: unknown): string | null {
  if (typeof value !== 'string' || value.length > 300 || /[\s\x00-\x1f]/.test(value)) return null
  if (value.includes('..') || value.includes('%')) return null
  const m = /^https:\/\/github\.com\/([A-Za-z0-9](?:[A-Za-z0-9-]{0,38}))\/([A-Za-z0-9_.-]{1,100})\/pull\/([1-9]\d{0,9})$/.exec(value)
  if (!m) return null
  const owner = m[1] as string, repo = m[2] as string, num = m[3] as string
  if (repo.endsWith('.') || num.length > 10) return null
  return `https://github.com/${owner}/${repo}/pull/${Number(num)}`
}

// Clean untrusted repo/PR/handoff text for display: redact secret patterns and strip HTML delimiters.
export function cleanIntentText(value: unknown, max = 160): string {
  const raw = typeof value === 'string' ? value : ''
  const noTags = raw.replace(/<\/?[A-Za-z][^>]*>/g, ' ').replace(/[<>]/g, '').replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]+/g, ' ')
  const pre = noTags.replace(/(?:bearer\s+\S+|token\s*=\s*\S+|password\s*=\s*\S+|gh[pousr]_[A-Za-z0-9]+|github_pat_\S+|\bsk-[A-Za-z0-9_-]+)/gi, '[redacted]')
  const redacted = redactHandoffText(pre, max * 2).replace(/(?:bearer\s+|token\s*=\s*|password\s*=\s*)\S*/gi, '[redacted]')
  const oneLine = redacted.replace(/\s+/g, ' ').trim().slice(0, max).trim()
  return oneLine || 'item'
}

export function clarifyQuestions(reason: ProjectNextClarifyReason, lang?: unknown): string[] {
  const en = intentUiLang(lang) === 'en'
  switch (reason) {
    case 'PROJECT_REQUIRED':
      return [en ? 'Select a project before running a project operation.' : '请先选择要操作的项目。']
    case 'VERSION_REQUIRED':
      return [en ? 'Select a target version for this project (none is selected).' : '该项目尚未选择目标版本，请先选择版本。']
    case 'MULTIPLE_VERSIONS':
      return [en ? 'This project has multiple candidate versions. Choose one target version first.' : '该项目有多个候选版本，请先明确选择一个目标版本。']
    case 'TASK_REQUIRED':
      return [en ? 'Choose a target task before preparing its handoff.' : '请先选择要生成交接的目标任务。']
    case 'INTENT_REQUIRED':
      return [en ? 'Type a short project command or pick one of the five project actions.' : '请输入简短的项目指令，或选择下方五种项目操作之一。']
    case 'AMBIGUOUS_INTENT':
      return [en ? 'Your input matches more than one project action. Which single action do you want?' : '输入匹配到多个项目操作，请明确选择一个操作。']
    case 'PASTED_CONTENT_NOT_DISPATCHED':
      return [en ? 'Pasted or multi-line text is treated as data and is never auto-dispatched. Pick an explicit action or type a short command.' : '粘贴或多行内容只作为数据，不会自动派发。请点击明确操作按钮或输入简短指令。']
    case 'UNSUPPORTED_INTENT':
    case 'UNCLEAR_INTENT':
    default:
      return [en ? 'Which project operation did you mean? Pick one below.' : '未能确定你的项目操作意图，请从下方选择一种操作。']
  }
}

export type BuildProjectNextRequestInput = {
  scope?: Record<string, unknown>
  projectId?: unknown
  versionId?: unknown
  repoId?: unknown
  ref?: unknown
  taskKey?: unknown
  revision?: unknown
  kind?: unknown
  text?: unknown
  origin?: unknown
  mode?: unknown
  requestId?: unknown
  candidateVersions?: unknown
  lang?: unknown
}

export function buildProjectNextRequest(input: BuildProjectNextRequestInput): ProjectNextRequest {
  const srcScope = isObj(input.scope) ? input.scope : {}
  const pickStr = (key: string, fallback: unknown): string | undefined => {
    const v = srcScope[key] !== undefined ? srcScope[key] : fallback
    return typeof v === 'string' && v.trim() ? v.trim() : undefined
  }
  const scope: ProjectNextRequest['scope'] = {}
  const pid = pickStr('projectId', input.projectId)
  const vid = pickStr('versionId', input.versionId)
  const rid = pickStr('repoId', input.repoId)
  const ref = pickStr('ref', input.ref)
  if (pid) scope.projectId = pid
  if (vid) scope.versionId = vid
  if (rid) scope.repoId = rid
  if (ref) scope.ref = ref

  const rawTaskKey = input.taskKey !== undefined ? input.taskKey : srcScope.taskKey
  if (rawTaskKey !== undefined) {
    const tk = parseTaskKey(rawTaskKey)
    if (tk.ok) {
      scope.taskKey = {...tk.value}
    }
  }

  let intent: ProjectNextRequest['intent']
  if (typeof input.kind === 'string' && input.kind.trim()) {
    const origin = typeof input.origin === 'string' && input.origin.trim() ? input.origin : 'button'
    const nextIntent: Extract<ProjectNextRequest['intent'], {kind: ProjectIntentKind}> = {kind: input.kind as ProjectIntentKind, origin}
    if (input.mode === 'review' || input.mode === 'execute') nextIntent.mode = input.mode
    intent = nextIntent
  } else if (typeof input.text === 'string') {
    const origin = typeof input.origin === 'string' && input.origin.trim() ? input.origin : 'typed'
    intent = {text: input.text, origin}
  } else {
    intent = {text: '', origin: 'typed'}
  }
  const req: ProjectNextRequest = {scope, intent}

  if (typeof input.revision === 'number') req.revision = input.revision
  if (rawTaskKey !== undefined && scope.taskKey) req.taskKey = {...scope.taskKey}
  if (typeof input.requestId === 'string' && input.requestId.trim()) req.requestId = input.requestId
  if (Array.isArray(input.candidateVersions)) {
    const versions: string[] = []
    for (const item of input.candidateVersions) {
      const v = typeof item === 'string' ? item : isObj(item) && typeof item.versionId === 'string' ? item.versionId : ''
      if (v.trim() && !versions.includes(v.trim())) versions.push(v.trim())
    }
    if (versions.length) req.candidateVersions = versions
  }
  if (typeof input.lang === 'string' && input.lang.trim()) req.lang = input.lang
  return req
}

function isStringArray(v: unknown): v is string[] {
  return Array.isArray(v) && v.every(x => typeof x === 'string')
}

function parseTargetLoose(raw: unknown, fallbackHref: string): ProjectNextTarget {
  const o = isObj(raw) ? raw : {}
  const kindRaw = typeof o.kind === 'string' ? o.kind : 'workbench'
  const allowed: ProjectNextTarget['kind'][] = ['projects', 'versions', 'workbench', 'task', 'handoff', 'preview', 'sources', 'prs', 'conversation']
  const kind = (allowed as string[]).includes(kindRaw) ? kindRaw as ProjectNextTarget['kind'] : 'workbench'
  const hrefRaw = typeof o.href === 'string' ? o.href : fallbackHref
  if (!isSafeTargetHref(hrefRaw)) throw new Error('INVALID_NEXT_RESULT:target.href')
  const t: ProjectNextTarget = {kind, href: hrefRaw}
  if (typeof o.projectId === 'string' && o.projectId) t.projectId = o.projectId
  if (typeof o.versionId === 'string' && o.versionId) t.versionId = o.versionId
  if (isObj(o.taskKey)) {
    const tk = parseTaskKey(o.taskKey)
    if (tk.ok) t.taskKey = {...tk.value}
  }
  return t
}

function parseCardLoose(raw: unknown, fallbackScope: Scope, fallbackIntent: ProjectIntentKind): ProjectNextCard {
  if (!isObj(raw)) throw new Error('INVALID_NEXT_RESULT:card')
  const sp = parseScope(raw.scope ?? fallbackScope)
  if (!sp.ok) throw new Error('INVALID_NEXT_RESULT:card.scope')
  const scope = sp.value
  if (scope.projectId !== fallbackScope.projectId || scope.versionId !== fallbackScope.versionId) {
    throw new Error('INVALID_NEXT_RESULT:card.scope')
  }
  const href = typeof raw.href === 'string' ? raw.href : ''
  if (!isSafeTargetHref(href)) throw new Error('INVALID_NEXT_RESULT:card.href')
  const title = cleanIntentText(typeof raw.title === 'string' ? raw.title : 'suggestion', 200)
  const intent = isProjectIntentKind(raw.intent) ? raw.intent : fallbackIntent
  const kind = typeof raw.kind === 'string' && raw.kind ? raw.kind : typeof raw.action === 'string' && raw.action ? raw.action : PROJECT_INTENT_ACTIONS[intent]
  const action = typeof raw.action === 'string' && raw.action ? raw.action : kind
  const links: ProjectNextCard['links'] = []
  if (Array.isArray(raw.links)) {
    for (const l of raw.links) {
      if (!isObj(l) || typeof l.label !== 'string') continue
      if (l.kind === 'external-pr') {
        const safe = safeExternalPrUrl(l.href)
        if (!safe) throw new Error('INVALID_NEXT_RESULT:card.links')
        links.push({kind: 'external-pr', label: cleanIntentText(l.label, 120), href: safe})
      } else if (typeof l.href === 'string' && isSafeTargetHref(l.href)) {
        links.push({kind: 'internal', label: cleanIntentText(l.label, 120), href: l.href})
      }
    }
  }
  let taskKey: TaskKey | undefined
  if (raw.taskKey !== undefined) {
    const tk = parseTaskKey(raw.taskKey)
    if (!tk.ok || tk.value.projectId !== scope.projectId || tk.value.versionId !== scope.versionId) throw new Error('INVALID_NEXT_RESULT:card.taskKey')
    taskKey = {...tk.value}
  }
  let externalUrl: string | undefined
  if (raw.externalUrl !== undefined && raw.externalUrl !== null) {
    const u = safeExternalPrUrl(raw.externalUrl)
    if (!u) throw new Error('INVALID_NEXT_RESULT:card.externalUrl')
    externalUrl = u
  }
  const c06raw = isObj(raw.c06) ? raw.c06 : {}
  const c06Path = typeof c06raw.path === 'string' && c06raw.path.startsWith('/api/v1/continuity/') ? c06raw.path : '/api/v1/continuity/state'
  const c06Method = c06raw.method === 'POST' ? 'POST' : 'GET'
  const c06: ProjectNextC06Binding = {method: c06Method, path: c06Path, scope, revision: typeof c06raw.revision === 'number' ? c06raw.revision : 0, intent}
  if (taskKey) c06.taskKey = {...taskKey}

  const nextSuggestion: NextSuggestion = {action: action as Id, label: cleanIntentText(isObj(raw.nextSuggestion) && typeof raw.nextSuggestion.label === 'string' ? raw.nextSuggestion.label : title, 200), href}
  if (isObj(raw.nextSuggestion) && typeof raw.nextSuggestion.action === 'string' && raw.nextSuggestion.action.trim()) {
    nextSuggestion.action = raw.nextSuggestion.action as Id
  }
  if (taskKey) nextSuggestion.taskKey = {...taskKey}

  const card: ProjectNextCard = {
    cardId: typeof raw.cardId === 'string' && raw.cardId ? raw.cardId : 'card-' + action,
    kind, intent, action, title,
    summary: typeof raw.summary === 'string' && raw.summary.trim() ? cleanIntentText(raw.summary, 300) : '',
    scope,
    ...(taskKey ? {taskKey} : {}),
    priority: typeof raw.priority === 'number' && Number.isFinite(raw.priority) ? raw.priority : 5,
    ready: raw.ready !== false,
    basis: isStringArray(raw.basis) ? raw.basis.map(x => x.slice(0, 300)) : [],
    reasons: isStringArray(raw.reasons) ? raw.reasons.map(x => cleanIntentText(x, 300)) : [],
    evidenceRefs: isStringArray(raw.evidenceRefs) ? raw.evidenceRefs.map(x => x.slice(0, 200)) : [],
    gaps: isStringArray(raw.gaps) ? raw.gaps.map(x => x.slice(0, 120)) : [],
    href,
    target: parseTargetLoose(raw.target, href),
    links,
    ...(externalUrl ? {externalUrl} : {}),
    c06,
    nextSuggestion,
    executable: false,
    autoApplicable: false,
    executionRoute: 'existing-claim-dispatch',
  }
  return card
}

export function tryParseProjectNextResult(value: unknown): {ok: true, value: ProjectNextResult} | {ok: false, error: string} {
  try {
    if (!isObj(value)) return {ok: false, error: 'not-object'}
    const traceId = typeof value.traceId === 'string' && value.traceId ? value.traceId : 'trace'
    const requestId = typeof value.requestId === 'string' && value.requestId ? value.requestId : undefined
    if (value.status === 'clarify') {
      const reasonRaw = typeof value.reason === 'string' ? value.reason : (isObj(value.clarification) && typeof value.clarification.reason === 'string' ? value.clarification.reason : 'UNCLEAR_INTENT')
      const reason = (PROJECT_NEXT_CLARIFY_REASONS as readonly string[]).includes(reasonRaw) ? reasonRaw as ProjectNextClarifyReason : 'UNCLEAR_INTENT'
      const qRaw = isObj(value.clarification) && Array.isArray(value.clarification.questions) ? value.clarification.questions : value.questions
      const questions = isStringArray(qRaw) ? qRaw.map(q => cleanIntentText(q, 300)) : clarifyQuestions(reason)
      const oRaw = isObj(value.clarification) && Array.isArray(value.clarification.options) ? value.clarification.options : value.options
      const options: ClarificationOption[] = []
      if (Array.isArray(oRaw)) {
        oRaw.slice(0, 50).forEach((o, i) => {
          if (!isObj(o)) return
          const opt: ClarificationOption = {
            id: typeof o.id === 'string' && o.id ? o.id : 'opt-' + i,
            label: cleanIntentText(typeof o.label === 'string' ? o.label : o.id, 160),
          }
          if (typeof o.projectId === 'string' && SAFE_ID_RE.test(o.projectId)) opt.projectId = o.projectId
          if (typeof o.versionId === 'string' && SAFE_ID_RE.test(o.versionId)) opt.versionId = o.versionId
          if (isProjectIntentKind(o.intent)) opt.intent = o.intent
          options.push(opt)
        })
      }
      const href = typeof value.href === 'string' ? value.href : '#/projects'
      if (!isSafeTargetHref(href)) return {ok: false, error: 'clarify.href'}
      const scopeInputRaw = isObj(value.scopeInput) ? value.scopeInput : {}
      const scopeInput: ProjectNextClarify['scopeInput'] = {}
      for (const k of ['projectId', 'versionId', 'repoId', 'ref'] as const) {
        const v = scopeInputRaw[k]
        if (typeof v === 'string' && v.trim()) scopeInput[k] = v.trim()
      }
      const out: ProjectNextClarify = {
        schemaVersion: 1, kind: 'NEXT_CLARIFICATION', status: 'clarify', reason, questions, options, scopeInput,
        ...(isProjectIntentKind(value.intentKind) ? {intentKind: value.intentKind} : {}),
        cards: [], suggestions: [], next: [],
        gaps: isStringArray(value.gaps) ? value.gaps : [reason],
        href, target: parseTargetLoose(value.target, href),
        clarification: {reason, questions, options}, traceId,
        ...(requestId ? {requestId} : {}),
        readOnly: true, dispatched: false, executed: false,
      }
      return {ok: true, value: out}
    }
    if (value.status === 'ok') {
      const sp = parseScope(value.scope)
      if (!sp.ok) return {ok: false, error: 'ok.scope'}
      const scope = sp.value
      const intent = isProjectIntentKind(value.intent) ? value.intent : 'continue_next'
      if (!Array.isArray(value.cards)) return {ok: false, error: 'ok.cards'}
      const cards = value.cards.map(c => parseCardLoose(c, scope, intent))
      const href = typeof value.href === 'string' && isSafeTargetHref(value.href) ? value.href : (cards[0]?.href ?? '#/workbench')
      if (!isSafeTargetHref(href)) return {ok: false, error: 'ok.href'}
      const suggestions: NextSuggestion[] = cards.map(c => ({...c.nextSuggestion}))
      const prs: RecentPullItem[] = []
      if (Array.isArray(value.prs)) {
        for (const p of value.prs.slice(0, 50)) {
          if (!isObj(p) || typeof p.number !== 'number' || !Number.isSafeInteger(p.number) || p.number <= 0) continue
          prs.push({
            number: p.number, title: cleanIntentText(p.title, 160), state: cleanIntentText(p.state, 40),
            draft: p.draft === true, headSha: typeof p.headSha === 'string' ? p.headSha : null,
            updatedAt: typeof p.updatedAt === 'string' ? p.updatedAt : null,
            repository: typeof p.repository === 'string' ? cleanIntentText(p.repository, 120) : null,
            externalUrl: safeExternalPrUrl(p.externalUrl), sourceRef: typeof p.sourceRef === 'string' ? p.sourceRef.slice(0, 200) : '',
          })
        }
      }
      const handoffRaw = isObj(value.handoff) ? value.handoff : null
      let handoff: ProjectNextOk['handoff'] = null
      if (handoffRaw && isObj(handoffRaw.taskKey)) {
        const tk = parseTaskKey(handoffRaw.taskKey)
        if (tk.ok) handoff = {taskKey: {...tk.value}, mode: handoffRaw.mode === 'review' ? 'review' : 'execute', href: isSafeTargetHref(handoffRaw.href) ? handoffRaw.href as string : href}
      }
      const out: ProjectNextOk = {
        schemaVersion: 1, kind: 'NEXT_RECOMMENDATION', status: 'ok', intent,
        intentLabel: cleanIntentText(typeof value.intentLabel === 'string' ? value.intentLabel : projectIntentLabel(intent), 120),
        scope, revision: typeof value.revision === 'number' && Number.isSafeInteger(value.revision) && value.revision >= 0 ? value.revision : 0,
        requestedRevision: typeof value.requestedRevision === 'number' && Number.isSafeInteger(value.requestedRevision) ? value.requestedRevision : null,
        initialized: value.initialized !== false, anchor: isObj(value.anchor) ? value.anchor as unknown as Anchor : null,
        suggestions, next: suggestions, cards,
        basis: isStringArray(value.basis) ? value.basis : [], gaps: isStringArray(value.gaps) ? value.gaps : [],
        href, target: parseTargetLoose(value.target, href), prs, handoff, clarification: null, traceId,
        ...(requestId ? {requestId} : {}),
        readOnly: true, dispatched: false, executed: false,
      }
      return {ok: true, value: out}
    }
    return {ok: false, error: 'status'}
  } catch (e) {
    return {ok: false, error: e instanceof Error ? e.message : 'invalid'}
  }
}

export function parseProjectNextResult(value: unknown): ProjectNextResult {
  const r = tryParseProjectNextResult(value)
  if (!r.ok) throw new Error('INVALID_NEXT_RESULT:' + r.error)
  return r.value
}

export const PROJECT_INTENT_UI_COPY = {
  zh: {
    conversationMode: '普通对话',
    projectMode: '项目操作',
    modeGroupLabel: '对话或项目操作方式',
    scopePrefix: '目标范围',
    unselected: '未选择',
    readOnlyNotice: '只读建议 · 与普通对话分开，不会自动派发或执行外部任务',
    commandLabel: '项目操作指令',
    commandPlaceholder: '输入项目指令（如：继续推进），或点击上方操作按钮',
    sendCommand: '执行指令',
    commandHelp: 'Enter 发送项目指令 · Shift+Enter 换行',
    retry: '重试',
    checking: '正在核对项目状态…',
    errorPrefix: '项目操作未完成',
    basisTitle: '依据',
    gapsTitle: '缺口',
    noGaps: '当前快照未记录该动作的额外缺口',
    openTarget: '打开目标',
    openHandoff: '准备交接',
    hideHandoff: '收起交接',
    clarifyTitle: '需要先澄清',
    intentGroupLabel: '明确项目操作',
    projectIdLabel: '目标项目 ID',
    versionIdLabel: '目标版本 ID',
  },
  en: {
    conversationMode: 'Conversation',
    projectMode: 'Project operation',
    modeGroupLabel: 'Conversation or project operation mode',
    scopePrefix: 'Target scope',
    unselected: 'Not selected',
    readOnlyNotice: 'Read-only suggestions · separate from chat; never auto-dispatches or runs external tasks',
    commandLabel: 'Project operation command',
    commandPlaceholder: 'Type a project command (e.g. continue), or choose an action above',
    sendCommand: 'Run command',
    commandHelp: 'Enter to send project command · Shift+Enter for a new line',
    retry: 'Retry',
    checking: 'Checking project state…',
    errorPrefix: 'Project operation failed',
    basisTitle: 'Basis',
    gapsTitle: 'Gaps',
    noGaps: 'No extra gaps recorded for this action in the snapshot',
    openTarget: 'Open target',
    openHandoff: 'Prepare handoff',
    hideHandoff: 'Hide handoff',
    clarifyTitle: 'Clarification needed',
    intentGroupLabel: 'Explicit project actions',
    projectIdLabel: 'Target project ID',
    versionIdLabel: 'Target version ID',
  },
} as const

export function projectIntentUiCopy(lang?: unknown) {
  return PROJECT_INTENT_UI_COPY[intentUiLang(lang)]
}

// ---- R8.2 T06 Chat exchange read-only instructions (preview-only; never upload/confirm/dispatch) ----
// Kept separate from R8.1 C07 PROJECT_INTENT_KINDS so existing project-command parity stays intact.

export const EXCHANGE_INSTRUCTION_KINDS = ['exchange_check_updates', 'exchange_prepare_handoff', 'exchange_check_reply'] as const
export type ExchangeInstructionKind = typeof EXCHANGE_INSTRUCTION_KINDS[number]

export const EXCHANGE_DIALOG_MODE_FOR_INTENT: Readonly<Record<ExchangeInstructionKind, 'inbox' | 'outbox' | 'reply'>> = Object.freeze({
  exchange_check_updates: 'inbox',
  exchange_prepare_handoff: 'outbox',
  exchange_check_reply: 'reply',
})

export type ExchangeInstructionResolution = {
  kind: ExchangeInstructionKind | 'none'
  matched: boolean
  action: 'open-preview-only' | 'none'
  openPreview: boolean
  upload: false
  confirm: false
  dispatch: false
  dialogMode: 'inbox' | 'outbox' | 'reply' | null
  reason: string
}

export function exchangeInstructionLabel(kind: ExchangeInstructionKind, lang?: unknown): string {
  const en = intentUiLang(lang) === 'en'
  if (kind === 'exchange_check_updates') return en ? 'Check updates' : '检查更新'
  if (kind === 'exchange_prepare_handoff') return en ? 'Prepare handoff' : '准备交接'
  return en ? 'Check reply' : '核对回报'
}

export function resolveExchangeInstruction(input: unknown, options?: {lang?: unknown}): ExchangeInstructionResolution {
  void options
  const base = {upload: false as const, confirm: false as const, dispatch: false as const}
  if (typeof input !== 'string' || !input.trim()) return {...base, kind: 'none', matched: false, action: 'none', openPreview: false, dialogMode: null, reason: 'EMPTY_OR_NON_TEXT'}
  const s = input.trim().toLowerCase()
  const has = (...subs: string[]) => subs.some(sub => s.includes(sub))

  if (has('检查更新', '收件更新', '刷新收件', '看看更新', 'check updates', 'check for updates', 'check inbox') || /检查[^更新]{0,12}更新/.test(s)) {
    return {...base, kind: 'exchange_check_updates', matched: true, action: 'open-preview-only', openPreview: true, dialogMode: 'inbox', reason: 'MATCHED_CHECK_UPDATES'}
  }
  if (has('准备交接', '准备发件', '交给 gemini', '交给gemini', '生成发件预览', '准备交接预览', 'prepare handoff', 'prepare package', 'handoff to gemini', 'send to gemini')) {
    return {...base, kind: 'exchange_prepare_handoff', matched: true, action: 'open-preview-only', openPreview: true, dialogMode: 'outbox', reason: 'MATCHED_PREPARE_HANDOFF'}
  }
  if (has('核对回报', '检查回交', '查看回交', '核对回交', '检查回报', 'check reply', 'check replies', 'check return', 'check handback')) {
    return {...base, kind: 'exchange_check_reply', matched: true, action: 'open-preview-only', openPreview: true, dialogMode: 'reply', reason: 'MATCHED_CHECK_REPLY'}
  }
  return {...base, kind: 'none', matched: false, action: 'none', openPreview: false, dialogMode: null, reason: 'NO_EXCHANGE_INSTRUCTION_MATCH'}
}

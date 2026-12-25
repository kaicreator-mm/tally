// R8.1 delta D02A pure, browser-safe bounded material brief & suggestion helpers.
// Zero Node/crypto imports: shared by C03 reconcile (business), Host C02 github adapter / C07 next,
// and Web continuity client/Resume. All emitted strings are secret-redacted and length-bounded.
// Read-only formatting/hints only: nothing here proves task completion, authorizes execution or dispatches.
export const UNMATCHED_MATERIAL_ACTION = 'review-candidates'
export const UNMATCHED_GAP_CODE = 'UNMATCHED_MATERIALS_PENDING'
export const UNMATCHED_NEXT_LIMIT = 50
export const ALL_CHECKED_LABEL_TEXT = '任务证据当前已核对'

export const MATERIAL_REASON_CODES = {
  NO_TASKS: 'NO_TASKS_IN_SCOPE',
  NO_LINK: 'NO_RELIABLE_TASK_LINK',
  MULTI_HINT: 'MULTI_TARGET_HINT',
  SINGLE_HINT: 'RELATED_WORK_HINT_UNCONFIRMED',
} as const

export type MaterialBriefView = {
  sourceId: string
  title: string
  summary: string
  sourceHref: string
  externalUrl: string | null
  locator: string | null
  possibleTaskIds: string[]
  reasonCode: string
  reason: string
  nextStep: string
}

const SECRET_REPLACE = /(?:bearer\s+\S+|gh[pousr]_[A-Za-z0-9]{10,}|github_pat_\S+|\bsk-[A-Za-z0-9]{12,}|token=\S*|password=\S*|-----BEGIN [A-Z ]*PRIVATE KEY)/gi
const SECRET_TEST = /(?:bearer\s|gh[pousr]_[A-Za-z0-9]{10,}|github_pat_|\bsk-[A-Za-z0-9]{12,}|token=|password=|-----BEGIN [A-Z ]*PRIVATE KEY)/i
const GAP_LINE_RE = /(缺少|缺失|失败|缺口|未通过|不通过|未完成|ENOENT|ERR!|\bFAIL(?:ED|URE)?\b|\bmissing\b|\bfailure\b)/i
const STRONG_GAP_RE = /(?:缺少|缺失|失败|ENOENT|\bFAIL\b)/i
const STRONG_GAP_GLOBAL = /(缺少|缺失|失败|ENOENT|\bFAIL\b)/gi
const REPO_SLUG_RE = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})\/[A-Za-z0-9_.-]{1,100}$/
const HEX_SHA_RE = /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/i

const cmpStr = (a: string, b: string): number => a < b ? -1 : a > b ? 1 : 0
const isObj = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v)

function sortedUnique(xs: readonly string[]): string[] {
  return [...new Set(xs)].sort(cmpStr)
}

export function isSafeHashHref(href: unknown): href is string {
  return typeof href === 'string' && href.length > 2 && href.length <= 600
    && !/[\x00-\x1f\x7f\s]/.test(href) && href.startsWith('#/') && !href.startsWith('#//')
}

function oneLineRedacted(value: unknown): string {
  if (typeof value !== 'string') return ''
  const cleaned = value.replace(/[\x00-\x1f\x7f]+/g, ' ').replace(/\s+/g, ' ').trim().replace(SECRET_REPLACE, '[redacted]').trim()
  if (!cleaned || SECRET_TEST.test(cleaned)) return cleaned ? '[redacted]' : ''
  return cleaned
}

// Bounded single-line excerpt sanitizer for already-curated excerpt strings (<= max, default 560 < 600 cap).
export function sanitizeExcerptField(value: unknown, max = 560): string {
  const cap = Math.max(24, Math.min(560, Math.floor(max)))
  const clean = oneLineRedacted(value).slice(0, cap).trim()
  if (!clean) return ''
  return SECRET_TEST.test(clean) ? '[redacted]' : clean
}

// Bounded, secret-redacted single-line body excerpt that keeps leading context AND later explicit
// failure/gap lines (rather than blind first-N truncation that drops a gap at char 666).
// Never returns more than min(max, 560) characters and never returns raw unbounded body text.
export function smartBodyExcerpt(raw: unknown, max = 520): string {
  if (typeof raw !== 'string' || !raw.trim()) return ''
  const budget = Math.max(40, Math.min(560, Math.floor(max)))
  const collapsed = oneLineRedacted(raw)
  if (!collapsed) return ''

  const lines: {index: number, text: string, score: number}[] = []
  const rawLines = raw.split(/\r?\n| … /).slice(0, 2000)
  for (let i = 0; i < rawLines.length; i++) {
    const text = oneLineRedacted(rawLines[i])
    if (!text || !GAP_LINE_RE.test(text)) continue
    const strong = text.match(STRONG_GAP_GLOBAL)?.length ?? 1
    lines.push({index: i, text, score: strong})
  }
  if (collapsed.length <= budget && lines.every(l => collapsed.includes(l.text))) return collapsed
  if (lines.length === 0) {
    const out = collapsed.slice(0, budget).trim()
    return SECRET_TEST.test(out) ? '[redacted]' : out
  }

  const selected = [...lines]
    .sort((a, b) => b.score - a.score || a.index - b.index)
    .slice(0, 3)
    .sort((a, b) => a.index - b.index)

  const windows: string[] = []
  for (const l of selected) {
    const m = STRONG_GAP_RE.exec(l.text) ?? GAP_LINE_RE.exec(l.text)
    const pos = m ? m.index : 0
    const start = Math.max(0, pos - 50)
    windows.push(l.text.slice(start, start + 240).trim())
  }

  const headLen = Math.min(collapsed.length, Math.floor(budget * 0.38))
  const fit = (head: string): string => {
    let out = head
    for (const w of windows) {
      if (!w) continue
      if (out.includes(w)) continue
      const joiner = out ? ' … ' : ''
      const candidate = out + joiner + w
      if (candidate.length <= budget) {
        out = candidate
      } else {
        const room = budget - out.length - joiner.length
        if (room >= 48) out = (out + joiner + w.slice(0, room)).trim()
      }
    }
    return out.slice(0, budget).trim()
  }

  let result = fit(collapsed.slice(0, headLen))
  if (windows.some(w => w && !result.includes(w.slice(0, 40)))) {
    result = fit(collapsed.slice(0, Math.min(60, headLen)))
  }
  result = result.replace(SECRET_REPLACE, '[redacted]').trim().slice(0, budget).trim()
  if (!result || SECRET_TEST.test(result)) return '[redacted]'
  return result
}

function cleanDisplayTitle(value: unknown, max = 120): string {
  if (typeof value !== 'string') return ''
  const noLinks = value
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/https?:\/\/[^\s)]+/g, ' ')
    .replace(/\[[^\]]*\]\([^)]*$/g, '')
    .replace(/<\/?[A-Za-z][^>]*>/g, ' ')
    .replace(/[<>]/g, ' ')
    .replace(/^[#\s]+/, '')
  return sanitizeExcerptField(noLinks, Math.min(120, max))
}

function nonEmptyStr(v: unknown): string | null {
  return typeof v === 'string' && v.trim().length > 0 ? v.trim() : null
}

function posInt(v: unknown): number | null {
  if (typeof v === 'number' && Number.isSafeInteger(v) && v > 0) return v
  if (typeof v === 'string' && /^\d{1,10}$/.test(v)) {
    const n = Number(v)
    if (Number.isSafeInteger(n) && n > 0) return n
  }
  return null
}

function contentTextOf(sourceChangeSummary: string | undefined, f: Record<string, unknown> | null): string {
  if (f) {
    for (const k of ['excerpt', 'text', 'body', 'summary', 'description']) {
      const s = nonEmptyStr(f[k])
      if (s) return s
    }
  }
  if (typeof sourceChangeSummary === 'string' && sourceChangeSummary && !sourceChangeSummary.trim().startsWith('{')) {
    return sourceChangeSummary
  }
  return ''
}

// Non-opaque bounded candidate title: never falls back to raw github:comment:... stableId when content
// or numeric source identifiers are available.
export function candidateTitleFor(
  source: {sourceKind: string, stableId: string, locator: string, changeSummary?: string},
  f: Record<string, unknown> | null,
): string {
  const rawTitle = f ? (nonEmptyStr(f.title) ?? nonEmptyStr(f.messageSummary)) : null
  if (rawTitle) {
    const t = cleanDisplayTitle(rawTitle, 120)
    if (t) return t
  }
  const content = contentTextOf(source.changeSummary, f)
  if (content) {
    const ex = smartBodyExcerpt(content, 300)
    const cleaned = cleanDisplayTitle(ex, 90)
    if (cleaned) {
      if (source.sourceKind === 'comment') {
        const issueN = f ? posInt(f.issueNumber) : null
        return sanitizeExcerptField(issueN ? `评论 #${issueN} · ${cleaned}` : `评论 · ${cleaned}`, 120)
      }
      return cleanDisplayTitle(cleaned, 120) || cleaned.slice(0, 120)
    }
  }
  if (source.sourceKind === 'issue') {
    const n = f ? posInt(f.number) : null
    if (n) return `Issue #${n}`
  }
  if (source.sourceKind === 'pr') {
    const n = f ? posInt(f.number) : null
    if (n) return `PR #${n}`
  }
  if (source.sourceKind === 'comment') {
    const issueN = f ? posInt(f.issueNumber) : null
    const id = f ? posInt(f.id) : null
    if (issueN && id) return `评论 #${issueN} / ${id}`
    if (issueN) return `评论 #${issueN}`
    if (id) return `评论 ${id}`
  }
  if (source.sourceKind === 'commit' && f && typeof f.sha === 'string' && HEX_SHA_RE.test(f.sha)) {
    return 'Commit ' + f.sha.slice(0, 12)
  }
  if (source.sourceKind === 'githubRef' && f && typeof f.ref === 'string') {
    return sanitizeExcerptField('分支引用 ' + f.ref, 120)
  }
  const loc = nonEmptyStr(source.locator)
  if (loc) return sanitizeExcerptField(`${source.sourceKind} · ${loc.slice(-80)}`, 120)
  return sanitizeExcerptField(source.stableId, 120) || 'material'
}

// Bounded content summary (default <= 240 chars), preferring curated facts.excerpt, then text/body/prose.
export function contentSummaryFor(
  source: {sourceKind?: string, stableId?: string, locator?: string, changeSummary?: string},
  f: Record<string, unknown> | null,
  max = 220,
): string {
  const cap = Math.max(40, Math.min(240, Math.floor(max)))
  const content = contentTextOf(source.changeSummary, f)
  if (content) {
    const ex = smartBodyExcerpt(content, cap)
    if (ex) return ex.slice(0, cap)
  }
  if (f) {
    const titleLike = nonEmptyStr(f.title) ?? nonEmptyStr(f.messageSummary)
    if (titleLike) {
      const t = sanitizeExcerptField(titleLike, cap)
      if (t) return t
    }
  }
  return candidateTitleFor({sourceKind: source.sourceKind ?? 'source', stableId: source.stableId ?? '', locator: source.locator ?? '', ...(source.changeSummary !== undefined ? {changeSummary: source.changeSummary} : {})}, f).slice(0, cap)
}

// Traceable external GitHub URL derived only from validated repository slug + numeric id / hex sha.
export function externalGithubUrlOf(source: {
  sourceKind?: string
  locator?: string
  stableId?: string
  facts?: Record<string, unknown> | null
}): string | null {
  const f = source.facts ?? null
  let repo: string | null = null
  if (f && typeof f.repository === 'string' && REPO_SLUG_RE.test(f.repository) && !f.repository.includes('..')) {
    repo = f.repository
  }
  let locParts: string[] = []
  if (typeof source.locator === 'string' && source.locator.startsWith('repos/')) {
    locParts = source.locator.slice(6).split('/')
    if (!repo && locParts[0]) {
      try {
        const dec = decodeURIComponent(locParts[0])
        if (REPO_SLUG_RE.test(dec) && !dec.includes('..')) repo = dec
      } catch { /* opaque segment stays unused */ }
    }
  }
  let kind = source.sourceKind ?? null
  if (!repo || !kind) {
    const m = source.stableId ? /^github:(issue|comment|commit|pr):([^:/]+)\/([^:/]+):(.+)$/.exec(source.stableId) : null
    if (m && m[2] && m[3]) {
      const candRepo = m[2] + '/' + m[3]
      if (REPO_SLUG_RE.test(candRepo) && !candRepo.includes('..')) {
        repo = repo ?? candRepo
        kind = kind ?? m[1]!
      }
    }
  }
  if (!repo) return null

  const locId = (idx: number): number | null => locParts.length > idx ? posInt(locParts[idx]) : null
  let url: string | null = null
  if (kind === 'issue') {
    const n = (f ? posInt(f.number) : null) ?? locId(2) ?? (source.stableId ? posInt(source.stableId.split(':').pop()) : null)
    if (n) url = `https://github.com/${repo}/issues/${n}`
  } else if (kind === 'pr') {
    const n = (f ? posInt(f.number) : null) ?? locId(2)
    if (n) url = `https://github.com/${repo}/pull/${n}`
  } else if (kind === 'commit') {
    const sha = f && typeof f.sha === 'string' && HEX_SHA_RE.test(f.sha) ? f.sha
      : locParts.length > 2 && HEX_SHA_RE.test(locParts[2]!) ? locParts[2]!
      : source.stableId && HEX_SHA_RE.test(source.stableId.split(':').pop() ?? '') ? source.stableId.split(':').pop()!
      : null
    if (sha) url = `https://github.com/${repo}/commit/${sha}`
  } else if (kind === 'comment') {
    const id = (f ? posInt(f.id) : null) ?? locId(3) ?? (source.stableId ? posInt(source.stableId.split(':').pop()) : null)
    const issueN = f ? posInt(f.issueNumber) : null
    if (id && issueN) url = `https://github.com/${repo}/issues/${issueN}#issuecomment-${id}`
    else if (id) url = `https://github.com/${repo}/issues/comments/${id}`
  }
  if (!url || url.length > 250 || /[\s\x00-\x1f]/.test(url)) return null
  if (!/^https:\/\/github\.com\/[A-Za-z0-9][A-Za-z0-9-]*\/[A-Za-z0-9_.-]+\/(?:issues|pull|commit)\/[A-Za-z0-9#_-]+$/.test(url)) return null
  return url
}

export function sourceHrefForScope(scope: {projectId: string, versionId: string, repoId?: string, ref?: string}, sourceId: string): string {
  const p = encodeURIComponent(String(scope.projectId))
  const v = encodeURIComponent(String(scope.versionId))
  const s = encodeURIComponent(String(sourceId))
  const extra: string[] = []
  if (scope.repoId && String(scope.repoId) !== 'unbound') extra.push('repoId=' + encodeURIComponent(String(scope.repoId)))
  if (scope.ref) extra.push('ref=' + encodeURIComponent(String(scope.ref)))
  const full = `#/workbench?projectId=${p}&versionId=${v}${extra.length ? '&' + extra.join('&') : ''}&sourceId=${s}`
  if (isSafeHashHref(full)) return full
  const minimal = `#/workbench?projectId=${p}&versionId=${v}&sourceId=${s}`
  if (isSafeHashHref(minimal)) return minimal
  return `#/workbench?projectId=${p}&versionId=${v}&unmatched=1`
}

export function possibleTaskIdsFromText(text: string, candidateTaskIds: readonly string[]): string[] {
  if (!text) return []
  const slice = text.slice(0, 6000)
  const out: string[] = []
  for (const raw of sortedUnique(candidateTaskIds).slice(0, 500)) {
    const id = raw.trim()
    if (id.length < 2 || !/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(id)) continue
    const esc = id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    if (new RegExp('(?:^|[^A-Za-z0-9_-])' + esc + '(?:$|[^A-Za-z0-9_-])', 'i').test(slice)) out.push(raw)
  }
  return sortedUnique(out)
}

export function materialReasonCodeFor(possibleCount: number, taskCount: number): string {
  if (possibleCount > 1) return MATERIAL_REASON_CODES.MULTI_HINT
  if (possibleCount === 1) return MATERIAL_REASON_CODES.SINGLE_HINT
  if (taskCount === 0) return MATERIAL_REASON_CODES.NO_TASKS
  return MATERIAL_REASON_CODES.NO_LINK
}

export function materialReasonCopy(code: string, en: boolean, possibleTaskIds: readonly string[] = []): string {
  if (code === MATERIAL_REASON_CODES.MULTI_HINT) {
    const ids = possibleTaskIds.slice(0, 8).join(en ? ', ' : '、')
    return en
      ? `Mentions multiple candidate tasks (${ids}); text hints alone do not prove a reliable link.`
      : `内容提示涉及多个候选工作（${ids}），文本提及不构成可靠关联，需人工确认归属。`
  }
  if (code === MATERIAL_REASON_CODES.SINGLE_HINT) {
    const ids = possibleTaskIds.slice(0, 4).join(', ')
    return en
      ? `Possible related task hint (${ids}), but no explicit handoff receipt or registered link confirms it.`
      : `仅发现可能相关工作线索（${ids}），缺少显式回执或已登记关联确认，不能自动归类。`
  }
  if (code === MATERIAL_REASON_CODES.NO_TASKS) {
    return en
      ? 'Current scope has no registered tasks, so this material cannot be linked to a task yet.'
      : '当前范围尚无任务节点，材料无法可靠关联到具体任务。'
  }
  return en
    ? 'No explicit handoff receipt, registered link or unique path/title hint binds it to a current-scope task.'
    : '缺少显式回交回执、已登记关联或唯一可靠线索，不能仅凭材料内容推定任务归属或完成。'
}

export function materialNextStepCopy(en: boolean): string {
  return en
    ? 'Open source preview to classify, link or exclude manually and confirm explicitly; never auto-freeze, upgrade progress or dispatch.'
    : '打开来源预览人工归类、关联或排除并显式确认；不自动冻结、不升级进度、不派发执行。'
}

export function materialSuggestionLabel(title: string): string {
  const safeTitle = title.replace(/<\/?[A-Za-z][^>]*>/g, ' ').replace(/[<>]/g, ' ')
  return sanitizeExcerptField(`待核对材料 · ${safeTitle} · 需人工归类`, 196) || '待核对材料 · 需人工归类'
}

// Build a MaterialBriefView from a Host ProjectNextCard-shaped object (safe structural parse).
export function materialBriefFromCard(card: unknown, lang?: string): MaterialBriefView | null {
  if (!isObj(card)) return null
  if (card.action !== UNMATCHED_MATERIAL_ACTION) return null
  const en = typeof lang === 'string' && (lang === 'en' || lang.startsWith('en'))
  const href = typeof card.href === 'string' ? card.href : ''
  let sourceId = ''
  try { sourceId = new URLSearchParams(href.split('?')[1] ?? '').get('sourceId') ?? '' } catch { sourceId = '' }
  const basis = Array.isArray(card.basis) ? card.basis.filter((b): b is string => typeof b === 'string') : []
  for (const b of basis) if (!sourceId && b.startsWith('sourceId=')) sourceId = b.slice('sourceId='.length)
  if (!sourceId) return null

  let externalUrl: string | null = null
  let locator: string | null = null
  let possibleTaskIds: string[] = []
  let reasonCode = ''
  for (const b of basis) {
    if (b.startsWith('sourceUrl=')) {
      const u = b.slice('sourceUrl='.length)
      if (/^https:\/\/github\.com\//.test(u) && !/\s/.test(u) && u.length <= 250) externalUrl = u
    } else if (b.startsWith('locator=')) {
      locator = b.slice('locator='.length).slice(0, 260)
    } else if (b.startsWith('possibleTasks=')) {
      possibleTaskIds = sortedUnique(b.slice('possibleTasks='.length).split(',').map(s => s.trim()).filter(s => /^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(s)))
    } else if (b.startsWith('reasonCode=')) {
      reasonCode = b.slice('reasonCode='.length).slice(0, 60)
    }
  }
  if (!externalUrl) externalUrl = externalGithubUrlOf({stableId: sourceId})
  const title = typeof card.title === 'string' && card.title.trim() ? sanitizeExcerptField(card.title, 120) : sanitizeExcerptField(sourceId, 120)
  const summaryRaw = typeof card.summary === 'string' ? card.summary.trim() : ''
  const summary = summaryRaw ? sanitizeExcerptField(summaryRaw, 240) : title
  const possibleCount = possibleTaskIds.length
  const rc = reasonCode || materialReasonCodeFor(possibleCount, possibleCount > 0 ? possibleCount : 1)
  const reason = materialReasonCopy(rc, en, possibleTaskIds)
  const nextStep = materialNextStepCopy(en)
  const sourceHref = isSafeHashHref(href) ? href : sourceHrefForScope({projectId: 'p', versionId: 'v'}, sourceId)
  return {
    sourceId, title, summary: summary.slice(0, 240), sourceHref, externalUrl, locator,
    possibleTaskIds, reasonCode: rc, reason, nextStep,
  }
}

// Build preview-scope brief items from a validated Proposal (NextSuggestion labels + hrefs only).
export function materialBriefsFromProposal(
  proposal: {scope: {projectId: string, versionId: string, repoId?: string, ref?: string}, unmatched: readonly string[], next: readonly {action: string, label: string, href?: string}[]},
  lang?: string,
): MaterialBriefView[] {
  const en = typeof lang === 'string' && (lang === 'en' || lang.startsWith('en'))
  const sugBySource = new Map<string, {action: string, label: string, href?: string}>()
  for (const n of proposal.next) {
    if (n.action !== UNMATCHED_MATERIAL_ACTION || !n.href) continue
    try {
      const sid = new URLSearchParams(n.href.split('?')[1] ?? '').get('sourceId')
      if (sid && !sugBySource.has(sid)) sugBySource.set(sid, n)
    } catch { /* ignore malformed optional href */ }
  }
  const out: MaterialBriefView[] = []
  for (const sourceId of sortedUnique(proposal.unmatched.map(String))) {
    const s = sugBySource.get(sourceId)
    const href = s?.href && isSafeHashHref(s.href) ? s.href : sourceHrefForScope(proposal.scope, sourceId)
    let title = ''
    if (s) {
      const m = /^待核对材料 · (.*) · 需人工归类$/.exec(s.label)
      title = sanitizeExcerptField(m && m[1] ? m[1] : s.label, 120)
    }
    if (!title) title = candidateTitleFor({sourceKind: 'source', stableId: sourceId, locator: ''}, null)
    const reasonCode = materialReasonCodeFor(0, 1)
    out.push({
      sourceId, title, summary: (s ? sanitizeExcerptField(s.label, 240) : title) || title,
      sourceHref: href, externalUrl: externalGithubUrlOf({stableId: sourceId}), locator: null,
      possibleTaskIds: [], reasonCode,
      reason: materialReasonCopy(reasonCode, en, []), nextStep: materialNextStepCopy(en),
    })
  }
  return out
}

// R8.1 D02C generic, content-based evidence classification and priority ordering.
// Pure and browser-safe: no task-number magnitude, project name, SHA or fixture-specific keyword drives rank.
// Priority tiers (user delta order):
//   0 source anomaly / conflict / unknown execution -> 1 explicit failed checks & missing acceptance evidence
//   -> 2 unverified external completion claim -> 3 locatable partial implementation / unfinished
//   -> 4 other pending candidates -> 5 ordinary unreviewed.
export const EVIDENCE_PRIORITY_TIER = {
  SOURCE_OR_CONFLICT: 0,
  FAILURE_OR_MISSING: 1,
  UNVERIFIED_CLAIM: 2,
  PARTIAL_OR_UNFINISHED: 3,
  PENDING_CANDIDATE: 4,
  ORDINARY_UNREVIEWED: 5,
} as const

export const UNKNOWN_EXEC_TEXT_MARK = '执行状态未知'

export type MaterialEvidenceClass =
  | 'explicit-failure'
  | 'missing-evidence'
  | 'completion-claim'
  | 'partial-work'
  | 'unclassified'

export type MaterialEvidenceBrief = {
  evidenceClass: MaterialEvidenceClass
  window: string
  reason: string
  missingCondition: string
}

export type NextEvidenceTaskInfo = {progress?: string, reconciliation?: string}
export type NextEvidenceOrderKey = {tier: number, subRank: number, entryRank: number, tie: string}

type NextEvidenceLike = {
  action: string
  label: string
  taskKey?: {projectId: string, versionId: string, phase: string, taskId: string}
  href?: string
}

const EV_FAIL_SOURCE = '(?:\\bFAIL(?:ED|URES?)?\\b|\\bENOENT\\b|\\bAssertionError\\b|\\bnot ok\\b|失败|未通过|不通过)'
const EV_FAIL_RE = new RegExp(EV_FAIL_SOURCE, 'i')
const EV_FAIL_GLOBAL = new RegExp(EV_FAIL_SOURCE, 'gi')
const EV_MISSING_RE = /(?:缺少|缺失|缺证|未找到|找不到|未提供|尚未提供)|\b(?:missing|outstanding|pending)\b(?:\s+[A-Za-z0-9_.-]+){0,4}\s+(?:verification|evidence|checks?|receipts?|artifacts?|archives?|validation)\b/i
const EV_PARTIAL_RE = /(?:\[[ \t]\]|\bTODO\b|\bFIXME\b|未完成)/i
const EV_CLAIM_RE = /(?:\bIMPLEMENTATION_READY\b|\bREADY_FOR_(?:REVIEW|MERGE)\b|外部完成声明|已交付|已完成|实现完成|开发完成|交付完成|测试通过|构建通过|全部通过|\bpassed\b)/i

// Segment-level precedence favours failure over missing evidence over partial work over a bare claim;
// material-level precedence follows the user tier order (failure/missing -> claim -> partial).
const MATERIAL_CLASS_PRECEDENCE: readonly MaterialEvidenceClass[] = [
  'explicit-failure', 'missing-evidence', 'completion-claim', 'partial-work',
]

type EvidenceSegment = {lineKey: string, index: number, text: string, cls: MaterialEvidenceClass, hits: number}

// Local failure-mention analysis: each failure token is judged only by its immediate clause context.
// Zero-count (0/零/zero/no/无/没有) and negated (不是/并非/not/without) failure mentions never count as
// real failures, but never suppress a separate real failure later in the same sentence ("0失败，导出测试失败").
const BEFORE_CLAUSE_DELIM_RE = /[，,。；;！？!?\n\r、：:]/
const AFTER_CLAUSE_DELIM_RE = /[，,。；;！？!?\n\r、]/
const BEFORE_UNIT_TAIL_RE = /(?:\s+|项|个|条|次|例|件|tests?|cases?|checks?)+$/i
const NEG_UNIT_TAIL_RE = /(?:\s+|an?|any|项|个|条|次|例|件|tests?|cases?|checks?)+$/i
// Postfix zero counts: 失败0项 / 失败 0 项 / 失败数为0 / failed: 0 / failures = 0 / fail 0.
// (?![\d]|\.\d) rejects non-zero counts (10, 01) and decimals (0.5) while allowing trailing sentence dot.
const AFTER_ZERO_COUNT_RE = /^\s*[（(]?\s*(?:(?:count|总数|数量|次数|数|项)\s*){0,2}(?:为|是|=|:|：|\bis\b)?\s*(?:0|零)(?![\d]|\.\d)/i

function trailingZeroQuantifier(before: string): boolean {
  const s = before.replace(BEFORE_UNIT_TAIL_RE, '').replace(/\s+$/, '')
  if (!s) return false
  if (s.endsWith('0')) {
    // Reject 10/20/100 or identifier tails (A01/B0): preceding char must not be alphanumeric/dot.
    return !/[A-Za-z0-9_.]/.test(s.charAt(s.length - 2))
  }
  if (s.endsWith('零')) {
    const prev = s.charAt(s.length - 2)
    return prev !== '非' && !/[0-9.]/.test(prev) // 非零失败 is a non-zero failure
  }
  if (/(?:^|[^A-Za-z0-9_-])(?:zero|no)$/i.test(s)) return true
  if (/(?<!有)无$/.test(s)) return true // 无失败 (but not 有无失败)
  if (/(?<!不)没有$/.test(s)) return true // 没有失败 (but not 不是没有失败)
  return false
}

function isNegatedFailure(before: string): boolean {
  const s = before.replace(NEG_UNIT_TAIL_RE, '').replace(/\s+$/, '')
  if (!s) return false
  // Only explicit negation of failure itself; never bare 不/未 prefixes that form 未通过/不通过 (those are tokens).
  if (/(?:不是|并非|非|未|不算|不构成|不视为|未出现|未发生)$/.test(s)) return true
  return /(?:^|[^A-Za-z0-9_-])(?:not|never|without)$/i.test(s)
}

type FailureMentionStats = {realCount: number, firstRealIndex: number, firstRealEnd: number, hasZeroClaim: boolean}

function analyzeFailureMentions(text: string): FailureMentionStats {
  const out: FailureMentionStats = {realCount: 0, firstRealIndex: -1, firstRealEnd: 0, hasZeroClaim: false}
  if (!text) return out
  // matchAll iterates a fresh internal RegExp clone and never mutates EV_FAIL_GLOBAL.lastIndex.
  for (const m of text.matchAll(EV_FAIL_GLOBAL)) {
    const tok = m[0] ?? ''
    if (!tok) continue
    const idx = m.index ?? 0
    const beforeParts = text.slice(Math.max(0, idx - 60), idx).split(BEFORE_CLAUSE_DELIM_RE)
    const before = beforeParts[beforeParts.length - 1] ?? ''
    const afterParts = text.slice(idx + tok.length, Math.min(text.length, idx + tok.length + 60)).split(AFTER_CLAUSE_DELIM_RE)
    const after = afterParts[0] ?? ''
    if (trailingZeroQuantifier(before) || AFTER_ZERO_COUNT_RE.test(after)) {
      out.hasZeroClaim = true
      continue
    }
    if (isNegatedFailure(before)) continue
    out.realCount++
    if (out.firstRealIndex < 0) {
      out.firstRealIndex = idx
      out.firstRealEnd = idx + tok.length
    }
  }
  return out
}

function firstExplicitFailureAnchor(text: string): {index: number, end: number} | null {
  const s = analyzeFailureMentions(text)
  return s.firstRealIndex >= 0 ? {index: s.firstRealIndex, end: s.firstRealEnd} : null
}

function segmentEvidenceClass(text: string): {cls: MaterialEvidenceClass, hits: number} {
  const f = analyzeFailureMentions(text)
  if (f.realCount > 0) return {cls: 'explicit-failure', hits: f.realCount}
  if (EV_MISSING_RE.test(text)) return {cls: 'missing-evidence', hits: 1}
  if (EV_PARTIAL_RE.test(text)) return {cls: 'partial-work', hits: 1}
  // Zero-failure self-reports ("0 失败", "失败0项", "no failures") are unverified claims, never independent pass proof.
  if (EV_CLAIM_RE.test(text) || f.hasZeroClaim) return {cls: 'completion-claim', hits: 1}
  return {cls: 'unclassified', hits: 0}
}

function cleanSegmentText(raw: string): string {
  return oneLineRedacted(raw)
    .replace(/^[#>\s]+/, '')
    .replace(/^[-*]\s+/, '')
    .trim()
}

function segmentsFromProse(rawTexts: readonly string[], maxSegments = 600): EvidenceSegment[] {
  const out: EvidenceSegment[] = []
  let seq = 0
  const max = Math.max(10, Math.min(2000, Math.floor(maxSegments)))
  const seenText = new Set<string>()
  for (let fIdx = 0; fIdx < rawTexts.length && out.length < max; fIdx++) {
    const raw = rawTexts[fIdx]
    if (typeof raw !== 'string' || !raw.trim()) continue
    const dedupeKey = raw.trim()
    if (seenText.has(dedupeKey)) continue
    seenText.add(dedupeKey)
    const noLinks = raw
      .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
      .replace(/https?:\/\/[^\s)]+/g, ' ')
      .replace(/<\/?[A-Za-z][^>]*>/g, ' ')
    const lines = noLinks.split(/\r?\n+/).slice(0, 1000)
    for (let l = 0; l < lines.length && out.length < max; l++) {
      const lineClean = oneLineRedacted(lines[l] ?? '')
      if (!lineClean) continue
      const parts = lineClean.split(/(?<=[。！？!?；;])/).slice(0, 100)
      for (const p of parts) {
        if (out.length >= max) break
        const text = cleanSegmentText(p)
        if (!text) continue
        const sc = segmentEvidenceClass(text)
        out.push({lineKey: fIdx + ':' + l, index: seq++, text, cls: sc.cls, hits: sc.hits})
      }
    }
  }
  return out
}

function joinSentence(a: string, b: string): string {
  return a + (/[。；;！？!?]$/.test(a) ? '' : ' ') + b
}

function windowForClass(segments: readonly EvidenceSegment[], cls: MaterialEvidenceClass, cap: number): string {
  const candidates = segments
    .filter(s => s.cls === cls)
    .sort((a, b) => b.hits - a.hits || a.index - b.index)
  const best = candidates[0]
  if (!best) return ''
  let bestText = best.text.slice(0, cap).trim()
  // Never slice off the failing tail if a single segment exceeds the cap: keep both ends bounded.
  if (best.text.length > cap) {
    const fa = firstExplicitFailureAnchor(best.text)
    const m = fa ? null : (EV_FAIL_RE.exec(best.text) ?? EV_MISSING_RE.exec(best.text) ?? EV_PARTIAL_RE.exec(best.text) ?? EV_CLAIM_RE.exec(best.text))
    const pos = fa ? fa.index : (m ? m.index : 0)
    const start = Math.max(0, Math.min(pos - Math.floor(cap * 0.4), best.text.length - cap))
    bestText = best.text.slice(start, start + cap).trim()
  }
  const idx = segments.indexOf(best)
  let out = bestText
  if (idx >= 0) {
    const prev = idx > 0 && segments[idx - 1]!.lineKey === best.lineKey ? segments[idx - 1]!.text : ''
    const next = idx + 1 < segments.length && segments[idx + 1]!.lineKey === best.lineKey ? segments[idx + 1]!.text : ''
    if (next && joinSentence(out, next).length <= cap) out = joinSentence(out, next)
    if (prev && joinSentence(prev, out).length <= cap) out = joinSentence(prev, out)
  }
  return out.slice(0, cap).trim()
}

export function materialEvidenceReasonCopy(cls: MaterialEvidenceClass, en: boolean): string {
  if (cls === 'explicit-failure') return en
    ? 'Source material records an explicit failed check; claims of completion do not override it.'
    : '来源材料记录明确失败检查；完成声明不能覆盖失败事实。'
  if (cls === 'missing-evidence') return en
    ? 'Source material reports missing verification evidence/artifact or an outstanding verification item.'
    : '来源材料指出验收证据/工件缺失或验证项尚未完成。'
  if (cls === 'completion-claim') return en
    ? 'External material states completion/ready/pass, but external claims are not independent acceptance evidence.'
    : '外部来源给出完成/就绪/通过声明，但外部声明不等于独立验收证据。'
  if (cls === 'partial-work') return en
    ? 'Source material shows partial implementation or unfinished checklist items.'
    : '来源材料显示部分实现或未完成清单事项。'
  return en
    ? 'Material has no explicit failure check or independent pass evidence bound to it.'
    : '材料未给出可直接判定的明确失败检查，也未绑定独立通过证据。'
}

export function materialEvidenceMissingCopy(cls: MaterialEvidenceClass, en: boolean): string {
  if (cls === 'explicit-failure') return en
    ? 'Missing current independent pass receipt and re-verification of the failed check.'
    : '缺当前候选的独立通过回执与失败项复验结果。'
  if (cls === 'missing-evidence') return en
    ? 'Missing the stated verification artifact/evidence, pending completion and independent check.'
    : '缺材料所述验收工件/证据，需补齐并经独立核验。'
  if (cls === 'completion-claim') return en
    ? 'Missing independent verifier receipt bound to current commit+tree.'
    : '缺绑定当前提交与树摘要的独立验证者回执。'
  if (cls === 'partial-work') return en
    ? 'Missing unfinished implementation results and matching independent acceptance evidence.'
    : '缺未完成事项的实现结果与对应独立验收证据。'
  return en
    ? 'Missing reliable formal task link (where unmatched) and independent acceptance evidence.'
    : '缺可靠正式任务关联（未匹配时）与独立验收证据核对。'
}

function briefForClass(cls: MaterialEvidenceClass, window: string): MaterialEvidenceBrief {
  return {
    evidenceClass: cls,
    window,
    reason: materialEvidenceReasonCopy(cls, false),
    missingCondition: materialEvidenceMissingCopy(cls, false),
  }
}

export function classifyMaterialTextEvidence(text: string): MaterialEvidenceClass {
  if (typeof text !== 'string' || !text.trim()) return 'unclassified'
  const segs = segmentsFromProse([text], 300)
  for (const cls of MATERIAL_CLASS_PRECEDENCE) {
    if (segs.some(s => s.cls === cls)) return cls
  }
  return 'unclassified'
}

export function materialEvidenceFor(
  source: {sourceKind?: string, stableId?: string, locator?: string, changeSummary?: string},
  f: Record<string, unknown> | null,
  maxWindow = 110,
): MaterialEvidenceBrief {
  const cap = Math.max(40, Math.min(140, Math.floor(maxWindow)))
  const texts: string[] = []
  if (f) {
    for (const k of ['excerpt', 'body', 'text', 'summary', 'description', 'message', 'messageSummary', 'title']) {
      const v = f[k]
      if (typeof v === 'string' && v.trim()) texts.push(v)
    }
  }
  if (typeof source.changeSummary === 'string' && source.changeSummary.trim() && !source.changeSummary.trim().startsWith('{')) {
    texts.push(source.changeSummary)
  }
  const segs = segmentsFromProse(texts)
  for (const cls of MATERIAL_CLASS_PRECEDENCE) {
    if (segs.some(s => s.cls === cls)) {
      const window = windowForClass(segs, cls, cap)
      if (window) return briefForClass(cls, window)
    }
  }
  const fallback = contentSummaryFor(source, f, Math.max(60, Math.min(240, cap)))
  return briefForClass('unclassified', sanitizeExcerptField(fallback, cap) || sanitizeExcerptField(source.stableId ?? '', 60))
}

// Anchor-aware window shortening for labels: keeps the failure/missing anchor and its following marker,
// prefers sentence/closing-paren boundaries after the anchor and never cuts at a space before the anchor.
export function fitMaterialWindow(text: string, maxChars: number): string {
  const cap = Math.max(24, Math.min(200, Math.floor(maxChars)))
  const clean = sanitizeExcerptField(text, 200)
  if (clean.length <= cap) return clean
  const fa = firstExplicitFailureAnchor(clean)
  const m = fa ? null : (EV_FAIL_RE.exec(clean) ?? EV_MISSING_RE.exec(clean) ?? EV_PARTIAL_RE.exec(clean) ?? EV_CLAIM_RE.exec(clean))
  const anchorIdx = fa ? fa.index : (m ? m.index : 0)
  const anchorEnd = fa ? fa.end : (m ? m.index + m[0].length : 0)
  let start = Math.max(0, Math.min(anchorIdx - Math.floor(cap * 0.25), clean.length - cap))
  while (start > 0 && start < anchorIdx - 2 && /[A-Za-z0-9_]/.test(clean[start] ?? '') && /[A-Za-z0-9_]/.test(clean[start - 1] ?? '')) start++
  const slice = clean.slice(start, start + cap)
  const anchorEndInSlice = Math.max(0, anchorEnd - start)
  const minCut = Math.min(slice.length, Math.max(anchorEndInSlice, Math.floor(cap * 0.55)))
  const finish = (s: string): string => s.replace(/[\uD800-\uDBFF]$/, '').trim()
  const trimPartialToken = (s: string): string => {
    const endAbs = start + s.length
    if (endAbs < clean.length && /[A-Za-z0-9_.-]/.test(clean[endAbs - 1] ?? '') && /[A-Za-z0-9_.-]/.test(clean[endAbs] ?? '')) {
      return s.replace(/[A-Za-z0-9_.-]+$/, '').replace(/[\s（(\[{:：,，;；]+$/, '')
    }
    return s
  }
  for (let i = slice.length - 1; i >= minCut; i--) {
    const ch = slice[i]
    if (ch === '。' || ch === '）' || ch === ')') return finish(slice.slice(0, i + 1))
    if (ch === '；' || ch === ';' || ch === '，' || ch === ',') return finish(slice.slice(0, i))
  }
  return finish(trimPartialToken(slice))
}

// Proposal.next label for unmatched materials: keeps the shared 待核对材料 · ... · 需人工归类 frame so
// D02A material-brief view models and Host material cards read the same channel, with the concrete gap
// window placed first inside the core so neither 120/140/196 char display caps drop the gap details.
export function materialEvidenceSuggestionLabel(
  title: string,
  evidence: MaterialEvidenceBrief,
  possibleTaskIds: readonly string[] = [],
): string {
  const hints = sortedUnique(possibleTaskIds.filter(s => typeof s === 'string' && s.trim().length > 0)).slice(0, 3).join(',')
  if (evidence.evidenceClass === 'unclassified') {
    // Surface unconfirmed in-scope task hints on unclassified candidates too (consistent with the
    // classified branches) so users and pure label-ordering can tell task-related candidates from
    // unlinked background material on a restored Snapshot as well.
    if (!hints) return materialSuggestionLabel(title)
    return materialSuggestionLabel(String(title).slice(0, 110) + ' · 线索 ' + hints + ' 待确认')
  }
  const w = evidence.window
  let core: string
  if (evidence.evidenceClass === 'explicit-failure') {
    core = fitMaterialWindow(w, 106) + ' · 缺独立通过证据' + (hints ? ' · 线索 ' + hints + ' 待确认' : ' · 来源待核对')
  } else if (evidence.evidenceClass === 'missing-evidence') {
    core = fitMaterialWindow(w, 110) + ' · 缺证待补验' + (hints ? ' · 线索 ' + hints + ' 待确认' : '')
  } else if (evidence.evidenceClass === 'completion-claim') {
    core = fitMaterialWindow(w, 112) + ' · 外部声明未核实'
  } else {
    core = fitMaterialWindow(w, 110) + ' · 未完成事项待核对'
  }
  return materialSuggestionLabel(core.slice(0, 168))
}

// Pure total-order key used identically by reconcileContinuity and Host next so a restored Snapshot
// (even with legacy/stored suggestion ordering) yields the exact same recommendation order.
export function nextEvidenceOrder(s: NextEvidenceLike, taskInfo?: NextEvidenceTaskInfo): NextEvidenceOrderKey {
  const a = String(s.action)
  const label = String(s.label ?? '')
  const isMat = a === UNMATCHED_MATERIAL_ACTION
  const entryRank = isMat ? 0 : 1
  const tkTie = s.taskKey
    ? [s.taskKey.projectId, s.taskKey.versionId, s.taskKey.phase, s.taskKey.taskId].map(String).join('/')
    : ''
  const tie = String(s.href ?? '') + '\u0000' + tkTie + '\u0000' + a + '\u0000' + label

  if (a === 'reconcile-sources') return {tier: EVIDENCE_PRIORITY_TIER.SOURCE_OR_CONFLICT, subRank: 0, entryRank: 0, tie}
  if (a === 'review-conflict') return {tier: EVIDENCE_PRIORITY_TIER.SOURCE_OR_CONFLICT, subRank: 1, entryRank: 0, tie}
  if (taskInfo?.reconciliation === 'CONFLICT') return {tier: EVIDENCE_PRIORITY_TIER.SOURCE_OR_CONFLICT, subRank: 1, entryRank: 1, tie}
  if (label.includes(UNKNOWN_EXEC_TEXT_MARK)) return {tier: EVIDENCE_PRIORITY_TIER.SOURCE_OR_CONFLICT, subRank: 2, entryRank, tie}

  const cls = classifyMaterialTextEvidence(label)
  if (cls === 'explicit-failure') return {tier: EVIDENCE_PRIORITY_TIER.FAILURE_OR_MISSING, subRank: 0, entryRank, tie}
  if (cls === 'missing-evidence') return {tier: EVIDENCE_PRIORITY_TIER.FAILURE_OR_MISSING, subRank: 1, entryRank, tie}
  if (cls === 'completion-claim') return {tier: EVIDENCE_PRIORITY_TIER.UNVERIFIED_CLAIM, subRank: 0, entryRank, tie}
  if (cls === 'partial-work') return {tier: EVIDENCE_PRIORITY_TIER.PARTIAL_OR_UNFINISHED, subRank: 0, entryRank, tie}

  if (taskInfo?.progress === 'CLAIMED_ONLY') return {tier: EVIDENCE_PRIORITY_TIER.UNVERIFIED_CLAIM, subRank: 0, entryRank: 1, tie}
  if (taskInfo?.progress === 'PARTIAL' || taskInfo?.progress === 'IMPLEMENTED') return {tier: EVIDENCE_PRIORITY_TIER.PARTIAL_OR_UNFINISHED, subRank: 0, entryRank: 1, tie}
  if (taskInfo?.reconciliation === 'STALE' || taskInfo?.reconciliation === 'INCOMPLETE') {
    return {tier: EVIDENCE_PRIORITY_TIER.PENDING_CANDIDATE, subRank: 1, entryRank: 1, tie}
  }
  if (a === 'candidate-requirements') return {tier: EVIDENCE_PRIORITY_TIER.PENDING_CANDIDATE, subRank: 0, entryRank: 2, tie}
  if (isMat) {
    // Unclassified candidates carrying an in-scope task hint remain tier-4 pending candidates.
    // Unlinked unclassified material (NO_RELIABLE_TASK_LINK: no failure/gap/claim/partial text and
    // no task-id/issue/writeSet link, e.g. routine main commit or branch ref pointer) must not
    // outrank real unreviewed project task reviews: it sorts in tier 5 below task review items.
    if (/ · 线索 [^·]+ 待确认/.test(label)) return {tier: EVIDENCE_PRIORITY_TIER.PENDING_CANDIDATE, subRank: 0, entryRank: 0, tie}
    return {tier: EVIDENCE_PRIORITY_TIER.ORDINARY_UNREVIEWED, subRank: 1, entryRank: 0, tie}
  }
  return {tier: EVIDENCE_PRIORITY_TIER.ORDINARY_UNREVIEWED, subRank: 0, entryRank: 0, tie}
}

export function compareNextSuggestions(
  a: NextEvidenceLike,
  b: NextEvidenceLike,
  taskInfoFor: (s: NextEvidenceLike) => NextEvidenceTaskInfo | undefined = () => undefined,
): number {
  const ka = nextEvidenceOrder(a, taskInfoFor(a))
  const kb = nextEvidenceOrder(b, taskInfoFor(b))
  return ka.tier - kb.tier || ka.subRank - kb.subRank || ka.entryRank - kb.entryRank || cmpStr(ka.tie, kb.tie)
}

export function sortNextSuggestionsByEvidence<T extends NextEvidenceLike>(
  items: readonly T[],
  taskInfoFor: (item: T) => NextEvidenceTaskInfo | undefined = () => undefined,
): T[] {
  return [...items].sort((a, b) => compareNextSuggestions(a, b, taskInfoFor as (s: NextEvidenceLike) => NextEvidenceTaskInfo | undefined))
}

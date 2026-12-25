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

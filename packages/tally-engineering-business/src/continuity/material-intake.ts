import {parse, requireValue, object, id, revision, choose} from '../../../tally-contracts/src/values.ts'
import type {Result} from '../../../tally-contracts/src/values.ts'
import {encodeCandidateDecisionReason} from './candidate-confirmation.ts'
import {classifyMaterialTextEvidence, materialEvidenceFor} from './material-brief.ts'
import type {MaterialEvidenceClass} from './material-brief.ts'

// R8.2 T03 browser-safe pure material contracts, classification and static previews.
// Zero Node imports: never executes code/hooks/scripts, never extracts ZIPs to disk, never installs
// dependencies, never touches a worktree and never elevates material text to verifier proof.

export const MATERIAL_CATEGORIES = [
  'text', 'document', 'prompt', 'data', 'code', 'report', 'binary', 'unknown',
] as const
export type MaterialCategory = typeof MATERIAL_CATEGORIES[number]
export type DataFormat = 'csv' | 'json' | 'jsonl'
export type CodeFormat = 'diff' | 'source' | 'zip'

const SCOPE_KEYS = ['projectId', 'versionId', 'repoId', 'ref', 'scope'] as const
const CONTROL = /[\x00-\x1f\x7f]/
const HASH64 = /^[a-f0-9]{64}$/

function shape(x: unknown, required: readonly string[], allowed: readonly string[]): Record<string, unknown> {
  const o = object(x, '$')
  for (const k of required) requireValue(Object.hasOwn(o, k), k)
  for (const k of Object.keys(o)) requireValue(allowed.includes(k), k)
  return o
}

function refName(x: unknown): string {
  requireValue(typeof x === 'string' && x.length > 0 && x.length <= 255 && x === x.trim(), 'ref')
  requireValue(!x.includes('://') && !/[\s\x00-\x1f\x7f~^:?*[\\]/.test(x), 'ref')
  requireValue(!x.startsWith('/') && !x.endsWith('/') && !x.includes('..'), 'ref')
  return x
}

function scopePart(o: Record<string, unknown>) {
  const nested = o.scope === undefined ? {} : shape(o.scope, [], ['projectId', 'versionId', 'repoId', 'ref'])
  const pick = (k: string): unknown => {
    const a = nested[k], b = o[k]
    requireValue(a === undefined || b === undefined || a === b, k)
    return a !== undefined ? a : b
  }
  const out: {projectId: import('../../../tally-contracts/src/values.ts').Id, versionId: import('../../../tally-contracts/src/values.ts').Id, repoId?: import('../../../tally-contracts/src/values.ts').Id, ref?: string} = {
    projectId: id(pick('projectId'), 'projectId'), versionId: id(pick('versionId'), 'versionId'),
  }
  const repoRaw = pick('repoId'), refRaw = pick('ref')
  if (repoRaw !== undefined) out.repoId = id(repoRaw, 'repoId')
  if (refRaw !== undefined) out.ref = refName(refRaw)
  return out
}

function handleId(x: unknown, path: string): string {
  requireValue(typeof x === 'string' && x.trim().length > 0 && x.length <= 200 && !CONTROL.test(x), path)
  return x
}

export type MaterialPreviewRequest = {
  projectId: import('../../../tally-contracts/src/values.ts').Id
  versionId: import('../../../tally-contracts/src/values.ts').Id
  repoId?: import('../../../tally-contracts/src/values.ts').Id
  ref?: string
  stagingId: string
  category?: MaterialCategory
  baselineCommit?: string
}

export const parseMaterialPreviewRequest = (x: unknown): Result<MaterialPreviewRequest> => parse(() => {
  const o = shape(x, ['stagingId'], [...SCOPE_KEYS, 'stagingId', 'category', 'baselineCommit'])
  const s = scopePart(o)
  const out: MaterialPreviewRequest = {projectId: s.projectId, versionId: s.versionId, stagingId: handleId(o.stagingId, 'stagingId')}
  if (s.repoId !== undefined) out.repoId = s.repoId
  if (s.ref !== undefined) out.ref = s.ref
  if (o.category !== undefined) out.category = choose(o.category, MATERIAL_CATEGORIES, 'category')
  if (o.baselineCommit !== undefined) {
    requireValue(typeof o.baselineCommit === 'string' && /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/i.test(o.baselineCommit), 'baselineCommit')
    out.baselineCommit = o.baselineCommit.toLowerCase()
  }
  return out
})

export type MaterialClassifyRequest = {
  projectId: import('../../../tally-contracts/src/values.ts').Id
  versionId: import('../../../tally-contracts/src/values.ts').Id
  repoId?: import('../../../tally-contracts/src/values.ts').Id
  ref?: string
  stagingId: string
  category: MaterialCategory
  reason?: string
  expectedRevision?: number
}

export const parseMaterialClassifyRequest = (x: unknown): Result<MaterialClassifyRequest> => parse(() => {
  const o = shape(x, ['stagingId', 'category'], [...SCOPE_KEYS, 'stagingId', 'category', 'reason', 'expectedRevision'])
  const s = scopePart(o)
  const out: MaterialClassifyRequest = {
    projectId: s.projectId, versionId: s.versionId, stagingId: handleId(o.stagingId, 'stagingId'),
    category: choose(o.category, MATERIAL_CATEGORIES, 'category'),
  }
  if (s.repoId !== undefined) out.repoId = s.repoId
  if (s.ref !== undefined) out.ref = s.ref
  if (o.reason !== undefined) {
    requireValue(typeof o.reason === 'string' && o.reason.length <= 500 && !CONTROL.test(o.reason), 'reason')
    out.reason = o.reason
  }
  if (o.expectedRevision !== undefined) out.expectedRevision = revision(o.expectedRevision, 'expectedRevision')
  return out
})

export type MaterialConfirmRequest = {
  projectId: import('../../../tally-contracts/src/values.ts').Id
  versionId: import('../../../tally-contracts/src/values.ts').Id
  repoId?: import('../../../tally-contracts/src/values.ts').Id
  ref?: string
  previewId: string
  sourceDigest: string
  expectedRevision: number
  requestId: string
  decisions: unknown[]
}

export const parseMaterialConfirmRequest = (x: unknown): Result<MaterialConfirmRequest> => parse(() => {
  const o = shape(x, ['previewId', 'sourceDigest', 'expectedRevision', 'requestId'], [...SCOPE_KEYS, 'previewId', 'sourceDigest', 'expectedRevision', 'requestId', 'decisions'])
  const s = scopePart(o)
  requireValue(typeof o.sourceDigest === 'string' && HASH64.test(o.sourceDigest), 'sourceDigest')
  requireValue(Array.isArray(o.decisions ?? []), 'decisions')
  const out: MaterialConfirmRequest = {
    projectId: s.projectId, versionId: s.versionId,
    previewId: handleId(o.previewId, 'previewId'), sourceDigest: o.sourceDigest,
    expectedRevision: revision(o.expectedRevision, 'expectedRevision'),
    requestId: handleId(o.requestId, 'requestId'), decisions: (o.decisions as unknown[] | undefined) ?? [],
  }
  if (s.repoId !== undefined) out.repoId = s.repoId
  if (s.ref !== undefined) out.ref = s.ref
  return out
})

export function buildMaterialConfirmDecision(input: {
  sourceId: string, action?: 'INCLUDE' | 'EXCLUDE' | 'REMAP' | 'CLASSIFY',
  title?: string | null, notes?: string | null, taskKeys?: unknown[],
}): {sourceId: string, action: string, taskKeys: unknown[], reason?: string} {
  const action = input.action ?? 'CLASSIFY'
  const hasEdit = (typeof input.title === 'string' && input.title.trim().length > 0) || (typeof input.notes === 'string' && input.notes.trim().length > 0)
  return {
    sourceId: String(input.sourceId), action,
    taskKeys: action === 'EXCLUDE' ? [] : (input.taskKeys ? [...input.taskKeys] : []),
    ...(hasEdit ? {reason: encodeCandidateDecisionReason({title: input.title ?? null, notes: input.notes ?? null})} : {}),
  }
}

// ---- Category detection ----

const SOURCE_EXTS = new Set(['.ts', '.tsx', '.js', '.mjs', '.cjs', '.jsx', '.py', '.go', '.rs', '.java', '.kt', '.c', '.h', '.cpp', '.hpp', '.cs', '.rb', '.sh', '.css', '.sql', '.html'])
const REPORT_EXTS = new Set(['.png', '.jpg', '.jpeg', '.gif', '.webp', '.pdf', '.log'])

function extOf(name: string): string {
  const base = name.replaceAll('\\', '/').slice(name.replaceAll('\\', '/').lastIndexOf('/') + 1)
  const dot = base.lastIndexOf('.')
  return dot <= 0 ? '' : base.slice(dot).toLowerCase()
}

function looksBinaryBytes(bytes: Uint8Array): boolean {
  const n = Math.min(bytes.byteLength, 8192)
  for (let i = 0; i < n; i++) if (bytes[i] === 0) return true
  try { new TextDecoder('utf-8', {fatal: true}).decode(bytes.subarray(0, n)) } catch { return true }
  return false
}

export function detectMaterialCategory(input: {
  fileName?: string | undefined
  text?: string | null | undefined
  bytes?: Uint8Array | undefined
  manualCategory?: MaterialCategory | undefined
}) {
  const fileName = input.fileName ?? ''
  const ext = extOf(fileName)
  const text = input.text ?? (input.bytes && !looksBinaryBytes(input.bytes) ? new TextDecoder('utf-8').decode(input.bytes) : '')
  const codeFormatFor = (category: MaterialCategory, hint?: CodeFormat): CodeFormat | null => {
    if (category !== 'code') return null
    if (hint) return hint
    if (ext === '.zip') return 'zip'
    if (ext === '.diff' || ext === '.patch') return 'diff'
    if (text && /^(?:diff --git |--- [^\n]+\n\+\+\+ [^\n]+\n@@ )/m.test(text)) return 'diff'
    return 'source'
  }
  const dataFormatFor = (category: MaterialCategory, hint?: DataFormat): DataFormat | null => {
    if (category !== 'data') return null
    if (hint) return hint
    if (ext === '.csv') return 'csv'
    if (ext === '.jsonl' || ext === '.ndjson') return 'jsonl'
    return 'json'
  }

  if (input.manualCategory !== undefined) {
    const cat = input.manualCategory
    return {category: cat, codeFormat: codeFormatFor(cat), dataFormat: dataFormatFor(cat), confidence: 'manual' as const, reasons: ['MANUAL_CATEGORY']}
  }

  if (ext === '.zip' || (input.bytes && input.bytes.length > 4 && input.bytes[0] === 0x50 && input.bytes[1] === 0x4b)) {
    return {category: 'code' as const, codeFormat: 'zip' as const, dataFormat: null, confidence: 'content' as const, reasons: ['ZIP_EXTENSION_OR_MAGIC']}
  }
  if (input.bytes && looksBinaryBytes(input.bytes)) {
    if (REPORT_EXTS.has(ext)) return {category: 'report' as const, codeFormat: null, dataFormat: null, confidence: 'extension' as const, reasons: ['REPORT_BINARY_EXTENSION']}
    return {category: 'binary' as const, codeFormat: null, dataFormat: null, confidence: 'content' as const, reasons: ['BINARY_NUL_OR_NON_UTF8_BYTES']}
  }
  if (REPORT_EXTS.has(ext)) return {category: 'report' as const, codeFormat: null, dataFormat: null, confidence: 'extension' as const, reasons: ['REPORT_EXTENSION']}
  if (ext === '.diff' || ext === '.patch' || (ext === '' || !ext) && /^(?:diff --git |--- [^\n]+\n\+\+\+ [^\n]+\n@@ )/m.test(text)) {
    return {category: 'code' as const, codeFormat: 'diff' as const, dataFormat: null, confidence: 'extension' as const, reasons: ['UNIFIED_DIFF_FORMAT']}
  }
  if (SOURCE_EXTS.has(ext)) return {category: 'code' as const, codeFormat: 'source' as const, dataFormat: null, confidence: 'extension' as const, reasons: ['SOURCE_EXTENSION']}
  if (ext === '.csv') return {category: 'data' as const, codeFormat: null, dataFormat: 'csv' as const, confidence: 'extension' as const, reasons: ['CSV_EXTENSION']}
  if (ext === '.json' || ext === '.jsonl' || ext === '.ndjson') {
    const df: DataFormat = ext === '.json' ? 'json' : 'jsonl'
    return {category: 'data' as const, codeFormat: null, dataFormat: df, confidence: 'extension' as const, reasons: ['DATA_EXTENSION']}
  }
  if (ext === '.md' || ext === '.markdown' || ext === '.mdx') return {category: 'document' as const, codeFormat: null, dataFormat: null, confidence: 'extension' as const, reasons: ['MARKDOWN_DOCUMENT']}
  if (ext === '.prompt' || /^(?:#\s*)?(?:prompt|提示词)\s*[:：]/im.test(text)) {
    return {category: 'prompt' as const, codeFormat: null, dataFormat: null, confidence: 'extension' as const, reasons: ['PROMPT_MARKER']}
  }
  if (ext === '.txt' || ext === '') {
    return {category: 'text' as const, codeFormat: null, dataFormat: null, confidence: 'content' as const, reasons: ['PLAIN_TEXT_MATERIAL']}
  }
  return {category: 'unknown' as const, codeFormat: null, dataFormat: null, confidence: 'fallback' as const, reasons: ['UNRECOGNIZED_EXTENSION']}
}

// ---- Evidence summary (D02C zero-failure / negation / real-failure priority) ----

export function summarizeMaterialEvidence(text: string) {
  const safe = typeof text === 'string' ? text : ''
  const evidenceClass: MaterialEvidenceClass = classifyMaterialTextEvidence(safe)
  const brief = materialEvidenceFor({sourceKind: 'report', stableId: 'material-evidence', locator: 'material', changeSummary: safe}, null, 200)
  const rawSegs = safe.split(/[。；;!！\n]+/).map(s => s.trim()).filter(Boolean)
  const tagged = rawSegs.map((seg, i) => {
    const cls = classifyMaterialTextEvidence(seg)
    const kind = cls === 'explicit-failure' ? 'real-failure' : cls === 'missing-evidence' ? 'missing-evidence' : cls === 'completion-claim' ? 'unverified-claim' : 'note'
    const rank = kind === 'real-failure' ? 0 : kind === 'missing-evidence' ? 1 : 2
    return {kind, text: seg.slice(0, 300), evidenceClass: cls, _rank: rank, _i: i}
  })
  tagged.sort((a, b) => a._rank - b._rank || a._i - b._i)
  const priorityIssues = tagged.map(({kind, text: t, evidenceClass: ec}) => ({kind, text: t, evidenceClass: ec}))
  const realFailureCount = tagged.filter(t => t.kind === 'real-failure').length
  const zeroFailureClaim = /0\s*失败|零\s*失败|无失败|没有失败|失败数(?:为)?\s*0|0\s+(?:tests?\s+)?failed/i.test(safe)
  const topIssue = priorityIssues.find(p => p.kind === 'real-failure' || p.kind === 'missing-evidence') ?? null
  return {
    evidenceClass, window: brief.window, zeroFailureClaim, realFailureCount,
    priorityIssues, topIssue, verifierProof: false as const, pendingVerification: true as const,
  }
}

// ---- Dataset previews (CSV / JSON / JSONL) ----

type CsvRow = {line: number, cells: string[]}

function parseCsv(text: string): CsvRow[] {
  const rows: CsvRow[] = []
  let row: string[] = [], field = '', inQuotes = false
  let line = 1, rowStartLine = 1
  const pushRow = () => { row.push(field); field = ''; rows.push({line: rowStartLine, cells: row}); row = [] }
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') { field += '"'; i++ }
        else inQuotes = false
      } else { field += ch; if (ch === '\n') line++ }
      continue
    }
    if (ch === '"' && field === '') { inQuotes = true; continue }
    if (ch === ',') { row.push(field); field = ''; continue }
    if (ch === '\n') { pushRow(); line++; rowStartLine = line; continue }
    if (ch === '\r') continue
    field += ch
  }
  if (field.length > 0 || row.length > 0) pushRow()
  return rows
}

function isPlain(v: unknown): v is Record<string, unknown> {
  return v !== null && typeof v === 'object' && !Array.isArray(v)
}

function canonical(v: unknown): string {
  if (Array.isArray(v)) return '[' + v.map(canonical).join(',') + ']'
  if (v !== null && typeof v === 'object') {
    return '{' + Object.keys(v as Record<string, unknown>).sort().map(k => JSON.stringify(k) + ':' + canonical((v as Record<string, unknown>)[k])).join(',') + '}'
  }
  return JSON.stringify(v) ?? 'null'
}

function jsonErrorLine(text: string, message: string): number {
  const m = message.match(/position\s+(\d+)/i)
  if (m) {
    const pos = Number(m[1])
    if (Number.isFinite(pos) && pos >= 0) return text.slice(0, Math.min(pos, text.length)).split('\n').length
  }
  return 1
}

function buildDataStats(rows: Record<string, unknown>[], rowCount: number, totalLines: number, linesRead: number, parseErrors: {line: number, code: string, message: string}[], fullScan: boolean, truncated: boolean, format: DataFormat, extra: {nonObjectCount?: number, jsonKind?: string} = {}) {
  const colSet = new Set<string>()
  for (const r of rows.slice(0, 5000)) for (const k of Object.keys(r)) colSet.add(k)
  const columns = [...colSet].sort()
  const schema = columns.map(name => {
    const types = new Set<string>()
    let nullCount = 0
    for (const r of rows) {
      const v = r[name]
      if (v === null || v === undefined || v === '') { nullCount++; types.add('null'); continue }
      types.add(Array.isArray(v) ? 'array' : typeof v === 'object' ? 'object' : typeof v)
    }
    return {name, types: [...types].sort(), nullable: nullCount > 0, nullCount}
  })
  const nullCounts: Record<string, number> = {}
  for (const c of schema) nullCounts[c.name] = c.nullCount
  const seen = new Set<string>()
  let duplicateCount = 0
  for (const r of rows) {
    const k = canonical(r)
    if (seen.has(k)) duplicateCount++
    else seen.add(k)
  }
  const sample = rows.slice(0, 10).map(r => {
    const out: Record<string, unknown> = {}
    for (const [k, v] of Object.entries(r)) out[k] = typeof v === 'string' && v.length > 200 ? v.slice(0, 200) : v
    return out
  })
  const gaps = ['DATASET_NOT_FOR_DIRECT_TRAINING', 'VERIFIER_PROOF_ABSENT']
  if (parseErrors.length > 0) gaps.push('DATASET_PARSE_ERRORS_PRESENT')
  if (!fullScan) gaps.push('DATASET_PARTIAL_PREFIX_ONLY')
  if (extra.nonObjectCount) gaps.push('DATASET_NON_OBJECT_ROWS')
  return {
    format, rowCount, validRowCount: rowCount, totalLines, linesRead,
    schema, columns: schema.map(c => c.name), nullCounts,
    duplicateCount, duplicateRowCount: duplicateCount,
    parseErrors: parseErrors.slice(0, 500), parseErrorCount: parseErrors.length,
    sample, sampleRange: {from: sample.length ? 1 : 0, to: sample.length, linesRead, totalLines, scope: fullScan ? 'full-file-sampled-preview' : 'partial-prefix'},
    fullScan, truncated, claimsFullValidation: false as const, fullValidationClaimed: false as const,
    trainable: false as const, executed: false as const, gaps, ...extra,
  }
}

export function previewDataset(input: {format: DataFormat, text: string, maxScanBytes?: number, sampleLimit?: number}) {
  const maxBytes = input.maxScanBytes ?? 5 * 1024 * 1024
  const rawFull = typeof input.text === 'string' ? input.text : ''
  const fullBytes = new TextEncoder().encode(rawFull).byteLength
  const fullScan = fullBytes <= maxBytes
  const text = fullScan ? rawFull : rawFull.slice(0, maxBytes)
  const lines = text.split(/\r?\n/)
  const totalLines = rawFull.split(/\r?\n/).length

  if (input.format === 'jsonl') {
    const valid: unknown[] = [], parseErrors: {line: number, code: string, message: string}[] = []
    let nonObjectCount = 0
    for (let i = 0; i < lines.length; i++) {
      const raw = lines[i]!
      if (raw.trim() === '') continue
      try {
        const v = JSON.parse(raw) as unknown
        valid.push(v)
        if (!isPlain(v)) nonObjectCount++
      } catch {
        parseErrors.push({line: i + 1, code: 'JSONL_PARSE_ERROR', message: 'Invalid JSON syntax on physical line ' + (i + 1)})
      }
    }
    const objRows = valid.filter(isPlain)
    return buildDataStats(objRows, valid.length, totalLines, lines.length, parseErrors, fullScan, !fullScan, 'jsonl', {nonObjectCount})
  }

  if (input.format === 'csv') {
    const parsed = parseCsv(text)
    const nonBlank = parsed.filter(r => !(r.cells.length === 1 && r.cells[0]!.trim() === ''))
    const header = nonBlank.length ? nonBlank[0]!.cells.map((c, i) => c.trim() || ('col_' + i)) : []
    const rows: Record<string, unknown>[] = []
    const parseErrors: {line: number, code: string, message: string}[] = []
    for (const r of nonBlank.slice(1)) {
      if (r.cells.length !== header.length) {
        parseErrors.push({line: r.line, code: 'CSV_COLUMN_MISMATCH', message: 'CSV row at line ' + r.line + ' has ' + r.cells.length + ' fields, expected ' + header.length})
        continue
      }
      const obj: Record<string, unknown> = {}
      for (let j = 0; j < header.length; j++) obj[header[j]!] = r.cells[j]!
      rows.push(obj)
    }
    return buildDataStats(rows, rows.length, totalLines, lines.length, parseErrors, fullScan, !fullScan, 'csv')
  }

  // JSON
  try {
    const parsed = JSON.parse(text) as unknown
    let rows: Record<string, unknown>[] = []
    let rowCount = 0, nonObjectCount = 0, jsonKind = 'array'
    if (Array.isArray(parsed)) {
      rowCount = parsed.length
      rows = parsed.filter(isPlain)
      nonObjectCount = parsed.length - rows.length
    } else if (isPlain(parsed)) {
      rows = [parsed]; rowCount = 1; jsonKind = 'object'
    } else { jsonKind = 'scalar' }
    return buildDataStats(rows, rowCount, totalLines, lines.length, [], fullScan, !fullScan, 'json', {nonObjectCount, jsonKind})
  } catch (e) {
    const msg = e instanceof Error ? e.message : 'parse error'
    return buildDataStats([], 0, totalLines, lines.length, [{line: jsonErrorLine(text, msg), code: 'JSON_PARSE_ERROR', message: 'Invalid JSON document near line ' + jsonErrorLine(text, msg)}], fullScan, !fullScan, 'json', {jsonKind: 'invalid'})
  }
}

// ---- Code diff / source static previews ----

type ParsedDiffHunkLine = {kind: ' ' | '+' | '-', text: string}

function safeRelPath(raw: string): string | null {
  const p = raw.trim().replaceAll('\\', '/')
  if (!p || p === '/dev/null' || p.startsWith('/') || /^[A-Za-z]:/.test(p) || CONTROL.test(p)) return null
  const segs = p.split('/')
  if (!segs.every(s => s.length > 0 && s !== '.' && s !== '..' && s.length <= 255)) return null
  return p
}

export function testSuggestionsForPaths(paths: readonly string[]): string[] {
  const out = new Set<string>()
  const sourceLike = paths.some(p => /\.(ts|tsx|js|mjs|jsx|cjs|go|py|rs|java|cs)$/.test(p))
  const testLike = paths.some(p => /(?:^|\/)(?:tests?|__tests__)(?:\/|$)|\.test\.|_test\./.test(p))
  if (sourceLike || testLike) {
    out.add('建议运行受影响包的静态类型检查（如 tsc --noEmit）——静态建议，未执行')
    out.add('建议运行与变更文件对应的既有单元测试 runner——静态建议，未执行')
  }
  if (testLike) out.add('建议优先运行变更涉及的测试文件并核对断言差异——未自动执行')
  const sensitive = paths.filter(isSensitivePath)
  if (sensitive.length > 0) out.add('变更触及脚本/钩子/自动化配置：仅在隔离检出静态审阅，禁止执行钩子、脚本或自动安装依赖')
  if (paths.length > 0 && paths.every(p => /\.(md|markdown|txt|adoc)$/i.test(p))) out.add('文档类变更：建议人工审阅正文与链接——未执行代码')
  if (paths.some(p => /package(-lock)?\.json$/.test(p))) out.add('依赖/脚本声明变更：建议人工核对锁文件与脚本白名单，绝不自动安装依赖')
  if (out.size === 0) out.add('建议由人工核对文件差异后决定是否进入隔离检出验证——本次预览未执行任何命令')
  return [...out]
}

function isSensitivePath(p: string): boolean {
  return /(?:^|\/)(?:scripts?|hooks?|\.github|\.woodpecker)(?:\/|$)|(?:^|\/)Makefile$|package(?:-lock)?\.json$|\.(?:sh|ps1|bat|cmd)$/i.test(p)
}

function stripDiffPrefix(rawPath: string): string | null {
  const clean = rawPath.trim().split(/\t|\s/)[0] ?? ''
  if (clean === '/dev/null') return null
  return safeRelPath(clean.startsWith('a/') || clean.startsWith('b/') ? clean.slice(2) : clean)
}

export function previewCodeDiff(input: {
  text: string, baselineCommit?: string | null, baselineFiles?: Record<string, string> | null,
  expectedBaselineCommit?: string | null,
}) {
  const text = typeof input.text === 'string' ? input.text : ''
  type HunkInternal = {oldStart: number, oldCount: number, newStart: number, newCount: number, lines: ParsedDiffHunkLine[]}
  type FileInternal = {path: string, oldPath: string | null, newPath: string | null, added: number, removed: number, hunks: HunkInternal[]}
  const filesInternal: FileInternal[] = []
  let cur: FileInternal | null = null
  let hunk: HunkInternal | null = null
  let headerSeen = false
  const lines = text.split(/\r?\n/).slice(0, 50000)

  for (const line of lines) {
    if (line.startsWith('diff --git ')) {
      cur = {path: '', oldPath: null, newPath: null, added: 0, removed: 0, hunks: []}
      const m = line.match(/^diff --git (\S+) (\S+)$/)
      if (m) {
        cur.oldPath = stripDiffPrefix(m[1]!)
        cur.newPath = stripDiffPrefix(m[2]!)
        cur.path = cur.newPath ?? cur.oldPath ?? '[unsafe-path]'
      } else cur.path = '[unsafe-path]'
      filesInternal.push(cur)
      hunk = null
      headerSeen = false
      continue
    }
    if (line.startsWith('--- ')) {
      const p = stripDiffPrefix(line.slice(4))
      if (!cur || headerSeen || cur.hunks.length > 0) {
        cur = {path: p ?? '', oldPath: p, newPath: null, added: 0, removed: 0, hunks: []}
        filesInternal.push(cur)
      } else cur.oldPath = p
      headerSeen = true
      hunk = null
      continue
    }
    if (line.startsWith('+++ ') && cur) {
      const p = stripDiffPrefix(line.slice(4))
      cur.newPath = p
      if (!cur.path) cur.path = p ?? cur.oldPath ?? '[unknown]'
      continue
    }
    const hm = line.match(/^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/)
    if (hm && cur) {
      if (!cur.path) cur.path = cur.newPath ?? cur.oldPath ?? '[unknown]'
      hunk = {oldStart: Number(hm[1]), oldCount: hm[2] !== undefined ? Number(hm[2]) : 1, newStart: Number(hm[3]), newCount: hm[4] !== undefined ? Number(hm[4]) : 1, lines: []}
      cur.hunks.push(hunk)
      continue
    }
    if (hunk && (line.startsWith(' ') || line.startsWith('+') || line.startsWith('-'))) {
      const kind = line[0] as ' ' | '+' | '-'
      hunk.lines.push({kind, text: line.slice(1)})
      if (kind === '+') cur!.added++
      else if (kind === '-') cur!.removed++
    }
  }
  for (const f of filesInternal) if (!f.path) f.path = f.newPath ?? f.oldPath ?? '[unknown]'

  const conflicts: {path: string, hunkIndex: number, oldStart: number, reason: string, expectedPreview?: string, actualPreview?: string}[] = []
  const filesWithBaseline = input.baselineFiles !== undefined && input.baselineFiles !== null
  const baselineFiles = filesWithBaseline ? input.baselineFiles! : {}

  const files = filesInternal.map(f => {
    for (const h of f.hunks) {
      if (!filesWithBaseline || f.oldPath === null) continue
      const baseRaw = baselineFiles[f.path] ?? baselineFiles[f.oldPath]
      if (typeof baseRaw !== 'string') {
        conflicts.push({path: f.path, hunkIndex: f.hunks.indexOf(h), oldStart: h.oldStart, reason: 'BASELINE_FILE_MISSING'})
        continue
      }
      const normalized = baseRaw.replace(/\r\n/g, '\n')
      const baseLines = normalized.split('\n')
      if (normalized.endsWith('\n')) baseLines.pop()
      const expected = h.lines.filter(l => l.kind !== '+').map(l => l.text)
      const matchesAt = (startIdx: number) => expected.every((t, i) => baseLines[startIdx + i] === t)
      let matched = matchesAt(Math.max(0, h.oldStart - 1))
      if (!matched && expected.length > 0) {
        for (let delta = -5; delta <= 5; delta++) {
          const idx = h.oldStart - 1 + delta
          if (idx >= 0 && matchesAt(idx)) { matched = true; break }
        }
      }
      if (!matched) {
        const startIdx = Math.max(0, Math.min(h.oldStart - 1, Math.max(0, baseLines.length - expected.length)))
        conflicts.push({
          path: f.path, hunkIndex: f.hunks.indexOf(h), oldStart: h.oldStart, reason: 'BASELINE_HUNK_CONTEXT_MISMATCH',
          expectedPreview: expected.slice(0, 4).join(' | ').slice(0, 240),
          actualPreview: baseLines.slice(startIdx, startIdx + Math.max(1, expected.length)).slice(0, 4).join(' | ').slice(0, 240),
        })
      }
    }
    return {
      path: f.path, oldPath: f.oldPath, newPath: f.newPath,
      status: f.oldPath === null ? 'added' : f.newPath === null ? 'deleted' : (f.oldPath !== f.newPath ? 'renamed' : 'modified'),
      added: f.added, removed: f.removed, additions: f.added, deletions: f.removed,
      hunks: f.hunks.map(h => ({
        oldStart: h.oldStart, oldCount: h.oldCount, newStart: h.newStart, newCount: h.newCount,
        lineCount: h.lines.length,
        preview: h.lines.slice(0, 40).map(l => l.kind + l.text).join('\n').slice(0, 2000),
      })),
    }
  })

  const additions = files.reduce((s, f) => s + f.additions, 0)
  const deletions = files.reduce((s, f) => s + f.deletions, 0)
  if (input.expectedBaselineCommit && input.baselineCommit && input.expectedBaselineCommit.toLowerCase() !== input.baselineCommit.toLowerCase()) {
    conflicts.push({path: '[baseline]', hunkIndex: -1, oldStart: 0, reason: 'BASELINE_COMMIT_MISMATCH'})
  }
  const baselineMatch = !filesWithBaseline ? null : (conflicts.length === 0)
  const paths = files.map(f => f.path)
  const sensitivePaths = paths.filter(isSensitivePath)
  const gaps = filesWithBaseline ? [] : ['PATCH_BASELINE_UNVERIFIED']
  const warnings = ['STATIC_PREVIEW_ONLY_MATERIAL_NOT_EXECUTED']
  if (sensitivePaths.length > 0) warnings.push('SENSITIVE_SCRIPT_OR_HOOK_PATH_NO_EXECUTION')

  return {
    codeFormat: 'diff' as const, files, additions, deletions, addedLines: additions, removedLines: deletions,
    baseline: {provided: filesWithBaseline, commit: input.baselineCommit ?? input.expectedBaselineCommit ?? null, fileCount: Object.keys(baselineFiles).length},
    baselineMatch, appliesCleanly: baselineMatch === true, conflicts,
    testSuggestions: testSuggestionsForPaths(paths), sensitivePaths, warnings, gaps,
    textPreview: text.slice(0, 65536), textPreviewTruncated: text.length > 65536,
    executed: false as const, appliedToWorktree: false as const, scriptsExecuted: 0 as const,
  }
}

function lineDiffStats(baseText: string, newText: string): {additions: number, deletions: number} {
  const a = baseText.replace(/\r\n/g, '\n').split('\n')
  const b = newText.replace(/\r\n/g, '\n').split('\n')
  if (baseText.endsWith('\n')) a.pop()
  if (newText.endsWith('\n')) b.pop()
  let prefix = 0
  while (prefix < a.length && prefix < b.length && a[prefix] === b[prefix]) prefix++
  let suffix = 0
  while (suffix < a.length - prefix && suffix < b.length - prefix && a[a.length - 1 - suffix] === b[b.length - 1 - suffix]) suffix++
  return {additions: b.length - prefix - suffix, deletions: a.length - prefix - suffix}
}

export function previewSourceFile(input: {fileName: string, text: string, baselineText?: string | null}) {
  const text = input.text ?? ''
  const safeName = safeRelPath(input.fileName.replaceAll('\\', '/').split('/').filter(s => s !== '..').join('/')) ?? 'material-source.txt'
  const diff = input.baselineText !== undefined && input.baselineText !== null ? lineDiffStats(input.baselineText, text) : {additions: text.split(/\r?\n/).length, deletions: 0}
  const changeStatus = input.baselineText === undefined || input.baselineText === null ? 'added' : input.baselineText === text ? 'unchanged' : 'modified'
  const sensitivePaths = isSensitivePath(safeName) ? [safeName] : []
  return {
    codeFormat: 'source' as const,
    files: [{path: safeName, bytes: new TextEncoder().encode(text).byteLength, lines: text ? text.split(/\r?\n/).length : 0, additions: diff.additions, removals: diff.deletions, changeStatus}],
    additions: diff.additions, deletions: diff.deletions, addedLines: diff.additions, removedLines: diff.deletions,
    baseline: {provided: input.baselineText !== undefined && input.baselineText !== null}, baselineMatch: null,
    conflicts: [], testSuggestions: testSuggestionsForPaths([safeName]), sensitivePaths,
    warnings: ['STATIC_PREVIEW_ONLY_MATERIAL_NOT_EXECUTED'], gaps: input.baselineText == null ? ['PATCH_BASELINE_UNVERIFIED'] : [],
    textPreview: text.slice(0, 65536), textPreviewTruncated: text.length > 65536,
    executed: false as const, appliedToWorktree: false as const, scriptsExecuted: 0 as const,
  }
}

export {lineDiffStats as _lineDiffStatsForHost}

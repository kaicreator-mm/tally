// R11-B01 read-only intake orchestration (post independent-review FAIL remediation).
// Two-phase publication: Python stages & reads back -> TS verifies stage -> commit content-addressed files -> TS final verify.
// Nothing is ever published to caller outputDir unless every check (incl. TS ID-set digests) passes.
import {spawnSync} from 'node:child_process'
import {createHash} from 'node:crypto'
import {existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, unlinkSync, writeFileSync} from 'node:fs'
import {dirname, isAbsolute, join, relative, resolve} from 'node:path'
import {fileURLToPath} from 'node:url'
import {tmpdir} from 'node:os'
import {parseManifestJSON} from '../../../tally-contracts/src/extensions.ts'
import type {ArtifactPin} from '../../../tally-contracts/src/extensions.ts'
import {createSourceLock, parseSourceLock, sha256 as contractSha256} from '../../../tally-contracts/src/r11/index.ts'
import type {SourceLock} from '../../../tally-contracts/src/r11/index.ts'

export const INTAKE_MANIFEST_SCHEMA = 'tally-r11-intake-v1' as const
export const INTAKE_RESULT_SCHEMA = 'tally-r11-intake-result-v1' as const

const POOL_ROLE_MAP: Record<string, string> = {
  FIT: 'FIT', DEV: 'DEV', DEV_SELECTION: 'DEV', RETENTION: 'RETENTION',
  SEALED_TEST: 'SEALED_TEST', INDEPENDENT_EVAL: 'SEALED_TEST',
}
const SOURCE_KINDS = new Set(['mm-dict', 'trilingual-view', 'finetune-project'])
const CLI_PATH = fileURLToPath(new URL('../../../../apps/tally-host/src/specialization/r11/intake/cli.py', import.meta.url))
const HEX64 = /^[a-f0-9]{64}$/

export type IntakePoolSpec = {
  name: string
  role: string
  file?: string
  dir?: string
  sha256?: string
  declaredRows?: number
  fit_rows?: number
  families?: string[]
  reviewFile?: string | null
  review?: Record<string, unknown>
  reviewSha256?: string
  rowReviewRequired?: boolean
  directions?: string[]
  shardRows?: number
  maxResponseChars?: number
  maxResponseTokens?: number
  admitted?: boolean
  admissionStatus?: string
  mapping?: Record<string, string>
  terminologyOnly?: boolean
}

export type IntakeSourceSpec = {
  id: string
  kind: string
  admitted?: boolean
  admissionStatus?: string
  licenseScope?: string
  reviewFile?: string
  reviewSha256?: string
  review?: Record<string, unknown>
  projectDir?: string
  directions?: string[]
  pools: IntakePoolSpec[]
  mapping?: Record<string, string>
}

export type IntakeManifest = {
  schema: typeof INTAKE_MANIFEST_SCHEMA
  project: string
  version: string
  licenseScope?: string
  trainerDirections?: string[]
  shardRows?: number
  isolationBudget?: {maxComparisons?: number}
  sources: IntakeSourceSpec[]
}

export type IntakeFinding = {
  kind: 'FILTER' | 'CONFLICT'
  pool: string
  sourceId: string
  sourceSha256: string | null
  line: number | null
  index: number
  id: string | null
  group: string | null
  direction: string | null
  reasons: string[]
  loaderReasons: string[]
  related: Array<Record<string, unknown>>
}

export type IntakeBlocker = {code: string, count: number, locators: Array<Record<string, unknown>>, truncationReason?: string}

export type LedgerEntry = {key: string, id: string, pool: string, direction: string, rowDigest: string}
export type IntakeLedger = {
  readonly size: number
  has(key: string): boolean
  list(): LedgerEntry[]
}
type MutableLedger = IntakeLedger & {_entries: Map<string, LedgerEntry>}

export function createIntakeLedger(initial?: LedgerEntry[]): IntakeLedger {
  const entries = new Map<string, LedgerEntry>()
  for (const entry of initial ?? []) entries.set(entry.key, entry)
  return {
    get size() { return entries.size },
    has(key: string) { return entries.has(key) },
    list() { return [...entries.values()].map(e => ({...e})) },
    _entries: entries,
  } as MutableLedger
}

const nodeSha = (data: string | Buffer): string => createHash('sha256').update(data).digest('hex')

export function computeIdsDigest(ids: string[]): string {
  return nodeSha([...ids].sort((a, b) => a < b ? -1 : a > b ? 1 : 0).join('\n'))
}

export function idsMatchByDigest(expectedIds: string[], actualIds: string[]): boolean {
  if (!Array.isArray(expectedIds) || !Array.isArray(actualIds)) return false
  if (expectedIds.length !== actualIds.length) return false
  return computeIdsDigest(expectedIds) === computeIdsDigest(actualIds)
}

function nonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0 && !/[\x00-\x1f\x7f]/.test(value)
}

function assertRecord(value: unknown, label: string): Record<string, unknown> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) throw new Error(`${label}: expected object`)
  return value as Record<string, unknown>
}

function positiveIntIfPresent(value: unknown, label: string): void {
  if (value !== undefined && (typeof value !== 'number' || !Number.isSafeInteger(value) || value <= 0)) {
    throw new Error(label + ' must be a positive integer')
  }
}

export function parseIntakeManifest(text: string): IntakeManifest
export function parseIntakeManifest(value: Record<string, unknown>): IntakeManifest
export function parseIntakeManifest(input: string | Record<string, unknown>): IntakeManifest {
  const parsed: unknown = typeof input === 'string'
    ? parseManifestJSON(input)
    : parseManifestJSON(JSON.stringify(input))
  const root = assertRecord(parsed, 'schema')
  if (root.schema !== INTAKE_MANIFEST_SCHEMA) throw new Error('schema: expected ' + INTAKE_MANIFEST_SCHEMA)
  if (!nonEmptyString(root.project)) throw new Error('project: nonempty string required')
  if (!nonEmptyString(root.version)) throw new Error('version: nonempty string required')
  positiveIntIfPresent(root.shardRows, 'shardRows')
  if (root.isolationBudget !== undefined) {
    const b = assertRecord(root.isolationBudget, 'isolationBudget')
    if ('maxPostingsPerTerm' in b) throw new Error('isolationBudget.maxPostingsPerTerm was removed (fanout is not a budget); use isolationBudget.maxComparisons')
    positiveIntIfPresent(b.maxComparisons, 'isolationBudget.maxComparisons')
  }
  if (!Array.isArray(root.sources) || root.sources.length === 0) throw new Error('sources: nonempty array required')
  const poolNames = new Set<string>()
  for (const [si, sv] of root.sources.entries()) {
    const source = assertRecord(sv, `sources[${si}]`)
    if (!nonEmptyString(source.id)) throw new Error(`sources[${si}].id required`)
    const kind = source.kind === undefined ? 'finetune-project' : source.kind
    if (typeof kind !== 'string' || !SOURCE_KINDS.has(kind)) throw new Error(`sources[${si}].kind invalid`)
    if (source.kind === undefined) source.kind = kind
    if (!Array.isArray(source.pools) || source.pools.length === 0) throw new Error(`sources[${si}].pools required`)
    for (const [pi, pv] of source.pools.entries()) {
      const pool = assertRecord(pv, `sources[${si}].pools[${pi}]`)
      if (!nonEmptyString(pool.name)) throw new Error(`sources[${si}].pools[${pi}].name required`)
      if (poolNames.has(pool.name)) throw new Error('duplicate pool name: ' + pool.name)
      poolNames.add(pool.name)
      if (typeof pool.role !== 'string' || !pool.role.trim()) throw new Error('pool.role must be a non-empty string')
      const roleKey = pool.role.trim().toUpperCase()
      if (!Object.hasOwn(POOL_ROLE_MAP, roleKey)) throw new Error('pool.role invalid: ' + roleKey.slice(0, 32))
      pool.role = POOL_ROLE_MAP[roleKey]
      const sealed = pool.role === 'SEALED_TEST'
      if (!sealed && typeof pool.file !== 'string' && typeof pool.dir !== 'string') {
        throw new Error(`pool ${pool.name} requires file or dir`)
      }
      if (pool.declaredRows !== undefined && (typeof pool.declaredRows !== 'number' || !Number.isSafeInteger(pool.declaredRows) || pool.declaredRows < 0)) {
        throw new Error(`pool ${pool.name} declaredRows must be a non-negative integer`)
      }
      if (pool.sha256 !== undefined && (typeof pool.sha256 !== 'string' || !HEX64.test(pool.sha256))) {
        throw new Error(`pool ${pool.name} sha256 must be 64 lowercase hex`)
      }
      positiveIntIfPresent(pool.shardRows, `pool ${pool.name} shardRows`)
    }
  }
  return parsed as unknown as IntakeManifest
}

type PublishedFileEntry = {
  pool: string
  role: string
  purpose: string
  shardIndex: number
  shardCount: number
  file: string
  path: string | null
  sha256: string
  rows: number
  expectedRows: number
  idsDigest: string
  shaVerified?: boolean
  expectedIds?: string[]
}

type PublishedViewEntry = {pool: string, pinId: string, file: string, path?: string, sha256: string, rows?: number, shardCount?: number}
type PublishedIndexEntry = {file: string, path?: string, sha256: string, totalFiles: number, totalRows: number}

type CoreResult = {
  loaderVersion: string
  freezeBlocked: boolean
  eligibleTraining: boolean
  status: string
  blockers: IntakeBlocker[]
  filterReasons: Record<string, number>
  findings: IntakeFinding[]
  trainingRows: Array<{id: string, group: string, role: string, purpose: string, direction: string, source: string, target: string, origin: string, sourcePool: string, sourceLine: number, sourceIndex: number, sourceSha256: string}>
  denominators: {raw: number, families: number, directed: number}
  lockedView: {denominators: {raw: number, families: number, directed: number}, familyDigest: string}
  counts: {
    raw: number, families: number, directed: number, loaded: number, filtered: number, training: number, conflicted: number,
    reasons: Record<string, number>,
    loadedFit: number, loadedIsolation: number, loadedTerminology: number,
    byPool: Record<string, {raw: number, families: number, loaded: number, filtered: number, loadedFit: number, loadedIsolation: number, loadedTerminology: number, admitted: boolean, reviewOk: boolean, admission_problems: string[]}>,
    // byDirection-domain: non-dictionary text-directional rows in sourceMapping/all_directional.
    // Every entry satisfies raw = loaded + filtered and loaded = loadedFit + loadedIsolation; sum(raw) == counts.directed == sourceMapping.length.
    // Note counts.raw (physical non-sealed rows, incl. MM-Dict and non-string source rows) can be larger than sum(byDirection.raw).
    byDirection: Record<string, {raw: number, loaded: number, loadedFit: number, loadedIsolation: number, filtered: number}>,
  }
  admission_problems: Array<{pool: string, code: string}>
  fit_rows: Record<string, unknown>
  sealed: Record<string, unknown> & {filesOpened: number, bytesRead: number}
  viewPinCandidates: Array<{pool: string, id: string, role: string, purpose: string, sha: string, reviewDigest: string, manifestFile: string, rows: number}>
  terminologyPins: ArtifactPin[]
  terminology: Record<string, unknown>
  sourceMapping: Array<Record<string, unknown>>
  roundTrip: {checked: number, matched: number, perDirection: Record<string, {checked: number, matched: number}>}
  loaderChecks: Record<string, unknown>
  publishedFiles: PublishedFileEntry[]
  publishedViews: PublishedViewEntry[]
  publishedIndex: PublishedIndexEntry | null
  readback: {pythonVerified: boolean, pythonRows: number, pythonFitRows: number, expectedLoadedRows: number, pythonIdsDigest: string, expectedIdsDigest: string, mismatches: string[]}
}

export type ImportR11IntakeOptions = {
  baseDir?: string
  outputDir?: string
  ledger?: IntakeLedger
  stateFile?: string | false
  pythonExecutable?: string
}

export type ReadbackReport = {
  published: boolean
  verified: boolean
  sha256Verified: boolean
  idsVerified: boolean
  pinManifestsVerified: boolean
  publishedIndexVerified: boolean
  sourceLockVerified: boolean
  rows: number
  fitRows: number
  expectedIdsDigest: string
  pythonIdsDigest: string
  mismatches: string[]
}

export type VerifyPublishedReport = {
  trainingAuthorized: boolean
  verified: boolean
  sha256Verified: boolean
  idsVerified: boolean
  pinManifestsVerified: boolean
  publishedIndexVerified: boolean
  rows: number
  fitRows: number
  mismatches: string[]
}

export type R11IntakeResult = {
  schema: typeof INTAKE_RESULT_SCHEMA
  status: string
  freezeBlocked: boolean
  trainingAuthorized: boolean
  blockers: IntakeBlocker[]
  gateErrors: string[]
  trainingRows: CoreResult['trainingRows']
  denominators: {raw: number, families: number, directed: number}
  counts: CoreResult['counts']
  filterReasons: Record<string, number>
  findings: IntakeFinding[]
  admission_problems: Array<{pool: string, code: string}>
  fit_rows: Record<string, unknown>
  artifactPins: ArtifactPin[]
  terminologyPins: ArtifactPin[]
  terminology: Record<string, unknown>
  sourceLock: SourceLock | null
  sourceMapping: Array<Record<string, unknown>>
  loaderChecks: CoreResult['loaderChecks']
  publishedFiles: PublishedFileEntry[]
  publishedViews: PublishedViewEntry[]
  publishedIndex: PublishedIndexEntry | null
  publicationDir: string | null
  readback: ReadbackReport
  equivalence: Array<{name: string, left: number | string, right: number | string, equal: boolean}>
  sealed: CoreResult['sealed']
  addedRows: number
  ledgerSize: number
  privateDataIncluded: false
}

function insideDir(child: string, parent: string): boolean {
  const rel = relative(resolve(parent), resolve(child))
  return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel))
}

type VerifySpec = {
  files: PublishedFileEntry[]
  views: Array<{pool: string, pinId: string, file: string, sha256: string}>
  index: {file: string, sha256: string} | null
  expectedIdsDigest: string
  pythonIdsDigest: string
  expectedIdsByFile: Record<string, string[]> | null
}

function verifyBundleAt(dir: string, spec: VerifySpec) {
  const mismatches: string[] = []
  let shaOk = true
  let idsPerFileOk = true
  let pinManifestsOk = true
  let indexOk = true
  let rows = 0
  let fitRows = 0
  const allIds: string[] = []
  const vmShardByKey = new Map<string, {idsDigest: string}>()

  if (!spec.index) {
    return {verified: false, sha256Verified: false, idsVerified: false, pinManifestsVerified: false, publishedIndexVerified: false, rows: 0, fitRows: 0, globalIdsDigest: '', mismatches: ['NO_PUBLISHED_INDEX']}
  }
  const idxPath = join(dir, spec.index.file)
  if (!insideDir(idxPath, dir) || !existsSync(idxPath)) {
    return {verified: false, sha256Verified: false, idsVerified: false, pinManifestsVerified: false, publishedIndexVerified: false, rows: 0, fitRows: 0, globalIdsDigest: '', mismatches: ['INDEX_MISSING']}
  }
  const idxBytes = readFileSync(idxPath)
  if (nodeSha(idxBytes) !== spec.index.sha256) {
    shaOk = false
    indexOk = false
    mismatches.push('index-sha-mismatch')
  }
  try {
    const parsed = assertRecord(parseManifestJSON(idxBytes.toString('utf8')), 'published index')
    const list = Array.isArray(parsed.files) ? parsed.files.map(x => String(assertRecord(x, 'index file').file)) : []
    const expectedList = spec.files.map(f => f.file)
    if (JSON.stringify(list) !== JSON.stringify(expectedList) || Number(parsed.totalFiles) !== spec.files.length) {
      indexOk = false
      mismatches.push('index-ordered-files-mismatch')
    }
  } catch (error) {
    indexOk = false
    mismatches.push('index-parse:' + (error instanceof Error ? error.message.slice(0, 60) : 'err'))
  }

  // Verify on-disk view manifests first and index their per-shard idsDigest for cross-checking shard rows.
  for (const v of spec.views) {
    const vp = join(dir, v.file)
    if (!insideDir(vp, dir) || !existsSync(vp)) {
      pinManifestsOk = false
      shaOk = false
      mismatches.push('view-manifest-missing:' + v.file)
      continue
    }
    const bytes = readFileSync(vp)
    if (nodeSha(bytes) !== v.sha256) {
      pinManifestsOk = false
      shaOk = false
      mismatches.push('view-manifest-sha:' + v.file)
      continue
    }
    try {
      const vm = assertRecord(parseManifestJSON(bytes.toString('utf8')), 'view manifest')
      const shards = Array.isArray(vm.shards) ? vm.shards.map(x => assertRecord(x, 'vm shard')) : []
      const expectedPoolFiles = spec.files.filter(f => f.pool === v.pool)
      const sameOrder = shards.length === expectedPoolFiles.length && shards.every((s, i) => {
        const pf = expectedPoolFiles[i]
        if (!pf) return false
        const idsDigest = s.idsDigest
        vmShardByKey.set(`${v.pool}:${String(s.file)}`, {idsDigest: String(idsDigest)})
        return s.file === pf.file && s.sha256 === pf.sha256 && Number(s.shardIndex) === i && typeof idsDigest === 'string'
      })
      if (!sameOrder || vm.id !== v.pinId) {
        pinManifestsOk = false
        mismatches.push('view-manifest-shards-mismatch:' + v.file)
      }
    } catch {
      pinManifestsOk = false
      mismatches.push('view-manifest-parse:' + v.file)
    }
  }

  for (const pf of spec.files) {
    const p = join(dir, pf.file)
    if (!insideDir(p, dir) || !existsSync(p)) {
      shaOk = false
      idsPerFileOk = false
      mismatches.push('shard-missing:' + pf.file)
      continue
    }
    const bytes = readFileSync(p)
    if (nodeSha(bytes) !== pf.sha256) {
      shaOk = false
      mismatches.push('shard-sha:' + pf.file)
    }
    try {
      const lines = bytes.toString('utf8').split('\n').filter(l => l.trim().length > 0)
      const parsedRows = lines.map(l => assertRecord(parseManifestJSON(l), 'row'))
      rows += parsedRows.length
      if (pf.role === 'FIT') fitRows += parsedRows.length
      const ids = parsedRows.map(r => String(r.id))
      allIds.push(...ids)
      const actualIdsDigest = computeIdsDigest(ids)
      const vmShard = vmShardByKey.get(`${pf.pool}:${pf.file}`)
      const digestMatchesAnchors = Boolean(vmShard) && actualIdsDigest === pf.idsDigest && actualIdsDigest === vmShard!.idsDigest
      const expectedIdsForShard = spec.expectedIdsByFile ? spec.expectedIdsByFile[pf.file] : null
      const idsArrayMatch = spec.expectedIdsByFile
        ? (Array.isArray(expectedIdsForShard) && idsMatchByDigest(ids, expectedIdsForShard))
        : true
      if (parsedRows.length !== pf.expectedRows || !digestMatchesAnchors || !idsArrayMatch) {
        idsPerFileOk = false
        mismatches.push('shard-ids-or-count:' + pf.file)
      }
    } catch {
      idsPerFileOk = false
      mismatches.push('shard-parse:' + pf.file)
    }
  }

  const globalIdsDigest = computeIdsDigest(allIds)
  const idsOk = idsPerFileOk && HEX64.test(spec.expectedIdsDigest) && HEX64.test(spec.pythonIdsDigest)
    && globalIdsDigest === spec.expectedIdsDigest && globalIdsDigest === spec.pythonIdsDigest
  if (!idsOk && idsPerFileOk) mismatches.push('ts-global-ids-digest-mismatch')

  return {
    verified: Boolean(shaOk && idsOk && pinManifestsOk && indexOk),
    sha256Verified: shaOk,
    idsVerified: idsOk,
    pinManifestsVerified: pinManifestsOk,
    publishedIndexVerified: indexOk,
    rows,
    fitRows,
    globalIdsDigest,
    mismatches,
  }
}

export async function verifyPublishedIntake(result: R11IntakeResult): Promise<VerifyPublishedReport> {
  if (!result.publicationDir || !result.publishedIndex || !result.readback.published) {
    return {trainingAuthorized: false, verified: false, sha256Verified: false, idsVerified: false, pinManifestsVerified: false, publishedIndexVerified: false, rows: 0, fitRows: 0, mismatches: ['NOT_PUBLISHED']}
  }
  const v = verifyBundleAt(result.publicationDir, {
    files: result.publishedFiles,
    views: result.publishedViews.map(x => ({pool: x.pool, pinId: x.pinId, file: x.file, sha256: x.sha256})),
    index: {file: result.publishedIndex.file, sha256: result.publishedIndex.sha256},
    expectedIdsDigest: result.readback.expectedIdsDigest,
    pythonIdsDigest: result.readback.pythonIdsDigest,
    expectedIdsByFile: null,
  })
  const pinIdsMatch = result.artifactPins.every(pin => result.publishedViews.some(pv => pv.pinId === pin.id && pv.sha256 === pin.sha))
  const lockOk = Boolean(result.sourceLock && parseSourceLock(result.sourceLock).ok)
  if (!pinIdsMatch) v.mismatches.push('pin-manifest-binding-mismatch')
  if (!lockOk) v.mismatches.push('source-lock-invalid')
  const verified = Boolean(v.verified && pinIdsMatch && lockOk)
  return {
    trainingAuthorized: Boolean(result.trainingAuthorized && verified),
    verified,
    sha256Verified: v.sha256Verified,
    idsVerified: v.idsVerified,
    pinManifestsVerified: v.pinManifestsVerified && pinIdsMatch,
    publishedIndexVerified: v.publishedIndexVerified,
    rows: v.rows,
    fitRows: v.fitRows,
    mismatches: v.mismatches,
  }
}

function sanitizePythonErrorText(text: string, baseDir: string): string {
  let s = String(text).replace(/File\s+"[^"]*"/g, 'File "<redacted>"')
  const normBase = baseDir.replace(/\\/g, '/').replace(/\/+$/, '')
  if (normBase) {
    s = s.split(baseDir).join('<baseDir>').split(normBase).join('<baseDir>')
  }
  s = s.replace(/[A-Za-z]:[\\/][^\s"')]+/g, '<redacted-path>')
  s = s.replace(/(?:\/home|\/Users|\/tmp)\/[^\s"')]+/g, '<redacted-path>')
  return s.replace(/\s+/g, ' ').trim().slice(-800) || 'python intake error (details redacted)'
}

function runPythonCore(manifest: IntakeManifest, baseDir: string, stageDir: string | undefined, allowPublish: boolean, pythonExecutable?: string): CoreResult {
  const py = pythonExecutable ?? process.env.PYTHON ?? (process.platform === 'win32' ? 'python' : 'python3')
  const env: Record<string, string> = {PYTHONIOENCODING: 'utf-8', PYTHONDONTWRITEBYTECODE: '1', HF_HUB_OFFLINE: '1', TRANSFORMERS_OFFLINE: '1'}
  if (process.env.PATH) env.PATH = process.env.PATH
  if (process.env.SystemRoot) env.SystemRoot = process.env.SystemRoot
  if (process.env.HOME) env.HOME = process.env.HOME
  if (process.env.LANG) env.LANG = process.env.LANG

  const payload = JSON.stringify({action: 'intake', manifest, baseDir, outputDir: stageDir ?? null, allowPublish})
  const run = spawnSync(py, ['-I', '-B', CLI_PATH], {
    input: payload, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024, timeout: 300000, env,
  })
  if (run.error || run.status !== 0) {
    const clean = sanitizePythonErrorText(run.stderr || run.error?.message || 'unknown', baseDir)
    throw new Error(`R11 intake loader failed (exit=${run.status}): ${clean}`)
  }
  return parseManifestJSON(run.stdout) as CoreResult
}

function ledgerKeyFor(row: CoreResult['trainingRows'][number]): {key: string, rowDigest: string} {
  const rowDigest = nodeSha(row.source + '\n' + row.target)
  const key = contractSha256({
    type: 'R11.IntakeRow',
    value: {role: row.role, direction: row.direction, id: row.id, group: row.group, line: row.sourceLine, rowDigest},
  })
  return {key, rowDigest}
}

export async function importR11Intake(manifestInput: string | IntakeManifest | Record<string, unknown>, options: ImportR11IntakeOptions = {}): Promise<R11IntakeResult> {
  let manifest: IntakeManifest
  let baseDir: string
  if (typeof manifestInput === 'string') {
    const manifestPath = resolve(manifestInput)
    manifest = parseIntakeManifest(readFileSync(manifestPath, 'utf8'))
    baseDir = options.baseDir ? resolve(options.baseDir) : dirname(manifestPath)
  } else {
    manifest = parseIntakeManifest(manifestInput as Record<string, unknown>)
    baseDir = options.baseDir ? resolve(options.baseDir) : process.cwd()
  }
  const outputDir = options.outputDir ? resolve(options.outputDir) : undefined
  const stateFile: string | undefined = options.stateFile === false
    ? undefined
    : (typeof options.stateFile === 'string'
        ? resolve(options.stateFile)
        // Default mutable ledger lives OUTSIDE the immutable publication outputDir (scoped per resolved outputDir path).
        : (outputDir ? join(dirname(outputDir), '.r11-intake-ledger', nodeSha(resolve(outputDir)).slice(0, 32) + '.json') : undefined))

  // Default persistent ledger: merge on-disk stateFile (if any) with optional caller ledger.
  const mergedEntries = new Map<string, LedgerEntry>()
  if (stateFile && existsSync(stateFile)) {
    const saved = JSON.parse(readFileSync(stateFile, 'utf8')) as {entries?: LedgerEntry[]}
    for (const e of Array.isArray(saved.entries) ? saved.entries : []) {
      if (e && typeof e.key === 'string') mergedEntries.set(e.key, e)
    }
  }
  if (options.ledger) {
    for (const e of options.ledger.list()) mergedEntries.set(e.key, e)
  }
  // Union-sync caller in-memory ledger so options.ledger.size and mergedEntries.size never diverge.
  if (options.ledger) {
    const ml = options.ledger as MutableLedger
    for (const [k, e] of mergedEntries) {
      if (!ml._entries.has(k)) ml._entries.set(k, e)
    }
  }

  const stageDir = outputDir ? mkdtempSync(join(tmpdir(), 'r11-b01-stage-')) : undefined
  const createdPaths: string[] = []
  try {
    const core = runPythonCore(manifest, baseDir, stageDir, Boolean(outputDir), options.pythonExecutable)

    const stageCheck = stageDir && core.publishedIndex
      ? verifyBundleAt(stageDir, {
          files: core.publishedFiles,
          views: core.publishedViews,
          index: {file: core.publishedIndex.file, sha256: core.publishedIndex.sha256},
          expectedIdsDigest: core.readback.expectedIdsDigest,
          pythonIdsDigest: core.readback.pythonIdsDigest,
          expectedIdsByFile: Object.fromEntries(core.publishedFiles.map(pf => [pf.file, pf.expectedIds ?? []])),
        })
      : null

    let trainingAuthorized = false
    let trainingRows: R11IntakeResult['trainingRows'] = []
    let artifactPins: ArtifactPin[] = []
    let sourceLock: SourceLock | null = null
    let publishedFiles: PublishedFileEntry[] = []
    let publishedViews: PublishedViewEntry[] = []
    let publishedIndex: PublishedIndexEntry | null = null
    let publicationDir: string | null = null
    let addedRows = 0
    const gateErrors: string[] = []
    const mismatches = [...core.readback.mismatches]

    let finalCheck: ReturnType<typeof verifyBundleAt> | null = null

    if (!outputDir || !stageDir) {
      gateErrors.push('OUTPUT_DIR_REQUIRED')
    }
    if (core.freezeBlocked) gateErrors.push('CROSS_POOL_OR_ISOLATION_BLOCKED')
    if (core.eligibleTraining && (!stageCheck || !stageCheck.verified)) {
      gateErrors.push('STAGE_READBACK_VERIFICATION_FAILED')
      if (stageCheck) mismatches.push(...stageCheck.mismatches)
    }

    if (outputDir && stageDir && core.eligibleTraining && stageCheck?.verified && core.trainingRows.length > 0) {
      mkdirSync(outputDir, {recursive: true})
      const namesToCommit = [
        ...core.publishedFiles.map(f => f.file),
        ...core.publishedViews.map(v => v.file),
        core.publishedIndex!.file,
      ]
      let commitConflict = false
      for (const name of namesToCommit) {
        const srcBytes = readFileSync(join(stageDir, name))
        const dest = join(outputDir, name)
        if (existsSync(dest)) {
          if (!readFileSync(dest).equals(srcBytes)) {
            commitConflict = true
            gateErrors.push('IMMUTABLE_PUBLISH_CONFLICT:' + name)
            break
          }
        } else {
          writeFileSync(dest, srcBytes, {flag: 'wx'})
          createdPaths.push(dest)
        }
      }

      if (!commitConflict) {
        finalCheck = verifyBundleAt(outputDir, {
          files: core.publishedFiles,
          views: core.publishedViews,
          index: {file: core.publishedIndex!.file, sha256: core.publishedIndex!.sha256},
          expectedIdsDigest: core.readback.expectedIdsDigest,
          pythonIdsDigest: core.readback.pythonIdsDigest,
          expectedIdsByFile: Object.fromEntries(core.publishedFiles.map(pf => [pf.file, pf.expectedIds ?? []])),
        })
        const candidatePins: ArtifactPin[] = core.viewPinCandidates.map(c => ({
          project: manifest.project, version: manifest.version, id: c.id, kind: 'dataset-view',
          sha: c.sha, schema: 'tally.r11.view/v1', role: c.role, purpose: c.purpose, reviewDigest: c.reviewDigest,
        }))
        const dirs = [...new Set(core.trainingRows.map(r => r.direction))].sort()
        const candidateLock = createSourceLock({
          schemaVersion: 1,
          project: manifest.project,
          version: manifest.version,
          artifacts: candidatePins,
          licenseScope: manifest.licenseScope && nonEmptyString(manifest.licenseScope) ? manifest.licenseScope : 'local-admission-scope',
          reviewDigest: contractSha256({type: 'R11.IntakeReviewSet', digests: candidatePins.map(p => p.reviewDigest).sort()}),
          purposes: [...new Set(candidatePins.map(p => p.purpose))].sort(),
          roles: [...new Set(candidatePins.map(p => p.role))].sort(),
          directions: dirs,
          familyDigest: core.lockedView.familyDigest,
          orderingVersion: 'r11-source-order-v1',
          filteringVersion: 'r11-filter-v1',
          loaderVersion: core.loaderVersion,
          denominators: core.lockedView.denominators,
        })
        if (finalCheck.verified && core.readback.pythonVerified && parseSourceLock(candidateLock).ok) {
          trainingAuthorized = true
          trainingRows = core.trainingRows
          artifactPins = candidatePins
          sourceLock = candidateLock
          publishedFiles = core.publishedFiles.map(pf => ({pool: pf.pool, role: pf.role, purpose: pf.purpose, shardIndex: pf.shardIndex, shardCount: pf.shardCount, file: pf.file, path: join(outputDir, pf.file), sha256: pf.sha256, rows: pf.rows, expectedRows: pf.expectedRows, idsDigest: pf.idsDigest, shaVerified: pf.shaVerified ?? false}))
          publishedViews = core.publishedViews.map(v => ({...v, path: join(outputDir, v.file)}))
          publishedIndex = {...core.publishedIndex!, path: join(outputDir, core.publishedIndex!.file)}
          publicationDir = outputDir

          const newEntries: LedgerEntry[] = []
          for (const row of trainingRows) {
            const {key, rowDigest} = ledgerKeyFor(row)
            if (!mergedEntries.has(key)) {
              const entry: LedgerEntry = {key, id: row.id, pool: row.sourcePool, direction: row.direction, rowDigest}
              mergedEntries.set(key, entry)
              newEntries.push(entry)
              addedRows++
            }
          }
          // Sync caller in-memory ledger too (without wiping prior keys).
          if (options.ledger) {
            const ml = options.ledger as MutableLedger
            for (const e of newEntries) ml._entries.set(e.key, e)
          }
          if (stateFile && (addedRows > 0 || !existsSync(stateFile))) {
            mkdirSync(dirname(stateFile), {recursive: true})
            const allSaved = [...mergedEntries.values()]
            const tmpFile = stateFile + '.tmp-' + process.pid
            writeFileSync(tmpFile, JSON.stringify({schema: 'tally-r11-intake-ledger/v1', entries: allSaved}), 'utf8')
            renameSync(tmpFile, stateFile)
          }
        } else {
          mismatches.push(...(finalCheck.mismatches || []), 'FINAL_PUBLISH_VERIFICATION_FAILED')
        }
      }
    }

    if (!trainingAuthorized) {
      addedRows = 0
      // Roll back every file this call created in outputDir -> nothing published on failure.
      for (const p of [...createdPaths].reverse()) {
        try { unlinkSync(p) } catch { /* already absent */ }
      }
      trainingRows = []
      artifactPins = []
      sourceLock = null
      publishedFiles = []
      publishedViews = []
      publishedIndex = null
      publicationDir = null
      if (mismatches.length === 0 && gateErrors.length === 0) gateErrors.push('INTAKE_NOT_AUTHORIZED')
      if (!core.eligibleTraining && mismatches.length === 0) mismatches.push(...(stageCheck?.mismatches ?? []))
    }

    const eq = (name: string, left: number | string, right: number | string) => ({name, left, right, equal: left === right})
    const equivalence = trainingAuthorized && finalCheck
      ? [
          eq('raw-denominator-reconciliation', Object.values(core.counts.byPool).reduce((s, p) => s + p.raw, 0), core.counts.raw),
          eq('directed-mapping-cardinality', core.sourceMapping.length, core.counts.directed),
          eq('published-expected-rows', publishedFiles.reduce((s, f) => s + f.expectedRows, 0), core.readback.expectedLoadedRows),
          eq('python-ts-readback-rows', core.readback.pythonRows, finalCheck.rows),
          eq('python-ts-readback-id-set', core.readback.pythonIdsDigest, finalCheck.globalIdsDigest),
          eq('source-mapping-inverse-roundtrip', core.roundTrip.matched, core.roundTrip.checked),
          eq('training-projection-boundary', trainingRows.length, finalCheck.fitRows),
        ]
      : [
          eq('unpublished-training-rows-zero', trainingRows.length, 0),
          eq('unpublished-artifact-pins-zero', artifactPins.length, 0),
          eq('unpublished-files-zero', publishedFiles.length, 0),
        ]

    const terminologyPins = core.terminologyPins.map(p => ({...p}))
    const ledgerSize = mergedEntries.size

    return {
      schema: INTAKE_RESULT_SCHEMA,
      status: trainingAuthorized ? core.status : (core.freezeBlocked ? 'BLOCKED' : core.status),
      freezeBlocked: core.freezeBlocked,
      trainingAuthorized,
      blockers: core.blockers,
      gateErrors,
      trainingRows,
      denominators: core.denominators,
      counts: core.counts,
      filterReasons: core.filterReasons,
      findings: core.findings,
      admission_problems: core.admission_problems,
      fit_rows: core.fit_rows,
      artifactPins,
      terminologyPins,
      terminology: core.terminology,
      sourceLock,
      sourceMapping: core.sourceMapping,
      loaderChecks: core.loaderChecks,
      publishedFiles,
      publishedViews,
      publishedIndex,
      publicationDir,
      readback: trainingAuthorized && finalCheck
        ? {
            published: true, verified: true, sha256Verified: finalCheck.sha256Verified, idsVerified: finalCheck.idsVerified,
            pinManifestsVerified: finalCheck.pinManifestsVerified, publishedIndexVerified: finalCheck.publishedIndexVerified,
            sourceLockVerified: parseSourceLock(sourceLock!).ok, rows: finalCheck.rows, fitRows: finalCheck.fitRows,
            expectedIdsDigest: core.readback.expectedIdsDigest, pythonIdsDigest: core.readback.pythonIdsDigest, mismatches: [],
          }
        : {
            published: false, verified: false, sha256Verified: false, idsVerified: false, pinManifestsVerified: false,
            publishedIndexVerified: false, sourceLockVerified: false, rows: 0, fitRows: 0,
            expectedIdsDigest: core.readback.expectedIdsDigest || '', pythonIdsDigest: core.readback.pythonIdsDigest || '',
            mismatches,
          },
      equivalence,
      sealed: core.sealed,
      addedRows,
      ledgerSize,
      privateDataIncluded: false,
    }
  } finally {
    if (stageDir) rmSync(stageDir, {recursive: true, force: true})
  }
}

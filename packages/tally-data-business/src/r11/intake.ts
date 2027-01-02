// R11-B01 read-only intake orchestration, ArtifactPin/SourceLock projection and idempotent ledger.
// Pure DTO logic + isolated Python loader invocation; no corpus acquisition, no training, no sealed body access.
import {spawnSync} from 'node:child_process'
import {createHash} from 'node:crypto'
import {existsSync, mkdirSync, readFileSync, renameSync, writeFileSync} from 'node:fs'
import {dirname, isAbsolute, join, relative, resolve} from 'node:path'
import {fileURLToPath} from 'node:url'
import {canonical, parseManifestJSON} from '../../../tally-contracts/src/extensions.ts'
import type {ArtifactPin} from '../../../tally-contracts/src/extensions.ts'
import {createSourceLock, parseSourceLock, sha256 as contractSha256} from '../../../tally-contracts/src/r11/index.ts'
import type {SourceLock} from '../../../tally-contracts/src/r11/index.ts'

export const INTAKE_MANIFEST_SCHEMA = 'tally-r11-intake-v1' as const
export const INTAKE_RESULT_SCHEMA = 'tally-r11-intake-result-v1' as const

const POOL_ROLES = new Set(['FIT', 'DEV', 'DEV_SELECTION', 'RETENTION', 'SEALED_TEST', 'INDEPENDENT_EVAL'])
const SOURCE_KINDS = new Set(['mm-dict', 'trilingual-view', 'finetune-project'])
const CLI_PATH = fileURLToPath(new URL('../../../../apps/tally-host/src/specialization/r11/intake/cli.py', import.meta.url))
const HEX64 = /^[a-f0-9]{64}$/

export type IntakePoolSpec = {
  name: string
  role: string
  purpose?: string
  kind?: string
  file?: string
  dir?: string
  sha256?: string
  declaredRows?: number
  families?: string[]
  reviewFile?: string | null
  review?: Record<string, unknown>
  reviewSha256?: string
  rowReviewRequired?: boolean
  directions?: string[]
  maxResponseChars?: number
  maxResponseTokens?: number
  admitted?: boolean
  admissionStatus?: string
  admissionFile?: string
  terminologyOnly?: boolean
  disableExpansion?: boolean
  mapping?: Record<string, string>
}

export type IntakeSourceSpec = {
  id: string
  kind: string
  admitted?: boolean
  admissionStatus?: string
  admissionId?: string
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

export type IntakeBlocker = {code: string, count: number, locators: Array<Record<string, unknown>>}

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

function nonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0 && !/[\x00-\x1f\x7f]/.test(value)
}

function assertRecord(value: unknown, label: string): Record<string, unknown> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) throw new Error(`${label}: expected object`)
  return value as Record<string, unknown>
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
      if (typeof pool.role !== 'string' || !POOL_ROLES.has(pool.role)) throw new Error('invalid pool role: ' + String(pool.role))
      const sealed = pool.role === 'SEALED_TEST' || pool.role === 'INDEPENDENT_EVAL'
      if (!sealed && typeof pool.file !== 'string' && typeof pool.dir !== 'string') {
        throw new Error(`pool ${pool.name} requires file or dir`)
      }
      if (pool.sha256 !== undefined && (typeof pool.sha256 !== 'string' || !HEX64.test(pool.sha256))) {
        throw new Error(`pool ${pool.name} sha256 must be 64 lowercase hex`)
      }
    }
  }
  return parsed as unknown as IntakeManifest
}

type CorePublishedFile = {
  pool: string
  role: string
  purpose: string
  file: string | null
  path: string | null
  sha256: string
  rows: number
  expectedRows: number
  shaVerified: boolean
  idsDigest: string
}

type CoreResult = {
  loaderVersion: string
  freezeBlocked: boolean
  trainingAuthorized: boolean
  status: string
  blockers: IntakeBlocker[]
  filterReasons: Record<string, number>
  conflictReasons: Record<string, number>
  findings: IntakeFinding[]
  trainingRows: Array<Record<string, unknown> & {id: string, direction: string, group: string, source: string, target: string, role: string, sourcePool: string, sourceLine: number}>
  denominators: {raw: number, families: number, directed: number}
  familiesDigest: string
  counts: {
    raw: number, families: number, directed: number, loaded: number, filtered: number, training: number, conflicted: number,
    reasons: Record<string, number>,
    byPool: Record<string, {raw: number, families: number, loaded: number, filtered: number, admitted: boolean, reviewOk: boolean}>,
    byDirection: Record<string, {raw: number, loaded: number, filtered: number}>,
  }
  sealed: {declaredPools: number, declaredRows: number, filesOpened: number, bytesRead: number, rowsInTraining: number}
  sealedPinCandidates: Array<Omit<ArtifactPin, never> & {pool?: string}>
  viewPinCandidates: Array<{pool: string, role: string, purpose: string, sha: string, reviewDigest: string, id: string, rows: number}>
  terminologyPins: ArtifactPin[]
  terminology: Record<string, unknown>
  sourceMapping: Array<Record<string, unknown>>
  roundTrip: {checked: number, matched: number, perDirection: Record<string, {checked: number, matched: number}>}
  loaderChecks: Record<string, unknown>
  publishedFiles: CorePublishedFile[]
  readback: {pythonVerified: boolean, pythonRows: number, pythonFitRows: number, expectedLoadedRows: number, pythonIdsDigest: string, mismatches: string[]}
}

export type ImportR11IntakeOptions = {
  baseDir?: string
  outputDir?: string
  ledger?: IntakeLedger
  stateFile?: string
  pythonExecutable?: string
}

export type R11IntakeResult = {
  schema: typeof INTAKE_RESULT_SCHEMA
  status: string
  freezeBlocked: boolean
  trainingAuthorized: boolean
  blockers: IntakeBlocker[]
  trainingRows: CoreResult['trainingRows']
  denominators: {raw: number, families: number, directed: number}
  counts: CoreResult['counts']
  filterReasons: Record<string, number>
  findings: IntakeFinding[]
  artifactPins: ArtifactPin[]
  terminologyPins: ArtifactPin[]
  terminology: Record<string, unknown>
  sourceLock: SourceLock | null
  sourceMapping: Array<Record<string, unknown>>
  loaderChecks: Record<string, unknown> & {perDirection: Record<string, {checked: number, accepted: number, filtered: number}>}
  readback: {verified: boolean, rows: number, fitRows: number, sha256Verified: boolean, sourceLockVerified: boolean, mismatches: string[]}
  equivalence: Array<{name: string, left: number | string, right: number | string, equal: boolean}>
  sealed: CoreResult['sealed']
  addedRows: number
  ledgerSize: number
  privateDataIncluded: false
}

const nodeSha = (data: string | Buffer): string => createHash('sha256').update(data).digest('hex')
const idsHash = (ids: string[]): string => nodeSha([...ids].sort((a, b) => a < b ? -1 : a > b ? 1 : 0).join('\n'))

function insideDir(child: string, parent: string): boolean {
  const rel = relative(resolve(parent), resolve(child))
  return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel))
}

function loadStateFile(file: string): IntakeLedger {
  if (!existsSync(file)) return createIntakeLedger()
  const parsed = JSON.parse(readFileSync(file, 'utf8')) as {entries?: LedgerEntry[]}
  return createIntakeLedger(Array.isArray(parsed.entries) ? parsed.entries : [])
}

function saveStateFile(file: string, ledger: IntakeLedger): void {
  mkdirSync(dirname(file), {recursive: true})
  const tmp = file + '.tmp-' + process.pid
  writeFileSync(tmp, JSON.stringify({schema: 'tally-r11-intake-ledger/v1', entries: ledger.list()}), 'utf8')
  renameSync(tmp, file)
}

function runPythonCore(manifest: IntakeManifest, baseDir: string, outputDir: string | undefined, pythonExecutable?: string): CoreResult {
  const py = pythonExecutable ?? process.env.PYTHON ?? (process.platform === 'win32' ? 'python' : 'python3')
  const env: Record<string, string> = {PYTHONIOENCODING: 'utf-8', PYTHONDONTWRITEBYTECODE: '1', HF_HUB_OFFLINE: '1', TRANSFORMERS_OFFLINE: '1'}
  if (process.env.PATH) env.PATH = process.env.PATH
  if (process.env.SystemRoot) env.SystemRoot = process.env.SystemRoot
  if (process.env.HOME) env.HOME = process.env.HOME
  if (process.env.LANG) env.LANG = process.env.LANG

  const payload = JSON.stringify({action: 'intake', manifest, baseDir, outputDir: outputDir ?? null})
  const run = spawnSync(py, ['-I', '-B', CLI_PATH], {
    input: payload, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024, timeout: 180000, env,
  })
  if (run.error || run.status !== 0) {
    const detail = (run.stderr || run.error?.message || 'unknown').slice(0, 1500)
    throw new Error(`R11 intake loader failed (exit=${run.status}): ${detail}`)
  }
  const parsed = parseManifestJSON(run.stdout) as CoreResult
  if (!parsed || typeof parsed !== 'object' || !Array.isArray(parsed.findings)) {
    throw new Error('R11 intake loader returned invalid JSON result')
  }
  return parsed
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

  const core = runPythonCore(manifest, baseDir, outputDir, options.pythonExecutable)

  // ArtifactPin projection per purpose: training/eval views (SourceLock-compatible) vs terminology-only dictionary pins.
  const viewPins: ArtifactPin[] = core.viewPinCandidates.map(c => ({
    project: manifest.project, version: manifest.version, id: c.id, kind: 'dataset-view',
    sha: c.sha, schema: 'tally.r11.view/v1', role: c.role, purpose: c.purpose, reviewDigest: c.reviewDigest,
  }))
  const sealedPins: ArtifactPin[] = core.sealedPinCandidates.map(c => ({
    project: manifest.project, version: manifest.version, id: c.id, kind: c.kind,
    sha: c.sha, schema: c.schema, role: c.role, purpose: c.purpose, reviewDigest: c.reviewDigest,
  }))
  const artifactPins: ArtifactPin[] = [...viewPins, ...sealedPins]
  const terminologyPins: ArtifactPin[] = core.terminologyPins.map(p => ({...p}))

  let sourceLock: SourceLock | null = null
  if (core.trainingAuthorized && artifactPins.length > 0) {
    const directions = [...new Set(core.trainingRows.map(r => r.direction))].sort()
    const lock = createSourceLock({
      schemaVersion: 1,
      project: manifest.project,
      version: manifest.version,
      artifacts: artifactPins,
      licenseScope: manifest.licenseScope && nonEmptyString(manifest.licenseScope) ? manifest.licenseScope : 'local-admission-scope',
      reviewDigest: contractSha256({type: 'R11.IntakeReviewSet', digests: artifactPins.map(p => p.reviewDigest).sort()}),
      purposes: [...new Set(artifactPins.map(p => p.purpose))].sort(),
      roles: [...new Set(artifactPins.map(p => p.role))].sort(),
      directions,
      familyDigest: core.familiesDigest,
      orderingVersion: 'r11-source-order-v1',
      filteringVersion: 'r11-filter-v1',
      loaderVersion: core.loaderVersion,
      denominators: core.denominators,
    })
    if (!parseSourceLock(lock).ok) throw new Error('internal error: generated SourceLock failed A01 parseSourceLock')
    sourceLock = lock
  }

  // TS independent readback of published files from outputDir (never trusts Python summary alone).
  const mismatches: string[] = [...core.readback.mismatches]
  let tsRows = 0
  let tsFitRows = 0
  let shaAllOk = true
  const tsAllIds: string[] = []
  if (outputDir) {
    for (const pf of core.publishedFiles) {
      if (!pf.path || !insideDir(pf.path, outputDir)) {
        mismatches.push('published-path-outside-outputDir:' + pf.pool)
        shaAllOk = false
        continue
      }
      try {
        const bytes = readFileSync(pf.path)
        const sha = nodeSha(bytes)
        if (sha !== pf.sha256) {
          shaAllOk = false
          mismatches.push('ts-sha:' + pf.pool)
        }
        const lines = bytes.toString('utf8').split('\n').filter(l => l.trim().length > 0)
        const parsedRows = lines.map(l => assertRecord(parseManifestJSON(l), 'published row'))
        tsRows += parsedRows.length
        if (pf.role === 'FIT') tsFitRows += parsedRows.length
        for (const row of parsedRows) tsAllIds.push(String(row.id))
        if (parsedRows.length !== pf.expectedRows || idsHash(parsedRows.map(r => String(r.id))) !== pf.idsDigest) {
          mismatches.push('ts-rows-or-ids:' + pf.pool)
        }
      } catch (error) {
        shaAllOk = false
        mismatches.push('ts-read:' + pf.pool + ':' + (error instanceof Error ? error.message.slice(0, 80) : 'error'))
      }
    }
  } else {
    // Without an outputDir no published files exist; Python in-memory verification still applies.
    tsRows = core.readback.pythonRows
    tsFitRows = core.readback.pythonFitRows
  }
  const tsIdsDigest = idsHash(tsAllIds)
  if (outputDir && core.publishedFiles.length > 0 && tsIdsDigest !== core.readback.pythonIdsDigest) {
    mismatches.push('python-ts-id-set-digest')
  }

  const readback = {
    verified: Boolean(core.readback.pythonVerified && shaAllOk && mismatches.length === 0),
    rows: tsRows,
    fitRows: tsFitRows,
    sha256Verified: shaAllOk,
    sourceLockVerified: sourceLock ? parseSourceLock(sourceLock).ok : true,
    mismatches,
  }

  const eq = (name: string, left: number | string, right: number | string) => ({name, left, right, equal: left === right})
  const byPoolRawSum = Object.values(core.counts.byPool).reduce((sum, p) => sum + p.raw, 0)
  const equivalence = [
    eq('raw-denominator-reconciliation', byPoolRawSum, core.counts.raw),
    eq('directed-mapping-cardinality', core.sourceMapping.length, core.counts.directed),
    eq('published-expected-rows', core.publishedFiles.reduce((s, f) => s + f.expectedRows, 0), core.readback.expectedLoadedRows),
    eq('python-ts-readback-rows', core.readback.pythonRows, tsRows),
    eq('python-ts-readback-id-set', core.readback.pythonIdsDigest, tsIdsDigest),
    eq('source-mapping-inverse-roundtrip', core.roundTrip.matched, core.roundTrip.checked),
    eq('training-projection-boundary', core.trainingAuthorized ? tsFitRows : 0, core.trainingRows.length),
  ]

  // Idempotent ledger (only authorized FIT training rows are ledgered).
  let ledger = options.ledger
  let ownsStateFile = false
  if (!ledger) {
    ledger = options.stateFile ? loadStateFile(options.stateFile) : createIntakeLedger()
    ownsStateFile = Boolean(options.stateFile)
  }
  const mutable = ledger as MutableLedger
  let addedRows = 0
  for (const row of core.trainingRows) {
    const rowDigest = nodeSha(row.source + '\n' + row.target)
    const key = contractSha256({
      type: 'R11.IntakeRow',
      value: {role: row.role, direction: row.direction, id: row.id, group: row.group, line: row.sourceLine, rowDigest},
    })
    if (!mutable._entries.has(key)) {
      mutable._entries.set(key, {key, id: row.id, pool: row.sourcePool, direction: row.direction, rowDigest})
      addedRows++
    }
  }
  if (ownsStateFile && options.stateFile) saveStateFile(options.stateFile, ledger)

  return {
    schema: INTAKE_RESULT_SCHEMA,
    status: core.status,
    freezeBlocked: core.freezeBlocked,
    trainingAuthorized: sourceLock !== null && core.trainingAuthorized,
    blockers: core.blockers,
    trainingRows: core.trainingRows,
    denominators: {raw: core.denominators.raw, families: core.denominators.families, directed: core.denominators.directed},
    counts: core.counts,
    filterReasons: core.filterReasons,
    findings: core.findings,
    artifactPins,
    terminologyPins,
    terminology: core.terminology,
    sourceLock,
    sourceMapping: core.sourceMapping,
    loaderChecks: core.loaderChecks as R11IntakeResult['loaderChecks'],
    readback,
    equivalence,
    sealed: core.sealed,
    addedRows,
    ledgerSize: ledger.size,
    privateDataIncluded: false,
  }
}

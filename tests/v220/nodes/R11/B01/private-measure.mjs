import test from 'node:test'
import assert from 'node:assert/strict'
import {existsSync, readFileSync, writeFileSync} from 'node:fs'
import {dirname, join, resolve} from 'node:path'
import {parseSourceLock} from '../../../../../packages/tally-contracts/src/r11/index.ts'
import {createIntakeLedger, importR11Intake} from '../../../../../packages/tally-data-business/src/r11/index.ts'

// Private real-project / private-manifest measurement is deliberately kept in a separate non-glob file
// (private-measure.mjs, not *.test.mjs) so the default CI glob only runs deterministic fixtures with zero skips.
// Explicit run:
//   TALLY_R11_PRIVATE_MANIFEST=<abs path> node --experimental-strip-types --test tests/v220/nodes/R11/B01/private-measure.mjs
// If TALLY_R11_PRIVATE_MANIFEST is missing this suite FAILS with ENV_BLOCKED (never skips and never claims PASS).
test('private measured intake (read-only real project + admitted pools + sealed non-read) is separate from fixtures', async () => {
  const manifestPath = process.env.TALLY_R11_PRIVATE_MANIFEST
  if (!manifestPath) {
    throw new Error('ENV_BLOCKED: TALLY_R11_PRIVATE_MANIFEST is required for private measurement; refusing to report PASS without execution')
  }
  assert.ok(existsSync(manifestPath), 'private manifest file must exist')
  const rawText = readFileSync(manifestPath, 'utf8')
  const manifest = JSON.parse(rawText)
  const baseDir = process.env.TALLY_R11_PRIVATE_BASE_DIR || dirname(resolve(manifestPath))
  const outDir = process.env.TALLY_R11_PRIVATE_OUT_DIR || join(dirname(resolve(manifestPath)), 'published-out')
  const ledger = createIntakeLedger()

  const first = await importR11Intake(manifest, {baseDir, outputDir: outDir, ledger})
  const second = await importR11Intake(manifest, {baseDir, outputDir: outDir, ledger})

  assert.equal(second.addedRows, 0, 're-import must add zero rows on private manifest')
  assert.equal(ledger.size, first.ledgerSize)
  assert.equal(second.ledgerSize, first.ledgerSize)
  assert.equal(first.sealed.filesOpened, 0)
  assert.equal(first.sealed.bytesRead, 0)
  assert.equal(second.sealed.filesOpened, 0)
  assert.ok(!first.trainingRows.some(r => r.role === 'SEALED_TEST'))
  assert.equal(first.counts.raw, Object.values(first.counts.byPool).reduce((n, p) => n + p.raw, 0))
  for (const p of Object.values(first.counts.byPool)) assert.equal(p.raw, p.loaded + p.filtered)
  assert.equal(first.readback.verified, true)
  if (first.sourceLock) assert.equal(parseSourceLock(first.sourceLock).ok, true)

  const receiptPath = process.env.TALLY_R11_PRIVATE_RECEIPT
  if (receiptPath) {
    // Sanitize: never emit absolute host paths or raw corpus text into the receipt.
    const sanitizeFinding = f => ({
      pool: f.pool, line: f.line, index: f.index, idDigest: f.id == null ? null : sha256Text(String(f.id)),
      groupDigest: f.group == null ? null : sha256Text(String(f.group)), direction: f.direction,
      kind: f.kind, reasons: f.reasons, loaderReasons: f.loaderReasons ?? [],
    })
    const receipt = {
      schema: 'tally-r11-private-measurement/v1',
      manifestSha256: sha256Text(rawText),
      logicalLocator: process.env.TALLY_R11_PRIVATE_LOCATOR || 'private-local-manifest',
      first: summarize(first, sanitizeFinding),
      reimport: {addedRows: second.addedRows, ledgerSize: second.ledgerSize, trainingRows: second.trainingRows.length, status: second.status},
    }
    writeFileSync(receiptPath, JSON.stringify(receipt, null, 2) + '\n', 'utf8')
  }
})

import {createHash} from 'node:crypto'
function sha256Text(s) {
  return createHash('sha256').update(s, 'utf8').digest('hex')
}

function summarize(r, mapFinding) {
  return {
    status: r.status,
    trainingAuthorized: r.trainingAuthorized,
    freezeBlocked: r.freezeBlocked,
    trainingRowsCount: r.trainingRows.length,
    trainingByDirection: r.trainingRows.reduce((acc, row) => ({...acc, [row.direction]: (acc[row.direction] ?? 0) + 1}), {}),
    denominators: r.denominators,
    counts: {
      raw: r.counts.raw, families: r.counts.families, directed: r.counts.directed,
      loaded: r.counts.loaded, filtered: r.counts.filtered, training: r.counts.training,
      byPool: r.counts.byPool, byDirection: r.counts.byDirection,
    },
    filterReasons: r.filterReasons,
    blockers: r.blockers.map(b => ({code: b.code, count: b.count})),
    artifactPins: r.artifactPins.map(p => ({id: p.id, kind: p.kind, role: p.role, purpose: p.purpose, sha: p.sha, reviewDigest: p.reviewDigest})),
    terminologyPins: r.terminologyPins.map(p => ({id: p.id, role: p.role, purpose: p.purpose, sha: p.sha})),
    terminology: r.terminology,
    sealed: r.sealed,
    readback: r.readback,
    equivalence: r.equivalence,
    loaderChecks: {perDirection: r.loaderChecks.perDirection, existingModules: r.loaderChecks.existingModules},
    sourceLock: r.sourceLock ? {lock: r.sourceLock.lock, denominators: r.sourceLock.denominators, directions: r.sourceLock.directions} : null,
    findingsCount: r.findings.length,
    findingsSummary: r.findings.slice(0, 120).map(mapFinding),
    sourceMappingCount: r.sourceMapping.length,
    addedRows: r.addedRows,
    ledgerSize: r.ledgerSize,
  }
}

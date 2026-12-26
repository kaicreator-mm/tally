import {readdirSync, lstatSync, readFileSync} from 'node:fs'
import {join} from 'node:path'
import {createHash} from 'node:crypto'

import {previewDataset} from '../../../../packages/tally-engineering-business/src/continuity/material-intake.ts'

// Read-only bounded sampler used ONLY when evaluateMtPruningGate explicitly approved a directory.
// Refuses symlinks and refuses to run in a directory that contains heldout/train/test subset
// subdirectories, so it structurally cannot touch reserved sets or training inputs.
// Writes nothing, never recurses, hashes every sampled file before and after to prove byte-identity.

const FORBIDDEN_SUBSET = /^(holdout|heldout|val|valid|validation|test|testing|train|training|保留|保留集|验证集|测试集|训练|训练集)$/i
const sha256 = b => createHash('sha256').update(b).digest('hex')

export function sampleApprovedMtPruningDirReadOnly(dir, options = {}) {
  const maxFiles = options.maxFiles ?? 10
  const maxFileBytes = options.maxFileBytes ?? 5 * 1024 * 1024
  const entriesBefore = readdirSync(dir).sort()
  const dirents = readdirSync(dir, {withFileTypes: true})

  for (const d of dirents) {
    const full = join(dir, d.name)
    const st = lstatSync(full)
    if (st.isSymbolicLink()) {
      throw Object.assign(new Error('Symlink/reparse entry refused in approved sample dir'), {code: 'MT_PRUNING_SYMLINK_REFUSED'})
    }
    if (st.isDirectory() && FORBIDDEN_SUBSET.test(d.name)) {
      throw Object.assign(new Error('Directory containing heldout/train/test subset dirs is not an approved clean sample dir'), {code: 'MT_PRUNING_FORBIDDEN_SUBSET_DIR_PRESENT'})
    }
  }

  const candidates = dirents
    .filter(d => d.isFile())
    .filter(d => /\.(csv|jsonl)$/i.test(d.name))
    .sort((a, b) => a.name.localeCompare(b.name))
    .slice(0, Math.max(1, maxFiles))

  const samples = []
  for (const d of candidates) {
    const full = join(dir, d.name)
    const st1 = lstatSync(full)
    if (!st1.isFile() || st1.size > maxFileBytes) continue
    const buf1 = readFileSync(full)
    const sha1 = sha256(buf1)
    const format = d.name.toLowerCase().endsWith('.jsonl') ? 'jsonl' : 'csv'
    const stats = previewDataset({format, text: buf1.toString('utf8')})
    const st2 = lstatSync(full)
    const sha2 = sha256(readFileSync(full))
    samples.push({
      fileName: d.name,
      format,
      bytes: st1.size,
      sha256Before: sha1,
      sha256After: sha2,
      unchanged: sha1 === sha2 && st1.size === st2.size,
      rowCount: stats.rowCount,
      validRowCount: stats.validRowCount,
      duplicateCount: stats.duplicateCount,
      parseErrorCount: stats.parseErrorCount,
      parseErrorLines: (stats.parseErrors || []).map(e => e.line).slice(0, 20),
      trainable: false,
      claimsFullValidation: false,
    })
  }

  const entriesAfter = readdirSync(dir).sort()
  return {
    readOnly: true,
    noRecursion: true,
    fileCount: samples.length,
    samples,
    allBytesUnchanged: samples.every(s => s.unchanged),
    dirEntriesUnchanged: JSON.stringify(entriesBefore) === JSON.stringify(entriesAfter),
    trainExecuted: false,
    writebackExecuted: false,
  }
}

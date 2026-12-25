import {inflateRawSync} from 'node:zlib'
import {createHash} from 'node:crypto'
import {testSuggestionsForPaths, _lineDiffStatsForHost} from './material-intake.ts'

// R8.2 T03 static ZIP inspection over central directory metadata + bounded in-memory reads only.
// Never extracts to disk, never follows symlinks, never executes scripts/hooks or installs dependencies.
// Distinguishes compressed size from uncompressed total size; unsafe or unexpandable archives fall
// back to attachment metadata per L2 ("不能安全展开时按附件处理").

export type ZipInspectOptions = {
  maxCompressedBytes?: number
  maxUncompressedBytes?: number
  maxEntries?: number
  maxEntryBytes?: number
  baselineFiles?: Record<string, string> | null
  baselineCommit?: string | null
}

type CentralEntry = {
  name: string
  flags: number
  method: number
  compressedSize: number
  uncompressedSize: number
  localOffset: number
  externalAttr: number
  isDir: boolean
}

const WINDOWS_RESERVED = new Set(['CON', 'PRN', 'AUX', 'NUL', 'COM1', 'COM2', 'COM3', 'COM4', 'COM5', 'COM6', 'COM7', 'COM8', 'COM9', 'LPT1', 'LPT2', 'LPT3', 'LPT4', 'LPT5', 'LPT6', 'LPT7', 'LPT8', 'LPT9'])

function safeZipPath(name: string): string | null {
  if (!name || name.length > 1024 || name.startsWith('/') || name.startsWith('\\') || /^[A-Za-z]:/.test(name)) return null
  if (/[\x00-\x1f\x7f-\x9f]/.test(name)) return null
  const norm = name.replaceAll('\\', '/')
  if (norm.endsWith('/')) return norm // directory marker checked separately
  for (const seg of norm.split('/')) {
    if (!seg || seg === '.' || seg === '..' || seg.length > 255 || seg.endsWith('.') || seg.trim() !== seg) return null
    const stem = seg.split('.')[0]!.toUpperCase()
    if (WINDOWS_RESERVED.has(stem)) return null
  }
  return norm
}

const sha256Hex = (b: Uint8Array) => createHash('sha256').update(b).digest('hex')
const CONTROL_RE = /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/

function findEocd(buf: Buffer): number {
  const minPos = Math.max(0, buf.length - 65557)
  for (let i = buf.length - 22; i >= minPos; i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) {
      const commentLen = buf.readUInt16LE(i + 20)
      if (i + 22 + commentLen === buf.length) return i
    }
  }
  return -1
}

function baseResult(basis: {
  archiveSafe: boolean, expanded: boolean, mode: 'files' | 'attachment', reason: string,
  compressedBytes: number, totalUncompressedBytes: number | null,
  files?: Record<string, unknown>[], entries?: Record<string, unknown>[],
  unsafeEntryNames?: string[], warnings?: string[], extra?: Record<string, unknown>,
}) {
  const files = basis.files ?? []
  const entriesMeta = basis.entries ?? []
  const paths = basis.expanded ? (basis.files ?? []).map(f => String((f as {path?: unknown}).path ?? '')) : entriesMeta.filter(e => !String((e as {path?: unknown}).path ?? '').endsWith('/')).map(e => String(e.path))
  const baselineFilesUsed = (basis.extra?.baselineProvided as boolean | undefined) === true
  return {
    codeFormat: 'zip' as const,
    archiveSafe: basis.archiveSafe, expanded: basis.expanded, mode: basis.mode, reason: basis.reason,
    compressedBytes: basis.compressedBytes, totalUncompressedBytes: basis.totalUncompressedBytes,
    files: basis.files ?? [], entries: basis.entries ?? [],
    unsafeEntryNames: basis.unsafeEntryNames ?? [],
    additions: (basis.extra?.additions as number | undefined) ?? 0,
    deletions: (basis.extra?.deletions as number | undefined) ?? 0,
    addedLines: (basis.extra?.additions as number | undefined) ?? 0,
    removedLines: (basis.extra?.deletions as number | undefined) ?? 0,
    baseline: {provided: baselineFilesUsed, commit: (basis.extra?.baselineCommit as string | null | undefined) ?? null},
    baselineMatch: basis.expanded && baselineFilesUsed ? (basis.extra?.baselineMatch ?? true) : (basis.expanded ? null : false),
    appliesCleanly: false,
    conflicts: (basis.extra?.conflicts as unknown[] | undefined) ?? [],
    testSuggestions: testSuggestionsForPaths(paths),
    scriptsDetected: (basis.extra?.scriptsDetected as string[]) ?? [],
    hooksDetected: (basis.extra?.hooksDetected as string[]) ?? [],
    warnings: basis.warnings ?? ['STATIC_PREVIEW_ONLY_ARCHIVE_NOT_EXECUTED'],
    gaps: basis.expanded ? (baselineFilesUsed ? ['ARCHIVE_CONTENTS_UNVERIFIED_TRUST'] : ['PATCH_BASELINE_UNVERIFIED']) : ['ARCHIVE_TREATED_AS_ATTACHMENT_METADATA_ONLY'],
    executed: false as const, appliedToWorktree: false as const, scriptsExecuted: 0 as const,
    textPreview: (basis.extra?.textPreview as string | undefined) ?? '',
    textPreviewTruncated: (basis.extra?.textPreviewTruncated as boolean | undefined) ?? false,
  }
}

export function inspectZipBytes(inputBytes: Uint8Array, options: ZipInspectOptions = {}) {
  const buf = Buffer.from(inputBytes.buffer, inputBytes.byteOffset, inputBytes.byteLength)
  const maxCompressed = options.maxCompressedBytes ?? 20 * 1024 * 1024
  const maxUncompressed = options.maxUncompressedBytes ?? 50 * 1024 * 1024
  const maxEntries = options.maxEntries ?? 1000
  const maxEntryBytes = options.maxEntryBytes ?? 10 * 1024 * 1024
  const compressedBytes = buf.byteLength
  const baselineFiles = options.baselineFiles ?? null

  if (compressedBytes > maxCompressed) {
    return baseResult({archiveSafe: true, expanded: false, mode: 'attachment', reason: 'COMPRESSED_SIZE_LIMIT', compressedBytes, totalUncompressedBytes: null, warnings: ['COMPRESSED_LIMIT_NO_EXTRACTION']})
  }
  const eocdPos = findEocd(buf)
  if (eocdPos < 0) {
    return baseResult({archiveSafe: false, expanded: false, mode: 'attachment', reason: 'INVALID_ZIP_STRUCTURE', compressedBytes, totalUncompressedBytes: null, warnings: ['INVALID_ZIP_TREATED_AS_ATTACHMENT']})
  }
  const count = buf.readUInt16LE(eocdPos + 10)
  const centralOffset = buf.readUInt32LE(eocdPos + 16)
  const centralSize = buf.readUInt32LE(eocdPos + 12)
  if (count > maxEntries) {
    return baseResult({archiveSafe: true, expanded: false, mode: 'attachment', reason: 'ENTRY_COUNT_LIMIT', compressedBytes, totalUncompressedBytes: null, warnings: ['ENTRY_LIMIT_NO_EXTRACTION']})
  }
  if (centralOffset + centralSize > buf.length || count === 0xffff) {
    return baseResult({archiveSafe: false, expanded: false, mode: 'attachment', reason: 'INVALID_ZIP_CENTRAL_DIRECTORY', compressedBytes, totalUncompressedBytes: null})
  }

  const central: CentralEntry[] = []
  const unsafeNames: string[] = []
  const foldNames = new Set<string>()
  let pos = centralOffset
  let totalUncompressed = 0

  for (let i = 0; i < count; i++) {
    if (pos + 46 > buf.length || buf.readUInt32LE(pos) !== 0x02014b50) {
      return baseResult({archiveSafe: false, expanded: false, mode: 'attachment', reason: 'INVALID_CENTRAL_HEADER', compressedBytes, totalUncompressedBytes: null})
    }
    const flags = buf.readUInt16LE(pos + 8)
    const method = buf.readUInt16LE(pos + 10)
    const compressedSize = buf.readUInt32LE(pos + 20)
    const uncompressedSize = buf.readUInt32LE(pos + 24)
    const nameLen = buf.readUInt16LE(pos + 28)
    const extraLen = buf.readUInt16LE(pos + 30)
    const commentLen = buf.readUInt16LE(pos + 32)
    const externalAttr = buf.readUInt32LE(pos + 38)
    const localOffset = buf.readUInt32LE(pos + 42)
    if (pos + 46 + nameLen + extraLen + commentLen > buf.length) {
      return baseResult({archiveSafe: false, expanded: false, mode: 'attachment', reason: 'INVALID_CENTRAL_ENTRY_BOUNDS', compressedBytes, totalUncompressedBytes: null})
    }
    if (compressedSize === 0xffffffff || uncompressedSize === 0xffffffff || localOffset === 0xffffffff) {
      return baseResult({archiveSafe: true, expanded: false, mode: 'attachment', reason: 'ZIP64_LIMIT_UNSUPPORTED', compressedBytes, totalUncompressedBytes: null, warnings: ['ZIP64_NOT_EXPANDED']})
    }
    const rawName = buf.subarray(pos + 46, pos + 46 + nameLen).toString('utf8')
    const cleanDisplayName = rawName.replace(/[\x00-\x1f\x7f]/g, '').slice(0, 200)
    pos += 46 + nameLen + extraLen + commentLen

    const safe = safeZipPath(rawName)
    const mode = (externalAttr >>> 16) & 0xffff
    const isSymlink = (mode & 0o170000) === 0o120000
    const fold = (safe ?? rawName).toLowerCase()
    const collision = foldNames.has(fold)
    foldNames.add(fold)
    if (!safe || isSymlink || collision) {
      unsafeNames.push(cleanDisplayName || '[unsafe-entry]')
    }
    const isDir = rawName.endsWith('/')
    central.push({name: safe && !isDir ? safe : (safe ?? cleanDisplayName), flags, method, compressedSize, uncompressedSize, localOffset, externalAttr, isDir})
    if (!isDir) totalUncompressed += uncompressedSize
  }

  const metaEntries = central.map(c => ({path: c.name, uncompressedBytes: c.uncompressedSize, compressedBytes: c.compressedSize, isDirectory: c.isDir}))

  if (unsafeNames.length > 0) {
    return baseResult({
      archiveSafe: false, expanded: false, mode: 'attachment', reason: 'UNSAFE_ARCHIVE_PATH_OR_SYMLINK',
      compressedBytes, totalUncompressedBytes: totalUncompressed,
      entries: metaEntries, unsafeEntryNames: [...new Set(unsafeNames)],
      warnings: ['UNSAFE_ARCHIVE_ENTRY_NO_EXTRACTION_AS_ATTACHMENT_ONLY'],
    })
  }

  if (totalUncompressed > maxUncompressed) {
    return baseResult({
      archiveSafe: true, expanded: false, mode: 'attachment', reason: 'UNCOMPRESSED_SIZE_LIMIT',
      compressedBytes, totalUncompressedBytes: totalUncompressed, entries: metaEntries,
      warnings: ['UNCOMPRESSED_LIMIT_NO_EXTRACTION'],
    })
  }

  for (const c of central) {
    if (!c.isDir && ((c.flags & 1) !== 0 || (c.method !== 0 && c.method !== 8))) {
      return baseResult({
        archiveSafe: true, expanded: false, mode: 'attachment', reason: 'UNSUPPORTED_OR_ENCRYPTED_COMPRESSION',
        compressedBytes, totalUncompressedBytes: totalUncompressed, entries: metaEntries,
        warnings: ['ENTRY_COMPRESSION_UNSUPPORTED_AS_ATTACHMENT'],
      })
    }
  }

  // All pre-checks passed: extract in memory into isolated byte buffers only, never touching disk.
  const files: Record<string, unknown>[] = []
  const scriptsDetected: string[] = [], hooksDetected: string[] = [], warnings = ['STATIC_PREVIEW_ONLY_ARCHIVE_NOT_EXECUTED']
  let additions = 0, deletions = 0
  let previewBudget = 65536
  let previewText = ''
  let actualUncompressedTotal = 0

  for (const c of central) {
    if (c.isDir) continue
    if (c.localOffset + 30 > buf.length || buf.readUInt32LE(c.localOffset) !== 0x04034b50) {
      return baseResult({archiveSafe: false, expanded: false, mode: 'attachment', reason: 'INVALID_LOCAL_HEADER', compressedBytes, totalUncompressedBytes: totalUncompressed, files: [], entries: metaEntries})
    }
    const lNameLen = buf.readUInt16LE(c.localOffset + 26)
    const lExtraLen = buf.readUInt16LE(c.localOffset + 28)
    const dataStart = c.localOffset + 30 + lNameLen + lExtraLen
    const dataEnd = dataStart + c.compressedSize
    if (dataEnd > buf.length || dataStart < 0) {
      return baseResult({archiveSafe: false, expanded: false, mode: 'attachment', reason: 'ENTRY_DATA_BOUNDS_INVALID', compressedBytes, totalUncompressedBytes: totalUncompressed, files: [], entries: metaEntries})
    }
    const slice = buf.subarray(dataStart, dataEnd)
    let data: Buffer
    try {
      data = c.method === 0 ? Buffer.from(slice) : inflateRawSync(slice, {maxOutputLength: Math.min(maxEntryBytes, maxUncompressed) + 1})
    } catch {
      return baseResult({archiveSafe: false, expanded: false, mode: 'attachment', reason: 'DEFLATE_OR_SIZE_INTEGRITY_FAILED', compressedBytes, totalUncompressedBytes: totalUncompressed, files: [], entries: metaEntries})
    }
    if (data.byteLength !== c.uncompressedSize || data.byteLength > maxEntryBytes) {
      return baseResult({archiveSafe: false, expanded: false, mode: 'attachment', reason: 'ENTRY_SIZE_MISMATCH_OR_LIMIT', compressedBytes, totalUncompressedBytes: totalUncompressed, files: [], entries: metaEntries})
    }
    actualUncompressedTotal += data.byteLength
    if (actualUncompressedTotal > maxUncompressed) {
      return baseResult({archiveSafe: true, expanded: false, mode: 'attachment', reason: 'UNCOMPRESSED_SIZE_LIMIT', compressedBytes, totalUncompressedBytes: totalUncompressed, files: [], entries: metaEntries})
    }

    const baseName = c.name.slice(c.name.lastIndexOf('/') + 1)
    if (c.name === 'package.json' || c.name.endsWith('/package.json')) {
      try {
        const pkg = JSON.parse(data.toString('utf8')) as {scripts?: Record<string, unknown>}
        if (pkg && typeof pkg.scripts === 'object' && pkg.scripts) {
          for (const [k, v] of Object.entries(pkg.scripts)) if (typeof v === 'string') scriptsDetected.push(k + ':' + baseName + ' (not executed)')
        }
      } catch { warnings.push('PACKAGE_JSON_IN_ARCHIVE_UNPARSEABLE') }
    }
    if (/(?:^|\/)(?:\.git\/hooks|hooks)(?:\/|$)|\.(?:sh|ps1|bat|cmd)$/i.test(c.name)) hooksDetected.push(c.name + ' (not executed)')

    let text: string | null = null
    try { text = new TextDecoder('utf-8', {fatal: true}).decode(data) } catch { text = null }
    const isText = text !== null && !CONTROL_RE.test(text.slice(0, 4000))
    let fileAdditions = 0, fileDeletions = 0, changeStatus = 'unknown'
    if (isText && baselineFiles) {
      const base = baselineFiles[c.name]
      if (typeof base === 'string') {
        const d = _lineDiffStatsForHost(base, text!)
        fileAdditions = d.additions; fileDeletions = d.deletions
        changeStatus = base === text ? 'unchanged' : 'modified'
      } else changeStatus = 'added'
      additions += fileAdditions; deletions += fileDeletions
    } else if (isText) changeStatus = 'added'

    let excerpt = ''
    if (isText && previewBudget > 0) {
      const take = Math.min(previewBudget, 16384, text!.length)
      excerpt = text!.slice(0, take)
      previewBudget -= take
      previewText += (previewText ? '\n--- ' + c.name + ' ---\n' : '') + excerpt
    }

    files.push({
      path: c.name, name: baseName, bytes: data.byteLength, sha256: sha256Hex(data),
      kind: isText ? 'text' : 'binary', textPreview: isText ? excerpt : undefined,
      lines: isText ? text!.split(/\r?\n/).length : null,
      additions: fileAdditions, deletions: fileDeletions, changeStatus,
    })
  }

  return baseResult({
    archiveSafe: true, expanded: true, mode: 'files', reason: 'STATIC_ARCHIVE_INSPECTED_IN_MEMORY',
    compressedBytes, totalUncompressedBytes: actualUncompressedTotal, files, entries: metaEntries,
    warnings: [...warnings, ...(scriptsDetected.length || hooksDetected.length ? ['SCRIPTS_AND_HOOKS_DETECTED_NOT_EXECUTED'] : [])],
    extra: {
      additions, deletions, scriptsDetected, hooksDetected,
      baselineProvided: baselineFiles !== null, baselineCommit: options.baselineCommit ?? null,
      textPreview: previewText.slice(0, 65536), textPreviewTruncated: previewText.length > 65536 || previewBudget <= 0,
    },
  })
}

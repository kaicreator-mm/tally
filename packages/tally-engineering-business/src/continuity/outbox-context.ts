import {redactHandoffText} from './handoff.ts'
import type {TaskKey} from '../../../tally-contracts/src/continuity/types.ts'

// R8.2 T05 pure Gemini Web outbox package / launch text / sensitive scan / attachment plan /
// reply association decision / deterministic STORED zip helpers. Browser-safe, zero Node imports.

export const OUTBOX_PEER = 'gemini'
export const OUTBOX_ATTACHMENT_SUMMARY_ONLY_REASONS = [
  'BINARY_ATTACHMENT_SUMMARY_ONLY', 'LIMIT_METADATA_ONLY', 'TOTAL_LIMIT_METADATA_ONLY', 'SENSITIVE_SECRET_BLOCKED',
] as const

const WINDOWS_RESERVED = new Set(['CON', 'PRN', 'AUX', 'NUL', 'CLOCK$', 'CONIN$', 'CONOUT$', 'COM1', 'COM2', 'COM3', 'COM4', 'COM5', 'COM6', 'COM7', 'COM8', 'COM9', 'LPT1', 'LPT2', 'LPT3', 'LPT4', 'LPT5', 'LPT6', 'LPT7', 'LPT8', 'LPT9'])

const KEY_PATTERNS: ReadonlyArray<{kind: string, re: RegExp}> = [
  {kind: 'private-key', re: /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----/g},
  {kind: 'token', re: /\b(?:gh[pousr]_[A-Za-z0-9]{10,}|github_pat_[A-Za-z0-9_]{10,}|sk-[A-Za-z0-9]{12,}|AKIA[0-9A-Z]{16})\b/g},
  {kind: 'kv-secret', re: /\b(?:token|password|passwd|secret|api[_-]?key|client[_-]?secret)\s*=\s*\S+/gi},
]
const USER_PATH_RE = /\b[A-Za-z]:[\\/]+(?:Users|Documents and Settings)[\\/][^\s]+|(?:\/Users\/|\/home\/)[A-Za-z0-9._-]+\/[^\s]*/g
const LINK_CMD_RE = /https?:\/\/|\b(?:curl|wget|rm\s+-[a-zA-Z]*r[a-zA-Z]*f|sudo|powershell|bash\s+-c|sh\s+-c|npm\s+(?:install|exec)|git\s+(?:push|reset))\b/i

function flattenSingleLine(text: string, max = 600): string {
  return redactHandoffText(text.replace(/[\r\n]+/g, ' ').replace(/\s+/g, ' '), max)
}

function truncateUtf8(text: string, maxBytes: number): string {
  if (maxBytes <= 0) return ''
  const bytes = new TextEncoder().encode(text)
  if (bytes.byteLength <= maxBytes) return text
  const dec = new TextDecoder('utf-8', {fatal: false}).decode(bytes.slice(0, maxBytes))
  return dec.replace(/\uFFFD+$/g, '')
}

export function buildGeminiLaunchText(input: {
  title: string
  goal: string
  commit: string
  replyPath: string
  handoffId: string
  locale?: string
}): string {
  const title = flattenSingleLine(input.title, 200) || ('交接包 ' + input.handoffId)
  const goal = flattenSingleLine(input.goal, 400) || input.commit
  const commit = String(input.commit ?? '').trim()
  const replyPath = String(input.replyPath ?? '').trim()
  const handoffId = flattenSingleLine(String(input.handoffId ?? ''), 128)
  if (input.locale === 'en') {
    return `Open "${title}" from Drive or the START-HERE.md I attached, and complete ${goal} following prompt.md. Baseline ${commit}. If you cannot access the private repository, list the missing materials. Put the results and unfinished items in ${replyPath}, noting ${handoffId}. If you cannot write there, return saveable text and a file list directly.`
  }
  return `请从 Drive 打开《${title}》或我附加的 START-HERE.md，按 prompt.md 完成 ${goal}。基线 ${commit}。无法打开私有仓库时请列出缺少的材料。请把结果和未完成项放在 ${replyPath}，注明 ${handoffId}。若无法写入，直接返回可保存的正文及文件清单。`
}

export type SensitiveScanResult = {
  checked: true
  blocked: boolean
  secretFindingCount: number
  secretKinds: string[]
  secretFindings: Array<{label: string, kind: string, count: number}>
  pathFindingCount: number
  linkOrCommandWarning: boolean
  summary: string
}

export function scanSensitiveFields(entries: ReadonlyArray<{label: string, text: string}>): SensitiveScanResult {
  const secretFindings: Array<{label: string, kind: string, count: number}> = []
  const kindSet = new Set<string>()
  let secretFindingCount = 0, pathFindingCount = 0, linkOrCommandWarning = false
  for (const entry of entries ?? []) {
    const text = typeof entry?.text === 'string' ? entry.text : ''
    const label = String(entry?.label ?? 'field').slice(0, 80)
    for (const p of KEY_PATTERNS) {
      p.re.lastIndex = 0
      const m = text.match(p.re)
      if (m && m.length > 0) {
        secretFindings.push({label, kind: p.kind, count: m.length})
        secretFindingCount += m.length
        kindSet.add(p.kind)
      }
    }
    USER_PATH_RE.lastIndex = 0
    const pm = text.match(USER_PATH_RE)
    if (pm) pathFindingCount += pm.length
    if (LINK_CMD_RE.test(text)) linkOrCommandWarning = true
  }
  const blocked = secretFindingCount > 0
  const summary = blocked
    ? `敏感字段检查发现 ${secretFindingCount} 处阻断凭据（${[...kindSet].join(', ')}），已禁止上传且不回显原文。`
    : `敏感字段检查通过：0 处阻断凭据${pathFindingCount > 0 ? `，${pathFindingCount} 处路径信息已脱敏` : ''}。`
  return {
    checked: true, blocked, secretFindingCount,
    secretKinds: [...kindSet].sort(), secretFindings, pathFindingCount, linkOrCommandWarning, summary,
  }
}

export function redactOutboundText(text: string, maxBytes = 65536): {text: string, redactions: number} {
  const raw = String(text ?? '')
  let count = 0
  for (const p of KEY_PATTERNS) {
    p.re.lastIndex = 0
    const m = raw.match(p.re)
    if (m) count += m.length
  }
  USER_PATH_RE.lastIndex = 0
  const pm = raw.match(USER_PATH_RE)
  if (pm) count += pm.length
  const redacted = redactHandoffText(raw, Math.max(200, maxBytes * 2))
  return {text: truncateUtf8(redacted, maxBytes), redactions: count}
}

function safeFileSegment(name: string): string {
  const base = String(name ?? '').replaceAll('\\', '/').split('/').filter(Boolean).pop() ?? 'file'
  let s = base.replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').replace(/\.\./g, '_').replace(/\s+/g, '_').replace(/^\.+/, '').replace(/\.+$/, '').trim()
  if (!s) s = 'file'
  const dot = s.indexOf('.')
  const stem = (dot > 0 ? s.slice(0, dot) : s).toUpperCase()
  if (WINDOWS_RESERVED.has(stem)) s = 'f-' + s
  return s.slice(0, 100)
}

function sanitizeArtifactPath(p: string): string {
  return String(p).replaceAll('\\', '/').split('/').filter(Boolean).map(safeFileSegment).slice(0, 8).join('/')
}

export type AttachmentPlanCandidate = {
  attachmentId: string
  name: string
  content?: string | undefined
  isText: boolean
  bytes: number
  sha256: string
  path?: string | undefined
}

export function buildAttachmentPlan(input: {
  candidates: readonly AttachmentPlanCandidate[]
  maxFiles?: number
  maxArtifactBytes?: number
  maxTotalBytes?: number
}): {
  included: Array<{attachmentId: string, path: string, content: string, bytes: number, sha256: string, kind: 'text'}>
  excluded: Array<{attachmentId: string, name: string, reason: string, bytes: number, sha256: string}>
  conflicts: string[]
  totalIncludedBytes: number
  sensitive: SensitiveScanResult
} {
  const maxFiles = Math.min(100, Math.max(1, input.maxFiles ?? 16))
  const maxArtifactBytes = Math.min(1048576, Math.max(256, input.maxArtifactBytes ?? 262144))
  const maxTotalBytes = Math.min(4194304, Math.max(4096, input.maxTotalBytes ?? 2097152))

  const textEntries = (input.candidates ?? []).filter(c => c && c.isText && typeof c.content === 'string').map(c => ({label: c.attachmentId, text: c.content!}))
  const sensitive = scanSensitiveFields(textEntries)

  const included: Array<{attachmentId: string, path: string, content: string, bytes: number, sha256: string, kind: 'text'}> = []
  const excluded: Array<{attachmentId: string, name: string, reason: string, bytes: number, sha256: string}> = []
  const conflicts: string[] = []
  const seenIds = new Set<string>()
  const foldedPaths = new Set<string>()
  let totalIncludedBytes = 0

  for (const [idx, c] of (input.candidates ?? []).entries()) {
    if (!c) continue
    if (seenIds.has(c.attachmentId)) {
      conflicts.push('DUPLICATE_ATTACHMENT:' + c.attachmentId)
      continue
    }
    seenIds.add(c.attachmentId)

    const contentText = typeof c.content === 'string' ? c.content : ''
    if (c.isText && contentText) {
      const one = scanSensitiveFields([{label: c.attachmentId, text: contentText}])
      if (one.blocked) {
        excluded.push({attachmentId: c.attachmentId, name: safeFileSegment(c.name), reason: 'SENSITIVE_SECRET_BLOCKED', bytes: c.bytes, sha256: c.sha256})
        continue
      }
    }
    if (!c.isText || typeof c.content !== 'string') {
      excluded.push({attachmentId: c.attachmentId, name: safeFileSegment(c.name), reason: 'BINARY_ATTACHMENT_SUMMARY_ONLY', bytes: c.bytes, sha256: c.sha256})
      continue
    }
    const actualBytes = new TextEncoder().encode(c.content).byteLength
    if (c.bytes > maxArtifactBytes || actualBytes > maxArtifactBytes || included.length >= maxFiles) {
      excluded.push({attachmentId: c.attachmentId, name: safeFileSegment(c.name), reason: 'LIMIT_METADATA_ONLY', bytes: c.bytes, sha256: c.sha256})
      continue
    }
    if (totalIncludedBytes + actualBytes > maxTotalBytes) {
      excluded.push({attachmentId: c.attachmentId, name: safeFileSegment(c.name), reason: 'TOTAL_LIMIT_METADATA_ONLY', bytes: c.bytes, sha256: c.sha256})
      continue
    }

    const relPath = c.path ? sanitizeArtifactPath(c.path) : ('references/' + String(idx + 1).padStart(2, '0') + '-' + safeFileSegment(c.name))
    const fold = relPath.normalize('NFC').toLowerCase()
    if (foldedPaths.has(fold) || relPath.toLowerCase() === 'attachments.json') {
      conflicts.push('PATH_COLLISION:' + relPath)
      continue
    }
    foldedPaths.add(fold)
    totalIncludedBytes += actualBytes
    included.push({attachmentId: c.attachmentId, path: relPath, content: c.content, bytes: actualBytes, sha256: c.sha256, kind: 'text'})
  }

  included.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))
  return {included, excluded, conflicts, totalIncludedBytes, sensitive}
}

export type ReplyLinkCandidate = {
  operationId: string | null
  handoffId: string
  packageId: string | null
  commitSha: string | null
  taskKey?: TaskKey | null
}

export type ReplyLinkDecision =
  | {
    ok: true, linked: false, state: 'NEEDS_MANUAL_LINK', reason: 'MISSING_REPLY_TO',
    candidates: Array<{operationId: string | null, handoffId: string, packageId: string | null}>, next: string,
  }
  | {ok: false, status: number, code: string}
  | {
    ok: true, linked: true,
    target: {operationId: string | null, handoffId: string, packageId: string | null, commitSha: string | null, taskKey: TaskKey | null},
    quality: 'COMPLETE_VERIFIED' | 'PARTIAL' | 'LOOSE_UNVERIFIED',
    replyKind: string, loose: boolean, demotedToLoose: false, trust: 'unverified',
    complete: boolean, verified: boolean, readyPresent: boolean, readyMatched: boolean | null,
    baselineStatus: 'CURRENT' | 'STALE' | 'UNKNOWN', staleBaseline: boolean,
    sourceCommit: string | null, outboxCommitSha: string | null, partial: boolean,
    gaps: string[], warnings: string[],
  }

export function buildReplyLinkDecision(input: {
  reply: {
    kind: string
    packageId?: string | null | undefined
    replyTo?: string | null | undefined
    replySourceCommit?: string | null | undefined
    complete?: boolean | undefined
    verified?: boolean | undefined
    readyPresent?: boolean | undefined
    readyMatched?: boolean | null | undefined
    partial?: boolean | undefined
    gaps?: readonly string[] | undefined
  }
  candidates: readonly ReplyLinkCandidate[]
  requested?: {
    operationId?: string | undefined
    handoffId?: string | undefined
    replyTo?: string | undefined
  } | undefined
}): ReplyLinkDecision {
  const requested = input.requested ?? {}
  const candidates = (input.candidates ?? []).filter(c => c && typeof c.handoffId === 'string')
  let target: ReplyLinkCandidate | undefined

  if (requested.operationId) {
    target = candidates.find(c => c.operationId === requested.operationId)
    if (!target) return {ok: false, status: 404, code: 'TARGET_NOT_FOUND'}
    if (requested.handoffId && target.handoffId !== requested.handoffId) return {ok: false, status: 409, code: 'TARGET_MISMATCH'}
  } else if (requested.handoffId) {
    const matches = candidates.filter(c => c.handoffId === requested.handoffId)
    if (!matches.length) return {ok: false, status: 404, code: 'TARGET_NOT_FOUND'}
    target = matches[matches.length - 1]
  } else {
    const rt = (requested.replyTo && requested.replyTo.trim()) || (input.reply.replyTo && input.reply.replyTo.trim()) || null
    if (!rt) {
      return {
        ok: true, linked: false, state: 'NEEDS_MANUAL_LINK', reason: 'MISSING_REPLY_TO',
        candidates: candidates.slice(0, 20).map(c => ({operationId: c.operationId, handoffId: c.handoffId, packageId: c.packageId})),
        next: '回交材料未提供可匹配的 replyTo/handoffId：请从候选中手选对应发件交接或输入正确 handoffId 后重新关联。',
      }
    }
    target = candidates.find(c => c.handoffId === rt || c.packageId === rt)
    if (!target) return {ok: false, status: 404, code: 'REPLY_TARGET_NOT_FOUND'}
  }

  if (requested.replyTo && target) {
    if (requested.replyTo !== target.handoffId && requested.replyTo !== target.packageId) return {ok: false, status: 409, code: 'REPLY_TARGET_CONFLICT'}
  }
  if (!target) return {ok: false, status: 404, code: 'TARGET_NOT_FOUND'}

  const kind = input.reply.kind === 'package' ? 'package' : input.reply.kind === 'docs' ? 'docs' : 'loose'
  const gaps = new Set<string>((input.reply.gaps ?? []).filter(g => typeof g === 'string'))
  const warnings: string[] = []
  let quality: 'COMPLETE_VERIFIED' | 'PARTIAL' | 'LOOSE_UNVERIFIED'
  let loose: boolean, complete: boolean, verified: boolean, readyPresent: boolean, partial: boolean, replyKind: string

  if (kind === 'package') {
    readyPresent = input.reply.readyPresent === true
    complete = input.reply.complete === true
    verified = input.reply.verified === true && complete && readyPresent
    quality = complete && verified && readyPresent ? 'COMPLETE_VERIFIED' : 'PARTIAL'
    loose = false
    replyKind = 'package'
    partial = quality === 'PARTIAL' || input.reply.partial === true
    if (!readyPresent) gaps.add('MISSING_READY_PARTIAL')
    if (!complete) gaps.add('PACKAGE_PARTIAL_UNVERIFIED')
  } else {
    quality = 'LOOSE_UNVERIFIED'
    loose = true
    replyKind = kind
    complete = false
    verified = false
    readyPresent = false
    partial = input.reply.partial ?? true
    gaps.add('LOOSE_REPLY_UNVERIFIED')
  }

  const sourceCommit = typeof input.reply.replySourceCommit === 'string' && input.reply.replySourceCommit.trim() ? input.reply.replySourceCommit.toLowerCase() : null
  const targetCommit = target.commitSha ? target.commitSha.toLowerCase() : null
  let baselineStatus: 'CURRENT' | 'STALE' | 'UNKNOWN'
  if (!sourceCommit || !targetCommit) baselineStatus = 'UNKNOWN'
  else baselineStatus = sourceCommit === targetCommit ? 'CURRENT' : 'STALE'
  const staleBaseline = baselineStatus === 'STALE'
  if (staleBaseline) {
    gaps.add('STALE_REPLY_BASELINE')
    warnings.push('旧基线回交：回交来源 commit 与发件基线不一致，确认前必须人工核对差异。')
  }

  return {
    ok: true, linked: true,
    target: {operationId: target.operationId ?? null, handoffId: target.handoffId, packageId: target.packageId ?? null, commitSha: targetCommit, taskKey: target.taskKey ?? null},
    quality, replyKind, loose, demotedToLoose: false, trust: 'unverified',
    complete, verified, readyPresent, readyMatched: input.reply.readyMatched ?? null,
    baselineStatus, staleBaseline, sourceCommit, outboxCommitSha: targetCommit,
    partial, gaps: [...gaps].sort(), warnings,
  }
}

// ---- Deterministic STORED (method 0) ZIP writer (pure JS CRC32, UTF-8 flag) ----
const CRC_TABLE = (() => {
  const table = new Uint32Array(256)
  for (let n = 0; n < 256; n++) {
    let c = n
    for (let k = 0; k < 8; k++) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1)
    table[n] = c >>> 0
  }
  return table
})()

function crc32Bytes(bytes: Uint8Array): number {
  let c = 0xFFFFFFFF
  for (let i = 0; i < bytes.byteLength; i++) c = CRC_TABLE[(c ^ bytes[i]!) & 0xFF]! ^ (c >>> 8)
  return (c ^ 0xFFFFFFFF) >>> 0
}

export function buildStoredZip(files: ReadonlyArray<{path: string, content: string | Uint8Array}>): Uint8Array {
  const encoder = new TextEncoder()
  const prepared = files.map(f => {
    const nameBytes = encoder.encode(f.path)
    const data = typeof f.content === 'string' ? encoder.encode(f.content) : new Uint8Array(f.content)
    return {nameBytes, data, crc: crc32Bytes(data), offset: 0}
  })
  const localTotal = prepared.reduce((acc, p) => acc + 30 + p.nameBytes.byteLength + p.data.byteLength, 0)
  const centralTotal = prepared.reduce((acc, p) => acc + 46 + p.nameBytes.byteLength, 0)
  const total = localTotal + centralTotal + 22
  const out = new Uint8Array(total)
  const view = new DataView(out.buffer)
  let pos = 0

  for (const p of prepared) {
    p.offset = pos
    view.setUint32(pos, 0x04034b50, true); pos += 4
    view.setUint16(pos, 20, true); pos += 2
    view.setUint16(pos, 0x0800, true); pos += 2 // UTF-8 file names
    view.setUint16(pos, 0, true); pos += 2 // STORED
    view.setUint16(pos, 0, true); pos += 2 // time
    view.setUint16(pos, 0x0021, true); pos += 2 // fixed date 1980-01-01
    view.setUint32(pos, p.crc, true); pos += 4
    view.setUint32(pos, p.data.byteLength, true); pos += 4
    view.setUint32(pos, p.data.byteLength, true); pos += 4
    view.setUint16(pos, p.nameBytes.byteLength, true); pos += 2
    view.setUint16(pos, 0, true); pos += 2
    out.set(p.nameBytes, pos); pos += p.nameBytes.byteLength
    out.set(p.data, pos); pos += p.data.byteLength
  }

  const cdStart = pos
  for (const p of prepared) {
    view.setUint32(pos, 0x02014b50, true); pos += 4
    view.setUint16(pos, 20, true); pos += 2
    view.setUint16(pos, 20, true); pos += 2
    view.setUint16(pos, 0x0800, true); pos += 2
    view.setUint16(pos, 0, true); pos += 2
    view.setUint16(pos, 0, true); pos += 2
    view.setUint16(pos, 0x0021, true); pos += 2
    view.setUint32(pos, p.crc, true); pos += 4
    view.setUint32(pos, p.data.byteLength, true); pos += 4
    view.setUint32(pos, p.data.byteLength, true); pos += 4
    view.setUint16(pos, p.nameBytes.byteLength, true); pos += 2
    view.setUint16(pos, 0, true); pos += 2
    view.setUint16(pos, 0, true); pos += 2
    view.setUint16(pos, 0, true); pos += 2
    view.setUint16(pos, 0, true); pos += 2
    view.setUint32(pos, 0, true); pos += 4
    view.setUint32(pos, p.offset, true); pos += 4
    out.set(p.nameBytes, pos); pos += p.nameBytes.byteLength
  }
  const cdSize = pos - cdStart
  view.setUint32(pos, 0x06054b50, true); pos += 4
  view.setUint16(pos, 0, true); pos += 2
  view.setUint16(pos, 0, true); pos += 2
  view.setUint16(pos, prepared.length, true); pos += 2
  view.setUint16(pos, prepared.length, true); pos += 2
  view.setUint32(pos, cdSize, true); pos += 4
  view.setUint32(pos, cdStart, true); pos += 4
  view.setUint16(pos, 0, true); pos += 2
  return out
}

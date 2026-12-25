import type {Evidence, TaskKey} from '../../../tally-contracts/src/continuity/types.ts'
import {sameHandoffTaskKey, redactHandoffText} from './handoff.ts'
import type {HandoffPackage} from './handoff.ts'

// R8.2 T04 pure context/evidence/drift rules. Browser-safe: no Node imports, clock, fs or network.
// - Only RECEIPT evidence bound to the exact verified GitHub commit SHA and tree SHA counts as
//   verified test evidence; CLAIMs and evidence for local unpushed commits never support PASS.
// - Default (non-history) mode never exports drifted results; explicit historyMode is prominently
//   labelled everywhere and never silently treated as latest branch HEAD.

export const HISTORICAL_COMMIT_GAP = 'HISTORICAL_COMMIT_PINNED'
export const REMOTE_HEAD_MOVED_CODE = 'REMOTE_HEAD_MOVED'

const HEX = /^[a-f0-9]{40}$|^[a-f0-9]{64}$/i

function safeHex(value: unknown): string {
  return typeof value === 'string' && HEX.test(value) ? value.toLowerCase() : String(value ?? '').slice(0, 64)
}

export type CommitFreshnessInput = {
  commitSha: string
  treeSha: string
  remoteHeadSha: string
  historyMode?: boolean
}

export type CommitFreshness = {
  commitSha: string
  treeSha: string
  remoteHeadSha: string
  historyMode: boolean
  headMatchesPinned: boolean
  headMoved: boolean
  drifted: boolean
  exportAllowed: boolean
  status: 'CURRENT' | 'STALE'
  warnings: string[]
  banner: string | null
  notice: string
}

export function historyModeBanner(input: CommitFreshnessInput & {ref: string, lang?: string}): string {
  const commit = safeHex(input.commitSha)
  const tree = safeHex(input.treeSha)
  const head = safeHex(input.remoteHeadSha)
  const ref = redactHandoffText(String(input.ref ?? ''), 160) || 'unknown'
  const lines = [
    '> 【历史提交固定模式 · HISTORICAL COMMIT MODE · ' + HISTORICAL_COMMIT_GAP + '】',
    `> 本上下文按用户明确指定固定到历史提交 ${commit}（tree ${tree}），不是分支 ${ref} 当前最新 HEAD ${head}。`,
    `> 历史模式不会自动跟随或合并新提交；交付前仍会只读核验该提交存在且仍可达于目标分支。请勿把历史快照当作远端最新 HEAD。`,
    `> HISTORICAL COMMIT PINNED: pinned commit ${commit} (tree ${tree}) differs from / is explicitly pinned on branch ${ref} (observed head ${head}); never auto-merged or auto-pushed.`,
  ]
  return lines.join('\n')
}

export function evaluateCommitFreshness(input: CommitFreshnessInput): CommitFreshness {
  const commit = safeHex(input.commitSha)
  const tree = safeHex(input.treeSha)
  const head = safeHex(input.remoteHeadSha)
  const historyMode = input.historyMode === true
  const headMatchesPinned = commit === head && HEX.test(commit)
  const headMoved = !headMatchesPinned

  if (historyMode) {
    const warnings = [HISTORICAL_COMMIT_GAP]
    if (headMoved) warnings.push(REMOTE_HEAD_MOVED_CODE)
    return {
      commitSha: commit, treeSha: tree, remoteHeadSha: head, historyMode: true,
      headMatchesPinned, headMoved, drifted: false, exportAllowed: true,
      status: headMatchesPinned ? 'CURRENT' : 'STALE', warnings,
      banner: historyModeBanner({commitSha: commit, treeSha: tree, remoteHeadSha: head, ref: '', lang: 'zh-CN'}),
      notice: '显式历史提交模式：上下文固定到指定提交，已显著标记；交付前仍需只读核验提交仍在目标分支上。',
    }
  }

  return {
    commitSha: commit, treeSha: tree, remoteHeadSha: head, historyMode: false,
    headMatchesPinned, headMoved, drifted: headMoved, exportAllowed: headMatchesPinned,
    status: headMatchesPinned ? 'CURRENT' : 'STALE',
    warnings: headMoved ? [REMOTE_HEAD_MOVED_CODE] : [],
    banner: null,
    notice: headMatchesPinned
      ? '上下文固定到已核验的当前远端分支 HEAD 提交；预览不推送、不上传、不修改工作树。'
      : '远端分支 HEAD 已移动：默认不导出漂移结果，请重新生成或显式选择 historyMode。',
  }
}

export type ContextEvidenceInput = Evidence & {private?: boolean, allowed?: boolean}

export type ContextEvidenceSelection = {
  included: ContextEvidenceInput[]
  verifiedTests: ContextEvidenceInput[]
  counts: {
    totalSeen: number
    included: number
    verifiedPass: number
    verifiedFail: number
    claimExcluded: number
    unpushedOrOtherCommitExcluded: number
    treeMismatchExcluded: number
    otherTaskExcluded: number
    privateExcluded: number
  }
}

export function selectContextEvidence(input: {
  evidence: readonly ContextEvidenceInput[]
  taskKey: TaskKey
  commitSha: string
  treeSha: string
}): ContextEvidenceSelection {
  const included: ContextEvidenceInput[] = []
  let claimExcluded = 0, unpushedOrOtherCommitExcluded = 0, treeMismatchExcluded = 0, otherTaskExcluded = 0, privateExcluded = 0
  const seen = new Set<string>()
  const commitSha = input.commitSha.toLowerCase(), treeSha = input.treeSha.toLowerCase()
  const totalSeen = input.evidence?.length ?? 0

  for (const ev of input.evidence ?? []) {
    if (!ev || typeof ev !== 'object') { privateExcluded++; continue }
    if (ev.private === true || ev.allowed === false) { privateExcluded++; continue }
    if (!ev.taskKey || !sameHandoffTaskKey(ev.taskKey, input.taskKey)) { otherTaskExcluded++; continue }
    if (seen.has(String(ev.evidenceId))) continue
    seen.add(String(ev.evidenceId))
    if (ev.kind === 'CLAIM') { claimExcluded++; continue }
    const src = typeof ev.sourceSha === 'string' ? ev.sourceSha.toLowerCase() : ''
    const tr = typeof ev.treeSha === 'string' ? ev.treeSha.toLowerCase() : ''
    if (src !== commitSha || tr !== treeSha) {
      unpushedOrOtherCommitExcluded++
      if (src === commitSha && tr !== treeSha) treeMismatchExcluded++
      continue
    }
    included.push(ev)
  }
  included.sort((a, b) => (String(a.evidenceId) < String(b.evidenceId) ? -1 : String(a.evidenceId) > String(b.evidenceId) ? 1 : 0))
  const verifiedPass = included.filter(e => e.result === 'PASS').length
  const verifiedFail = included.filter(e => e.result === 'FAIL').length
  return {
    included,
    verifiedTests: included,
    counts: {
      totalSeen, included: included.length, verifiedPass, verifiedFail,
      claimExcluded, unpushedOrOtherCommitExcluded, treeMismatchExcluded, otherTaskExcluded, privateExcluded,
    },
  }
}

export function decorateHandoffPackageForPinnedContext(input: {pkg: HandoffPackage, banner: string | null}): HandoffPackage {
  const {pkg, banner} = input
  if (!banner) return {...pkg, renderContext: {...pkg.renderContext, evidenceSummary: [...(pkg.renderContext.evidenceSummary ?? [])]}}
  const executePrompt = banner + '\n\n' + pkg.executePrompt
  const reviewPrompt = banner + '\n\n' + pkg.reviewPrompt
  return {
    ...pkg,
    executePrompt,
    reviewPrompt,
    markdown: pkg.mode === 'review' ? reviewPrompt : executePrompt,
    contextMarkdown: banner + '\n\n' + pkg.contextMarkdown,
    renderContext: {...pkg.renderContext, evidenceSummary: [...(pkg.renderContext.evidenceSummary ?? [])]},
  }
}

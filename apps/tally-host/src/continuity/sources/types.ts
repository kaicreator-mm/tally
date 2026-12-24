import type {Coverage,Observation,Scope} from '../../../../../packages/tally-contracts/src/continuity/index.ts'

// Candidate sync watermark. Never committed by the source itself: callers (C06 Store short
// transactions) decide whether to persist it after confirmation. cursor is the server-derived
// maximum updated_at observed for GitHub incremental lists (null for local git).
export type WatermarkCandidate = {
  kind: 'github' | 'local'
  repository: string | null
  ref: string
  headSha: string | null
  treeSha: string | null
  cursor: string | null
  observedAt: string
  sourceDigest: string
}

export type SourceDiagnostic = {
  code: string
  retryable: boolean
  status: number | null
  resource: string
  message: string
}

export type SourceReadResult = {
  schemaVersion: 1
  observations: Observation[]
  coverage: Coverage
  watermarkCandidate: WatermarkCandidate | null
  canAdvanceWatermark: boolean
  mappingFrozen: boolean
  headSha: string | null
  treeSha: string | null
  baseSha: string | null
  sourceDigest: string
  diagnostics: SourceDiagnostic[]
}

export type PreviousWatermarkInput = {
  headSha?: string | null
  treeSha?: string | null
  cursor?: string | null
}

export type SourceInputBase = {
  scope: Scope
  previous?: PreviousWatermarkInput | null
}

export type {Coverage,Observation}

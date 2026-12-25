export type RclonePlan = {
  operation: 'probe' | 'list' | 'pull' | 'put'
  executable: string
  argv: string[]
  shell: false
  timeoutMs: number
  maxStdoutBytes: number
  maxStderrBytes: number
  limits: { maxBytes: number; maxEntries: number; maxStdoutBytes: number }
  remote: string
  local: string | null
  stagingRoot: string | null
}

export type RcloneEntry = {
  id: string | null
  name: string
  type: 'file' | 'dir'
  size: number
  modTime: string | null
  hashes: { md5?: string; sha1?: string; sha256?: string }
  weakIdentity: boolean
}

export type RcloneParsedResult =
  | RclonePlan
  | { operation: 'probe'; entry: RcloneEntry }
  | { operation: 'list'; entries: RcloneEntry[]; total: number; truncated: boolean }
  | { operation: 'pull' | 'put'; transfer: { relativePath: string; completed: boolean; hashChecked: boolean; bytes?: number; sha256?: string } }

export function rclone(input: Record<string, unknown>, host?: Record<string, unknown>): RcloneParsedResult
export function planRclone(request: Record<string, unknown>, host?: Record<string, unknown>): RclonePlan
export function parseRcloneResult(request: Record<string, unknown>, outcome: Record<string, unknown>, host?: Record<string, unknown>): RcloneParsedResult
export function executeRclone(
  request: Record<string, unknown>,
  host?: Record<string, unknown>,
  options?: {
    signal?: AbortSignal
    runner?: (executable: string, argv: string[], runOptions: Record<string, unknown>, context: Record<string, unknown>) => unknown
  },
): Promise<{ ok: true; result: RcloneParsedResult } | { ok: false; error: { code: string; retryable: boolean; next: string } }>
export const ERROR_CATALOG: Readonly<Record<string, { message: string; retryable: boolean; next: string }>>
export const DEFAULT_LIMITS: Readonly<{ maxBytes: number; maxEntries: number; maxStdoutBytes: number }>

export function manifest(input: Record<string, unknown>): Record<string, unknown> & {
  manifest?: Record<string, unknown> & { packageId?: string; files?: { path: string; bytes: number; sha256: string; kind: string }[] }
  json?: string
  manifestSha256?: string
  verified?: boolean
}
export function buildManifest(input: Record<string, unknown>): ReturnType<typeof manifest>
export function parseManifest(input: unknown): Record<string, unknown>
export function verifyManifest(input: Record<string, unknown>): ReturnType<typeof manifest>
export const MANIFEST_ERRORS: Readonly<Record<string, { message: string; retryable: boolean; next: string }>>
export const DEFAULT_MANIFEST_LIMITS: Readonly<Record<string, number>>

export function exchange(input: Record<string, unknown>): {
  newState: Record<string, unknown>
  nextState: Record<string, unknown>
  status: string
  effects: Record<string, unknown>[]
  effect: Record<string, unknown> | null
  retryable: boolean
  reason: string | null
  receipt: Record<string, unknown> | null
}
export function reduceExchange(input: Record<string, unknown>): ReturnType<typeof exchange>
export const EXCHANGE_STATES: readonly string[]
export const EXCHANGE_EVENT_TYPES: readonly string[]
export const EXCHANGE_ERRORS: Readonly<Record<string, { message: string; retryable: boolean; next: string }>>

export function handoffPackage(input: Record<string, unknown>): Record<string, unknown> & {
  operation?: 'render' | 'inspect'
  files?: { path: string; kind: string; bytes: number; sha256: string; content?: string }[]
  launchText?: string
  verified?: boolean
  readyPresent?: boolean
  readyMatched?: boolean | null
  warnings?: string[]
}
export function renderHandoff(input: Record<string, unknown>): ReturnType<typeof handoffPackage>
export function inspectHandoff(input: Record<string, unknown>): ReturnType<typeof handoffPackage>
export const HANDOFF_ERRORS: Readonly<Record<string, { message: string; retryable: boolean; next: string }>>
export const DEFAULT_HANDOFF_LIMITS: Readonly<Record<string, number>>

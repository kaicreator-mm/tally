// R8.2 T04 GitHub GET-only commit/ref/head/tree read adapter over the Host's Transport.
// Reuses R8.1 GithubReadPort for branch head and compare (pagination/truncation/redirect safety),
// adds bounded commit+files metadata and git tree object readback with strict object-id checks,
// secret-redacted single-line commit summaries, bounded retry on retryable failures and an explicit
// per-HTTP-request audit hook recording method:'GET', path and HTTP status. Never issues writes.

import {createHash} from 'node:crypto'
import type {Id} from '../../../../../packages/tally-contracts/src/index.ts'
import {createGithubReadPort} from './read.ts'
import type {Answer, GithubCommit, GithubComparison, Transport} from './ports.ts'

export type GithubCommitContextFile = {
  path: string
  status: string
  previousPath: string | null
  additions: number
  deletions: number
}

export type GithubCommitContext = GithubCommit & {
  files: GithubCommitContextFile[]
  filesTruncated: boolean
}

export type GithubTreeContextEntry = {path: string, type: string}
export type GithubTreeContext = {
  sha: string
  entryCount: number
  truncated: boolean
  entries: GithubTreeContextEntry[]
}

export type GithubContextRequestRecord = {method: 'GET', path: string, status: number | null}
export type GithubContextReaderOptions = {
  timeoutMs?: number
  maxAttempts?: number
  onRequest?: (record: GithubContextRequestRecord) => void
}

export type ContextSourced<T> =
  | {ok: true, value: T, pages: number, attempts: number}
  | {ok: false, reason: Id, retryable: boolean, status: number | null, pages: number, attempts: number}

export type GithubCommitContextReader = {
  head: (repo: string, ref: string) => Promise<ContextSourced<string>>
  commit: (repo: string, sha: string) => Promise<ContextSourced<GithubCommitContext>>
  tree: (repo: string, treeSha: string) => Promise<ContextSourced<GithubTreeContext>>
  compare: (repo: string, base: string, head: string) => Promise<ContextSourced<GithubComparison>>
}

const OBJECT_ID = /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/
const REPO = /^([A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?)\/([A-Za-z0-9_.-]+)$/
const SECRET = /(?:bearer\s+\S+|gh[pousr]_[A-Za-z0-9]{10,}|github_pat_[A-Za-z0-9_]+|\bsk-[A-Za-z0-9]{12,}|token=\S*|password=\S*|-----BEGIN [A-Z ]*PRIVATE KEY)/gi
const MAX_TREE_ENTRIES_REPORTED = 200
const MAX_COMPARE_FILES_REPORTED = 500

class Unanswered extends Error {}

const isObj = (x: unknown): x is Record<string, unknown> => x !== null && typeof x === 'object' && !Array.isArray(x)
const sha256Hex = (s: string): string => createHash('sha256').update(s, 'utf8').digest('hex')
const nonNegInt = (x: unknown): number | null => (typeof x === 'number' && Number.isSafeInteger(x) && x >= 0 ? x : null)

function repoOf(input: unknown): string | null {
  if (typeof input !== 'string' || !REPO.test(input)) return null
  const parts = REPO.exec(input) as RegExpExecArray, owner = parts[1] ?? '', name = parts[2] ?? ''
  if (name === '.' || name === '..' || name.includes('..')) return null
  return owner.toLowerCase() + '/' + name
}

function branchRefPath(input: unknown): string | null {
  if (typeof input !== 'string' || input.length === 0 || input.length > 512) return null
  if (input.startsWith('-') || input.startsWith('.')) return null
  for (let i = 0; i < input.length; i++) {
    const ch = input[i]
    const code = input.charCodeAt(i)
    if (code <= 32 || code === 127 || code === 92 || ch === String.fromCharCode(63) || ch === String.fromCharCode(35)) return null
  }
  if (input.includes('..')) return null
  const path = input.startsWith('refs/') ? input.slice('refs/'.length) : input.startsWith('heads/') ? input : 'heads/' + input
  return path.split('/').map(encodeURIComponent).join('/')
}

function cleanText(input: string, max: number): string {
  const collapsed = input.replace(/[\x00-\x1f\x7f]+/g, ' ').replace(/\s+/g, ' ').trim()
  const redacted = collapsed.replace(SECRET, '[redacted]').trim()
  const sliced = redacted.slice(0, max).trim()
  return sliced.length > 0 ? sliced : '[redacted]'
}

function isoOrNull(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const t = Date.parse(value)
  return Number.isNaN(t) ? null : new Date(t).toISOString()
}

function statusFailure(status: number, headers: Record<string, string>): {reason: string, retryable: boolean, status: number} {
  if (status === 404 || status === 422) return {reason: 'NOT_FOUND', retryable: false, status}
  if (status === 401) return {reason: 'UNAUTHORIZED', retryable: false, status}
  if (status === 403) {
    if (headers['x-ratelimit-remaining'] === '0' || headers['retry-after'] !== undefined) return {reason: 'RATE_LIMITED', retryable: true, status}
    return {reason: 'FORBIDDEN', retryable: false, status}
  }
  if (status === 429) return {reason: 'RATE_LIMITED', retryable: true, status}
  return {reason: 'UNAVAILABLE', retryable: true, status}
}

type RawOk = {ok: true, body: unknown, pages: number}
type RawFail = {ok: false, reason: string, retryable: boolean, status: number | null, pages: number}
type RawOutcome = RawOk | RawFail

export function createGithubCommitContextReader(transport: Transport, options: GithubContextReaderOptions = {}): GithubCommitContextReader {
  const timeoutMs = typeof options.timeoutMs === 'number' && Number.isFinite(options.timeoutMs) && options.timeoutMs > 0 ? options.timeoutMs : 10000
  const maxAttempts = typeof options.maxAttempts === 'number' && Number.isSafeInteger(options.maxAttempts) && options.maxAttempts >= 1
    ? Math.min(5, options.maxAttempts) : 2
  const auditedTransport: Transport = async path => {
    try {
      const ans = await transport(path)
      const status = ans !== null && typeof ans === 'object' && typeof ans.status === 'number' ? ans.status : null
      options.onRequest?.({method: 'GET', path, status})
      return ans
    } catch (e) {
      options.onRequest?.({method: 'GET', path, status: null})
      throw e
    }
  }
  const port = createGithubReadPort(auditedTransport, {timeoutMs})

  async function rawGet(path: string): Promise<RawOutcome> {
    let timer: ReturnType<typeof setTimeout> | undefined
    let answer: Answer
    try {
      answer = await Promise.race([
        Promise.resolve().then(() => auditedTransport(path)),
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => reject(new Unanswered()), timeoutMs)
        }),
      ])
    } catch {
      return {ok: false, reason: 'UNREACHABLE', retryable: true, status: null, pages: 0}
    } finally {
      if (timer !== undefined) clearTimeout(timer)
    }
    if (answer === null || typeof answer !== 'object' || typeof answer.status !== 'number') {
      return {ok: false, reason: 'UNAVAILABLE', retryable: true, status: null, pages: 0}
    }
    if (answer.status !== 200) {
      const f = statusFailure(answer.status, answer.headers ?? {})
      return {ok: false, reason: f.reason, retryable: f.retryable, status: f.status, pages: 0}
    }
    try {
      return {ok: true, body: JSON.parse(answer.body) as unknown, pages: 1}
    } catch {
      return {ok: false, reason: 'MALFORMED', retryable: true, status: 200, pages: 1}
    }
  }

  async function withRetry(work: (attempt: number) => Promise<RawOutcome>): Promise<{outcome: RawOutcome, attempts: number}> {
    let last: RawOutcome = {ok: false, reason: 'UNAVAILABLE', retryable: true, status: null, pages: 0}
    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      last = await work(attempt)
      if (last.ok) return {outcome: last, attempts: attempt}
      if (!last.retryable || attempt >= maxAttempts) return {outcome: last, attempts: attempt}
    }
    return {outcome: last, attempts: maxAttempts}
  }

  const invalidResult = <T,>(): ContextSourced<T> => ({
    ok: false, reason: 'INVALID_TARGET' as Id, retryable: false, status: 422, pages: 0, attempts: 0,
  })

  const failResult = <T,>(f: {reason: string, retryable: boolean, status: number | null, pages: number}, attempts: number): ContextSourced<T> => ({
    ok: false, reason: f.reason as Id, retryable: f.retryable, status: f.status, pages: f.pages, attempts,
  })

  return {
    async head(repoInput, refInput) {
      const repo = repoOf(repoInput), refPath = branchRefPath(refInput)
      if (repo === null || refPath === null) return invalidResult()
      const got = await withRetry(async () => {
        const r = await port.head(repo, refInput)
        if (r.ok) return {ok: true, body: r.value, pages: r.pages ?? 1} as RawOk
        return {ok: false, reason: String(r.reason), retryable: r.retryable, status: r.status, pages: r.pages ?? 0} as RawFail
      })
      if (!got.outcome.ok) return failResult(got.outcome, got.attempts)
      return {ok: true, value: String(got.outcome.body), pages: got.outcome.pages, attempts: got.attempts}
    },

    async commit(repoInput, shaInput) {
      const repo = repoOf(repoInput)
      const sha = typeof shaInput === 'string' && OBJECT_ID.test(shaInput) ? shaInput.toLowerCase() : null
      if (repo === null || sha === null) return invalidResult()
      const got = await withRetry(() => rawGet('/repos/' + repo + '/commits/' + sha))
      if (!got.outcome.ok) return failResult(got.outcome, got.attempts)
      const body = got.outcome.body
      if (!isObj(body) || typeof body.sha !== 'string' || body.sha.toLowerCase() !== sha) {
        return failResult({reason: 'MALFORMED', retryable: true, status: 200, pages: 1}, got.attempts)
      }
      if (!isObj(body.commit) || !isObj(body.commit.tree)) return failResult({reason: 'MALFORMED', retryable: true, status: 200, pages: 1}, got.attempts)
      const treeShaRaw = body.commit.tree.sha
      if (typeof treeShaRaw !== 'string' || !OBJECT_ID.test(treeShaRaw)) {
        return failResult({reason: 'MALFORMED', retryable: true, status: 200, pages: 1}, got.attempts)
      }
      const parentShas: string[] = []
      if (body.parents !== undefined) {
        if (!Array.isArray(body.parents)) return failResult({reason: 'MALFORMED', retryable: true, status: 200, pages: 1}, got.attempts)
        for (const p of body.parents) {
          if (!isObj(p) || typeof p.sha !== 'string' || !OBJECT_ID.test(p.sha)) return failResult({reason: 'MALFORMED', retryable: true, status: 200, pages: 1}, got.attempts)
          parentShas.push(p.sha.toLowerCase())
        }
      }
      const message = typeof body.commit.message === 'string' ? body.commit.message : ''
      if (body.commit.message !== undefined && typeof body.commit.message !== 'string') {
        return failResult({reason: 'MALFORMED', retryable: true, status: 200, pages: 1}, got.attempts)
      }
      const committer = isObj(body.commit.committer) ? body.commit.committer : {}
      const author = isObj(body.commit.author) ? body.commit.author : {}
      const committedAt = isoOrNull(committer.date) ?? isoOrNull(author.date)

      const files: GithubCommitContextFile[] = []
      if (body.files !== undefined && !Array.isArray(body.files)) {
        return failResult({reason: 'MALFORMED', retryable: true, status: 200, pages: 1}, got.attempts)
      }
      for (const f of (Array.isArray(body.files) ? body.files : []).slice(0, 300)) {
        if (!isObj(f) || typeof f.filename !== 'string' || f.filename.length === 0 || typeof f.status !== 'string') {
          return failResult({reason: 'MALFORMED', retryable: true, status: 200, pages: 1}, got.attempts)
        }
        files.push({
          path: f.filename.slice(0, 512),
          status: f.status.slice(0, 32),
          previousPath: typeof f.previous_filename === 'string' ? f.previous_filename.slice(0, 512) : null,
          additions: nonNegInt(f.additions) ?? 0,
          deletions: nonNegInt(f.deletions) ?? 0,
        })
      }
      // GitHub omits `files` or truncates to 300 entries on very large commits; never claim full diff then.
      const filesTruncated = !Array.isArray(body.files) || body.files.length >= 300

      return {
        ok: true,
        pages: 1,
        attempts: got.attempts,
        value: {
          sha, treeSha: treeShaRaw.toLowerCase(), parentShas,
          messageDigest: sha256Hex(message),
          messageSummary: cleanText(message.split('\n')[0] ?? '', 200),
          committedAt,
          files,
          filesTruncated,
        },
      }
    },

    async tree(repoInput, treeShaInput) {
      const repo = repoOf(repoInput)
      const treeSha = typeof treeShaInput === 'string' && OBJECT_ID.test(treeShaInput) ? treeShaInput.toLowerCase() : null
      if (repo === null || treeSha === null) return invalidResult()
      const got = await withRetry(() => rawGet('/repos/' + repo + '/git/trees/' + treeSha))
      if (!got.outcome.ok) return failResult(got.outcome, got.attempts)
      const body = got.outcome.body
      if (!isObj(body) || typeof body.sha !== 'string' || body.sha.toLowerCase() !== treeSha || !Array.isArray(body.tree)) {
        return failResult({reason: 'MALFORMED', retryable: true, status: 200, pages: 1}, got.attempts)
      }
      const entries: GithubTreeContextEntry[] = []
      for (const raw of body.tree.slice(0, MAX_TREE_ENTRIES_REPORTED)) {
        if (!isObj(raw) || typeof raw.path !== 'string') continue
        entries.push({path: raw.path.slice(0, 300), type: typeof raw.type === 'string' ? raw.type : 'blob'})
      }
      return {
        ok: true, pages: 1, attempts: got.attempts,
        value: {sha: treeSha, entryCount: body.tree.length, truncated: body.truncated === true, entries},
      }
    },

    async compare(repoInput, baseInput, headInput) {
      const repo = repoOf(repoInput)
      if (repo === null || typeof baseInput !== 'string' || typeof headInput !== 'string') return invalidResult()
      const got = await withRetry(async () => {
        const r = await port.compare(repo, baseInput, headInput)
        if (r.ok) return {ok: true, body: r.value, pages: r.pages ?? 1} as RawOk
        return {ok: false, reason: String(r.reason), retryable: r.retryable, status: r.status, pages: r.pages ?? 0} as RawFail
      })
      if (!got.outcome.ok) return failResult(got.outcome, got.attempts)
      const cmp = got.outcome.body as GithubComparison
      const value: GithubComparison = {
        ...cmp,
        files: cmp.files.slice(0, MAX_COMPARE_FILES_REPORTED),
      }
      return {ok: true, value, pages: got.outcome.pages, attempts: got.attempts}
    },
  }
}

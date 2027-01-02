// Shared helpers for R11-F01 tests. Loads real Domain Elements R14.1 modules only when their
// bytes match the pinned 56fd42b0 SHA-256 digests; never substitutes fake R14 modules.
import {readFileSync,existsSync} from 'node:fs'
import {createHash} from 'node:crypto'
import {resolve,join,dirname} from 'node:path'
import {fileURLToPath,pathToFileURL} from 'node:url'
import {
  R14_PIN,R14_FILE_SHA256,R14_CAPABILITIES,
} from '../../../../../packages/tally-engineering-business/src/r11/index.ts'

export const here = dirname(fileURLToPath(import.meta.url))
export const repoRoot = resolve(here,'../../../../..')

const RELATIVE_CANDIDATES = [
  '../../domain-elements/de-r14-task-router-k3',
  '../domain-elements/de-r14-task-router-k3',
  '../../domain-elements/main',
]

export function findR14Root() {
  if (process.env.TALLY_F01_DISABLE_REAL_R14 === '1') return null
  const candidates = []
  if (process.env.TALLY_DE_R14_ROOT) candidates.push(process.env.TALLY_DE_R14_ROOT)
  for (const rel of RELATIVE_CANDIDATES) candidates.push(resolve(repoRoot,rel))
  for (const root of candidates) {
    if (!root) continue
    const files = ['core/router.mjs','core/proposal.mjs','core/task-memory.mjs',
      'core/task-policy.mjs','core/task-template.mjs','data/task-view.mjs']
    if (!files.every(rel => existsSync(join(root,'packages',rel)))) continue
    const digests = {}
    let matched = true
    for (const rel of files) {
      // Normalize CRLF -> LF so Windows checkout EOL differences never mask content identity
      // (digests are the exact SHA-256 of the git blob bytes at commit 56fd42b0).
      const text = readFileSync(join(root,'packages',rel),'utf8').replace(/\r\n/g,'\n')
      const hex = createHash('sha256').update(text,'utf8').digest('hex')
      digests[rel] = hex
      if (hex !== R14_FILE_SHA256[rel]) { matched = false; break }
    }
    if (matched) return {root,digests}
  }
  return null
}

let cachedReal = undefined
export async function loadRealR14() {
  if (cachedReal !== undefined) return cachedReal
  const found = findR14Root()
  if (!found) { cachedReal = null; return null }
  const {root,digests} = found
  const load = rel => import(pathToFileURL(join(root,'packages',rel)).href)
  const [router,proposal,memory,policy,template,data] = await Promise.all([
    load('core/router.mjs'),load('core/proposal.mjs'),load('core/task-memory.mjs'),
    load('core/task-policy.mjs'),load('core/task-template.mjs'),load('data/task-view.mjs'),
  ])
  cachedReal = {
    pin: {...R14_PIN,digests},
    digests,
    planRoutes: router.planRoutes,
    reduceProposal: proposal.reduceProposal,
    prefillValues: proposal.prefillValues,
    planMemory: memory.planMemory,
    guardTransition: policy.guardTransition,
    validateTemplate: template.validateTemplate,
    assessData: data.assessData,
  }
  return cachedReal
}

export const realR14 = await loadRealR14()
export const hasRealR14 = realR14 !== null

export function makeAuth(overrides = {}) {
  return {
    userId: 'u1',
    grantId: 'grant-1',
    epoch: 1,
    projectIds: ['p1'],
    versionId: 'v1',
    revoked: false,
    revokedRefs: [],
    ...overrides,
  }
}

// Records every physical create/open invocation so tests prove the chat state machine itself
// suppresses duplicate task creation rather than relying on mock-side Map deduplication.
export function makeTaskPort() {
  const calls = []
  return {
    calls,
    createOrGet(req) {
      calls.push({op:'create',...structuredClone(req)})
      return {taskId:req.taskId}
    },
    openExisting(req) {
      calls.push({op:'open',...structuredClone(req)})
      return {taskId:req.targetTaskId ?? req.taskId}
    },
  }
}

export const T0 = Date.parse('2026-03-01T02:00:00.000Z') // 2026-03-01 10:00 Asia/Shanghai

export const REQUIRED_CAPABILITY_NAMES = R14_CAPABILITIES

// R8.1 delta D02A-T01..T07: empty-project and unmatched-evidence handling.
// Scope: distinguish unresolved materials / read gaps from genuinely all-checked scope, carry bounded
// source-linked material briefs through reconcile -> Snapshot.suggestions -> Host next -> Web continuity,
// and keep bounded+redacted upstream GitHub excerpts that preserve gaps after char 600 (real comment W02 at 666).
// No model runs, no paid APIs, no external dispatch, no browser A/B/C journeys (D04 scope).
import test from 'node:test'
import assert from 'node:assert/strict'
import {createHash, randomUUID} from 'node:crypto'
import {mkdtempSync, mkdirSync, rmSync, writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join, dirname} from 'node:path'
import {pathToFileURL, fileURLToPath} from 'node:url'
import {createRequire} from 'node:module'

import {makeObs, makeAnchor, spec, makeEvidence, shuffled} from '../C03/fixtures.mjs'
import {reconcileContinuity, observationFactsOf} from '../../../../../packages/tally-engineering-business/src/continuity/reconcile.ts'
import {isSafeTargetHref} from '../../../../../packages/tally-engineering-business/src/continuity/intent.ts'
import {parseSnapshot, parseProposal} from '../../../../../packages/tally-contracts/src/continuity/index.ts'
import {createContinuityNextService} from '../../../../../apps/tally-host/src/continuity/next.ts'
import {createContinuityService} from '../../../../../apps/tally-host/src/continuity/service.ts'
import {createContinuityStore, scopeKeyOf} from '../../../../../apps/tally-host/src/continuity/store.ts'
import {readGithubSource, createGithubContinuitySource} from '../../../../../apps/tally-host/src/continuity/sources/github.ts'
import {createGithubReadPort} from '../../../../../apps/tally-host/src/adapters/github/read.ts'
import {createFetchTransport} from '../../../../../apps/tally-host/src/adapters/github/transport.ts'
import {openKnown} from '../../../../../apps/tally-host/src/storage/index.ts'
import {asId} from '../../../../../apps/tally-host/src/ports/index.ts'
import {registerMigrations} from '../../../../../apps/tally-host/src/routes/index.ts'
import {createSessions} from '../../../../../apps/tally-host/src/session/index.ts'
import {buildResumeModel, isInitializedSnapshot} from '../../../../../apps/tally-web/src/features/v220/continuity/client.ts'
import {
  openTempStore, makeRealSessions, seedRegistry, seedProject, serveGithubHttp, fastHasher,
} from '../C06/fixtures.mjs'
import {createFakeGithub, issueObj, commentObj} from '../C02/fake-api.mjs'
import {R8_MATERIALS as M} from '../D00/d02-r8-materials.mjs'

const sha256 = s => createHash('sha256').update(String(s), 'utf8').digest('hex')
const REPO_SLUG = M.provenance.repository // kaicreator-mm/tally
const encRepo = 'kaicreator-mm%2Ftally'
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..', '..', '..')
const WEB_DIR = join(ROOT, 'apps', 'tally-web')
const requireFromWeb = createRequire(join(WEB_DIR, 'package.json'))

const SCOPE = {
  projectId: 'proj-779',
  versionId: 'ver-r8',
  repoId: 'repo-tally',
  ref: M.provenance.branch,
}
const ANCHOR = makeAnchor({
  baseSha: M.r8SourceCommit.parentShas[0] ?? M.r8SourceCommit.sha,
  headSha: M.r8SourceCommit.sha,
  treeSha: M.r8SourceCommit.treeSha,
  planDigest: sha256('r8-d02-plan'),
  revision: 1,
})
const UNMATCHED_ACTION = 'review-candidates'
const ALL_CHECKED_RE = /任务证据当前已核对/

const inScopeTask = (taskId, scope = SCOPE, extra = {}) => spec(taskId, {
  taskKey: {projectId: scope.projectId, versionId: scope.versionId, phase: 'implementation', taskId},
  title: 'Title ' + taskId,
  ...extra,
})

function realObservations(scope = SCOPE) {
  return [
    makeObs({
      sourceKind: 'issue',
      stableId: `github:issue:${REPO_SLUG}:779`,
      scope,
      sourceRevision: M.issue.updatedAt,
      locator: `repos/${encRepo}/issues/779`,
      facts: {
        kind: 'issue', number: 779, state: M.issue.state, title: M.issue.title,
        labels: M.issue.labels, body: M.issue.body,
        updatedAt: M.issue.updatedAt, repository: REPO_SLUG,
      },
    }),
    makeObs({
      sourceKind: 'comment',
      stableId: `github:comment:${REPO_SLUG}:8043808827`,
      scope,
      sourceRevision: M.comment.updatedAt,
      locator: `repos/${encRepo}/issues/comments/8043808827`,
      facts: {
        kind: 'comment', id: 8043808827, issueNumber: 779,
        body: M.comment.body,
        updatedAt: M.comment.updatedAt, repository: REPO_SLUG,
      },
    }),
    makeObs({
      sourceKind: 'commit',
      stableId: `github:commit:${REPO_SLUG}:${M.r8SourceCommit.sha}`,
      scope,
      sourceRevision: M.r8SourceCommit.sha,
      locator: `repos/${encRepo}/commits/${M.r8SourceCommit.sha}`,
      facts: {
        kind: 'commit', sha: M.r8SourceCommit.sha, treeSha: M.r8SourceCommit.treeSha,
        parentShas: M.r8SourceCommit.parentShas, committedAt: M.r8SourceCommit.committedAt,
        messageSummary: M.r8SourceCommit.messageSummary, message: M.r8SourceCommit.message,
        changedFiles: M.r8SourceCommit.files, repository: REPO_SLUG,
      },
    }),
    makeObs({
      sourceKind: 'commit',
      stableId: `github:commit:${REPO_SLUG}:${M.evidenceCommit.sha}`,
      scope,
      sourceRevision: M.evidenceCommit.sha,
      locator: `repos/${encRepo}/commits/${M.evidenceCommit.sha}`,
      facts: {
        kind: 'commit', sha: M.evidenceCommit.sha, treeSha: M.evidenceCommit.treeSha,
        parentShas: M.evidenceCommit.parentShas, committedAt: M.evidenceCommit.committedAt,
        messageSummary: M.evidenceCommit.messageSummary, message: M.evidenceCommit.message,
        changedFiles: M.evidenceCommit.files, repository: REPO_SLUG,
      },
    }),
  ]
}

function reconcileWith(tasks, observations, extra = {}, scope = SCOPE, anchor = ANCHOR) {
  return reconcileContinuity({
    scope, anchor, observations, tasks, taskIndex: [], ads: {present: true}, ...extra,
  })
}

function snapshotOfResult(r, overrides = {}) {
  return {
    revision: r.anchor.revision, anchor: r.anchor, coverage: r.coverage,
    confirmedAt: '2026-12-25T00:05:00.000Z',
    tasks: r.snapshotTasks, activeHandoffs: [], leaseRefs: [],
    pendingDecisions: r.pendingDecisions, suggestions: r.proposal.next, previousRevision: null,
    ...overrides,
  }
}

async function nextOver(r, {scope = SCOPE, tasks = [], observations = null, snapshot = null, intent = {kind: 'continue_next', origin: 'button'}} = {}) {
  const snap = snapshot ?? snapshotOfResult(r)
  const ports = {
    service: {async state() { return snap }},
    resolveTasks: async () => tasks,
  }
  if (observations) ports.listObservations = async () => observations
  const svc = createContinuityNextService(ports, {origin: 'http://127.0.0.1:4317'})
  return svc.next(
    {actor: 'user-d02a', traceId: 'trace-d02a', request: {method: 'POST', path: '/api/v1/continuity/next', origin: 'http://127.0.0.1:4317', body: {}}},
    {
      projectId: scope.projectId, versionId: scope.versionId,
      scope: {projectId: scope.projectId, versionId: scope.versionId, repoId: scope.repoId, ref: scope.ref},
      intent, lang: 'zh',
    },
  )
}

function sourceIdFromHref(href) {
  const q = String(href ?? '').split('?')[1] ?? ''
  return new URLSearchParams(q).get('sourceId') ?? ''
}

function assertNoAllChecked(r, nx) {
  assert.ok(r.proposal.next.length > 0, 'expected non-empty next suggestions')
  assert.ok(r.proposal.next.every(n => !ALL_CHECKED_RE.test(n.label)), 'reconcile next must not claim 任务证据当前已核对: ' + JSON.stringify(r.proposal.next))
  assert.ok(nx.cards.length > 0, 'expected non-empty Host next cards')
  assert.ok(!nx.cards.some(c => ALL_CHECKED_RE.test(c.title)), 'Host next cards must not claim 任务证据当前已核对')
  assert.ok(nx.cards.every(c => !(c.ready === true && c.action === 'open-workbench')), 'Host next must not put ready open-workbench card while unresolved items exist')
}

function assertBriefShape(b) {
  assert.ok(b && typeof b === 'object', 'expected material brief object')
  assert.equal(typeof b.sourceId, 'string')
  assert.ok(b.title && typeof b.title === 'string' && b.title.length <= 120, 'title bounded non-empty: ' + JSON.stringify(b.title))
  assert.notEqual(b.title, b.sourceId, 'title must not be raw stableId')
  assert.doesNotMatch(b.title, /^github:(?:comment|issue|commit):[^ ]+\/[A-Za-z0-9_.-]+:/, 'title must not be opaque github stableId: ' + b.title)
  assert.equal(typeof b.summary, 'string')
  assert.ok(b.summary.length >= 4 && b.summary.length <= 240, 'summary bounded content excerpt: ' + b.summary.length)
  assert.notEqual(b.summary, b.sourceId)
  assert.ok(isSafeTargetHref(b.sourceHref) && b.sourceHref.includes('sourceId='), 'sourceHref is safe and source-specific: ' + String(b.sourceHref))
  assert.ok(b.externalUrl === null || (typeof b.externalUrl === 'string' && b.externalUrl.startsWith('https://github.com/') && !/\s/.test(b.externalUrl)))
  assert.ok(Array.isArray(b.possibleTaskIds) && b.possibleTaskIds.every(x => typeof x === 'string'))
  assert.equal(typeof b.reason, 'string')
  assert.ok(b.reason.length >= 4 && b.reason.length <= 200, 'reason explains why association cannot be confirmed')
  assert.equal(typeof b.nextStep, 'string')
  assert.ok(b.nextStep.length >= 4 && b.nextStep.length <= 200 && /预览|归类|核对|确认/.test(b.nextStep), 'nextStep gives actionable user guidance: ' + b.nextStep)
  assert.equal(b.taskKey, null)
  assert.equal(b.executable, false)
}

function assertMaterialCards(nx, minCount) {
  const mc = nx.cards.filter(c => c.action === UNMATCHED_ACTION)
  assert.ok(mc.length >= minCount, `expected at least ${minCount} ${UNMATCHED_ACTION} cards, got ${mc.length}`)
  const ids = mc.map(c => sourceIdFromHref(c.href))
  assert.ok(ids.every(Boolean), 'each material card href names sourceId: ' + JSON.stringify(mc.map(c => c.href)))
  assert.equal(new Set(ids).size, ids.length, 'material cards deduplicated by sourceId')
  for (const c of mc) {
    assert.equal(c.ready, false, 'unmatched material card must never be ready')
    assert.equal(c.executable, false)
    assert.equal(c.autoApplicable, false)
    assert.equal(c.title.includes('任务证据当前已核对'), false)
    assert.ok(isSafeTargetHref(c.href) && c.href.includes('sourceId='), 'card href locates source')
    assert.ok(c.summary && c.summary.trim().length > 0, 'card carries content summary')
    assert.ok(Array.isArray(c.reasons) && c.reasons.length >= 1, 'card carries reasons / guidance')
    assert.equal(c.target.href, c.href)
    assert.ok(c.c06 && c.c06.path.startsWith('/api/v1/continuity/') && !/dispatch|run|execute/i.test(c.c06.path))
  }
  assert.equal(nx.readOnly, true)
  assert.equal(nx.dispatched, false)
  assert.equal(nx.executed, false)
  return mc
}

// Verified task setup (independent verifier receipt bound to anchor commit+tree, all criteria pass).
function verifiedFixture(scope = SCOPE, taskId = 'T_VER', anchor = ANCHOR) {
  const t = inScopeTask(taskId, scope, {criteria: ['crit-a']})
  const ev = makeEvidence({
    evidenceId: 'ev-ver-' + taskId, taskKey: t.taskKey, criterionId: 'crit-a',
    sourceSha: anchor.headSha, treeSha: anchor.treeSha, result: 'PASS', kind: 'RECEIPT',
  })
  return {t, ev}
}

let ssrPromise = null
function renderResume(props) {
  ssrPromise ??= (async () => {
    const {buildSync} = requireFromWeb('esbuild')
    const cacheRoot = join(WEB_DIR, 'node_modules', '.cache')
    mkdirSync(cacheRoot, {recursive: true})
    const dir = mkdtempSync(join(cacheRoot, 'd02a-ssr-'))
    process.on('exit', () => { try { rmSync(dir, {recursive: true, force: true}) } catch {} })
    const entry = join(dir, 'entry.tsx')
    writeFileSync(entry, 'export {ContinuityResume} from ' + JSON.stringify(join(WEB_DIR, 'src/features/v220/continuity/Resume.tsx').replaceAll('\\', '/')) + ';\n', 'utf8')
    const outfile = join(dir, 'views.mjs')
    buildSync({
      entryPoints: [entry], outfile, bundle: true, write: true,
      format: 'esm', platform: 'node', jsx: 'automatic', logLevel: 'silent',
      external: ['react', 'react/jsx-runtime', 'react-dom', 'react-dom/server'],
      nodePaths: [join(WEB_DIR, 'node_modules')],
    })
    const reactHref = pathToFileURL(requireFromWeb.resolve('react')).href
    const serverHref = pathToFileURL(requireFromWeb.resolve('react-dom/server')).href
    const [mod, react, server] = await Promise.all([import(pathToFileURL(outfile).href), import(reactHref), import(serverHref)])
    const createElement = react.createElement ?? react.default.createElement
    const renderToStaticMarkup = server.renderToStaticMarkup ?? server.default.renderToStaticMarkup
    return {mod, createElement, renderToStaticMarkup}
  })()
  return ssrPromise.then(b => b.renderToStaticMarkup(b.createElement(b.mod.ContinuityResume, props)))
}

// --- D02A-T01: 0任务0材料 (distinguished from 0任务有材料) ---------------------------------------

test('D02A-T01 0 tasks 0 materials is genuinely all-checked while 0 tasks with materials is not', async () => {
  const r0 = reconcileWith([], [], {})
  assert.equal(r0.proposal.unmatched.length, 0)
  assert.equal(r0.candidates.length, 0)
  assert.equal(r0.snapshotTasks.length, 0)
  assert.ok(r0.proposal.next.some(n => n.action === 'open-workbench' && ALL_CHECKED_RE.test(n.label)), '0/0 with complete coverage and zero unmatched may report all-checked')
  const nx0 = await nextOver(r0)
  assert.equal(nx0.cards[0].action, 'open-workbench')
  assert.equal(nx0.cards[0].ready, true)
  assert.equal(r0.snapshotTasks.some(t => t.progress === 'VERIFIED'), false)

  // Same 0 tasks, now with materials: conclusion must flip to unresolved materials, never ready all-checked.
  const r1 = reconcileWith([], realObservations(), {})
  assert.equal(r1.proposal.unmatched.length, 4)
  const nx1 = await nextOver(r1)
  assertNoAllChecked(r1, nx1)
  assert.notEqual(r1.proposal.next[0].action, 'open-workbench')
  assert.notEqual(nx1.cards[0].action, 'open-workbench')
  assert.equal(nx1.cards[0].ready, false)
  assert.equal(r1.candidates.length, 4)
  for (const c of r1.candidates) assertBriefShape(c)
})

// --- D02A-T02: 0任务有材料 full brief channel + cross-project isolation + Web continuity section -----

test('D02A-T02 0 tasks with 4 unmatched materials exposes source links, summary, possible work, reason and next action across reconcile/next/Web and isolates foreign scope', async () => {
  const obs = realObservations()
  const r = reconcileWith([], obs, {})
  assert.equal(r.proposal.matches.length, 0)
  assert.equal(r.proposal.unmatched.length, 4)
  assert.equal(r.skippedSources.length, 0)
  assert.equal(r.candidates.length, 4)
  for (const c of r.candidates) assertBriefShape(c)

  const bySource = new Map(r.candidates.map(c => [c.sourceId, c]))
  const issueBrief = bySource.get(`github:issue:${REPO_SLUG}:779`)
  const commentBrief = bySource.get(`github:comment:${REPO_SLUG}:8043808827`)
  const srcCommitBrief = bySource.get(`github:commit:${REPO_SLUG}:${M.r8SourceCommit.sha}`)
  assert.ok(issueBrief && commentBrief && srcCommitBrief)
  assert.equal(issueBrief.externalUrl, 'https://github.com/kaicreator-mm/tally/issues/779')
  assert.ok(commentBrief.externalUrl && commentBrief.externalUrl.startsWith('https://github.com/kaicreator-mm/tally/') && commentBrief.externalUrl.includes('8043808827'))
  assert.equal(srcCommitBrief.externalUrl, `https://github.com/kaicreator-mm/tally/commit/${M.r8SourceCommit.sha}`)
  assert.ok(issueBrief.summary.includes('R8') || issueBrief.title.includes('R8'), 'issue summary/title reflects real content')

  // Stable suggestion channel in proposal.next (the only list persisted on Snapshot.suggestions).
  const matSugg = r.proposal.next.filter(n => n.action === UNMATCHED_ACTION)
  assert.equal(matSugg.length, 4)
  for (const s of matSugg) {
    assert.ok(isSafeTargetHref(s.href) && sourceIdFromHref(s.href).length > 0, 'suggestion href carries sourceId: ' + String(s.href))
    assert.ok(bySource.has(sourceIdFromHref(s.href)))
    assert.ok(s.label.length > 0 && s.label.length <= 200)
  }

  // Host next without listObservations (pure Snapshot channel) and with listObservations (enriched channel).
  const nxBare = await nextOver(r)
  assertNoAllChecked(r, nxBare)
  assertMaterialCards(nxBare, 4)
  const nxEnriched = await nextOver(r, {observations: obs})
  assertNoAllChecked(r, nxEnriched)
  const mc = assertMaterialCards(nxEnriched, 4)
  assert.ok(!JSON.stringify(nxEnriched).includes('ghp_'))
  const commentCard = mc.find(c => sourceIdFromHref(c.href) === commentBrief.sourceId)
  assert.ok(commentCard)
  const cardText = JSON.stringify(commentCard)
  assert.ok(cardText.includes('R8'), 'next card carries material content summary from observation')
  assert.ok(cardText.includes('github.com/'), 'next card exposes traceable external source link')

  // Web continuity view-model + SSR render all 5 required fields from real next cards.
  const snap = snapshotOfResult(r)
  assert.equal(parseSnapshot(snap).ok, true, 'snapshot with material suggestions passes C01 parseSnapshot')
  const model = buildResumeModel({state: snap, nextResult: nxEnriched, tasks: []})
  assert.ok(Array.isArray(model.unmatchedMaterials), 'buildResumeModel exposes unmatchedMaterials view-model')
  assert.equal(model.unmatchedMaterials.length, 4)
  const html = await renderResume({scope: SCOPE, lang: 'zh-CN', autoLoad: false, showActions: false, initialState: snap, initialNext: nxEnriched})
  assert.ok(html.includes('data-testid="resume-unmatched-materials"'), 'Resume renders unmatched materials section')
  assert.ok(html.includes(commentBrief.sourceHref.split('&')[0]), 'rendered material link targets source route')
  assert.ok(html.includes(encodeURIComponent(commentBrief.sourceId)) || html.includes(commentBrief.sourceId), 'rendered section includes comment sourceId link target')
  assert.ok(html.includes('可能关联工作') || html.includes('相关工作'), 'renders possible related work label')
  assert.ok(html.includes('无法确认') || html.includes('未确认原因') || html.includes('原因'), 'renders unconfirmed reason')

  // Cross-project isolation: foreign scope quarantines all 4 and creates zero candidates/material suggestions.
  const foreignScope = {projectId: 'proj-foreign', versionId: 'ver-foreign', repoId: 'repo-foreign', ref: 'main'}
  const cross = reconcileWith([inScopeTask('W02', foreignScope)], obs, {}, foreignScope)
  assert.equal(cross.proposal.matches.length, 0)
  assert.equal(cross.proposal.unmatched.length, 0)
  assert.equal(cross.candidates.length, 0)
  assert.equal(cross.skippedSources.length, 4)
  assert.ok(cross.proposal.next.every(n => !sourceIdFromHref(n.href)))
  // Stored observation list port leaking foreign rows into next must also be ignored by scope filter.
  const nxMixed = await nextOver(r, {observations: [...obs.map(o => ({...o, scope: foreignScope})), ...obs]})
  const mcMixed = nxMixed.cards.filter(c => c.action === UNMATCHED_ACTION)
  const mixedIds = mcMixed.map(c => sourceIdFromHref(c.href))
  assert.equal(new Set(mixedIds).size, mixedIds.length, 'duplicate/foreign observations never duplicate cards')
})

// --- D02A-T03: 上游GitHub facts正文摘要 bounded+脱敏 + 666字后缺口保留 + reconcile读取body/text/excerpt ---

test('D02A-T03 upstream GitHub excerpt is bounded+redacted, keeps char-666 W02 gap, and reconcile reads body/text/excerpt without opaque titles', async () => {
  const augmentedCommentBody = M.comment.body + '\n补充配置 token=ghp_1234567890abcdef1234 密码 password=topsecret9988（本段在666字之后）'
  assert.ok(M.comment.body.indexOf('0.11.11') >= 666, 'precondition: real W02 gap is after char 666')

  // 1) Real readGithubSource via real GitHub read port + in-process fake transport (no network).
  const fakeRepo = 'acme/widgets'
  const fake = createFakeGithub({
    refs: {'heads/main': M.r8SourceCommit.sha},
    issues: [issueObj(779, {title: M.issue.title, body: M.issue.body, updated_at: M.issue.updatedAt})],
    pulls: [],
    comments: [commentObj(8043808827, 779, {body: augmentedCommentBody, updated_at: M.comment.updatedAt})],
  })
  fake.addCommit(M.r8SourceCommit.sha, M.r8SourceCommit.treeSha, M.r8SourceCommit.message, [], M.r8SourceCommit.committedAt)
  const scopeGh = {...SCOPE, ref: 'main'}
  const res = await readGithubSource(createGithubReadPort(fake.transport, {perPage: 50}), {
    scope: scopeGh, repository: fakeRepo, includeLists: true, includeDependencies: true,
  }, {now: () => '2026-12-25T00:05:00.000Z'})
  assert.equal(res.coverage.status, 'complete')

  const commentObs = res.observations.find(o => o.sourceKind === 'comment' && String(o.stableId).includes('8043808827'))
  const issueObs = res.observations.find(o => o.sourceKind === 'issue' && String(o.stableId).includes(':779'))
  assert.ok(commentObs && issueObs, 'real github source emitted comment and issue observations')
  const cf = observationFactsOf(commentObs)
  const if_ = observationFactsOf(issueObs)
  assert.ok(cf && if_)
  assert.equal(typeof cf.excerpt, 'string', 'comment facts carries bounded excerpt field')
  assert.ok(cf.excerpt.length > 0 && cf.excerpt.length <= 560 && cf.excerpt.length < augmentedCommentBody.length,
    'excerpt is bounded, well under 600 cap and shorter than full body: ' + (cf.excerpt ?? '').length)
  assert.ok(cf.excerpt.includes('W02') && cf.excerpt.includes('0.11.11'), 'excerpt preserves later W02 0.11.11 gap beyond char 600: ' + cf.excerpt)
  assert.ok(!cf.excerpt.includes('ghp_') && !cf.excerpt.includes('topsecret9988'), 'excerpt redacts secrets')
  assert.ok(!JSON.stringify(commentObs).includes('ghp_') && !JSON.stringify(commentObs).includes('topsecret9988'), 'whole observation is secret-free')
  assert.ok(typeof if_.excerpt === 'string' && if_.excerpt.length > 0 && if_.excerpt.length <= 560, 'issue facts excerpt bounded')

  // Reconcile over real production observations: candidate summary/title surfaces excerpt (with 0.11.11 gap).
  const rProd = reconcileWith([], res.observations, {}, scopeGh)
  const commentCand = rProd.candidates.find(c => c.sourceId === String(commentObs.stableId))
  assert.ok(commentCand, 'production comment is an unmatched candidate')
  assertBriefShape(commentCand)
  assert.ok(commentCand.title.includes('R8') || commentCand.summary.includes('0.11.11') || commentCand.summary.includes('R8'), 'candidate title/summary uses content, not opaque stableId')
  assert.ok(commentCand.summary.includes('0.11.11') && commentCand.summary.includes('W02'), 'reconcile summary reads facts.excerpt so char-666 W02 0.11.11 gap is visible: ' + commentCand.summary)

  // 2) Explicit body / text / excerpt fields all read correctly by reconcile candidate title & summary.
  const bodyObs = makeObs({
    sourceKind: 'comment', stableId: `github:comment:${REPO_SLUG}:910001`, scope: SCOPE, sourceRevision: 'rev-b1',
    facts: {kind: 'comment', id: 910001, issueNumber: 779, body: '审查意见：仅 W02 SDK 原包摘要测试缺少原始 0.11.11 tgz，无法确认验收通过', repository: REPO_SLUG},
  })
  const textObs = makeObs({
    sourceKind: 'comment', stableId: `github:comment:${REPO_SLUG}:910002`, scope: SCOPE, sourceRevision: 'rev-t1',
    facts: {kind: 'comment', id: 910002, issueNumber: 779, text: 'text 字段说明：缺少原始 SDK 压缩包摘要校验文件', repository: REPO_SLUG},
  })
  const exObs = makeObs({
    sourceKind: 'comment', stableId: `github:comment:${REPO_SLUG}:910003`, scope: SCOPE, sourceRevision: 'rev-e1',
    facts: {kind: 'comment', id: 910003, issueNumber: 779, excerpt: 'excerpt 摘要：缺少 kaicreator-domain-harness-0.11.11.tgz 原包', repository: REPO_SLUG},
  })
  const rFields = reconcileWith([], [bodyObs, textObs, exObs], {})
  assert.equal(rFields.candidates.length, 3)
  const cBody = rFields.candidates.find(c => c.sourceId === String(bodyObs.stableId))
  const cText = rFields.candidates.find(c => c.sourceId === String(textObs.stableId))
  const cEx = rFields.candidates.find(c => c.sourceId === String(exObs.stableId))
  for (const c of [cBody, cText, cEx]) assertBriefShape(c)
  assert.ok((cBody.title + ' ' + cBody.summary).includes('0.11.11'), 'reads facts.body: ' + cBody.title + ' / ' + cBody.summary)
  assert.ok((cText.title + ' ' + cText.summary).includes('SDK'), 'reads facts.text: ' + cText.title + ' / ' + cText.summary)
  assert.ok((cEx.title + ' ' + cEx.summary).includes('0.11.11.tgz'), 'reads facts.excerpt: ' + cEx.title + ' / ' + cEx.summary)

  // 3) Port supplying pre-extracted excerpt field is forwarded bounded+redacted by github.ts.
  const portWithExcerpt = {
    ...createGithubReadPort(fake.transport, {perPage: 50}),
  }
  const origComment = portWithExcerpt.comment.bind(portWithExcerpt)
  portWithExcerpt.comment = async (repo, id) => {
    const out = await origComment(repo, id)
    if (out.ok) return {...out, value: {...out.value, excerpt: '端口自带摘要：缺少原始 0.11.11 tgz（含 token=abcdefsecret123456）'}}
    return out
  }
  const resEx = await readGithubSource(portWithExcerpt, {
    scope: scopeGh, repository: fakeRepo, sources: [{kind: 'comment', commentId: 8043808827, repository: fakeRepo}], includeLists: false, includeDependencies: false,
  }, {now: () => '2026-12-25T00:05:00.000Z'})
  const exObsSrc = resEx.observations.find(o => o.sourceKind === 'comment')
  assert.ok(exObsSrc)
  const exf = observationFactsOf(exObsSrc)
  assert.ok(exf && typeof exf.excerpt === 'string' && exf.excerpt.includes('0.11.11') && !exf.excerpt.includes('abcdefsecret'), 'github.ts forwards bounded sanitized port excerpt: ' + JSON.stringify(exf))
})

// --- D02A-T04: 已有任务全未匹配 + 部分匹配（证据/进度独立） ------------------------------------------

test('D02A-T04 tasks all unmatched and partially matched scopes surface pending materials without claiming all-checked or auto-VERIFIED', async () => {
  const tasks = [inScopeTask('T_ALPHA', SCOPE, {title: 'Zeta standalone alpha'}), inScopeTask('T_BETA', SCOPE, {title: 'Omega standalone beta'})]
  const rAll = reconcileWith(tasks, realObservations(), {})
  assert.equal(rAll.proposal.matches.length, 0)
  assert.equal(rAll.proposal.unmatched.length, 4)
  assert.ok(rAll.snapshotTasks.every(s => s.progress !== 'VERIFIED' && s.evidenceIds.length === 0), 'materials alone never mark tasks VERIFIED')
  const nxAll = await nextOver(rAll, {tasks, observations: realObservations()})
  assertNoAllChecked(rAll, nxAll)
  assert.notEqual(nxAll.cards[0].ready, true)
  assert.ok(rAll.proposal.next.some(n => n.action === UNMATCHED_ACTION && sourceIdFromHref(n.href)))
  assert.equal(rAll.candidates.length, 4)
  for (const c of rAll.candidates) assertBriefShape(c)

  // Partial match: one task VERIFIED by independent receipt + explicitly linked commit, another task open, one unmatched comment.
  const {t: tVer, ev} = verifiedFixture(SCOPE, 'T_DONE')
  const tOpen = inScopeTask('T_OPEN', SCOPE, {title: 'Unrelated open item'})
  const obs = realObservations()
  const matchedCommit = obs[2]
  const unmatchedComment = makeObs({
    sourceKind: 'comment', stableId: `github:comment:${REPO_SLUG}:920001`, scope: SCOPE, sourceRevision: 'rev-u1',
    facts: {kind: 'comment', id: 920001, issueNumber: 780, text: '补充背景说明：非本版本任务交付回执，等待人工核对归属', repository: REPO_SLUG},
  })
  const rPart = reconcileWith([tVer, tOpen], [matchedCommit, unmatchedComment], {
    explicitLinks: [{sourceId: String(matchedCommit.stableId), taskKey: tVer.taskKey}],
    evidence: [ev],
  })
  assert.ok(rPart.proposal.unmatched.includes(String(unmatchedComment.stableId)), 'unmatched comment remains in proposal.unmatched')
  const verRow = rPart.snapshotTasks.find(s => s.taskKey.taskId === 'T_DONE')
  assert.equal(verRow.progress, 'VERIFIED', 'genuinely verified task stays VERIFIED (progress independent of other unmatched sources)')
  assert.equal(verRow.reconciliation, 'CURRENT')
  assert.ok(verRow.evidenceIds.includes('ev-ver-T_DONE'))
  const openRow = rPart.snapshotTasks.find(s => s.taskKey.taskId === 'T_OPEN')
  assert.notEqual(openRow.progress, 'VERIFIED')
  const nxPart = await nextOver(rPart, {tasks: [tVer, tOpen], observations: [matchedCommit, unmatchedComment]})
  assertNoAllChecked(rPart, nxPart)
  assert.equal(nxPart.cards[0].ready, false)
  assert.ok(rPart.proposal.next.some(n => n.action === UNMATCHED_ACTION && sourceIdFromHref(n.href) === String(unmatchedComment.stableId)), 'partial match still offers actionable unmatched-material suggestion')
  const partCand = rPart.candidates.find(c => c.sourceId === String(unmatchedComment.stableId))
  assertBriefShape(partCand)
})

// --- D02A-T05: 已验证仍有无关联材料 ---------------------------------------------------------------

test('D02A-T05 all existing tasks VERIFIED+CURRENT but unrelated unmatched materials still block all-checked and ready/no-blockers first cards', async () => {
  const {t: tVer, ev} = verifiedFixture(SCOPE, 'T_ALL_DONE')
  const stray1 = makeObs({
    sourceKind: 'comment', stableId: `github:comment:${REPO_SLUG}:930001`, scope: SCOPE, sourceRevision: 'rev-s1',
    facts: {kind: 'comment', id: 930001, issueNumber: 888, text: '另一独立模块的现场记录摘录：与已核对任务无显式关联', repository: REPO_SLUG},
  })
  const stray2 = makeObs({
    sourceKind: 'report', stableId: 'report-stray-d02a-2', scope: SCOPE, sourceRevision: 'rev-s2', locator: 'reports/stray-d02a-2',
    changeSummary: '外部现场笔记：未指明任务编号或提交关联的一段观察记录',
  })
  const r = reconcileWith([tVer], [stray1, stray2], {evidence: [ev]})
  assert.equal(r.snapshotTasks[0].progress, 'VERIFIED', 'precondition: task genuinely VERIFIED')
  assert.equal(r.snapshotTasks[0].reconciliation, 'CURRENT')
  assert.equal(r.proposal.conflicts.length, 0)
  assert.equal(r.coverage.status, 'complete')
  assert.equal(r.proposal.unmatched.length, 2)
  assert.equal(r.candidates.length, 2)
  for (const c of r.candidates) assertBriefShape(c)

  const nx = await nextOver(r, {tasks: [tVer], observations: [stray1, stray2]})
  assertNoAllChecked(r, nx)
  assert.equal(nx.cards[0].ready, false)
  assert.notEqual(nx.cards[0].action, 'open-workbench')
  assertMaterialCards(nx, 2)

  // Blockers intent must not report clean "no-blockers" ready card while unresolved materials exist.
  const nxBlockers = await nextOver(r, {tasks: [tVer], observations: [stray1, stray2], intent: 'view_blockers'})
  assert.equal(nxBlockers.cards.some(c => c.kind === 'no-blockers' && c.ready === true), false, 'view_blockers must not emit ready no-blockers card with unresolved materials')
  assert.ok(nxBlockers.cards.some(c => c.action === UNMATCHED_ACTION && c.ready === false), 'view_blockers surfaces unresolved material items as non-ready blockers')
})

// --- D02A-T06: 来源不完整（截断/不可见/重复源冲突读取缺口） ------------------------------------------

test('D02A-T06 incomplete source coverage or source read gaps never show all-checked or put ready all-checked card first', async () => {
  const {t: tVer, ev} = verifiedFixture(SCOPE, 'T_VER_COV')
  const partialCov = {status: 'partial', truncated: true, invisible: [], deleted: [], drafts: [], gaps: ['PAGINATION_INCOMPLETE']}
  const rTrunc = reconcileWith([tVer], [], {evidence: [ev], coverage: partialCov})
  assert.equal(rTrunc.coverage.status, 'partial')
  assert.equal(rTrunc.proposal.unmatched.length, 0, 'this case isolates read gap from unmatched materials')
  assert.notEqual(rTrunc.snapshotTasks[0].progress, 'VERIFIED', 'incomplete coverage blocks VERIFIED')
  assert.ok(rTrunc.proposal.next.some(n => n.action === 'reconcile-sources'))
  assertNoAllChecked(rTrunc, await nextOver(rTrunc, {tasks: [tVer]}))
  const nxTrunc = await nextOver(rTrunc, {tasks: [tVer]})
  assert.equal(nxTrunc.cards[0].ready, false)
  assert.equal(nxTrunc.cards[0].action, 'reconcile-sources')

  // Invisible resources read gap with zero tasks.
  const rInvis = reconcileWith([], [], {coverage: {status: 'partial', truncated: false, invisible: ['github:issue:acme/widgets:9'], deleted: [], drafts: [], gaps: ['FORBIDDEN']}})
  assertNoAllChecked(rInvis, await nextOver(rInvis))
  assert.equal((await nextOver(rInvis)).cards[0].ready, false)

  // Stale/pre-fix Snapshot that stored a ready all-checked open-workbench suggestion while coverage is partial.
  const staleSnap = snapshotOfResult(rTrunc, {
    suggestions: [{action: 'open-workbench', label: '任务证据当前已核对；执行仍请走既有 claim/dispatch 入口', href: '#/workbench'}],
  })
  const nxStale = await nextOver(rTrunc, {snapshot: staleSnap, tasks: [tVer]})
  assert.ok(!nxStale.cards.some(c => ALL_CHECKED_RE.test(c.title)), 'stale all-checked suggestion suppressed when snapshot coverage is incomplete')
  assert.equal(nxStale.cards[0].ready, false, 'first card not a ready all-checked navigation card when read gaps exist')

  // Duplicate source conflict (same stableId, differing digest) with 0 unmatched and VERIFIED task is a source consistency gap.
  const obsDupA = makeObs({
    sourceKind: 'comment', stableId: `github:comment:${REPO_SLUG}:940001`, scope: SCOPE, sourceRevision: '2026-12-25T01:00:00Z',
    facts: {kind: 'comment', id: 940001, issueNumber: 777, text: '版本A内容'}, digest: sha256('dup-a'),
  })
  const obsDupB = makeObs({
    sourceKind: 'comment', stableId: `github:comment:${REPO_SLUG}:940001`, scope: SCOPE, sourceRevision: '2026-12-25T01:00:00Z',
    facts: {kind: 'comment', id: 940001, issueNumber: 777, text: '版本B内容（修订）'}, digest: sha256('dup-b'),
  })
  const {t: tV2, ev: ev2} = verifiedFixture(SCOPE, 'T_VER_DUP')
  const rDupConflict = reconcileWith([tV2], [obsDupA, obsDupB], {
    evidence: [ev2], explicitLinks: [{sourceId: String(obsDupA.stableId), taskKey: tV2.taskKey}],
  })
  assert.ok(rDupConflict.gaps.includes('DUPLICATE_SOURCE_OBSERVATIONS'), 'precondition: duplicate digest conflict recorded')
  assert.equal(rDupConflict.proposal.unmatched.length, 0)
  const nxDup = await nextOver(rDupConflict, {tasks: [tV2]})
  assertNoAllChecked(rDupConflict, nxDup)
  assert.equal(nxDup.cards[0].ready, false)
  assert.notEqual(rDupConflict.snapshotTasks[0].progress === 'VERIFIED' && nxDup.cards[0].ready === true, true)
})

// --- D02A-T07: 重复导入稳定去重 + 跨项目隔离 + 真实Host来源/快照恢复/重启/重复同步/restore ----------------

test('D02A-T07 repeated imports dedupe stably and real Host local source/snapshot recovery survives restart, repeated sync and restore without cross-project leakage', async t => {
  const obs = realObservations()
  const once = reconcileWith([], obs, {})
  const triple = reconcileWith([], [...obs, ...obs, ...obs], {})
  assert.deepEqual(triple, once, 'exact duplicate observations in input give byte-identical reconcile result')
  assert.deepEqual(reconcileWith([], shuffled([...obs, ...obs], 41), {}), once, 'shuffled duplicate observations also byte-identical')
  assert.equal(new Set(triple.proposal.unmatched).size, triple.proposal.unmatched.length)
  assert.equal(new Set(triple.candidates.map(c => c.candidateId)).size, 4)
  assert.equal(new Set(triple.candidates.map(c => c.sourceId)).size, 4)

  // Real Host: real SQLite Store, real sessions, real readGithubSource over loopback HTTP transport, real C06 service & C07 next.
  const GH_REPO = 'acme/widgets'
  const branchRef = 'task/tally-i779-r8-web-element-adoption'
  const H = M.r8SourceCommit.sha, T = M.r8SourceCommit.treeSha
  const fake = createFakeGithub({
    refs: {['heads/' + branchRef]: H},
    issues: [issueObj(779, {title: M.issue.title, body: M.issue.body, updated_at: M.issue.updatedAt})],
    pulls: [],
    comments: [commentObj(8043808827, 779, {body: M.comment.body, updated_at: M.comment.updatedAt})],
  })
  fake.addCommit(H, T, M.r8SourceCommit.message, M.r8SourceCommit.parentShas, M.r8SourceCommit.committedAt)
  const ghHttp = await serveGithubHttp(fake)
  t.after(() => ghHttp.close())

  const migs = registerMigrations()
  const {store, directory} = openTempStore(t, {migrations: migs})
  const baseSession = makeRealSessions(store)
  const alice = await baseSession.login('alice', true)
  seedRegistry(store, {repoId: 'repo-tally', repoName: GH_REPO, rootRef: 'ws-main'})
  seedProject(store, {projectId: 'p-r8-d02a', versionId: 'v-r8', repoId: 'repo-tally', rootRef: 'ws-main', owner: alice.accountId})

  const makeGithubSource = () => createGithubContinuitySource(
    createGithubReadPort(createFetchTransport({baseUrl: ghHttp.origin, authorization: async () => null}), {perPage: 50}),
    {now: () => '2026-12-25T00:06:00.000Z'},
  )
  const makeHostStack = (st, sess) => {
    const svc = createContinuityService({
      store: st, sessions: sess.sessions, projects: sess.ports.projects, repositories: sess.ports.repositories, approvedRoots: sess.ports.approvedRoots,
      github: makeGithubSource(), resolveTasks: () => [], clock: () => '2026-12-25T00:06:00.000Z',
    }, {origin: 'http://127.0.0.1:4179'})
    const nextSvc = createContinuityNextService({
      service: svc, sessions: sess.sessions, resolveTasks: async () => [],
      listObservations: (_subject, sc) => createContinuityStore(st).listObservations(scopeKeyOf(sc)),
    }, {origin: 'http://127.0.0.1:4179'})
    return {svc, nextSvc}
  }

  const scopeIn = {projectId: 'p-r8-d02a', versionId: 'v-r8', repoId: 'repo-tally', ref: branchRef}
  const h1 = makeHostStack(store, baseSession)
  const wctx1 = (body, path = '/api/v1/continuity/preview') => baseSession.ctxFor(alice, {method: 'POST', path, body})
  const rctx1 = () => baseSession.ctxFor(alice, {method: 'GET', path: '/api/v1/continuity/state'})

  const p1 = await h1.svc.preview(wctx1({}), {...scopeIn, local: false, github: {includeLists: true, includeDependencies: false}})
  assert.equal(parseProposal(p1).ok, true)
  const commentSid = `github:comment:${GH_REPO}:8043808827`
  const issueSid = `github:issue:${GH_REPO}:779`
  assert.ok(p1.unmatched.map(String).includes(commentSid), 'comment unmatched in real Host preview: ' + JSON.stringify(p1.unmatched))
  assert.ok(p1.unmatched.map(String).includes(issueSid))
  assert.ok(p1.next.some(n => n.action === UNMATCHED_ACTION))
  assert.ok(!p1.next.some(n => ALL_CHECKED_RE.test(n.label)))

  const snap1 = await h1.svc.apply(wctx1({}, '/api/v1/continuity/apply'), {
    ...scopeIn, previewId: p1.previewId, sourceDigest: p1.sourceDigest, expectedRevision: p1.expectedRevision, requestId: 'd02a-real-apply-1',
  })
  assert.equal(snap1.revision, 1)
  assert.ok(snap1.suggestions.some(s => s.action === UNMATCHED_ACTION), 'Snapshot.suggestions carries material review channel')
  const countCommentRows = st => Number(st.select('SELECT count(*) AS n FROM continuity_observations WHERE scope_key=? AND stable_id=?', [scopeKeyOf({...scopeIn}), commentSid], 10)[0].n)
  assert.equal(countCommentRows(store), 1)

  // Restart: close Store, reopen SQLite via openKnown, rebuild sessions/service/next and query through real session auth.
  store.close()
  const re = openKnown({directory, namespace: 'tally', migrations: migs})
  assert.equal(re.kind, 'opened', JSON.stringify(re))
  t.after(() => { try { re.store.close() } catch {} })
  const sess2 = makeRealSessions(re.store)
  const alice2 = await sess2.login('alice', false)
  const h2 = makeHostStack(re.store, sess2)
  const wctx2 = (body, path = '/api/v1/continuity/preview') => sess2.ctxFor(alice2, {method: 'POST', path, body})
  const rctx2 = () => sess2.ctxFor(alice2, {method: 'GET', path: '/api/v1/continuity/state'})

  const stAfterRestart = await h2.svc.state(rctx2(), {...scopeIn})
  assert.deepEqual(stAfterRestart, snap1, 'confirmed Snapshot recovered identically after real SQLite reopen')
  assert.equal(isInitializedSnapshot(stAfterRestart), true)

  const nextAfterRestart = await h2.nextSvc.next(wctx2({}, '/api/v1/continuity/next'), {
    ...scopeIn, intent: {kind: 'continue_next', origin: 'button'}, lang: 'zh',
  })
  assert.equal(nextAfterRestart.status, 'ok')
  assert.equal(nextAfterRestart.cards[0].ready, false)
  assert.ok(!nextAfterRestart.cards.some(c => ALL_CHECKED_RE.test(c.title)))
  const mcRestart = assertMaterialCards(nextAfterRestart, 2)
  const commentCard = mcRestart.find(c => sourceIdFromHref(c.href) === commentSid)
  assert.ok(commentCard, 'comment material card present after restart')
  assert.ok(JSON.stringify(commentCard).includes('R8') && JSON.stringify(commentCard).includes('0.11.11'),
    'persisted observation excerpt (with char-666 0.11.11 gap) recovers from Store into next card after restart: ' + JSON.stringify({summary: commentCard.summary, reasons: commentCard.reasons}))

  // Repeated sync with includeLists=false (incremental read returns no issue/comment items): still-unresolved materials are not lost and not duplicated.
  const p2 = await h2.svc.preview(wctx2({}), {...scopeIn, expectedRevision: snap1.revision, local: false, github: {includeLists: false, includeDependencies: false}})
  assert.ok(new Set(p2.unmatched.map(String)).size === p2.unmatched.length, 'repeated preview unmatched IDs deduplicated')
  assert.ok(p2.unmatched.map(String).includes(commentSid), 'still-unresolved stored comment material not silently dropped on incremental sync with empty issue/comment delta')
  assert.ok(!p2.next.some(n => ALL_CHECKED_RE.test(n.label)))
  const matNextIds = p2.next.filter(n => n.action === UNMATCHED_ACTION).map(n => sourceIdFromHref(n.href))
  assert.equal(new Set(matNextIds).size, matNextIds.length, 'repeated preview material suggestions deduplicated by source')

  // Exact repeated import of identical content does not duplicate continuity_observations rows.
  const p2Full = await h2.svc.preview(wctx2({}), {...scopeIn, expectedRevision: snap1.revision, local: false, github: {includeLists: true, includeDependencies: false}})
  const snap2 = await h2.svc.apply(wctx2({}, '/api/v1/continuity/apply'), {
    ...scopeIn, previewId: p2Full.previewId, sourceDigest: p2Full.sourceDigest, expectedRevision: p2Full.expectedRevision, requestId: 'd02a-real-apply-2',
  })
  assert.equal(snap2.revision, 2)
  assert.equal(countCommentRows(re.store), 1, 're-import of identical comment creates no duplicate observation rows')

  // Restore back to revision 1: Snapshot suggestions from revision 1 are restored and served by next.
  const restored = await h2.svc.restore(wctx2({}, '/api/v1/continuity/restore'), {
    ...scopeIn, targetRevision: 1, expectedRevision: snap2.revision, requestId: 'd02a-real-restore-1',
  })
  assert.equal(restored.revision, 3)
  assert.deepEqual(restored.suggestions, snap1.suggestions, 'restore recovers baseline suggestions')
  const stRestored = await h2.svc.state(rctx2(), {...scopeIn})
  assert.deepEqual(stRestored, restored)

  // Cross-project / cross-branch scope isolation on Store and on next service: another ref has none of this branch's observations.
  const otherScopeIn = {...scopeIn, ref: 'main'}
  assert.equal(createContinuityStore(re.store).listObservations(scopeKeyOf({...otherScopeIn})).length, 0, 'other branch scope reads zero stored observations')
  const stOtherRef = await h2.svc.state(rctx2(), {...otherScopeIn})
  assert.equal(isInitializedSnapshot(stOtherRef), false, 'other branch scope does not inherit branch Snapshot')
  // Also actor binding sanity: Store scope_key includes project/version/repo/ref tuple.
  assert.notEqual(scopeKeyOf({...scopeIn}), scopeKeyOf({...otherScopeIn}))
})

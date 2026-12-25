// R8.1 delta D04 (#780) preview/apply decision dedupe and staged-preview immutability regressions.
// Exposes cumulative J05/J08 failures on baseline 50b4c4ad (both reproduced isolated with real SQLite/Host):
// - Re-previewing the same already-applied decision failed 422 DECISION_SOURCE_UNKNOWN because incremental
//   watermark read skipped the decided observation and preview `known` omitted prior applied decisions.
// - projectDecisions kept base.previewId/base.sourceDigest so different decision sets shared one previewId and
//   putPreviewIfAbsent refreshed/overwrote the staged body; apply `knownSources` also omitted staged.decisions
//   for non-candidateMode -> both concurrent applies failed 422 DECISION_SOURCE_UNKNOWN instead of CAS 200/409.
// Uses real SQLite Store + real createContinuityService + real local git source (no browser, no network, no model).
import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync, writeFileSync} from 'node:fs'
import {join} from 'node:path'

import {createContinuityService} from '../../../../apps/tally-host/src/continuity/service.ts'
import {createContinuityStore} from '../../../../apps/tally-host/src/continuity/store.ts'
import {createLocalGitSource} from '../../../../apps/tally-host/src/continuity/sources/local-git.ts'
import {registerMigrations} from '../../../../apps/tally-host/src/routes/index.ts'
import {openTempStore, makeRealSessions, seedRegistry, seedProject, makeLocalGitRepo, git, taskKey, ORIGIN, NOW} from '../../nodes/R81/C06/fixtures.mjs'

async function setupFixture(t, {tasks = []} = {}) {
  const r = makeLocalGitRepo(t)
  writeFileSync(join(r.dir, 'src-extra.txt'), 'extra file content\n', 'utf8')
  git(r.dir, ['add', '.'])
  git(r.dir, ['commit', '-m', 'feat: add extra commit source for preview decisions'])
  const migs = registerMigrations()
  const {store} = openTempStore(t, {migrations: migs})
  const sess = makeRealSessions(store)
  const user = await sess.login('alice', true)
  const rid = 'r-d04-dec', rootRef = 'ws-main', pid = 'p-d04-dec', vid = 'v1'
  seedRegistry(store, {repoId: rid, repoName: 'acme/d04-dec', rootRef})
  seedProject(store, {projectId: pid, versionId: vid, repoId: rid, rootRef, owner: user.accountId})
  const localSource = createLocalGitSource({workspacePath: (rr, a) => (rr === rid && a === rootRef ? r.dir : null)})
  const resolveTasks = async () => tasks
  const svc = createContinuityService({
    store, sessions: sess.sessions, projects: sess.ports.projects, repositories: sess.ports.repositories,
    approvedRoots: sess.ports.approvedRoots, workspacePath: (rr, a) => (rr === rid && a === rootRef ? r.dir : null),
    local: localSource, resolveTasks, clock: () => NOW,
  }, {origin: ORIGIN})
  const scope = {projectId: pid, versionId: vid, repoId: rid, ref: 'main'}
  const wctx = (method, path, body = {}, query) =>
    sess.ctxFor(user, {method, path, ...(query ? {query} : {}), ...(method === 'GET' ? {} : {body}), origin: ORIGIN})
  const applySnap = (p, decisions, requestId) => svc.apply(wctx('POST', '/api/v1/continuity/apply'), {
    ...scope, previewId: p.previewId, sourceDigest: p.sourceDigest, expectedRevision: p.expectedRevision,
    requestId, decisions,
  })
  const countDecisions = () => Number(store.select('SELECT COUNT(*) AS n FROM continuity_decisions WHERE scope_key=?', [JSON.stringify([pid, vid, rid, 'main'])], 10)[0].n)
  const cs = createContinuityStore(store)
  return {store, svc, scope, wctx, applySnap, countDecisions, cs, r, user}
}

test('D04 decision repeat preview+apply after first apply is idempotent (no 422, no duplicate decision rows)', async t => {
  const tkA = taskKey('T_ALPHA', 'implementation', 'p-d04-dec', 'v1')
  const tasks = [{taskKey: tkA, title: 'Alpha feature', goal: 'Alpha feature', criteria: ['c-alpha'], writeSet: ['src/a.ts']}]
  const h = await setupFixture(t, {tasks})
  const pv0 = await h.svc.preview(h.wctx('POST', '/api/v1/continuity/preview'), {...h.scope, github: false, local: {alias: 'ws-main', read: true}, includeCandidates: false})
  const sid = String(pv0.unmatched[0] || pv0.matches[0]?.sourceId || '')
  assert.ok(sid, 'fixture has at least one unmatched/matched sourceId')
  const validDec = {sourceId: sid, action: 'INCLUDE', taskKey: tkA, reason: '人工确认关联到 Alpha'}
  const pv1 = await h.svc.preview(h.wctx('POST', '/api/v1/continuity/preview'), {...h.scope, github: false, local: {alias: 'ws-main', read: true}, decisions: [validDec]})
  const snap1 = await h.applySnap(pv1, [validDec], 'd04-rep-apply-1')
  assert.ok(snap1.revision >= 1)
  const nAfter1 = h.countDecisions()
  assert.ok(nAfter1 >= 1, 'first decision persisted')

  // Re-preview identical decision and re-apply (J05 pattern): must succeed and keep decision row count unchanged.
  const pv2 = await h.svc.preview(h.wctx('POST', '/api/v1/continuity/preview'), {...h.scope, github: false, local: {alias: 'ws-main', read: true}, decisions: [validDec]})
  assert.ok(pv2 && pv2.previewId, 'repeat preview returned Proposal')
  const snap2 = await h.applySnap(pv2, [validDec], 'd04-rep-apply-2')
  assert.ok(snap2.revision >= snap1.revision)
  assert.equal(h.countDecisions(), nAfter1, 'identical repeat decision created duplicate decision rows')
})

test('distinct decision previews get distinct previewId/sourceDigest, do not overwrite staged row, and concurrent apply is CAS', async t => {
  const tkA = taskKey('T_ALPHA', 'implementation', 'p-d04-dec', 'v1')
  const h = await setupFixture(t)
  void tkA
  const pv0 = await h.svc.preview(h.wctx('POST', '/api/v1/continuity/preview'), {...h.scope, github: false, local: {alias: 'ws-main', read: true}})
  const exSid = String((pv0.unmatched || [])[0] || '')
  assert.ok(exSid, 'need an unmatched source for EXCLUDE decision')
  const exDec = {sourceId: exSid, action: 'EXCLUDE', reason: '人工排除该来源'}
  const curRev = (await h.svc.state(h.wctx('GET', '/api/v1/continuity/state', {}, {...h.scope}), h.scope)).revision ?? 0
  const pv1 = await h.svc.preview(h.wctx('POST', '/api/v1/continuity/preview'), {...h.scope, github: false, local: {alias: 'ws-main', read: true}, revision: curRev})
  const pv2 = await h.svc.preview(h.wctx('POST', '/api/v1/continuity/preview'), {...h.scope, github: false, local: {alias: 'ws-main', read: true}, revision: curRev, decisions: [exDec]})
  assert.notEqual(pv1.previewId, pv2.previewId, 'different decision projections must not share previewId')
  assert.notEqual(pv1.sourceDigest, pv2.sourceDigest, 'different decision projections must not share sourceDigest')

  // Staged preview 1 must not be overwritten by preview 2; non-candidate apply with staged EXCLUDE must not 422.
  let res1 = null, err1 = null, res2 = null, err2 = null
  try { res1 = await h.applySnap(pv1, [], 'd04-cas-apply-A') } catch (e) { err1 = e }
  try { res2 = await h.applySnap(pv2, [], 'd04-cas-apply-B') } catch (e) { err2 = e }
  const oks = [res1, res2].filter(Boolean).length
  const errs = [err1, err2].filter(Boolean)
  assert.equal(oks, 1, `expected exactly one CAS winner Snapshot, got oks=${oks} errs=${errs.map(e => e?.code + ':' + e?.status).join(',')}`)
  assert.equal(errs.length, 1)
  assert.equal(Number(errs[0]?.status || errs[0]?.statusCode || 409), 409, 'loser must fail with 409 revision conflict, not 422 DECISION_SOURCE_UNKNOWN: ' + JSON.stringify({code: errs[0]?.code, status: errs[0]?.status}))
})

import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync, writeFileSync, rmSync, mkdirSync, existsSync} from 'node:fs'
import {dirname, join, basename} from 'node:path'
import {createHash} from 'node:crypto'

import {callElement} from '../../../../../apps/tally-host/src/continuity/exchange/elements.ts'
import {createContinuityStore, scopeKeyOf} from '../../../../../apps/tally-host/src/continuity/store.ts'
import {
  setupRcloneOutbox, makeT04Context, listDiskFiles, assertNoLocalPaths, readStoredZipEntries,
  buildReplyPackageFiles, sha256, SLUG, T05_EVIDENCE_DIR, countTable,
} from './helpers.mjs'

function shortRand() {
  return createHash('sha256').update(String(Math.random()) + Date.now()).digest('hex').slice(0, 10)
}

test('real rclone local: prepare(no upload) -> send -> payload+manifest readback -> READY last+readback -> zip download -> replyTo & multi-round partial replies', {timeout: 240000}, async t => {
  const env = await setupRcloneOutbox(t)
  const doc = await env.stageLoose('说明 文档.md', '# 给 Gemini 的说明\n仅核对此文件。MARK_SELECTED_DOC\n')
  const unselected = await env.stageLoose('未选文件.md', 'UNSELECTED_PRIVATE_CONTENT_9911')
  const plainTxt = await env.stageLoose('补充提示.txt', '补充提示文本 MARK_SELECTED_TXT\n')
  const t04 = await makeT04Context(env, 't05-base-commit')
  const commitSha = t04.commit.sha

  // prepare via HTTP: must NOT upload anything.
  const prepRes = await env.owner.post('/api/v1/continuity/exchange/prepare', {
    ...env.scope, contextPreviewId: t04.preview.previewId,
    attachmentIds: [doc.stagingId, plainTxt.stagingId],
    notes: '请核对导出测试失败项', title: '导出修复交接', peer: 'gemini', lang: 'zh-CN',
  })
  assert.equal(prepRes.status, 200, prepRes.raw)
  const prep = prepRes.body
  assert.ok(prep.exportId && prep.operationId && prep.packageId)
  assert.equal(prep.handoffId, t04.preview.handoffId)
  assert.equal(prep.state, 'DRAFT')
  assert.ok(typeof prep.goal === 'string' && prep.goal.length > 0)
  assert.ok(prep.sizeBytes > 0)
  assert.equal(prep.sensitiveCheck.checked, true)
  assert.equal(prep.sensitiveCheck.blocked, false)
  assert.ok(prep.replyPath.includes('inbox') && prep.replyPath.endsWith('/'))
  assert.ok(prep.launchText.includes('START-HERE.md') && prep.launchText.includes('prompt.md'))
  assert.ok(prep.launchText.includes('基线 ' + commitSha) && prep.launchText.includes('无法打开私有仓库'))
  assert.ok(prep.launchText.includes(prep.replyPath) && prep.launchText.includes(prep.handoffId) && prep.launchText.includes('若无法写入'))
  assert.equal(prep.attachmentManifest.included.length, 2)
  assert.equal(prep.approvedDigest, prep.manifestSha256)
  assert.equal(sha256(Buffer.from(prep.manifestJson, 'utf8')), prep.manifestSha256)
  assert.ok(prep.files.some(f => f.path === 'START-HERE.md') && prep.files.some(f => f.path === 'task.json'))
  assert.equal(env.spy.of('put').length, 0, 'prepare must do ZERO uploads')
  assert.equal(listDiskFiles(env.rclone.dirs.remoteOutDir).length, 0, 'remote outbox still empty after prepare')
  assertNoLocalPaths(prep)

  // send via HTTP: one-way upload + readback + READY last + READY readback.
  const sendRes = await env.owner.post('/api/v1/continuity/exchange/send', {
    projectId: env.scope.projectId, versionId: env.scope.versionId,
    exportId: prep.exportId, approvedDigest: prep.approvedDigest,
  })
  assert.equal(sendRes.status, 200, sendRes.raw)
  const sent = sendRes.body
  assert.equal(sent.ok, true)
  assert.ok(sent.state === 'READY' || sent.state === 'WAITING_REPLY')
  assert.equal(sent.status, sent.state)
  assert.equal(sent.ready, true)
  assert.equal(sent.readyWritten, true)
  assert.equal(sent.readyVerified, true)
  assert.equal(sent.manifestSha256, prep.manifestSha256)
  assert.equal(sent.delivery.dispatched, false)
  assert.equal(sent.delivery.geminiRead, false)
  assert.equal(sent.launchText, prep.launchText)
  assert.equal(sent.readback.verified, true)
  assert.equal(sent.readback.readyMatched, true)

  const putPaths = env.spy.of('put').map(c => c.input.relativePath)
  assert.ok(putPaths.length >= 5, 'real rclone copyto uploads happened')
  assert.ok(putPaths.at(-1).endsWith('/READY.json'), 'READY.json put LAST, got ' + JSON.stringify(putPaths))
  assert.ok(putPaths.at(-2).endsWith('/manifest.json'), 'manifest.json put after payloads and before READY')
  assert.equal(putPaths.filter(p => p.endsWith('/READY.json')).length, 1)

  // Real backend disk readback and independent package verification.
  const startFiles = listDiskFiles(env.rclone.dirs.remoteOutDir).filter(f => basename(f) === 'START-HERE.md')
  assert.equal(startFiles.length, 1)
  const pkgDiskDir = dirname(startFiles[0])
  const manifestDisk = readFileSync(join(pkgDiskDir, 'manifest.json'), 'utf8')
  assert.equal(manifestDisk, prep.manifestJson)
  const readyDisk = JSON.parse(readFileSync(join(pkgDiskDir, 'READY.json'), 'utf8'))
  assert.equal(readyDisk.manifestSha256, prep.manifestSha256)
  assert.equal(readyDisk.packageId, prep.packageId)
  const manifestObj = JSON.parse(manifestDisk)
  const payloadDiskFiles = manifestObj.files.map(f => {
    const b = readFileSync(join(pkgDiskDir, ...f.path.split('/')))
    return {path: f.path, kind: f.kind ?? 'text', data: b.toString('utf8'), bytes: b.byteLength, sha256: sha256(b)}
  })
  const mVerify = callElement('artifact.manifest', {operation: 'verify', manifest: manifestDisk, files: payloadDiskFiles.map(f => ({path: f.path, bytes: f.bytes, sha256: f.sha256})), expectedManifestHash: prep.manifestSha256})
  assert.equal(mVerify.verified, true)
  assert.equal(mVerify.manifestHashMatched, true)
  const hInspect = callElement('agent.handoff.package', {operation: 'inspect', manifest: manifestDisk, files: payloadDiskFiles, ready: readyDisk, expectedManifestHash: prep.manifestSha256})
  assert.equal(hInspect.verified, true)
  assert.equal(hInspect.readyMatched, true)

  // status via HTTP has no local path leak.
  const st = await env.owner.get('/api/v1/continuity/exchange/status?' + new URLSearchParams({
    projectId: env.scope.projectId, versionId: env.scope.versionId, operationId: prep.operationId,
  }).toString())
  assert.equal(st.status, 200, st.raw)
  assert.equal(st.body.state, sent.state)
  assert.equal(st.body.launchText, prep.launchText)
  assert.ok(!st.raw.includes(env.work), 'status response never leaks local staging/work paths')

  // Repeat send is idempotent: no duplicate upload; wrong approvedDigest refused 409 with zero new put.
  const putCountAfterFirst = env.spy.of('put').length
  const sendAgain = await env.owner.post('/api/v1/continuity/exchange/send', {
    projectId: env.scope.projectId, versionId: env.scope.versionId,
    exportId: prep.exportId, approvedDigest: prep.approvedDigest,
  })
  assert.equal(sendAgain.status, 200, sendAgain.raw)
  assert.equal(sendAgain.body.replayed || sendAgain.body.alreadyReady, true)
  assert.equal(env.spy.of('put').length, putCountAfterFirst, 'repeat send performs zero extra uploads')

  const badDigest = await env.owner.post('/api/v1/continuity/exchange/send', {
    projectId: env.scope.projectId, versionId: env.scope.versionId,
    exportId: prep.exportId, approvedDigest: '0'.repeat(64),
  })
  assert.equal(badDigest.status, 409)
  assert.equal(env.spy.of('put').length, putCountAfterFirst)

  // Download zip bundle via HTTP.
  const dl = await env.owner.get('/api/v1/continuity/exchange/package-download?' + new URLSearchParams({
    projectId: env.scope.projectId, versionId: env.scope.versionId, operationId: prep.operationId,
  }).toString())
  assert.equal(dl.status, 200, dl.raw)
  assert.equal(dl.body.launchText, prep.launchText)
  assert.ok(dl.body.zipBase64.length > 100)
  const zipEntries = readStoredZipEntries(Buffer.from(dl.body.zipBase64, 'base64'))
  assert.ok(zipEntries.some(e => e.name === 'START-HERE.md'))
  assert.ok(zipEntries.some(e => e.name === 'manifest.json' && e.data.toString('utf8') === prep.manifestJson))
  assert.ok(zipEntries.some(e => e.name === 'READY.json'))

  // Reply round 1: package with READY, auto-associated via replyTo from manifest.
  const repScope = {projectId: env.scope.projectId, versionId: env.scope.versionId, repoId: 'r1', ref: 'main'}
  const taskKeyStr = `${env.scope.projectId}/${env.scope.versionId}/implementation/T05`
  const rp1 = buildReplyPackageFiles({
    packageId: 'rpk' + shortRand(), handoffId: 'rho' + shortRand(), replyTo: prep.handoffId,
    scope: repScope, source: {repository: SLUG, commit: commitSha, tree: t04.commit.treeSha},
    goal: '第1轮回交结果', taskKey: taskKeyStr,
    payload: [{path: 'result.md', content: '# 第1轮结果\n部分完成：导出测试仍失败 1 项。\n'}], unfinished: ['导出测试失败 1 项'],
  })
  const stgR1 = await env.stagePackage('reply-pkg-one', rp1.filesMap)
  assert.equal(stgR1.entryKind, 'package')
  const r1 = await env.owner.post('/api/v1/continuity/exchange/reply-associate', {
    projectId: env.scope.projectId, versionId: env.scope.versionId, requestId: 'assoc-r1-' + shortRand(), stagingId: stgR1.stagingId,
  })
  assert.equal(r1.status, 200, r1.raw)
  assert.equal(r1.body.linked, true)
  assert.equal(r1.body.handoffId, prep.handoffId)
  assert.equal(r1.body.round, 1)
  assert.equal(r1.body.quality, 'COMPLETE_VERIFIED')
  assert.equal(r1.body.verified, true)
  assert.equal(r1.body.readyPresent, true)
  assert.equal(r1.body.trust, 'unverified')
  assert.equal(r1.body.baselineStatus, 'CURRENT')
  assert.equal(r1.body.staleBaseline, false)
  assert.equal(r1.body.loose, false)
  assert.equal(r1.body.snapshotApplied, false)
  assertNoLocalPaths(r1.body)

  // Reply round 2: manual link by handoffId on plain-text loose reply.
  const loose1 = await env.stageLoose('Gemini 补充回复.txt', '第2轮普通文本回交：已完成 A，B 未完成。\nMARK_LOOSE_ROUND_2\n')
  const r2 = await env.owner.post('/api/v1/continuity/exchange/reply-associate', {
    projectId: env.scope.projectId, versionId: env.scope.versionId, requestId: 'assoc-r2-' + shortRand(),
    stagingId: loose1.stagingId, handoffId: prep.handoffId, partial: true,
  })
  assert.equal(r2.status, 200, r2.raw)
  assert.equal(r2.body.linked, true)
  assert.equal(r2.body.round, 2)
  assert.equal(r2.body.replyKind, 'loose')
  assert.equal(r2.body.loose, true)
  assert.equal(r2.body.quality, 'LOOSE_UNVERIFIED')
  assert.equal(r2.body.trust, 'unverified')

  // Reply round 3: manual link by operationId on Markdown document loose reply (service direct).
  const loose2 = await env.stageLoose('Gemini 文档回交.md', '# 第3轮文档回交\n部分成果与未完成项说明。\n')
  const r3 = await env.outbox().associateReply(env.owner.ctx('POST'), {
    projectId: env.scope.projectId, versionId: env.scope.versionId, requestId: 'assoc-r3-' + shortRand(),
    stagingId: loose2.stagingId, operationId: prep.operationId, partial: true,
  })
  assert.equal(r3.linked, true)
  assert.equal(r3.round, 3)

  const listRes = await env.owner.get('/api/v1/continuity/exchange/replies?' + new URLSearchParams({
    projectId: env.scope.projectId, versionId: env.scope.versionId, operationId: prep.operationId,
  }).toString())
  assert.equal(listRes.status, 200, listRes.raw)
  assert.equal(listRes.body.count, 3)
  assert.deepEqual(listRes.body.rounds.map(r => r.round), [1, 2, 3])
  assert.ok(listRes.body.rounds.every(r => r.handoffId === prep.handoffId))

  // Zero Snapshot or dispatch side effects.
  const cs = createContinuityStore(env.store)
  assert.equal(countTable(env.store, 'continuity_snapshots'), 0)
  assert.equal(cs.getScopeState(scopeKeyOf(env.scope))?.revision ?? 0, 0)

  // Save redacted READY + association evidence (no local work paths).
  const evDir = T05_EVIDENCE_DIR
  mkdirSync(evDir, {recursive: true})
  const clean = JSON.stringify({
    layer: 'real-rclone-local-outbox-and-reply',
    rcloneBackend: 'isolated local alias (synthetic dirs only, no real Drive)',
    packageId: prep.packageId, handoffId: prep.handoffId,
    manifestSha256: prep.manifestSha256,
    putOrderRelativePaths: putPaths.map(p => p.split('/').slice(-2).join('/')).map(p => p.replace(/^[^/]+\//, '<pkg>/')),
    readyJson: readyDisk,
    readback: sent.readback,
    downloadZipEntryNames: zipEntries.map(e => e.name),
    replyRounds: listRes.body.rounds.map(r => ({round: r.round, replyKind: r.replyKind, quality: r.quality, baselineStatus: r.baselineStatus, trust: r.trust})),
    snapshotApplied: false,
  }, null, 2)
  assertNoLocalPaths(clean)
  writeFileSync(join(evDir, 'ready-and-reply-evidence.json'), clean, 'utf8')
})

test('real rclone local: private repo summary-only by default and explicit attachment selection never leaks unselected files', {timeout: 240000}, async t => {
  const env = await setupRcloneOutbox(t)
  const pub = await env.stageLoose('公开说明.md', '公开说明正文 MARK_PUBLIC_SELECTED\n')
  await env.stageLoose('私有未选.txt', 'UNSELECTED_PRIVATE_CONTENT_9911 私有未选内容\n')
  const t04 = await makeT04Context(env, 't05-private-base')

  // Default no attachments -> approved summary only.
  const onlySummary = await env.outbox().prepare(env.owner.ctx('POST'), {
    ...env.scope, contextPreviewId: t04.preview.previewId, requestId: 'prep-summary-only',
  })
  assert.equal(onlySummary.attachmentManifest.included.length, 0)
  const dlSummary = await env.outbox().download(env.owner.ctx('GET'), {
    ...env.scope, operationId: onlySummary.operationId,
  })
  const summaryText = dlSummary.files.map(f => f.content).join('\n')
  assert.ok(!summaryText.includes('MARK_PUBLIC_SELECTED') && !summaryText.includes('UNSELECTED_PRIVATE_CONTENT_9911'))
  assert.ok(onlySummary.launchText.includes('无法打开私有仓库时请列出缺少的材料'))

  // Explicitly select ONE staged file; send and inspect actual uploaded remote bytes.
  const selected = await env.outbox().prepare(env.owner.ctx('POST'), {
    ...env.scope, contextPreviewId: t04.preview.previewId, attachmentIds: [pub.stagingId],
  })
  assert.equal(selected.attachmentManifest.included.length, 1)
  const sent = await env.outbox().send(env.owner.ctx('POST'), {
    ...env.scope, exportId: selected.exportId, approvedDigest: selected.approvedDigest,
  })
  assert.equal(sent.ok, true)

  const allUploaded = listDiskFiles(env.rclone.dirs.remoteOutDir).map(f => readFileSync(f, 'utf8')).join('\n---\n')
  assert.ok(allUploaded.includes('MARK_PUBLIC_SELECTED'), 'explicitly selected file content was uploaded')
  assert.ok(!allUploaded.includes('UNSELECTED_PRIVATE_CONTENT_9911'), 'unselected private staged file content was never uploaded')
})

test('real rclone local: send refusals (secret, cancel, drive disabled, wrong mapping, branch drift) all produce ZERO uploads', {timeout: 240000}, async t => {
  // (a) sensitive secret attachment and (b) cancel before send on same env.
  const env = await setupRcloneOutbox(t)
  const leak = await env.stageLoose('误带凭据.txt', 'key = ghp_1234567890abcdef\n')
  const t04 = await makeT04Context(env, 't05-refuse-base')

  const secPrep = await env.owner.post('/api/v1/continuity/exchange/prepare', {
    ...env.scope, contextPreviewId: t04.preview.previewId, attachmentIds: [leak.stagingId],
  })
  assert.equal(secPrep.status, 200, secPrep.raw)
  assert.equal(secPrep.body.sensitiveCheck.blocked, true)
  assert.ok(!secPrep.raw.includes('1234567890abcdef'), 'raw secret never returned in preview JSON')
  const secSend = await env.owner.post('/api/v1/continuity/exchange/send', {
    projectId: env.scope.projectId, versionId: env.scope.versionId, exportId: secPrep.body.exportId, approvedDigest: secPrep.body.approvedDigest,
  })
  assert.ok(secSend.status >= 400 && secSend.status < 500, 'secret-blocked send refused 4xx')
  assert.equal(env.spy.of('put').length, 0)

  const cleanPrep = await env.outbox().prepare(env.owner.ctx('POST'), {
    ...env.scope, contextPreviewId: t04.preview.previewId,
  })
  const cancelled = await env.outbox().recover(env.owner.ctx('POST'), {
    projectId: env.scope.projectId, versionId: env.scope.versionId, operationId: cleanPrep.operationId, action: 'cancel',
  })
  assert.equal(cancelled.state, 'CANCELLED')
  await assert.rejects(() => env.outbox().send(env.owner.ctx('POST'), {
    ...env.scope, exportId: cleanPrep.exportId, approvedDigest: cleanPrep.approvedDigest,
  }), e => e.status >= 400 && e.status < 500)
  assert.equal(env.spy.of('put').length, 0)

  // (d) wrong mapping direction (inbox mapping passed as outbox target) refused before upload.
  const driftPrepEnv = await setupRcloneOutbox(t)
  const dT04 = await makeT04Context(driftPrepEnv, 't05-drift-base')
  const inboxAsOutboxPrep = await driftPrepEnv.outbox().prepare(driftPrepEnv.owner.ctx('POST'), {
    ...driftPrepEnv.scope, contextPreviewId: dT04.preview.previewId,
  })
  await assert.rejects(() => driftPrepEnv.outbox().send(driftPrepEnv.owner.ctx('POST'), {
    ...driftPrepEnv.scope, exportId: inboxAsOutboxPrep.exportId, approvedDigest: inboxAsOutboxPrep.approvedDigest, mappingId: driftPrepEnv.inboxMapping.mappingId,
  }), e => e.status >= 400 && e.status < 500)
  assert.equal(driftPrepEnv.spy.of('put').length, 0)

  // (e) branch head moved after prepare -> send does live GitHub drift recheck and refuses 409 STALE with zero put.
  driftPrepEnv.fakeGh.addCommit('branch-moved-after-prepare', {branch: 'main', parentSha: dT04.commit.sha})
  const driftSend = await driftPrepEnv.owner.post('/api/v1/continuity/exchange/send', {
    projectId: driftPrepEnv.scope.projectId, versionId: driftPrepEnv.scope.versionId,
    exportId: inboxAsOutboxPrep.exportId, approvedDigest: inboxAsOutboxPrep.approvedDigest,
  })
  assert.equal(driftSend.status, 409, driftSend.raw)
  assert.equal(driftSend.body.error.code, 'STALE')
  assert.equal(driftPrepEnv.spy.of('put').length, 0)
  assert.equal(listDiskFiles(driftPrepEnv.rclone.dirs.remoteOutDir).length, 0)

  // (c) driveEnabled=false -> prepare & download still work offline, send refuses and uploads nothing.
  const envOff = await setupRcloneOutbox(t, {driveEnabled: false})
  const offT04 = await makeT04Context(envOff, 't05-disabled-base')
  const offPrep = await envOff.outbox().prepare(envOff.owner.ctx('POST'), {
    ...envOff.scope, contextPreviewId: offT04.preview.previewId,
  })
  assert.equal(offPrep.state, 'DRAFT')
  const offDl = await envOff.outbox().download(envOff.owner.ctx('GET'), {...envOff.scope, operationId: offPrep.operationId})
  assert.ok(offDl.zipBase64.length > 0)
  const offSend = await envOff.owner.post('/api/v1/continuity/exchange/send', {
    projectId: envOff.scope.projectId, versionId: envOff.scope.versionId,
    exportId: offPrep.exportId, approvedDigest: offPrep.approvedDigest,
  })
  assert.equal(offSend.status, 503, offSend.raw)
  assert.equal(envOff.spy.of('put').length, 0)
})

test('real rclone local: missing READY package stays PARTIAL (never loose), stale baseline marked, cancel leaves remote files', {timeout: 240000}, async t => {
  const env = await setupRcloneOutbox(t)
  const older = env.fakeGh.addCommit('older-baseline-commit', {branch: 'main'})
  const t04 = await makeT04Context(env, 't05-newer-baseline')
  const prep = await env.outbox().prepare(env.owner.ctx('POST'), {
    ...env.scope, contextPreviewId: t04.preview.previewId,
  })
  const sent = await env.outbox().send(env.owner.ctx('POST'), {
    ...env.scope, exportId: prep.exportId, approvedDigest: prep.approvedDigest,
  })
  assert.equal(sent.ok, true)

  // Cancel AFTER upload leaves remote files intact (no remote cleanup/deletion).
  const remoteFilesBeforeCancel = listDiskFiles(env.rclone.dirs.remoteOutDir).map(f => f.slice(env.rclone.dirs.remoteOutDir.length)).sort()
  assert.ok(remoteFilesBeforeCancel.some(p => p.endsWith('READY.json')))
  const cancelAfter = await env.outbox().recover(env.owner.ctx('POST'), {
    projectId: env.scope.projectId, versionId: env.scope.versionId, operationId: prep.operationId, action: 'cancel',
  })
  assert.equal(cancelAfter.state, 'CANCELLED')
  assert.equal(cancelAfter.remoteCleaned, false)
  const remoteFilesAfterCancel = listDiskFiles(env.rclone.dirs.remoteOutDir).map(f => f.slice(env.rclone.dirs.remoteOutDir.length)).sort()
  assert.deepEqual(remoteFilesAfterCancel, remoteFilesBeforeCancel, 'cancel never deletes remote files')

  // Re-open or new outbox for reply linking: create second context/handoff for clean active links.
  const t04b = await makeT04Context(env, 't05-link-target')
  const prep2 = await env.outbox().prepare(env.owner.ctx('POST'), {...env.scope, contextPreviewId: t04b.preview.previewId})

  // Package missing READY.json -> T02 stages as package PARTIAL, T05 links as quality PARTIAL (never loose).
  const repScope = {projectId: env.scope.projectId, versionId: env.scope.versionId, repoId: 'r1', ref: 'main'}
  const rp = buildReplyPackageFiles({
    packageId: 'pnr' + shortRand(), handoffId: 'pnh' + shortRand(), replyTo: prep2.handoffId,
    scope: repScope, source: {repository: SLUG, commit: t04b.commit.sha, tree: t04b.commit.treeSha},
    goal: '缺 READY 的回交包', taskKey: null,
    payload: [{path: 'part.md', content: '半包材料内容\n'}],
  })
  const noReadyMap = {...rp.filesMap}
  delete noReadyMap['READY.json']
  const partialStage = await env.stagePackage('reply-missing-ready', noReadyMap)
  assert.equal(partialStage.entryKind, 'package')
  assert.equal(partialStage.status, 'PARTIAL')

  const linkPartial = await env.outbox().associateReply(env.owner.ctx('POST'), {
    ...env.scope, requestId: 'link-partial-' + shortRand(), stagingId: partialStage.stagingId,
  })
  assert.equal(linkPartial.linked, true)
  assert.equal(linkPartial.replyKind, 'package')
  assert.equal(linkPartial.loose, false)
  assert.equal(linkPartial.demotedToLoose, false)
  assert.equal(linkPartial.quality, 'PARTIAL')
  assert.equal(linkPartial.readyPresent, false)
  assert.equal(linkPartial.complete, false)
  assert.ok(linkPartial.gaps.some(g => String(g).includes('READY')))

  // Stale baseline reply package (built on older commit) auto-linked by replyTo and flagged staleBaseline.
  const staleRp = buildReplyPackageFiles({
    packageId: 'pst' + shortRand(), handoffId: 'psh' + shortRand(), replyTo: prep2.handoffId,
    scope: repScope, source: {repository: SLUG, commit: older.sha, tree: older.treeSha},
    goal: '基于旧基线的回交', taskKey: null,
    payload: [{path: 'old.md', content: '旧基线回交内容\n'}],
  })
  const staleStage = await env.stagePackage('reply-stale-base', staleRp.filesMap)
  const linkStale = await env.outbox().associateReply(env.owner.ctx('POST'), {
    ...env.scope, requestId: 'link-stale-' + shortRand(), stagingId: staleStage.stagingId,
  })
  assert.equal(linkStale.linked, true)
  assert.equal(linkStale.staleBaseline, true)
  assert.equal(linkStale.baselineStatus, 'STALE')
  assert.ok(linkStale.gaps.includes('STALE_REPLY_BASELINE'))
  assert.equal(linkStale.trust, 'unverified')
  assert.equal(linkStale.round, linkPartial.round + 1, 'multi-round reply increments round')

  assert.ok(!existsSync(join(env.rclone.dirs.remoteOutDir, 'nonexistent')), 'sanity')
})

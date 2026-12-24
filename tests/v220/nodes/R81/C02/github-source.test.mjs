// R8.1 C02 GitHub continuity source: first and incremental reads, unchanged head, comment-only
// revision updates, repeated page / rate limit refusal to advance watermark, force-push freeze,
// PR head/merge commit, bidirectional dependencies, deletion/invisible/draft separation, and
// C01 Observation parseObservation compliance on every emitted observation.
import test from 'node:test'
import assert from 'node:assert/strict'
import {createGithubReadPort} from '../../../../../apps/tally-host/src/adapters/github/read.ts'
import {readGithubSource,createGithubContinuitySource} from '../../../../../apps/tally-host/src/continuity/sources/index.ts'
import {observationFacts} from '../../../../../apps/tally-host/src/continuity/delta.ts'
import {parseObservation,parseScope} from '../../../../../packages/tally-contracts/src/continuity/index.ts'
import {
  createFakeGithub,reply,sha,issueObj,prObj,commentObj,commitObj,REPO,T1,T2,T3,
} from './fake-api.mjs'

const SCOPE={projectId:'proj-1',versionId:'ver-1',repoId:'repo-1',ref:'main'}
const H1=sha('head-1'),H2=sha('head-2'),TR1=sha('tree-1'),TR2=sha('tree-2'),ROOT=sha('root')

function setup(overrides={}){
  const fake=createFakeGithub({
    refs:{'heads/main':H1},
    issues:[issueObj(1,{updated_at:T1}),issueObj(2,{state:'closed',updated_at:T2})],
    pulls:[prObj(11,{draft:true,headSha:sha('pr11-head'),mergeCommitSha:null,updated_at:T1}),
      prObj(12,{state:'closed',headSha:sha('pr12-head'),mergeCommitSha:sha('pr12-merge'),mergedAt:T2,updated_at:T2})],
    comments:[commentObj(101,1,{updated_at:T1}),commentObj(102,2,{updated_at:T2})],
    deps:{blockedBy:{1:[2]},blocking:{2:[1]}},
    ...overrides,
  })
  fake.addCommit(H1,TR1,'first commit body',[ROOT],T1)
  fake.addCommit(H2,TR2,'second commit',[H1],T2)
  fake.addCommit(ROOT,sha('root-tree'),'root commit',[],'2026-12-19T10:00:00Z')
  const port=createGithubReadPort(fake.transport,{perPage:2})
  const input=(extra={})=>({scope:SCOPE,repository:REPO,...extra})
  return {fake,port,input}
}

function assertAllObservationsValid(res,scope=SCOPE){
  assert.ok(Array.isArray(res.observations))
  const ids=new Set()
  for(const o of res.observations){
    const p=parseObservation(o)
    assert.equal(p.ok,true,'observation failed parseObservation: '+JSON.stringify(p)+' :: '+JSON.stringify(o))
    assert.ok(!ids.has(o.stableId),'duplicate stableId in one read: '+o.stableId)
    ids.add(o.stableId)
    assert.deepEqual(o.scope,scope)
    assert.equal(o.coverage.status,res.coverage.status)
  }
  // Result-level coverage obeys C01 invariants as well.
  assert.equal(res.coverage.status==='partial',res.coverage.gaps.length>0)
  assert.ok(res.coverage.deleted.every(d=>!res.coverage.invisible.includes(d)))
  // Diagnostic strings never carry URL transport bodies or credential material.
  for(const d of res.diagnostics){
    assert.equal(typeof d.code,'string')
    assert.equal(typeof d.retryable,'boolean')
    assert.ok(typeof d.message==='string'&&d.message.length>0&&d.message.length<1000)
    assert.ok(!/token=|password=|ghp_[A-Za-z0-9]{10}|bearer\s/i.test(d.message))
  }
}

const byKind=(res,kind)=>res.observations.filter(o=>o.sourceKind===kind)
const findObs=(res,pred)=>res.observations.find(pred)

test('first read outputs Observation[] + Coverage + watermarkCandidate with SHA/Tree, PR head/merge, comments and bidirectional dependencies',async()=>{
  const {port,input}=setup()
  const res=await readGithubSource(port,input())
  assert.equal(res.coverage.status,'complete',JSON.stringify(res.diagnostics))
  assert.equal(res.canAdvanceWatermark,true)
  assert.equal(res.mappingFrozen,false)
  assert.equal(res.headSha,H1)
  assert.equal(res.treeSha,TR1)
  assert.ok(res.watermarkCandidate)
  assert.equal(res.watermarkCandidate.headSha,H1)
  assert.equal(res.watermarkCandidate.treeSha,TR1)
  assert.equal(res.watermarkCandidate.cursor,new Date(T2).toISOString())
  assert.equal(res.watermarkCandidate.kind,'github')
  assert.equal(res.watermarkCandidate.repository,REPO)
  assertAllObservationsValid(res)

  const refObs=findObs(res,o=>o.sourceKind==='githubRef')
  assert.ok(refObs)
  const refFacts=observationFacts(refObs)
  assert.equal(refFacts.headSha,H1)
  assert.equal(refFacts.treeSha,TR1)
  assert.equal(refFacts.relation,'initial')

  // Commit observation carries full SHA and tree SHA.
  const headCommit=findObs(res,o=>o.sourceKind==='commit'&&o.sourceRevision===H1)
  assert.ok(headCommit)
  assert.equal(observationFacts(headCommit).treeSha,TR1)

  // PR head and merge commit are explicit in PR observations; draft separated into coverage.drafts.
  const pr11=findObs(res,o=>o.sourceKind==='pr'&&observationFacts(o).number===11)
  const pr12=findObs(res,o=>o.sourceKind==='pr'&&observationFacts(o).number===12)
  assert.equal(observationFacts(pr11).headSha,sha('pr11-head'))
  assert.equal(observationFacts(pr11).mergeCommitSha,null)
  assert.equal(observationFacts(pr11).draft,true)
  assert.equal(observationFacts(pr12).mergeCommitSha,sha('pr12-merge'))
  assert.equal(observationFacts(pr12).draft,false)
  assert.ok(res.coverage.drafts.includes(pr11.stableId))
  assert.ok(!res.coverage.drafts.includes(pr12.stableId))

  // Issue observations carry both directions of dependencies (sorted, complete).
  const i1=findObs(res,o=>o.sourceKind==='issue'&&observationFacts(o).number===1)
  const i2=findObs(res,o=>o.sourceKind==='issue'&&observationFacts(o).number===2)
  assert.deepEqual(observationFacts(i1).dependencies,{blockedBy:[2],blocking:[]})
  assert.equal(observationFacts(i1).dependenciesComplete,true)
  assert.deepEqual(observationFacts(i2).dependencies,{blockedBy:[],blocking:[1]})

  // Comments carry revision timestamps and content digests, never raw body.
  const c101=findObs(res,o=>o.sourceKind==='comment'&&observationFacts(o).id===101)
  assert.equal(c101.sourceRevision,new Date(T1).toISOString())
  assert.ok(!('body' in observationFacts(c101)))

  // Factory form shares identical semantics.
  const factory=createGithubContinuitySource(port)
  const res2=await factory.read(input())
  assert.equal(res2.sourceDigest,res.sourceDigest)
})

test('无变化: incremental read at unchanged head with no newer updates advances cleanly with zero commit delta and stable digest',async()=>{
  const {port,input,fake}=setup()
  const first=await readGithubSource(port,input())
  assert.equal(first.coverage.status,'complete')
  fake.state.calls.length=0
  const second=await readGithubSource(port,input({previous:first.watermarkCandidate}))
  assert.equal(second.coverage.status,'complete',JSON.stringify(second.diagnostics))
  assert.equal(second.canAdvanceWatermark,true)
  assert.equal(second.watermarkCandidate.headSha,H1)
  assert.equal(second.watermarkCandidate.treeSha,TR1)
  assert.equal(second.watermarkCandidate.cursor,first.watermarkCandidate.cursor)
  assert.equal(second.sourceDigest,first.sourceDigest,'identical content digest on unchanged re-sync')
  assert.equal(byKind(second,'commit').length,0,'no commit delta observations when HEAD did not move')
  assert.equal(fake.state.calls.some(c=>c.includes('/compare/')),false,'compare not requested when heads match')
  assertAllObservationsValid(second)
})

test('仅评论变化: HEAD unchanged, comment edit refreshes comment revision and cursor without moving head watermark',async()=>{
  const {port,input,fake}=setup()
  const first=await readGithubSource(port,input())
  const before=findObs(first,o=>o.sourceKind==='comment'&&observationFacts(o).id===101)
  // Add a new comment and edit 101 at T3; issue 1 updated_at bumped like GitHub does.
  fake.state.comments.push(commentObj(103,1,{body:'new comment',updated_at:T3,created_at:T3}))
  fake.state.comments[0].body='edited comment body'
  fake.state.comments[0].updated_at=T3
  fake.state.issues[0].updated_at=T3
  const second=await readGithubSource(port,input({previous:first.watermarkCandidate}))
  assert.equal(second.coverage.status,'complete',JSON.stringify(second.diagnostics))
  assert.equal(second.canAdvanceWatermark,true)
  assert.equal(second.watermarkCandidate.headSha,H1,'head watermark unchanged')
  assert.equal(second.headSha,H1)
  assert.equal(second.watermarkCandidate.cursor,new Date(T3).toISOString())
  assert.equal(byKind(second,'commit').length,0)
  const edited=findObs(second,o=>o.sourceKind==='comment'&&observationFacts(o).id===101)
  const added=findObs(second,o=>o.sourceKind==='comment'&&observationFacts(o).id===103)
  assert.ok(edited&&added)
  assert.notEqual(edited.digest,before.digest)
  assert.notEqual(edited.sourceRevision,before.sourceRevision)
  assert.equal(edited.sourceRevision,new Date(T3).toISOString())
  // Since cursor was sent to comment and issue incremental endpoints.
  assert.ok(fake.state.calls.some(c=>c.includes('/issues/comments')&&c.includes('since=')))
  assertAllObservationsValid(second)
})

test('强推: diverged / rewound / unreachable base freezes mapping, preserves baseSha and never advances watermark',async()=>{
  for(const scenario of ['diverged','behind','compare404']){
    const {port,input,fake}=setup()
    const first=await readGithubSource(port,input())
    fake.state.refs['heads/main']=H2
    if(scenario==='diverged'){
      fake.state.compare[`${H1}...${H2}`]=reply({status:'diverged',ahead_by:1,behind_by:1,total_commits:1,
        merge_base_commit:{sha:ROOT},commits:[commitObj(H2,TR2,'second commit',[sha('other')],T2)],files:[]})
    }else if(scenario==='behind'){
      fake.state.compare[`${H1}...${H2}`]=reply({status:'behind',ahead_by:0,behind_by:2,total_commits:0,
        merge_base_commit:{sha:H2},commits:[],files:[]})
    }else{
      // H1...H2 absent from fake compare map -> 404 (old base unreachable after force push).
      delete fake.state.compare[`${H1}...${H2}`]
    }
    const res=await readGithubSource(port,input({previous:first.watermarkCandidate}))
    assert.equal(res.mappingFrozen,true,scenario)
    assert.equal(res.canAdvanceWatermark,false,scenario)
    assert.equal(res.watermarkCandidate,null,scenario)
    assert.equal(res.coverage.status,'partial',scenario)
    assert.ok(res.coverage.gaps.includes('NON_FAST_FORWARD'),JSON.stringify(res.coverage))
    assert.equal(res.baseSha,H1,'previous base preserved for baseline re-selection')
    assert.equal(res.headSha,H2,'current observed head still reported')
    assert.ok(res.diagnostics.some(d=>d.code==='NON_FAST_FORWARD'))
    assertAllObservationsValid(res)
  }
})

test('fast-forward delta: new commits emit commit observations with full SHA/Tree and advance watermark',async()=>{
  const {port,input,fake}=setup()
  const first=await readGithubSource(port,input())
  fake.state.refs['heads/main']=H2
  fake.state.compare[`${H1}...${H2}`]=reply({status:'ahead',ahead_by:1,behind_by:0,total_commits:1,
    merge_base_commit:{sha:H1},commits:[commitObj(H2,TR2,'second commit',[H1],T2)],
    files:[{filename:'src/feature.ts',status:'added'}]})
  const res=await readGithubSource(port,input({previous:first.watermarkCandidate}))
  assert.equal(res.mappingFrozen,false)
  assert.equal(res.canAdvanceWatermark,true,JSON.stringify(res.diagnostics))
  assert.equal(res.coverage.status,'complete')
  assert.equal(res.watermarkCandidate.headSha,H2)
  assert.equal(res.watermarkCandidate.treeSha,TR2)
  assert.equal(res.baseSha,H1)
  const deltaCommits=byKind(res,'commit')
  assert.ok(deltaCommits.some(o=>o.sourceRevision===H2&&observationFacts(o).treeSha===TR2))
  const refFacts=observationFacts(findObs(res,o=>o.sourceKind==='githubRef'))
  assert.equal(refFacts.relation,'fast_forward')
  assert.ok(refFacts.changedFiles.includes('src/feature.ts'))
  assertAllObservationsValid(res)
})

test('重复页: repeated pages stop promptly, mark truncated partial coverage and never advance watermark or infer deletions',async()=>{
  const {port,input,fake}=setup()
  const first=await readGithubSource(port,input())
  const callsBefore=fake.state.calls.length
  fake.state.intercept=(url)=>{
    if(url.pathname===`/repos/${REPO}/issues`){
      const page=Number(url.searchParams.get('page')??'1')
      // Cycle page 2 <-> page 3 links; page bodies never reach an end.
      const nextPage=page===2?3:2
      return reply([issueObj(2)],200,{link:`<https://api.github.com/repos/${REPO}/issues?per_page=2&page=${nextPage}>; rel="next"`})
    }
    return undefined
  }
  const res=await readGithubSource(port,input({previous:first.watermarkCandidate}))
  assert.equal(res.coverage.status,'partial')
  assert.equal(res.coverage.truncated,true)
  assert.ok(res.coverage.gaps.length>0)
  assert.equal(res.canAdvanceWatermark,false)
  assert.equal(res.watermarkCandidate,null)
  assert.deepEqual(res.coverage.deleted,[],'missing pages are never treated as deletions')
  assert.ok(res.diagnostics.some(d=>d.code==='REPEATED_PAGE'||d.code==='PAGINATION_INCOMPLETE'))
  assert.ok(fake.state.calls.length-callsBefore<20,'stopped without paging to MAX_PAGES')
  assertAllObservationsValid(res)
})

test('限流: rate limit mid-list or on head or on comments blocks watermark advance with RATE_LIMITED gap',async()=>{
  // Mid-list rate limit (page 2 returns 403 with x-ratelimit-remaining: 0).
  {
    const {port,input,fake}=setup()
    fake.state.intercept=(url)=>{
      if(url.pathname===`/repos/${REPO}/issues`&&url.searchParams.get('page')==='2'){
        return reply({message:'API rate limit exceeded'},403,{'x-ratelimit-remaining':'0'})
      }
      return undefined
    }
    const res=await readGithubSource(port,input())
    assert.equal(res.coverage.status,'partial')
    assert.ok(res.coverage.gaps.includes('RATE_LIMITED'),JSON.stringify(res.coverage))
    assert.ok(res.diagnostics.some(d=>d.code==='RATE_LIMITED'&&d.retryable===true))
    assert.equal(res.canAdvanceWatermark,false)
    assert.equal(res.watermarkCandidate,null)
    assertAllObservationsValid(res)
  }
  // 429 on branch head.
  {
    const {port,input,fake}=setup()
    fake.state.intercept=url=>url.pathname.includes('/git/ref/')?reply({message:'too many'},429):undefined
    const res=await readGithubSource(port,input())
    assert.equal(res.coverage.status,'partial')
    assert.ok(res.coverage.gaps.includes('RATE_LIMITED'))
    assert.equal(res.headSha,null)
    assert.equal(res.canAdvanceWatermark,false)
    assert.equal(res.watermarkCandidate,null)
    assertAllObservationsValid(res)
  }
  // 429 only on comment refresh when HEAD unchanged -> content incomplete so watermark cannot pass.
  {
    const {port,input,fake}=setup()
    const first=await readGithubSource(port,input())
    fake.state.intercept=url=>url.pathname===`/repos/${REPO}/issues/comments`?reply({message:'limited'},429):undefined
    const res=await readGithubSource(port,input({previous:first.watermarkCandidate}))
    assert.equal(res.headSha,H1)
    assert.equal(res.coverage.status,'partial')
    assert.ok(res.coverage.gaps.includes('RATE_LIMITED'))
    assert.equal(res.canAdvanceWatermark,false)
    assert.equal(res.watermarkCandidate,null)
    assertAllObservationsValid(res)
  }
})

test('删除与草稿单列 vs 不可见: explicit 404 recorded in deleted without blocking watermark; 403 invisible blocks watermark',async()=>{
  const {port,input,fake}=setup({issues:[issueObj(1),issueObj(7)],deps:{}})
  fake.state.issue404.add(7)
  fake.state.issue404.delete(7) // delete from list too, as a deleted issue would disappear
  fake.state.issues=fake.state.issues.filter(i=>i.number!==7)
  // Explicit issue #7 returns 404 -> deletion diagnosis.
  const deleted=await readGithubSource(port,input({sources:[{kind:'issue',number:7,repository:REPO}]}))
  assert.ok(deleted.coverage.deleted.includes(`github:issue:${REPO}:7`),JSON.stringify(deleted.coverage))
  assert.ok(!deleted.coverage.invisible.includes(`github:issue:${REPO}:7`))
  assert.equal(deleted.coverage.status,'complete',JSON.stringify(deleted.coverage))
  assert.equal(deleted.canAdvanceWatermark,true)
  assertAllObservationsValid(deleted)

  // Explicit issue #1 forbidden (403) -> invisible, partial, watermark held.
  fake.state.intercept=url=>url.pathname===`/repos/${REPO}/issues/1`?reply({message:'Forbidden'},403):undefined
  const invisible=await readGithubSource(port,input({sources:[{kind:'issue',number:1,repository:REPO}]}))
  assert.ok(invisible.coverage.invisible.includes(`github:issue:${REPO}:1`),JSON.stringify(invisible.coverage))
  assert.ok(!invisible.coverage.deleted.includes(`github:issue:${REPO}:1`))
  assert.equal(invisible.coverage.status,'partial')
  assert.equal(invisible.canAdvanceWatermark,false)
  assert.equal(invisible.watermarkCandidate,null)
  assertAllObservationsValid(invisible)

  // Branch ref deleted after first read -> REF_NOT_FOUND gap, branch id in deleted, mapping frozen, baseSha kept.
  const first=await readGithubSource(port,input())
  fake.state.intercept=undefined
  delete fake.state.refs['heads/main']
  const gone=await readGithubSource(port,input({previous:first.watermarkCandidate}))
  assert.equal(gone.coverage.status,'partial')
  assert.ok(gone.coverage.gaps.includes('REF_NOT_FOUND'))
  assert.ok(gone.coverage.deleted.includes(`github:ref:${REPO}@main`))
  assert.equal(gone.canAdvanceWatermark,false)
  assert.equal(gone.watermarkCandidate,null)
  assert.equal(gone.mappingFrozen,true)
  assert.equal(gone.baseSha,H1)
  assertAllObservationsValid(gone)
})

test('explicit commit/pr/comment sources are read directly; cross-repo and invalid scope refused before network',async()=>{
  const older=sha('older-commit'),olderTree=sha('older-tree')
  const {port,input,fake}=setup({issues:[issueObj(1)],pulls:[prObj(21,{mergeCommitSha:sha('m21')})],
    comments:[commentObj(301,1,{updated_at:T3})]})
  fake.addCommit(older,olderTree,'explicit commit',[H1],T1)
  const res=await readGithubSource(port,input({sources:[
    {kind:'commit',sha:older,repository:REPO},
    {kind:'pr',number:21,repository:REPO},
    {kind:'comment',commentId:301,number:1,repository:REPO},
  ]}))
  assert.equal(res.coverage.status,'complete',JSON.stringify(res.diagnostics))
  assert.ok(byKind(res,'commit').some(o=>o.sourceRevision===older&&observationFacts(o).treeSha===olderTree))
  assert.ok(byKind(res,'pr').some(o=>observationFacts(o).number===21&&observationFacts(o).mergeCommitSha===sha('m21')))
  assert.ok(byKind(res,'comment').some(o=>observationFacts(o).id===301&&o.sourceRevision===new Date(T3).toISOString()))
  assertAllObservationsValid(res)

  // Cross-repo source is refused without fetching from evil/other.
  const before=fake.state.calls.length
  const cross=await readGithubSource(port,input({sources:[{kind:'issue',number:1,repository:'evil/other'}]}))
  assert.equal(cross.canAdvanceWatermark,false)
  assert.equal(cross.watermarkCandidate,null)
  assert.equal(cross.coverage.status,'partial')
  assert.ok(!fake.state.calls.slice(before).some(c=>c.includes('/repos/evil/other')))
  assertAllObservationsValid(cross)

  // Invalid scope refused without touching transport at all.
  const zeroCalls=fake.state.calls.length
  const badScope=await readGithubSource(port,input({scope:{...SCOPE,ref:'https://evil.example/x'}}))
  assert.equal(badScope.canAdvanceWatermark,false)
  assert.equal(badScope.watermarkCandidate,null)
  assert.equal(badScope.coverage.status,'partial')
  assert.equal(fake.state.calls.length,zeroCalls)

  const badRepo=await readGithubSource(port,input({repository:'https://github.com/evil/x'}))
  assert.equal(badRepo.canAdvanceWatermark,false)
  assert.equal(fake.state.calls.length,zeroCalls)
})

test('secrets and control characters in commit messages, titles and bodies never break Observation or leak',async()=>{
  const msg=`feat: password=SuperSecret123 and token=abcdef123456 ghp_1234567890abcdef\nbody\x01`
  const {port,input,fake}=setup()
  fake.state.commits[H1].commit.message=msg
  fake.state.issues[0].title=`Issue with bearer verylongsecrettoken and password=x`
  fake.state.issues[0].body=`-----BEGIN RSA PRIVATE KEY-----\nsecret`
  fake.state.pulls[0].title='PR token=topsecret99'
  fake.state.comments[0].body='comment with sk-123456789012345 and ghp_abcdefghijklmnopqrstuv'
  const res=await readGithubSource(port,input({sources:[{kind:'issue',number:1,repository:REPO}]}))
  assertAllObservationsValid(res)
  const wire=JSON.stringify(res.observations)
  assert.ok(!wire.includes('SuperSecret123'))
  assert.ok(!wire.includes('ghp_1234567890abcdef'))
  assert.ok(!wire.includes('BEGIN RSA'))
  assert.ok(!wire.includes('sk-123456789012345'))
})

test('dependency list cut short by failure blocks watermark and marks issue dependencies incomplete',async()=>{
  const {port,input,fake}=setup()
  fake.state.intercept=url=>url.pathname.includes('/dependencies/blocking')?reply({message:'down'},503):undefined
  const res=await readGithubSource(port,input())
  assert.equal(res.canAdvanceWatermark,false)
  assert.equal(res.watermarkCandidate,null)
  assert.equal(res.coverage.status,'partial')
  const i1=findObs(res,o=>o.sourceKind==='issue'&&observationFacts(o).number===1)
  assert.ok(i1)
  assert.equal(observationFacts(i1).dependenciesComplete,false)
  assertAllObservationsValid(res)
})

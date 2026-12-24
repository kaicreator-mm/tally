import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,mkdirSync,writeFileSync,rmSync} from 'node:fs'
import {spawnSync} from 'node:child_process'
import {join} from 'node:path'
import {
  buildContinuityPreview,previewContinuity,readContinuityPreview,tryBuildContinuityPreview,
} from '../../../../../apps/tally-host/src/continuity/preview.ts'
import {createGithubReadPort} from '../../../../../apps/tally-host/src/adapters/github/read.ts'
import {
  createGithubContinuitySource,createLocalGitSource,
} from '../../../../../apps/tally-host/src/continuity/sources/index.ts'
import {parseProposal,parseScope} from '../../../../../packages/tally-contracts/src/continuity/index.ts'
import {
  createFakeGithub,issueObj,prObj,commitObj,reply,sha,REPO,T1 as GH_T1,T2 as GH_T2,
} from '../C02/fake-api.mjs'
import {
  SCOPE,H0,H1,T0,T1,sha256,
  taskKey,keyStr,makeAnchor,spec,makeEvidence,makeHandoff,makeSnapshot,taskRow,
} from './fixtures.mjs'

const NOW='2026-12-25T02:00:00.000Z'

function deepFreeze(value){
  if(value&&typeof value==='object'){
    for(const v of Object.values(value))deepFreeze(v)
    Object.freeze(value)
  }
  return value
}

function githubHarness(){
  const H=sha('gh-head-1'),TR=sha('gh-tree-1'),ROOT=sha('gh-root')
  const fake=createFakeGithub({
    refs:{'heads/main':H},
    issues:[issueObj(7,{title:'Fix alpha',state:'open',updated_at:GH_T1}),issueObj(8,{title:'Beta closed',state:'closed',updated_at:GH_T1})],
    pulls:[prObj(21,{title:'Alpha PR',draft:false,headSha:H,updated_at:GH_T1})],
    comments:[commentObjSafe(900,7)],
    deps:{blockedBy:{},blocking:{}},
  })
  fake.addCommit(H,TR,'feat: alpha commit',[ROOT],GH_T1)
  fake.addCommit(ROOT,sha('gh-root-tree'),'root commit',[],GH_T1)
  const port=createGithubReadPort(fake.transport,{perPage:10})
  const source=createGithubContinuitySource(port,{now:()=>NOW})
  return {fake,port,source,H,TR,ROOT}
}

function commentObjSafe(id,n){
  return {id,issue_url:`https://api.github.com/repos/${REPO}/issues/${n}`,body:'looks good to me, ship it',created_at:GH_T1,updated_at:GH_T1,user:{login:'reviewer'},repository_url:`https://api.github.com/repos/${REPO}`}
}

test('Host buildContinuityPreview combines C02 SourceReadResults and validates C01 Proposal deterministically',async()=>{
  const {source,H,TR}=githubHarness()
  const first=await source.read({scope:SCOPE,repository:REPO})
  assert.equal(first.coverage.status,'complete')
  const anchor=makeAnchor({baseSha:null,headSha:H,treeSha:TR})
  const k=taskKey('task-a')
  const input={
    scope:SCOPE,anchor,
    sourceReads:[first],
    tasks:[spec('task-a',{title:'Fix alpha',criteria:['crit-a'],writeSet:['src/a/']})],
    taskIndex:[taskRow('task-a',{name:'Fix alpha'})],
    registeredLinks:[{taskKey:k,kind:'issue',number:7,repository:REPO}],
  }
  const p1=buildContinuityPreview(input)
  const p2=previewContinuity(structuredClone(input))
  assert.equal(parseProposal(p1.proposal).ok,true,JSON.stringify(parseProposal(p1.proposal).error))
  assert.deepEqual(p2,p1)
  assert.equal(p1.canAdvanceWatermark,false)
  assert.ok(p1.sourceDigests.length===1&&p1.sourceDigests[0]===first.sourceDigest)
  const issueMatches=p1.proposal.matches.filter(m=>m.basis==='REGISTERED'&&keyStr(m.taskKey)===keyStr(k))
  assert.ok(issueMatches.some(m=>m.sourceId==='github:issue:'+REPO.toLowerCase()+':7')||issueMatches.some(m=>m.sourceId.includes(':7')))
  assert.equal(p1.tasks.find(t=>keyStr(t.taskKey)===keyStr(k)).independentVerification.passed,false)

  // Re-read later: semantic sourceDigest/previewId stable.
  const readAgain=await source.read({scope:SCOPE,repository:REPO})
  const p3=buildContinuityPreview({...input,sourceReads:[readAgain]})
  assert.equal(p3.proposal.sourceDigest,p1.proposal.sourceDigest)
  assert.equal(p3.proposal.previewId,p1.proposal.previewId)
})

test('Host preview surfaces empty-observation partial coverage (e.g. missing ref) without dropping gaps',()=>{
  const sourceRead={
    schemaVersion:1,observations:[],coverage:{status:'partial',truncated:false,invisible:[],deleted:['github:ref:acme/widgets@main'],drafts:[],gaps:['REF_NOT_FOUND']},
    watermarkCandidate:null,canAdvanceWatermark:false,mappingFrozen:false,headSha:null,treeSha:null,baseSha:H0,
    sourceDigest:sha256('partial-source'),diagnostics:[],
  }
  const r=buildContinuityPreview({
    scope:SCOPE,anchor:makeAnchor(),sourceReads:[sourceRead],tasks:[spec('task-a')],
  })
  assert.equal(r.coverage.status,'partial')
  assert.ok(r.proposal.gaps.includes('REF_NOT_FOUND'))
  assert.equal(r.tasks[0].reconciliation,'INCOMPLETE')
  assert.equal(r.canAdvanceWatermark,false)
  assert.equal(r.readyForConfirmation,false)
})

test('readContinuityPreview paginates TaskIndex with Host subject, strips client actor spoofing, and reads real C02 sources',async()=>{
  const {source,H,TR}=githubHarness()
  const t1=taskKey('task-a'),t2=taskKey('task-b')
  const calls=[]
  const pages=[
    {data:[taskRow('task-a',{name:'Fix alpha'})],scope:{kind:'PROJECT',projectId:'proj-1',versionId:'ver-1'},revision:5,observedAt:NOW,completeness:{status:'complete'},allowedActions:[],nextCursor:'cursor-2'},
    {data:[taskRow('task-b',{name:'Beta task'})],scope:{kind:'PROJECT',projectId:'proj-1',versionId:'ver-1'},revision:5,observedAt:NOW,completeness:{status:'complete'},allowedActions:[]},
  ]
  const fakeTaskIndex={
    async scanTasks(subject,query){
      calls.push({subject,query})
      assert.equal(subject,'user-42')
      const cursor=query.cursor
      return cursor==='cursor-2'?pages[1]:pages[0]
    },
  }
  const r=await readContinuityPreview({taskIndex:fakeTaskIndex,github:source},'user-42',{
    scope:{...SCOPE,actor:'spoofed-client'},anchor:makeAnchor({baseSha:null,headSha:H,treeSha:TR}),
    github:{repository:REPO},
    tasks:[spec('task-a',{title:'Fix alpha',criteria:['crit-a']}),spec('task-b',{title:'Beta task',criteria:['crit-a']})],
    registeredLinks:[{taskKey:t1,kind:'issue',number:7,repository:REPO}],
  })
  assert.equal(calls.length,2,'both TaskIndex pages read')
  assert.equal(calls[1].query.cursor,'cursor-2')
  assert.equal(r.proposal.scope.actor,'user-42')
  assert.equal(parseScope(r.proposal.scope).ok,true)
  assert.equal(parseProposal(r.proposal).ok,true)
  assert.ok(r.tasks.some(t=>keyStr(t.taskKey)===keyStr(t2)),'task from second TaskIndex page included')
  assert.equal(r.canAdvanceWatermark,false)
  // Read-only: github transport never received non-GET writes (fake transport is read-only GET URL strings).
})

test('readContinuityPreview guards repeated TaskIndex cursors and reports missing requested ports explicitly',async()=>{
  const loopTaskIndex={
    async scanTasks(){
      return {data:[taskRow('task-a')],scope:{kind:'PROJECT',projectId:'proj-1',versionId:'ver-1'},revision:5,observedAt:NOW,completeness:{status:'complete'},allowedActions:[],nextCursor:'same-cursor'}
    },
  }
  const r=await readContinuityPreview({taskIndex:loopTaskIndex},'user-1',{
    scope:SCOPE,anchor:makeAnchor(),
    local:{alias:'ws-main'}, // requested local source without injected local port
    tasks:[spec('task-a')],
  })
  assert.equal(parseProposal(r.proposal).ok,true)
  assert.ok(r.proposal.gaps.includes('TASK_INDEX_CURSOR_LOOP')||r.proposal.gaps.includes('TASK_INDEX_PAGE_LIMIT'))
  assert.ok(r.proposal.gaps.includes('LOCAL_SOURCE_PORT_UNAVAILABLE'))
  assert.equal(r.coverage.status,'partial')
  assert.equal(r.canAdvanceWatermark,false)
})

test('real C02 force-push freeze propagates to Host preview without mutating previous snapshot or rewriting anchor',async()=>{
  const {fake,port,source,H,TR,ROOT}=githubHarness()
  const first=await source.read({scope:SCOPE,repository:REPO})
  const H2=sha('gh-head-2'),TR2=sha('gh-tree-2')
  fake.addCommit(H2,TR2,'force pushed commit',[sha('unrelated-parent')],GH_T2)
  fake.state.refs['heads/main']=H2
  fake.state.compare[`${H}...${H2}`]=reply({status:'diverged',ahead_by:1,behind_by:1,total_commits:1,
    merge_base_commit:{sha:ROOT},commits:[commitObj(H2,TR2,'force pushed commit',[sha('unrelated-parent')],GH_T2)],files:[]})

  const prevKey=taskKey('task-a')
  const prevEv=makeEvidence({evidenceId:'ev-prev',taskKey:prevKey,criterionId:'crit-a',sourceSha:H,treeSha:TR,result:'PASS',kind:'RECEIPT'})
  const prev=deepFreeze(makeSnapshot({
    anchor:makeAnchor({baseSha:null,headSha:H,treeSha:TR}),
    tasks:[{taskKey:prevKey,evidenceIds:[prevEv.evidenceId],progress:'VERIFIED',reconciliation:'CURRENT'}],
  }))
  const anchor=makeAnchor({baseSha:H,headSha:H2,treeSha:TR2,revision:6})
  const anchorBefore=structuredClone(anchor)
  const r=await readContinuityPreview({github:source,taskIndex:{async scanTasks(){return {data:[taskRow('task-a')],scope:{kind:'PROJECT',projectId:'proj-1',versionId:'ver-1'},revision:5,observedAt:NOW,completeness:{status:'complete'},allowedActions:[]}}}},'user-9',{
    scope:SCOPE,anchor,
    github:{repository:REPO,previous:{headSha:first.headSha,cursor:first.watermarkCandidate?.cursor??null}},
    previousSnapshot:prev,previousAnchor:prev.anchor,
    evidence:[prevEv],tasks:[spec('task-a',{criteria:['crit-a'],writeSet:['src/a/']})],
  })
  void port
  assert.equal(r.mappingFrozen,true)
  assert.equal(parseProposal(r.proposal).ok,true)
  assert.deepEqual(r.proposal.anchor,anchorBefore,'anchor not rewritten by preview')
  assert.equal(r.readyForConfirmation,false)
  assert.equal(r.canAdvanceWatermark,false)
  assert.notEqual(r.tasks[0].progress,'VERIFIED')
  assert.ok(r.proposal.next.some(n=>n.action==='reconcile-sources'))
  assert.equal(prev.tasks[0].progress,'VERIFIED','previous confirmed snapshot untouched')
})

test('C03 local git source end-to-end through readContinuityPreview',async t=>{
  const base=process.env.C03_TMP_BASE||'D:/xDev/_tmp/tally-i780-r81/c03-test-work'
  mkdirSync(base,{recursive:true})
  const dir=mkdtempSync(join(base,'git-'))
  t.after(()=>{try{rmSync(dir,{recursive:true,force:true,maxRetries:20,retryDelay:50})}catch{}})
  const env={...process.env,GIT_CONFIG_NOSYSTEM:'1',GIT_CONFIG_GLOBAL:process.platform==='win32'?'NUL':'/dev/null',GIT_TERMINAL_PROMPT:'0'}
  const git=(args)=>{
    const r=spawnSync('git',args,{cwd:dir,encoding:'utf8',env,timeout:15000})
    assert.equal(r.status,0,'git failed: '+r.stderr)
    return r.stdout.trim()
  }
  git(['-c','init.defaultBranch=main','init'])
  git(['config','user.name','C03 Test'])
  git(['config','user.email','c03@example.test'])
  git(['config','core.autocrlf','false'])
  git(['config','commit.gpgsign','false'])
  mkdirSync(join(dir,'src'),{recursive:true})
  writeFileSync(join(dir,'README.md'),'initial readme\n')
  writeFileSync(join(dir,'src','a.ts'),'export const a = 1\n')
  git(['add','-A'])
  git(['commit','-m','initial'])

  const local=createLocalGitSource({workspacePath:(repoId,alias)=>repoId==='repo-1'&&alias==='ws-main'?dir:null},{now:()=>NOW})
  const first=await local.read({scope:SCOPE,alias:'ws-main'})
  assert.equal(first.coverage.status,'complete')
  const k=taskKey('task-a')
  const anchor=makeAnchor({baseSha:null,headSha:first.headSha,treeSha:first.treeSha})
  const prevEv=makeEvidence({evidenceId:'ev-local-1',taskKey:k,criterionId:'crit-a',sourceSha:first.headSha,treeSha:first.treeSha,result:'PASS',kind:'RECEIPT'})
  const prev=makeSnapshot({
    anchor,
    tasks:[{taskKey:k,evidenceIds:[prevEv.evidenceId],progress:'VERIFIED',reconciliation:'CURRENT'}],
  })
  const taskIndex={async scanTasks(){
    return {data:[taskRow('task-a')],scope:{kind:'PROJECT',projectId:'proj-1',versionId:'ver-1'},revision:5,observedAt:NOW,completeness:{status:'complete'},allowedActions:[]}
  }}

  writeFileSync(join(dir,'README.md'),'updated unrelated docs\n')
  const docRun=await readContinuityPreview({local,taskIndex},'user-local',{
    scope:SCOPE,anchor,
    local:{alias:'ws-main',previous:{headSha:first.headSha}},
    previousSnapshot:prev,previousAnchor:anchor,evidence:[prevEv],
    tasks:[spec('task-a',{criteria:['crit-a'],writeSet:['src/']})],
  })
  assert.equal(parseProposal(docRun.proposal).ok,true)
  assert.equal(docRun.tasks[0].progress,'VERIFIED')
  assert.equal(docRun.tasks[0].reconciliation,'CURRENT')

  writeFileSync(join(dir,'src','a.ts'),'export const a = 2\n')
  const codeRun=await readContinuityPreview({local,taskIndex},'user-local',{
    scope:SCOPE,anchor,
    local:{alias:'ws-main',previous:{headSha:first.headSha}},
    previousSnapshot:prev,previousAnchor:anchor,evidence:[prevEv],
    tasks:[spec('task-a',{criteria:['crit-a'],writeSet:['src/']})],
  })
  assert.equal(parseProposal(codeRun.proposal).ok,true)
  assert.equal(codeRun.tasks[0].reconciliation,'STALE')
  assert.notEqual(codeRun.tasks[0].progress,'VERIFIED')
})

test('tryBuildContinuityPreview returns structured refusal for invalid input',()=>{
  const bad=tryBuildContinuityPreview({scope:{...SCOPE,ref:''},anchor:makeAnchor(),observations:[]})
  assert.equal(bad.ok,false)
  assert.equal(typeof bad.error.code,'string')
})

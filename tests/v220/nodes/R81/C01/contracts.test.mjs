import test from 'node:test'
import assert from 'node:assert/strict'
import * as root from '../../../../../packages/tally-contracts/src/index.ts'
import * as c from '../../../../../packages/tally-contracts/src/continuity/index.ts'

const clone=x=>structuredClone(x)
const mustParse=(fn,x)=>{
  const r=fn(x)
  assert.equal(r.ok,true,JSON.stringify(r))
  return r.value
}
const mustFail=(fn,x,expectedPath)=>{
  const r=fn(x)
  assert.equal(r.ok,false,'expected rejection: '+JSON.stringify(x))
  assert.equal(r.error.code,'INVALID_INPUT')
  assert.equal(r.error.retryable,false)
  if(expectedPath!==undefined)assert.equal(r.error.path,expectedPath)
}

const SHA1='a'.repeat(40),TREE1='b'.repeat(40),SHA2='c'.repeat(40)
const taskKey={projectId:'proj-1',versionId:'ver-1',phase:'implementation',taskId:'task-1'}

test('all nine L2 v1 contracts parse their shared samples and round-trip through root exports',()=>{
  const names=['Scope','Anchor','ImportSource','Observation','Proposal','Evidence','Handoff','Receipt','Snapshot']
  assert.deepEqual(Object.keys(c.V1_CONTRACT_PARSERS).sort(),[...names].sort())
  assert.deepEqual(Object.keys(c.V1_CONTRACT_SAMPLES).sort(),[...names].sort())
  for(const name of names){
    const sample=c.V1_CONTRACT_SAMPLES[name]
    assert.notEqual(sample,undefined,name)
    const parsed=mustParse(c.V1_CONTRACT_PARSERS[name],clone(sample))
    assert.deepEqual(parsed,sample,name+' round-trip')
  }
  // Root re-exports without breaking the pre-existing Scope / Receipt / parseScope / parseReceipt.
  assert.equal(typeof root.Scope,'undefined') // type-only in TS, never a runtime value
  assert.equal(typeof root.parseScope,'function')
  assert.equal(typeof root.parseReceipt,'function')
  // A02 locks root runtime exports to the original 14 keys (types are erased); runtime continuity codecs live in continuity/index.ts.
  assert.deepEqual(Object.keys(root).sort(),['ACTIONS','INPUT_LIMITS','PHASES','RECEIPT_STATES','parseCommand','parseEvidenceKey','parsePhase','parseProfile',
    'parseRead','parseReceipt','parseScope','parseTaskKey','permits','receiptOutcome'].sort())
  assert.equal(typeof c.parseContinuityScope,'function')
  assert.equal(typeof c.parseContinuityReceipt,'function')
  assert.equal(c.parseContinuityScope(c.SCOPE_SAMPLE).ok,true)
  assert.equal(c.parseContinuityReceipt(c.RECEIPT_SAMPLE).ok,true)
  assert.equal(c.parseScope(c.SCOPE_SAMPLE).ok,true)
  assert.equal(root.parseTaskKey({projectId:'proj-1',versionId:'ver-1',phase:'implementation',taskId:'task-1'}).ok,true)
  assert.equal(root.parseScope({kind:'PROJECT',projectId:'proj-1',versionId:null}).ok,true)
})

test('Scope binds a domain TaskKey, keeps branch refs and never trusts arbitrary actor input shapes',()=>{
  const withTask=mustParse(c.parseScope,{...clone(c.SCOPE_SAMPLE),taskKey,actor:'host-user-1'})
  assert.deepEqual(withTask.taskKey,taskKey)
  assert.equal(withTask.actor,'host-user-1')
  assert.equal(mustParse(c.parseScope,{...clone(c.SCOPE_SAMPLE),schemaVersion:1}).schemaVersion,1)
  // Cross-domain taskKey is refused (taskKey belongs to another version or project).
  mustFail(c.parseScope,{...clone(c.SCOPE_SAMPLE),taskKey:{...taskKey,versionId:'other-version'}},'taskKey')
  mustFail(c.parseScope,{...clone(c.SCOPE_SAMPLE),taskKey:{...taskKey,projectId:'other-project'}})
  // Task title is not a taskKey.
  mustFail(c.parseScope,{...clone(c.SCOPE_SAMPLE),taskKey:'Fix login bug'})
  mustFail(c.parseScope,{...clone(c.SCOPE_SAMPLE),repoId:''},'repoId')
  mustFail(c.parseScope,{...clone(c.SCOPE_SAMPLE),ref:'https://evil.example/repo'})
  mustFail(c.parseScope,{...clone(c.SCOPE_SAMPLE),schemaVersion:2},'schemaVersion')
  mustFail(c.parseScope,{...clone(c.SCOPE_SAMPLE),unexpected:true})
})

test('Anchor requires full source object IDs and separates evidence commits and digests',()=>{
  assert.equal(mustParse(c.parseAnchor,{...clone(c.ANCHOR_SAMPLE),baseSha:null}).baseSha,null)
  assert.equal(mustParse(c.parseAnchor,{...clone(c.ANCHOR_SAMPLE),evidenceSha:SHA2}).evidenceSha,SHA2)
  mustFail(c.parseAnchor,{...clone(c.ANCHOR_SAMPLE),headSha:'abc123'},'headSha')
  mustFail(c.parseAnchor,{...clone(c.ANCHOR_SAMPLE),treeSha:'B'.repeat(40)})
  mustFail(c.parseAnchor,{...clone(c.ANCHOR_SAMPLE),headSha:SHA1,treeSha:'d'.repeat(64)},'treeSha')
  mustFail(c.parseAnchor,{...clone(c.ANCHOR_SAMPLE),baseSha:'short'},'baseSha')
  mustFail(c.parseAnchor,{...clone(c.ANCHOR_SAMPLE),planDigest:'not-a-digest'},'planDigest')
  mustFail(c.parseAnchor,{...clone(c.ANCHOR_SAMPLE),observedAt:'2026-12-25'},'observedAt')
  mustFail(c.parseAnchor,{...clone(c.ANCHOR_SAMPLE),bindingRevision:-1},'bindingRevision')
})

test('ImportSource supports exactly the eight L2 kinds with trusted locators, alias and dirty rules',()=>{
  assert.deepEqual(Object.keys(c.IMPORT_SOURCE_SAMPLES).sort(),[...c.IMPORT_SOURCE_KINDS].sort())
  for(const kind of c.IMPORT_SOURCE_KINDS){
    const s=c.IMPORT_SOURCE_SAMPLES[kind]
    assert.equal(s.kind,kind)
    assert.deepEqual(mustParse(c.parseImportSource,clone(s)),s)
  }
  // GitHub sources are trusted resource locators, never arbitrary URLs.
  mustFail(c.parseImportSource,{kind:'githubRef',repository:'https://evil.example/a/b',ref:'main'},'repository')
  mustFail(c.parseImportSource,{kind:'pr',number:0},'number')
  mustFail(c.parseImportSource,{kind:'pr',number:1.5},'number')
  mustFail(c.parseImportSource,{kind:'commit',sha:'deadbeef'},'sha')
  // Local directories are opaque host-mapped aliases, not paths.
  mustFail(c.parseImportSource,{kind:'worktree',alias:'D:/code/tally',dirty:true},'alias')
  mustFail(c.parseImportSource,{kind:'worktree',alias:'../other',dirty:true},'alias')
  mustFail(c.parseImportSource,{kind:'worktree',alias:'/abs/path',dirty:true},'alias')
  // Uncommitted changes without a commit must be marked dirty.
  const dirty=mustParse(c.parseImportSource,{kind:'worktree',alias:'local-ws',commit:null})
  assert.equal(dirty.dirty,true)
  mustFail(c.parseImportSource,{kind:'worktree',alias:'local-ws',commit:null,dirty:false},'dirty')
  mustFail(c.parseImportSource,{kind:'unknown-source'})
})

test('Observation coverage separates truncation, invisible resources, deletions and drafts',()=>{
  const partial=clone(c.OBSERVATION_SAMPLE)
  partial.coverage={status:'partial',truncated:true,invisible:['hidden-1'],deleted:['gone-1'],drafts:['draft-1'],gaps:['page:2']}
  assert.deepEqual(mustParse(c.parseObservation,partial),partial)
  // An invisible resource must never be reported as deleted.
  const overlap=clone(partial)
  overlap.coverage.deleted=['hidden-1']
  mustFail(c.parseObservation,overlap,'coverage.deleted')
  // Partial coverage names its gaps.
  const noGaps=clone(c.OBSERVATION_SAMPLE)
  noGaps.coverage={status:'partial',truncated:false,invisible:[],deleted:[],drafts:[],gaps:[]}
  mustFail(c.parseObservation,noGaps,'coverage.gaps')
  mustFail(c.parseObservation,{...clone(c.OBSERVATION_SAMPLE),digest:'xyz'},'digest')
  mustFail(c.parseObservation,{...clone(c.OBSERVATION_SAMPLE),sourceKind:'nope'},'sourceKind')
  mustFail(c.parseObservation,{...clone(c.OBSERVATION_SAMPLE),locator:'../outside'})
})

test('Proposal keeps matches inside scope domain, conflicts explicit and rejects client verdict fields',()=>{
  const p=clone(c.PROPOSAL_SAMPLE)
  p.matches=[{sourceId:'src-1',taskKey,basis:'EXPLICIT'}]
  assert.deepEqual(mustParse(c.parseProposal,p).matches,p.matches)
  // Auto-matching into another version/domain is refused; it belongs in conflicts.
  mustFail(c.parseProposal,{...p,matches:[{sourceId:'src-1',taskKey:{...taskKey,versionId:'other'},basis:'SUGGESTED'}]},'matches[0].taskKey')
  const cross=clone(p)
  cross.conflicts=[{sourceId:'src-1',candidates:[taskKey,{...taskKey,versionId:'ver-2'}],reason:'CROSS_VERSION'}]
  assert.equal(mustParse(c.parseProposal,cross).conflicts.length,1)
  mustFail(c.parseProposal,{...p,sourceDigest:'bad'},'sourceDigest')
  mustFail(c.parseProposal,{...p,expectedRevision:-2},'expectedRevision')
  mustFail(c.parseProposal,{...p,expiresAt:'2026/12/25'},'expiresAt')
  mustFail(c.parseProposal,{...p,next:[{action:'open',label:'go',href:'javascript:alert(1)'}]})
})

test('Evidence distinguishes source commit from readable ref and submitter claim from verifier receipt',()=>{
  assert.equal(c.EVIDENCE_SAMPLES.claim.kind,'CLAIM')
  assert.equal(c.EVIDENCE_SAMPLES.receipt.kind,'RECEIPT')
  assert.deepEqual(mustParse(c.parseEvidence,clone(c.EVIDENCE_SAMPLES.claim)),c.EVIDENCE_SAMPLES.claim)
  for(const result of c.EVIDENCE_RESULTS){
    assert.equal(mustParse(c.parseEvidence,{...clone(c.EVIDENCE_SAMPLES.receipt),result}).result,result)
  }
  mustFail(c.parseEvidence,{...clone(c.EVIDENCE_SAMPLES.receipt),kind:'VERIFIED'},'kind')
  mustFail(c.parseEvidence,{...clone(c.EVIDENCE_SAMPLES.receipt),result:'PASSED'},'result')
  mustFail(c.parseEvidence,{...clone(c.EVIDENCE_SAMPLES.receipt),sourceSha:'123'},'sourceSha')
  mustFail(c.parseEvidence,{...clone(c.EVIDENCE_SAMPLES.receipt),ref:{kind:'report'}},'ref')
  mustFail(c.parseEvidence,{...clone(c.EVIDENCE_SAMPLES.receipt),summary:'token=ghp_123456789012345'},'summary')
})

test('Handoff requires schemaVersion 1, matching domain taskKey and safe repo-relative writeSet',()=>{
  assert.deepEqual(mustParse(c.parseHandoff,clone(c.HANDOFF_SAMPLE)),c.HANDOFF_SAMPLE)
  const noVersion=clone(c.HANDOFF_SAMPLE)
  delete noVersion.schemaVersion
  mustFail(c.parseHandoff,noVersion,'schemaVersion')
  mustFail(c.parseHandoff,{...clone(c.HANDOFF_SAMPLE),schemaVersion:2},'schemaVersion')
  mustFail(c.parseHandoff,{...clone(c.HANDOFF_SAMPLE),taskKey:{...taskKey,versionId:'ver-2'}})
  for(const bad of ['../outside','/abs/path','C:/repo/x','a\\b','./dot/segment']){
    mustFail(c.parseHandoff,{...clone(c.HANDOFF_SAMPLE),writeSet:[bad]},'writeSet[0]')
  }
  assert.equal(mustParse(c.parseHandoff,{...clone(c.HANDOFF_SAMPLE),writeSet:['packages/a/','README.md']}).writeSet.length,2)
  mustFail(c.parseHandoff,{...clone(c.HANDOFF_SAMPLE),acceptance:[]},'acceptance')
  mustFail(c.parseHandoff,{...clone(c.HANDOFF_SAMPLE),sourceRefs:[{bad:true}]},'sourceRefs[0]')
})

test('Receipt may be incomplete and routes incomplete receipts to pending verification',()=>{
  const complete=c.RECEIPT_SAMPLES.complete,incomplete=c.RECEIPT_SAMPLES.incomplete
  assert.deepEqual(mustParse(c.parseReceipt,clone(complete)),complete)
  assert.equal(c.isCompleteReceipt(complete),true)
  assert.equal(c.receiptDisposition(complete),'READY')
  const parsedIncomplete=mustParse(c.parseReceipt,clone(incomplete))
  assert.equal(c.isCompleteReceipt(parsedIncomplete),false)
  assert.equal(c.receiptDisposition(parsedIncomplete),'PENDING_VERIFICATION')
  mustFail(c.parseReceipt,{...complete,sourceSha:'abc'},'sourceSha')
  mustFail(c.parseReceipt,{...complete,changedPaths:['../escape']},'changedPaths[0]')
  mustFail(c.parseReceipt,{...complete,checks:[{id:'unit',result:'MAYBE'}]},'checks[0].result')
})

test('Snapshot links task evidence, handoffs, leases, decisions and suggestions with reconciliation states',()=>{
  assert.deepEqual(mustParse(c.parseSnapshot,clone(c.SNAPSHOT_SAMPLE)),c.SNAPSHOT_SAMPLE)
  assert.deepEqual([...c.WORK_PROGRESS],['UNKNOWN','CLAIMED_ONLY','IMPLEMENTED','PARTIAL','VERIFIED'])
  assert.deepEqual([...c.RECONCILIATION_STATUS],['CURRENT','STALE','CONFLICT','INCOMPLETE'])
  const badVerified=clone(c.SNAPSHOT_SAMPLE)
  badVerified.tasks[0]={...badVerified.tasks[0],progress:'VERIFIED',evidenceIds:[]}
  mustFail(c.parseSnapshot,badVerified,'tasks[0].evidenceIds')
  const prev=clone(c.SNAPSHOT_SAMPLE)
  prev.previousRevision=prev.revision
  mustFail(c.parseSnapshot,prev,'previousRevision')
  mustFail(c.parseSnapshot,{...clone(c.SNAPSHOT_SAMPLE),activeHandoffs:[{handoffId:'x'}]},'activeHandoffs[0]')
})

test('parsers are pure: inputs are never mutated and invalid prototypes are refused',()=>{
  const input=clone(c.HANDOFF_SAMPLE)
  const snapshotJson=JSON.stringify(input)
  c.parseHandoff(input)
  assert.equal(JSON.stringify(input),snapshotJson)
  const proto=Object.assign(Object.create({}),input)
  mustFail(c.parseHandoff,proto)
  assert.equal(typeof c.importSourceKey,'function')
  assert.equal(c.importSourceKey(c.IMPORT_SOURCE_SAMPLES.githubRef),c.importSourceKey(c.IMPORT_SOURCE_SAMPLES.githubRef))
  assert.notEqual(c.importSourceKey(c.IMPORT_SOURCE_SAMPLES.pr),c.importSourceKey({kind:'pr',number:13}))
  assert.equal(SHA2.length,40)
})

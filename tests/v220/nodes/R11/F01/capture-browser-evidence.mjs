// Captures real Chinese browser screenshots + MP4 interaction video via Chromium, and writes a
// corrected, assertion-verified INTERACTION_TRACE.json cross-referenced to the browser artifacts.
// Usage (from repo root):
//   node --experimental-strip-types tests/v220/nodes/R11/F01/capture-browser-evidence.mjs
import {mkdtempSync,rmSync,readFileSync,writeFileSync,existsSync,mkdirSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join,dirname} from 'node:path'
import {fileURLToPath} from 'node:url'
import {spawnSync} from 'node:child_process'
import assert from 'node:assert/strict'
import {buildBrowserHarness,writeBrowserHtml} from './browser-build.mjs'
import {makeAuth,makeTaskPort,T0,realR14,hasRealR14} from './helpers.mjs'
import * as B from '../../../../../packages/tally-engineering-business/src/r11/index.ts'

const here = dirname(fileURLToPath(import.meta.url))
const repoRoot = join(here,'../../../../..')
const outRel = 'docs/versions/v2.2.0/r11/evidence/F01/browser'
const outAbs = join(repoRoot,outRel)
mkdirSync(outAbs,{recursive:true})

const python = process.env.PYTHON || 'python'
const r14 = hasRealR14 ? realR14 : null

// ---------------------------------------------------------------------------
// Part A: verified logic trace (every step asserted before being recorded).
// ---------------------------------------------------------------------------
const DAY = 24*60*60*1000
const trace = {
  schemaVersion: 2,
  kind: 'VERIFIED_INTERACTION_TRACE',
  generatedAt: new Date().toISOString(),
  description: 'Assertion-verified consumer state-machine trace plus references to real Chromium component mount screenshots and MP4 video (browser/BROWSER_INTERACTION_LOG.json).',
  r14ConnectedInLogicTrace: !!r14,
  steps: [],
  browserEvidence: null,
}
function push(step, data) {
  trace.steps.push({step: trace.steps.length + 1, action: step, ...data})
}

const auth = makeAuth()
const port = makeTaskPort({asyncMode: true, delayMs: 2})
let s = B.createChatState({projectId:'p1',versionId:'v1',timeZone:'UTC'})
push('createChatState',{projectId:s.projectId,versionId:s.versionId,userId:auth.userId,grantId:auth.grantId,epoch:auth.epoch,proposalCount:0})

const ing = B.submitChatInput(s,{
  messageId:'trace-msg-1',text:'帮我微调模型，导入 MM-Dict 作为 FIT',now:T0,auth,r14,ttlMs:2*DAY,
})
assert.equal(ing.ok,true)
assert.equal(ing.cards.length,2,'Chinese comma produced 2 cards')
s = ing.state
const [idA,idB] = ing.proposalIds
const cardA0 = s.proposals.find(c=>c.proposalId===idA)
assert.ok(cardA0.missingFields.length>0,'train card initially missing fields')
push('submitChatInput:zh-comma-two-intents',{
  text:'帮我微调模型，导入 MM-Dict 作为 FIT',
  cards:ing.cards.map(c=>({proposalId:c.proposalId,templateId:c.templateId,status:c.status,missingFields:c.missingFields})),
  tasksCreated:s.tasks.length,trainingTriggered:ing.trainingTriggered,
})

const fill = B.fillProposalFields(s,{
  proposalId:idA,patch:{direction:'zh-my',maxSteps:16},now:T0+50,auth,r14,requestId:'trace-fill-a',
})
assert.equal(fill.ok,true)
assert.deepEqual(fill.missingFields,[])
s = fill.state
push('fillProposalFields:cardA',{proposalId:idA,values:fill.card.values,missingFields:fill.missingFields,r14Connected:fill.r14Connected})

const cfA1 = await B.confirmProposal(s,{proposalId:idA,now:T0+100,auth,r14,confirmationId:'trace-cf-a1',taskPort:port})
assert.equal(cfA1.ok,true,cfA1.code)
assert.equal(cfA1.created,true)
assert.equal(cfA1.card.status,'consumed')
s = cfA1.state

const cfA2 = await B.confirmProposal(s,{proposalId:idA,now:T0+120,auth,r14,confirmationId:'trace-cf-a2-retry',taskPort:port})
assert.equal(cfA2.ok,true)
assert.equal(cfA2.duplicate,true)
assert.equal(cfA2.taskId,cfA1.taskId)
const createsForA = port.calls.filter(c=>c.op==='create'&&c.proposalId===idA).length
assert.equal(createsForA,1,'duplicate confirm produced only one physical create')
push('duplicateConfirm:cardA',{proposalId:idA,firstTaskId:cfA1.taskId,duplicateTaskId:cfA2.taskId,physicalCreatesForA:createsForA,cardStatus:cfA2.card.status})

const cfB = await B.confirmProposal(s,{proposalId:idB,now:T0+200,auth,r14,confirmationId:'trace-cf-b1',taskPort:port})
assert.equal(cfB.ok,true)
assert.notEqual(cfB.taskId,cfA1.taskId)
s = cfB.state
push('confirm:cardB',{proposalId:idB,taskId:cfB.taskId,distinctFromCardA:true,values:cfB.card.values})

const arch = B.archiveDailySummary(s,{now:T0+300,auth,r14})
assert.equal(arch.ok,true)
s = arch.state
const sumId = arch.summary.summaryId
push('archiveDailySummary:day1',{
  summaryId:sumId,partition:arch.summary.partition,sourceRefs:arch.summary.sourceRefs,
  clueOnly:arch.summary.clueOnly,authoritative:arch.summary.authoritative,status:arch.summary.status,
})

const cont = B.continueCrossDay(s,{now:T0+DAY,auth,r14})
assert.equal(cont.ok,true)
assert.ok(cont.summaries.some(x=>x.summaryId===sumId),'cross-day retrieved yesterday summary')
push('continueCrossDay:day2',{
  today:cont.today,summaryIds:cont.summaries.map(x=>x.summaryId),
  summarySourceRefs:cont.summaries[0]?.sourceRefs,cluesOnly:cont.cluesOnly,
})

// Corrected revoked-auth step: create a REAL pending manual card and keep its state in s BEFORE confirming.
const pendingManual = B.createManualProposal(s,{
  entryId:'trace-pending-manual',templateId:'general',fields:{goal:'待确认后再被撤权拦截的任务'},now:T0+DAY+50,auth,r14,ttlMs:DAY,
})
assert.equal(pendingManual.ok,true)
s = pendingManual.state
const pendingId = pendingManual.card.proposalId
assert.ok(s.proposals.some(c=>c.proposalId===pendingId && c.status==='pending'),'pending card really exists in state before revoke confirm')
const portCreatesBeforeRevoke = port.calls.filter(c=>c.op==='create').length
const revCf = await B.confirmProposal(s,{proposalId:pendingId,now:T0+DAY+60,auth:{...auth,revoked:true},r14,taskPort:port})
assert.equal(revCf.ok,false)
assert.equal(revCf.code,'AUTH_REVOKED')
assert.equal(revCf.state.proposals.find(c=>c.proposalId===pendingId).status,'invalidated')
assert.equal(port.calls.filter(c=>c.op==='create').length,portCreatesBeforeRevoke,'revoked confirm made zero new create calls')
s = revCf.state
push('confirmWithRevokedAuth:realPendingCard',{
  proposalId:pendingId,proposalExistedBeforeConfirm:true,ok:revCf.ok,code:revCf.code,
  cardStatus:revCf.state.proposals.find(c=>c.proposalId===pendingId).status,
  physicalCreateCallsUnchanged:true,
})

// Unclaimed expired proposal check on a real card that exists in state.
const expIn = B.submitChatInput(s,{messageId:'trace-exp',text:'用中缅语料训练 8 步',now:T0+DAY+100,auth,r14,ttlMs:1000})
s = expIn.state
const expId = expIn.proposalIds[0]
const expCf = await B.confirmProposal(s,{proposalId:expId,now:T0+DAY+1100,auth,r14,taskPort:port})
assert.equal(expCf.ok,false)
assert.equal(expCf.code,'PROPOSAL_EXPIRED')
push('confirmExpiredProposal:realExpiredCard',{proposalId:expId,code:expCf.code,status:expCf.state.proposals.find(c=>c.proposalId===expId).status})

// Manual fallback PARTIAL_NO_R14 trace with deterministic manual entry.
const manManual = B.createManualProposal(s,{templateId:'intake',fields:{source:'MM-Dict',purpose:'FIT'},now:T0+DAY+200,auth,r14:null})
assert.equal(manManual.ok,true)
assert.equal(manManual.completion,'PARTIAL_NO_R14')
push('manualFallback:createManualProposal',{proposalId:manManual.card.proposalId,completion:manManual.completion,r14Connected:manManual.r14Connected,manualEntryAvailable:manManual.manualEntryAvailable})

// ---------------------------------------------------------------------------
// Part B: real Chromium screenshots + video via Python Playwright.
// ---------------------------------------------------------------------------
const workDir = mkdtempSync(join(tmpdir(),'f01-capture-'))
let captureResult = null
try {
  const js = join(workDir,'app.js')
  const html = join(workDir,'index.html')
  await buildBrowserHarness(js)
  writeBrowserHtml(js,html)
  const r = spawnSync(python,[
    join(here,'browser_runner.py'),'--mode','capture','--html',html,'--out',outAbs,
    '--expect-r14',hasRealR14 ? '1' : '0',
  ],{encoding:'utf8',timeout:240000,windowsHide:true,maxBuffer:16*1024*1024})
  if (r.status !== 0) {
    console.error('CAPTURE FAILED status=',r.status)
    console.error(r.stdout)
    console.error(r.stderr)
    process.exit(1)
  }
  captureResult = JSON.parse(r.stdout.trim().split(/\r?\n/).pop())
  assert.equal(captureResult.status,'PASS')
  assert.ok(existsSync(join(outAbs,'BROWSER_INTERACTION_LOG.json')))
  const browserLog = JSON.parse(readFileSync(join(outAbs,'BROWSER_INTERACTION_LOG.json'),'utf8'))
  assert.equal(browserLog.allStepsPassed,true)
  assert.ok(browserLog.screenshots.length >= 6)
  assert.ok(existsSync(join(outAbs,browserLog.video.file)) && browserLog.video.bytes > 10000,'real video file must exist and be non-trivial')

  trace.browserEvidence = {
    artifactDir: 'browser/',
    interactionLog: 'browser/BROWSER_INTERACTION_LOG.json',
    video: browserLog.video,
    screenshots: browserLog.screenshots.map(s => ({file:'browser/'+s.file,captionZh:s.captionZh,sha256:s.sha256,bytes:s.bytes})),
    browserChannel: browserLog.browserChannel,
    realBrowserAssertionsPassed: browserLog.steps.length,
  }
} finally {
  try { rmSync(workDir,{recursive:true,force:true}) } catch { /* ignore */ }
}

writeFileSync(join(repoRoot,'docs/versions/v2.2.0/r11/evidence/F01/INTERACTION_TRACE.json'),JSON.stringify(trace,null,2)+'\n','utf8')
console.log(JSON.stringify({traceSteps: trace.steps.length, screenshots: trace.browserEvidence.screenshots.length, video: trace.browserEvidence.video},null,2))

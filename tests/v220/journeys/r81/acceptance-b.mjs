// R8.1 C12 (#780) Independent Acceptance B on actual stage.mjs output + staged start.mjs composition root.
// Creates a fresh Git repo with no Tally identifier, no ADS and no Issue; two independent features and one
// unfinished requirement; exports one handoff to a second isolated directory which implements partial work
// and commits (deterministic edits, no model calls). Submits plain-text "全部完成", then Commit+partial tests,
// then failing evidence and success evidence. Records real temp Git, simulated transport and real GitHub separately.
import {existsSync,writeFileSync,mkdirSync,readFileSync,statSync} from 'node:fs'
import {join} from 'node:path'
import {fileURLToPath,pathToFileURL} from 'node:url'
import assert from 'node:assert/strict'
import {
  REPO_ROOT,sha256,runProcess,git,makeWorkDir,writeJson,writeText,makeRef,parseTapByName,parseTapSummary,cleanChildEnv,authedClient,
} from './lib/common.mjs'
import {
  stagedApis,withStoppedStore,seedRepositoriesAndRoots,seedPlanGraphs,buildPlanGraph,makeWorkflowsProvider,
  startStagedInProcess,createProjectVersionBound,applyProposal,stateQuery,tableCounts,loginHttp,
  stageProduction,startStagedChild,
} from './lib/staged-harness.mjs'

export async function runAcceptanceB(opts={}){
  const repoRoot=opts.repoRoot||REPO_ROOT
  const workDir=opts.workDir||makeWorkDir('r81-b-run-')
  const evidenceDir=opts.evidenceDir||join(workDir,'evidence')
  mkdirSync(evidenceDir,{recursive:true})
  // Use a brand-new OS temp root whose full path has zero Tally identifier (not nested under tally-* work dirs).
  const isoRoot=makeWorkDir('indep-b-')
  assert.equal(isoRoot.toLowerCase().includes('tally'),false,'isolated root path must not contain Tally identifier')
  const t0=Date.now()
  const checks=[]
  const commands=[]
  const addCheck=(id,ok,observed,expected)=>{checks.push({id,pass:!!ok,expected,observed})}

  // 1. Fresh temporary Git repository without Tally identifiers, ADS or Issue links.
  const repoDir=join(isoRoot,'indep-sample-repo')
  mkdirSync(repoDir,{recursive:true})
  assert.equal(repoDir.toLowerCase().includes('tally'),false,'repo path must not contain Tally identifier')
  git(repoDir,['init','-b','main'])
  git(repoDir,['config','user.name','Independent Author'])
  git(repoDir,['config','user.email','author@indep.example'])
  writeFileSync(join(repoDir,'feature-a.mjs'),'export function addA(x){ return x+1 }\n')
  writeFileSync(join(repoDir,'feature-b.mjs'),'export function doubleB(x){ return x*2 }\n')
  writeFileSync(join(repoDir,'feature-c.mjs'),'export function combineC(x,y){ throw new Error("not implemented") }\n')
  writeFileSync(join(repoDir,'feature-a.test.mjs'),'import {test} from "node:test"; import assert from "node:assert/strict"; import {addA} from "./feature-a.mjs"; test("crit-alpha",()=>assert.equal(addA(1),2))\n')
  writeFileSync(join(repoDir,'feature-b.test.mjs'),'import {test} from "node:test"; import assert from "node:assert/strict"; import {doubleB} from "./feature-b.mjs"; test("crit-beta",()=>assert.equal(doubleB(2),4))\n')
  writeFileSync(join(repoDir,'feature-c.test.mjs'),[
    'import {test} from "node:test"; import assert from "node:assert/strict"; import {combineC} from "./feature-c.mjs";',
    'test("crit-gamma-a",()=>assert.equal(combineC(2,3).sum,5));',
    'test("crit-gamma-b",()=>assert.equal(combineC(2,3).label,"5"));',
    '',
  ].join('\n'))
  writeFileSync(join(repoDir,'README.md'),[
    '# Independent sample workspace',
    '',
    'Requirements:',
    '- FEATURE_ALPHA: addA returns x+1, criterion crit-alpha.',
    '- FEATURE_BETA: doubleB returns 2x, criterion crit-beta.',
    '- FEATURE_GAMMA: combineC returns {sum,label}; criteria crit-gamma-a and crit-gamma-b. This requirement is unfinished.',
    '',
  ].join('\n'))
  git(repoDir,['add','.'])
  git(repoDir,['commit','-m','feat: two independent features and one unfinished requirement'])
  const baseSha=git(repoDir,['rev-parse','HEAD']),baseTree=git(repoDir,['rev-parse','HEAD^{tree}'])
  const tracked=git(repoDir,['ls-files']).split(/\r?\n/).filter(Boolean)
  const tallyHits=tracked.filter(f=>/tally/i.test(readFileSync(join(repoDir,f),'utf8')))
  const hasAds=existsSync(join(repoDir,'.dev-standard'))||existsSync(join(repoDir,'ADS.md'))
  const remotes=git(repoDir,['remote','-v'])
  addCheck('B_REPO_CLEAN_PRECONDITIONS',!hasAds&&remotes===''&&tallyHits.length===0&&!repoDir.toLowerCase().includes('tally'),
    {hasAds,remotes,tallyHits,trackedCount:tracked.length,pathHasTally:repoDir.toLowerCase().includes('tally')},
    'no ADS, no git remote / Issue source, zero Tally identifiers in path or tracked contents')

  // 2. Second isolated directory (separate git clone) implementing part of the exported requirement.
  const dir2=join(isoRoot,'second-isolated-export')
  git(isoRoot,['clone',repoDir,dir2])
  git(dir2,['config','user.name','Second Directory Worker'])
  git(dir2,['config','user.email','worker2@indep.example'])
  const head=()=>git(dir2,['rev-parse','HEAD'])
  const tree=()=>git(dir2,['rev-parse','HEAD^{tree}'])

  // 3. Stage composition root and Host on a fresh isolated database.
  const out=opts.out,pin=opts.pin
  if(!out||!pin)throw new Error('runAcceptanceB requires actual stage out and pin')
  const apis=await stagedApis(out)
  const dataDir=join(isoRoot,'host-db')
  const stagedInstalls=[]
  let h=await startStagedInProcess({out,pin,mode:'init',location:dataDir})
  stagedInstalls.push({mode:'init',port:h.port})
  await h.stop()

  const repoId='repo-b-local',rootRef='ws-ext'
  await withStoppedStore(out,dataDir,store=>{
    seedRepositoriesAndRoots(store,[{repoId,name:'indep-local-no-slug',roots:[{rootRef,label:'ws-ext'}]}])
  })
  h=await startStagedInProcess({out,pin,mode:'open',location:dataDir,provide:undefined})
  // Close this portless bootstrap right away after seeding projects? Bootstrap in-process started without provide;
  // use its real HTTP to create project/version/binding and login, then close and seed plan_events.
  const login0=await loginHttp(h.origin,'owner-b','password-123',true)
  addCheck('B_STAGED_HOST_INIT_OPEN_LOGIN',login0.status===200,{status:login0.status,port:h.port},{status:200})
  let client=authedClient({origin:h.origin,cookie:login0.cookie,csrf:login0.csrf})
  const pv=await createProjectVersionBound(client,{projectName:'Independent Sample Repo',canonicalVersion:'v1.0.0',repoId,rootRef})
  const {projectId,versionId}=pv
  await h.stop()

  const nodeSpecs=[
    {taskId:'FEATURE_ALPHA',goal:'addA returns x+1 (criterion crit-alpha)',criteria:['crit-alpha'],writeSet:['feature-a.mjs','feature-a.test.mjs']},
    {taskId:'FEATURE_BETA',goal:'doubleB returns 2x (criterion crit-beta)',criteria:['crit-beta'],writeSet:['feature-b.mjs','feature-b.test.mjs']},
    {taskId:'FEATURE_GAMMA',goal:'combineC returns sum and label (criteria crit-gamma-a, crit-gamma-b)',criteria:['crit-gamma-a','crit-gamma-b'],writeSet:['feature-c.mjs','feature-c.test.mjs']},
  ]
  const tkOf=id=>({projectId,versionId,phase:'implementation',taskId:id})
  const gammaTk=tkOf('FEATURE_GAMMA')

  await withStoppedStore(out,dataDir,(store,a)=>{
    const g=buildPlanGraph({projectId,versionId,tasks:nodeSpecs,repoIdNum:101,digest:a.v220.digest})
    seedPlanGraphs(store,a.v220.digest,[g])
  })

  // Verifier ledger: submitter claims (CLAIM) and verifier receipts (RECEIPT) from real node --test TAP runs only.
  let ledgerEvidence=[]
  const provide=()=>({
    workspacePath:(r,rr)=>r===repoId&&rr===rootRef?dir2:null,
    workflows:makeWorkflowsProvider({projectId,versionId,headSha:baseSha,repo:'indep-local/workspace'}),
    continuityEvidence:async()=>ledgerEvidence,
  })
  h=await startStagedInProcess({out,pin,mode:'open',location:dataDir,provide:provide()})
  client=authedClient({origin:h.origin,cookie:login0.cookie,csrf:login0.csrf})
  const scope={projectId,versionId,repoId,ref:'main'}
  const commandsRun=commands
  const runsDir=join(evidenceDir,'acceptance-b-runs')

  function runVerifierTests(tag,taskId,criteriaToRecord,files,pattern){
    const args=['--test','--test-reporter=tap',...(pattern?['--test-name-pattern='+pattern]:[]),...files]
    const r=runProcess(process.execPath,args,{cwd:dir2,timeoutMs:120000,env:cleanChildEnv({NO_COLOR:'1'})})
    commandsRun.push(r.command+' (cwd=second-isolated-export, tag='+tag+')')
    writeText(join(runsDir,tag+'.tap.log'),r.stdout+'\n--- STDERR ---\n'+r.stderr)
    const byName=parseTapByName(r.stdout),summary=parseTapSummary(r.stdout)
    const commit=head(),tr=tree()
    const emitted=[]
    for(const cid of criteriaToRecord){
      let result=null
      if(byName.pass.includes(cid))result='PASS'
      else if(byName.fail.includes(cid))result='FAIL'
      if(!result)continue // only criteria actually executed to pass/fail get verifier evidence
      const evId='ev-ver-'+cid+'-'+commit.slice(0,12)+'-'+(result==='PASS'?'p':'f')
      const entry={
        evidenceId:evId,taskKey:tkOf(taskId),criterionId:cid,sourceSha:commit,treeSha:tr,
        environment:'windows-native-node24-'+process.version,command:args.join(' '),result,
        ref:makeRef('ref-'+sha256(tag+cid+commit).slice(0,20),'Verifier TAP log '+tag+' for '+cid),
        summary:'Real node --test subprocess exit '+r.status+'; TAP pass='+(summary.pass??0)+' fail='+(summary.fail??0)+' for criterion '+cid,
        kind:'RECEIPT',
      }
      if(!ledgerEvidence.some(e=>e.evidenceId===evId))ledgerEvidence.push(entry)
      emitted.push(entry)
    }
    return {tag,command:args.join(' '),exitCode:r.status,tap:summary,byName,commit,tree:tr,emitted}
  }

  async function currentRev(){
    const st=await stateQuery(client,scope)
    return st.body?.revision??0
  }
  async function applyReceipt(res,tag){
    const p=res.body.proposal
    const r=await client.post('/api/v1/continuity/apply',{
      ...scope,previewId:p.previewId,sourceDigest:p.sourceDigest,expectedRevision:p.expectedRevision,requestId:'b-apply-'+tag,decisions:[],
    })
    commandsRun.push(`POST /api/v1/continuity/apply tag=${tag} -> ${r.status}`)
    assert.equal(r.status,200,'apply failed '+tag+': '+JSON.stringify(r.body).slice(0,300))
    return r.body
  }
  const taskRow=(obj,id)=>obj?.tasks?.find(t=>t.taskKey.taskId===id)

  try{
    // Export ONE work item (FEATURE_GAMMA) as a real Handoff package.
    const hoRes=await client.post('/api/v1/continuity/handoff',{scope,taskKey:gammaTk,revision:0,requestId:'b-export-gamma-1',mode:'execute',lang:'zh'})
    assert.equal(hoRes.status,200,'handoff export failed: '+hoRes.raw)
    const pkg=hoRes.body
    const handoff=pkg.handoff||pkg
    const handoffId=handoff.handoffId
    writeText(join(evidenceDir,'acceptance-b-handoff-gamma.md'),pkg.markdown||handoff.goal||'')
    writeJson(join(evidenceDir,'acceptance-b-handoff-gamma.json'),pkg)
    addCheck('B_HANDOFF_EXPORTED_NOT_SENT',
      pkg.delivery?.exported===true&&pkg.delivery?.sent===false&&pkg.delivery?.dispatched===false&&(pkg.returnInstructions||'').length>0,
      {handoffId,delivery:pkg.delivery,hasMarkdown:(pkg.markdown||'').length>200,hasReturnInstructions:(pkg.returnInstructions||'').length>0,writeSet:handoff.writeSet,acceptance:handoff.acceptance},
      'handoff exported with prompt + return instructions; sent/accepted/dispatched remain false')

    // Step 0: initial state from local Git only (github:false -> zero GitHub calls).
    const initRunA=runVerifierTests('step0-alpha','FEATURE_ALPHA',['crit-alpha'],['feature-a.test.mjs'])
    const initRunB=runVerifierTests('step0-beta','FEATURE_BETA',['crit-beta'],['feature-b.test.mjs'])
    addCheck('B_INDEPENDENT_FEATURES_TESTS_PASS_AT_BASE',
      initRunA.exitCode===0&&initRunB.exitCode===0&&initRunA.emitted[0]?.result==='PASS'&&initRunB.emitted[0]?.result==='PASS',
      {alphaExit:initRunA.exitCode,betaExit:initRunB.exitCode,alphaEmissions:initRunA.emitted.length,betaEmissions:initRunB.emitted.length},
      'both independent feature tests really pass at base commit')
    const pv0=await client.post('/api/v1/continuity/preview',{...scope,github:false,local:{alias:rootRef,read:true},revision:0})
    assert.equal(pv0.status,200,'initial local preview failed '+pv0.raw)
    const snap1=await applyProposal(client,scope,pv0.body,'b-init-apply')
    assert.equal(snap1.status,200,'initial apply failed '+snap1.raw)
    addCheck('B_BASE_SNAPSHOT_A_B_VERIFIED_C_UNKNOWN',
      taskRow(snap1.body,'FEATURE_ALPHA')?.progress==='VERIFIED'&&taskRow(snap1.body,'FEATURE_BETA')?.progress==='VERIFIED'&&taskRow(snap1.body,'FEATURE_GAMMA')?.progress!=='VERIFIED',
      {revision:snap1.body.revision,head:snap1.body.anchor.headSha,tree:snap1.body.anchor.treeSha,
        alpha:taskRow(snap1.body,'FEATURE_ALPHA'),beta:taskRow(snap1.body,'FEATURE_BETA'),gamma:taskRow(snap1.body,'FEATURE_GAMMA')},
      'two independent features VERIFIED at base candidate while unfinished FEATURE_GAMMA is not VERIFIED')

    // Step 1: plain text "全部完成" (1a raw free-text preview, 1b with server-ledger CLAIM entries from the submission).
    const rawTextPreview=await client.post('/api/v1/continuity/receipt',{...scope,handoffId,text:'全部完成',requestId:'b-step1-raw-text',expectedRevision:1})
    assert.equal(rawTextPreview.status,200,'raw text receipt failed '+rawTextPreview.raw)
    const rawGamma=taskRow(rawTextPreview.body,'FEATURE_GAMMA')?.progress
    const revBeforeClaim=await currentRev()
    ledgerEvidence.push(
      {evidenceId:'ev-claim-gamma-a-'+rawTextPreview.body.proposal.previewId,taskKey:gammaTk,criterionId:'crit-gamma-a',sourceSha:head(),treeSha:tree(),environment:'external-plain-text-report',command:'report-claim',result:'PASS',ref:makeRef('ref-claim-'+sha256(rawTextPreview.body.proposal.previewId).slice(0,16),'Claim from preview '+rawTextPreview.body.proposal.previewId,'submitter'),summary:'Submitter plain-text report claim "全部完成" (preview '+rawTextPreview.body.proposal.previewId+')',kind:'CLAIM'},
      {evidenceId:'ev-claim-gamma-b-'+rawTextPreview.body.proposal.previewId,taskKey:gammaTk,criterionId:'crit-gamma-b',sourceSha:head(),treeSha:tree(),environment:'external-plain-text-report',command:'report-claim',result:'PASS',ref:makeRef('ref-claim-b-'+sha256(rawTextPreview.body.proposal.previewId).slice(0,16),'Claim B from preview '+rawTextPreview.body.proposal.previewId,'submitter'),summary:'Submitter plain-text report claim "全部完成" criterion B (preview '+rawTextPreview.body.proposal.previewId+')',kind:'CLAIM'},
    )
    const claimPreview=await client.post('/api/v1/continuity/receipt',{...scope,handoffId,text:'全部完成',requestId:'b-step1-claim-text',expectedRevision:revBeforeClaim})
    assert.equal(claimPreview.status,200,'claim text receipt failed '+claimPreview.raw)
    const c1=taskRow(claimPreview.body,'FEATURE_GAMMA')
    const revAfterPreview=await currentRev()
    addCheck('B_STEP1_PLAIN_TEXT_CLAIM_NOT_VERIFIED',
      rawGamma!=='VERIFIED'&&c1?.progress==='CLAIMED_ONLY'&&revAfterPreview===revBeforeClaim&&c1.codes.includes('CLAIM_ONLY_NO_VERIFIER_RECEIPT'),
      {rawTextOnlyProgress:rawGamma,withClaimLedgerProgress:c1?.progress,reconciliation:c1?.reconciliation,codes:c1?.codes,stateRevisionBeforeApply:revAfterPreview,expectedRevisionBeforeApply:revBeforeClaim},
      'pure text claim yields CLAIMED_ONLY (or UNKNOWN without structured claim), never VERIFIED, and receipt preview does not mutate active Snapshot revision')
    const snap2=await applyReceipt(claimPreview,'step1')
    addCheck('B_STEP1_APPLIED_SNAPSHOT_CLAIMED_ONLY',taskRow(snap2,'FEATURE_GAMMA')?.progress==='CLAIMED_ONLY'&&snap2.previousRevision===1,
      {revision:snap2.revision,previousRevision:snap2.previousRevision,gamma:taskRow(snap2,'FEATURE_GAMMA')},
      'applied Snapshot records FEATURE_GAMMA CLAIMED_ONLY linked to previous revision 1')

    // Step 2: second directory implements partial requirement and commits; partial test run passes only crit-gamma-a.
    writeFileSync(join(dir2,'feature-c.mjs'),'export function combineC(x,y){ const s=x+y; return {sum:s,label:"unfinished-label"} }\n')
    git(dir2,['add','feature-c.mjs'])
    git(dir2,['commit','-m','feat: implement partial gamma sum requirement'])
    const commit2=head(),tree2=tree()
    const dirtyAfterCommit=git(dir2,['status','--porcelain'])
    const partRun=runVerifierTests('step2-partial-gamma-a','FEATURE_GAMMA',['crit-gamma-a'],['feature-c.test.mjs'],'crit-gamma-a')
    runVerifierTests('step2-alpha','FEATURE_ALPHA',['crit-alpha'],['feature-a.test.mjs'])
    runVerifierTests('step2-beta','FEATURE_BETA',['crit-beta'],['feature-b.test.mjs'])
    const p2=await client.post('/api/v1/continuity/receipt',{
      ...scope,handoffId,commit:commit2,requestId:'b-step2-commit-partial-tests',expectedRevision:2,
      receipt:{handoffId,attemptId:'att-second-dir-2',sourceSha:commit2,treeSha:tree2,changedPaths:['feature-c.mjs'],
        checks:[{id:'crit-gamma-a',result:'PASS'}],openItems:['crit-gamma-b not run in partial test batch'],links:[]},
    })
    assert.equal(p2.status,200,'partial receipt failed '+p2.raw)
    const c2=taskRow(p2.body,'FEATURE_GAMMA')
    const snap3=await applyReceipt(p2,'step2')
    addCheck('B_STEP2_COMMIT_PARTIAL_TESTS_PARTIAL_PROGRESS',
      partRun.exitCode===0&&commit2!==baseSha&&dirtyAfterCommit===''&&c2?.progress==='PARTIAL'&&c2.codes.includes('PARTIAL_CURRENT_VERIFIER_PASS')&&snap3.previousRevision===2,
      {commit:commit2,previousCommit:baseSha,cleanWorktreeAfterCommit:dirtyAfterCommit==='',partialTestExit:partRun.exitCode,partialPassIds:partRun.byName.pass,
        previewProgress:c2?.progress,previewCodes:c2?.codes,snapshotProgress:taskRow(snap3,'FEATURE_GAMMA')?.progress,snapshotRevision:snap3.revision},
      'Commit + partial test pass yields PARTIAL with verifier evidence and preserves open remaining criterion')

    // Step 3a: second directory commits a real regression; full test run fails; verifier FAIL evidence overrides.
    writeFileSync(join(dir2,'feature-c.mjs'),'export function combineC(x,y){ const s=x+y+10; return {sum:s,label:String(s)} }\n')
    git(dir2,['add','feature-c.mjs'])
    git(dir2,['commit','-m','wip: gamma regression attempt (sum wrong)'])
    const commit3a=head()
    const failRun=runVerifierTests('step3a-full-fail','FEATURE_GAMMA',['crit-gamma-a','crit-gamma-b'],['feature-c.test.mjs'])
    runVerifierTests('step3a-alpha','FEATURE_ALPHA',['crit-alpha'],['feature-a.test.mjs'])
    runVerifierTests('step3a-beta','FEATURE_BETA',['crit-beta'],['feature-b.test.mjs'])
    assert.equal(failRun.exitCode!==0,true,'expected real test failure on regression commit')
    const failEvIds=failRun.emitted.filter(e=>e.result==='FAIL').map(e=>e.evidenceId)
    const p3a=await client.post('/api/v1/continuity/receipt',{...scope,handoffId,requestId:'b-step3a-fail-evidence',expectedRevision:3,text:'补交失败测试证据：crit-gamma-a 回归失败'})
    assert.equal(p3a.status,200,'fail receipt failed '+p3a.raw)
    const c3a=taskRow(p3a.body,'FEATURE_GAMMA')
    const snap4=await applyReceipt(p3a,'step3a')
    addCheck('B_STEP3A_FAILING_EVIDENCE_BLOCKS_VERIFIED',
      c3a?.progress!=='VERIFIED'&&c3a.codes.includes('RECEIPT_FAILURE_OVERRIDES')&&failEvIds.some(id=>c3a.evidenceIds.includes(id)),
      {commit:commit3a,realTestExit:failRun.exitCode,tapFailNames:failRun.byName.fail,failEvidenceIds:failEvIds,previewProgress:c3a?.progress,codes:c3a?.codes,
        alphaAfterCRegression:taskRow(snap4,'FEATURE_ALPHA')?.progress,betaAfterCRegression:taskRow(snap4,'FEATURE_BETA')?.progress,
        snapshotProgress:taskRow(snap4,'FEATURE_GAMMA')?.progress,snapshotRevision:snap4.revision},
      'failing verifier evidence on current candidate blocks VERIFIED and emits failure-override reason; independent features unaffected')

    // Step 3b: second directory completes requirement and commits; full test run passes -> VERIFIED with evidence.
    writeFileSync(join(dir2,'feature-c.mjs'),'export function combineC(x,y){ const s=x+y; return {sum:s,label:String(s)} }\n')
    git(dir2,['add','feature-c.mjs'])
    git(dir2,['commit','-m','fix: complete gamma sum and label criteria'])
    const commit3b=head(),tree3b=tree()
    const passRun=runVerifierTests('step3b-full-pass','FEATURE_GAMMA',['crit-gamma-a','crit-gamma-b'],['feature-c.test.mjs'])
    runVerifierTests('step3b-alpha','FEATURE_ALPHA',['crit-alpha'],['feature-a.test.mjs'])
    runVerifierTests('step3b-beta','FEATURE_BETA',['crit-beta'],['feature-b.test.mjs'])
    const currentPassIds=passRun.emitted.filter(e=>e.result==='PASS').map(e=>e.evidenceId)
    const p3b=await client.post('/api/v1/continuity/receipt',{
      ...scope,handoffId,requestId:'b-step3b-success-evidence',expectedRevision:4,
      receipt:{handoffId,attemptId:'att-second-dir-final',sourceSha:commit3b,treeSha:tree3b,changedPaths:['feature-c.mjs'],
        checks:[{id:'crit-gamma-a',result:'PASS'},{id:'crit-gamma-b',result:'PASS'}],openItems:[],links:[]},
    })
    assert.equal(p3b.status,200,'success receipt failed '+p3b.raw)
    const c3b=taskRow(p3b.body,'FEATURE_GAMMA')
    const snap5=await applyReceipt(p3b,'step3b')
    const gammaFinal=taskRow(snap5,'FEATURE_GAMMA')
    addCheck('B_STEP3B_SUCCESS_EVIDENCE_VERIFIED_CURRENT',
      passRun.exitCode===0&&c3b?.progress==='VERIFIED'&&c3b.reconciliation==='CURRENT'&&c3b.codes.includes('ALL_CRITERIA_VERIFIED_CURRENT')
      &&currentPassIds.every(id=>gammaFinal.evidenceIds.includes(id))&&gammaFinal.reconciliation==='CURRENT'&&gammaFinal.progress==='VERIFIED'&&gammaFinal.evidenceIds.length>0,
      {commit:commit3b,realTestExit:passRun.exitCode,previewProgress:c3b?.progress,previewCodes:c3b?.codes,
        finalSnapshot:{revision:snap5.revision,previousRevision:snap5.previousRevision,progress:gammaFinal.progress,reconciliation:gammaFinal.reconciliation,hasCurrentPassIds:currentPassIds.every(id=>gammaFinal.evidenceIds.includes(id)),evidenceIds:gammaFinal.evidenceIds},
        alphaFinal:taskRow(snap5,'FEATURE_ALPHA')?.progress,betaFinal:taskRow(snap5,'FEATURE_BETA')?.progress},
      'only after all required criteria pass on the current commit+tree does FEATURE_GAMMA become VERIFIED/CURRENT in Snapshot')

    // J02-related negative check inside real repo: uncommitted dirty write-set edit is never counted as committed delivery.
    writeFileSync(join(dir2,'feature-c.mjs'),'export function combineC(x,y){ return {sum:-999,label:"dirty-uncommitted"} }\n')
    const dirtyHead=head()
    const {createLocalGitSource}=await import(pathToFileURL(join(out,'apps/tally-host/src/continuity/sources/local-git.ts')).href)
    const localSrc=createLocalGitSource({workspacePath:(r,rr)=>r===repoId&&rr===rootRef?dir2:null})
    const lr=await localSrc.read({scope,alias:rootRef})
    const wtObs=lr.observations.find(o=>o.sourceKind==='worktree')
    const factsRaw=wtObs?JSON.parse(wtObs.changeSummary):{}
    const {buildContinuityPreview}=await import(pathToFileURL(join(out,'apps/tally-host/src/continuity/preview.ts')).href)
    const dirtyPreview=buildContinuityPreview({
      scope,anchor:{baseSha:null,headSha:head(),treeSha:tree(),observedAt:new Date().toISOString(),bindingRevision:1,planDigest:sha256('b-plan'),revision:5},
      sourceReads:[lr],observations:[],tasks:nodeSpecs.map(n=>({taskKey:tkOf(n.taskId),title:n.goal,goal:n.goal,criteria:n.criteria,writeSet:n.writeSet})),taskIndex:[],
      evidence:ledgerEvidence,handoffs:[],coverage:lr.coverage,
    })
    const dirtyTask=dirtyPreview.tasks.find(t=>t.taskKey.taskId==='FEATURE_GAMMA')
    const headAfterDirtyRead=head()
    git(dir2,['restore','feature-c.mjs']) // test fixture cleanup only; Host never ran checkout/clean
    const cleanAfterRestore=git(dir2,['status','--porcelain'])===''
    addCheck('B_DIRTY_UNCOMMITTED_NOT_DELIVERED_AND_REPO_UNTOUCHED',
      factsRaw.dirty===true&&Array.isArray(factsRaw.unstaged)&&factsRaw.unstaged.includes('feature-c.mjs')&&factsRaw.committed===false
      &&dirtyTask&&dirtyTask.progress!=='VERIFIED'&&dirtyTask.reconciliation==='STALE'&&headAfterDirtyRead===dirtyHead&&cleanAfterRestore,
      {worktreeDirty:factsRaw.dirty,unstaged:factsRaw.unstaged,committedFlag:factsRaw.committed,
        dirtyTaskProgress:dirtyTask?.progress,dirtyTaskReconciliation:dirtyTask?.reconciliation,dirtyTaskCodes:dirtyTask?.codes,
        headUnchangedByRead:headAfterDirtyRead===dirtyHead,cleanAfterFixtureRestore:cleanAfterRestore},
      'local git flags uncommitted dirty paths (committed=false); dirty write-set blocks VERIFIED and sets STALE; Host never mutates git HEAD')

    // Persisted history: all 5 snapshots retained in Store and readable by bare staged start.mjs CLI child after stop.
    const snapRefs=[snap1,snap2,snap3,snap4,snap5].map(s=>s.body||s)
    const scopeKey=JSON.stringify([projectId,versionId,repoId,'main'])
    await h.stop()
    const persisted=await withStoppedStore(out,dataDir,store=>{
      const rows=store.select('SELECT revision,body FROM continuity_snapshots WHERE scope_key=? ORDER BY revision',[scopeKey],20)
      return {revisions:rows.map(r=>r.revision),allMatch:snapRefs.every(s=>rows.some(r=>r.revision===s.revision&&JSON.stringify(JSON.parse(r.body))===JSON.stringify(s))),
        counts:tableCounts(store,['continuity_snapshots','continuity_handoffs','attempts','dispatch_requests','claims'])}
    })
    addCheck('B_SNAPSHOT_HISTORY_APPEND_ONLY_ALL_5_REVISIONS_RETAINED',
      persisted.revisions.length>=5&&persisted.allMatch&&persisted.counts.attempts===0&&persisted.counts.dispatch_requests===0&&persisted.counts.claims===0,
      {revisions:persisted.revisions,allSnapshotsByteEqual:persisted.allMatch,counts:persisted.counts},
      'revisions 1..5 all retained unmodified in Store; zero attempts, zero dispatch_requests, zero claims created by continuity flow')

    const child=await startStagedChild({out,pin,mode:'open',dataDir})
    let childCheck={}
    try{
      const cLogin=await loginHttp(child.origin,'owner-b','password-123',false)
      const cClient=authedClient({origin:child.origin,cookie:cLogin.cookie,csrf:cLogin.csrf})
      const st=await stateQuery(cClient,scope)
      const rec=await cClient.get(`/api/v1/continuity/apply?projectId=${encodeURIComponent(projectId)}&versionId=${encodeURIComponent(versionId)}&requestId=${encodeURIComponent('b-apply-step3b')}`)
      childCheck={loginStatus:cLogin.status,stateStatus:st.status,stateEqualsSnap5:JSON.stringify(st.body)===JSON.stringify(snap5),
        applyReceiptStatus:rec.status,applyReceiptSnapshotMatches:JSON.stringify(rec.body?.snapshot)===JSON.stringify(snap5),generation:child.generation,pinMatch:child.pin===pin}
      addCheck('B_BARE_START_MJS_CHILD_REOPENS_DB_AND_READS_IDENTICAL_SNAPSHOT',
        cLogin.status===200&&st.status===200&&childCheck.stateEqualsSnap5&&childCheck.applyReceiptSnapshotMatches&&child.pin===pin,
        childCheck,
        'real staged start.mjs CLI child (no test ports) reopens DB, returns identical VERIFIED Snapshot and apply receipt')
    }finally{
      const ex=await child.stop()
      childCheck.exitCode=ex?.code
    }

    const pass=checks.filter(c=>c.pass).length,fail=checks.filter(c=>!c.pass).length
    const result={
      id:'REAL-B',
      title:'独立验收 B：无 ADS / 无 Issue / 无 Tally 标识临时 Git 仓库接续',
      status:fail===0?'PASS':'FAIL',
      environment:{platform:'win32',node:process.version,chromeUsed:false,hostEntry:'staged scripts/v220/package/start.mjs (startInstalled + real CLI child open)'},
      sourceCategory:'real-local-git (primary) + staged-http; claims via real receipt HTTP; verifier receipts from real node --test TAP subprocesses',
      namespace:{projectId,versionId,repoId,dataDirName:'host-db',repoDirName:'indep-sample-repo',secondDirName:'second-isolated-export'},
      inputSummary:'新建临时 Git 仓库（无 Tally 标识、无 ADS、无 remote/Issue），提交两个独立功能与一项未完成要求；导出一项 Handoff 到第二隔离 git clone，由确定性脚本实现部分/回归/完整要求并提交（无模型调用）。',
      sources:{
        realTemporaryGit:{used:true,baseSha,baseTree,commit2,commit3a,commit3b:head(),finalTree:tree3b,workerTwoCommits:[commit2,commit3a,commit3b],noRemote:remotes===''},
        simulatedTransport:{used:false,callCount:0},
        realGitHub:{used:false,callCount:0},
        modelsCalled:false,
      },
      progression:[
        {step:'0-base',featureAlpha:taskRow(snap1.body,'FEATURE_ALPHA')?.progress,gamma:taskRow(snap1.body,'FEATURE_GAMMA')?.progress,revision:snap1.body.revision},
        {step:'1-plain-text-claim',featureAlpha:taskRow(snap2,'FEATURE_ALPHA')?.progress,gamma:taskRow(snap2,'FEATURE_GAMMA')?.progress,revision:snap2.revision},
        {step:'2-commit-partial-tests',commit:commit2,gamma:taskRow(snap3,'FEATURE_GAMMA')?.progress,revision:snap3.revision},
        {step:'3a-failure-evidence',commit:commit3a,gamma:taskRow(snap4,'FEATURE_GAMMA')?.progress,revision:snap4.revision},
        {step:'3b-success-evidence',commit:commit3b,gamma:taskRow(snap5,'FEATURE_GAMMA')?.progress,revision:snap5.revision},
      ],
      handoffId,
      checks,
      passFailSkip:{pass,fail,skip:0},
      exitCodes:{hostChecks:0,journeyExitCode:fail===0?0:1},
      commands:commandsRun,
      expected:'声明（CLAIMED_ONLY）→ 部分实现/部分证据（PARTIAL）→ 失败证据覆盖（非 VERIFIED）→ 全条件当前独立证据（VERIFIED/CURRENT），且全程可重启恢复',
      observedSummary:fail===0?'all B checks passed':'see failing checks in checks[]',
      evidencePaths:['acceptance-b.json','acceptance-b-handoff-gamma.md','acceptance-b-handoff-gamma.json','acceptance-b-runs/'],
      gaps:['无 ADS 仓库的任务清单来自 Host 本地只读计划投影种子（plan_events + workflows 端口），非 ADS 冻结节点；回交声明与验证者回执分开存储（kind=CLAIM vs kind=RECEIPT）。'],
      durationMs:Date.now()-t0,
    }
    writeJson(join(evidenceDir,'acceptance-b.json'),result)
    return result
  }catch(err){
    try{await h?.stop()}catch{}
    const failedChecks=[...checks,{id:'B_UNCAUGHT_EXCEPTION',pass:false,expected:'no uncaught exception',observed:String(err?.stack||err).slice(0,1500)}]
    const result={id:'REAL-B',status:'FAIL',checks:failedChecks,passFailSkip:{pass:failedChecks.filter(c=>c.pass).length,fail:failedChecks.filter(c=>!c.pass).length,skip:0},error:String(err?.message||err),durationMs:Date.now()-t0}
    writeJson(join(evidenceDir,'acceptance-b.json'),result)
    return result
  }
}

if(process.argv[1]&&fileURLToPath(import.meta.url)===process.argv[1]){
  const args=process.argv.slice(2)
  const get=k=>{const i=args.indexOf(k);return i<0?null:args[i+1]}
  const work=get('--work')||makeWorkDir('r81-b-cli-')
  const evidence=get('--evidence')||join(work,'evidence')
  let out=get('--out'),pin=get('--pin')
  if(!out||!pin){
    const st=stageProduction(REPO_ROOT,join(work,'stage-out'),join(evidence,'stage'))
    out=st.out;pin=st.pin
  }
  const r=await runAcceptanceB({out,pin,workDir:work,evidenceDir:evidence})
  console.log(JSON.stringify({id:r.id,status:r.status,pass:r.passFailSkip.pass,fail:r.passFailSkip.fail}))
  process.exitCode=r.status==='PASS'?0:1
}

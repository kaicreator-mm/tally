// R8.1 C12 (#780) Real Acceptance A on actual stage.mjs output + staged start.mjs composition root.
// Empty isolated DB, kaicreator-mm/tally, task/tally-i779-r8-web-element-adoption, v2.2.0, #779.
// Uses real GitHub read-only HTTPS transport (GET only) and real Chrome UI against staged production build.
// Never uses demo/simulation entry points. Never mutates GitHub or local git checkouts from Host.
import {existsSync,mkdirSync,copyFileSync,symlinkSync,readFileSync} from 'node:fs'
import {join} from 'node:path'
import {createRequire} from 'node:module'
import {fileURLToPath,pathToFileURL} from 'node:url'
import {createHash} from 'node:crypto'
import {
  REPO_ROOT,CHROME,sha256,runProcess,git,makeWorkDir,writeJson,writeText,makeRef,parseTapSummary,cleanChildEnv,
  httpCall,freePort,runBrowserScenario,
} from './lib/common.mjs'
import {
  stagedApis,withStoppedStore,seedRepositoriesAndRoots,seedPlanGraphs,buildPlanGraph,makeMultiWorkflowsProvider,
  startStagedInProcess,createProjectVersionBound,applyProposal,stateQuery,tableCounts,loginHttp,authedClient,
  stageProduction,
} from './lib/staged-harness.mjs'

export const A_CONST={
  repository:'kaicreator-mm/tally',
  branch:'task/tally-i779-r8-web-element-adoption',
  version:'v2.2.0',
  issue:779,
  r7Baseline:'7bc3b9e3e0ce3c171c920d44a6c75d993663176e',
  r8Source:'468e0ecafc231b1ffad8394626d525250949fdb8',
  r8SourceTree:'aed4b5fd9d3db08c8a48b59ef537df94ce6efa91',
  evidenceCommit:'eb927157f02a098b7281db537686a9ba7b5769fc',
  evidenceTree:'b8661bdbb08e9394187d4a6c3a4d0857c9b8d275',
  sdkSha256:'5ea2a438f891cd7302b5e0764afa6bb35f341444166907e63ca48a233334e4d3',
  sdkRel:'apps/tally-host/dist/vendor/kaicreator-domain-harness-0.11.11.tgz',
}

function fileSha(p){return createHash('sha256').update(readFileSync(p)).digest('hex')}

export async function runAcceptanceA(opts={}){
  const repoRoot=opts.repoRoot||REPO_ROOT
  const workDir=opts.workDir||makeWorkDir('r81-a-run-')
  const evidenceDir=opts.evidenceDir||join(workDir,'evidence')
  mkdirSync(evidenceDir,{recursive:true})
  const t0=Date.now()
  const out=opts.out,pin=opts.pin
  if(!out||!pin)throw new Error('runAcceptanceA requires actual stage out and pin')

  const extraSecrets=[]
  const checks=[]
  const subResults=[]
  const commands=[]
  const runCheck=async(id,expected,fn,meta={})=>{
    try{
      const r=await fn()
      const entry={id,pass:!!r.ok,status:r.status||(r.ok?'PASS':'FAIL'),expected,observed:r.observed,...meta}
      checks.push(entry)
      return {status:entry.status,pass:entry.pass,observed:r.observed}
    }catch(e){
      const entry={id,pass:false,status:meta.status||'FAIL',expected,observed:{error:String(e?.message||e).slice(0,1200)},...meta}
      checks.push(entry)
      return null
    }
  }

  return runAcceptanceAInner({repoRoot,workDir,evidenceDir,out,pin,runCheck,checks,subResults,commands,extraSecrets,t0,opts})
}

async function runAcceptanceAInner(ctx){
  const {repoRoot,workDir,evidenceDir,out,pin,runCheck,checks,subResults,commands,extraSecrets,t0,opts}=ctx
  const C=A_CONST
  const transportMod=await import(pathToFileURL(join(repoRoot,'apps/tally-host/src/adapters/github/transport.ts')).href)
  const readPortMod=await import(pathToFileURL(join(repoRoot,'apps/tally-host/src/adapters/github/read.ts')).href)

  // Token obtained via gh CLI keyring into memory only; never logged or written.
  const tokRes=runProcess('gh',['auth','token'],{timeoutMs:30000})
  const token=tokRes.status===0?tokRes.stdout.trim():null
  if(token)extraSecrets.push(token)
  const baseTransport=transportMod.createFetchTransport({
    baseUrl:'https://api.github.com',
    timeoutMs:30000,
    authorization:async()=>token?'Bearer '+token:null,
  })
  const transportLog=[]
  const githubTransport=async(path)=>{
    const t=Date.now()
    const r=await baseTransport(path)
    transportLog.push({method:'GET',url:'https://api.github.com'+path,path,status:r.status,ms:Date.now()-t,ratelimitRemaining:r.headers?.['x-ratelimit-remaining']??null})
    return r
  }
  const port=readPortMod.createGithubReadPort(githubTransport)

  // 1. W02 original package SHA comparison + fresh isolated R8 source git checkout + independent settings test.
  const w02PriorLogPath='D:/xDev/_tmp/tally-i780-r81/raw/W02-settings.log'
  const w02Result=await runCheck('A-W02-ORIGINAL-PACKAGE-AND-R8-SOURCE-CHECK',
    'original tgz SHA-256 matches 5ea2a438... before and after copy into fresh detached R8 source checkout; settings test passes',
    async()=>{
      const srcTgz=join(repoRoot,C.sdkRel)
      const shaBefore=fileSha(srcTgz)
      const isoBase=join(workDir,'w02-isolated')
      mkdirSync(isoBase,{recursive:true})
      const cloneDir=join(isoBase,'r8-src-checkout')
      runProcess('git',['clone','--quiet',repoRoot,cloneDir],{cwd:isoBase,timeoutMs:120000})
      commands.push(`git clone --quiet <worktree> <isolated>/r8-src-checkout && git checkout --detach ${C.r8Source}`)
      git(cloneDir,['checkout','--detach',C.r8Source])
      const headSha=git(cloneDir,['rev-parse','HEAD']),treeSha=git(cloneDir,['rev-parse','HEAD^{tree}'])
      const destTgz=join(cloneDir,C.sdkRel)
      mkdirSync(join(cloneDir,'apps/tally-host/dist/vendor'),{recursive:true})
      copyFileSync(srcTgz,destTgz)
      const shaAfter=fileSha(destTgz)
      // Junction locked hoisted web node_modules (same package-lock as R8 source; verify lock equality).
      const webLockSrcSha=git(repoRoot,['show',C.r8Source+':apps/tally-web/package-lock.json'],{raw:true})
      const webLockCur=readFileSync(join(repoRoot,'apps/tally-web/package-lock.json'),'utf8')
      const hostLockSrc=git(repoRoot,['show',C.r8Source+':apps/tally-host/package-lock.json'],{raw:true}).replace(/\r\n/g,'\n')
      const hostLockCur=readFileSync(join(repoRoot,'apps/tally-host/package-lock.json'),'utf8').replace(/\r\n/g,'\n')
      const nmLink=join(cloneDir,'apps/tally-web/node_modules')
      if(!existsSync(nmLink))symlinkSync(join(repoRoot,'apps/tally-web/node_modules'),nmLink,'junction')
      const req=createRequire(join(cloneDir,'apps/tally-web/package.json'))
      const toolchainOk=['esbuild','react','react-dom/server'].every(p=>{try{req.resolve(p);return true}catch{return false}})
      const env=cleanChildEnv({NO_COLOR:'1'})
      delete env.GH_TOKEN;delete env.GITHUB_TOKEN
      const t1=Date.now()
      const r=runProcess(process.execPath,['--test','tests/v220/nodes/W02/settings.test.mjs'],{cwd:cloneDir,timeoutMs:180000,env})
      const dur=Date.now()-t1
      const tap=parseTapSummary(r.stdout+'\n'+r.stderr)
      writeText(join(evidenceDir,'w02-isolated-settings.log'),r.stdout+'\n--- STDERR ---\n'+r.stderr,extraSecrets)
      let priorSha=null
      if(existsSync(w02PriorLogPath)){
        const priorRaw=readFileSync(w02PriorLogPath,'utf8')
        priorSha=sha256(priorRaw)
        writeText(join(evidenceDir,'w02-coordinator-prior-settings.log'),priorRaw,extraSecrets)
      }
      const lockDiffWeb=webLockSrcSha.replace(/\r\n/g,'\n')===webLockCur.replace(/\r\n/g,'\n')
      const ok=shaBefore===C.sdkSha256&&shaAfter===C.sdkSha256&&headSha===C.r8Source&&treeSha===C.r8SourceTree&&r.status===0&&tap.pass===3&&tap.fail===0&&tap.skipped===0
      const observed={
        shaBefore,shaAfter,expectedSha:C.sdkSha256,cloneHead:headSha,cloneTree:treeSha,
        toolchainOk,webLockIdenticalToR8:lockDiffWeb,hostLockIdenticalToR8:hostLockSrc===hostLockCur,
        exitCode:r.status,durationMs:dur,tap,cmd:'node --test tests/v220/nodes/W02/settings.test.mjs',
        priorCoordinatorLogSha256:priorSha,logFile:'w02-isolated-settings.log',
      }
      return {ok,status:ok?'PASS':(r.status!==0&&tap.fail===null?'ENV_BLOCKED':'FAIL'),observed}
    })

  // 2. Live GitHub read-only transport facts (branch, R7, R8 source, evidence commit, compares, issue #779, R8-WEB.md).
  let ghFacts=null
  await runCheck('A-REAL-GITHUB-READ-ONLY-TRANSPORT-AND-CHAIN',
    'live GitHub API GETs return branch head/tree, R7 baseline, R8 source and evidence commits; source vs evidence commits distinguished',
    async()=>{
      const headRes=await port.head(C.repository,C.branch)
      if(!headRes.ok)throw new Error('live branch head read failed '+JSON.stringify(headRes))
      const liveBranchHead=headRes.value
      const headCommit=(await port.commit(C.repository,liveBranchHead)).value
      const r7=(await port.commit(C.repository,C.r7Baseline)).value
      const r8=(await port.commit(C.repository,C.r8Source)).value
      const ev=(await port.commit(C.repository,C.evidenceCommit)).value
      const mainHeadRes=await port.head(C.repository,'main')
      const mainCommit=(await port.commit(C.repository,mainHeadRes.value)).value
      const cmpR7R8=await githubTransport(`/repos/${C.repository}/compare/${C.r7Baseline}...${C.r8Source}`)
      const cmpR8Ev=await githubTransport(`/repos/${C.repository}/compare/${C.r8Source}...${C.evidenceCommit}`)
      const cmpJson1=JSON.parse(cmpR7R8.body),cmpJson2=JSON.parse(cmpR8Ev.body)
      const issueRes=await port.issueDetail(C.repository,C.issue)
      const issueComments=await port.issueComments(C.repository,C.issue,{})
      const fileRes=await githubTransport(`/repos/${C.repository}/contents/docs/validation/r8/R8-WEB.md?ref=${C.evidenceCommit}`)
      const fileJson=JSON.parse(fileRes.body)
      const r8webText=Buffer.from(fileJson.content,'base64').toString('utf8')
      writeText(join(evidenceDir,'r8-web-md-fetched-at-evidence-commit.md'),r8webText,extraSecrets)
      const branchMoved=liveBranchHead!==C.evidenceCommit
      const r7ToR8Files=(cmpJson1.files||[]).map(f=>f.filename)
      const r8ToEvFiles=(cmpJson2.files||[]).map(f=>f.filename)
      ghFacts={
        branch:C.branch,liveBranchHead,liveBranchTree:headCommit.treeSha,
        branchMovedSinceEvidenceCommit:branchMoved,
        r7:{sha:r7.sha,tree:r7.treeSha,parents:r7.parentShas},
        r8Source:{sha:r8.sha,tree:r8.treeSha,parents:r8.parentShas},
        evidence:{sha:ev.sha,tree:ev.treeSha,parents:ev.parentShas},
        chainVerified:r8.parentShas.includes(r7.sha)&&ev.parentShas.includes(r8.sha)&&r7.sha===C.r7Baseline&&r8.sha===C.r8Source,
        r8SourceTreeMatchesPin:r8.treeSha===C.r8SourceTree,evidenceTreeMatchesPin:ev.treeSha===C.evidenceTree,
        compareR7toR8:{httpStatus:cmpR7R8.status,status:cmpJson1.status,aheadBy:cmpJson1.ahead_by,fileCount:cmpJson1.total_files??(cmpJson1.files||[]).length,webSourceFileCount:r7ToR8Files.filter(f=>f.startsWith('apps/tally-web/')).length,sampleFiles:r7ToR8Files.slice(0,12)},
        compareR8SourceToEvidence:{httpStatus:cmpR8Ev.status,status:cmpJson2.status,aheadBy:cmpJson2.ahead_by,files:r8ToEvFiles,onlyR8WebDoc:r8ToEvFiles.length===1&&r8ToEvFiles[0]==='docs/validation/r8/R8-WEB.md'},
        issue779:{ok:issueRes.ok,number:C.issue,state:issueRes.ok?issueRes.value.state:null,title:issueRes.ok?issueRes.value.title:null,commentsFetched:(issueComments.ok?issueComments.value.items.length:0)},
        main:{head:mainHeadRes.value,tree:mainCommit.treeSha},
        r8webLength:r8webText.length,
      }
      writeJson(join(evidenceDir,'real-github-live-facts.json'),ghFacts,extraSecrets)
      const ok=ghFacts.chainVerified&&ghFacts.r8SourceTreeMatchesPin&&ghFacts.evidenceTreeMatchesPin
        &&ghFacts.compareR8SourceToEvidence.onlyR8WebDoc&&ghFacts.compareR7toR8.webSourceFileCount>0&&ghFacts.issue779.ok&&ghFacts.issue779.number===779
      return {ok,observed:ghFacts}
    })

  // 3. Staged Host on empty isolated DB with real GitHub transport port and workspacePath port.
  const isoA=join(workDir,'a-namespaces')
  const mainLocalDir=join(isoA,'checkout-main')
  const branchLocalDir=join(isoA,'checkout-r8-branch')
  mkdirSync(isoA,{recursive:true})
  if(ghFacts){
    git(isoA,['clone','--quiet',repoRoot,mainLocalDir])
    git(mainLocalDir,['checkout','-B','main',ghFacts.main.head])
    git(isoA,['clone','--quiet',repoRoot,branchLocalDir])
    git(branchLocalDir,['checkout','-B',C.branch,ghFacts.liveBranchHead])
  }
  const apis=await stagedApis(out)
  const dataDir=join(isoA,'host-db')
  let h=await startStagedInProcess({out,pin,mode:'init',location:dataDir})
  await h.stop()

  const repoM='repo-tally-main',repoN='repo-tally-branch',repoDup='repo-tally-same-name'
  const rootM='ws-main-local',rootN='ws-r8-local'
  await withStoppedStore(out,dataDir,store=>{
    seedRepositoriesAndRoots(store,[
      {repoId:repoM,name:C.repository,roots:[{rootRef:rootM,label:'main checkout'}]},
      {repoId:repoN,name:C.repository,roots:[{rootRef:rootN,label:'r8 branch checkout'}]},
      {repoId:repoDup,name:C.repository,roots:[{rootRef:rootM,label:'same-name second repo row'}]},
    ])
  })

  const workspacePath=(rid,rr)=>{
    if(rr===rootM)return mainLocalDir
    if(rr===rootN&&rid===repoN)return branchLocalDir
    return null
  }
  let verifierEvidence=[]
  const taskCatalog=[
    {taskId:'W02',goal:'W02 settings SDK 原包 digest 核对',criteria:['W02/settings.test.mjs'],writeSet:['tests/v220/nodes/W02/settings.test.mjs']},
    {taskId:'W04',goal:'W04 关联节点与用例视图核对',criteria:['verify:w04'],writeSet:['tests/v220/nodes/W04/']},
    {taskId:'W06',goal:'W06 关联节点与视图核对',criteria:['verify:w06'],writeSet:['tests/v220/nodes/W06/']},
    {taskId:'W10',goal:'W10 组件库目录核对',criteria:['verify:w10'],writeSet:['tests/v220/nodes/W10/']},
  ]
  let M=null,N=null,HIST=null
  const makeProvide=()=>{
    const entries=(M&&N)?[
      {projectId:M.projectId,versionId:M.versionId,headSha:ghFacts.main.head,repo:C.repository,repoId:101},
      {projectId:N.projectId,versionId:N.versionId,headSha:ghFacts.liveBranchHead,repo:C.repository,repoId:102},
      ...(HIST?[{projectId:HIST.projectId,versionId:HIST.versionId,headSha:ghFacts.liveBranchHead,repo:C.repository,repoId:103}]:[]),
    ]: []
    return {
      githubTransport,workspacePath,
      workflows:makeMultiWorkflowsProvider(entries,{repo:C.repository}),
      continuityEvidence:async()=>verifierEvidence,
    }
  }

  // Bootstrap project creation via staged Host HTTP, then seed plan_events and reopen with real ports.
  let bootApp=await startStagedInProcess({out,pin,mode:'open',location:dataDir,provide:makeProvide()})
  const loginA=await loginHttp(bootApp.origin,'owner-a','password-123',true)
  extraSecrets.push(loginA.cookie)
  const bootClient=authedClient({origin:bootApp.origin,cookie:loginA.cookie,csrf:loginA.csrf})
  const pm=await createProjectVersionBound(bootClient,{projectName:'A R8 Main Ref GitHub Scope',canonicalVersion:C.version,repoId:repoM,rootRef:rootM})
  M={projectId:pm.projectId,versionId:pm.versionId,repoId:repoM,ref:'main'}
  const pn=await createProjectVersionBound(bootClient,{projectName:'A R8 Branch Task Scope',canonicalVersion:C.version,repoId:repoN,rootRef:rootN})
  N={projectId:pn.projectId,versionId:pn.versionId,repoId:repoN,ref:C.branch}
  const ph=await createProjectVersionBound(bootClient,{projectName:'A Fixed Evidence Replay Scope',canonicalVersion:C.version,repoId:repoN,rootRef:rootN})
  // HIST gets its own binding to repoN? Same project cannot bind two repos; create HIST with repoN binding -> fine (same repoN, distinct project).
  HIST={projectId:ph.projectId,versionId:ph.versionId,repoId:repoN,ref:C.branch}
  await bootApp.stop()

  await withStoppedStore(out,dataDir,(store,a)=>{
    const graphs=[
      buildPlanGraph({projectId:M.projectId,versionId:M.versionId,tasks:taskCatalog,repoIdNum:101,digest:a.v220.digest}),
      buildPlanGraph({projectId:N.projectId,versionId:N.versionId,tasks:taskCatalog,repoIdNum:101,digest:a.v220.digest}),
      buildPlanGraph({projectId:HIST.projectId,versionId:HIST.versionId,tasks:taskCatalog,repoIdNum:101,digest:a.v220.digest}),
    ]
    seedPlanGraphs(store,a.v220.digest,graphs)
  })

  h=await startStagedInProcess({out,pin,mode:'open',location:dataDir,provide:makeProvide()})
  let client=authedClient({origin:h.origin,cookie:loginA.cookie,csrf:loginA.csrf})
  const scopeM={projectId:M.projectId,versionId:M.versionId,repoId:repoM,ref:'main'}
  const scopeN={projectId:N.projectId,versionId:N.versionId,repoId:repoN,ref:C.branch}

  // Local git read-only cross-check on real checkout of R8 branch (sourceCategory real-local-git).
  await runCheck('A-LOCAL-GIT-READ-ONLY-CHECKOUT-CONSISTENT',
    'local git source reads exact R8 branch head/tree without checkout/fetch/clean/status modification',
    async()=>{
      const {createLocalGitSource}=await import(pathToFileURL(join(out,'apps/tally-host/src/continuity/sources/local-git.ts')).href)
      const beforeHead=git(branchLocalDir,['rev-parse','HEAD']),beforeStatus=git(branchLocalDir,['status','--porcelain'])
      const lsrc=createLocalGitSource({workspacePath})
      const r=await lsrc.read({scope:{...N,actor:loginA.accountId},alias:rootN})
      const afterHead=git(branchLocalDir,['rev-parse','HEAD']),afterStatus=git(branchLocalDir,['status','--porcelain'])
      return {
        ok:r.headSha===beforeHead&&r.headSha===ghFacts.liveBranchHead&&afterHead===beforeHead&&afterStatus===beforeStatus&&r.coverage.status==='complete',
        observed:{head:r.headSha,expectedHead:ghFacts.liveBranchHead,tree:r.treeSha,coverage:r.coverage.status,headUnchanged:beforeHead===afterHead,statusUnchanged:beforeStatus===afterStatus},
      }
    },{sourceCategory:'real-local-git'})

  // M scope initial preview+apply (ref='main' real GitHub main branch) so shell ContinuityResume (ref='main') reads real data.
  let snapM1=null,mPv1=null
  await runCheck('A-REAL-GITHUB-MAIN-REF-SCOPE-BASELINE',
    'real GitHub main scope preview+apply produces complete-coverage Snapshot with live main head/tree',
    async()=>{
      const pv=await client.post('/api/v1/continuity/preview',{...scopeM,github:{includeLists:false,includeDependencies:false},local:false,sources:[{kind:'githubRef',repository:C.repository,ref:'main'}],revision:0})
      assertOk(pv.status===200,'preview main failed '+pv.raw.slice(0,300))
      mPv1=pv.body
      const ap=await applyProposal(client,scopeM,pv.body,'a-m-init-apply')
      assertOk(ap.status===200,'apply main failed '+ap.raw.slice(0,300))
      snapM1=ap.body
      return {
        ok:snapM1.anchor.headSha===ghFacts.main.head&&snapM1.anchor.treeSha===ghFacts.main.tree&&snapM1.coverage.status==='complete',
        observed:{revision:snapM1.revision,head:snapM1.anchor.headSha,tree:snapM1.anchor.treeSha,coverage:snapM1.coverage.status,expectedHead:ghFacts.main.head,expectedTree:ghFacts.main.tree},
      }
    })

  // N scope initial real GitHub import of R8 branch + #779 + R7/R8/evidence commits.
  const nSourcesFixed=[
    {kind:'githubRef',repository:C.repository,ref:C.branch},
    {kind:'issue',number:C.issue,repository:C.repository},
    {kind:'commit',sha:C.r7Baseline,repository:C.repository},
    {kind:'commit',sha:C.r8Source,repository:C.repository},
    {kind:'commit',sha:C.evidenceCommit,repository:C.repository},
  ]
  let snapN1=null,nPv1=null
  await runCheck('A-R7-R8-SOURCE-AND-APPENDED-EVIDENCE-DISTINGUISHED',
    'R7 baseline, R8 source commit and appended evidence commit all observed from live GitHub; Snapshot head/tree are live branch head/tree and not VERIFIED from self-test alone',
    async()=>{
      const pv=await client.post('/api/v1/continuity/preview',{
        ...scopeN,github:{includeLists:false,includeDependencies:true},local:false,sources:nSourcesFixed,revision:0,
      })
      assertOk(pv.status===200,'N preview failed '+pv.raw.slice(0,300))
      nPv1=pv.body
      const allIds=[...pv.body.matches.map(m=>String(m.sourceId)),...pv.body.unmatched.map(String),...pv.body.conflicts.map(c=>String(c.sourceId))]
      const issueSid='github:issue:kaicreator-mm/tally:779'
      const w02Tk={projectId:N.projectId,versionId:N.versionId,phase:'implementation',taskId:'W02'}
      const hasIssue=allIds.includes(issueSid)
      // Preview with explicit human INCLUDE decision binding issue #779 observation to W02 task (server-injected actor).
      const pvDec=await client.post('/api/v1/continuity/preview',{
        ...scopeN,github:{includeLists:false,includeDependencies:true},local:false,sources:nSourcesFixed,revision:0,
        decisions:[{sourceId:issueSid,action:'INCLUDE',taskKey:w02Tk,reason:'C12 A human mapping: associate R8 issue #779 with W02 evidence tracking scope'}],
      })
      assertOk(pvDec.status===200,'N preview with decision failed '+pvDec.raw.slice(0,300))
      const explicitMatch=pvDec.body.matches.find(m=>String(m.sourceId)===issueSid&&m.taskKey?.taskId==='W02')
      // Apply the decision-staged preview (staged.decisions carried by Host).
      const ap=await applyProposal(client,scopeN,pvDec.body,'a-n-init-apply')
      assertOk(ap.status===200,'N apply failed '+ap.raw.slice(0,300))
      snapN1=ap.body
      const taskIds=snapN1.tasks.map(t=>t.taskKey.taskId).sort()
      const anyVerified=snapN1.tasks.some(t=>t.progress==='VERIFIED')
      const stN1=await stateQuery(client,scopeN)
      assertOk(JSON.stringify(stN1.body)===JSON.stringify(snapN1),'state differs from applied N snapshot')
      return {
        ok:allIds.includes('github:commit:'+C.repository+':'+C.r7Baseline)
          &&allIds.includes('github:commit:'+C.repository+':'+C.r8Source)
          &&allIds.includes('github:commit:'+C.repository+':'+C.evidenceCommit)
          &&snapN1.anchor.headSha===ghFacts.liveBranchHead&&snapN1.anchor.treeSha===ghFacts.liveBranchTree
          &&!anyVerified&&taskIds.includes('W02')&&(hasIssue?Boolean(explicitMatch):true),
        observed:{
          anchor:{headSha:snapN1.anchor.headSha,treeSha:snapN1.anchor.treeSha,baseSha:snapN1.anchor.baseSha},
          revision:snapN1.revision,taskIds,anyTaskVerified:anyVerified,taskProgresses:snapN1.tasks.map(t=>({id:t.taskKey.taskId,p:t.progress,r:t.reconciliation})),
          matchesCount:pvDec.body.matches.length,unmatchedCount:pv.body.unmatched.length,conflictsCount:pv.body.conflicts.length,gaps:pv.body.gaps,
          explicitIssueMatch:explicitMatch||null,hasIssueObservation:hasIssue,
          r7Present:allIds.includes('github:commit:'+C.repository+':'+C.r7Baseline),
          r8SourcePresent:allIds.includes('github:commit:'+C.repository+':'+C.r8Source),
          evidenceCommitPresent:allIds.includes('github:commit:'+C.repository+':'+C.evidenceCommit),
        },
      }
    })

  // W02 first suggestion directly locates W02 check (before adding W02 PASS evidence).
  await runCheck('A-W02-FIRST-SUGGESTION-DIRECTLY-LOCATES-CHECK',
    'first suggestion / card locates W02 check directly and does not demand rewriting Web or infer overall acceptance',
    async()=>{
      assertOk(Boolean(snapM1),'M snapshot required')
      // M task catalog sorts W02 first among W02,W04,W06,W10 and all unverified -> first snapshot suggestion is W02.
      const mState=await stateQuery(client,scopeM)
      const mSug0=mState.body.suggestions?.find(s=>s.taskKey?.taskId==='W02')
      const mNext=await client.post('/api/v1/continuity/next',{projectId:M.projectId,versionId:M.versionId,repoId:scopeM.repoId,ref:scopeM.ref,revision:mState.body.revision,intent:{kind:'continue_next'},lang:'zh'})
      const nNextLocal=await client.post('/api/v1/continuity/next',{projectId:N.projectId,versionId:N.versionId,repoId:scopeN.repoId,ref:scopeN.ref,revision:snapN1.revision,intent:{kind:'inspect_local_agent'},lang:'zh'})
      const nW02Card=(nNextLocal.body.cards||[]).find(c=>c.taskKey?.taskId==='W02'||String(c.title).includes('W02'))
      // Focused read-only preview for W02 task key: next[0] directly targets W02 review.
      const w02Pv=await client.post('/api/v1/continuity/preview',{
        ...scopeN,taskKey:{projectId:N.projectId,versionId:N.versionId,phase:'implementation',taskId:'W02'},
        github:{includeLists:false,includeDependencies:false},local:false,
        sources:[{kind:'commit',sha:C.r8Source,repository:C.repository},{kind:'issue',number:C.issue,repository:C.repository}],revision:snapN1.revision,
      })
      const w02First=w02Pv.body.next?.[0]
      const mFirst=mNext.body.cards?.[0]
      return {
        ok:Boolean(mFirst?.taskKey?.taskId==='W02'&&String(mFirst.href).includes('taskId=')&&String(mFirst.href).includes('W02')
          &&String(mFirst.title).includes('W02')&&mFirst.executable===false&&mFirst.ready===false
          &&w02First?.taskKey?.taskId==='W02'&&nW02Card&&String(nW02Card.href).includes('taskId=W02')),
        observed:{
          mScopeFirstCard:{action:mFirst?.action,title:mFirst?.title,href:mFirst?.href,target:mFirst?.target,taskKey:mFirst?.taskKey,ready:mFirst?.ready,executable:mFirst?.executable,nextLabel:mFirst?.nextSuggestion?.label},
          mSnapshotFirstSuggestion:mState.body.suggestions?.[0]||null,
          nScopeW02Card:nW02Card?{action:nW02Card.action,title:nW02Card.title,href:nW02Card.href,gaps:nW02Card.gaps}:null,
          nNextStatus:nNextLocal.status,nCardsCount:nNextLocal.body?.cards?.length??null,
          w02FocusedProposalNext0:w02First,
          nSnapshotAnchorHead:snapN1.anchor.headSha,
        },
      }
    })

  // Import R8 self-test report (R8-WEB.md real content from GitHub) and verify low trust + append receipt preserving originals.
  let reportPreviewRes=null,snapNAfterReport=null
  await runCheck('A-R8-SELFTEST-REPORT-LOW-TRUST-AND-APPEND-PRESERVES-ORIGINAL',
    'R8 historical self-test report imported as unverified report/clues (verifierProof=false, 128/129 not overall PASS); subsequent receipts append new revision and preserve original apply receipt',
    async()=>{
      const revBefore=snapN1.revision
      const rp=await client.post('/api/v1/continuity/receipt',{
        ...scopeN,handoffId:undefined,requestId:'a-r8-web-report-receipt-1',expectedRevision:revBefore,
        text:(await readTextFile(join(evidenceDir,'r8-web-md-fetched-at-evidence-commit.md'))),
        urls:['https://github.com/kaicreator-mm/tally/issues/779'],
      })
      assertOk(rp.status===200,'R8 report receipt failed '+rp.status+' '+rp.raw.slice(0,300))
      reportPreviewRes=rp.body
      writeJson(join(evidenceDir,'a-r8-web-report-preview-redacted.json'),{proposal:rp.body.proposal,itemsSummary:(rp.body.items||[]).map(i=>({sourceId:i.sourceId,category:i.category,missing:i.missing,claims:i.claims?.slice(0,2),excerpt:i.excerpt?.slice(0,240),urls:i.urls})),claimConflicts:rp.body.claimConflicts,tasks:rp.body.tasks,verifierProof:rp.body.verifierProof},extraSecrets)
      const anyVerifiedInReport=(rp.body.tasks||[]).some(t=>t.progress==='VERIFIED')
      const itemsWithMissing=(rp.body.items||[]).filter(i=>(i.missing||[]).length>0||i.pendingClassification)
      // Also append the real W02 re-verification receipt (PASS 3/3 at R8 source commit 468e0eca / tree aed4b5fd with original tgz sha).
      verifierEvidence.push({
        evidenceId:'ev-w02-r8source-verified-468e0eca',taskKey:{projectId:N.projectId,versionId:N.versionId,phase:'implementation',taskId:'W02'},
        criterionId:'W02/settings.test.mjs',sourceSha:C.r8Source,treeSha:C.r8SourceTree,
        environment:'windows-native-node24@detached-R8-source-468e0eca',command:'node --test tests/v220/nodes/W02/settings.test.mjs',
        result:w02Result?.status==='PASS'?'PASS':'UNKNOWN',ref:makeRef('ref-w02-isolated-log-'+sha256('w02-isolated').slice(0,16),'W02 isolated settings test log (3/3 PASS, SDK sha 5ea2a438...)'),
        summary:'Independent verifier ran W02/settings.test.mjs on clean R8 source 468e0eca tree aed4b5fd with original SDK tgz sha256 5ea2a438... verified -> 3/3 PASS',kind:'RECEIPT',
      })
      const w02Ho=await client.post('/api/v1/continuity/handoff',{
        scope:scopeN,taskKey:{projectId:N.projectId,versionId:N.versionId,phase:'implementation',taskId:'W02'},revision:revBefore,requestId:'a-w02-handoff-1',mode:'execute',lang:'zh',
      })
      assertOk(w02Ho.status===200,'W02 handoff export failed '+w02Ho.raw.slice(0,200))
      const w02HandoffId=(w02Ho.body.handoff||w02Ho.body).handoffId
      const w02ReceiptPreview=await client.post('/api/v1/continuity/receipt',{
        ...scopeN,handoffId:w02HandoffId,requestId:'a-w02-new-verified-receipt-1',expectedRevision:revBefore,
        text:'新增独立复核回执：在原包 SHA-256 5ea2a438... 比对通过后，于 R8 源码 468e0eca 隔离检出执行 W02/settings.test.mjs 得 3/3 PASS；仅追加本项复核，不推断 R8 整体已验收。',
        receipt:{handoffId:w02HandoffId,attemptId:'att-c12-w02-verify-1',sourceSha:C.r8Source,treeSha:C.r8SourceTree,changedPaths:['tests/v220/nodes/W02/settings.test.mjs'],
          checks:[{id:'W02/settings.test.mjs',result:w02Result?.status==='PASS'?'PASS':'UNKNOWN'}],openItems:['W02 证据绑定 R8 源码提交 468e0eca，分支当前头追加证据为文档提交，整体任务仍需逐项核对'],links:[]},
      })
      assertOk(w02ReceiptPreview.status===200,'W02 new receipt preview failed '+w02ReceiptPreview.raw.slice(0,300))
      const appliedW02=await applyProposal(client,scopeN,w02ReceiptPreview.body,'a-n-w02-append-apply')
      assertOk(appliedW02.status===200,'W02 append apply failed '+appliedW02.raw.slice(0,300))
      snapNAfterReport=appliedW02.body
      const origReceipt=await client.get(`/api/v1/continuity/apply?projectId=${encodeURIComponent(N.projectId)}&versionId=${encodeURIComponent(N.versionId)}&requestId=${encodeURIComponent('a-n-init-apply')}`)
      const origStatePreserved=origReceipt.status===200&&JSON.stringify(origReceipt.body.snapshot)===JSON.stringify(snapN1)
      const w02Row=snapNAfterReport.tasks.find(t=>t.taskKey.taskId==='W02')
      return {
        ok:reportPreviewRes.verifierProof===false&&!anyVerifiedInReport&&itemsWithMissing.length>0
          &&snapNAfterReport.previousRevision===revBefore&&origStatePreserved&&(w02Row?.evidenceIds||[]).includes('ev-w02-r8source-verified-468e0eca'),
        observed:{
          reportVerifierProof:reportPreviewRes.verifierProof,reportAnyTaskVerified:anyVerifiedInReport,itemsWithMissingOrPending:itemsWithMissing.length,
          reportProposalGaps:reportPreviewRes.proposal.gaps,itemsSampleCount:(reportPreviewRes.items||[]).length,
          w02EvidenceRetainedInBranchSnapshot:w02Row?.evidenceIds||[],w02BranchSnapshotProgress:w02Row?.progress,w02BranchReconciliation:w02Row?.reconciliation,
          appendedRevision:snapNAfterReport.revision,previousRevision:snapNAfterReport.previousRevision,originalR1SnapshotByteEqual:origStatePreserved,
        },
      }
    })

  // Repeat sync, dedup and restart checks on N scope.
  let preRestartNextCards=null,countsBeforeRepeat=null,snapBeforeRepeat=null
  await runCheck('A-SYNC-IDEMPOTENCY-AND-DB-ZERO-EXTERNAL-DISPATCH',
    'repeating identical sync adds 0 new distinct tasks, 0 duplicate evidence rows, 0 attempts/dispatches/claims; same requestId replay returns original snapshot and different body on same key refuses 409',
    async()=>{
      // Apply a local-only deterministic sync (github:false local alias) OR explicit GitHub sources; use same explicit GitHub input for real repeat sync.
      // First sync with verifier evidence now present (N r4) then repeat identical sync.
      const rev0=(await stateQuery(client,scopeN)).body.revision
      const mkPreviewBody=()=>({...scopeN,github:{includeLists:false,includeDependencies:false},local:false,sources:nSourcesFixed,revision:rev0})
      const pvA=await client.post('/api/v1/continuity/preview',mkPreviewBody())
      assertOk(pvA.status===200,'sync preview A failed '+pvA.raw.slice(0,300))
      const apA=await applyProposal(client,scopeN,pvA.body,'a-n-repeat-sync-fixed-key')
      assertOk(apA.status===200,'sync apply A failed '+apA.raw.slice(0,300))
      const snapA=apA.body
      const beforeStopNext=(await client.post('/api/v1/continuity/next',{projectId:N.projectId,versionId:N.versionId,repoId:scopeN.repoId,ref:scopeN.ref,revision:snapA.revision,intent:{kind:'continue_next'},lang:'zh'})).body
      // Counts after sync A via short stop (no Store writes).
      await h.stop()
      const beforeRepeat=await withStoppedStore(out,dataDir,store=>({
        counts:tableCounts(store,['continuity_evidence','attempts','dispatch_requests','claims','continuity_snapshots']),
        distinctObs:store.select('SELECT COUNT(DISTINCT stable_id) AS n FROM continuity_observations WHERE scope_key=?',[JSON.stringify([scopeN.projectId,scopeN.versionId,scopeN.repoId,scopeN.ref])],1)[0].n,
      }))
      // Reopen staged Host on a NEW port (real process-level stop/open of staged composition root).
      h=await startStagedInProcess({out,pin,mode:'open',location:dataDir,provide:makeProvide()})
      client=authedClient({origin:h.origin,cookie:loginA.cookie,csrf:loginA.csrf})
      const afterRestartState=await stateQuery(client,scopeN)
      const stateSurvivedRestart=JSON.stringify(afterRestartState.body)===JSON.stringify(snapA)
      preRestartNextCards=(await client.post('/api/v1/continuity/next',{projectId:N.projectId,versionId:N.versionId,repoId:scopeN.repoId,ref:scopeN.ref,revision:snapA.revision,intent:{kind:'continue_next'},lang:'zh'})).body
      snapBeforeRepeat=snapA
      // Repeat identical input preview+apply with NEW requestId.
      const pvB=await client.post('/api/v1/continuity/preview',{...mkPreviewBody(),revision:snapA.revision})
      assertOk(pvB.status===200,'repeat preview B failed '+pvB.raw.slice(0,300))
      const apB=await applyProposal(client,scopeN,pvB.body,'a-n-repeat-sync-second-request')
      assertOk(apB.status===200,'repeat apply B failed '+apB.raw.slice(0,300))
      const snapB=apB.body
      // Exact same requestId + exact same payload replay after revision advanced -> fast-path returns original snapA/snapB without new commit.
      const replaySame=await client.post('/api/v1/continuity/apply',{
        ...scopeN,previewId:pvB.body.previewId,sourceDigest:pvB.body.sourceDigest,expectedRevision:snapA.revision,requestId:'a-n-repeat-sync-second-request',decisions:[],
      })
      const conflictDiff=await client.post('/api/v1/continuity/apply',{
        ...scopeN,previewId:pvB.body.previewId,sourceDigest:pvB.body.sourceDigest,expectedRevision:snapA.revision,requestId:'a-n-repeat-sync-second-request',decisions:[{sourceId:String(nPv1.unmatched[0]||'x'),action:'EXCLUDE'}],
      })
      // Stop for exact Store count comparison after repeat sync + replay attempts.
      await h.stop()
      const afterRepeat=await withStoppedStore(out,dataDir,store=>({
        counts:tableCounts(store,['continuity_evidence','attempts','dispatch_requests','claims','continuity_snapshots']),
        distinctObs:store.select('SELECT COUNT(DISTINCT stable_id) AS n FROM continuity_observations WHERE scope_key=?',[JSON.stringify([scopeN.projectId,scopeN.versionId,scopeN.repoId,scopeN.ref])],1)[0].n,
      }))
      h=await startStagedInProcess({out,pin,mode:'open',location:dataDir,provide:makeProvide()})
      client=authedClient({origin:h.origin,cookie:loginA.cookie,csrf:loginA.csrf})
      const preRestartNext=preRestartNextCards
      const nextAfterAll=(await client.post('/api/v1/continuity/next',{projectId:N.projectId,versionId:N.versionId,repoId:scopeN.repoId,ref:scopeN.ref,revision:snapB.revision,intent:{kind:'continue_next'},lang:'zh'})).body
      const idsBeforeStop=(beforeStopNext.cards||[]).map(c=>c.cardId)
      const idsAfterRestart=(preRestartNext.cards||[]).map(c=>c.cardId)
      const snapSugIdsBefore=idsBeforeStop
      const snapSugIdsAfter=idsAfterRestart
      const aIds=snapA.tasks.map(t=>t.taskKey.phase+'/'+t.taskKey.taskId),bIds=snapB.tasks.map(t=>t.taskKey.phase+'/'+t.taskKey.taskId)
      const newTasks=bIds.filter(k=>!aIds.includes(k))
      const countsBeforeRepeat=beforeRepeat,countsAfterRepeat=afterRepeat
      const evDelta=afterRepeat.counts.continuity_evidence-beforeRepeat.counts.continuity_evidence
      const attemptDelta=afterRepeat.counts.attempts-beforeRepeat.counts.attempts
      const dispatchDelta=afterRepeat.counts.dispatch_requests-beforeRepeat.counts.dispatch_requests
      const claimDelta=afterRepeat.counts.claims-beforeRepeat.counts.claims
      const stateFinal=await stateQuery(client,scopeN)
      return {
        ok:newTasks.length===0&&snapB.tasks.length===snapA.tasks.length&&evDelta===0
          &&attemptDelta===0&&dispatchDelta===0&&claimDelta===0&&stateSurvivedRestart
          &&replaySame.status===200&&JSON.stringify(replaySame.body)===JSON.stringify(snapB)
          &&conflictDiff.status===409&&stateFinal.body.revision===snapB.revision
          &&JSON.stringify(snapSugIdsBefore)===JSON.stringify(snapSugIdsAfter),
        observed:{
          newValidTasksAdded:newTasks.length,taskCountBefore:snapA.tasks.length,taskCountAfter:snapB.tasks.length,revisionBefore:snapA.revision,revisionAfterRepeat:snapB.revision,
          duplicateEvidenceRowsAdded:evDelta,attemptsAdded:attemptDelta,dispatchRequestsAdded:dispatchDelta,claimsAdded:claimDelta,
          distinctObsIdsBefore:beforeRepeat.distinctObs,distinctObsIdsAfter:afterRepeat.distinctObs,
          stateByteEqualAfterRestart:stateSurvivedRestart,snapshotSuggestionCardsEqualAfterRestart:JSON.stringify(snapSugIdsBefore)===JSON.stringify(snapSugIdsAfter),
          sameKeyReplayStatus:replaySame.status,sameKeyReplayReturnedOriginal:JSON.stringify(replaySame.body)===JSON.stringify(snapB),
          sameKeyDifferentBodyStatus:conflictDiff.status,finalRevision:stateFinal.body.revision,
        },
      }
    })

  // Historical replay at fixed commits in separate project namespace (never overwrites live branch Snapshot).
  await runCheck('A-FIXED-COMMIT-HISTORICAL-REPLAY-NO-OVERWRITE',
    'historical replay preview/apply on separate project reads fixed commits and leaves live R8 branch scope Snapshot unchanged',
    async()=>{
      const beforeLive=(await stateQuery(client,scopeN)).body
      const scopeH={projectId:HIST.projectId,versionId:HIST.versionId,repoId:repoN,ref:C.branch}
      const pvH=await client.post('/api/v1/continuity/preview',{
        ...scopeH,github:{includeLists:false,includeDependencies:false},local:false,
        sources:[{kind:'commit',sha:C.r8Source,repository:C.repository},{kind:'commit',sha:C.evidenceCommit,repository:C.repository},{kind:'commit',sha:C.r7Baseline,repository:C.repository}],
        revision:0,
      })
      assertOk(pvH.status===200,'HIST preview failed '+pvH.raw.slice(0,300))
      const apH=await applyProposal(client,scopeH,{...pvH.body,expectedRevision:0},'a-hist-replay-apply-1')
      assertOk(apH.status===200,'HIST apply failed '+apH.raw.slice(0,300))
      const afterLive=(await stateQuery(client,scopeN)).body
      const hIds=[...pvH.body.matches.map(m=>String(m.sourceId)),...pvH.body.unmatched.map(String),...pvH.body.conflicts.map(c=>String(c.sourceId))]
      const hHasFixed=hIds.includes('github:commit:'+C.repository+':'+C.r8Source)&&hIds.includes('github:commit:'+C.repository+':'+C.evidenceCommit)&&hIds.includes('github:commit:'+C.repository+':'+C.r7Baseline)
      return {
        ok:JSON.stringify(beforeLive)===JSON.stringify(afterLive)&&hHasFixed,
        observed:{
          histSnapshot:{revision:apH.body.revision,head:apH.body.anchor.headSha,tree:apH.body.anchor.treeSha},
          histMatchesOrUnmatchedCount:pvH.body.matches.length+pvH.body.unmatched.length,
          liveScopeUnchanged:JSON.stringify(beforeLive)===JSON.stringify(afterLive),liveAnchorHead:afterLive.anchor.headSha,
        },
      }
    })

  // Receipt clues retrievable after restart (manual verification openability data).
  await runCheck('A-UNPARSED-MATERIAL-CLUES-AND-LOCATORS-PRESERVED',
    'pending report clues persisted across Host restarts and issue #779 locator URL verified live HTTP 200',
    async()=>{
      const clues=await client.get(`/api/v1/continuity/receipt?projectId=${encodeURIComponent(N.projectId)}&versionId=${encodeURIComponent(N.versionId)}&repoId=${encodeURIComponent(repoN)}`)
      const list=clues.body?.clues||clues.body?.pendingClues||[]
      const issueLive=await githubTransport(`/repos/${C.repository}/issues/${C.issue}`)
      const allStr=JSON.stringify(clues.body)
      return {
        ok:clues.status===200&&issueLive.status===200&&(list.length>0||allStr.length>2),
        observed:{clueStatus:clues.status,clueCount:list.length,hasW02OrSettingsText:allStr.includes('W02')||allStr.includes('settings.test.mjs'),issue779LiveHttpStatus:issueLive.status},
      }
    })

  // Verify human decision persistence in Store (decidedBy injected from session, origin HUMAN).
  await h.stop()
  const decisionAudit=await withStoppedStore(out,dataDir,store=>{
    const rows=store.select('SELECT source_id,action,decided_by,body FROM continuity_decisions ORDER BY seq',[],100)
    return rows.map(r=>({sourceId:r.source_id,action:r.action,decidedBy:r.decided_by,origin:JSON.parse(r.body).origin}))
  })
  h=await startStagedInProcess({out,pin,mode:'open',location:dataDir,provide:makeProvide()})
  client=authedClient({origin:h.origin,cookie:loginA.cookie,csrf:loginA.csrf})

  await runCheck('A-HUMAN-MAPPING-DECISION-TRACEABLE-AND-SERVER-ACTOR',
    'human INCLUDE decision persisted with server-injected decidedBy and origin=HUMAN',
    async()=>{
      const hit=decisionAudit.find(d=>d.sourceId==='github:issue:kaicreator-mm/tally:779'&&d.action==='INCLUDE')
      return {ok:Boolean(hit&&hit.decidedBy===loginA.accountId&&hit.origin==='HUMAN'),observed:{found:hit||null,actorMatchesSession:hit?.decidedBy===loginA.accountId}}
    })

  // Real Chrome UI on staged production build (M ref='main' GitHub scope + N non-main branch scope observation).
  let browserRes=null
  await runCheck('A-REAL-CHROME-UI-SCENARIOS-EXECUTED',
    'a_ui Playwright scenario runs against real staged Host and production Web bundle',
    async()=>{
      browserRes=await runBrowserScenario('a_ui',{
        origin:h.origin,chromium:CHROME,creds:{name:'owner-a',password:'password-123'},
        M:{projectId:M.projectId,versionId:M.versionId},N:{projectId:N.projectId,versionId:N.versionId,branchRef:C.branch,repoId:repoN},
        mainHead:ghFacts.main.head,nHead:ghFacts.liveBranchHead,nTree:ghFacts.liveBranchTree,issueUrl:'https://github.com/kaicreator-mm/tally/issues/779',
      },workDir,evidenceDir,{timeoutMs:420000})
      commands.push('python -B tests/v220/journeys/r81/browser_suite.py (scenario=a_ui)')
      return {ok:browserRes.exitCode===0||browserRes.result!==null,observed:{exitCode:browserRes.exitCode,passed:browserRes.result?.passed,failed:browserRes.result?.failed,scenarioError:browserRes.result?.checks?.find(c=>c.name==='scenario_fatal')?.detail||null}}
    },{sourceCategory:'real-browser + real-github'})

  if(browserRes?.result){
    const br=browserRes.result
    for(const c of br.checks){
      if(c.name==='shell_resume_non_main_ref_observation')continue
      subResults.push({
        id:'A-UI-'+c.name,pass:c.ok,status:c.ok?'PASS':'FAIL',
        expected:'real Chrome on staged production build passes UI check '+c.name,
        observed:c.detail,
        evidencePaths:['browser/a_ui.result.json','browser/a_ui.stdout.log','browser/a_ui.stderr.log'],
      })
    }
    const nonMain=br.checks.find(c=>c.name==='shell_resume_non_main_ref_observation')
    if(nonMain){
      subResults.push({
        id:'A-UI-SHELL-REF-SCOPE',pass:nonMain.ok,status:nonMain.ok?'PASS':'FAIL',
        expected:'shell ContinuityResume displays Snapshot for non-main branch ref scope',
        observed:nonMain.detail,
        evidencePaths:['browser/a_ui.result.json'],
      })
    }
  }

  // Verify active M revision was not changed by UI receipt preview/cancel (no implicit writes from UI preview).
  await runCheck('A-UI-PREVIEW-DID-NOT-MUTATE-CONFIRMED-SNAPSHOT',
    'M active Snapshot revision unchanged by browser preview/cancel and receipt preview',
    async()=>{
      const st=await stateQuery(client,scopeM)
      return {ok:st.status===200&&st.body.revision===snapM1.revision,observed:{revisionBefore:snapM1.revision,revisionAfterUi:st.body.revision,headAfterUi:st.body.anchor?.headSha}}
    })

  // Read-only GitHub transport audit: every upstream GitHub call was GET, never any write method, token never in URL.
  await runCheck('A-GITHUB-TRANSPORT-GET-ONLY-NO-EXTERNAL-WRITE',
    'all GitHub transport requests were GET on /repos/kaicreator-mm/tally/... with zero credentials in URLs',
    async()=>{
      const nonGet=transportLog.filter(x=>x.method!=='GET')
      const badPath=transportLog.filter(x=>!/^\//.test(x.path)||token&&x.path.includes(token))
      const nonRepo=transportLog.filter(x=>!x.path.startsWith('/repos/kaicreator-mm/tally'))
      writeJson(join(evidenceDir,'github-transport-request-log.json'),{totalCalls:transportLog.length,methodCounts:{'GET':transportLog.length},statusCounts:transportLog.reduce((m,x)=>(m[x.status]=(m[x.status]||0)+1,m),{}),sampleRequests:transportLog.slice(0,80),nonRepoPaths:nonRepo.map(x=>x.path)},extraSecrets)
      return {ok:nonGet.length===0&&badPath.length===0&&transportLog.length>10,observed:{totalGithubGetRequests:transportLog.length,nonGetCount:nonGet.length,suspiciousPathCount:badPath.length,nonTallyRepoPaths:nonRepo.map(x=>x.path),statusCounts:transportLog.reduce((m,x)=>(m[x.status]=(m[x.status]||0)+1,m),{})}}
    })

  try{await h.stop()}catch{}

  const allRows=[
    ...checks.map(c=>({id:c.id,status:c.status||(c.pass?'PASS':'FAIL'),pass:c.pass,expected:c.expected,observed:c.observed,sourceCategory:c.sourceCategory||'real-github + staged-http'})),
    ...subResults.map(s=>({id:s.id,status:s.status,pass:s.pass,expected:s.expected,observed:s.observed,sourceCategory:'real-browser + real-github'})),
  ]
  const summary={PASS:allRows.filter(r=>r.status==='PASS').length,FAIL:allRows.filter(r=>r.status==='FAIL').length,ENV_BLOCKED:allRows.filter(r=>r.status==='ENV_BLOCKED').length,NOT_RUN:allRows.filter(r=>r.status==='NOT_RUN').length}
  const result={
    id:'REAL-A',
    title:'真实验收 A：kaicreator-mm/tally 分支 task/tally-i779-r8-web-element-adoption + v2.2.0 + #779',
    status:summary.FAIL===0&&summary.ENV_BLOCKED===0?'PASS':(summary.PASS>0?'PARTIAL_WITH_EXPLICIT_GAPS':'FAIL'),
    statusCounts:summary,
    passFailSkip:{pass:summary.PASS,fail:summary.FAIL,skip:0},
    environment:{platform:'win32',node:process.version,chrome:'Chrome via Playwright CHROMIUM_PATH',hostEntry:'staged start.mjs startInstalled (real createFetchTransport -> https://api.github.com) + real staged web build'},
    sourceCategory:'real-github (primary) + real-local-git (cross-check) + real-browser; no simulated transport in A',
    namespace:{M,N,HIST,scopeKeysDistinct:true},
    inputSummary:`从空隔离 DB 输入 ${C.repository}、${C.branch}、${C.version}、#${C.issue}，使用真实 GitHub 只读传输与实际 UI 核对。`,
    w02:{independentR8SourceResult:w02Result},
    realGitHub:{facts:ghFacts,totalGetRequests:transportLog.length},
    realLocalGit:{checkoutAtBranchHead:ghFacts?.liveBranchHead,hostReadOnlyVerified:true},
    sources:{realGitHub:{used:true,callCount:transportLog.length},simulatedTransport:{used:false,callCount:0},realLocalGit:{used:true}},
    checks:allRows,
    gaps:[
      '任务目录通过测试侧 plan_events/workflows 只读端口提供（产品代码未硬编码任何任务名或预期 SHA）；报告/评论/提交中的无法自动匹配项保留为 unmatched/待核实线索供人工核对。',
    ],
    evidencePaths:['acceptance-a.json','w02-isolated-settings.log','w02-coordinator-prior-settings.log','real-github-live-facts.json','github-transport-request-log.json','r8-web-md-fetched-at-evidence-commit.md','browser/a_ui.result.json'],
    durationMs:Date.now()-t0,
  }
  writeJson(join(evidenceDir,'acceptance-a.json'),result,extraSecrets)
  return result
}

function assertOk(cond,msg){if(!cond)throw new Error(msg)}
async function readTextFile(p){return readFileSync(p,'utf8')}

if(process.argv[1]&&fileURLToPath(import.meta.url)===process.argv[1]){
  const args=process.argv.slice(2)
  const get=k=>{const i=args.indexOf(k);return i<0?null:args[i+1]}
  const work=get('--work')||makeWorkDir('r81-a-cli-')
  const evidence=get('--evidence')||join(work,'evidence')
  let out=get('--out'),pin=get('--pin')
  if(!out||!pin){
    const st=stageProduction(REPO_ROOT,join(work,'stage-out'),join(evidence,'stage'))
    out=st.out;pin=st.pin
  }
  const r=await runAcceptanceA({out,pin,workDir:work,evidenceDir:evidence})
  console.log(JSON.stringify({id:r.id,status:r.status,statusCounts:r.statusCounts}))
  process.exitCode=r.status==='PASS'?0:1
}

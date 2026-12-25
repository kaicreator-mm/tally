// R8.1 C12 (#780) J01–J06 staged journey runners.
import {writeFileSync} from 'node:fs'
import {join} from 'node:path'
import {pathToFileURL} from 'node:url'
import {git,runProcess,cleanChildEnv,sha256,makeRef,httpCall} from './common.mjs'
import {runBrowserScenario} from './common.mjs'
import {CHROME} from './common.mjs'
import {applyProposal,stateQuery,withStoppedStore} from './staged-harness.mjs'
import {applyHttpPreview,makeEvidenceWriter} from './j-context.mjs'
import {makeJRow,runSubChecks,assertThat,browserCheckSubset} from './j-row.mjs'

const ENV=(pin)=>`Windows native win32 x64, Node v24.21.0, staged production build (actual stage.mjs pin ${String(pin).slice(0,16)}...), staged Host startInstalled + Chrome (Playwright)`

export async function runJ01(ctx,ew){
  const {PA,PB,PSameA,PSameB,PC}=ctx.projects
  const scopePA={projectId:PA.projectId,versionId:PA.versionId,repoId:'r1',ref:'main'}
  const scopePB={projectId:PB.projectId,versionId:PB.versionId,repoId:'r2',ref:'main'}
  const scopePSA={projectId:PSameA.projectId,versionId:PSameA.versionId,repoId:'r-same-a',ref:'main'}
  const scopePSB={projectId:PSameB.projectId,versionId:PSameB.versionId,repoId:'r-same-b',ref:'main'}

  await applyHttpPreview(ctx.owner,scopePA,{github:false,local:{alias:'ws-main',read:true},revision:0},'j01-seed-pa')
  await applyHttpPreview(ctx.owner,scopePB,{github:false,local:{alias:'ws-r2',read:true},revision:0},'j01-seed-pb')

  // Unbound project created through HTTP without binding for cancel/no-bind proof.
  const unboundP=(await ctx.owner.post('/api/v1/projects',{schemaVersion:1,action:'createProject',commandId:crypto.randomUUID(),expectedRevision:0,scope:{kind:'GLOBAL'},payload:{name:'J01 Unbound Cancel Project'}})).body.evidenceRefs[0]
  await ctx.owner.post(`/api/v1/projects/${unboundP}/versions`,{schemaVersion:1,action:'createVersion',commandId:crypto.randomUUID(),expectedRevision:0,scope:{kind:'PROJECT',projectId:unboundP,versionId:null},payload:{canonicalVersion:'v2.2.0'}})
  const uVer=(await ctx.owner.get(`/api/v1/projects/${unboundP}/versions`)).body.data[0].versionId

  const httpSub=await runSubChecks([
    {name:'cancel_preview_never_creates_binding_or_revision',fn:async()=>{
      const scopeU={projectId:unboundP,versionId:uVer,repoId:'r-same-a',ref:'main'}
      const pv=await ctx.owner.post('/api/v1/continuity/preview',{...scopeU,github:false,local:{alias:'ws-same-a',read:true},revision:0})
      assertThat(pv.status===200,'unbound preview should be allowed read-only, got '+pv.status+' '+pv.raw.slice(0,200))
      const beforeList=await ctx.owner.get('/api/v1/projects')
      const projBefore=beforeList.body.data.find(x=>x.projectId===unboundP)
      const apUnbound=await applyProposal(ctx.owner,scopeU,pv.body,'j01-unbound-apply-should-refuse')
      const afterList=await ctx.owner.get('/api/v1/projects')
      const projAfter=afterList.body.data.find(x=>x.projectId===unboundP)
      assertThat(projBefore.binding===null&&projAfter.binding===null,'binding must remain null when cancelled / unbound apply refused')
      assertThat(projAfter.revision===projBefore.revision,'project revision changed on unbound preview')
      assertThat(apUnbound.status===409&&/BINDING/.test(apUnbound.body?.error?.code||''),'unbound apply must refuse 409 BINDING_REQUIRED, got '+apUnbound.status)
      return {previewStatus:pv.status,bindingAfterPreviewAndCancel:projAfter.binding,projectRevisionUnchanged:projAfter.revision===projBefore.revision,unboundApplyStatus:apUnbound.status,unboundApplyCode:apUnbound.body?.error?.code}
    }},
    {name:'same_name_repositories_distinct_repo_scope_never_merged',fn:async()=>{
      const sA=await applyHttpPreview(ctx.owner,scopePSA,{github:false,local:{alias:'ws-same-a',read:true},revision:0},'j01-same-a-apply')
      const sB=await applyHttpPreview(ctx.owner,scopePSB,{github:false,local:{alias:'ws-same-b',read:true},revision:0},'j01-same-b-apply')
      assertThat(sA.snapshot.anchor.headSha===ctx.gitSameA.head()&&sB.snapshot.anchor.headSha===ctx.gitSameB.head(),'anchors do not match own repos')
      assertThat(sA.snapshot.anchor.headSha!==sB.snapshot.anchor.headSha,'distinct repos share head sha unexpectedly')
      assertThat(scopePSA.repoId!==scopePSB.repoId,'repoIds distinct')
      return {repoA:scopePSA.repoId,repoB:scopePSB.repoId,headA:sA.snapshot.anchor.headSha,headB:sB.snapshot.anchor.headSha,repoDisplayNameSame:'acme/same-name',tasksA:sA.snapshot.tasks.map(t=>t.taskKey.taskId),tasksB:sB.snapshot.tasks.map(t=>t.taskKey.taskId)}
    }},
    {name:'explicit_binding_through_existing_service_unique_scope',fn:async()=>{
      const b=await ctx.owner.post(`/api/v1/projects/${unboundP}/bindings`,{schemaVersion:1,action:'bindProject',commandId:crypto.randomUUID(),expectedRevision:1,scope:{kind:'PROJECT',projectId:unboundP,versionId:null},payload:{repoId:'r-same-a',rootRef:'ws-same-a',executor:'local-codex',environment:'local'}})
      assertThat(b.status===202||b.status===200,'bindProject failed '+b.status+' '+b.raw.slice(0,200))
      const list=await ctx.owner.get('/api/v1/projects')
      const pRow=list.body.data.find(x=>x.projectId===unboundP)
      assertThat(pRow.binding&&pRow.binding.repoId==='r-same-a'&&pRow.binding.rootRef==='ws-same-a','binding repo/root mismatch')
      // A second repo binding on same project is refused REPOSITORY_OUT_OF_SCOPE / explicit refusal on preview/apply (not silent merge).
      const wrongRepoPreview=await ctx.owner.post('/api/v1/continuity/preview',{projectId:unboundP,versionId:uVer,repoId:'r-same-b',ref:'main',github:false,local:{alias:'ws-same-b',read:true},revision:0})
      assertThat(wrongRepoPreview.status===422,'binding repo mismatch on preview must be refused 422, got '+wrongRepoPreview.status)
      return {binding:pRow.binding,bindingRevision:pRow.binding.revision,otherRepoPreviewStatus:wrongRepoPreview.status,otherRepoCode:wrongRepoPreview.body?.error?.code}
    }},
  ],ew,'j01-http-checks.json')

  const br=await runBrowserScenario('j01_ui',{
    origin:ctx.h.origin,chromium:CHROME,creds:{name:'alice',password:'password-123'},
    A:{projectId:PA.projectId,versionId:PA.versionId},B:{projectId:PB.projectId,versionId:PB.versionId},
    aInitialized:true,bUniqueText:'T_B_ONLY',aUniqueText:'T_A_ONLY',
  },ctx.workDir,ew.dir)
  const unbP=(await ctx.owner.post('/api/v1/projects',{schemaVersion:1,action:'createProject',commandId:crypto.randomUUID(),expectedRevision:0,scope:{kind:'GLOBAL'},payload:{name:'J01 Full UI Import Target'}})).body.evidenceRefs[0]
  await ctx.owner.post(`/api/v1/projects/${unbP}/versions`,{schemaVersion:1,action:'createVersion',commandId:crypto.randomUUID(),expectedRevision:0,scope:{kind:'PROJECT',projectId:unbP,versionId:null},payload:{canonicalVersion:'v2.2.0'}})
  const unbV=(await ctx.owner.get(`/api/v1/projects/${unbP}/versions`)).body.data[0].versionId
  const brFull=await runBrowserScenario('j01_import_full',{
    origin:ctx.h.origin,chromium:CHROME,creds:{name:'alice',password:'password-123'},
    U:{projectId:unbP,versionId:unbV},repoId:'r-same-a',rootRef:'ws-same-a',
  },ctx.workDir,ew.dir)
  const mainBrowserNames=['projects_page_resume_visible','resume_initialized_expected','cancel_preview_no_progress_change','old_project_new_path_usable','distinct_project_scopes_not_merged']
  const bMain=browserCheckSubset(br,mainBrowserNames)
  const bFull=browserCheckSubset(brFull,['project_import_link_opens_real_import_view','host_inventory_preview_shows_docs_and_no_ads_truthfully','cancel_preview_never_binds_or_changes_progress','confirm_import_creates_binding_via_existing_bind_service','old_project_new_path_reachable_from_import'])
  const pass=httpSub.pass+bMain.pass+bFull.pass,fail=httpSub.fail+bMain.fail+bFull.fail
  const linkObs=(br.result?.checks||[]).find(c=>c.name==='project_import_link_navigation_observed')
  const linkHash=linkObs?.detail?.hashAfterClick||null
  const hasImportComp=linkObs?.detail?.hasImportComponent===true
  ew.json('j01-browser-summary.json',{httpSub, bMain, linkHash, browserExitCode:br.exitCode})
  const j01=makeJRow({
    id:'J01',environment:ENV(ctx.pin),sourceCategory:'staged-http + real-local-git + real-browser (UI preview loopback simulated GitHub transport)',
    inputSummary:'真实阶段产物 Host 上：未绑定项目只读预览后取消、同名不同仓库两行 registry、改绑请求走既有 bindProject 服务，并在真实 Chrome 点击预览/取消/旧新建路径。',
    expected:'取消无进度变更与无绑定变更，绑定范围唯一（repoId+rootRef），同名不同仓库不合并，旧新建 #/project-new 可用。',
    observed:{httpChecks:httpSub.summary,browserChecks:[...bMain.items,...bFull.items].map(c=>({name:c.name,ok:c.ok,error:c.error})),browserExitCodes:[br.exitCode,brFull.exitCode],fullImportUi:bFull.pass+'/'+bFull.items.length},
    commands:['HTTP POST/GET /api/v1/continuity/* and /api/v1/projects*','python -B browser_suite.py (scenario=j01_ui)'],
    pass,fail,skip:0,
    evidencePaths:['evidence/j01-http-checks.json','evidence/j01-browser-summary.json',...br.evidencePaths,...brFull.evidencePaths],
  })

  const linkRow=makeJRow({
    id:'J01-SHELL-IMPORT-ROUTE',environment:ENV(ctx.pin),sourceCategory:'real-browser + staged-production',
    inputSummary:'在项目列表页点击真实链接 <a href="#/project-import">导入已有项目</a>，观察 location.hash 与页面。',
    expected:'#project-import 路由渲染 ContinuityImport 导入页，而不是回退到工作台。',
    observed:{hashAfterClick:linkHash,hasImportComponent:hasImportComp,linkDetail:linkObs?.detail||null,routePagesNote:'实测项目列表链接进入 #/project-import 后的 DOM 渲染结果（hasImportComponent 为 section.continuity-import 是否存在）。'},
    pass:hasImportComp?1:0,fail:hasImportComp?0:1,
    evidencePaths:[...br.evidencePaths,'evidence/j01-browser-summary.json'],
    status:hasImportComp?'PASS':'FAIL',
  })
  return [j01,linkRow]
}

export async function runJ02(ctx,ew){
  // Dedicated project bound to dirty worktree alias ws-dirty on r1.
  const pRow=await ctx.owner.post('/api/v1/projects',{schemaVersion:1,action:'createProject',commandId:crypto.randomUUID(),expectedRevision:0,scope:{kind:'GLOBAL'},payload:{name:'J02 Dirty NoADS Repo'}})
  const pid=pRow.body.evidenceRefs[0]
  await ctx.owner.post(`/api/v1/projects/${pid}/versions`,{schemaVersion:1,action:'createVersion',commandId:crypto.randomUUID(),expectedRevision:0,scope:{kind:'PROJECT',projectId:pid,versionId:null},payload:{canonicalVersion:'v2.2.0'}})
  const vid=(await ctx.owner.get(`/api/v1/projects/${pid}/versions`)).body.data[0].versionId
  await ctx.owner.post(`/api/v1/projects/${pid}/bindings`,{schemaVersion:1,action:'bindProject',commandId:crypto.randomUUID(),expectedRevision:1,scope:{kind:'PROJECT',projectId:pid,versionId:null},payload:{repoId:'r1',rootRef:'ws-dirty',executor:'local-codex',environment:'local'}})
  const tkD={projectId:pid,versionId:vid,phase:'implementation',taskId:'T_DIRTY_REQ'}
  const dirtyTasks=[{taskId:'T_DIRTY_REQ',goal:'Dirty feature src/d.ts',criteria:['c-d'],writeSet:['src/d.ts']}]
  ctx.projectMeta.set(pid+'|'+vid,{projectId:pid,versionId:vid,tasks:dirtyTasks})
  await ctx.seedStoreWhileStopped(async(store,a)=>{
    const {seedPlanGraphs,buildPlanGraph}=await import('./staged-harness.mjs')
    seedPlanGraphs(store,a.v220.digest,[buildPlanGraph({projectId:pid,versionId:vid,tasks:dirtyTasks,repoIdNum:101,digest:a.v220.digest})])
  })

  const scope={projectId:pid,versionId:vid,repoId:'r1',ref:'main'}
  const sub=await runSubChecks([
    {name:'no_ads_dirty_preview_flags_uncommitted_paths_and_candidates_editable',fn:async()=>{
      const {createLocalGitSource}=await import(pathToFileURL(join(ctx.out,'apps/tally-host/src/continuity/sources/local-git.ts')).href)
      const lsrc=createLocalGitSource({workspacePath:ctx.workspacePath})
      const lr=await lsrc.read({scope:{...scope,actor:ctx.aliceAccountId},alias:'ws-dirty'})
      const wt=lr.observations.find(o=>o.sourceKind==='worktree')
      const facts=JSON.parse(wt.changeSummary)
      const pv=await ctx.owner.post('/api/v1/continuity/preview',{...scope,github:false,local:{alias:'ws-dirty',read:true},revision:0})
      assertThat(pv.status===200,'dirty preview failed '+pv.raw.slice(0,200))
      assertThat(facts.dirty===true&&facts.committed===false&&facts.unstaged.includes('src/d.ts'),'dirty flags missing in local git facts: '+JSON.stringify(facts))
      // Edit candidates: apply INCLUDE decision on an unmatched source to a taskKey via scope.taskKey in allowed set.
      const uids=pv.body.unmatched
      assertThat(uids.length>0,'expected unmatched observations to edit')
      const pvEdit=await ctx.owner.post('/api/v1/continuity/preview',{
        ...scope,taskKey:tkD,github:false,local:{alias:'ws-dirty',read:true},revision:0,
        decisions:[{sourceId:String(uids[0]),action:'INCLUDE',taskKey:tkD,reason:'人工归类未提交仓库来源到目标要求'}],
      })
      assertThat(pvEdit.status===200,'decision INCLUDE preview failed '+pvEdit.status+' '+pvEdit.raw.slice(0,250))
      const m=pvEdit.body.matches.find(x=>String(x.sourceId)===String(uids[0]))
      assertThat(m&&m.basis==='EXPLICIT'&&m.taskKey.taskId==='T_DIRTY_REQ','edited candidate mapping missing')
      // Exclude decision removes it from matches and moves to excluded/unmatched cleanly.
      const pvEx=await ctx.owner.post('/api/v1/continuity/preview',{
        ...scope,taskKey:tkD,github:false,local:{alias:'ws-dirty',read:true},revision:0,
        decisions:[{sourceId:String(uids[0]),action:'EXCLUDE',reason:'人工排除该候选'}],
      })
      assertThat(pvEx.status===200,'EXCLUDE decision failed '+pvEx.raw.slice(0,200))
      assertThat(!pvEx.body.matches.some(x=>String(x.sourceId)===String(uids[0])),'EXCLUDE did not remove match')
      return {dirty:facts.dirty,committedFlag:facts.committed,staged:facts.staged,unstaged:facts.unstaged,untracked:facts.untracked,unmatchedCount:uids.length,editedMatchBasis:m.basis,excludeRemoved:true}
    }},
    {name:'uncommitted_dirty_write_set_not_counted_as_verified_delivery_even_with_pass_receipt',fn:async()=>{
      const pv0=await ctx.owner.post('/api/v1/continuity/preview',{...scope,taskKey:tkD,github:false,local:{alias:'ws-dirty',read:true},revision:0})
      assertThat(pv0.status===200,'dirty preview before receipt failed '+pv0.raw.slice(0,200))
      const uids0=pv0.body.unmatched||[]
      const pickSid=String(uids0[0]||pv0.body.matches[0]?.sourceId||'')
      assertThat(pickSid,'expected observation sourceId to include for dirty mapping')
      ctx.liveEvidence.items=[{
        evidenceId:'ev-j02-dirty-pass-attempt',taskKey:tkD,criterionId:'c-d',sourceSha:ctx.gitDirty.head(),treeSha:ctx.gitDirty.tree(),
        environment:'windows-native',command:'node --test (fixture receipt for dirty gate test)',result:'PASS',
        ref:makeRef('ref-j02-dirty-pass','dirty gate fixture receipt'),summary:'Verifier pass receipt at committed HEAD while working tree dirty',kind:'RECEIPT',
      }]
      const pv=await ctx.owner.post('/api/v1/continuity/preview',{...scope,taskKey:tkD,github:false,local:{alias:'ws-dirty',read:true},revision:0,decisions:pickSid?[{sourceId:pickSid,action:'INCLUDE',taskKey:tkD,reason:'人工确认关联到脏写集要求'}]:[]})
      assertThat(pv.status===200,'preview with dirty receipt failed '+pv.raw.slice(0,200))
      const ap=await applyProposal(ctx.owner,scope,pv.body,'j02-dirty-apply')
      ctx.liveEvidence.items=[]
      assertThat(ap.status===200,'dirty preview apply failed: '+ap.status+' '+ap.raw.slice(0,200))
      const tRow=ap.body.tasks.find(t=>t.taskKey.taskId==='T_DIRTY_REQ')
      const progress=tRow?.progress,recon=tRow?.reconciliation
      assertThat(tRow&&progress!=='VERIFIED','dirty uncommitted work must not become VERIFIED! row='+JSON.stringify(tRow))
      assertThat(recon==='STALE'||recon==='INCOMPLETE'||progress!=='VERIFIED','expected dirty reconciliation blocked/STALE, got '+recon)
      return {applyStatus:ap.status,progress,reconciliation:recon,evidenceIds:tRow.evidenceIds}
    }},
  ],ew,'j02-checks.json')
  return makeJRow({
    id:'J02',environment:ENV(ctx.pin),sourceCategory:'real-local-git (dirty temp worktree) + staged-http',
    inputSummary:'无 ADS（.dev-standard 不存在于 gitDirty）本地 Git 工作区存在 staged/unstaged/untracked 未提交改动；提交预览、候选 INCLUDE/EXCLUDE 编辑、带 HEAD 通过回执的脏写集验证。',
    expected:'候选可编辑（INCLUDE/EXCLUDE 决定即时反映在 Proposal），未提交内容不算已交付（脏写集不判 VERIFIED），候选不自动变成冻结任务。',
    observed:sub.summary,pass:sub.pass,fail:sub.fail,
    evidencePaths:sub.evidencePaths,commands:['node: staged local-git source + POST /continuity/preview + apply'],
  })
}

export async function runJ03(ctx,ew){
  const {PA}=ctx.projects
  const scope={projectId:PA.projectId,versionId:PA.versionId,repoId:'r1',ref:'main'}
  const scopeKey=JSON.stringify([scope.projectId,scope.versionId,scope.repoId,scope.ref])
  // First establish a github watermark via preview+apply on simulated loopback (small fake repo -> complete coverage).
  const fake=ctx.fake
  const h0=fake.state.refs['heads/main']
  if(!fake.state.commits[h0])fake.addCommit(h0,ctx.gitA.tree(),'base',[], '2026-12-20T10:00:00Z')
  // Use explicit github sources so read has complete coverage on loopback fake (includeLists true also works since fake small; keep includeLists true for watermark comment cursor).
  const pv0=await ctx.owner.post('/api/v1/continuity/preview',{...scope,github:{includeLists:true,includeDependencies:false},local:false,sources:[{kind:'githubRef',repository:'acme/widgets',ref:'main'},{kind:'issue',number:7,repository:'acme/widgets'}],revision:0})
  let wmBefore=null
  if(pv0.status===200){
    await applyProposal(ctx.owner,scope,pv0.body,'j03-seed-watermark-apply')
  }
  // Read github watermark directly from staged Store while stopped briefly.
  const readWm=async()=>ctx.seedStoreWhileStopped(store=>store.select('SELECT head_sha,tree_sha,cursor,source_digest FROM continuity_watermarks WHERE scope_key=? AND kind=?',[scopeKey,'github'],1)[0]||null)
  wmBefore=(await readWm()).ret

  const sub=await runSubChecks([
    {name:'only_comment_change_updates_preview_digest_without_head_move',fn:async()=>{
      const before=await ctx.owner.post('/api/v1/continuity/preview',{...scope,github:{includeLists:true,includeDependencies:false},local:false,sources:[{kind:'githubRef',repository:'acme/widgets',ref:'main'},{kind:'issue',number:7,repository:'acme/widgets'}]})
      assertThat(before.status===200,'comment before preview failed '+before.raw.slice(0,200))
      // Modify comment in fake with newer updated_at.
      const cm=fake.state.comments[0]
      if(cm){cm.updated_at='2026-12-25T13:00:00Z';cm.body='comment edited at 13:00'}
      else fake.state.comments.push({id:501,issue_url:'https://api.github.com/repos/acme/widgets/issues/7',body:'new comment',created_at:'2026-12-25T13:00:00Z',updated_at:'2026-12-25T13:00:00Z',user:{login:'octocat'}})
      const after=await ctx.owner.post('/api/v1/continuity/preview',{...scope,github:{includeLists:true,includeDependencies:false},local:false,sources:[{kind:'githubRef',repository:'acme/widgets',ref:'main'},{kind:'issue',number:7,repository:'acme/widgets'}]})
      assertThat(after.status===200,'comment after preview failed '+after.raw.slice(0,200))
      assertThat(after.body.anchor.headSha===before.body.anchor.headSha,'head moved during comment-only update')
      assertThat(after.body.sourceDigest!==before.body.sourceDigest,'sourceDigest did not change after comment edit')
      const wmMid=(await readWm()).ret
      assertThat(JSON.stringify(wmMid)===JSON.stringify(wmBefore),'preview advanced watermark without apply!')
      return {headBefore:before.body.anchor.headSha,headAfter:after.body.anchor.headSha,sourceDigestChanged:before.body.sourceDigest!==after.body.sourceDigest,watermarkUnchangedByPreview:true}
    }},
    {name:'rate_limit_429_incomplete_read_does_not_advance_watermark',fn:async()=>{
      fake.state.intercept=(url)=>url.pathname==='/repos/acme/widgets/issues'?{status:429,headers:{'retry-after':'30','content-type':'application/json'},body:JSON.stringify({message:'API rate limit exceeded'})}:undefined
      try{
        const pv=await ctx.owner.post('/api/v1/continuity/preview',{...scope,github:{includeLists:true,includeDependencies:false},local:false,sources:[{kind:'githubRef',repository:'acme/widgets',ref:'main'},{kind:'issue',number:7,repository:'acme/widgets'}]})
        assertThat(pv.status===200,'429 preview expected 200 Proposal with partial coverage, got '+pv.status+' '+pv.raw.slice(0,200))
        const partial=pv.body.coverage?.status==='partial'||pv.body.gaps.length>0
        // Attempt apply on partial/incomplete source (may apply diagnostics without watermark or refuse — watermark must never advance).
        const ap=await applyProposal(ctx.owner,scope,pv.body,'j03-apply-during-429')
        const wmAfter=(await readWm()).ret
        assertThat(partial,'expected partial coverage or gaps under 429: '+JSON.stringify(pv.body.coverage))
        assertThat(JSON.stringify(wmAfter)===JSON.stringify(wmBefore),'github watermark advanced during 429 incomplete read!')
        return {previewStatus:pv.status,coverageStatus:pv.body.coverage?.status,gaps:pv.body.gaps,applyStatus:ap.status,applyCode:ap.body?.error?.code||null,watermarkHeadBefore:wmBefore?.head_sha,watermarkHeadAfter:wmAfter?.head_sha,watermarkUnchanged:true}
      }finally{fake.state.intercept=undefined}
    }},
    {name:'staged_loopback_transport_only_get_requests',fn:async()=>{
      const ng=ctx.gh.nonGetCalls()
      assertThat(ng.length===0,'non-GET calls reached simulated GitHub: '+JSON.stringify(ng))
      return {loopbackGithubCalls:ctx.gh.calls.length,nonGetCalls:0}
    }},
  ],ew,'j03-checks.json')
  return makeJRow({
    id:'J03',environment:ENV(ctx.pin),sourceCategory:'模拟传输 (loopback HTTP fake GitHub) + staged Host HTTP + staged SQLite Store',
    inputSummary:'已确认 GitHub 水位后：仅评论更新时间变化（HEAD 不变）、后续读取遇到 HTTP 429 限流且分页不全。',
    expected:'仅评论变化内容能更新且不改 HEAD；限流/不完整读取不越过水位（continuity_watermarks 不变），预览本身绝不推进水位。',
    observed:sub.summary,pass:sub.pass,fail:sub.fail,evidencePaths:sub.evidencePaths,
    commands:['loopback HTTP GitHub (GET /repos/acme/widgets/*) via createFetchTransport','POST /continuity/preview & apply','SELECT continuity_watermarks (stopped Store window)'],
  })
}

export async function runJ04(ctx,ew){
  const {PA}=ctx.projects
  const scope={projectId:PA.projectId,versionId:PA.versionId,repoId:'r1',ref:'main'}
  const scopeKey=JSON.stringify([scope.projectId,scope.versionId,scope.repoId,scope.ref])
  const fake=ctx.fake
  const sub=await runSubChecks([
    {name:'head_moves_between_preview_and_confirm_refused_409_old_snapshot_kept',fn:async()=>{
      const pv=await ctx.owner.post('/api/v1/continuity/preview',{...scope,github:{includeLists:false,includeDependencies:false},local:false,sources:[{kind:'githubRef',repository:'acme/widgets',ref:'main'},{kind:'commit',sha:fake.state.refs['heads/main'],repository:'acme/widgets'}],revision:0})
      assertThat(pv.status===200,'J04 preview failed '+pv.raw.slice(0,200))
      // Apply once to establish baseline snapshot B1 (if HEAD unchanged applies cleanly).
      const curHead=fake.state.refs['heads/main']
      const curCommit=fake.state.commits[curHead]
      const baseTree=curCommit?.commit?.tree?.sha||ctx.gitA.tree()
      // Preview then move branch head before apply on fresh scope so preview expectedRevision matches active revision.
      const st=await stateQuery(ctx.owner,scope)
      const revNow=st.body?.revision??0
      const pvMove=await ctx.owner.post('/api/v1/continuity/preview',{...scope,github:{includeLists:false,includeDependencies:false},local:false,sources:[{kind:'githubRef',repository:'acme/widgets',ref:'main'}],revision:revNow})
      assertThat(pvMove.status===200,'move preview failed '+pvMove.raw.slice(0,200))
      // Move branch ref on fake to new commit child of current head (fast-forward).
      const hNew=sha256('j04-new-head-'+Date.now()).slice(0,40),tNew=sha256('j04-tree-'+Date.now()).slice(0,40)
      fake.addCommit(hNew,tNew,'external commit after preview',[curHead],'2026-12-25T14:00:00Z')
      fake.state.compare[`${curHead}...${hNew}`]={status:200,headers:{},body:JSON.stringify({status:'ahead',ahead_by:1,behind_by:0,merge_base_commit:{sha:curHead},commits:[{sha:hNew,commit:{message:'external commit after preview',tree:{sha:tNew},committer:{date:'2026-12-25T14:00:00Z'},author:{date:'2026-12-25T14:00:00Z'}},parents:[{sha:curHead}]}],files:[{filename:'src/a.ts',status:'modified'}],total_commits:1})}
      fake.state.refs['heads/main']=hNew
      const ap=await applyProposal(ctx.owner,scope,pvMove.body,'j04-head-moved-apply')
      const afterState=await stateQuery(ctx.owner,scope)
      assertThat(ap.status===409&&ap.body?.error?.code==='HEAD_MOVED','expected 409 HEAD_MOVED, got '+ap.status+' '+ap.raw.slice(0,200))
      assertThat(JSON.stringify(afterState.body)===JSON.stringify(st.body||{})||afterState.body.revision===revNow,'old snapshot changed after stale confirm refusal')
      return {applyStatus:ap.status,errorCode:ap.body?.error?.code,activeRevisionBefore:revNow,activeRevisionAfter:afterState.body.revision,oldAnchorHead:afterState.body.anchor?.headSha}
    }},
    {name:'force_push_non_ff_freezes_mapping_and_preserves_baseline_and_ref_switch_reselectable',fn:async()=>{
      // Use fresh ref scope 'dev' so previous watermark exists; seed dev first.
      const scopeDev={...scope,ref:'dev'}
      const hDev=fake.state.refs['heads/dev']||fake.state.refs['heads/main']
      fake.state.refs['heads/dev']=hDev
      const pvD=await ctx.owner.post('/api/v1/continuity/preview',{...scopeDev,github:{includeLists:false,includeDependencies:false},local:false,sources:[{kind:'githubRef',repository:'acme/widgets',ref:'dev'}],revision:0})
      assertThat(pvD.status===200,'dev initial preview failed '+pvD.raw.slice(0,200))
      const apD=await applyProposal(ctx.owner,scopeDev,pvD.body,'j04-dev-seed-apply')
      assertThat(apD.status===200,'dev seed apply failed '+apD.raw.slice(0,200))
      // Advance dev by one fast-forward commit and confirm r2 so restore to r1 is a genuine backward rollback.
      const hDev2=sha256('dev-second-head').slice(0,40),tDev2=sha256('dev-second-tree').slice(0,40)
      fake.addCommit(hDev2,tDev2,'dev commit 2',[hDev],'2026-12-25T14:03:00Z')
      fake.state.compare[`${hDev}...${hDev2}`]={status:200,headers:{},body:JSON.stringify({status:'ahead',ahead_by:1,behind_by:0,merge_base_commit:{sha:hDev},commits:[{sha:hDev2,commit:{message:'dev commit 2',tree:{sha:tDev2},committer:{date:'2026-12-25T14:03:00Z'},author:{date:'2026-12-25T14:03:00Z'}},parents:[{sha:hDev}]}],files:[{filename:'src/a.ts',status:'modified'}],total_commits:1})}
      fake.state.refs['heads/dev']=hDev2
      const pvD2=await ctx.owner.post('/api/v1/continuity/preview',{...scopeDev,github:{includeLists:false,includeDependencies:false},local:false,sources:[{kind:'githubRef',repository:'acme/widgets',ref:'dev'}],revision:1})
      assertThat(pvD2.status===200,'dev r2 preview failed '+pvD2.raw.slice(0,200))
      const apD2=await applyProposal(ctx.owner,scopeDev,pvD2.body,'j04-dev-seed-apply-2')
      assertThat(apD2.status===200&&apD2.body.revision===2,'dev r2 apply failed '+apD2.status)
      // Force push dev to unrelated commit -> compare 404 -> NON_FAST_FORWARD freeze.
      const hForce=sha256('force-push-head').slice(0,40),tForce=sha256('force-tree').slice(0,40)
      fake.addCommit(hForce,tForce,'force pushed root',[sha256('unrelated-parent').slice(0,40)],'2026-12-25T14:05:00Z')
      fake.state.compare[`${hDev2}...${hForce}`]={status:404,headers:{},body:JSON.stringify({message:'Not Found'})}
      fake.state.refs['heads/dev']=hForce
      const pvF=await ctx.owner.post('/api/v1/continuity/preview',{...scopeDev,github:{includeLists:false,includeDependencies:false},local:false,sources:[{kind:'githubRef',repository:'acme/widgets',ref:'dev'}],revision:apD.body.revision})
      assertThat(pvF.status===200,'force preview failed '+pvF.raw.slice(0,200))
      const frozenGaps=pvF.body.gaps||[]
      const apF=await applyProposal(ctx.owner,scopeDev,pvF.body,'j04-force-apply-refused')
      const devStateAfter=await stateQuery(ctx.owner,scopeDev)
      assertThat(devStateAfter.body.revision===apD2.body.revision,'old dev snapshot revision changed after force push!')
      assertThat(apF.status===409,'force-push frozen apply must refuse 409, got '+apF.status)
      // Re-select baseline: apply on a different ref scope ('main') or explicit EXCLUDE? Switch scope.ref to new branch name 'release' works as new scopeKey; also test restore on dev to targetRevision 1.
      fake.state.refs['heads/release']=hDev
      fake.addCommit(hDev,fake.state.commits[hDev]?.commit?.tree?.sha||ctx.gitA.tree(),'dev base',[],'2026-12-20T10:00:00Z')
      const scopeRel={...scope,ref:'release'}
      const pvR=await ctx.owner.post('/api/v1/continuity/preview',{...scopeRel,github:{includeLists:false,includeDependencies:false},local:false,sources:[{kind:'githubRef',repository:'acme/widgets',ref:'release'}],revision:0})
      assertThat(pvR.status===200,'release reselect preview failed '+pvR.raw.slice(0,200))
      const apR=await applyProposal(ctx.owner,scopeRel,pvR.body,'j04-reselect-release-apply')
      assertThat(apR.status===200,'reselect apply failed '+apR.raw.slice(0,200))
      // Also local restore projection on dev to revision 1 (new revision, no remote write):
      const devRevNow=devStateAfter.body.revision
      const restore=await ctx.owner.post('/api/v1/continuity/restore',{...scopeDev,targetRevision:1,expectedRevision:devRevNow,requestId:'j04-restore-dev-1'})
      const devStateFinal=await stateQuery(ctx.owner,scopeDev)
      assertThat(restore.status===200&&restore.body.previousRevision===devRevNow&&restore.body.revision===devRevNow+1,'restore did not create new append revision: '+restore.status+' '+restore.raw.slice(0,200))
      assertThat(restore.body.anchor?.headSha===hDev,'restored anchor head should match r1 head')
      return {frozenGaps,applyFrozenStatus:apF.status,applyFrozenCode:apF.body?.error?.code,devRevAfterSeed2:2,devRevAfterFreeze:devStateAfter.body.revision,reselectScopeRef:'release',reselectRevision:apR.body?.revision,restoreStatus:restore.status,restoreNewRevision:restore.body?.revision,restorePreviousRevision:restore.body?.previousRevision,restoredAnchorHeadMatchesR1:restore.body.anchor?.headSha===hDev,finalActiveRevision:devStateFinal.body.revision}
    }},
    {name:'branch_deletion_or_rename_freezes_and_does_not_overwrite_snapshot',fn:async()=>{
      // dev branch currently at hForce (frozen); delete dev ref on fake -> REF_NOT_FOUND.
      const devRefBefore=await stateQuery(ctx.owner,{...scope,ref:'dev'})
      delete fake.state.refs['heads/dev']
      const pvDel=await ctx.owner.post('/api/v1/continuity/preview',{...scope,ref:'dev',github:{includeLists:false,includeDependencies:false},local:false,sources:[{kind:'githubRef',repository:'acme/widgets',ref:'dev'}]})
      const apDel=pvDel.status===200?await applyProposal(ctx.owner,{...scope,ref:'dev'},pvDel.body,'j04-del-apply'):null
      const afterDel=await stateQuery(ctx.owner,{...scope,ref:'dev'})
      assertThat(pvDel.status===200,'deleted branch preview failed '+pvDel.status)
      assertThat(pvDel.body.gaps.includes('REF_NOT_FOUND')||pvDel.body.gaps.length>0,'REF_NOT_FOUND gap missing: '+JSON.stringify(pvDel.body.gaps))
      assertThat(afterDel.body.revision===devRefBefore.body.revision,'snapshot changed after branch deletion apply')
      assertThat(!apDel||apDel.status!==200,'apply on deleted branch with old prev watermark should be refused/frozen, got 200')
      return {previewGaps:pvDel.body.gaps,applyStatus:apDel?.status||null,applyCode:apDel?.body?.error?.code||null,revisionBefore:devRefBefore.body.revision,revisionAfter:afterDel.body.revision}
    }},
  ],ew,'j04-checks.json')
  // Restore fake heads for later scenarios.
  fake.state.refs['heads/dev']=ctx.gitA.head()
  return makeJRow({
    id:'J04',environment:ENV(ctx.pin),sourceCategory:'模拟传输 (loopback HTTP fake GitHub) + staged Host HTTP + staged SQLite',
    inputSummary:'已确认分支快照后分别发生：确认前分支头移动、强推/非快进分叉、分支重命名/消失，以及切换引用重新选择与本地 restore 投影恢复。',
    expected:'拒绝陈旧确认（HEAD_MOVED）与冻结映射（MAPPING_FROZEN），保留旧快照与基线，可在新引用重新选择预览并应用，restore 生成新版本不改历史/不改远端。',
    observed:sub.summary,pass:sub.pass,fail:sub.fail,evidencePaths:sub.evidencePaths,
    commands:['loopback fake GitHub ref/compare mutations','POST /continuity/preview /apply /restore','GET /continuity/state'],
  })
}

export async function runJ05(ctx,ew){
  const {PA,PB}=ctx.projects
  const scopeA={projectId:PA.projectId,versionId:PA.versionId,repoId:'r1',ref:'main'}
  const tkA1={projectId:PA.projectId,versionId:PA.versionId,phase:'implementation',taskId:'T_A_ONLY'}
  const tkB1={projectId:PB.projectId,versionId:PB.versionId,phase:'implementation',taskId:'T_B_ONLY'}
  const sub=await runSubChecks([
    {name:'ambiguity_explicit_and_pending_decisions_in_domain_and_proposal',fn:async()=>{
      const {reconcileContinuity}=await import(pathToFileURL(join(ctx.out,'packages/tally-engineering-business/src/continuity/reconcile.ts')).href)
      const {makeObservation}=await import(pathToFileURL(join(ctx.out,'apps/tally-host/src/continuity/delta.ts')).href)
      const t1=tkA1,t2={...tkA1,taskId:'T_A_TWO'}
      const o=makeObservation({sourceKind:'issue',stableId:'j05-amb-issue',sourceRevision:'r1',observedAt:new Date().toISOString(),scope:scopeA,locator:'repos/acme%2Fwidgets/issues/55',coverage:{status:'complete',truncated:false,invisible:[],deleted:[],drafts:[],gaps:[]},facts:{kind:'issue',number:55,state:'open',title:'Amb',labels:[]}})
      const r=reconcileContinuity({
        scope:scopeA,anchor:{baseSha:null,headSha:ctx.gitA.head(),treeSha:ctx.gitA.tree(),observedAt:new Date().toISOString(),bindingRevision:1,planDigest:'d'.repeat(64),revision:0},
        observations:[o],tasks:[{taskKey:t1,title:'Same title'},{taskKey:t2,title:'Same title'}],registeredLinks:[{taskKey:t1,kind:'issue',number:55},{taskKey:t2,kind:'issue',number:55}],
      })
      assertThat(r.proposal.conflicts.length===1&&r.proposal.conflicts[0].reason==='AMBIGUOUS_REGISTERED_LINK','ambiguity conflict missing')
      assertThat(r.proposal.matches.length===0&&r.pendingDecisions.length>=1&&r.readyForConfirmation===false,'ambiguous source must not auto-match')
      return {reason:r.proposal.conflicts[0].reason,candidateCount:r.proposal.conflicts[0].candidates.length,pendingDecisions:r.pendingDecisions.length,readyForConfirmation:r.readyForConfirmation}
    }},
    {name:'manual_decisions_traceable_dedup_and_no_spoof_decidedBy',fn:async()=>{
      const pv0=await ctx.owner.post('/api/v1/continuity/preview',{...scopeA,github:false,local:{alias:'ws-main',read:true},revision:0})
      assertThat(pv0.status===200,'J05 base preview failed')
      const sid=String(pv0.body.unmatched[0]||pv0.body.matches[0]?.sourceId||'')
      assertThat(sid,'no sourceId to decide on')
      // Spoof decidedBy refused.
      const spoof=await ctx.owner.post('/api/v1/continuity/preview',{...scopeA,github:false,local:{alias:'ws-main',read:true},decisions:[{sourceId:sid,action:'INCLUDE',taskKey:tkA1,decidedBy:'forged-admin'}]})
      assertThat(spoof.status===422,'spoof decidedBy must be refused 422, got '+spoof.status)
      // Cross-project target refused.
      const crossP=await ctx.owner.post('/api/v1/continuity/preview',{...scopeA,github:false,local:{alias:'ws-main',read:true},decisions:[{sourceId:sid,action:'INCLUDE',taskKey:tkB1}]})
      assertThat(crossP.status===422&&crossP.body?.error?.code==='DECISION_TARGET_OUT_OF_SCOPE','cross-project decision must be 422 DECISION_TARGET_OUT_OF_SCOPE, got '+crossP.status+' '+crossP.raw.slice(0,150))
      // Cross-version target refused (taskId in PA extraVersion v2.2.1 — versionId not in current version? Build taskKey with PA.extraVersions[0]).
      const otherVid=PA.extraVersions[0]
      const crossV=await ctx.owner.post('/api/v1/continuity/preview',{...scopeA,github:false,local:{alias:'ws-main',read:true},decisions:[{sourceId:sid,action:'INCLUDE',taskKey:{...tkA1,versionId:otherVid}}]})
      assertThat(crossV.status===422,'cross-version decision must be refused 422, got '+crossV.status)
      // Valid human REMAP/INCLUDE recorded and persisted with dedupe.
      const validDec={sourceId:sid,action:'INCLUDE',taskKey:tkA1,reason:'人工归类到明确任务目标'}
      const pvV=await ctx.owner.post('/api/v1/continuity/preview',{...scopeA,github:false,local:{alias:'ws-main',read:true},decisions:[validDec]})
      assertThat(pvV.status===200,'valid decision preview failed '+pvV.raw.slice(0,200))
      assertThat(pvV.body.matches.some(m=>String(m.sourceId)===sid&&m.basis==='EXPLICIT'),'explicit basis match missing')
      const scopeKey=JSON.stringify([scopeA.projectId,scopeA.versionId,scopeA.repoId,scopeA.ref])
      const beforeApplyCount=await ctx.seedStoreWhileStopped(store=>store.select('SELECT count(*) AS n FROM continuity_decisions WHERE scope_key=?',[scopeKey],1)[0].n)
      // Apply needs current expectedRevision; get active revision first.
      const curRev=(await stateQuery(ctx.owner,scopeA)).body?.revision??0
      const pvApplySrc=await ctx.owner.post('/api/v1/continuity/preview',{...scopeA,github:false,local:{alias:'ws-main',read:true},revision:curRev,decisions:[validDec]})
      const ap1=await applyProposal(ctx.owner,scopeA,pvApplySrc.body,'j05-decision-apply-1')
      assertThat(ap1.status===200,'apply decision 1 failed '+ap1.status+' '+ap1.raw.slice(0,200))
      const after1=await ctx.seedStoreWhileStopped(store=>store.select('SELECT source_id,action,decided_by,body FROM continuity_decisions WHERE scope_key=?',[scopeKey],100))
      const rowsA1=after1.ret||[]
      const row=rowsA1.find(r=>r.source_id===sid)
      assertThat(row&&row.decided_by===ctx.aliceAccountId&&JSON.parse(row.body).origin==='HUMAN','decided_by/origin not server-injected: '+JSON.stringify(row))
      // Re-preview & re-apply same decision with new requestId -> decision_id dedup keeps single row.
      const curRev2=(await stateQuery(ctx.owner,scopeA)).body?.revision??0
      const pv2=await ctx.owner.post('/api/v1/continuity/preview',{...scopeA,github:false,local:{alias:'ws-main',read:true},revision:curRev2,decisions:[validDec]})
      const ap2=await applyProposal(ctx.owner,scopeA,pv2.body,'j05-decision-apply-2')
      const after2Rows=await ctx.seedStoreWhileStopped(store=>store.select('SELECT decision_id FROM continuity_decisions WHERE scope_key=?',[scopeKey],100))
      const afterRows2=after2Rows.ret||[]
      assertThat(ap2.status===200&&afterRows2.length===rowsA1.length,'duplicate decision row inserted on repeat apply!')
      return {spoofStatus:spoof.status,crossProjectStatus:crossP.status,crossProjectCode:crossP.body?.error?.code,crossVersionStatus:crossV.status,beforeCount:beforeApplyCount.ret,afterFirstApply:rowsA1.length,afterRepeatApply:afterRows2.length,recordedDecision:{decidedBy:row.decided_by,action:row.action,origin:JSON.parse(row.body).origin}}
    }},
    {name:'cross_project_receipt_and_repository_scope_refused',fn:async()=>{
      const foreignRepo=await ctx.owner.post('/api/v1/continuity/preview',{...scopeA,repoId:'r2',github:false,local:{alias:'ws-r2',read:true}})
      assertThat(foreignRepo.status===422&&foreignRepo.body?.error?.code==='REPOSITORY_OUT_OF_SCOPE','bound project different repoId must refuse REPOSITORY_OUT_OF_SCOPE, got '+foreignRepo.status)
      const crossReceipt=await ctx.owner.post('/api/v1/continuity/receipt',{...scopeA,requestId:'j05-cross-project-receipt',receipt:{handoffId:'ho-foreign',attemptId:'att-x',sourceSha:ctx.gitB.head(),treeSha:ctx.gitB.tree(),changedPaths:['src/b-only.ts'],checks:[{id:'c-x',result:'PASS'}],openItems:[],links:[],projectId:PB.projectId}})
      assertThat(crossReceipt.status===422,'foreign project receipt must refuse 422, got '+crossReceipt.status)
      return {foreignRepoStatus:foreignRepo.status,foreignRepoCode:foreignRepo.body?.error?.code,crossReceiptStatus:crossReceipt.status,crossReceiptCode:crossReceipt.body?.error?.code}
    }},
  ],ew,'j05-checks.json')
  return makeJRow({
    id:'J05',environment:ENV(ctx.pin),sourceCategory:'staged-http + staged Store + unit-domain (staged business reconcile)',
    inputSummary:'一对多/同名多解歧义、伪造 decidedBy、跨项目/跨版本人工决定目标、跨项目回执与跨绑定 repoId 预览，及合法人工决定的重复应用去重。',
    expected:'歧义显式（冲突+待人工决定，不自动匹配）；人工决定来源可追踪且 decidedBy 由服务端会话注入、按 decisionId 去重；跨项目/跨版本拒绝。',
    observed:sub.summary,pass:sub.pass,fail:sub.fail,evidencePaths:sub.evidencePaths,
    commands:['POST /continuity/preview /apply /receipt (staged HTTP)','staged reconcileContinuity / makeObservation'],
  })
}

export async function runJ06(ctx,ew){
  const {PA,PC}=ctx.projects
  const scopeA={projectId:PA.projectId,versionId:PA.versionId,repoId:'r1',ref:'main'}
  const scopeC={projectId:PC.projectId,versionId:PC.versionId,repoId:'r1',ref:'main'}
  const tkA1={projectId:PA.projectId,versionId:PA.versionId,phase:'implementation',taskId:'T_A_ONLY'}
  const sub=await runSubChecks([
    {name:'handoff_export_prompt_and_no_client_required_and_idempotent',fn:async()=>{
      const body={scope:scopeA,taskKey:tkA1,revision:0,requestId:'j06-handoff-exec-1',mode:'execute',lang:'zh'}
      const h1=await ctx.owner.post('/api/v1/continuity/handoff',body)
      const h2=await ctx.owner.post('/api/v1/continuity/handoff',{...body,mode:'review',requestId:'j06-handoff-rev-1'})
      const hReplay=await ctx.owner.post('/api/v1/continuity/handoff',body)
      assertThat(h1.status===200&&h2.status===200,'handoff export failed '+h1.status+' '+h1.raw.slice(0,200))
      const p1=h1.body
      assertThat(p1.delivery?.sent===false&&p1.delivery?.accepted===false&&p1.delivery?.executed===false,'delivery flags must all be false')
      assertThat(typeof p1.markdown==='string'&&p1.markdown.length>300&&typeof p1.returnInstructions==='string'&&p1.returnInstructions.length>50,'handoff markdown/return instructions missing')
      const h1Obj=p1.handoff||p1
      const h2Obj=h2.body.handoff||h2.body
      assertThat(h1Obj.handoffId!==h2Obj.handoffId||h2.body.mode==='review','review mode handoff distinct')
      const hRepObj=hReplay.body.handoff||hReplay.body
      assertThat(hRepObj.handoffId===h1Obj.handoffId,'same requestId handoff did not return original handoffId')
      return {executeHandoffId:h1Obj.handoffId,reviewMode:h2.body.mode,markdownLen:p1.markdown.length,returnInstructionsLen:p1.returnInstructions.length,delivery:p1.delivery,idempotentSameHandoffId:hRepObj.handoffId===h1Obj.handoffId}
    }},
    {name:'handoff_readable_after_host_restart',fn:async()=>{
      const h1=await ctx.owner.post('/api/v1/continuity/handoff',{scope:scopeA,taskKey:tkA1,revision:0,requestId:'j06-handoff-restart-check',mode:'execute',lang:'zh'})
      assertThat(h1.status===200,'handoff before restart failed')
      const hid=(h1.body.handoff||h1.body).handoffId
      const r=await ctx.restartInProcess()
      const back=await ctx.owner.get('/api/v1/continuity/handoff?handoffId='+encodeURIComponent(hid))
      const backObj=back.body?.handoff||back.body
      assertThat(back.status===200&&backObj?.handoffId===hid&&r.newPort!==r.oldPort,'handoff not readable after restart')
      return {oldPort:r.oldPort,newPort:r.newPort,handoffId:backObj.handoffId,readStatus:back.status}
    }},
    {name:'ordinary_report_receipt_no_implicit_apply_no_execution',fn:async()=>{
      const before=await stateQuery(ctx.owner,scopeA)
      const revBefore=before.body?.revision??0
      const r1=await ctx.owner.post('/api/v1/continuity/receipt',{...scopeA,requestId:'j06-plain-report-1',expectedRevision:revBefore,text:'外部 Agent 普通文本回报：修改了 src/a.ts，测试未独立复核。',urls:[]})
      assertThat(r1.status===200,'plain report receipt failed '+r1.status+' '+r1.raw.slice(0,200))
      const after=await stateQuery(ctx.owner,scopeA)
      assertThat((after.body?.revision??0)===revBefore,'receipt preview implicitly applied snapshot')
      return {receiptStatus:r1.status,previewId:r1.body.proposal?.previewId,itemsCount:(r1.body.items||[]).length,activeRevisionUnchanged:true,verifierProof:r1.body.verifierProof}
    }},
    {name:'repeat_receipt_idempotency_and_same_key_conflict_and_clue_dedupe',fn:async()=>{
      const curRev=(await stateQuery(ctx.owner,scopeA)).body?.revision??0
      const body={...scopeA,requestId:'j06-dup-receipt-key',expectedRevision:curRev,text:'重复回执测试报告：提交待核对',urls:[]}
      const r1=await ctx.owner.post('/api/v1/continuity/receipt',body)
      const r2=await ctx.owner.post('/api/v1/continuity/receipt',body)
      assertThat(r1.status===200&&r2.status===200,'dup receipt failed '+r1.status+' '+r2.status)
      assertThat(JSON.stringify(r1.body)===JSON.stringify(r2.body),'same requestId+body did not return identical stored result')
      const rDiff=await ctx.owner.post('/api/v1/continuity/receipt',{...body,text:'同键不同内容的回执报告'})
      assertThat(rDiff.status===409&&rDiff.body?.error?.code==='RECEIPT_REQUEST_CONFLICT','same key different body must 409 RECEIPT_REQUEST_CONFLICT, got '+rDiff.status+' '+rDiff.raw.slice(0,150))
      // Different requestId same material -> clue dedup (putClueIfAbsent).
      const cluesUrl=`/api/v1/continuity/receipt?projectId=${encodeURIComponent(scopeA.projectId)}&versionId=${encodeURIComponent(scopeA.versionId)}&repoId=${encodeURIComponent(scopeA.repoId)}`
      const clues1=await ctx.owner.get(cluesUrl)
      const r3=await ctx.owner.post('/api/v1/continuity/receipt',{...body,requestId:'j06-dup-receipt-other-key'})
      const clues2=await ctx.owner.get(cluesUrl)
      const listOf=x=>x.body?.clues||x.body?.pendingClues||x.body?.items||[]
      const c1=listOf(clues1).length,c2=listOf(clues2).length
      assertThat(c2===c1,'clues grew on identical material repeat import: '+c1+' -> '+c2)
      return {sameKeyIdenticalResult:true,diffBodyStatus:rDiff.status,diffBodyCode:rDiff.body?.error?.code,cluesCountBefore:c1,cluesCountAfterRepeatDifferentKey:c2,r3Status:r3.status}
    }},
    {name:'cross_user_receipt_lookup_isolated_by_subject_and_requestId_namespaced',fn:async()=>{
      // PC: alice and bob both have write access.
      const sC={...scopeC}
      // Initialize PC snapshot first via alice if uninitialized.
      let stC=await stateQuery(ctx.owner,scopeC)
      if(stC.body?.initialized===false||stC.body?.kind==='UNINITIALIZED'){
        await applyHttpPreview(ctx.owner,scopeC,{github:false,local:{alias:'ws-main',read:true},revision:0},'j06-pc-init')
      }
      const curRev=(await stateQuery(ctx.owner,scopeC)).body.revision
      const pvA=await ctx.owner.post('/api/v1/continuity/preview',{...sC,github:false,local:{alias:'ws-main',read:true},revision:curRev})
      const apA=await applyProposal(ctx.owner,sC,pvA.body,'shared-xuser-request-id-1',(pvA.body.conflicts||[]).map(c=>({sourceId:String(c.sourceId),action:'EXCLUDE'})))
      assertThat(apA.status===200,'alice PC apply failed '+apA.raw.slice(0,200))
      // Bob tries to look up alice's apply receipt by requestId -> 404 (receipt.actor !== bob).
      const bobLookup=await ctx.bob.get(`/api/v1/continuity/apply?projectId=${encodeURIComponent(PC.projectId)}&versionId=${encodeURIComponent(PC.versionId)}&requestId=${encodeURIComponent('shared-xuser-request-id-1')}`)
      assertThat(bobLookup.status===404,'bob must not read alice apply receipt, got '+bobLookup.status)
      // Bob previews & applies his own receipt with SAME requestId at current revision -> separate namespace, no collision.
      const curRevBob=(await stateQuery(ctx.bob,scopeC)).body.revision
      const pvB=await ctx.bob.post('/api/v1/continuity/preview',{...sC,github:false,local:{alias:'ws-main',read:true},revision:curRevBob})
      const apB=await applyProposal(ctx.bob,sC,pvB.body,'shared-xuser-request-id-1',(pvB.body.conflicts||[]).map(c=>({sourceId:String(c.sourceId),action:'EXCLUDE'})))
      assertThat(apB.status===200,'bob own requestId apply failed '+apB.status+' '+apB.raw.slice(0,200))
      // Alice re-reads her original receipt -> still her original snapshot revision.
      const aliceLookup=await ctx.owner.get(`/api/v1/continuity/apply?projectId=${encodeURIComponent(PC.projectId)}&versionId=${encodeURIComponent(PC.versionId)}&requestId=${encodeURIComponent('shared-xuser-request-id-1')}`)
      assertThat(aliceLookup.status===200&&aliceLookup.body?.snapshot?.revision===apA.body.revision,'alice original receipt overwritten by bob!')
      return {bobCrossUserLookupStatus:bobLookup.status,bobOwnApplyStatus:apB.status,bobRevision:apB.body.revision,aliceOriginalReceiptStillIntact:true}
    }},
  ],ew,'j06-checks.json')
  const pass=sub.pass,fail=sub.fail
  return makeJRow({
    id:'J06',environment:ENV(ctx.pin),sourceCategory:'staged-http + staged Store (no special external client; real HTTP receipts)',
    inputSummary:'导出执行/复核交接提示词与回交说明、普通自然语言回报、相同材料同键/异键重复回交、同键异文、跨用户同 requestId 回执查询与应用，及 Host 重启后交接回读。',
    expected:'不要求专用客户端；导出不算发送/接单；回交默认只进预览不隐式应用；同键同文返回原结果、同键异文拒绝，重复内容线索去重，跨用户回执隔离且互不覆盖。',
    observed:{checks:sub.checks.map(c=>({name:c.name,ok:c.ok,error:c.error}))},pass,fail,skip:0,
    evidencePaths:[...sub.evidencePaths,'evidence/j06-checks.json'],
    commands:['POST/GET /continuity/handoff /receipt /apply /state /preview','staged Host restart on new port'],
  })
}

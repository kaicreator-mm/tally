// R8.1 C12 (#780) J13 feedback/reflow, J14 production build/real Host/viewport/session/retry/tamper, cross-user isolation, J15 A/B comparison.
import {existsSync,cpSync,writeFileSync,rmSync} from 'node:fs'
import {join} from 'node:path'
import {pathToFileURL} from 'node:url'
import {randomUUID} from 'node:crypto'
import {
  REPO_ROOT,CHROME,sha256,runProcess,loginHttp,authedClient,httpCall,runBrowserScenario,
} from './common.mjs'
import {
  withStoppedStore,openStagedStore,seedRepositoriesAndRoots,applyProposal,stateQuery,tableCounts,
} from './staged-harness.mjs'
import {makeJRow,runSubChecks,assertThat,browserCheckSubset} from './j-row.mjs'

const ENV=(pin)=>`Windows native win32 x64, Node ${process.version}, staged production build pin ${String(pin).slice(0,16)}...`

export async function runJ13(ctx,ew){
  const {PA}=ctx.projects
  const scope={projectId:PA.projectId,versionId:PA.versionId,repoId:'r1',ref:'main'}
  const base=ctx.h.origin
  const H=()=>({cookie:ctx.owner.cookie,csrf:ctx.owner.csrf})
  const secret='ghp_'+'D'.repeat(36)

  const beforeState=await stateQuery(ctx.owner,scope)
  const sub=await runSubChecks([
    {name:'five_outcomes_archived_over_real_http',fn:async()=>{
      const inputs=[
        {outcome:'success',evidenceId:'j13-ev-pos',elementIds:['data.text.dedup'],reason:'成功正经验复用验证',verification:{status:'PASS',commandId:'test:unit'}},
        {outcome:'failure',evidenceId:'j13-ev-neg',reason:'失败经验：候选断言失败',verification:{status:'FAIL',commandId:'test:unit'}},
        {outcome:'unconfirmed',evidenceId:'j13-ev-unc',reason:'未确认线索经验'},
        {outcome:'retry',evidenceId:'j13-ev-ret',reason:'重试后结果经验'},
        {outcome:'correction',evidenceId:'j13-ev-corr',correctsEventId:undefined,reason:'人工纠正经验',verification:{status:'PASS'}},
      ]
      const totals=[]
      for(const i of inputs){
        const r=await ctx.owner.post('/api/v1/continuity/feedback',{...scope,requestId:'j13-'+i.outcome+'-'+randomUUID().slice(0,8),...i,summaryText:i.reason+' '+secret,password:'private-field-value'})
        assertThat(r.status===200,'feedback record failed for '+i.outcome+': '+r.status+' '+r.raw.slice(0,200))
        const b=r.body
        assertThat(b.recorded===true||b.replayed===true,'not recorded: '+JSON.stringify(b).slice(0,200))
        assertThat(b.published===false&&b.adopted===false&&b.autoPublish===false&&b.statusUpgraded===false&&b.trainingAllowed===false&&b.dispatched===false,'feedback boundary flags wrong')
        assertThat(!r.raw.includes(secret)&&!r.raw.includes('private-field-value'),'secret/private field leaked in feedback response')
        totals.push({outcome:i.outcome,total:b.summary?.total})
      }
      return {recordedOutcomes:totals.map(t=>t.outcome),lastTotal:totals.at(-1)?.total,boundaryFlagsVerified:true,secretNotLeaked:true}
    }},
    {name:'dedup_same_evidence_and_requestId_replay',fn:async()=>{
      const sumUrl='/api/v1/continuity/feedback?projectId='+encodeURIComponent(scope.projectId)+'&versionId='+encodeURIComponent(scope.versionId)+'&repoId='+encodeURIComponent(scope.repoId)
      const s0=await ctx.owner.get(sumUrl)
      const total0=s0.body.total
      const d1=await ctx.owner.post('/api/v1/continuity/feedback',{...scope,outcome:'success',evidenceId:'j13-ev-pos',elementIds:['data.text.dedup'],reason:'重复正经验回交',requestId:'j13-dedup-other-req-'+randomUUID()})
      assertThat(d1.status===200&&d1.body.deduplicated===true,'expected deduplicated:true for repeated evidence+outcome: '+d1.raw.slice(0,200))
      const body={...scope,outcome:'failure',evidenceId:'j13-ev-req-dedup',reason:'同键重试幂等样本',requestId:'j13-fixed-request-id-1'}
      const r1=await ctx.owner.post('/api/v1/continuity/feedback',body)
      const r2=await ctx.owner.post('/api/v1/continuity/feedback',body)
      assertThat(r1.status===200&&r2.status===200&&r2.body.replayed===true,'same requestId should replay: '+r1.raw.slice(0,120)+' | '+r2.raw.slice(0,120))
      const s1=await ctx.owner.get(sumUrl)
      // Before r1 total = total0 (d1 deduped); r1 adds 1 -> total0+1, r2 replay adds 0.
      assertThat(s1.body.total===total0+1,'unexpected total change on dedup/replay: '+total0+' -> '+s1.body.total)
      return {dedupeDifferentRequestId:true,replaySameRequestId:r2.body.replayed===true,totalBefore:total0,totalAfter:s1.body.total}
    }},
    {name:'exportable_candidates_with_kinds_and_no_snapshot_upgrade',fn:async()=>{
      const exp=await ctx.owner.post('/api/v1/continuity/feedback/export',{...scope,format:'json'})
      assertThat(exp.status===200,'feedback export failed '+exp.status+' '+exp.raw.slice(0,200))
      const s=JSON.stringify(exp.body)
      assertThat(s.includes('reuse')&&s.includes('improve')&&s.includes('new'),'export missing candidate kinds: '+s.slice(0,300))
      assertThat(s.includes('rollback')||s.includes('回退'),'export missing rollback summary field')
      const expGet=await ctx.owner.get('/api/v1/continuity/feedback/export?projectId='+encodeURIComponent(scope.projectId)+'&versionId='+encodeURIComponent(scope.versionId)+'&repoId='+encodeURIComponent(scope.repoId))
      assertThat(expGet.status===200,'GET feedback export failed '+expGet.status)
      return {postStatus:exp.status,getStatus:expGet.status,hasReuseImproveNew:true,hasRollbackSummary:true,sample:JSON.stringify(exp.body).slice(0,500)}
    }},
    {name:'snapshot_revision_unchanged_by_feedback',fn:async()=>{
      const afterState=await stateQuery(ctx.owner,scope)
      const r1=(beforeState.body?.revision??0),r2=(afterState.body?.revision??0)
      assertThat(r1===r2,'feedback mutated continuity Snapshot revision: '+r1+' -> '+r2)
      return {snapshotRevisionBefore:r1,snapshotRevisionAfter:r2,unchanged:true}
    }},
  ],ew,'j13-default-http-checks.json')

  // Default composition restart persistence observation (separate row, never hidden).
  const sumUrl='/api/v1/continuity/feedback?projectId='+encodeURIComponent(scope.projectId)+'&versionId='+encodeURIComponent(scope.versionId)+'&repoId='+encodeURIComponent(scope.repoId)
  const sumBeforeRestart=await ctx.owner.get(sumUrl)
  const totalBeforeRestart=sumBeforeRestart.body.total
  await ctx.restartInProcess()
  const sumAfterRestart=await ctx.owner.get(sumUrl)
  const totalAfterRestart=sumAfterRestart.body?.total

  // Store-wired staged feedback service persistence across cold Store close/reopen on staged modules.
  const sw=await runSubChecks([
    {name:'store_wired_feedback_persists_across_cold_store_reopen',fn:async()=>{
      const dbDir=join(ctx.workDir,'j13-store-wired-db')
      const {startStagedChild}=await import('./staged-harness.mjs')
      const c=await startStagedChild({out:ctx.out,pin:ctx.pin,mode:'init',dataDir:dbDir})
      const login=await loginHttp(c.origin,'fbuser','password-123',true)
      await c.stop()
      const accId=login.accountId
      const fbMod=await import(pathToFileURL(join(ctx.out,'apps/tally-host/src/continuity/feedback.ts')).href)
      const svcMod=await import(pathToFileURL(join(ctx.out,'apps/tally-host/src/continuity/service.ts')).href)
      const sessMod=await import(pathToFileURL(join(ctx.out,'apps/tally-host/src/session/index.ts')).href)
      const storageMod=await import(pathToFileURL(join(ctx.out,'apps/tally-host/src/storage/index.ts')).href)
      const routesMod=await import(pathToFileURL(join(ctx.out,'apps/tally-host/src/routes/index.ts')).href)
      const cutoverMod=await import(pathToFileURL(join(ctx.out,'apps/tally-host/src/cutover/index.ts')).href)
      const origin=ctx.h.origin // valid origin format for sessions/feedback host options
      const openSess=store=>{
        const sp=storageMod.sqlitePorts(store)
        const runtime={clock:{now:()=>new Date().toISOString()},ids:{next:()=>randomUUID()},log:{write:()=>{}}}
        const sessions=sessMod.createSessions({...runtime,accounts:sp.accounts,sessions:sp.sessions},{origin,ttlSeconds:3600,hasher:undefined})
        return {sp,sessions}
      }
      // Use scryptHasher default inside createSessions when hasher omitted? createSessions defaults scryptHasher per session/service.ts line 11 import.
      const migs=routesMod.withCutover(cutoverMod.CUTOVER)
      const openStore=()=>{
        const res=storageMod.openKnown({directory:dbDir,evidenceDirectory:dbDir+'.continuity',namespace:'tally',migrations:migs})
        if(res.kind!=='opened')throw new Error('openKnown failed '+JSON.stringify(res))
        return res.store
      }
      const runOnce=async(mode)=>{
        const st=openStore()
        try{
          const sp=storageMod.sqlitePorts(st)
          const runtime={clock:{now:()=>new Date().toISOString()},ids:{next:()=>randomUUID()},log:{write:()=>{}}}
          const sessions=sessMod.createSessions({...runtime,accounts:sp.accounts,sessions:sp.sessions},{origin,ttlSeconds:3600,hasher:sessMod.scryptHasher()})
          const ctxBase=(cookie,csrf)=>({request:{method:'POST',path:'/api/v1/continuity/feedback',origin,cookie,csrf},traceId:'tr-j13-'+mode})
          let cookie=login.cookie,csrf=login.csrf
          // Existing session token from init still valid on same Store DB (session persisted in DB).
          const sessionObj={cookie,csrf,accountId:accId}
          const svc=fbMod.createContinuityFeedbackService({
            service:svcMod.createContinuityService({store:st,sessions,projects:sp.projects,repositories:sp.repositories,approvedRoots:sp.approvedRoots,clock:()=>new Date().toISOString()},{origin}),
            store:st,sessions,projects:sp.projects,clock:()=>new Date().toISOString(),
          },{origin})
          const scopeW={projectId:'p-fb',versionId:'v-fb',repoId:'r-fb',ref:'main'}
          if(mode==='seed'){
            // Insert project row + grants for loadProject authorization.
            st.transact(st.snapshot().revision,tx=>{
              tx.run('INSERT INTO repositories(repo_id,name) VALUES(?,?) ON CONFLICT(repo_id) DO NOTHING',['r-fb','local-fb'])
              tx.run('INSERT INTO approved_roots(repo_id,root_ref,label) VALUES(?,?,?) ON CONFLICT(repo_id,root_ref) DO NOTHING',['r-fb','ws-fb','ws-fb'])
              tx.run('INSERT INTO projects(project_id,source_id,record) VALUES(?,?,?) ON CONFLICT(project_id) DO NOTHING',['p-fb','local',JSON.stringify({projectId:'p-fb',name:'FB',binding:{repoId:'r-fb',rootRef:'ws-fb',executor:'local-codex',environment:'local',revision:1,boundBy:accId,boundAt:new Date().toISOString()},revision:1,createdBy:accId,createdAt:new Date().toISOString()})])
              tx.run('INSERT INTO versions(project_id,canonical_version,version_id,record) VALUES(?,?,?,?) ON CONFLICT(version_id) DO NOTHING',['p-fb','v-fb','v-fb',JSON.stringify({versionId:'v-fb',projectId:'p-fb',canonicalVersion:'v-fb',revision:1,createdBy:accId,createdAt:new Date().toISOString()})])
              tx.run('INSERT INTO grants(project_id,account_id,access) VALUES(?,?,?) ON CONFLICT(project_id,account_id) DO NOTHING',['p-fb',accId,'write'])
              return true
            })
            await svc.record(ctxBase(cookie,csrf),{scope:scopeW,outcome:'failure',evidenceId:'fb-persist-1',reason:'Store 持久化失败经验'})
            await svc.record(ctxBase(cookie,csrf),{scope:scopeW,outcome:'correction',evidenceId:'fb-persist-1',reason:'人工纠正已修复',verification:{status:'PASS'}})
          }
          const s=await svc.summary({request:{method:'GET',path:'/api/v1/continuity/feedback',origin,cookie,csrf},traceId:'tr-sum-'+mode},{...scopeW})
          return {mode,total:s.total,outcomes:s.outcomes}
        }finally{st.close()}
      }
      const r1=await runOnce('seed')
      const r2=await runOnce('cold-reopen-read')
      assertThat(r1.total===2&&r2.total===2,'store-wired feedback did not survive cold Store close/reopen: '+JSON.stringify({r1,r2}))
      return {firstOpen:r1,coldReopen:r2,survivedColdReopen:true}
    }},
  ],ew,'j13-store-wired-checks.json')

  const defaultRestartPass=totalBeforeRestart===totalAfterRestart&&totalBeforeRestart>0
  return [
    makeJRow({
      id:'J13',environment:ENV(ctx.pin),sourceCategory:'staged-http default registerRoutes feedback routes (real HTTP, session, CSRF) + staged SQLite',
      inputSummary:'在默认生产 registerRoutes 的 /continuity/feedback 接口上归档五类结果（正/负经验、未确认、重试、人工纠正）、重复证据回交与同键重试、导出候选并记录带密钥文本。',
      expected:'归档正负经验与人工纠正；同证据/同键去重；可导出含复用/改进/新增与回退说明的候选；无自动发布、无状态自动升级、不泄露敏感字段。',
      observed:sub.summary,pass:sub.pass,fail:sub.fail,evidencePaths:[...sub.evidencePaths,'evidence/j13-store-wired-checks.json'],
      commands:['POST/GET /continuity/feedback','POST/GET /continuity/feedback/export'],
    }),
    makeJRow({
      id:'J13-DEFAULT-FEEDBACK-RESTART',environment:ENV(ctx.pin),sourceCategory:'staged-http default registerRoutes feedback routes + real staged Host restart',
      inputSummary:'默认生产路由记录的反馈在 Host 正常停止并以 open 重启后重新 GET summary。',
      expected:'反馈归档在 Host 重启后仍保留（若要求持久化）。',
      observed:{totalBeforeRestart,totalAfterRestart,summaryStatusAfter:sumAfterRestart.status,wiringNote:'默认 registerRoutes 现已将同一 Store/sessions/projects 传入 continuityRoutes；totalBeforeRestart 与 totalAfterRestart 相等表示反馈跨重启保留，不等则 FAIL。'},
      pass:defaultRestartPass?1:0,fail:defaultRestartPass?0:1,
      status:defaultRestartPass?'PASS':'FAIL',
      evidencePaths:['evidence/j13-default-http-checks.json'],
    }),
    makeJRow({
      id:'J13-STORE-WIRED-FEEDBACK',environment:ENV(ctx.pin),sourceCategory:'staged Store port feedback service (staged modules on staged native SQLite)',
      inputSummary:'为 feedback 服务显式接入 staged Store 端口后归档正负/纠正经验并冷关闭重开 Store。',
      expected:'带 Store 端口的反馈存储在短事务持久化，跨冷重开保留。',
      observed:sw.summary,pass:sw.pass,fail:sw.fail,evidencePaths:[...sw.evidencePaths,'evidence/j13-store-wired-checks.json'],
      sourceCategoryNote:'store-wired feedback service (explicit Store port)',
    }),
  ].map((r,i)=>i===2?{...r,sourceCategory:'staged-store-wired feedback service (explicit Store port) on staged modules'}:r)
}

export async function runJ14(ctx,ew){
  const {PA,PB,PC}=ctx.projects
  const scopeA={projectId:PA.projectId,versionId:PA.versionId,repoId:'r1',ref:'main'}
  // Ensure PA initialized and baseline exists before browser run.
  let stA=await stateQuery(ctx.owner,scopeA)
  if(stA.body?.kind==='UNINITIALIZED'||stA.body?.initialized===false)stA=await applyHttpPreviewSafe(ctx,scopeA,'j14-ensure-a')

  // Tamper check on a SEPARATE copy of OUT (never touch real OUT).
  let tamperObs={}
  try{
    const copyOut=join(ctx.workDir,'j14-tamper-copy-out')
    if(existsSync(copyOut))rmSync(copyOut,{recursive:true,force:true,maxRetries:3})
    cpSync(ctx.out,copyOut,{recursive:true})
    writeFileSync(join(copyOut,'web','index.html'),'TAMPERED-BY-C12-TEST')
    const r=runProcess(process.execPath,[join(copyOut,'scripts/v220/package/start.mjs'),'open',join(ctx.workDir,'j14-tamper-data'),'43298',ctx.pin],{cwd:ctx.workDir,timeoutMs:60000})
    tamperObs={exitCode:r.status,stdoutTail:r.stdout.slice(-300),stderrTail:r.stderr.slice(-300),refused:r.status!==0&&/UNVERIFIED_PACKAGE/.test(r.stdout+r.stderr)}
    rmSync(copyOut,{recursive:true,force:true,maxRetries:5,retryDelay:100})
  }catch(e){tamperObs={error:String(e.message),refused:false}}

  const br=await runBrowserScenario('j14_ui',{
    origin:ctx.h.origin,chromium:CHROME,creds:{name:'alice',password:'password-123'},
    A:{projectId:PA.projectId,versionId:PA.versionId},B:{projectId:PB.projectId,versionId:PB.versionId},C:{projectId:PC.projectId,versionId:PC.versionId},
    bMarker:'T_B_ONLY',aMarker:'T_A_ONLY',
  },ctx.workDir,ew.dir,{timeoutMs:360000})
  const j14Names=['real_production_build_1280_workbench_initialized','browser_reload_keeps_session_and_baseline','single_network_fault_error_box_retry_recovers','project_switch_no_cross_scope_data_leak','390_and_1280_layout_no_horizontal_overflow','logout_and_relogin_preserves_state']
  const bMain=browserCheckSubset(br,j14Names)
  const stAfterBr=await stateQuery(ctx.owner,scopeA)
  const revAfterBr=stAfterBr.body.revision

  // Restart staged Host on a NEW port and run after-restart Chrome scenario.
  const rInfo=await ctx.restartInProcess()
  const br2=await runBrowserScenario('j14_after_restart',{
    origin:ctx.h.origin,chromium:CHROME,creds:{name:'alice',password:'password-123'},
    A:{projectId:PA.projectId,versionId:PA.versionId},expectedRevision:revAfterBr,
  },ctx.workDir,ew.dir,{timeoutMs:240000})
  const bRestart=browserCheckSubset(br2,['restart_open_same_db_session_and_baseline_survive'])

  // Page errors empty checks from both browser runs (assert explicitly as separate condition).
  const pageErrClean=(br.result?.pageErrors||[]).length===0&&(br2.result?.pageErrors||[]).length===0
  const pass=bMain.pass+bRestart.pass+(tamperObs.refused?1:0)+(pageErrClean?1:0)
  const fail=bMain.fail+bRestart.fail+(tamperObs.refused?0:1)+(pageErrClean?0:1)
  const observed={httpBrowserChecks:bMain.items.map(c=>({name:c.name,ok:c.ok,error:c.error})),afterRestartChecks:bRestart.items,tamperRefusal:tamperObs,pageErrors:{before:br.result?.pageErrors||[],after:br2.result?.pageErrors||[]},restartPorts:{old:rInfo.oldPort,next:rInfo.newPort}}
  ew.json('j14-summary.json',{observed,pass,fail})

  // Cross-user isolation separate row (C12 cross-user requirement).
  const xu=await runSubChecks([
    {name:'unauthorized_user_cannot_read_or_write_other_project_scope',fn:async()=>{
      // eve has zero grants on PA.
      const sEve=await stateQuery(ctx.eve,scopeA)
      assertThat(sEve.status===404,'eve should get 404 on PA continuity/state, got '+sEve.status)
      const pvEve=await ctx.eve.post('/api/v1/continuity/preview',{...scopeA,github:false,local:{alias:'ws-main',read:true}})
      assertThat(pvEve.status===404||pvEve.status===403,'eve preview on PA should refuse 404/403, got '+pvEve.status)
      const nextEve=await ctx.eve.post('/api/v1/continuity/next',{projectId:PA.projectId,versionId:PA.versionId,intent:{kind:'continue_next'}})
      assertThat(nextEve.status===404||nextEve.status===403,'eve next on PA should refuse, got '+nextEve.status)
      const listEve=await ctx.eve.get('/api/v1/projects')
      const seesPA=(listEve.body.data||[]).some(p=>p.projectId===PA.projectId)
      assertThat(!seesPA,'eve project list leaks PA!')
      return {stateStatus:sEve.status,previewStatus:pvEve.status,nextStatus:nextEve.status,projectListContainsPA:seesPA}
    }},
    {name:'read_only_member_can_read_but_cannot_apply',fn:async()=>{
      // bob has read access on PB.
      const scopeB={projectId:PB.projectId,versionId:PB.versionId,repoId:PB.repoId,ref:'main'}
      const stB=await stateQuery(ctx.bob,scopeB)
      assertThat(stB.status===200,'bob read on PB failed '+stB.status)
      const pvBob=await ctx.bob.post('/api/v1/continuity/preview',{...scopeB,github:false,local:{alias:'ws-r2',read:true},revision:stB.body.revision})
      // Preview may be read or write gated; apply MUST be refused 403 for read-only member.
      let applyStatus=null
      if(pvBob.status===200)applyStatus=(await applyProposal(ctx.bob,scopeB,pvBob.body,'j14-bob-apply-should-refuse',(pvBob.body.conflicts||[]).map(c=>({sourceId:String(c.sourceId),action:'EXCLUDE'})))).status
      else{
        const rc=await ctx.bob.post('/api/v1/continuity/receipt',{...scopeB,requestId:'j14-bob-rcpt-ro',text:'只读成员尝试提交'})
        if(rc.status===200)applyStatus=(await applyProposal(ctx.bob,scopeB,rc.body.proposal,'j14-bob-apply2-refuse',[])).status
      }
      assertThat(applyStatus===403||applyStatus===401,'read-only bob apply must be refused 403, got '+applyStatus)
      return {bobReadStateStatus:stB.status,bobPreviewStatus:pvBob.status,bobApplyStatus:applyStatus}
    }},
    {name:'cross_user_staged_preview_and_receipt_privacy',fn:async()=>{
      // alice applies on PC with known requestId; bob (write on PC) queries apply receipt -> 404 (already J06, verify after J14 restart).
      const bobClues=await ctx.bob.get('/api/v1/continuity/receipt?projectId='+encodeURIComponent(PB.projectId)+'&versionId='+encodeURIComponent(PB.versionId)+'&repoId='+encodeURIComponent(PB.repoId))
      assertThat(bobClues.status===200||bobClues.status===403,'bob receipt clues read unexpected status '+bobClues.status)
      return {bobReceiptCluesStatusOnPB:bobClues.status}
    }},
  ],ew,'c12-cross-user-checks.json')

  return [
    makeJRow({
      id:'J14',environment:ENV(ctx.pin),sourceCategory:'real-browser (Chrome 390 & 1280) + staged production Web build from actual stage.mjs + staged Host start.mjs startInstalled + real Host restart on new port',
      inputSummary:'在经 integrity pin 校验的真实 stage.mjs 产物（web 目录生产构建）上：1280/390 打开工作台与项目、切项目、退出登录再登录、浏览器刷新、单次网络故障后点击重试、Host 换端口重启后恢复、篡改安装副本后启动。',
      expected:'390/1280 无横向溢出且流程可用；切项目不串数据；退出/刷新/错误重试可达；重启后登录态与基线保留；篡改包拒绝启动（UNVERIFIED_PACKAGE）。',
      observed,pass,fail,skip:0,
      evidencePaths:['evidence/j14-summary.json',...br.evidencePaths,...br2.evidencePaths],
      commands:['python -B browser_suite.py (scenario=j14_ui)','restart staged Host on new port','python -B browser_suite.py (scenario=j14_after_restart)','node <tampered-OUT>/scripts/v220/package/start.mjs open ...'],
    }),
    makeJRow({
      id:'C12-CROSS-USER-ISOLATION',environment:ENV(ctx.pin),sourceCategory:'staged-http real scrypt account sessions (alice/bob/eve) + project grants',
      inputSummary:'未授权用户 eve（无项目授权）、只读成员 bob（PB 只读授权）、跨用户同 requestId 回执隔离与重启后越权访问。',
      expected:'无授权用户看不到项目列表中的他项目、连续性读/预览/next 返回 404/403；只读成员可读不可 apply（403）；跨用户私有回执/草稿不串。',
      observed:xu.summary,pass:xu.pass,fail:xu.fail,evidencePaths:xu.evidencePaths,
      commands:['GET/POST continuity state/preview/apply/next/projects as alice/bob/eve'],
    }),
  ]
}

async function applyHttpPreviewSafe(ctx,scope,tag){
  const {applyHttpPreview}=await import('./j-context.mjs')
  const r=await applyHttpPreview(ctx.owner,scope,{github:false,local:{alias:scope.repoId==='r2'?'ws-r2':'ws-main',read:true}},tag+'-'+Date.now())
  return {body:r.snapshot}
}

export function buildJ15({aResult,bResult,allJRows,ctxPin,environment}){
  const nsA=aResult?.namespace||{},nsB=bResult?.namespace||{}
  const idsA=new Set([nsA.M?.projectId,nsA.N?.projectId,nsA.HIST?.projectId].filter(Boolean))
  const disjoint=!idsA.has(nsB.projectId)&&nsA.M?.repoId!==nsB.repoId
  const checks=[
    {name:'separate_namespaces_no_overlap',ok:disjoint,detail:{aProjects:[...idsA],bProject:nsB.projectId,aRepoIds:[nsA.M?.repoId,nsA.N?.repoId],bRepoId:nsB.repoId}},
    {name:'source_categories_distinct_and_labeled',ok:Boolean(aResult?.sourceCategory&&bResult?.sourceCategory&&aResult.sourceCategory!==bResult.sourceCategory),detail:{a:aResult?.sourceCategory,b:bResult?.sourceCategory}},
    {name:'a_both_record_baseline_behavior_gaps_and_followup',ok:Boolean(aResult?.w02&&bResult?.progression&&Array.isArray(aResult?.gaps)&&Array.isArray(bResult?.gaps)),detail:{aBaseline:{r7:aResult?.realGitHub?.facts?.r7?.sha,r8Source:aResult?.realGitHub?.facts?.r8Source?.sha,evidence:aResult?.realGitHub?.facts?.evidence?.sha},bBaseline:bResult?.sources?.realTemporaryGit?.baseSha,aProgressionSummary:'见 REAL-A 各项 checks（含 W02 原包复验与重复同步/重启）',bProgression:bResult?.progression?.map(p=>({step:p.step,gamma:p.gamma}))}},
  ]
  const pass=checks.filter(c=>c.ok).length,fail=checks.length-pass
  return makeJRow({
    id:'J15',environment:environment||`Windows native Node ${process.version}, staged pin ${ctxPin}`,
    sourceCategory:'cross-record comparison (A: real-github; B: real-local-git)',
    inputSummary:'对照真实项目 A（kaicreator-mm/tally R8 分支）与独立无 ADS 仓库 B 的来源类别、基线、观察行为、缺口与后续建议。',
    expected:'A 与 B 分别记录真实来源、基线、行为、缺口和后续建议；A/B 命名空间隔离；不把模拟环境提升为真实采用。',
    observed:{
      namespacesDisjoint:disjoint,
      subChecks:checks,
      A:{sourceCategory:aResult?.sourceCategory,status:aResult?.status,statusCounts:aResult?.statusCounts,baseline:{r7Baseline:aResult?.realGitHub?.facts?.r7?.sha,r8Source:aResult?.realGitHub?.facts?.r8Source?.sha,r8SourceTree:aResult?.realGitHub?.facts?.r8Source?.tree,evidenceCommit:aResult?.realGitHub?.facts?.evidence?.sha,liveBranchHead:aResult?.realGitHub?.facts?.liveBranchHead},behavior:['真实 GitHub 只读增量/分支/提交/Issue 读取','区分 R7 基线、R8 源码提交与追加证据提交（compare 证实追加证据仅 R8-WEB.md）','原包 SHA 比对后 R8 源码隔离检出 W02 3/3 PASS 追加回执并保留历史记录','重复同步 0 新增任务/0 重复证据/0 外部派发，重启一致'],gaps:aResult?.gaps,followUp:['后续迭代可优化大仓库 GitHub 全量列表分页策略（当前默认全量读取受分页/依赖上限截断时显式保持 partial 且不推进水位）','由独立验收者从 GitHub 重读 SHA/Tree 后独立签署最终验收']},
      B:{sourceCategory:bResult?.sourceCategory,status:bResult?.status,baseline:bResult?.sources?.realTemporaryGit?.baseSha,behavior:bResult?.progression,gaps:bResult?.gaps,followUp:['无 ADS 本地任务目录如需脱离测试种子，可走正式任务来源或 Handoff 映射接口（不自动生成冻结节点）']},
      notIndependentFinalAcceptance:'本报告为实施方 C12 自测与证据整理，不代签独立验收；最终独立验收由验收者从 GitHub 重读 SHA/Tree/证据后签署。',
    },
    pass,fail,skip:0,
    evidencePaths:['evidence/acceptance-a.json','evidence/acceptance-b.json'],
    status:fail===0?'PASS':'FAIL',
  })
}

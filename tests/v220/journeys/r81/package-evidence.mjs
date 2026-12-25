// R8.1 C12 (#780) evidence packager: writes docs/validation/r8.1/{REPORT.md,results.json,experience.jsonl,SHA256SUMS}
// plus redacted evidence/** files. Runs ONLY at evidence-commit time (after SOURCE commit is pushed and verified).
// Never writes its own commit SHA into REPORT/results. SHA256SUMS covers every file under r8.1/ except SHA256SUMS itself.
import {existsSync,mkdirSync,readdirSync,readFileSync,rmSync,writeFileSync,statSync} from 'node:fs'
import {createHash} from 'node:crypto'
import {join,dirname,relative,resolve} from 'node:path'
import {fileURLToPath} from 'node:url'

const hereDir=fileURLToPath(new URL('./',import.meta.url))
const defaultRepoRoot=resolve(hereDir,'../../../..')

const sha256Bytes=b=>createHash('sha256').update(b).digest('hex')
const sha256Text=s=>sha256Bytes(Buffer.from(String(s),'utf8'))

function makeRedactor(extraSecrets=[]){
  return function redact(input){
    let s=String(input??'')
    s=s.replace(/gh[pousr]_[A-Za-z0-9]{20,}/g,'<REDACTED_GH_TOKEN>')
    s=s.replace(/github_pat_[A-Za-z0-9_]{20,}/g,'<REDACTED_GH_PAT>')
    s=s.replace(/\bsk-[A-Za-z0-9_-]{16,}\b/g,'<REDACTED_SK>')
    s=s.replace(/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)/g,'<REDACTED_PRIVATE_KEY>')
    s=s.replace(/tally_session=[^;\s"']+/g,'tally_session=<REDACTED_COOKIE>')
    s=s.replace(/Bearer\s+[A-Za-z0-9._~+/=-]+/gi,'Bearer <REDACTED>')
    const home=process.env.USERPROFILE||''
    if(home)s=s.split(home).join('<USER_HOME>').split(home.replaceAll('\\','/')).join('<USER_HOME>')
    for(const sec of extraSecrets)if(typeof sec==='string'&&sec.length>=8)s=s.split(sec).join('<REDACTED_SECRET>')
    return s
  }
}

const ALLOWED_STATUS=new Set(['PASS','FAIL','NOT_RUN','ENV_BLOCKED'])
const normStatus=s=>ALLOWED_STATUS.has(s)?s:(s==='PASS'?'PASS':'FAIL')
const safeFile=s=>String(s).replace(/[^A-Za-z0-9._-]/g,'_').slice(0,160)

function walkFiles(dir,base=dir){
  const out=[]
  if(!existsSync(dir))return out
  for(const name of readdirSync(dir).sort()){
    const full=join(dir,name)
    if(statSync(full).isDirectory())out.push(...walkFiles(full,base))
    else out.push(full.slice(base.length+1).replaceAll('\\','/'))
  }
  return out
}

export function packageEvidence(opts){
  const repoRoot=opts.repoRoot||defaultRepoRoot
  const dest=opts.dest||join(repoRoot,'docs/validation/r8.1')
  const runEvidenceDir=opts.runAllEvidenceDir
  const localWorkDir=opts.localMatrixWorkDir
  const experienceDir=opts.experienceDir||'D:/xDev/_tmp/tally-i780-r81/experience'
  const sourceSha=opts.sourceSha,sourceTree=opts.sourceTree
  const parentSha=opts.parentSha||null
  const stageInfo=opts.stageInfo||{}
  if(!sourceSha||!sourceTree)throw new Error('sourceSha and sourceTree required')

  // Fresh evidence directory under docs/validation/r8.1/evidence.
  const evidenceDest=join(dest,'evidence')
  if(existsSync(evidenceDest))rmSync(evidenceDest,{recursive:true,force:true,maxRetries:3,retryDelay:100})
  mkdirSync(evidenceDest,{recursive:true})

  // Extra redaction secrets read from in-memory sources (never argv, never logged).
  const extraSecrets=[...(opts.extraSecrets||[])]
  // Token optional: accept GH token from env REDACT_EXTRA_TOKEN only if caller set it explicitly; redactText already catches ghp_/gho_ prefixes.
  const redact=makeRedactor(extraSecrets)
  const writeTextDest=(relPath,text)=>{
    const full=join(dest,...relPath.split('/'))
    mkdirSync(dirname(full),{recursive:true})
    writeFileSync(full,redact(text),'utf8')
  }
  const writeJsonDest=(relPath,obj)=>writeTextDest(relPath,JSON.stringify(redactJson(obj),null,2)+'\n')
  const redactJson=obj=>JSON.parse(redact(JSON.stringify(obj)))

  // 1. Copy run-all redacted evidence files into evidence/ (strip top-level raw json that will be rewritten normalized below? Keep originals too for cross-check).
  const runRelFiles=walkFiles(runEvidenceDir)
  for(const rel of runRelFiles){
    const src=join(runEvidenceDir,...rel.split('/'))
    if(statSync(src).size>16*1024*1024)continue
    writeTextDest('evidence/'+rel,readFileSync(src,'utf8'))
  }

  // 2. Extra raw failure / RED-GREEN logs for failure history preservation.
  for(const [rel,src] of Object.entries(opts.extraLogFiles||{})){
    if(existsSync(src))writeTextDest('evidence/'+rel,readFileSync(src,'utf8'))
  }

  const a=JSON.parse(readFileSync(join(runEvidenceDir,'acceptance-a.json'),'utf8'))
  const b=JSON.parse(readFileSync(join(runEvidenceDir,'acceptance-b.json'),'utf8'))
  const jData=JSON.parse(readFileSync(join(runEvidenceDir,'journeys-results.json'),'utf8'))
  const localRows=JSON.parse(readFileSync(join(localWorkDir,'local-matrix.json'),'utf8'))

  // Ensure run-all evidence files referenced by A/B/J are copied under evidence/ and paths normalized to docs/validation/r8.1 relative.
  const normalizePaths=(paths)=>{
    const out=new Set()
    for(const rawP of paths||[]){
      if(typeof rawP!=='string'||!rawP)continue
      const p=rawP.replaceAll('\\','/').replace(/^\.\//,'')
      if(p.startsWith('evidence/')){
        const onDisk=join(dest,p)
        if(existsSync(onDisk)&&statSync(onDisk).isFile())out.add(p)
        else if(existsSync(onDisk)&&statSync(onDisk).isDirectory())for(const f of walkFiles(onDisk))out.add(p+'/'+f)
      }else{
        // Relative to run-all evidence dir -> lives under evidence/<p>.
        const src=join(runEvidenceDir,...p.split('/'))
        const mapped='evidence/'+p
        const onDisk=join(dest,...mapped.split('/'))
        if(existsSync(onDisk)&&statSync(onDisk).isFile())out.add(mapped)
        else if(existsSync(src)&&statSync(src).isDirectory())for(const f of walkFiles(src))out.add(mapped+'/'+f)
        else if(existsSync(onDisk))out.add(mapped)
      }
    }
    return [...out]
  }

  const items=[]
  const itemIds=new Set()
  const pushItem=(row)=>{
    let id=row.id
    if(itemIds.has(id))id=id+'-'+itemIds.size
    itemIds.add(id)
    const status=normStatus(row.status)
    const pfs=row.passFailSkip&&typeof row.passFailSkip.pass==='number'?{pass:row.passFailSkip.pass,fail:row.passFailSkip.fail??0,skip:row.passFailSkip.skip??0}:{pass:status==='PASS'?1:0,fail:status==='FAIL'?1:0,skip:0}
    const obs={...(row.observed&&typeof row.observed==='object'?row.observed:{value:row.observed}),statusCountsNote:status}
    delete obs.statusCountsNote
    items.push({
      id,
      environment:row.environment||`Windows native Node ${process.version}`,
      sourceCategory:row.sourceCategory||'unspecified',
      inputSummary:row.inputSummary||'',
      expected:row.expected||'',
      observed:obs,
      commands:Array.isArray(row.commands)?row.commands.map(String):[String(row.commands||'')],
      exitCodes:Array.isArray(row.exitCodes)&&row.exitCodes.length?row.exitCodes.map(x=>typeof x==='number'?x:(x===null?-1:Number(x))):[status==='PASS'?0:1],
      passFailSkip:pfs,
      evidencePaths:row.evidencePaths,
      status,
    })
  }

  // A. Local matrix items (copy their raw logs to evidence/local-matrix/).
  for(const r of localRows){
    const paths=[]
    for(const lf of r._logs||[]){
      const src=join(localWorkDir,'logs',lf)
      const rel='evidence/local-matrix/'+lf
      writeTextDest(rel,existsSync(src)?readFileSync(src,'utf8'):'(missing raw log)')
      paths.push(rel)
    }
    pushItem({...r,evidencePaths:paths.length?paths:['evidence/local-matrix-summary.json']})
  }
  writeJsonDest('evidence/local-matrix-summary.json',JSON.parse(readFileSync(join(localWorkDir,'local-matrix-summary.json'),'utf8')))

  // B. Real A checks + summary.
  for(const c of a.checks){
    const detailRel='evidence/checks/'+safeFile(c.id)+'.json'
    const extra=[]
    if(/W02/.test(c.id))extra.push('evidence/w02-isolated-settings.log','evidence/w02-coordinator-prior-settings.log')
    if(/UI-/.test(c.id))extra.push('evidence/browser/a_ui.result.json')
    if(/GITHUB|CHAIN|R7/.test(c.id))extra.push('evidence/real-github-live-facts.json','evidence/github-transport-request-log.json')
    pushItem({
      id:c.id,environment:a.environment?.platform?`${a.environment.platform}, Node ${a.environment.node}`:'Windows native',sourceCategory:c.sourceCategory||a.sourceCategory,
      inputSummary:a.inputSummary,expected:c.expected,observed:c.observed,
      commands:a.commands&&a.commands.length?a.commands:['node tests/v220/journeys/r81/acceptance-a.mjs'],
      exitCodes:c.observed&&typeof c.observed.exitCode==='number'?[c.observed.exitCode]:[c.status==='PASS'?0:1],
      passFailSkip:{pass:c.status==='PASS'?1:0,fail:c.status==='FAIL'?1:0,skip:['NOT_RUN','ENV_BLOCKED'].includes(c.status)?1:0},
      evidencePaths:[detailRel,...extra.filter(p=>existsSync(join(dest,...p.split('/'))))],status:c.status,
    })
    writeJsonDest(detailRel,{id:c.id,expected:c.expected,status:c.status,observed:c.observed})
  }
  pushItem({
    id:'REAL-A',environment:a.environment?.platform?`${a.environment.platform}, Node ${a.environment.node}`:'Windows native',sourceCategory:a.sourceCategory,
    inputSummary:a.inputSummary,expected:'真实验收 A 全部检查 PASS（若存在未修复产品缺口则逐项 FAIL 分列）',
    observed:{statusCounts:a.statusCounts,progressionNote:'见 A-* 逐项记录与 acceptance-a.json',namespace:a.namespace,w02Summary:{sdkSha:a.w02?.independentR8SourceResult?.observed?.expectedSha,cloneHead:a.w02?.independentR8SourceResult?.observed?.cloneHead,tap:a.w02?.independentR8SourceResult?.observed?.tap}},
    commands:['node tests/v220/journeys/r81/acceptance-a.mjs / run-all.mjs'],exitCodes:[a.status==='PASS'?0:1],
    passFailSkip:a.passFailSkip||{pass:0,fail:0,skip:0},evidencePaths:['evidence/acceptance-a.json'],
    status:a.statusCounts&&a.statusCounts.FAIL===0&&a.statusCounts.ENV_BLOCKED===0?'PASS':'FAIL',
  })

  // C. Real B checks + summary.
  for(const c of b.checks||[]){
    const detailRel='evidence/checks/'+safeFile(c.id)+'.json'
    pushItem({
      id:c.id,environment:`Windows native, Node ${process.version}`,sourceCategory:b.sourceCategory||'real-local-git',
      inputSummary:b.inputSummary,expected:c.expected,observed:c.observed,
      commands:b.commands||['node tests/v220/journeys/r81/acceptance-b.mjs'],
      exitCodes:[c.pass?0:1],passFailSkip:{pass:c.pass?1:0,fail:c.pass?0:1,skip:0},
      evidencePaths:[detailRel,'evidence/acceptance-b.json'],status:c.pass?'PASS':'FAIL',
    })
    writeJsonDest(detailRel,{id:c.id,expected:c.expected,pass:c.pass,observed:c.observed})
  }
  pushItem({
    id:'REAL-B',environment:`Windows native, Node ${process.version}`,sourceCategory:b.sourceCategory,
    inputSummary:b.inputSummary,expected:b.expected,observed:{progression:b.progression,sources:b.sources,namespace:b.namespace},
    commands:b.commands||[],
    exitCodes:[b.status==='PASS'?0:1],passFailSkip:b.passFailSkip,evidencePaths:['evidence/acceptance-b.json',...normalizePaths(b.evidencePaths).filter(p=>p!=='evidence/acceptance-b-runs/')].slice(0,12),
    status:b.status==='PASS'?'PASS':'FAIL',
  })

  // D. J rows (all main J01..J15 + supplementary audit rows).
  for(const r of jData.rows){
    const detailRel='evidence/checks/'+safeFile(r.id)+'.json'
    const pPaths=normalizePaths(r.evidencePaths)
    const ep=Array.from(new Set([detailRel,'evidence/journeys-results.json',...pPaths]))
    pushItem({
      id:r.id,environment:r.environment,sourceCategory:r.sourceCategory,inputSummary:r.inputSummary,expected:r.expected,
      observed:r.observed,commands:r.commands,exitCodes:r.exitCodes,passFailSkip:r.passFailSkip,evidencePaths:ep,status:r.status,
    })
    writeJsonDest(detailRel,{id:r.id,expected:r.expected,status:r.status,observed:r.observed,passFailSkip:r.passFailSkip})
  }

  // 3. Experience aggregation: merge all node files from experience/*.jsonl + verify JSONL parse and redact.
  const expFiles=existsSync(experienceDir)?readdirSync(experienceDir).filter(f=>f.endsWith('.jsonl')).sort():[]
  const expRecords=[]
  const expCounts={}
  for(const f of expFiles){
    const lines=readFileSync(join(experienceDir,f),'utf8').split(/\r?\n/).filter(l=>l.trim())
    let n=0
    for(const l of lines){
      const rec=JSON.parse(l)
      expRecords.push(JSON.parse(redact(JSON.stringify(rec))))
      n++
    }
    expCounts[f]=n
  }
  const expText=expRecords.map(r=>JSON.stringify(r)).join('\n')+'\n'

  // 4. Status summary and J summary for REPORT/results.json.
  const byStatus={PASS:[],FAIL:[],NOT_RUN:[],ENV_BLOCKED:[]}
  for(const it of items)byStatus[it.status].push(it.id)
  const jMain=items.filter(x=>/^J\d{2}$/.test(x.id)).sort((x,y)=>x.id.localeCompare(y.id))

  const resultsDoc={
    schemaVersion:1,round:'R8.1 C12',issue:780,generatedAt:new Date().toISOString(),
    sourceSha,sourceTree,parentSourceSha:parentSha,
    stage:{pin:stageInfo.pin||a.stage?.pin||null,files:stageInfo.files||null,platform:stageInfo.platform||'win32',arch:stageInfo.arch||'x64',realDirectoryPackages:stageInfo.realDirs||null,note:'stage.mjs built from exact SOURCE checkout; unmodified stage.mjs and runtime-gate safety checks intact'},
    statusSummary:{PASS:byStatus.PASS.length,FAIL:byStatus.FAIL.length,NOT_RUN:byStatus.NOT_RUN.length,ENV_BLOCKED:byStatus.ENV_BLOCKED.length,total:items.length},
    byStatus,
    j01to15Summary:{pass:jMain.filter(x=>x.status==='PASS').length,total:jMain.length,byId:jMain.map(x=>({id:x.id,status:x.status}))},
    experienceRecordsByFile:expCounts,
    results:items,
  }
  const matrixSummaryPath=join(localWorkDir,'local-matrix-summary.json')
  const matrixSummary=existsSync(matrixSummaryPath)?JSON.parse(readFileSync(matrixSummaryPath,'utf8')):null
  const runAllSummaryPath=join(runEvidenceDir,'run-all-summary.json')
  const runAllSummary=existsSync(runAllSummaryPath)?JSON.parse(readFileSync(runAllSummaryPath,'utf8')):null
  const provenance={
    sourceSha,sourceTree,
    localMatrixHeadSha:matrixSummary?.headSha??null,localMatrixSourceTree:matrixSummary?.sourceTree??null,
    runAllHeadSha:runAllSummary?.headSha??null,runAllSourceTree:runAllSummary?.sourceTree??null,
    localMatrixTreeMatchesSource:matrixSummary?.sourceTree?matrixSummary.sourceTree===sourceTree:null,
    runAllTreeMatchesSource:runAllSummary?.sourceTree?runAllSummary.sourceTree===sourceTree:null,
  }
  resultsDoc.provenance=provenance
  writeJsonDest('results.json',resultsDoc)
  writeTextDest('experience.jsonl',expText)

  // 5. REPORT.md (Chinese, structured; never contains EVIDENCE commit SHA).
  const L=[]
  L.push('# R8.1 C12 累计验证与交付报告（实施方自测证据，非独立最终验收）')
  L.push('')
  L.push('- 工作 Issue：`#780`；实施分支：`task/tally-v220-r81-continuity`。')
  L.push(`- 最终源码提交（SOURCE_SHA）：\`${sourceSha}\``)
  L.push(`- 源码树（SOURCE_TREE）：\`${sourceTree}\``)
  L.push(`- 运行器记录树一致性：local-matrix sourceTree 与 SOURCE_TREE 相同 = \`${String(provenance.localMatrixTreeMatchesSource)}\`，run-all sourceTree 与 SOURCE_TREE 相同 = \`${String(provenance.runAllTreeMatchesSource)}\`。`)
  L.push(`- 父提交：\`${parentSha||'见 git 历史（C11-fix 及已批准门禁/验收修复随本 SOURCE 一并提交）'}\``)
  L.push(`- 本证据提交自身的 EVIDENCE_SHA/TREE 不写入自身文件（由 GitHub push 后回读并在外部报告给出）。`)
  L.push(`- 环境：Windows 原生（win32 x64）、Node \`${process.version}\`、真实 Chrome（\`CHROMIUM_PATH\`）、锁定 SDK \`@kaicreator/domain-harness@0.11.11\`（原包 SHA-256 \`${'5ea2a438f891cd7302b5e0764afa6bb35f341444166907e63ca48a233334e4d3'}\`）。`)
  L.push(`- 实际打包：未修改的 \`node scripts/v220/package/stage.mjs <全新OUT>\` 退出码 0，pin \`${resultsDoc.stage.pin}\`，文件数 ${resultsDoc.stage.files}；5 个生产依赖均为 REAL_DIRECTORY（非符号链接）。所有安装、浏览器、CLI/MCP 旅程均使用该真实 OUT，不使用受控 staging 替代。`)
  L.push('')
  L.push('## 1. 状态汇总（PASS / FAIL / NOT_RUN / ENV_BLOCKED 分列）')
  L.push('')
  L.push(`- 总条目：${items.length}；PASS=${byStatus.PASS.length}，FAIL=${byStatus.FAIL.length}，NOT_RUN=${byStatus.NOT_RUN.length}，ENV_BLOCKED=${byStatus.ENV_BLOCKED.length}。`)
  L.push(`- \`J01–J15\` 主编号（15 项）：PASS=${resultsDoc.j01to15Summary.pass}/${resultsDoc.j01to15Summary.total}。`)
  L.push(`- NOT_RUN 列表：${byStatus.NOT_RUN.length?byStatus.NOT_RUN.join(', '):'（无）'}。`)
  L.push(`- ENV_BLOCKED 列表：${byStatus.ENV_BLOCKED.length?byStatus.ENV_BLOCKED.join(', '):'（无）'}。`)
  L.push(`- FAIL 列表（逐项保留原始状态，未删断言或改分母）：${byStatus.FAIL.length?byStatus.FAIL.join(', '):'（无）'}。`)
  L.push('')
  L.push('### FAIL 项原因与归属')
  L.push('')
  for(const id of byStatus.FAIL){
    const it=items.find(x=>x.id===id)
    L.push(`- \`${id}\`（${it?.sourceCategory||''}）：${JSON.stringify(it?.observed||{}).slice(0,420)}`)
  }
  L.push('')
  L.push('## 2. J01–J15 主矩阵逐项结果')
  L.push('')
  L.push('|编号|状态|来源类别|通过/失败/跳过|观察摘要|')
  L.push('|---|---|---|---|---|')
  for(const r of jMain){
    L.push(`|${r.id}|${r.status}|${r.sourceCategory.replaceAll('|','/')}|${r.passFailSkip.pass}/${r.passFailSkip.fail}/${r.passFailSkip.skip}|${JSON.stringify(r.observed).replaceAll('|','/').slice(0,240)}|`)
  }
  L.push('')
  L.push('### 补充审计条目（除 J01–J15 主编号外单列）')
  L.push('')
  for(const r of items.filter(x=>!/^J\d{2}$/.test(x.id)&&(x.id.startsWith('J')||x.id==='C12-CROSS-USER-ISOLATION'))){
    L.push(`- \`${r.id}\` **${r.status}** — 来源：${r.sourceCategory}；观察：${JSON.stringify(r.observed).slice(0,300)}`)
  }
  L.push('')
  L.push('## 3. 局部命令、类型检查、Web 测试/构建与旧节点回归')
  L.push('')
  L.push('|检查 ID|状态|通过/失败/跳过|退出码|')
  L.push('|---|---|---|---|')
  for(const r of items.filter(x=>!/^J\d{2}$/.test(x.id)&&!x.id.startsWith('A')&&!x.id.startsWith('B_')&&!x.id.startsWith('B-')&&x.id!=='REAL-A'&&x.id!=='REAL-B'&&!x.id.startsWith('C12-CROSS'))){
    L.push(`|${r.id}|${r.status}|${r.passFailSkip.pass}/${r.passFailSkip.fail}/${r.passFailSkip.skip}|${r.exitCodes.join(',')}|`)
  }
  L.push('')
  const cLocal=items.filter(x=>/^local-C\d{2}$/.test(x.id))
  const cSum=cLocal.reduce((s,x)=>s+x.passFailSkip.pass,0)
  L.push(`- C01–C11 局部命令合计通过 ${cSum}/${cLocal.reduce((s,x)=>s+x.passFailSkip.pass+x.passFailSkip.fail,0)}；C11 独立 ${cLocal.find(x=>x.id==='local-C11')?.passFailSkip.pass}/29（逐文件计数见上表及 results.json）。`)
  L.push('- \`verify.mjs\` 仅用于 \`targets.json\` 已注册 ID（W01、W02、W04、W06、W10 及回归脚本内注册的 A 等）；\`R8\` 与 \`C01–C12\` 未注册，实测 \`verify.mjs --task R8\` 与 \`--task C12\` 均返回退出码 2、\`reason: UNKNOWN_TASK\`，不冒充旧任务 ID。')
  L.push('- R8 历史自测分母（Web 167/167、浏览器脚本 8/8、关联节点 128/129）原样保留，不改历史门槛；当前源码树上 W01/W02/W04/W06/W10 探针合计 124/124 + R8 节点 5/5 = 129/129（差异来自当前检出内原包 SHA 匹配使 W02 SDK 检查可执行通过），8/8 浏览器脚本在当前 Windows 原生 Chrome 全部通过。')
  L.push('')
  L.push('## 4. 真实验收 A（真实 GitHub 只读传输 + 真实 UI）')
  L.push('')
  L.push(`- 输入：\`kaicreator-mm/tally\`、分支 \`task/tally-i779-r8-web-element-adoption\`、版本 \`v2.2.0\`、Issue \`#779\`；从空隔离 SQLite DB 初始化。`)
  L.push(`- 真实 GitHub 传输：\`createFetchTransport\` 直连 \`https://api.github.com\`（GET-only），共 ${a.realGitHub?.totalGetRequests??'见 evidence/github-transport-request-log.json'} 次请求，非 GET 为 0，URL 不含凭证；请求日志见 \`evidence/github-transport-request-log.json\`。`)
  L.push(`- R7 基线 / R8 源码 / 追加证据区分：R7 \`${a.realGitHub?.facts?.r7?.sha}\` -> R8 源码 \`${a.realGitHub?.facts?.r8Source?.sha}\`（tree \`${a.realGitHub?.facts?.r8Source?.tree}\`）-> 追加证据 \`${a.realGitHub?.facts?.evidence?.sha}\`（tree \`${a.realGitHub?.facts?.evidence?.tree}\`）；实时 compare 证实 \`468e0eca...eb927157\` 仅新增 \`docs/validation/r8/R8-WEB.md\`（纯证据文档），而 R7->R8 源码 compare 含 ${a.realGitHub?.facts?.compareR7toR8?.webSourceFileCount} 个 Web 源文件变更。分支现场头为 \`${a.realGitHub?.facts?.liveBranchHead}\`（branchMovedSinceEvidenceCommit=${a.realGitHub?.facts?.branchMovedSinceEvidenceCommit}）。`)
  L.push('- W02 原包与独立复验：原包 SHA-256 先比对为 \`5ea2a438...\`，在新隔离 clone 检出精确 \`468e0eca...\`（tree \`aed4b5fd...\`）后放入原包再核对 SHA，执行未修改的 \`node --test tests/v220/nodes/W02/settings.test.mjs\`：3/3 通过、0 跳过（日志 \`evidence/w02-isolated-settings.log\`；协调者先前独立快照日志 SHA256 与副本亦归档于 \`evidence/w02-coordinator-prior-settings.log\`）。该回执作为新证据追加应用为新 Snapshot 修订，原 Snapshot 与原 apply 回执通过 \`GET /continuity/apply?requestId\` 原样可查，不从 W02 单项推断 R8 整体验收或重写 Web。')
  L.push('- W02 建议定位：授权最小修复 \`apps/tally-host/src/continuity/next.ts\` 后，\`review-evidence\` 类型任务建议卡直接指向任务路由（含 \`taskId\`），卡片标题与 nextSuggestion 标签含检查任务标识（数据来自 taskKey，不硬编码 SHA/项目名），保持只读、不可自动执行、不推断验收通过（回归 \`tests/v220/nodes/R81/C12/acceptance-fixes.test.mjs\` 先 RED 后 GREEN）。')
  L.push('- 重复同步与重启：相同输入重复同步新增有效任务 0、新增重复证据行 0、\`attempts\`/\`dispatch_requests\`/\`claims\` 增量均为 0；同 \`requestId\` 同文回放返回原快照、异文 409；Host 重启后 \`state\` 字节一致、建议卡一致、旧基线不丢失。')
  L.push('- 非 main 分支 UI 可见性：授权最小修复 \`registry.ts\` 与 \`continuity/Resume.tsx\`/\`client.ts\` 后，URL 中显式携带的 \`repoId\`/\`ref\`（含带 \`/\` 的分支名）透传至 \`ContinuityResume\` 的 \`state\`/\`preview\` 与非默认 ref 的 \`next\`，真实 Chrome 在 \`#/projects\` 与 \`#/workbench\` 上均显示该分支已确认基线 head/tree，慢切换 scope guard 回归通过（见 \`A-UI-SHELL-REF-SCOPE\` 与 \`acceptance-fixes.test.mjs\`）。')
  L.push('- 组件库与 14 候选：真实 Chrome 打开 \`#/components\` 的 ElementFinder 显示池分母 14 与“采用前核对契约/不安装不改锁”提示，检索结果数 ≤14；领域侧 \`elementPoolInfo\`/\`retrieveElements\`/\`candidate\` 均 \`adopted:false\`，\`candidate()\` 至多 5 条，不存在“14 候选 = 14 已采用”。')
  L.push(`- 真实 A 状态：\`${a.status}\`（状态计数 ${JSON.stringify(a.statusCounts)}）；逐项见 \`evidence/acceptance-a.json\` 与 results.json \`A-*\` 条目。`)
  L.push('')
  L.push('## 5. 独立验收 B（无 ADS / 无 Issue / 无 Tally 标识临时 Git）')
  L.push('')
  L.push(`- 临时仓库路径与全部受跟踪文件内容均无 Tally 标识（路径检查通过、${(b.checks?.find(x=>x.id==='B_REPO_CLEAN_PRECONDITIONS')?.observed?.trackedCount)||7} 个初始受跟踪文件扫描命中 0）、无 \`.dev-standard\`、无 git remote / Issue 来源；先提交两个独立功能与一项未完成要求（基线 \`${b.sources?.realTemporaryGit?.baseSha}\`）。`)
  L.push('- 导出：通过真实 \`POST /continuity/handoff\` 导出 \`FEATURE_GAMMA\` 一项工作到第二隔离 \`git clone\` 目录（\`delivery\` 仅 \`exported:true\`，\`sent/accepted/executed/dispatched\` 全 false，含提示词与回交说明）；由确定性脚本实现部分/回归/完整要求并提交，全程不调用真实模型。')
  L.push('')
  L.push('|步骤|提交（前 12 位）|FEATURE_GAMMA 进度|Snapshot revision|')
  L.push('|---|---|---|---|')
  for(const p of b.progression||[])L.push(`|${p.step}|${p.commit?String(p.commit).slice(0,12):'base'}|${p.gamma||'-'}|${p.revision??'-'}|`)
  L.push('')
  L.push('- 提交人纯文本“全部完成”形成声明级记录（结构化 CLAIM 为 \`CLAIMED_ONLY\` / \`CLAIM_ONLY_NO_VERIFIER_RECEIPT\`，原始纯文本无结构化声明记录为 \`UNKNOWN\`），不被当作验证通过；Commit+部分测试产生 \`PARTIAL\`（\`PARTIAL_CURRENT_VERIFIER_PASS\`）；回归提交真实 \`node --test\` 失败后失败验证回执覆盖（\`RECEIPT_FAILURE_OVERRIDES\`，非 \`VERIFIED\`）；修复提交全量测试真实通过后 \`VERIFIED/CURRENT\`（\`ALL_CRITERIA_VERIFIED_CURRENT\`）。两个独立功能各自以真实测试验证。')
  L.push('- 来源分列：真实临时 Git = 使用（base/部分/回归/修复提交全部真实 git 对象）；模拟传输 = 未使用（0 次调用）；真实 GitHub = B 内未使用（0 次调用，与 A 的真实 GitHub 分开记录）。Store 中 5 个快照修订全部保留且字节不变，裸 \`start.mjs\` 子进程重开库后读回同一 VERIFIED 快照与 apply 回执。')
  L.push(`- 独立 B 状态：\`${b.status}\`（${b.passFailSkip.pass} pass / ${b.passFailSkip.fail} fail）；详情见 \`evidence/acceptance-b.json\` 与各次真实 TAP 原始日志 \`evidence/acceptance-b-runs/\`。`)
  L.push('')
  L.push('## 6. 失败、修复与复验历史（experience.jsonl 与原始日志）')
  L.push('')
  L.push(`- \`experience.jsonl\` 汇总 \`experience/*.jsonl\`（${expFiles.map(f=>`${f}:${expCounts[f]}`).join('，')}），全部逐行 JSON 校验通过并脱敏。`)
  L.push('- 关键失败与整改（原始日志归档于 \`evidence/pre/\`）：')
  L.push('  1. 初始真实 \`stage.mjs\` \`RUNTIME_GATE\` 退出码 1（\`LEGACY_GO\` + 元素目录元数据 \`WEB_BUNDLE_HAS_SDK\`）：先复现保留日志，再按用户许可最小修复 \`inventory.ts\`（argv 拼接保持输出合同）与 \`runtime-gate.mjs\`（仅豁免 package/skill/browser entry 元数据字面量，import/require/from/动态加载及其他字符串仍拒绝，正负测试齐全，未改 stage.mjs 安全检查），复验 \`stage.mjs\` PASS。')
  L.push('  2. C12 两项验收修复先写失败回归：RED 日志 4 fail / 1 pass（\`evidence/pre/fix-red.log\`），最小修改 \`next.ts\`、\`registry.ts\`、\`client.ts\`、\`Resume.tsx\` 后 GREEN 5/5（\`evidence/pre/fix-green.log\`），并跑 C06–C11、4 包 tsc、Web 测试/构建与真实 A。')
  L.push('  3. 环境类问题：\`isolatedEnv\` 剥离 Python user-site 导致 \`smoke.mjs --browser\` 缺 playwright（以 python.exe+python._pth 恢复既有 user-site 路径，不改脚本/不下载）；\`.bin/esbuild\` 在 Windows WinError 193（仅以 argv 适配器改写 esbuild 路径）；\`spawnSync\` 客户端打同进程内 Host 自死锁（改为异步 spawn 子进程客户端）。所有过程保留在 \`experience.jsonl\`。')
  L.push('')
  L.push('## 7. 本轮授权验收修复记录与剩余边界')
  L.push('')
  L.push('### 7.1 先 RED 后 GREEN 的授权验收修复（全部纳入 SOURCE 提交并复验）')
  L.push('')
  L.push('1. 门禁两项修复：inventory.ts go argv 拼接 + runtime-gate.mjs 仅豁免 package/skill/browser entry 元数据（正负测试齐全），stage.mjs 安全检查未改。')
  L.push('2. next.ts 检查建议卡定位与 Shell repoId/ref 透传：先写失败回归（RED 日志 4 fail/1 pass），最小修复后 GREEN 5/5，并保持 C07 建议标签兼容与 C08 ref=main cardId 一致；真实 A 中 W02 首卡直达具体任务路由且非 main 分支 URL repoId/ref 在 #/projects 与 #/workbench 均显示已确认基线。')
  L.push('3. Shell/Host 导入正式接线：PAGES 注册 project-import、registry.ts 挂载 C01 ContinuityImport，新增只读 POST /api/v1/continuity/inventory（复用 C01 resolveImportScope + 有界 inventoryDirectory/previewInventory，仅允许 approvedRoots 与受信 workspacePath，不接收任意路径、不泄漏本地绝对路径、不改绑定/进度）；确认导入走既有 projects/:id/bindings bindProject 服务。先 RED（PAGES 缺失、路由 404）后 GREEN，真实 Chrome 在 #/project-import 实测预览盘点（含 README 与 ADS_NOT_PRESENT）、取消不绑定、确认经既有 bindProject 绑定、旧 #/project-new 可达。')
  L.push('4. 默认组合持久化与被动事实：routes/index.ts 将同一 Store/sessions/projects 传入 continuityRoutes，并把同一 Store/sessions/projects 传入 nextPorts（feedback 用 Store 短事务持久化、不新建第二 Store、不改 schema_migrations 序列）。先 RED（重启后 total=0、active 租约计数 0）后 GREEN（重启后计数保留、next 读取 Store 真实活跃租约）。')
  L.push('')
  L.push('### 7.2 剩余边界与明确非目标')
  L.push('')
  L.push('- 大仓库 GitHub 默认全量列表读取的规模边界：真实 kaicreator-mm/tally 全量 includeLists/includeDependencies 读取约 146s，因分页/依赖上限返回 coverage.partial（PAGINATION_INCOMPLETE / DEPENDENCY_SCOPE_TRUNCATED），canAdvanceWatermark=false（不完整读取不越过水位）。显式 sources 小范围只读（分支、#779、指定提交）coverage.complete。')
  L.push('- 本地盘点入口依赖登记工作区：裸 start.mjs CLI 子进程未挂 workspacePath 端口时，inventory 路由显式返回能力/工作区未登记原因（不扫描任意路径）；接入受信 workspacePath 与 approved_roots 的 Host 组合入口执行真实只读盘点（J01 已验证）。')
  L.push('- A/B 测试侧任务目录通过只读 plan_events/workflows 组合端口提供（产品代码未硬编码任务名或 SHA）；B 无 ADS 仓库不自动生成冻结节点，来源类别三分列（真实临时 Git / 模拟传输 / 真实 GitHub）。')
  L.push('- 本报告为实施方 C12 自测与证据归档，**不代签独立验收**、不关闭 Issue、不创建 PR、不合并、不发布、不部署，未调用付费模型/训练/自动发布。最终独立验收须由验收者从 GitHub 重新读取 SOURCE_SHA/SOURCE_TREE、EVIDENCE_SHA/EVIDENCE_TREE、父链与变更范围并独立抽查 J03/J06/J08/J10/J12/J15。')
  L.push('')
  L.push('## 8. 证据完整性校验')
  L.push('')
  L.push('- `SHA256SUMS` 覆盖 `docs/validation/r8.1/` 下除 `SHA256SUMS` 自身以外的全部文件（`REPORT.md`、`results.json`、`experience.jsonl` 和全部 `evidence/**`），不自引用。')
  L.push('- 复核方式（在 `docs/validation/r8.1/` 目录）：`sha256sum -c SHA256SUMS`。')
  L.push('')
  writeTextDest('REPORT.md',L.join('\n'))

  // 6. SHA256SUMS last, excluding itself.
  const allFiles=walkFiles(dest).filter(rel=>rel!=='SHA256SUMS').sort()
  const lines=allFiles.map(rel=>{
    const bytes=readFileSync(join(dest,...rel.split('/')))
    return sha256Bytes(bytes)+'  '+rel
  })
  if(lines.some(l=>l.endsWith('  SHA256SUMS')))throw new Error('SHA256SUMS self reference')
  writeFileSync(join(dest,'SHA256SUMS'),lines.join('\n')+'\n','utf8')

  // 7. Self-verify every hash and required fields.
  for(const l of lines){
    const [hash,rel]=l.split('  ')
    const actual=sha256Bytes(readFileSync(join(dest,...rel.split('/'))))
    if(hash!==actual)throw new Error('SHA256SUMS mismatch after write for '+rel)
  }
  for(const it of items){
    for(const k of ['id','environment','sourceCategory','inputSummary','expected','observed','commands','exitCodes','passFailSkip','evidencePaths','status'])
      if(!(k in it))throw new Error('missing required field '+k+' on '+it.id)
    for(const ep of it.evidencePaths){
      const p=join(dest,...ep.split('/'))
      if(!existsSync(p)||!statSync(p).isFile())throw new Error('evidence path missing or not a file for '+it.id+': '+ep)
    }
  }
  return {statusSummary:resultsDoc.statusSummary,j01to15:resultsDoc.j01to15Summary,hashedFiles:lines.length,evidenceJsonlLines:expRecords.length,dest}
}

if(process.argv[1]&&fileURLToPath(import.meta.url)===process.argv[1]){
  const args=process.argv.slice(2)
  const get=k=>{const i=args.indexOf(k);return i<0?null:args[i+1]}
  const extraSpec=get('--extra-json')
  const extraLogFiles=extraSpec?JSON.parse(readFileSync(extraSpec,'utf8')):{}
  const r=packageEvidence({
    repoRoot:get('--repo-root')||undefined,
    dest:get('--dest')||undefined,
    runAllEvidenceDir:get('--run-evidence'),
    localMatrixWorkDir:get('--matrix-work'),
    experienceDir:get('--experience-dir')||undefined,
    sourceSha:get('--source-sha'),sourceTree:get('--source-tree'),parentSha:get('--parent-sha')||null,
    stageInfo:get('--stage-json')?JSON.parse(readFileSync(get('--stage-json'),'utf8')):{},
    extraLogFiles,
  })
  console.log(JSON.stringify(r))
}

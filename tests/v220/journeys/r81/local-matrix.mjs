// R8.1 C12 (#780) local verification matrix runner (committed script for reproducible pre/post SOURCE runs).
// Runs C01–C11 exact L3 commands, C12 tests, 4 package tsc checks, Web npm test/build, registered verify.mjs
// targets (W01/W02/W04/W06/W10), unregistered R8/C12 contract probes, R8 node tests and affected node regressions,
// real cutover smokes (unmodified scripts), 8 R8/Wxx browser scripts (esbuild argv adapter only), and real stage.mjs.
// Never impersonates unregistered IDs. Build/test child env excludes GitHub tokens.
import {spawnSync} from 'node:child_process'
import {existsSync,mkdirSync,writeFileSync,cpSync} from 'node:fs'
import {join,resolve} from 'node:path'
import {fileURLToPath,pathToFileURL} from 'node:url'

const root=resolve(fileURLToPath(new URL('./',import.meta.url)),'../../../..')
const args=process.argv.slice(2)
const get=k=>{const i=args.indexOf(k);return i<0?null:args[i+1]}
const workDir=get('--work')||join(root,'..','..','_tmp','local-matrix-work')
const logsDir=join(workDir,'logs')
mkdirSync(logsDir,{recursive:true})

const node=process.execPath
const {npmCli}=await import(pathToFileURL(join(root,'scripts/v220/npm-cli.mjs')).href)
const {childEnv}=await import(pathToFileURL(join(root,'scripts/v220/verify-env.mjs')).href)
const npm=npmCli(node)
const CHROME=process.env.CHROMIUM_PATH||'C:/Program Files/Google/Chrome/Application/chrome.exe'

// Isolated-env Python user-site helper (python.exe + python._pth) for unmodified smoke.mjs --browser.
const pyShimDir=join(workDir,'pyshim')
mkdirSync(pyShimDir,{recursive:true})
if(process.platform==='win32'&&!existsSync(join(pyShimDir,'python.exe'))){
  const pyExe=process.env.PYTHON_EXE||'C:\\Python314\\python.exe'
  if(existsSync(pyExe)){
    cpSync(pyExe,join(pyShimDir,'python.exe'))
    const userSite=join(process.env.USERPROFILE||'','AppData/Roaming/Python/Python314/site-packages').replaceAll('\\','/')
    writeFileSync(join(pyShimDir,'python._pth'),[
      'C:\\Python314\\python314.zip','C:\\Python314\\DLLs','C:\\Python314\\Lib','C:\\Python314',userSite,
    ].join('\r\n')+'\r\n')
  }
}

const rows=[]
function parseTap(text){
  const pick=k=>{const m=new RegExp('(?:^|\\n)(?:#|ℹ)\\s*'+k+'\\s+(\\d+)').exec(text);return m?Number(m[1]):null}
  return {tests:pick('tests'),pass:pick('pass'),fail:pick('fail'),skipped:pick('skipped'),cancelled:pick('cancelled')}
}
const envLabel=`win32 ${process.arch} native, Node ${process.version}`

function step({id,inputSummary,expected,cmd,args,cwd=root,timeoutMs=480000,sourceCategory='local-node-test',extraEnv={},pyShim=false,validate}){
  const t0=Date.now()
  const env={...childEnv(),CHROMIUM_PATH:CHROME,PYTHONIOENCODING:'utf-8',...extraEnv}
  if(pyShim)env.PATH=pyShimDir+';'+env.PATH
  const r=spawnSync(cmd,args,{cwd,env,encoding:'utf8',timeout:timeoutMs,maxBuffer:64*1024*1024,windowsHide:true,shell:false})
  const dur=Date.now()-t0
  const stdout=r.stdout||'',stderr=r.stderr||''
  writeFileSync(join(logsDir,id+'.stdout.log'),stdout,'utf8')
  writeFileSync(join(logsDir,id+'.stderr.log'),stderr,'utf8')
  const tap=parseTap(stdout+'\n'+stderr)
  let reportJson=null
  for(const line of stdout.trim().split(/\r?\n/).reverse()){
    const s=line.trim()
    if(s.startsWith('{')&&s.endsWith('}')){try{const j=JSON.parse(s);if(j&&typeof j==='object'&&'exitCode' in j){reportJson=j;break}}catch{}}
  }
  let pass,fail,skip,exitCodes,observed
  if(reportJson&&typeof reportJson.discovered==='number'){
    pass=reportJson.passed;fail=reportJson.failed;skip=reportJson.skipped
    exitCodes=[reportJson.exitCode??r.status,...(reportJson.checks||[]).map(c=>c.exit).filter(x=>typeof x==='number')]
    observed={verifyMode:reportJson.mode,reason:reportJson.reason,discovered:reportJson.discovered,checks:reportJson.checks||null}
  }else if(tap.tests!==null){
    pass=tap.pass??0;fail=tap.fail??0;skip=tap.skipped??0
    exitCodes=[r.status??-1]
    observed={...tap,durationMs:dur}
  }else{
    pass=(r.status===0)?1:0;fail=(r.status===0)?0:1;skip=0
    exitCodes=[r.status??-1]
    observed={lastStdoutLine:stdout.trim().split(/\r?\n/).at(-1)?.slice(0,300)||'',durationMs:dur,stdoutBytes:stdout.length}
  }
  if(validate){
    const v=validate(r.status,reportJson,tap,stdout,stderr)
    pass=v.pass;fail=v.fail;skip=v.skip??0;observed={...observed,...v.observed};if(v.exitCodes)exitCodes=v.exitCodes
  }
  if(r.signal||r.error)observed={...observed,signal:r.signal||null,spawnError:r.error?String(r.error.message||r.error):null}
  const rowStatus=(fail===0&&skip===0)?'PASS':'FAIL'
  rows.push({
    id,environment:envLabel,sourceCategory,inputSummary,expected,observed,commands:[[cmd,...args].join(' ')],
    exitCodes,passFailSkip:{pass,fail,skip},status:rowStatus,_logs:[id+'.stdout.log',id+'.stderr.log'],
  })
  writeFileSync(join(workDir,'local-matrix.json'),JSON.stringify(rows,null,2),'utf8')
  console.log(`${id} status=${rowStatus} exit=${r.status} pass=${pass} fail=${fail} skip=${skip} ms=${dur}`)
}

const tscCandidates=[
  join(root,'apps/tally-web/node_modules/typescript/bin/tsc'),
  join(root,'apps/tally-host/node_modules/typescript/bin/tsc'),
  join(root,'packages/tally-engineering-business/node_modules/typescript/bin/tsc'),
]
const tsc=tscCandidates.find(p=>existsSync(p))
for(const [id,pkg] of [['tsc-contracts','packages/tally-contracts'],['tsc-business','packages/tally-engineering-business'],['tsc-host','apps/tally-host'],['tsc-web','apps/tally-web']]){
  step({id,inputSummary:`${pkg} tsconfig.json`,expected:'tsc --noEmit exit 0',cmd:node,args:[tsc,'--noEmit','-p',join(root,pkg,'tsconfig.json')],timeoutMs:240000,sourceCategory:'typecheck-tsc',
    validate:(code)=>({pass:code===0?1:0,fail:code===0?0:1,observed:{exitCode:code}})})
}
step({id:'web-npm-test',inputSummary:'apps/tally-web npm run test',expected:'Web unit tests all pass, 0 fail, 0 skip',cmd:node,args:[npm,'run','test'],cwd:join(root,'apps/tally-web'),sourceCategory:'web-unit-tests'})
step({id:'web-npm-build',inputSummary:'apps/tally-web npm run build (production registry build)',expected:'production build exit 0',cmd:node,args:[npm,'run','build'],cwd:join(root,'apps/tally-web'),sourceCategory:'web-production-build',
  validate:(code)=>({pass:code===0?1:0,fail:code===0?0:1,observed:{exitCode:code}})})

for(const id of ['W01','W02','W04','W06','W10']){
  step({id:'verify-'+id,inputSummary:`node scripts/v220/verify.mjs --task ${id} (registered in targets.json)`,expected:'probe node tests and package checks PASS (exitCode 0, SOURCE_CHECKS_PASSED)',cmd:node,args:[join(root,'scripts/v220/verify.mjs'),'--task',id],sourceCategory:'verify.mjs-registered-target',timeoutMs:600000})
}
step({id:'verify-R8-unregistered-contract',inputSummary:'node scripts/v220/verify.mjs --task R8 (R8 not in targets.json)',expected:'exit 2 UNKNOWN_TASK; C12 runs R8 via direct node --test instead of impersonating an old ID',cmd:node,args:[join(root,'scripts/v220/verify.mjs'),'--task','R8'],sourceCategory:'verify.mjs-boundary-check',
  validate:(code,rep)=>({pass:code===2&&rep?.reason==='UNKNOWN_TASK'?1:0,fail:(code===2&&rep?.reason==='UNKNOWN_TASK')?0:1,observed:{exitCode:code,reason:rep?.reason},exitCodes:[code??-1]})})
step({id:'verify-C12-unregistered-contract',inputSummary:'node scripts/v220/verify.mjs --task C12 (Cxx not in targets.json)',expected:'exit 2 UNKNOWN_TASK; C12 never impersonates an old task ID',cmd:node,args:[join(root,'scripts/v220/verify.mjs'),'--task','C12'],sourceCategory:'verify.mjs-boundary-check',
  validate:(code,rep)=>({pass:code===2&&rep?.reason==='UNKNOWN_TASK'?1:0,fail:(code===2&&rep?.reason==='UNKNOWN_TASK')?0:1,observed:{exitCode:code,reason:rep?.reason},exitCodes:[code??-1]})})

for(let i=1;i<=11;i++){
  const id='C'+String(i).padStart(2,'0')
  step({id:'local-'+id,inputSummary:`node --test "tests/v220/nodes/R81/${id}/*.test.mjs" (L3 local command)`,expected:'all tests pass, 0 fail, 0 skip',cmd:node,args:['--test',`tests/v220/nodes/R81/${id}/*.test.mjs`],sourceCategory:'R81-local-node-test',timeoutMs:480000})
}
step({id:'local-C12',inputSummary:'node --test "tests/v220/nodes/R81/C12/*.test.mjs" (C12 new tests incl. gate +/- tests, domain/Store checks, staged install/CLI/MCP/Chrome, acceptance fix regressions)',expected:'all C12 tests pass, 0 fail, 0 skip',cmd:node,args:['--test','tests/v220/nodes/R81/C12/*.test.mjs'],sourceCategory:'R81-C12-node-tests',timeoutMs:900000})

step({id:'R8-node-tests',inputSummary:'node --test "tests/v220/nodes/R8/*.test.mjs" (R8 direct, unregistered in targets.json)',expected:'R8 node tests 5/5 pass',cmd:node,args:['--test','tests/v220/nodes/R8/*.test.mjs'],sourceCategory:'R8-node-regression'})
step({id:'R8-W01-W02-W04-W06-W10-node-sum',inputSummary:'Aggregate node test counts from verify probe results W01+W02+W04+W06+W10 plus R8 node tests',expected:'historical R8 128/129 missing-W02 package gap resolved on current tree with original SDK tgz; historical denominator recorded separately',cmd:node,args:['--input-type=module','-e','console.log("aggregate derived from recorded probe results")'],sourceCategory:'derived-aggregate',
  validate:()=>{
    const ids=['verify-W01','verify-W02','verify-W04','verify-W06','verify-W10']
    let p=0,f=0,s=0
    for(const id of ids){const r=rows.find(x=>x.id===id);p+=r.passFailSkip.pass;f+=r.passFailSkip.fail;s+=r.passFailSkip.skip}
    const r8=rows.find(x=>x.id==='R8-node-tests')
    const totalP=p+r8.passFailSkip.pass,totalF=f+r8.passFailSkip.fail,totalS=s+r8.passFailSkip.skip
    return {pass:totalP,fail:totalF,skip:totalS,exitCodes:[totalF===0?0:1],observed:{wProbePassed:p,wProbeSum:ids.map(id=>rows.find(x=>x.id===id).passFailSkip.pass).join('+'),r8NodePassed:r8.passFailSkip.pass,totalPassed:totalP,totalFail:totalF,totalSkip:totalS,historicalR8Reference:'128/129 node (missing W02 tgz on historical run), Web 167/167, browser scripts 8/8 — historical numbers preserved unchanged'}}
  }})

for(const [id,files,label] of [
  ['reg-A02',['tests/v220/nodes/A02/*.test.mjs'],'contracts A02 root surface'],
  ['reg-A01',['tests/v220/nodes/A01/*.test.mjs'],'A01 runtime-gate contract tests'],
  ['reg-H04',['tests/v220/nodes/H04/*.test.mjs'],'H04 GitHub adapters'],
  ['reg-K03',['tests/v220/nodes/K03/*.test.mjs'],'K03 migrations tail order'],
  ['reg-M01',['tests/v220/nodes/M01/migrations.test.mjs','tests/v220/nodes/M01/install.test.mjs','tests/v220/nodes/M01/local-launcher.test.mjs'],'M01 migrations/install/launcher (cutover fence)'],
]){
  step({id,inputSummary:label,expected:'affected node regression passes',cmd:node,args:['--test',...files],sourceCategory:'affected-node-regression'})
}
step({id:'reg-business-unit',inputSummary:'packages/tally-engineering-business npm test (unit test/*.test.mjs)',expected:'business unit tests all pass',cmd:node,args:[npm,'test'],cwd:join(root,'packages/tally-engineering-business'),sourceCategory:'business-unit-regression'})

step({id:'cutover-smoke-real-stage',inputSummary:'node tests/v220/cutover/smoke.mjs (calls unmodified stage.mjs + staged start.mjs child)',expected:'real stage, integrity pin, init/open, drift refusal PASS',cmd:node,args:['tests/v220/cutover/smoke.mjs'],sourceCategory:'cutover-smoke-real-stage',pyShim:true})
step({id:'cutover-smoke-browser-real-stage',inputSummary:'node tests/v220/cutover/smoke.mjs --browser (real stage + staged child + Chrome first-run journey; env shim only supplies Python user-site path stripped by isolatedEnv)',expected:'unmodified smoke.mjs --browser exit 0 with driftRefused and FIRST_RUN journey pass',cmd:node,args:['tests/v220/cutover/smoke.mjs','--browser'],sourceCategory:'cutover-smoke-real-stage-browser',pyShim:true,timeoutMs:360000,
  validate:(code,_r,_t,stdout,stderr)=>({pass:code===0?1:0,fail:code===0?0:1,observed:{exitCode:code,resultLine:stdout.trim().split(/\r?\n/).filter(l=>l.startsWith('{')).at(-1)||null,envShimNote:'PATH python.exe copy with python._pth pointing to existing user-site Playwright only; isolatedEnv and smoke scripts unmodified'},exitCodes:[code??-1]})})

for(const s of ['W02/browser','W02/project-create-browser','W02/settings-preferences-browser','W04/browser','W06/browser','W10/browser','R8/browser','R8/production']){
  const slug=s.replaceAll('/','-')
  step({id:'browser-'+slug,inputSummary:`python tests/v220/nodes/${s}.py via win_esbuild_runner.py (only .bin/esbuild argv[0] rewritten for Win32)`,expected:'Chromium script exit 0 on real Chrome',cmd:'python',args:[join(root,'tests/v220/journeys/r81/win_esbuild_runner.py'),join(root,`tests/v220/nodes/${s}.py`)],sourceCategory:'browser-script-regression-real-chrome',timeoutMs:180000,
    validate:(code)=>({pass:code===0?1:0,fail:code===0?0:1,observed:{exitCode:code},exitCodes:[code??-1]})})
}

const stageOut=join(workDir,'stage-out-final')
step({id:'stage-mjs-final',inputSummary:`node scripts/v220/package/stage.mjs ${stageOut} (fresh OUT)`,expected:'RUNTIME_GATE PASS, integrity pin emitted, exit 0',cmd:node,args:[join(root,'scripts/v220/package/stage.mjs'),stageOut],sourceCategory:'real-stage-gate',timeoutMs:300000})

const gitOut=(args)=>{const r=spawnSync('git',args,{cwd:root,encoding:'utf8',shell:false,windowsHide:true});return r.status===0?String(r.stdout).trim():null}
const headSha=gitOut(['rev-parse','HEAD']),sourceTree=gitOut(['rev-parse','HEAD^{tree}'])
writeFileSync(join(workDir,'local-matrix.json'),JSON.stringify(rows,null,2),'utf8')
const summary={total:rows.length,passRows:rows.filter(r=>r.status==='PASS').length,failRows:rows.filter(r=>r.status!=='PASS').map(r=>({id:r.id,status:r.status,exitCodes:r.exitCodes,observed:r.observed})),headSha,sourceTree}
writeFileSync(join(workDir,'local-matrix-summary.json'),JSON.stringify(summary,null,2),'utf8')
console.log(JSON.stringify(summary))
process.exitCode=summary.failRows.length===0?0:1

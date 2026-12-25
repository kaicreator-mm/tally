// R8.1 C12 (#780) unified staged acceptance runner: one actual stage.mjs OUT shared by A, B and J01–J15.
// Usage: node tests/v220/journeys/r81/run-all.mjs --work <workDir> --evidence <evidenceDir>
import {mkdirSync,writeFileSync} from 'node:fs'
import {join} from 'node:path'
import {spawnSync} from 'node:child_process'
import {fileURLToPath} from 'node:url'
import {REPO_ROOT,makeWorkDir,writeJson} from './lib/common.mjs'
import {stageProduction} from './lib/staged-harness.mjs'
import {runAcceptanceA} from './acceptance-a.mjs'
import {runAcceptanceB} from './acceptance-b.mjs'
import {runAllJourneys} from './journeys.mjs'

export async function runAllAcceptances(opts={}){
  const repoRoot=opts.repoRoot||REPO_ROOT
  const workDir=opts.workDir||makeWorkDir('r81-all-run-')
  const evidenceDir=opts.evidenceDir||join(workDir,'evidence')
  mkdirSync(evidenceDir,{recursive:true})

  const stageInfo=opts.stageInfo||stageProduction(repoRoot,join(workDir,'stage-out'),join(evidenceDir,'stage'))
  const out=stageInfo.out,pin=stageInfo.pin

  const b=await runAcceptanceB({out,pin,stageInfo,workDir:join(workDir,'b'),evidenceDir})
  writeJson(join(evidenceDir,'acceptance-b.json'),b)
  const a=await runAcceptanceA({out,pin,stageInfo,workDir:join(workDir,'a'),evidenceDir})
  writeJson(join(evidenceDir,'acceptance-a.json'),a)
  const j=await runAllJourneys({out,pin,stageInfo,workDir:join(workDir,'j'),evidenceDir,aResult:a,bResult:b})

  const jMain=j.rows.filter(r=>/^J\d{2}$/.test(r.id)).sort((x,y)=>x.id.localeCompare(y.id))
  const gitOut=(args)=>{const r=spawnSync('git',args,{cwd:repoRoot,encoding:'utf8',shell:false,windowsHide:true});return r.status===0?String(r.stdout).trim():null}
  const summary={
    headSha:gitOut(['rev-parse','HEAD']),sourceTree:gitOut(['rev-parse','HEAD^{tree}']),
    stage:stageInfo,
    A:{status:a.status,statusCounts:a.statusCounts||null,passFailSkip:a.passFailSkip},
    B:{status:b.status,passFailSkip:b.passFailSkip},
    JMain:{pass:jMain.filter(r=>r.status==='PASS').length,fail:jMain.filter(r=>r.status==='FAIL').length,rows:jMain.map(r=>({id:r.id,status:r.status,pass:r.passFailSkip.pass,fail:r.passFailSkip.fail}))},
    extraRows:j.rows.filter(r=>!/^J\d{2}$/.test(r.id)).map(r=>({id:r.id,status:r.status,pass:r.passFailSkip.pass,fail:r.passFailSkip.fail})),
  }
  summary.allPass=summary.A.status==='PASS'&&summary.B.status==='PASS'&&summary.JMain.fail===0&&summary.extraRows.every(r=>r.status==='PASS')
  writeJson(join(evidenceDir,'run-all-summary.json'),summary)
  return {a,b,j,summary}
}

if(process.argv[1]&&fileURLToPath(import.meta.url)===process.argv[1]){
  const args=process.argv.slice(2)
  const get=k=>{const i=args.indexOf(k);return i<0?null:args[i+1]}
  const work=get('--work')||makeWorkDir('r81-all-cli-')
  const evidence=get('--evidence')||join(work,'evidence')
  const r=await runAllAcceptances({workDir:work,evidenceDir:evidence})
  console.log(JSON.stringify(r.summary))
  process.exitCode=r.summary.allPass?0:1
}

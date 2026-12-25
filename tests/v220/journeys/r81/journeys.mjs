// R8.1 C12 (#780) J01–J15 orchestrator. Runs against ONE actual stage.mjs production OUT (pin verified).
import {mkdirSync} from 'node:fs'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {REPO_ROOT,makeWorkDir,writeJson,sha256} from './lib/common.mjs'
import {stageProduction} from './lib/staged-harness.mjs'
import {buildJContext,makeEvidenceWriter} from './lib/j-context.mjs'
import {runJ01,runJ02,runJ03,runJ04,runJ05,runJ06} from './lib/j01-j06.mjs'
import {runJ07,runJ08,runJ09,runJ10,runJ11,runJ12} from './lib/j07-j12.mjs'
import {runJ13,runJ14,buildJ15} from './lib/j13-j15.mjs'
import {makeJRow} from './lib/j-row.mjs'

export async function runAllJourneys(opts={}){
  const repoRoot=opts.repoRoot||REPO_ROOT
  const workDir=opts.workDir||makeWorkDir('r81-j-run-')
  const evidenceDir=opts.evidenceDir||join(workDir,'evidence')
  mkdirSync(evidenceDir,{recursive:true})
  const ew=makeEvidenceWriter(evidenceDir)

  let stageInfo=opts.stageInfo||null
  let out=opts.out,pin=opts.pin
  if(!out||!pin){
    stageInfo=stageProduction(repoRoot,join(workDir,'stage-out'),join(evidenceDir,'stage'))
    out=stageInfo.out;pin=stageInfo.pin
  }

  const seedFake=(await import('../../nodes/R81/C06/fixtures.mjs')).seedGitHubFake()
  const ctx=await buildJContext({out,pin,workDir,evidenceDir,seedFake})

  const rows=[]
  const persist=()=>{
    writeJson(join(evidenceDir,'journeys-results.json'),{stage:stageInfo||{out,pin},rows},[ctx.owner?.cookie,ctx.bob?.cookie,ctx.eve?.cookie])
  }

  const runGroup=async(label,fn)=>{
    try{
      const r=await fn(ctx,ew)
      if(Array.isArray(r))rows.push(...r)
      else rows.push(r)
    }catch(e){
      rows.push(makeJRow({
        id:label,environment:`Windows native Node ${process.version}`,sourceCategory:'staged',
        inputSummary:label+' group execution',expected:'group completes without uncaught harness exception',
        observed:{uncaughtError:String(e&&e.stack?e.stack:e).slice(0,1500)},pass:0,fail:1,status:'FAIL',
        evidencePaths:[],
      }))
    }
    persist()
  }

  try{
    await runGroup('J01',runJ01)
    await runGroup('J02',runJ02)
    await runGroup('J03',runJ03)
    await runGroup('J04',runJ04)
    await runGroup('J05',runJ05)
    await runGroup('J06',runJ06)
    await runGroup('J07',runJ07)
    await runGroup('J08',runJ08)
    await runGroup('J09',runJ09)
    await runGroup('J10',runJ10)
    await runGroup('J11',runJ11)
    await runGroup('J12',runJ12)
    await runGroup('J13',runJ13)
    await runGroup('J14',runJ14)
  }finally{
    await ctx.close()
  }

  // J15 uses A/B records from opts or from evidenceDir.
  let aResult=opts.aResult||null,bResult=opts.bResult||null
  const fs=await import('node:fs')
  if(!aResult&&fs.existsSync(join(evidenceDir,'acceptance-a.json')))aResult=JSON.parse(fs.readFileSync(join(evidenceDir,'acceptance-a.json'),'utf8'))
  if(!bResult&&fs.existsSync(join(evidenceDir,'acceptance-b.json')))bResult=JSON.parse(fs.readFileSync(join(evidenceDir,'acceptance-b.json'),'utf8'))
  rows.push(buildJ15({aResult,bResult,ctxPin:pin,environment:`Windows native Node ${process.version}, staged pin ${pin}`}))
  persist()

  return {stage:stageInfo||{out,pin},rows}
}

if(process.argv[1]&&fileURLToPath(import.meta.url)===process.argv[1]){
  const args=process.argv.slice(2)
  const get=k=>{const i=args.indexOf(k);return i<0?null:args[i+1]}
  const work=get('--work')||makeWorkDir('r81-j-cli-')
  const evidence=get('--evidence')||join(work,'evidence')
  let out=get('--out'),pin=get('--pin'),stageInfo=null
  if(!out||!pin){stageInfo=stageProduction(REPO_ROOT,join(work,'stage-out'),join(evidence,'stage'));out=stageInfo.out;pin=stageInfo.pin}
  const r=await runAllJourneys({out,pin,stageInfo,workDir:work,evidenceDir:evidence})
  const byId=id=>r.rows.filter(x=>x.id===id).map(x=>x.status)
  const pass=r.rows.filter(x=>x.status==='PASS').length,fail=r.rows.filter(x=>x.status==='FAIL').length
  console.log(JSON.stringify({pass,fail,total:r.rows.length,j01to15:Array.from({length:15},(_,i)=>'J'+String(i+1).padStart(2,'0')+':'+byId('J'+String(i+1).padStart(2,'0')).join('/'))}))
  process.exitCode=0 // J rows record per-row PASS/FAIL honestly; process exit 0 means orchestration completed and JSON written.
}

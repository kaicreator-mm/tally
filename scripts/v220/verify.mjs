import {spawnSync} from 'node:child_process'
import {readdirSync,readFileSync} from 'node:fs'
import {fileURLToPath} from 'node:url'
import {join,dirname,resolve} from 'node:path'
import {npmCli} from './npm-cli.mjs'
import {childEnv} from './verify-env.mjs'
const here = dirname(fileURLToPath(import.meta.url))
const root = resolve(here,'../..')
const targets = new Map(Object.entries(JSON.parse(readFileSync(join(here,'targets.json'),'utf8'))))

// source=true runs the task's own test files only and records package scripts as NOT_RUN.
export function verify(id,dir=root,node=process.execPath,{source=false}={}) {
  const report = {task:id,mode:source?'source':'full',discovered:0,passed:0,failed:0,skipped:0,checks:[],exitCode:2}
  function stop(reason) { return {...report,reason} }
  if (!targets.has(id)) return stop('UNKNOWN_TASK')
  if (process.versions.node.split('.')[0] !== '24') return stop('NODE_24_REQUIRED')
  const folder = join(dir,'tests/v220/nodes',id)
  let files
  try {
    files = readdirSync(folder,{withFileTypes:true,recursive:true})
      .filter(e=>e.isFile() && /\.test\.(mjs|ts)$/.test(e.name))
      .map(e=>join(e.parentPath,e.name)).sort()
  } catch(e) { return stop(e.code==='ENOENT'?'NO_TESTS':'DISCOVERY_FAILED') }
  if (!files.length) return stop('NO_TESTS')
  const env=childEnv()
  const child = spawnSync(node,[join(here,'probe.mjs'),...files],{
    encoding:'utf8',cwd:dir,timeout:id==='R82'?1800000:['R81'].includes(id)?900000:180000,env,stdio:['ignore','inherit','inherit','pipe']
  })
  report.checks.push({name:'node:test',exit:child.status})
  if (child.error) return stop(child.error.code==='ETIMEDOUT'?'TIMEOUT':'START_FAILED')
  let stats
  try { stats=JSON.parse(child.output[3]) } catch { return stop('NO_REPORT') }
  if (!stats) return stop('NO_REPORT')
  const {discovered,passed,failed,skipped,reason}=stats
  Object.assign(report,{discovered,passed,failed,skipped})
  if (child.status!==0 || reason!=='PASS' || !discovered || passed!==discovered || skipped || failed)
    return stop(reason==='PASS'?'PROCESS_FAILED':reason)
  for (const [pkg,script] of targets.get(id)) {
    const cwd=join(dir,pkg)
    const name=pkg+' '+script
    if(source){report.checks.push({name,status:'NOT_RUN'});continue}
    let manifest
    try { manifest=JSON.parse(readFileSync(join(cwd,'package.json'),'utf8')) }
    catch {return stop('MISSING_PACKAGE '+pkg)}
    if (!manifest.scripts?.[script]) return stop('MISSING_SCRIPT '+name)
    const npm=npmCli(node)
    if(!npm)return stop('MISSING_NPM')
    const check=spawnSync(node,[npm,'run',script],{cwd,env,stdio:'inherit',timeout:300000})
    report.checks.push({name,exit:check.status})
    if(check.status!==0)return stop('PACKAGE_FAILED')
  }
  return {...report,reason:'SOURCE_CHECKS_PASSED',exitCode:0}
}

// Packages CI can install from public lockfiles. Host and business need the private SDK,
// so their tasks are recorded NOT_RUN in a regular pipeline instead of guessed from failures.
export const CI_PACKAGES=new Set(['.','packages/tally-contracts','apps/tally-web'])
export const ciRunnable=id=>targets.get(id)?.every(([pkg])=>CI_PACKAGES.has(pkg))??false

export function verifyCi(dir=root,node=process.execPath) {
  const report={mode:'ci',ran:[],notRun:[],failed:[]}
  let ids
  try { ids=readdirSync(join(dir,'tests/v220/nodes'),{withFileTypes:true}).filter(e=>e.isDirectory()).map(e=>e.name).sort() }
  catch { return {...report,reason:'NO_TASKS',exitCode:2} }
  if(!ids.length) return {...report,reason:'NO_TASKS',exitCode:2}
  for(const id of ids) {
    if(!targets.has(id)){report.failed.push({id,reason:'UNKNOWN_TASK'});continue}
    if(!ciRunnable(id)){report.notRun.push({id,reason:'NEEDS_PRIVATE_SDK'});continue}
    const r=verify(id,dir,node,{source:true})
    const row={id,discovered:r.discovered,passed:r.passed,failed:r.failed,skipped:r.skipped,reason:r.reason}
    ;(r.exitCode===0?report.ran:report.failed).push(row)
  }
  if(!report.ran.length&&!report.failed.length) return {...report,reason:'NO_CI_RUNNABLE_TESTS',exitCode:2}
  return {...report,reason:report.failed.length?'CI_FAILED':'CI_SOURCE_CHECKS_PASSED',exitCode:report.failed.length?1:0}
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args=process.argv.slice(2)
  const taskAt=args.indexOf('--task')
  const id=taskAt<0?null:args[taskAt+1]
  const rest=args.filter((a,i)=>a!=='--source'&&i!==taskAt&&i!==taskAt+1)
  const report=process.argv.length===3&&args[0]==='--ci'?verifyCi(root)
    :taskAt>=0&&id&&!rest.length?verify(id,root,process.execPath,{source:args.includes('--source')}):{reason:'BAD_ARGS',exitCode:2}
  console.log(JSON.stringify(report))
  process.exitCode=report.exitCode
}

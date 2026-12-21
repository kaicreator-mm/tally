import test from 'node:test'
import assert from 'node:assert/strict'
import {spawnSync} from 'node:child_process'
import {tmpdir} from 'node:os'
import {fileURLToPath} from 'node:url'
import {dirname,join,resolve} from 'node:path'
import {mkdtempSync,mkdirSync,writeFileSync,rmSync} from 'node:fs'
import {verify,verifyCi,ciRunnable} from '../../../../scripts/v220/verify.mjs'
import {childEnv} from '../../../../scripts/v220/verify-env.mjs'

const entry=resolve(dirname(fileURLToPath(import.meta.url)),'../../../../scripts/v220/verify.mjs')
const header="import test from 'node:test';import assert from 'node:assert/strict';"
function fixture(t,code='',id='A02') {
  const dir=mkdtempSync(join(tmpdir(),'tally verify mode '))
  t.after(()=>rmSync(dir,{recursive:true,force:true}))
  const folder=join(dir,'tests/v220/nodes',id)
  mkdirSync(folder,{recursive:true})
  const file=join(folder,'fixture.test.mjs')
  if(code)writeFileSync(file,header+code)
  return {dir,file}
}
test('source mode runs the task tests and records package scripts as NOT_RUN',t=>{
  const {dir}=fixture(t,"test('one',()=>{})")
  assert.equal(verify('A02',dir).reason,'MISSING_PACKAGE packages/tally-contracts')
  const source=verify('A02',dir,process.execPath,{source:true})
  assert.deepEqual([source.exitCode,source.mode,source.discovered,source.passed,source.failed,source.skipped],[0,'source',1,1,0,0])
  assert.deepEqual(source.checks,[{name:'node:test',exit:0},{name:'packages/tally-contracts test',status:'NOT_RUN'}])
})
test('source mode still refuses a failing task test',t=>{
  const {dir}=fixture(t,"test('failure',()=>{throw Error('expected negative fixture')})")
  const r=verify('A02',dir,process.execPath,{source:true})
  assert.deepEqual([r.exitCode,r.reason,r.failed],[2,'TEST_FAILED',1])
})
test('build and test children never receive a GitHub token',t=>{
  const saved={github:process.env.GITHUB_TOKEN,gh:process.env.GH_TOKEN,keep:process.env.TALLY_FIXTURE_KEEP}
  process.env.GITHUB_TOKEN='fixture-write-token'
  process.env.GH_TOKEN='fixture-write-token'
  process.env.TALLY_FIXTURE_KEEP='1'
  t.after(()=>{for(const [key,value] of Object.entries({GITHUB_TOKEN:saved.github,GH_TOKEN:saved.gh,TALLY_FIXTURE_KEEP:saved.keep}))
    value===undefined?delete process.env[key]:process.env[key]=value})
  const {dir,file}=fixture(t)
  writeFileSync(file,header+"test('no token',()=>{assert.equal(process.env.GITHUB_TOKEN,undefined);assert.equal(process.env.GH_TOKEN,undefined);assert.equal(process.env.TALLY_FIXTURE_KEEP,'1')})")
  assert.deepEqual([childEnv().GITHUB_TOKEN,childEnv().GH_TOKEN,childEnv().TALLY_FIXTURE_KEEP],[undefined,undefined,'1'])
  assert.equal(verify('A02',dir,process.execPath,{source:true}).reason,'SOURCE_CHECKS_PASSED')
})
test('the CLI rejects unknown arguments and unknown tasks without dispatching',()=>{
  const run=(...args)=>spawnSync(process.execPath,[entry,...args],{encoding:'utf8'})
  const bogus=run('--task','A01','--bogus'),none=run(),unknown=run('--task','NOPE')
  assert.deepEqual([bogus.status,JSON.parse(bogus.stdout).reason],[2,'BAD_ARGS'])
  assert.deepEqual([none.status,JSON.parse(none.stdout).reason],[2,'BAD_ARGS'])
  assert.deepEqual([unknown.status,JSON.parse(unknown.stdout).reason],[2,'UNKNOWN_TASK'])
})
function tasks(t,...ids) {
  const dir=mkdtempSync(join(tmpdir(),'tally verify ci '))
  t.after(()=>rmSync(dir,{recursive:true,force:true}))
  for(const id of ids) {
    const folder=join(dir,'tests/v220/nodes',id)
    mkdirSync(folder,{recursive:true})
    writeFileSync(join(folder,'fixture.test.mjs'),header+"test('x',()=>{})")
  }
  return dir
}
test('CI mode runs what CI can install and records private-SDK tasks as NOT_RUN',t=>{
  assert.deepEqual(['A01','A02','A03','W01','H01','K01','NOPE'].map(ciRunnable),[true,true,true,true,false,false,false])
  const ok=verifyCi(tasks(t,'A02','H01','W01'))
  assert.deepEqual([ok.exitCode,ok.reason,ok.ran.map(r=>r.id),ok.notRun],[0,'CI_SOURCE_CHECKS_PASSED',['A02','W01'],[{id:'H01',reason:'NEEDS_PRIVATE_SDK'}]])
  const dir=tasks(t,'A02','H01')
  writeFileSync(join(dir,'tests/v220/nodes/H01/fixture.test.mjs'),header+"test('x',()=>{throw Error('would fail without the SDK')})")
  assert.equal(verifyCi(dir).exitCode,0)
  writeFileSync(join(dir,'tests/v220/nodes/A02/fixture.test.mjs'),header+"test('x',()=>{throw Error('expected negative fixture')})")
  const bad=verifyCi(dir)
  assert.deepEqual([bad.exitCode,bad.reason,bad.failed.map(r=>[r.id,r.reason])],[1,'CI_FAILED',[['A02','TEST_FAILED']]])
  mkdirSync(join(dir,'tests/v220/nodes/ZZ99'))
  assert.deepEqual(verifyCi(dir).failed.map(r=>[r.id,r.reason]),[['A02','TEST_FAILED'],['ZZ99','UNKNOWN_TASK']])
})
test('CI mode with no task or no runnable task never passes',t=>{
  const empty=mkdtempSync(join(tmpdir(),'tally verify ci '))
  t.after(()=>rmSync(empty,{recursive:true,force:true}))
  assert.deepEqual([verifyCi(empty).reason,verifyCi(empty).exitCode],['NO_TASKS',2])
  const host=tasks(t,'H01')
  assert.deepEqual([verifyCi(host).reason,verifyCi(host).exitCode],['NO_CI_RUNNABLE_TESTS',2])
  const cli=spawnSync(process.execPath,[entry,'--ci','--task','A01'],{encoding:'utf8'})
  assert.deepEqual([cli.status,JSON.parse(cli.stdout).reason],[2,'BAD_ARGS'])
})

test('review: mixed-case and numbered GitHub token variables are stripped on all hosts',()=>{
  assert.deepEqual(childEnv({GitHub_Token:'fixture',gh_enterprise_token:'fixture',GH_CI2_TOKEN:'fixture',Path:'bin'}),{Path:'bin'})
})

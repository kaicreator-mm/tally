// Offline rehearsal only. No inputs, no checkout edits, no SDK, no GitHub access.
import {createHash} from 'node:crypto'
import {spawnSync} from 'node:child_process'
import {mkdtempSync,rmSync,readFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'
import assert from 'node:assert/strict'

assert.equal(process.versions.node.split('.')[0],'24')
assert.equal(process.argv.length,2)
const pack=fileURLToPath(new URL('.',import.meta.url))
const dir=mkdtempSync(join(tmpdir(),'tally foundation '))
const env={...process.env,GIT_CEILING_DIRECTORIES:tmpdir(),GIT_TERMINAL_PROMPT:'0',npm_config_offline:'true'}
for(const name of Object.keys(env))if(/^GIT_(?:DIR|WORK_TREE|INDEX_FILE|COMMON_DIR)$|^TALLY_SDK_|^(?:GH|GITHUB)_TOKEN$|^NODE_OPTIONS$/i.test(name))delete env[name]
function call(cmd,args,expected=0,cwd=dir) {
  const res=spawnSync(cmd,args,{cwd,env,encoding:'utf8',timeout:90000})
  if(res.status!==expected)throw Error(cmd+' '+args[0]+' exit '+res.status+' '+(res.error?.code||res.stderr||res.stdout).slice(-500))
  return res.stdout
}
const read=p=>readFileSync(join(pack,p),'utf8')
const plan=JSON.parse(read('TASK_DAG.json'))
const sha=file=>createHash('sha256').update(readFileSync(file)).digest('hex')
const node=process.execPath
try{
  call('git',['init','-q'])
  let count=0
  for(const [id,n] of [['A01',7],['A02',4],['A03',4]]){
    const patch=id+'-starter.patch',path=join(pack,patch)
    assert(read('SHA256SUMS').split('\n').includes(sha(path)+'  teams-l3/'+patch))
    const allowed=plan.nodes.find(task=>task.id===id).writes
    const names=call('git',['apply','--numstat','-z',path]).split('\0').filter(Boolean)
    for(const row of names){
      const [added,removed,file]=row.split('\t')
      assert(Number(added)>0&&removed==='0')
      assert(allowed.some(w=>w.endsWith('/')?file.startsWith(w):file===w),file)
    }
    call('git',['apply','--check','--whitespace=error',path])
    call('git',['apply','--whitespace=error',path])
    if(id==='A01'){
      const targets=JSON.parse(readFileSync(join(dir,'scripts/v220/targets.json'),'utf8'))
      assert.deepEqual(Object.keys(targets).sort(),plan.nodes.map(n=>n.id).sort())
      call(node,['scripts/v220/verify.mjs','--task','../bad'],2)
      call(node,['scripts/v220/verify.mjs','--task','A02'],2)
    }
    if(id!=='A03'){
      const cwd=id==='A01'?dir:join(dir,'packages/tally-contracts')
      const lock=join(cwd,'package-lock.json'),before=sha(lock)
      const npm=['ci','--offline','--ignore-scripts','--no-audit','--no-fund']
      if(process.platform==='win32')call('cmd.exe',['/d','/c','npm.cmd',...npm],0,cwd)
      else call('npm',npm,0,cwd)
      assert.equal(sha(lock),before)
    }
    const code=id==='A01'?2:0
    const output=call(node,['scripts/v220/verify.mjs','--task',id],code)
    const r=JSON.parse(output.trimEnd().split(/\r?\n/).at(-1))
    assert.deepEqual([r.discovered,r.passed,r.failed,r.skipped,r.exitCode],[n,n,0,0,code])
    if(id==='A01'){
      assert(r.checks.some(c=>c.name==='. verify:sdk'&&c.exit===2))
      assert.equal(r.reason,'PACKAGE_FAILED')
    }
    count+=r.passed
    console.log(id,n,'tests',names.length,'files',id==='A01'?'expected SDK gate closed':'fixture only')
  }
  console.log('OFFLINE_STARTER_OK',count,'tests · NO TASK ACCEPTANCE')
}finally{rmSync(dir,{recursive:true,force:true})}

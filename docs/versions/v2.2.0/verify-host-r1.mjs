// Tally v2.2.0, R1. Read GitHub refs and test isolated candidates. Never dispatch, publish or merge.
import assert from 'node:assert/strict'
import {spawnSync} from 'node:child_process'
import {createHash} from 'node:crypto'
import {copyFileSync,existsSync,lstatSync,mkdirSync,mkdtempSync,readFileSync,rmSync,writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {dirname,join,resolve} from 'node:path'
const candidates=[
  {
    "id": "H05",
    "pr": 752,
    "sha": "acac260d0b1a01e02e6e12fc7713923276900912",
    "parent": "429a5fd0eee55fe4d515ad66a52057dd9076226c"
  },
  {
    "id": "H11",
    "pr": 750,
    "sha": "f37f72c8ccde04657cbb61a3c7a9ba2b55e7f75e",
    "parent": "0241742712949ac359b301feb66248f8f285a72d"
  },
  {
    "id": "H12",
    "pr": 748,
    "sha": "3e7d28376ffc476cb7d005ae769f45a925ce47d5",
    "parent": "1d1a36e2356769ebe8d06e52144f9847a669656e"
  }
]
const remote='https://github.com/kaicreator-mm/tally.git'
const name='dh-sdk-0.11.11-r4-exact.tar.gz'
const filename='kaicreator-domain-harness-0.11.11.tgz'
const sha256=path=>createHash('sha256').update(readFileSync(path)).digest('hex')
const digest='c3607b166123ffd32afa25377b418a3af0c77978e98b5f936760ec72a6bf0e81'
const coreDigest='5ea2a438f891cd7302b5e0764afa6bb35f341444166907e63ca48a233334e4d3'
const node=process.execPath
const npm=['node_modules/npm/bin/npm-cli.js','../lib/node_modules/npm/bin/npm-cli.js','../share/nodejs/npm/bin/npm-cli.js']
  .map(p=>resolve(dirname(node),p)).find(existsSync)
function verifyArchive(path){
  const s=lstatSync(path)
  assert(s.isFile()&&!s.isSymbolicLink()&&s.size===1521910,'BAD_ARCHIVE_SIZE')
  assert.equal(sha256(path),digest,'BAD_ARCHIVE_DIGEST')
}
const clean=(home)=>{
  const env={HOME:home,USERPROFILE:home,TMP:home,TEMP:home,TMPDIR:home,LANG:'C.UTF-8',GIT_CONFIG_NOSYSTEM:'1',
    GIT_TERMINAL_PROMPT:'0',NPM_CONFIG_USERCONFIG:join(home,'blank-npmrc'),NPM_CONFIG_CACHE:join(home,'npm-cache')}
  for(const k of ['PATH','SystemRoot','WINDIR','PATHEXT','ComSpec','LANG','TZ'])
    if(process.env[k])env[k]=process.env[k]
  return env
}
// Keep credential lookup only for the transport, and do not inherit a repository, index or hooks path.
function transport(input){
  const env={...input,GIT_TERMINAL_PROMPT:'0'}
  for(const k of Object.keys(env))if(/^GIT_(DIR|COMMON_DIR|WORK_TREE|INDEX_FILE|OBJECT_DIRECTORY|ALTERNATE_OBJECT_DIRECTORIES|NAMESPACE|QUARANTINE_PATH|CONFIG_PARAMETERS|CONFIG_COUNT|CONFIG_KEY_.*|CONFIG_VALUE_.*|TEMPLATE_DIR|SHALLOW_FILE|GRAFT_FILE)$/i.test(k))delete env[k]
  return env
}
function proof(id,output){
  const d=JSON.parse(output.trim().split(/\r?\n/).at(-1))
  assert(d.task===id&&d.mode==='full'&&d.reason==='SOURCE_CHECKS_PASSED'&&d.exitCode===0&&
    d.discovered===({H05:4,H11:6,H12:5})[id]&&d.passed===d.discovered&&d.failed===0&&d.skipped===0&&Array.isArray(d.checks)&&
    d.checks.every(k=>k.exit===0)&&['node:test','apps/tally-host test'].every(n=>d.checks.some(k=>k.name===n)),'NO_FULL_PROOF')
  return d
}
function run(exe,args,cwd,env,log){
  const r=spawnSync(exe,args,{cwd,env,encoding:'utf8',shell:false,windowsHide:true,timeout:600000,maxBuffer:32*1024*1024})
  if(log)writeFileSync(log,[r.stdout,r.stderr,'exit='+(r.status??'unavailable')].join('\n'),{flag:'wx',mode:0o600})
  if(r.error||r.status!==0)throw Error((r.error?.code??'EXIT_'+r.status)+' '+(log?log.split(/[\\/]/).at(-1):'setup'))
  return r.stdout.trim()
}
const args=process.argv.slice(2)
function selfTest(){
  const privateDir=mkdtempSync(join(tmpdir(),'tally-r1-test-'))
  try{
    const fake=join(privateDir,'bad')
    writeFileSync(fake,'invalid')
    assert.throws(()=>verifyArchive(fake),/BAD_ARCHIVE_SIZE/)
    writeFileSync(fake,Buffer.alloc(1521910))
    assert.throws(()=>verifyArchive(fake),/BAD_ARCHIVE_DIGEST/)
    assert.throws(()=>run(node,['-e','process.exitCode=2'],privateDir,clean(privateDir)),/EXIT_2/)
    assert.equal(Object.keys(clean(privateDir)).some(k=>/TOKEN|SECRET|CREDENTIAL|PASSWORD/i.test(k)),false)
    assert.equal(transport({GIT_DIR:'/other',GIT_WORK_TREE:'/other',git_index_file:'bad'}).GIT_DIR,undefined)
    const valid={task:'H05',mode:'full',reason:'SOURCE_CHECKS_PASSED',exitCode:0,discovered:4,passed:4,failed:0,skipped:0,
      checks:[{name:'node:test',exit:0},{name:'apps/tally-host test',exit:0}]}
    assert.deepEqual(proof('H05','log\n'+JSON.stringify(valid)+'\r\n'),valid)
    for(const [task,n] of [['H11',6],['H12',5]]){
      const other={...valid,task,discovered:n,passed:n}
      assert.deepEqual(proof(task,JSON.stringify(other)),other)
      assert.throws(()=>proof(task,JSON.stringify({...valid,task})),/NO_FULL_PROOF/)
    }
    for(const defect of [{task:'H12'},{mode:'source'},{exitCode:2},{skipped:1},{passed:0},{checks:[]},{checks:valid.checks.slice(0,1)}])
      assert.throws(()=>proof('H05',JSON.stringify({...valid,...defect})),/NO_FULL_PROOF/)
    assert.equal(new Set(candidates.map(x=>x.sha)).size,3)
    assert(candidates.every(c=>/^[a-f0-9]{40}$/.test(c.sha)&&/^[a-f0-9]{40}$/.test(c.parent)))
    console.log('SELF_TEST_PASS · no SDK qualification')
  }finally{rmSync(privateDir,{force:true,recursive:true})}
}
function main(){
  assert.equal(Number(process.versions.node.split('.')[0]),24,'NODE_24_REQUIRED')
  assert(npm,'BUNDLED_NPM_REQUIRED')
  if(args.length===1&&args[0]==='--self-test')return selfTest()
  assert(args.length<=1,'optional argument is a path to the approved archive')
  const out=mkdtempSync(join(tmpdir(),'tally-r1-report-'))
  const scratch=mkdtempSync(join(tmpdir(),'tally-r1-verify-'))
  const results=[]
  console.log('Private reports',out)
  try{
    const env=clean(scratch)
    writeFileSync(env.NPM_CONFIG_USERCONFIG,'')
    const version=run(node,[npm,'--version'],scratch,env)
    assert.equal(version,'11.19.0','APPROVED_NPM_REQUIRED')
    const supplied=args[0]||process.env.TALLY_SDK_ARCHIVE
    const archive=supplied?resolve(supplied):join(scratch,name)
    if(!supplied)run('rclone',['copyto','gdrive:DomainHarness/0.11.11/distribution/'+name,archive],scratch,process.env)
    verifyArchive(archive)
    for(const {id,pr,sha,parent} of candidates){
      const here=join(scratch,id)
      const row={id,pr,sha,node:process.versions.node,npm:version,platform:process.platform,arch:process.arch,status:'NOT_PROVEN'}
      results.push(row)
      try{
        mkdirSync(here)
        const git=(parts,fetch=false)=>run('git',['-c','core.autocrlf=false','-c','core.longpaths=true',...parts],here,fetch?transport(process.env):env)
        git(['init','--quiet'])
        // Only this fetch can use the caller's Git credential helper. No push remote is installed.
        git(['fetch','--no-tags','--depth=2',remote,'refs/pull/'+pr+'/head'],true)
        assert.equal(git(['rev-parse','FETCH_HEAD']),sha,'PR_CHANGED')
        assert.equal(git(['rev-parse','FETCH_HEAD^']),parent,'PARENT_CHANGED')
        git(['checkout','--quiet','--detach',sha])
        assert.equal(git(['rev-parse','HEAD']),sha)
        row.tree=git(['rev-parse','HEAD^{tree}'])
        const bundle=join(scratch,'bundle-'+id)
        run(node,['scripts/v220/sdk-extract.mjs',archive,bundle],here,env,join(out,id+'-extract.log'))
        const pkg=join(here,'apps/tally-host')
        const core=join(bundle,'packs',filename)
        assert.equal(sha256(core),coreDigest,'BAD_CORE')
        row.coreSha256=coreDigest
        const vendor=join(pkg,'dist/vendor')
        mkdirSync(vendor,{recursive:true})
        copyFileSync(core,join(vendor,filename))
        const lock=join(pkg,'package-lock.json'),original=sha256(lock)
        run(node,[npm,'ci','--ignore-scripts','--no-fund','--no-audit'],pkg,env,join(out,id+'-install.log'))
        assert.equal(sha256(lock),original,'LOCK_DRIFT')
        row.lockSha256=original
        const errors=[]
        try{run(node,[npm,'run','typecheck'],pkg,env,join(out,id+'-types.log'));row.types='PASS'}
        catch(e){errors.push(e.message);row.types='FAIL'}
        try{
          const result=run(node,['scripts/v220/verify.mjs','--task',id],here,env,join(out,id+'-verify.log'))
          row.checks=proof(id,result)
        }catch(e){errors.push(e.message)}
        assert.equal(git(['status','--porcelain']),'','WORKTREE_DRIFT')
        if(errors.length)throw Error(errors.join(' / '))
        row.status='HOST_TESTS_PASSED'
      }catch(e){row.error=e.message.split('\n')[0];process.exitCode=2}
      console.log(id,row.status)
    }
  }catch(e){console.error(e.message.split('\n')[0]);process.exitCode=2}
  finally{
    const summary={archiveSha256Expected:digest,createdAt:new Date().toISOString(),results,physical:'NOT_RUN',independentReview:'NOT_RUN',acceptance:false}
    writeFileSync(join(out,'report.json'),JSON.stringify(summary,null,2)+'\n',{flag:'wx',mode:0o600})
    rmSync(scratch,{recursive:true,force:true})
    console.log('HOST_CHECK_ONLY',results.filter(x=>x.status==='HOST_TESTS_PASSED').length+'/3')
  }
}
main()

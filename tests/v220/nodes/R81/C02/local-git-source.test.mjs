// R8.1 C02 local Git source over real temporary Git repositories (native read-only git CLI).
// Verifies staged/unstaged/untracked metadata without reading raw file bytes into observations,
// dirty vs committed separation, clean no-change incremental reads, fast-forward commit delta,
// force-push / non-fast-forward freeze, and strict refusal of unregistered or out-of-scope roots.
import test from 'node:test'
import assert from 'node:assert/strict'
import {spawnSync} from 'node:child_process'
import {mkdtempSync,writeFileSync,readFileSync,mkdirSync,existsSync,rmSync,statSync,chmodSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join,parse,dirname} from 'node:path'
import {readLocalGitSource,createLocalGitSource} from '../../../../../apps/tally-host/src/continuity/sources/index.ts'
import {observationFacts} from '../../../../../apps/tally-host/src/continuity/delta.ts'
import {parseObservation} from '../../../../../packages/tally-contracts/src/continuity/index.ts'

const SCOPE={projectId:'proj-1',versionId:'ver-1',repoId:'repo-1',ref:'main'}
const BASE_ENV={
  ...process.env,
  GIT_CONFIG_NOSYSTEM:'1',
  GIT_CONFIG_GLOBAL:process.platform==='win32'?'NUL':'/dev/null',
  GIT_TERMINAL_PROMPT:'0',
  LC_ALL:'C',
}

function git(cwd,args){
  const r=spawnSync('git',args,{cwd,encoding:'utf8',shell:false,env:BASE_ENV,timeout:15000})
  assert.equal(r.status,0,'git '+args.join(' ')+' failed: '+(r.stderr||r.error?.message||''))
  return r.stdout.trim()
}

function tempDir(t,prefix='tally-c02-git-'){
  const dir=mkdtempSync(join(tmpdir(),prefix))
  t.after(()=>{try{rmSync(dir,{recursive:true,force:true,maxRetries:20,retryDelay:50})}catch{}})
  return dir
}

function initRepo(t){
  const dir=tempDir(t)
  git(dir,['-c','init.defaultBranch=main','init'])
  git(dir,['config','user.name','C02 Local Test'])
  git(dir,['config','user.email','c02@example.test'])
  git(dir,['config','core.autocrlf','false'])
  git(dir,['config','commit.gpgsign','false'])
  mkdirSync(join(dir,'src'),{recursive:true})
  writeFileSync(join(dir,'.gitignore'),'ignored.log\nnode_modules/\n')
  writeFileSync(join(dir,'README.md'),'hello initial\n')
  writeFileSync(join(dir,'src','a.ts'),'export const a = 1\n')
  writeFileSync(join(dir,'package.json'),JSON.stringify({name:'fixture',private:true,type:'module',scripts:{prepare:'node -e "require(\'fs\').writeFileSync(\'PWNED_SCRIPT\',\'1\')"'}}))
  git(dir,['add','-A'])
  git(dir,['commit','-m','initial commit'])
  return dir
}

function portsFor(dir,overrides={}){
  return {
    workspacePath:(repoId,rootRef)=>repoId==='repo-1'&&rootRef==='ws-main'?dir:null,
    ...overrides,
  }
}

function assertValidLocalObservations(res,scope=SCOPE){
  const seen=new Set()
  for(const o of res.observations){
    const p=parseObservation(o)
    assert.equal(p.ok,true,'parseObservation failed: '+JSON.stringify(p)+' :: '+JSON.stringify(o))
    assert.ok(!seen.has(o.stableId),'duplicate stableId '+o.stableId)
    seen.add(o.stableId)
    assert.deepEqual(o.scope,scope)
    assert.equal(o.coverage.status,res.coverage.status)
  }
  assert.equal(res.coverage.status==='partial',res.coverage.gaps.length>0)
  assert.equal(res.canAdvanceWatermark,Boolean(res.watermarkCandidate))
  if(res.watermarkCandidate){
    assert.equal(res.watermarkCandidate.kind,'local')
    assert.equal(res.watermarkCandidate.sourceDigest,res.sourceDigest)
  }
}

const summaryOf=res=>res.observations.find(o=>o.sourceKind==='worktree'&&observationFacts(o).kind==='worktree')
const pathObs=(res,p)=>res.observations.find(o=>o.sourceKind==='worktree'&&observationFacts(o).path===p)

test('脏树: real worktree reports staged/unstaged/untracked metadata, keeps raw bytes in workspace and never mutates repo or runs hooks/scripts',async t=>{
  const dir=initRepo(t)
  const head=git(dir,['rev-parse','HEAD']),tree=git(dir,['rev-parse','HEAD^{tree}'])
  // Staged new file.
  writeFileSync(join(dir,'src','staged.ts'),'STAGED_SECRET_MARKER_9f8e7d\n')
  git(dir,['add','src/staged.ts'])
  // Unstaged modification of tracked file.
  writeFileSync(join(dir,'src','a.ts'),'UNSTAGED_SECRET_MARKER_1a2b3c\n')
  // Staged + further unstaged modification on the same file.
  writeFileSync(join(dir,'src','both.ts'),'both stage v1\n')
  git(dir,['add','src/both.ts'])
  writeFileSync(join(dir,'src','both.ts'),'BOTH_SECRET_MARKER_77aa\n')
  // Untracked and ignored files.
  mkdirSync(join(dir,'notes'),{recursive:true})
  writeFileSync(join(dir,'notes','untracked.txt'),'UNTRACKED_SECRET_MARKER_5g6h\n')
  writeFileSync(join(dir,'ignored.log'),'IGNORED_SECRET_MARKER\n')
  // Trap hook that git status could invoke if core.fsmonitor were not disabled.
  const hookPath=join(dir,'.git','hooks','fsmonitor')
  writeFileSync(hookPath,'#!/bin/sh\necho touched > PWNED_HOOK_MARKER.txt\n')
  try{chmodSync(hookPath,0o755)}catch{}

  const indexBefore=statSync(join(dir,'.git','index')).mtimeMs
  const res=await readLocalGitSource(portsFor(dir),{scope:SCOPE,alias:'ws-main'})
  assert.equal(res.coverage.status,'complete',JSON.stringify(res.diagnostics))
  assert.equal(res.canAdvanceWatermark,true)
  assert.equal(res.mappingFrozen,false)
  assert.equal(res.headSha,head)
  assert.equal(res.treeSha,tree)
  assert.equal(res.watermarkCandidate.headSha,head)
  assert.equal(res.watermarkCandidate.treeSha,tree)
  assertValidLocalObservations(res)

  const summary=summaryOf(res)
  assert.ok(summary,'worktree summary observation present')
  const sf=observationFacts(summary)
  assert.equal(sf.dirty,true)
  assert.equal(sf.committed,false)
  assert.equal(sf.headSha,head)
  assert.deepEqual(sf.untracked,['notes/untracked.txt'],'only non-ignored untracked files are listed')
  assert.ok(sf.staged.includes('src/staged.ts')&&sf.staged.includes('src/both.ts'),JSON.stringify(sf.staged))
  assert.ok(sf.unstaged.includes('src/a.ts')&&sf.unstaged.includes('src/both.ts'),JSON.stringify(sf.unstaged))
  assert.equal(sf.untracked.includes('ignored.log'),false)

  const stagedObs=pathObs(res,'src/staged.ts')
  assert.ok(stagedObs)
  assert.equal(stagedObs.sourceKind,'worktree')
  const stf=observationFacts(stagedObs)
  assert.equal(stf.staged,true)
  assert.equal(stf.unstaged,false)
  assert.equal(stf.untracked,false)
  assert.equal(stf.committed,false)
  assert.equal(observationFacts(pathObs(res,'src/a.ts')).unstaged,true)
  const bothF=observationFacts(pathObs(res,'src/both.ts'))
  assert.equal(bothF.staged,true)
  assert.equal(bothF.unstaged,true)
  assert.equal(observationFacts(pathObs(res,'notes/untracked.txt')).untracked,true)

  // Raw file contents stayed in the workspace: none of the secret markers appear anywhere in output.
  const serialized=JSON.stringify(res)
  for(const marker of ['STAGED_SECRET_MARKER_9f8e7d','UNSTAGED_SECRET_MARKER_1a2b3c','BOTH_SECRET_MARKER_77aa',
    'UNTRACKED_SECRET_MARKER_5g6h','IGNORED_SECRET_MARKER']){
    assert.ok(!serialized.includes(marker),'leaked raw file content: '+marker)
  }
  // Filesystem and git state byte-identical / untouched; index stat cache not rewritten.
  assert.equal(readFileSync(join(dir,'src','a.ts'),'utf8'),'UNSTAGED_SECRET_MARKER_1a2b3c\n')
  assert.equal(readFileSync(join(dir,'notes','untracked.txt'),'utf8'),'UNTRACKED_SECRET_MARKER_5g6h\n')
  assert.equal(git(dir,['rev-parse','HEAD']),head)
  assert.equal(git(dir,['symbolic-ref','HEAD']),'refs/heads/main')
  assert.equal(statSync(join(dir,'.git','index')).mtimeMs,indexBefore)
  assert.equal(existsSync(join(dir,'.git','FETCH_HEAD')),false)
  assert.equal(existsSync(join(dir,'PWNED_HOOK_MARKER.txt')),false,'fsmonitor hook never executed')
  assert.equal(existsSync(join(dir,'PWNED_SCRIPT')),false,'package scripts never executed')

  // Committing the dirty state makes the next read clean and advances HEAD.
  git(dir,['add','-A'])
  git(dir,['commit','-m','deliver work'])
  const next=await readLocalGitSource(portsFor(dir),{scope:SCOPE,alias:'ws-main',previous:res.watermarkCandidate})
  assert.equal(next.coverage.status,'complete')
  assert.equal(next.canAdvanceWatermark,true)
  assert.equal(observationFacts(summaryOf(next)).dirty,false)
  assert.equal(pathObs(next,'src/a.ts'),undefined,'clean file has no dirty worktree observation')
  assert.equal(observationFacts(summaryOf(next)).committedDelta.from,head)
  assert.ok(observationFacts(summaryOf(next)).committedDelta.commits.length>=1)
})

test('无变化: clean worktree incremental read at same HEAD is complete, deterministic and has zero commit delta',async t=>{
  const dir=initRepo(t)
  const head=git(dir,['rev-parse','HEAD'])
  const first=await readLocalGitSource(portsFor(dir),{scope:SCOPE,alias:'ws-main'})
  assert.equal(first.coverage.status,'complete')
  assert.equal(first.canAdvanceWatermark,true)
  assert.equal(observationFacts(summaryOf(first)).dirty,false)
  assertValidLocalObservations(first)

  const second=await readLocalGitSource(portsFor(dir),{scope:SCOPE,alias:'ws-main',previous:first.watermarkCandidate})
  assert.equal(second.coverage.status,'complete')
  assert.equal(second.canAdvanceWatermark,true)
  assert.equal(second.headSha,head)
  assert.equal(second.watermarkCandidate.headSha,head)
  assert.equal(second.sourceDigest,first.sourceDigest)
  assert.equal(second.observations.filter(o=>o.sourceKind==='commit').length,0)
  assert.equal(observationFacts(summaryOf(second)).dirty,false)
  assertValidLocalObservations(second)
})

test('local fast-forward delta reports committed range paths and commits without touching worktree',async t=>{
  const dir=initRepo(t)
  const base=git(dir,['rev-parse','HEAD'])
  const first=await readLocalGitSource(portsFor(dir),{scope:SCOPE,alias:'ws-main'})
  writeFileSync(join(dir,'src','feature.ts'),'export const feature = 42\n')
  git(dir,['add','src/feature.ts'])
  git(dir,['commit','-m','add feature'])
  const head=git(dir,['rev-parse','HEAD'])
  const res=await readLocalGitSource(portsFor(dir),{scope:SCOPE,alias:'ws-main',previous:first.watermarkCandidate})
  assert.equal(res.coverage.status,'complete',JSON.stringify(res.diagnostics))
  assert.equal(res.canAdvanceWatermark,true)
  assert.equal(res.mappingFrozen,false)
  assert.equal(res.baseSha,base)
  assert.equal(res.headSha,head)
  assert.equal(observationFacts(summaryOf(res)).dirty,false)
  const delta=observationFacts(summaryOf(res)).committedDelta
  assert.deepEqual(delta.commits,[head])
  assert.ok(delta.paths.includes('src/feature.ts'),JSON.stringify(delta))
  assert.ok(res.observations.some(o=>o.sourceKind==='commit'&&o.sourceRevision===head))
  assertValidLocalObservations(res)
})

test('强推: local history rewrite / non-ancestor previous HEAD freezes mapping and holds watermark on real repo',async t=>{
  const dir=initRepo(t)
  writeFileSync(join(dir,'src','first-line.ts'),'export const line = 1\n')
  git(dir,['add','src/first-line.ts'])
  git(dir,['commit','-m','line A'])
  const headA=git(dir,['rev-parse','HEAD'])
  const first=await readLocalGitSource(portsFor(dir),{scope:SCOPE,alias:'ws-main'})

  // Fixture rewrites branch to an unrelated sibling commit (source itself never resets).
  const base=git(dir,['rev-parse','HEAD~1'])
  git(dir,['checkout','-B','main',base])
  writeFileSync(join(dir,'src','rewrite.ts'),'export const rewritten = true\n')
  git(dir,['add','src/rewrite.ts'])
  git(dir,['commit','-m','rewritten B'])
  const headB=git(dir,['rev-parse','HEAD'])
  assert.notEqual(headB,headA)

  const res=await readLocalGitSource(portsFor(dir),{scope:SCOPE,alias:'ws-main',previous:first.watermarkCandidate})
  assert.equal(res.mappingFrozen,true)
  assert.equal(res.canAdvanceWatermark,false)
  assert.equal(res.watermarkCandidate,null)
  assert.equal(res.coverage.status,'partial')
  assert.ok(res.coverage.gaps.includes('NON_FAST_FORWARD'),JSON.stringify(res.coverage))
  assert.ok(res.diagnostics.some(d=>d.code==='NON_FAST_FORWARD'))
  assert.equal(res.baseSha,headA)
  assert.equal(res.headSha,headB)
  assert.equal(git(dir,['rev-parse','HEAD']),headB,'source never reset or moved HEAD')
  assertValidLocalObservations(res)
})

test('unregistered aliases and path-like aliases are refused before any git invocation or disk read',async t=>{
  const dir=initRepo(t)
  const seen=[]
  const wsPath=(repoId,rootRef)=>{seen.push(rootRef);return rootRef==='ws-main'?dir:null}
  const ports={workspacePath:wsPath}
  for(const badAlias of ['ws-missing','../other',dir,'a/b','a\\b','D:']){
    const res=await readLocalGitSource(ports,{scope:SCOPE,alias:badAlias})
    assert.equal(res.canAdvanceWatermark,false,badAlias)
    assert.equal(res.watermarkCandidate,null)
    assert.equal(res.coverage.status,'partial')
    assert.deepEqual(res.observations,[])
  }
  assert.ok(seen.every(r=>!r.includes('/')&&!r.includes('\\')&&!r.includes(':')),'path-like alias never reached workspace resolver: '+JSON.stringify(seen))
  // Factory form also honors the same boundary.
  const factory=createLocalGitSource(ports)
  assert.equal((await factory.read({scope:SCOPE,alias:'ws-missing'})).canAdvanceWatermark,false)
})

test('filesystem root, non-git dir, subdirectory root and branch mismatch are refused without advancing watermark',async t=>{
  const dir=initRepo(t)
  const rootDrive=parse(dir).root
  const rootRes=await readLocalGitSource(portsFor(dir,{workspacePath:()=>rootDrive}),{scope:SCOPE,alias:'ws-main'})
  assert.equal(rootRes.coverage.status,'partial')
  assert.ok(rootRes.coverage.gaps.includes('WORKSPACE_ROOT_REFUSED'))
  assert.equal(rootRes.canAdvanceWatermark,false)

  const plain=tempDir(t,'tally-c02-plain-')
  writeFileSync(join(plain,'secret.txt'),'not a git repo')
  const notGit=await readLocalGitSource(portsFor(plain),{scope:SCOPE,alias:'ws-main'})
  assert.equal(notGit.coverage.status,'partial')
  assert.ok(notGit.coverage.gaps.includes('NOT_A_GIT_WORKSPACE'))
  assert.equal(notGit.canAdvanceWatermark,false)

  // Registered subdirectory of a git repo must not read parent repo outside the registered root.
  const subRes=await readLocalGitSource(portsFor(join(dir,'src')),{scope:SCOPE,alias:'ws-main'})
  assert.equal(subRes.canAdvanceWatermark,false)
  assert.equal(subRes.coverage.status,'partial')
  assert.ok(subRes.coverage.gaps.includes('WORKSPACE_ROOT_MISMATCH'))

  // Branch mismatch: worktree on main but scope asks for another branch.
  git(dir,['branch','other-branch'])
  git(dir,['checkout','other-branch'])
  const mismatch=await readLocalGitSource(portsFor(dir),{scope:{...SCOPE,ref:'main'},alias:'ws-main'})
  assert.equal(mismatch.canAdvanceWatermark,false)
  assert.equal(mismatch.watermarkCandidate,null)
  assert.ok(mismatch.coverage.gaps.includes('REF_MISMATCH'))
  assert.equal(git(dir,['symbolic-ref','HEAD']),'refs/heads/other-branch')
  assertValidLocalObservations(mismatch)
})

test('unborn HEAD and failing git status produce explicit partial coverage without watermark advancement',async t=>{
  const dir=tempDir(t,'tally-c02-unborn-')
  git(dir,['-c','init.defaultBranch=main','init'])
  writeFileSync(join(dir,'draft.txt'),'unborn draft content secret')
  const unborn=await readLocalGitSource(portsFor(dir),{scope:SCOPE,alias:'ws-main'})
  assert.equal(unborn.headSha,null)
  assert.equal(unborn.canAdvanceWatermark,false)
  assert.equal(unborn.watermarkCandidate,null)
  assert.equal(unborn.coverage.status,'partial')
  assert.ok(unborn.coverage.gaps.includes('UNBORN_HEAD'))
  assert.ok(unborn.observations.some(o=>observationFacts(o).path==='draft.txt'))
  assert.ok(!JSON.stringify(unborn).includes('unborn draft content secret'))
  assertValidLocalObservations(unborn)

  // Injected fault on status command: no partial output is treated as complete.
  const realDir=initRepo(t)
  const failingPorts=portsFor(realDir,{
    runGit:(cwd,args)=>{
      if(args.includes('status'))return {status:128,stdout:'',stderr:'fatal: injected-secret-detail'}
      const r=spawnSync('git',args,{cwd,encoding:'utf8',shell:false,env:BASE_ENV})
      return {status:r.status,stdout:r.stdout??'',stderr:r.stderr??''}
    },
  })
  const failed=await readLocalGitSource(failingPorts,{scope:SCOPE,alias:'ws-main'})
  assert.equal(failed.coverage.status,'partial')
  assert.equal(failed.canAdvanceWatermark,false)
  assert.equal(failed.watermarkCandidate,null)
  assert.ok(!JSON.stringify(failed.diagnostics).includes('injected-secret-detail'))
  assertValidLocalObservations(failed)
})

test('default and wrapped runner only execute read-only git subcommands (no checkout/fetch/clean/reset/pull/push/commit)',async t=>{
  const dir=initRepo(t)
  writeFileSync(join(dir,'dirty.txt'),'dirty')
  const ran=[]
  const allowed=new Set(['rev-parse','status','symbolic-ref','merge-base','diff','log','ls-files','rev-list','show-toplevel'])
  const runGit=(cwd,args)=>{
    const sub=args.find(a=>!a.startsWith('-')&&a!=='--no-replace-objects'&&a!=='--no-optional-locks'&&!['core.fsmonitor=false','core.untrackedCache=false'].some(x=>args[args.indexOf(a)-1]==='-c'))
    // Collect the actual subcommand robustly by skipping global flags and -c pairs.
    let cmd=null
    for(let i=0;i<args.length;i++){
      if(args[i]==='-c'){i++;continue}
      if(args[i].startsWith('-'))continue
      cmd=args[i];break
    }
    ran.push(cmd)
    assert.ok(allowed.has(cmd),'forbidden git subcommand executed: '+cmd+' (full: '+JSON.stringify(args)+')')
    void sub
    const r=spawnSync('git',args,{cwd,encoding:'utf8',shell:false,env:BASE_ENV,timeout:15000})
    return {status:r.status,stdout:r.stdout??'',stderr:r.stderr??''}
  }
  const res=await readLocalGitSource(portsFor(dir,{runGit}),{scope:SCOPE,alias:'ws-main'})
  assert.equal(res.coverage.status,'complete',JSON.stringify(res.diagnostics))
  assert.ok(ran.length>=3)
  assert.ok(ran.every(c=>allowed.has(c)),JSON.stringify(ran))
})

// Build workspace: an independent, host-created directory per attempt with the validated files plus
// two host-owned files (package.json type=module marker so csv.js is ESM, and a provenance marker).
// Everything is committed with plain local git. There is no push, no remote and no network anywhere.
import {spawnSync} from 'node:child_process'
import {mkdirSync,writeFileSync,readdirSync,rmSync} from 'node:fs'
import {join} from 'node:path'
import {sha256,stableStringify} from './envelopes.ts'
import {SIM_KIND} from './prompts.ts'
import type {BuiltFile} from './types.ts'

export type GitOutcome={ok:boolean,commit?:string,tree?:string,reasons:string[]}

export function gitAvailable():boolean{
 const r=spawnSync('git',['--version'],{encoding:'buffer',timeout:10_000,shell:false})
 return !r.error&&r.status===0
}
function git(cwd:string,args:string[]):{status:number|null,stdout:Buffer,stderr:Buffer,failed:boolean}{
 const r=spawnSync('git',args,{cwd,encoding:'buffer',timeout:60_000,shell:false})
 return {status:r.status,stdout:r.stdout,stderr:r.stderr,failed:Boolean(r.error)||r.status!==0}
}
function text(b:Buffer){return b.toString('utf8').trim()}

// Directory must be absent or empty: the workspace is host property, never a shared or user dir.
export function prepareEmptyDir(dir:string):{ok:true}|{ok:false,reason:string}{
 let entries:string[]=[]
 try{entries=readdirSync(dir)}catch{/* absent is fine */}
 if(entries.length>0)return {ok:false,reason:'WORKSPACE_DIR_NOT_EMPTY'}
 mkdirSync(dir,{recursive:true})
 return {ok:true}
}
export function writeAttemptWorkspace(opts:{
  workspace:string,attempt:number,files:Record<string,string>,built:BuiltFile[],now:number,
}):{ok:true}|{ok:false,reasons:string[]}{
 const prepared=prepareEmptyDir(opts.workspace)
 if(!prepared.ok)return {ok:false,reasons:[prepared.reason]}
 try{
  for(const f of opts.built)writeFileSync(join(opts.workspace,f.path),Buffer.from(opts.files[f.path]!,'utf8'))
  writeFileSync(join(opts.workspace,'package.json'),JSON.stringify({name:'sim-'+SIM_KIND,private:true,type:'module'},null,2)+'\n')
  writeFileSync(join(opts.workspace,'.simulation-project.json'),stableStringify({
   kind:SIM_KIND,attempt:opts.attempt,createdAt:opts.now,host:'tally-host',
   files:opts.built.map(f=>({path:f.path,sha256:f.sha256})),
  })+'\n')
 }catch(err){return {ok:false,reasons:['WORKSPACE_WRITE_FAILED:'+(err instanceof Error?err.message:'io')]}}
 return {ok:true}
}

export function gitCommitWorkspace(workspace:string,message:string):GitOutcome{
 if(!gitAvailable())return {ok:false,reasons:['GIT_UNAVAILABLE']}
 const fail=(r:{stderr:Buffer},code:string):GitOutcome=>({ok:false,reasons:[code+':'+text(r.stderr).slice(0,300)]})
 let r=git(workspace,['-c','init.defaultBranch=main','init'])
 if(r.failed)return fail(r,'GIT_INIT_FAILED')
 r=git(workspace,['config','user.name','tally-simulation'])
 if(r.failed)return fail(r,'GIT_CONFIG_FAILED')
 r=git(workspace,['config','user.email','simulation@tally.local'])
 if(r.failed)return fail(r,'GIT_CONFIG_FAILED')
 // Byte-exact content in the object database: no line-ending or signing interference.
 r=git(workspace,['config','core.autocrlf','false'])
 if(r.failed)return fail(r,'GIT_CONFIG_FAILED')
 r=git(workspace,['config','commit.gpgsign','false'])
 if(r.failed)return fail(r,'GIT_CONFIG_FAILED')
 r=git(workspace,['config','core.fsmonitor','false'])
 if(r.failed)return fail(r,'GIT_CONFIG_FAILED')
 r=git(workspace,['add','-A'])
 if(r.failed)return fail(r,'GIT_ADD_FAILED')
 r=git(workspace,['commit','-m',message,'--quiet'])
 if(r.failed)return fail(r,'GIT_COMMIT_FAILED')
 const head=git(workspace,['rev-parse','HEAD'])
 if(head.failed)return fail(head,'GIT_REV_PARSE_FAILED')
 const tree=git(workspace,['rev-parse','HEAD^{tree}'])
 if(tree.failed)return fail(tree,'GIT_REV_PARSE_FAILED')
 const clean=git(workspace,['status','--porcelain'])
 if(clean.failed||text(clean.stdout).length>0)return {ok:false,reasons:['GIT_DIRTY_AFTER_COMMIT']}
 return {ok:true,commit:text(head.stdout),tree:text(tree.stdout),reasons:[]}
}

export function committedPaths(workspace:string):string[]{
 const r=spawnSync('git',['ls-tree','-r','--name-only','HEAD'],{cwd:workspace,encoding:'buffer',timeout:30_000,shell:false})
 return r.status===0&&!r.error?text(r.stdout).split('\n').filter(Boolean):[]
}
// Cold-reopen check: the recorded commit must still exist and resolve in the attempt's repository.
export function verifyCommit(workspace:string,commit:string):{ok:boolean}{
 if(!/^[0-9a-f]{40}$/.test(commit))return {ok:false}
 const r=spawnSync('git',['rev-parse','--verify','--quiet',commit+'^{commit}'],
  {cwd:workspace,encoding:'buffer',timeout:30_000,shell:false})
 return {ok:r.status===0&&!r.error&&text(r.stdout)===commit}
}
export function hasNoRemote(workspace:string):boolean{
 const r=spawnSync('git',['remote'],{cwd:workspace,encoding:'buffer',timeout:30_000,shell:false})
 return r.status===0&&!r.error&&text(r.stdout).length===0
}
export function removeDir(dir:string){rmSync(dir,{recursive:true,force:true})}
export {sha256,stableStringify}

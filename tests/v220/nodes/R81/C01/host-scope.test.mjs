import {tmpdir as systemTemp} from 'node:os'
import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdirSync,mkdtempSync,rmSync,realpathSync} from 'node:fs'
import {join,parse} from 'node:path'
import {
  resolveImportScope,importScopeView,cancelImportScope,assertWorkspaceContainment,
} from '../../../../../apps/tally-host/src/continuity/scope.ts'
import {Refusal} from '../../../../../apps/tally-host/src/ports/index.ts'

const BASE=process.env.C01_TMP_BASE||join(systemTemp(),'tally-i780-r81','c01-test-work')
const ORIGIN='http://127.0.0.1:4317'
mkdirSync(BASE,{recursive:true})

function setup(t,overrides={}){
  const dir=mkdtempSync(join(BASE,'host-'))
  const otherDir=mkdtempSync(join(BASE,'host-other-'))
  t.after(()=>{
    for(const d of [dir,otherDir]){try{rmSync(d,{recursive:true,force:true})}catch{/* ignore */}}
  })
  const binding={repoId:'r1',rootRef:'root-main',executor:'exec-1',environment:'local',revision:2,boundBy:'u0',boundAt:'2026-12-20T00:00:00.000Z'}
  const project={projectId:'p1',name:'Atlas',binding,revision:5,createdBy:'u0',createdAt:'2026-12-01T00:00:00.000Z',...overrides.project}
  const state={
    project,
    versions:overrides.versions??[{versionId:'v1',projectId:'p1',canonicalVersion:'v2.2.0',revision:1,createdBy:'u0',createdAt:'2026-12-01T00:00:00.000Z'}],
    access:'access' in overrides?overrides.access:'write',
    repos:{r1:{repoId:'r1',name:'org/atlas'},r2:{repoId:'r2',name:'other/atlas'},...overrides.repos},
    roots:{
      'r1:root-main':{repoId:'r1',rootRef:'root-main',label:'Main workspace'},
      'r1:root-other':{repoId:'r1',rootRef:'root-other',label:'Other approved workspace'},
      'r1:root-offline':{repoId:'r1',rootRef:'root-offline',label:'Offline workspace'},
      'r1:root-fsdisk':{repoId:'r1',rootRef:'root-fsdisk',label:'Root drive'},
      ...overrides.roots,
    },
    workspaceMap:{
      'r1:root-main':dir,
      'r1:root-other':otherDir,
      'r1:root-fsdisk':parse(dir).root,
      ...overrides.workspaceMap,
    },
    submitCalls:0,
    workspaceCalls:[],
  }
  const ports={
    projects:{
      find:async id=>id===state.project.projectId?state.project:null,
      versions:async id=>id===state.project.projectId?state.versions:[],
      access:async()=>state.access,
      submit:async()=>{state.submitCalls++;throw Error('preview must never submit project writes')},
    },
    repositories:{find:async id=>state.repos[id]??null},
    approvedRoots:{find:async(repoId,rootRef)=>state.roots[repoId+':'+rootRef]??null},
    workspacePath:(repoId,rootRef)=>{state.workspaceCalls.push([repoId,rootRef]);return state.workspaceMap[repoId+':'+rootRef]??null},
  }
  const ctx=(origin=ORIGIN,actor='user-1')=>({request:{method:'POST',path:'/api/v1/continuity/preview',origin},traceId:'trace-1',actor})
  return {state,ports,ctx,dir,otherDir,options:{origin:ORIGIN}}
}

async function refusalOf(promise){
  try{await promise}catch(e){
    assert.ok(e instanceof Refusal,'expected Refusal, got '+String(e&&e.stack||e))
    return e
  }
  throw new Error('expected promise to reject with Refusal')
}

test('bound project resolves continuity Scope with Host-injected actor and approved registered workspace, read-only',async t=>{
  const {state,ports,ctx,dir,options}=setup(t)
  const res=await resolveImportScope(ports,options,ctx(),{projectId:'p1',versionId:'v1',repoId:'r1',ref:'main'})
  assert.equal(res.bindingState,'BOUND')
  assert.equal(res.bindingChanged,false)
  assert.equal(res.scope.projectId,'p1')
  assert.equal(res.scope.versionId,'v1')
  assert.equal(res.scope.repoId,'r1')
  assert.equal(res.scope.ref,'main')
  assert.equal(res.scope.actor,'user-1')
  assert.equal(res.workspaceRoot,realpathSync(dir))
  assert.equal(res.binding.rootRef,'root-main')
  assert.equal(res.guidance.kind,'USE_EXISTING_BINDING')
  // Client view never carries a local filesystem path.
  const view=importScopeView(res)
  assert.equal('workspaceRoot' in view,false)
  assert.equal(JSON.stringify(view).includes(dir),false)
  // Cancel produces no binding and zero writes.
  const cancelled=cancelImportScope(res)
  assert.equal(cancelled.cancelled,true)
  assert.equal(cancelled.binding.rootRef,'root-main')
  assert.equal(state.submitCalls,0)
})

test('sessions port supplies authoritative actor and overrides ctx.actor; client actor field is refused',async t=>{
  const {ports,options,ctx}=setup(t)
  ports.sessions={
    live:async()=>({account:{accountId:'session-actor'}}),
    writer:async()=>({account:{accountId:'session-actor'}}),
  }
  const res=await resolveImportScope(ports,options,ctx(),{projectId:'p1',versionId:'v1',repoId:'r1',ref:'main'})
  assert.equal(res.scope.actor,'session-actor')
  const e=await refusalOf(resolveImportScope(ports,options,ctx(),{projectId:'p1',versionId:'v1',repoId:'r1',ref:'main',actor:'evil'}))
  assert.equal(e.code,'INVALID_INPUT')
  assert.equal(e.path,'actor')
})

test('untrusted or missing HTTP origin is refused before touching workspace registry or disk',async t=>{
  const {state,ports,ctx,options}=setup(t)
  for(const origin of ['http://evil.example',undefined,'http://127.0.0.1:9999']){
    const c={...ctx(),request:{...ctx().request,origin}}
    const e=await refusalOf(resolveImportScope(ports,options,c,{projectId:'p1',versionId:'v1',repoId:'r1',ref:'main'}))
    assert.equal(e.status,403)
    assert.equal(e.code,'ORIGIN_REFUSED')
  }
  assert.deepEqual(state.workspaceCalls,[])
  assert.equal(state.submitCalls,0)
})

test('client-supplied paths and path-like rootRef are refused; Host never scans caller directories',async t=>{
  const {state,ports,ctx,options}=setup(t)
  for(const extra of [{path:'D:/'},{workspaceRoot:'/'},{localPath:'C:\\'},{directory:'../../'}]){
    const e=await refusalOf(resolveImportScope(ports,options,ctx(),{projectId:'p1',versionId:'v1',repoId:'r1',ref:'main',...extra}))
    assert.equal(e.code,'INVALID_INPUT')
  }
  for(const rootRef of ['../other','D:/work','/abs','a/b','.','..']){
    const e=await refusalOf(resolveImportScope(ports,options,ctx(),{projectId:'p1',versionId:'v1',repoId:'r1',ref:'main',rootRef}))
    assert.equal(e.code,'INVALID_INPUT')
    assert.equal(e.path,'rootRef')
  }
  assert.deepEqual(state.workspaceCalls,[])
})

test('unknown version, missing access and cross-domain taskKey are refused with locatable reasons',async t=>{
  const {ports,ctx,options}=setup(t)
  let e=await refusalOf(resolveImportScope(ports,options,ctx(),{projectId:'p1',versionId:'missing-version',repoId:'r1',ref:'main'}))
  assert.equal(e.code,'VERSION_UNKNOWN')
  assert.equal(e.path,'versionId')
  e=await refusalOf(resolveImportScope(ports,options,ctx(),{projectId:'p1',versionId:'v1',repoId:'r1',ref:'main',
    taskKey:{projectId:'p1',versionId:'other-version',phase:'implementation',taskId:'t1'}}))
  assert.equal(e.code,'INVALID_INPUT')
  // No access to project -> 404 (same as nonexistent, per project rules).
  const noAccess=setup(t,{access:null})
  e=await refusalOf(resolveImportScope(noAccess.ports,noAccess.options,noAccess.ctx(),{projectId:'p1',versionId:'v1',repoId:'r1',ref:'main'}))
  assert.equal(e.status,404)
  assert.equal(e.code,'NOT_FOUND')
})

test('repository out-of-bounds, unknown repo, unapproved root, unregistered or filesystem-root workspace are refused',async t=>{
  const {ports,ctx,options}=setup(t)
  // Bound to r1; asking for r2 (even though r2 is a known repository) is out of scope for the binding.
  let e=await refusalOf(resolveImportScope(ports,options,ctx(),{projectId:'p1',versionId:'v1',repoId:'r2',ref:'main'}))
  assert.equal(e.code,'REPOSITORY_OUT_OF_SCOPE')
  assert.equal(e.path,'repoId')
  e=await refusalOf(resolveImportScope(ports,options,ctx(),{projectId:'p1',versionId:'v1',repoId:'r1',ref:'main',rootRef:'unapproved'}))
  assert.equal(e.code,'ROOT_NOT_APPROVED')
  assert.ok(e.actions.includes('approveRoot'))
  e=await refusalOf(resolveImportScope(ports,options,ctx(),{projectId:'p1',versionId:'v1',repoId:'r1',ref:'main',rootRef:'root-offline'}))
  assert.equal(e.code,'WORKSPACE_NOT_REGISTERED')
  e=await refusalOf(resolveImportScope(ports,options,ctx(),{projectId:'p1',versionId:'v1',repoId:'r1',ref:'main',rootRef:'root-fsdisk'}))
  assert.equal(e.code,'WORKSPACE_ROOT_REFUSED')
})

test('unbound project guidance selects approved roots or guides binding without creating a binding',async t=>{
  const unboundProject={binding:null}
  // Without rootRef: still returns a scope + guidance, no workspace path and no binding.
  const s1=setup(t,{project:unboundProject})
  const r1=await resolveImportScope(s1.ports,s1.options,s1.ctx(),{projectId:'p1',versionId:'v1',repoId:'r1',ref:'main'})
  assert.equal(r1.bindingState,'UNBOUND')
  assert.equal(r1.binding,null)
  assert.equal(r1.workspaceRoot,null)
  assert.equal(r1.guidance.kind,'BIND_REQUIRED')
  assert.ok(r1.guidance.actions.includes('bindProject'))
  assert.equal(s1.state.submitCalls,0)

  // Read-only member gets guidance without bindProject write action.
  const s2=setup(t,{project:unboundProject,access:'read'})
  const r2=await resolveImportScope(s2.ports,s2.options,s2.ctx(),{projectId:'p1',versionId:'v1',repoId:'r1',ref:'main'})
  assert.equal(r2.guidance.actions.includes('bindProject'),false)

  // With approved rootRef: temporary read-only preview scope resolves workspace, still no binding written.
  const s3=setup(t,{project:unboundProject})
  const r3=await resolveImportScope(s3.ports,s3.options,s3.ctx(),{projectId:'p1',versionId:'v1',repoId:'r1',ref:'main',rootRef:'root-main'})
  assert.equal(r3.bindingState,'UNBOUND')
  assert.equal(r3.workspaceRoot,realpathSync(s3.dir))
  assert.equal(s3.state.project.binding,null)
  assert.equal(s3.state.submitCalls,0)

  // Unbound project against unknown repo -> REPOSITORY_UNKNOWN with register action.
  const s4=setup(t,{project:unboundProject})
  const e=await refusalOf(resolveImportScope(s4.ports,s4.options,s4.ctx(),{projectId:'p1',versionId:'v1',repoId:'nope',ref:'main'}))
  assert.equal(e.code,'REPOSITORY_UNKNOWN')
  assert.ok(e.actions.includes('registerRepository'))
})

test('previewing a different approved rootRef opens a new scope without mutating existing binding',async t=>{
  const {state,ports,ctx,otherDir,options}=setup(t)
  const res=await resolveImportScope(ports,options,ctx(),{projectId:'p1',versionId:'v1',repoId:'r1',ref:'feature/x',rootRef:'root-other'})
  assert.equal(res.bindingChanged,true)
  assert.equal(res.guidance.kind,'NEW_BINDING_SCOPE')
  assert.equal(res.workspaceRoot,realpathSync(otherDir))
  assert.equal(res.binding.rootRef,'root-main')
  assert.equal(state.project.binding.rootRef,'root-main')
  assert.equal(state.submitCalls,0)
})

test('assertWorkspaceContainment blocks traversal outside the verified workspace root',t=>{
  const {dir}=setup(t)
  const inside=assertWorkspaceContainment(dir,'src/a.ts')
  assert.ok(inside.startsWith(realpathSync(dir)))
  for(const bad of ['../outside.txt','..\\..\\outside.txt',join(parse(dir).root,'Windows'),'/etc/passwd']){
    assert.throws(()=>assertWorkspaceContainment(dir,bad),e=>e instanceof Refusal&&e.code==='PATH_OUT_OF_SCOPE')
  }
})

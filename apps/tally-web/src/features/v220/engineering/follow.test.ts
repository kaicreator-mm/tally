import test from 'node:test'
import assert from 'node:assert/strict'
import {followOutput} from './follow.ts'

const source={project:'source',version:'v1'},row={...source,id:'artifact-1',kind:'dataset'}
type Ports=Parameters<typeof followOutput>[5]
type Link=Awaited<ReturnType<Ports['read']>>['links'][number]
function fixture({failLink=false,loseLinkResponse=false}={}){
 const projects=new Map(),versions=new Map(),commands=new Set()
 const state:{revision:number,domains:string[],links:Link[]}={revision:0,domains:['engineering','software'],links:[]}
 let failOnce=failLink
 const ports:Ports={
  createProject:async(_name,commandId)=>{commands.add(commandId);if(!projects.has(commandId))projects.set(commandId,'project-'+projects.size);return projects.get(commandId)},
  createVersion:async(_projectId,commandId)=>{commands.add(commandId);if(!versions.has(commandId))versions.set(commandId,'version-'+versions.size);return versions.get(commandId)},
  saveDetail:async()=>{},
  read:async()=>structuredClone(state),
  write:async(_scope,body)=>{
   const command=body as {revision:number,action:string,domains:string[],source:string,sourceVersion:string,id:string,kind:string,task:string}
   if(command.revision!==state.revision)throw Error('CONFLICT')
   if(command.action==='configure')state.domains=[...command.domains]
   else if(command.action==='link'){
    if(failOnce){failOnce=false;throw Error('INTERRUPTED')}
    state.links=[...state.links,{project:command.source,version:command.sourceVersion,id:command.id,kind:command.kind,task:command.task}]
   }else throw Error('ACTION')
   state.revision++
   if(loseLinkResponse&&command.action==='link')throw Error('LOST_RESPONSE')
  }
 }
 return {ports,projects,versions,commands,state}
}
const call=(ports:Ports)=>followOutput(source,row,'Study','Train a small model','Verify inputs',ports)

test('concurrent repeated follow-up requests create one project, version and reference',async()=>{
 const f=fixture(),[a,b]=await Promise.all([call(f.ports),call(f.ports)])
 assert.deepEqual(a,b);assert.equal(f.projects.size,1);assert.equal(f.versions.size,1)
 assert.equal(f.commands.size,2);assert.equal(f.state.links.length,1)
 assert.equal(f.state.links[0].id,row.id)
})

test('an interrupted follow-up resumes with stable command IDs without orphaning another project',async()=>{
 const f=fixture({failLink:true})
 await assert.rejects(call(f.ports),/FOLLOW_LINK/)
 assert.equal(f.projects.size,1);assert.equal(f.versions.size,1);assert.equal(f.state.links.length,0)
 const scope=await call(f.ports)
 assert.equal(scope.project,'project-0');assert.equal(f.projects.size,1);assert.equal(f.versions.size,1)
 assert.equal(f.state.links.length,1)
})

test('model and software outputs create independent generic follow-up projects',async()=>{
 for(const kind of ['model','software']){
  const f=fixture()
  await followOutput(source,{...row,kind},kind+' operations','Operate the accepted output','Verify inputs',f.ports)
  assert.deepEqual(f.state.domains,['engineering'])
  assert.equal(f.state.links[0].task,'report')
  assert.equal(f.state.links[0].kind,kind)
 }
})

test('a lost successful link response is confirmed by readback and safe to repeat',async()=>{
 const f=fixture({loseLinkResponse:true})
 const first=await call(f.ports),second=await call(f.ports)
 assert.deepEqual(first,second);assert.equal(f.projects.size,1);assert.equal(f.versions.size,1)
 assert.equal(f.state.links.length,1)
})

test('replay preserves edited domains and goal, and never restores a removed link',async()=>{
 const f=fixture(),scope=await call(f.ports)
 f.state.domains.push('research')
 f.state.revision++
 let writes=0
 f.ports.saveDetail=async()=>{writes++}
 f.ports.write=async()=>{writes++}
 const edited=structuredClone(f.state)
 assert.deepEqual(await call(f.ports),scope)
 assert.deepEqual(f.state,edited)
 f.state.links=[]
 f.state.revision++
 await assert.rejects(call(f.ports),/FOLLOW_CONFIGURE/)
 assert.equal(writes,0)
})

test('an interrupted request cannot overwrite a different configuration',async()=>{
 const f=fixture({failLink:true})
 await assert.rejects(call(f.ports),/FOLLOW_LINK/)
 f.state.domains=['engineering','research']
 const before=structuredClone(f.state)
 await assert.rejects(call(f.ports),/FOLLOW_CONFIGURE/)
 assert.deepEqual(f.state,before)
})

test('CPU candidates and evaluation reports hand off to separate downstream projects',async()=>{
 for(const [kind,task,domain,consumer] of [['model','recipe','model','score-dev'],['report','score-dev','research','compare']] as const){
  const f=fixture({loseLinkResponse:true})
  const create=()=>followOutput(source,{...row,kind,task},'Study','Review','Evidence',f.ports)
  assert.deepEqual(await create(),await create())
  assert.deepEqual(f.state.domains,['engineering',domain])
  assert.deepEqual(f.state.links.map(l=>l.task),[consumer])
 }
})

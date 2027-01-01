export type FollowScope={project:string,version:string}
type Output=FollowScope&{id:string,kind:string,task?:string}
type Snapshot={revision:number,domains:string[],links:Array<FollowScope&{id:string,kind:string,task:string}>}
type Ports={
 createProject:(name:string,commandId:string)=>Promise<string>
 createVersion:(projectId:string,commandId:string)=>Promise<string>
 saveDetail:(scope:FollowScope,goal:string,acceptance:string)=>Promise<void>
 read:(scope:FollowScope)=>Promise<Snapshot>
 write:(scope:FollowScope,body:object)=>Promise<unknown>
}
async function operationId(value:object){
 const bytes=new TextEncoder().encode(JSON.stringify(value))
 const digest=await crypto.subtle.digest('SHA-256',bytes)
 return [...new Uint8Array(digest)].map(x=>x.toString(16).padStart(2,'0')).join('')
}
// Each Host command is replayable. Readback after every step also recovers a
// request whose response was lost, and concurrent retries converge on revision state.
export async function followOutput(source:FollowScope,row:Output,name:string,goal:string,acceptance:string,ports:Ports):Promise<FollowScope>{
 const fit=row.kind==='dataset'
 const evaluate=row.kind==='model'&&row.task==='recipe'
 const research=row.kind==='report'&&row.task==='score-dev'
 const task=fit?'recipe':evaluate?'score-dev':research?'compare':'report'
 const domains=fit||evaluate?['engineering','model']:research?['engineering','research']:['engineering']
 const key=await operationId({source,artifact:row.id,kind:row.kind,name,goal,acceptance,...(evaluate||research?{task}:{})})
 const project=await ports.createProject(name,'r91-follow-'+key+'-project')
 const version=await ports.createVersion(project,'r91-follow-'+key+'-version')
 const scope={project,version}
 const linked=(snapshot:Snapshot)=>snapshot.links.some(l=>l.project===source.project&&l.version===source.version&&
  l.id===row.id&&l.kind===row.kind&&l.task===task)
 // A rejected write may have been applied before a transport/conflict failure.
 // Never issue another create; instead verify and continue from the current snapshot.
 const initial=await ports.read(scope)
 if(linked(initial))return scope
 // Revision zero is the only untouched project. Never reset user edits on replay.
 if(initial.revision===0&&initial.links.length===0){
  await ports.saveDetail(scope,goal,acceptance)
  try{await ports.write(scope,{revision:0,action:'configure',domains})}catch{/* readback decides */}
 }
 const configured=await ports.read(scope)
 if(linked(configured))return scope
 if(configured.revision!==1||configured.links.length||JSON.stringify(configured.domains)!==JSON.stringify(domains))
  throw Error('FOLLOW_CONFIGURE')
 try{await ports.write(scope,{revision:1,action:'link',source:source.project,
  sourceVersion:source.version,kind:row.kind,id:row.id,task})}catch{/* readback decides */}
 if(!linked(await ports.read(scope)))throw Error('FOLLOW_LINK')
 return scope
}

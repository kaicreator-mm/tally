// The catalogue as the host shows it now: the projects the subject may see, and the versions of one of
// them. Each answer is a page of the contract, read with its own parser; anything else is a bad reply.
import {parseRead} from '../../../../packages/tally-contracts/src/index.ts'
import type {Read} from '../../../../packages/tally-contracts/src/index.ts'
import type {Http,HttpResult} from './http.ts'

export type ProjectRef={projectId:string,name:string,revision:number,access:string,binding:unknown}
export type VersionRef={versionId:string,canonicalVersion:string,revision:number}
export type CatalogApi={
  projects():Promise<HttpResult<Read<ProjectRef>>>
  versions(projectId:string):Promise<HttpResult<Read<VersionRef>>>
}

const BAD_REPLY={kind:'bad-reply',code:'BAD_REPLY'} as const
const record=(value:unknown,path:string):Record<string,unknown>=>{
  if(value===null||typeof value!=='object'||Array.isArray(value))throw new Error(path)
  return value as Record<string,unknown>
}
const text=(value:unknown,path:string):string=>{
  if(typeof value!=='string'||value===''||/[\x00-\x1f\x7f]/.test(value))throw new Error(path)
  return value
}
const count=(value:unknown,path:string):number=>{
  if(typeof value!=='number'||!Number.isSafeInteger(value)||value<0)throw new Error(path)
  return value
}
const projectItem=(value:unknown,path:string):ProjectRef=>{
  const row=record(value,path)
  if(Object.keys(row).length!==5)throw new Error(path)
  return {projectId:text(row.projectId,path+'.projectId'),name:text(row.name,path+'.name'),
    revision:count(row.revision,path+'.revision'),access:text(row.access,path+'.access'),binding:row.binding}
}
const versionItem=(value:unknown,path:string):VersionRef=>{
  const row=record(value,path)
  if(Object.keys(row).length!==3)throw new Error(path)
  return {versionId:text(row.versionId,path+'.versionId'),canonicalVersion:text(row.canonicalVersion,path+'.canonicalVersion'),
    revision:count(row.revision,path+'.revision')}
}

export function createCatalog(http:Http):CatalogApi{
  const page=<T>(item:(value:unknown,path:string)=>T)=>(result:HttpResult<unknown>):HttpResult<Read<T>>=>{
    if(!result.ok)return result
    const parsed=parseRead(result.value,item)
    return parsed.ok?{ok:true,value:parsed.value}:{ok:false,failure:{...BAD_REPLY}}
  }
  return {
    projects:async()=>page(projectItem)(await http.read('/projects')),
    versions:async projectId=>page(versionItem)(await http.read('/projects/'+encodeURIComponent(projectId)+'/versions')),
  }
}

import type {Transport} from '../adapters/github/ports.ts'
export async function repositories(transport:Transport){
 async function read(path:string){
  const result=await transport(path)
  if(result.status!==200)throw Error('UNAVAILABLE')
  return JSON.parse(result.body)
 }
 const login=(await read('/user')).login
 if(typeof login!=='string'||!login)throw Error('IDENTITY')
 const repos=new Set<string>()
 for(let p=1;p<=20;p++){
  const rows=await read('/user/repos?sort=full_name&per_page=100&page='+p)
  if(!Array.isArray(rows)||rows.length>100)throw Error('REPOS')
  for(const row of rows){
   if(typeof row.full_name!=='string'||! /^[a-z0-9-]+\/[a-z0-9_.-]+$/i.test(row.full_name))throw Error('REPO')
   repos.add(row.full_name)
  }
  if(rows.length<100||p===20){
   if((await read('/user')).login!==login)throw Error('IDENTITY')
   return {login,repositories:[...repos],complete:rows.length<100}
  }
 }
 throw Error('LIMIT')
}

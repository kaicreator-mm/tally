import {createHash} from 'node:crypto'
import {lstatSync,readFileSync,readdirSync} from 'node:fs'
import {join} from 'node:path'
export const hash=bytes=>createHash('sha256').update(bytes).digest('hex')
export function inventory(root){
 const files=[]
 function visit(rel){
  for(const name of readdirSync(join(root,rel)).sort()){
   const path=rel?rel+'/'+name:name
   const f=join(root,path),s=lstatSync(f)
   if(s.isSymbolicLink()||s.isFile()&&s.nlink!==1)throw Error('ALIAS')
   if(s.isDirectory())visit(path)
   else if(!s.isFile()||name.includes('\\'))throw Error('DEVICE')
   else if(path!=='integrity.json')files.push([path,hash(readFileSync(f))])
  }
 }
 visit('')
 return JSON.stringify({format:1,platform:process.platform,arch:process.arch,abi:process.versions.modules,files})
}
export function verify(root,pin){
 const data=readFileSync(join(root,'integrity.json'),'utf8')
 if(!/^[a-f0-9]{64}$/.test(pin)||hash(data)!==pin||inventory(root)!==data)throw Error('UNVERIFIED_PACKAGE')
}

import {constants,openSync,closeSync,fstatSync,lstatSync,realpathSync,readFileSync,writeFileSync,fsyncSync,renameSync,unlinkSync} from 'node:fs'
import {dirname,join,resolve} from 'node:path'
import {createHash,randomUUID} from 'node:crypto'
import {migration} from '../storage/index.ts'
import type {Store} from '../storage/index.ts'
import type {TaskKey} from '../../../../packages/tally-contracts/src/teams/index.ts'
import {digest,requireFact as check,valid} from '../../../../packages/tally-engineering-business/src/tasks/index.ts'
export const PATCHES=[migration('workspace-patches/1',tx=>{
 tx.run('CREATE TABLE workspace_patches(command TEXT PRIMARY KEY,seal TEXT NOT NULL,receipt TEXT)',[])
})]
type Permit={key:TaskKey,root:string,baseTree:string,claim:string,writes:string[],isolated:boolean,exclusive:boolean}
type Edit={key:TaskKey,path:string,expectedBlob:string,baseTree:string,text:string,command:string,reason:string}
function blob(bytes:Buffer){
 return createHash('sha1').update('blob '+bytes.length+'\0').update(bytes).digest('hex')
}
const max=1024*1024
// Only a qualified, exclusive checkout may be changed. The host resolves the current tree and claim.
export function workspaceFiles(db:Store,authority:()=>Permit){
 function readText(path:string){
  const p=authority()
  check(p.isolated===true&&p.exclusive===true&&valid(p.claim)&&/^[a-f0-9]{40}$/.test(p.baseTree)&&
    resolve(p.root)===p.root&&realpathSync.native(p.root)===p.root,'AUTHORITY')
  check(!/[\\:\x00-\x1f]/.test(path)&&p.writes.some(w=>path===w||path.startsWith(w+'/')),'GRANT')
  let full=p.root
  for(const name of path.split('/')){
   check(name&&name!=='.'&&name!=='..'&&name.toLowerCase()!=='.git'&&!/[. ]$/.test(name),'PATH')
   full=join(full,name)
   check(!lstatSync(full).isSymbolicLink()&&realpathSync.native(full)===full,'LINK')
  }
  const st=lstatSync(full)
  check(st.isFile()&&st.nlink===1&&st.size<=max,'TYPE')
  const fd=openSync(full,constants.O_RDONLY|(constants.O_NOFOLLOW??0))
  try{
   const now=fstatSync(fd)
   check(st.ino===now.ino&&st.dev===now.dev&&now.nlink===1,'REPLACED')
   const bytes=readFileSync(fd)
   check(bytes.length<=max&&!bytes.includes(0),'BINARY')
   return {path,text:new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(bytes),blob:blob(bytes),baseTree:p.baseTree,
    identity:digest([p.key,p.claim,p.root,now.dev,now.ino,now.mode])}
  }finally{closeSync(fd)}
 }
 function proposePatch(e:Edit){
  const old=readText(e.path),p=authority(),bytes=Buffer.from(e.text)
  const prior=db.select<{seal:string,receipt:string|null}>('SELECT seal,receipt FROM workspace_patches WHERE command=?',[e.command],1)[0]
  if(prior?.receipt){
   const previous=JSON.parse(prior.receipt)
   const same={command:e.command,key:e.key,claim:p.claim,path:e.path,expectedBlob:e.expectedBlob,baseTree:e.baseTree,
    reason:e.reason,text:e.text,identity:previous.originalIdentity,next:blob(bytes)}
   check(previous.originalIdentity&&digest(same)===prior.seal&&same.next===old.blob&&p.baseTree===e.baseTree&&
    digest(e.key)===digest(p.key),'COMMAND_REUSE')
   return {...same,diffRef:prior.seal}
  }
  check(valid(e.command)&&valid(e.reason)&&digest(e.key)===digest(p.key)&&e.expectedBlob===old.blob&&
   e.baseTree===old.baseTree&&e.text!==old.text&&bytes.length<=max&&!bytes.includes(0)&&bytes.toString()===e.text,'CONFLICT')
  const item={command:e.command,key:p.key,claim:p.claim,path:e.path,expectedBlob:e.expectedBlob,baseTree:e.baseTree,
    reason:e.reason,text:e.text,identity:old.identity,next:blob(bytes)}
  return {...item,diffRef:digest(item)}
 }
 function apply(plan:ReturnType<typeof proposePatch>,recheck?:{actor:string,thread:string,revision:number}){
  const {diffRef,...body}=plan,p=authority()
  check(digest(body)===diffRef&&p.claim===plan.claim&&p.baseTree===plan.baseTree&&digest(p.key)===digest(plan.key),'DRIFT')
  const row=db.select<{seal:string,receipt:string|null}>('SELECT seal,receipt FROM workspace_patches WHERE command=?',[plan.command],1)[0]
  if(row){
   check(row.seal===diffRef,'COMMAND_REUSE')
   const current=readText(plan.path)
   if(!row.receipt)return {state:'UNKNOWN',diffRef}
   const done=JSON.parse(row.receipt)
   check(current.blob===done.blob&&(!recheck||done.recheck?.actor===recheck.actor&&done.recheck.thread===recheck.thread),'CONFLICT')
   return done
  }
  const verify=()=>check(proposePatch(plan).diffRef===diffRef,'CONFLICT')
  verify()
  const file=join(p.root,plan.path),tmp=join(dirname(file),'.tally-'+randomUUID())
  const saved=db.transact(db.snapshot().revision,tx=>tx.run('INSERT INTO workspace_patches VALUES(?,?,NULL)',[plan.command,diffRef]))
  check(saved.kind==='applied','CONFLICT')
  const fd=openSync(tmp,'wx',lstatSync(file).mode&0o777)
  let renamed=false
  try{
   try{writeFileSync(fd,plan.text);fsyncSync(fd)}finally{closeSync(fd)}
   verify()
   renameSync(tmp,file);renamed=true
   const result=readText(plan.path)
   check(result.blob===plan.next,'READBACK')
   const receipt={state:'APPLIED',originalIdentity:plan.identity,key:plan.key,baseTree:plan.baseTree,blob:result.blob,diffRef,command:plan.command,
    ...(recheck?{recheck:{...recheck,id:randomUUID()}}:{})}
   const commit=db.transact(db.snapshot().revision,tx=>tx.run('UPDATE workspace_patches SET receipt=? WHERE command=? AND seal=?',
    [JSON.stringify(receipt),plan.command,diffRef]))
   check(commit.kind==='applied','UNKNOWN')
   return receipt
  }finally{if(!renamed)unlinkSync(tmp)}
 }
 return {readText,proposePatch,apply}
}

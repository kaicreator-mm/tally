import {spawnSync} from 'node:child_process'
import {readFileSync,realpathSync,statSync} from 'node:fs'
import {createHash} from 'node:crypto'
import {isAbsolute} from 'node:path'
import type {Broker,Scope,Tree} from './index.ts'

// Local privileged service client, installed outside every checkout by the administrator.
// No shell, arbitrary argv, raw user text or credential forwarding. Absence is fatal.
// The pinned client owns the OS-specific containment protocol. A client is not a qualification.
export function nativeBroker(client:string,sha:string):Broker{
  const invoke=(action:string,scope:Scope,expected?:Tree)=>{
    if(!['win32','linux'].includes(process.platform)||scope.platform!==process.platform||
       !isAbsolute(client)||realpathSync.native(client)!==client||!statSync(client).isFile()||
       createHash('sha256').update(readFileSync(client)).digest('hex')!==sha)throw Error('NO_APPROVED_BROKER')
    const nonce=crypto.randomUUID()
    const r=spawnSync(client,['tally-scope-v1'],{shell:false,windowsHide:true,encoding:'utf8',
      env:process.platform==='win32'?{SystemRoot:process.env.SystemRoot}:{},timeout:10000,maxBuffer:65536,
      input:JSON.stringify({action,nonce,scope,expected})})
    if(r.error||r.status!==0||r.signal)throw Error('NO_RECEIPT')
    const msg=JSON.parse(r.stdout)
    if(msg.nonce!==nonce||msg.action!==action||msg.operationId!==scope.operationId||msg.ok!==true)throw Error('WRONG_RECEIPT')
    return msg.tree as Tree
  }
  return {start:s=>invoke('start',s),observe:s=>invoke('observe',s),signal:(s,k,t)=>invoke(k,s,t)}
}

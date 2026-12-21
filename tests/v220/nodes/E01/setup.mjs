import {mkdirSync,realpathSync} from 'node:fs'
import {join} from 'node:path'
import {openStore,scratchHere} from '../H04/fixtures.mjs'
import {EXECUTOR,createExecutor} from '../../../../apps/tally-host/src/executor/index.ts'
import {digest} from '../../../../packages/tally-engineering-business/src/tasks/index.ts'
import {HOST_CORE} from '../../../../apps/tally-host/src/storage/index.ts'

export async function fixture(t){
  const {directory,remove}=scratchHere()
  t.after(remove)
  const {store,other}=await openStore(directory,[...HOST_CORE,...EXECUTOR])
  const workspace=join(realpathSync.native(directory),'checkout')
  mkdirSync(join(workspace,'src','A'),{recursive:true})
  const key={projectId:'Atlas',versionId:'v2',phase:'implementation',taskId:'A'}
  const node={key,goal:'export',rev:1,dependsOn:[],inputs:[],expected:['unit'],criteria:['recover'],
    executor:{mode:'agent',adapterId:'codex',profileRevision:1,capabilities:['edit'],writeSet:['src/A']}}
  const packet={baseline:'a'.repeat(40),node}
  const profile={adapter:'codex',profileRevision:1,policyRevision:1,model:'test'}
  const grant={workspace,authorized:true,qualified:true,platform:process.platform,operationId:'op',
    identity:{host:'host',builder:'builder',verifier:'verifier'},policyPin:'approved',commandPin:'run',
    proposal:{node,packet,digest:digest(packet)},profile:{...profile,digest:digest(profile)},
    claim:{state:'HELD',subject:'operator',generation:2,heldByCaller:true,readOnly:false,claimId:'c1',
      target:key,acquiredAt:'2026-01-01T00:00:00Z',expiresAt:'2026-01-01T02:00:00Z',
      head:{repoId:'repo',ref:'branch',commit:packet.baseline},resources:['repo\nbranch\nsrc/a']}}
  const root={pid:101,birth:'one',paused:false}
  const live={scope:'op',identity:'builder',complete:true,confined:true,root,exit:null,
    members:[root,{pid:102,birth:'two',paused:false}]}
  const broker={start:s=>{f.sends++;f.sent=s},observe:()=>live,signal:()=>{f.signals++}}
  const f={grant,workspace,live,broker,sends:0,signals:0,now:Date.parse('2026-01-01T00:30:00Z')}
  const host=db=>createExecutor(db,broker,()=>grant,()=>f.now)
  return Object.assign(f,{first:host(store),reopen:()=>host(other)})
}

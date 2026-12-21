import type {Checkpoint} from '../conversations/index.ts'
import {applyPatch} from '../../../../packages/tally-engineering-business/src/impact/index.ts'
import {digest,requireFact as check} from '../../../../packages/tally-engineering-business/src/tasks/index.ts'
import type {Graph,Patch} from '../../../../packages/tally-contracts/src/teams/index.ts'
export function applyRevision(c:Checkpoint,graph:Graph,patch:Patch,guard:Parameters<typeof applyPatch>[2]){
 const r=c.request
 check(r&&c.targetRevision===graph.revision&&r.requestId===c.summary.requestId,'STALE_GRAPH')
 if(r.target.kind==='TASK')check(digest(r.target.key)===digest(patch.key),'SCOPE')
 else check(r.kind==='applyPatch'&&digest(r.patch)===digest(patch)&&r.target.projectId===graph.projectId&&
   r.target.versionId===graph.versionId&&r.target.phase===graph.phase,'SCOPE')
 return applyPatch(graph,patch,guard)
}

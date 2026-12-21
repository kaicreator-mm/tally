// A binding names a repository the host already knows and a root the owner has already approved.
// The client sends references only. A path in the place of a reference is refused here, before any
// write, and no path ever reaches storage.
import type {Id} from '../../../../packages/tally-contracts/src/index.ts'
import type {ApprovedRoots,Repositories} from '../ports/index.ts'
import {Refusal,opaqueId,read,shape} from '../ports/index.ts'

export type BindingInput={repoId:Id,rootRef:Id,executor:Id,environment:Id}
const FIELDS=['repoId','rootRef','executor','environment'] as const
const REGISTER='registerRepository' as Id,APPROVE='approveRoot' as Id
// A slash, a backslash, a drive letter or a lone dot makes a reference a path.
const PATH_LIKE=/[\\/]|\b[A-Za-z]:|^\.{1,2}$/

export async function approvedBinding(ports:{repositories:Repositories,approvedRoots:ApprovedRoots},
  payload:Record<string,unknown>):Promise<BindingInput> {
  const parsed=read(()=>{
    const o=shape(payload,FIELDS,'payload'),input={} as BindingInput
    for(const field of FIELDS)input[field]=opaqueId(o[field],`payload.${field}`)
    return input
  })
  if(!parsed.ok)throw new Refusal(422,'INVALID_INPUT',{path:parsed.error.path})
  const input=parsed.value
  if(PATH_LIKE.test(input.rootRef))throw new Refusal(422,'INVALID_INPUT',{path:'payload.rootRef'})
  if((await ports.repositories.find(input.repoId))===null)
    throw new Refusal(422,'REPOSITORY_UNKNOWN',{path:'payload.repoId',actions:[REGISTER]})
  // The root must be approved for this repository. An approval held for another one counts for nothing.
  if((await ports.approvedRoots.find(input.repoId,input.rootRef))===null)
    throw new Refusal(422,'ROOT_NOT_APPROVED',{path:'payload.rootRef',actions:[APPROVE]})
  return input
}

// The path every project write takes, in the order of CORE §2. The session, origin and
// anti-forgery steps come from the session service; this file starts at the contract.
import {parseCommand} from '../../../../packages/tally-contracts/src/index.ts'
import type {Command,Id,Route} from '../../../../packages/tally-contracts/src/index.ts'
import {canonicalJson,sha256Hex} from '../../../../packages/tally-contracts/src/teams/index.ts'
import type {Reply,WriteOutcome,WriteTx} from '../ports/index.ts'
import {API_PATH,Refusal} from '../ports/request.ts'

// A command outside the contract shape is invalid input at the place that is wrong.
export function parseWrite(body:unknown,route:Route,action:string):Command {
  const parsed=parseCommand(body,route)
  if(!parsed.ok)throw new Refusal(422,'INVALID_INPUT',{path:parsed.error.path})
  if(parsed.value.action!==action)throw new Refusal(422,'INVALID_INPUT',{path:'action'})
  return parsed.value
}

// The digest binds action, target and payload. The same key with this digest reads the original
// receipt; the same key with another is a conflict.
export async function digestOf(command:Command):Promise<string> {
  return sha256Hex(canonicalJson({action:command.action,scope:command.scope,expectedRevision:command.expectedRevision,payload:command.payload}))
}

// Current permission, then target. No access is a 404, the same as for a missing project: the
// subject does not learn that it exists. Read-only access is a 403: the subject knows the project
// and may not perform the action.
export async function requireWrite(tx:WriteTx,projectId:Id,actorId:Id):Promise<void> {
  const access=await tx.access(projectId,actorId)
  if(access===null)throw new Refusal(404,'NOT_FOUND')
  if(access!=='write')throw new Refusal(403,'FORBIDDEN')
}

// The command may have been accepted already. Read after permission, never instead of it.
export async function replayed(tx:WriteTx,actorId:Id,command:Command,digest:string):Promise<WriteOutcome|null> {
  const prior=await tx.command(actorId,command.commandId)
  if(prior===null)return null
  if(prior.digest!==digest)throw new Refusal(409,'COMMAND_CONFLICT')
  return {receipt:prior.receipt,replayed:true}
}

// A first submission is accepted with the place to read it back; a replay reads the receipt.
export const accepted=(outcome:WriteOutcome):Reply=>({status:outcome.replayed?200:202,body:outcome.replayed?outcome.receipt:
    {...outcome.receipt,state:'ACCEPTED'},
  headers:{location:`${API_PATH}/operations/${encodeURIComponent(outcome.receipt.operationId)}`}})

// The cursor: opaque on the wire, bound to the snapshot of the query and the authorization it was
// issued under, carrying the position after the last row of the page. A digest of its own content
// goes with it, so a cursor altered after it was issued decodes to nothing, and the caller reads
// from the head. Authorization is never trusted to it: every page recomputes what the subject sees.
import {createHash} from 'node:crypto'
import type {Id} from '../../../../packages/tally-contracts/src/index.ts'
import {PHASES} from '../../../../packages/tally-contracts/src/index.ts'
import {canonicalJson} from '../../../../packages/tally-contracts/src/teams/index.ts'
import type {Position} from './rows.ts'

export type Cursor={snapshot:string,position:Position}
type Wire={v:1,sum:string,snapshot:string,position:Position}
const DIGEST=/^[a-f0-9]{64}$/,SUM=/^[a-f0-9]{16}$/,INSTANT=/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/
const sumOf=(wire:Omit<Wire,'sum'>):string=>createHash('sha256').update(canonicalJson(wire)).digest('hex').slice(0,16)
const isInstant=(value:unknown):value is string=>typeof value==='string'&&INSTANT.test(value)&&!Number.isNaN(Date.parse(value))
const isHandle=(value:unknown):value is Id=>typeof value==='string'&&/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(value)&&value.length<=128

export function encodeCursor(cursor:Cursor):Id{
  const wire:Omit<Wire,'sum'>={v:1,snapshot:cursor.snapshot,position:cursor.position}
  return Buffer.from(JSON.stringify({sum:sumOf(wire),...wire}),'utf8').toString('base64url') as Id
}
// A cursor of this index, or null for anything else: garbage, emptiness, another version, a cursor
// altered, truncated or extended, a position that is not a position.
export function decodeCursor(value:unknown):Cursor|null{
  if(typeof value!=='string'||value.length===0||value.length>2048||!/^[A-Za-z0-9_-]+$/.test(value))return null
  let parsed:unknown
  try{parsed=JSON.parse(Buffer.from(value,'base64url').toString('utf8'))}catch{return null}
  if(parsed===null||typeof parsed!=='object'||Array.isArray(parsed))return null
  const wire=parsed as Record<string,unknown>
  // Exactly the four parts of a cursor of this version, and nothing else.
  if(Object.keys(wire).sort().join(',')!=='position,snapshot,sum,v')return null
  const {v,sum,snapshot,position}=wire
  if(v!==1||typeof sum!=='string'||!SUM.test(sum)||typeof snapshot!=='string'||!DIGEST.test(snapshot)||!Array.isArray(position)
    ||position.length!==5)return null
  const [updatedAt,projectId,versionId,phase,taskId]=position as [unknown,unknown,unknown,unknown,unknown]
  if(!(updatedAt===null||isInstant(updatedAt))||!isHandle(projectId)||!isHandle(versionId)||!PHASES.includes(phase as (typeof PHASES)[number])
    ||!isHandle(taskId))return null
  if(sumOf({v:1,snapshot,position:[updatedAt,projectId,versionId,phase,taskId] as Position})!==sum)return null
  return {snapshot,position:[updatedAt,projectId,versionId,phase as Position[3],taskId]}
}

// The continuity evidence of a store, kept in a file outside the database it vouches for. A
// database cannot be its own witness: an old copy of it would then look current. The evidence names
// the revision last confirmed and, while a transaction is committing, the revision and nonce that
// transaction announced.
import {readFileSync,renameSync,writeFileSync} from 'node:fs'

export type Step={revision:number,nonce:string}
export type Evidence={schema:1,storeId:string,namespace:string,generation:number,confirmed:Step,pending:Step|null}

export class EvidenceDamaged extends Error {}

const natural=(value:unknown):value is number=>typeof value==='number'&&Number.isSafeInteger(value)&&value>=0
function step(value:unknown):Step|null {
  if(value===null||typeof value!=='object')return null
  const {revision,nonce}=value as Record<string,unknown>
  return natural(revision)&&typeof nonce==='string'&&nonce!==''?{revision,nonce}:null
}

// Null when there is no evidence; EvidenceDamaged when what is there is not evidence.
export function readEvidence(file:string):Evidence|null {
  let text:string
  try{text=readFileSync(file,'utf8')}catch(error){if((error as NodeJS.ErrnoException).code==='ENOENT')return null;throw error}
  let parsed:unknown
  try{parsed=JSON.parse(text)}catch{throw new EvidenceDamaged()}
  if(parsed===null||typeof parsed!=='object')throw new EvidenceDamaged()
  const record=parsed as Record<string,unknown>
  const confirmed=step(record.confirmed),pending=record.pending===null?null:step(record.pending)
  if(record.schema!==1||typeof record.storeId!=='string'||typeof record.namespace!=='string'||!natural(record.generation)
    ||record.generation<1||confirmed===null||(record.pending!==null&&pending===null))
    throw new EvidenceDamaged()
  return {schema:1,storeId:record.storeId,namespace:record.namespace,generation:record.generation,confirmed,pending}
}

// One file, replaced as a whole: a reader sees either the old evidence or the new one.
export function writeEvidence(file:string,evidence:Evidence):void {
  const temporary=`${file}.tmp`
  writeFileSync(temporary,JSON.stringify(evidence))
  renameSync(temporary,file)
}

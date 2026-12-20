import {readFileSync} from 'node:fs'
import {PINNED_SOURCES} from './pinned.ts'
import type {PinnedSource} from './pinned.ts'
import {sha256Hex} from './digest.ts'

// One source as handed to the importer: an id from the pinned set and the bytes that were actually read.
export type SourceInput={id:string,bytes:Uint8Array}
export type SourceState='verified'|'drifted'|'missing'|'unreadable'
export type SourceRecord={id:string,kind:PinnedSource['kind'],path:string,commit:string,blob:string,sha256:string,
  state:SourceState,actualSha256:string|null}

// The fifteen files shipped next to this module. A caller with its own copy passes it in instead.
export function loadPinnedSources():SourceInput[]{
  const inputs:SourceInput[]=[]
  for(const pin of PINNED_SOURCES){
    try{inputs.push({id:pin.id,bytes:new Uint8Array(readFileSync(new URL(`./sources/${pin.id}`,import.meta.url)))})}
    catch(error){
      // The inventory reports missing pins individually. Other IO failures must still surface.
      if((error as NodeJS.ErrnoException).code!=='ENOENT')throw error
    }
  }
  return inputs
}
// The fingerprint of a source set: id, blob id and digest per line, in id order.
export function sourceSetDigest(entries:readonly {id:string,blob:string,sha256:string}[]):string{
  const sorted=[...entries].sort((a,b)=>a.id<b.id?-1:a.id>b.id?1:0)
  return sha256Hex(sorted.map(e=>`${e.id}\t${e.blob}\t${e.sha256}\n`).join(''))
}

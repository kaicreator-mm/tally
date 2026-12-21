// Shared helpers for the B03 tests: one candidate, one contract, two must-checks of two coverage atoms
// each, and the receipts of the independent verification environment. Every value is test input.
import assert from 'node:assert/strict'
import {dirname,join} from 'node:path'
import {fileURLToPath,pathToFileURL} from 'node:url'

export const pkg=join(dirname(fileURLToPath(import.meta.url)),'../../../../packages/tally-engineering-business')
export const load=async()=>await import(pathToFileURL(join(pkg,'src/quality/index.ts')).href)
const search=async()=>await import(pathToFileURL(join(pkg,'src/knowledge/query/index.ts')).href)

export const ok=(result)=>{
  assert.equal(result.ok,true,JSON.stringify(result))
  return result.value
}
export const refused=(result,path)=>assert.deepEqual(result,{ok:false,error:{code:'INVALID_INPUT',path,retryable:false}})
// A real K02 search, as the host would run it for the obligation list.
export const searchFor=async(question,look={maxVisited:5000})=>{
  const {searchEvidence}=await search()
  const result=searchEvidence(question,look)
  assert.equal(result.ok,true,JSON.stringify(result))
  return result.value
}

export const HEX=(digit,length=40)=>digit.repeat(length)
export const CANDIDATE={repoId:'r-orders',commit:HEX('a'),tree:HEX('b')}
export const CONTRACT={id:'acceptance',version:'1'}
const KEYS={repoId:CANDIDATE.repoId,commit:CANDIDATE.commit,tree:CANDIDATE.tree,target:'orders',environment:'windows-local'}
const COUNTS={found:12,ok:12,failed:0,skipped:0}
export const record=(id)=>({kind:'report',refId:id,label:`report ${id}`,digest:HEX('c',64),mediaType:'application/json',
  origin:'verifier'})

// What the contract demands of one candidate, as the authoritative source states it.
export const required=(over={})=>({
  candidate:{...CANDIDATE},
  contract:{...CONTRACT},
  target:'orders',
  environment:'windows-local',
  complete:true,
  obligations:[
    {id:'export.snapshot',atoms:['rows','single-file']},
    {id:'export.encoding',atoms:['bom','crlf']},
  ],
  ...over,
})
// One receipt, as the host read it from its original record.
export const receipt=(over={})=>{
  const {obligation,binding,...rest}=over
  const found={
    id:'rec-1',
    record:record('rec-1'),
    binding:{subject:'builder-1',...KEYS,contract:{...CONTRACT},obligation:'export.snapshot',...binding},
    run:'run-1',
    atoms:['rows'],
    outcome:'PASS',
    tests:{...COUNTS},
    by:'verifier-1',
    selfReported:false,
    standing:'current',
    ...rest,
  }
  if(obligation!==undefined)found.binding.obligation=obligation
  return found
}
export const passed=(id,obligation,atoms,over={})=>receipt({id,record:record(id),obligation,atoms,...over})
export const failed=(id,obligation,atoms,over={})=>receipt({id,record:record(id),obligation,atoms,outcome:'FAIL',
  tests:{found:12,ok:11,failed:1,skipped:0},...over})
export const notRun=(id,obligation,atoms,over={})=>receipt({id,record:record(id),obligation,atoms,outcome:'NOT_RUN',
  tests:undefined,...over})
// What the host holds of the receipts, read to the last page.
export const observations=(held,over={})=>({held,complete:true,...over})
// Every coverage atom of the candidate matched by a current independent pass.
export const passing=()=>observations([
  passed('rec-1','export.snapshot',['rows','single-file']),
  passed('rec-2','export.encoding',['bom','crlf']),
])
// A fix that produced the same candidate, or another one.
export const fix=(over={})=>({candidate:{...CANDIDATE},...over})
export const states=(verdict)=>verdict.matrix.map(row=>[row.atom,row.state])

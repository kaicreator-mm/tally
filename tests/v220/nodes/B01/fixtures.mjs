// Shared helpers for the B01 tests. The order export of the requirement examples: a snapshot of 1248
// orders, the export interrupted at row 600, 36 orders added before the recovery. Every value is test input.
import assert from 'node:assert/strict'
import {dirname,join} from 'node:path'
import {fileURLToPath,pathToFileURL} from 'node:url'

export const pkg=join(dirname(fileURLToPath(import.meta.url)),'../../../../packages/tally-engineering-business')
export const load=async()=>await import(pathToFileURL(join(pkg,'src/requirements/index.ts')).href)
export const search=async()=>await import(pathToFileURL(join(pkg,'src/knowledge/query/index.ts')).href)

export const ok=(result)=>{
  assert.equal(result.ok,true,JSON.stringify(result))
  return result.value
}
export const refused=(result,path)=>assert.deepEqual(result,{ok:false,error:{code:'INVALID_INPUT',path,retryable:false}})

// Documents, one digest per document.
const DIGEST={product:'a',rules:'b',ticket:'c',job:'d',label:'e'}
export const ref=(label,of)=>({kind:'file',refId:`ref-${label}`,label,digest:DIGEST[of].repeat(64),
  mediaType:'text/markdown',origin:'docs'})
export const doc=of=>({kind:'ref',ref:ref(`req-${of}`,of)})

const SNAPSHOT=1248,INTERRUPTED_AT=600,ADDED=36
export const EXPORT={
  id:'export.file',
  premise:'订单页上选择了一个范围并开始导出',
  action:'完成导出',
  expected:'得到一个文件，笔数等于所导出范围的笔数',
  forbidden:'笔数与所导出范围不同；一个文件混有两个范围的记录',
  citations:[],
  approval:{versionId:'V1',ref:ref('product-requirements','product')},
}
export const LABEL={
  id:'export.label',
  premise:'订单页已加载',
  action:'查看导出按钮',
  expected:'按钮显示「导出订单」',
  forbidden:'按钮显示「Export orders」',
  citations:[],
  approval:{versionId:'V1',ref:ref('product-requirements','product')},
}
const RESUME='导出中断后恢复'
export const READINGS=[
  {id:'export.file/snapshot',behaviour:'export.file',when:RESUME,text:'恢复后仍导出开始时的那份快照',
    expected:'文件笔数等于原快照笔数',observed:'snapshotRows',citations:[doc('ticket')]},
  {id:'export.file/latest',behaviour:'export.file',when:RESUME,text:'恢复时按最新范围重新导出',
    expected:'文件笔数等于最新范围笔数',observed:'latestRows',citations:[doc('ticket')]},
  {id:'export.file/mixed',behaviour:'export.file',when:RESUME,text:'保留已写出的部分，其余按最新范围补齐',
    expected:'文件前一部分来自原快照，其余来自最新范围',citations:[doc('ticket')]},
]
export const RULE={id:'one-scope',text:'一个导出文件只属于一个范围，不得混用两个快照',excludes:['export.file/mixed'],
  citations:[doc('rules')]}
export const FACTS=[
  {name:'snapshotRows',value:SNAPSHOT,citations:[doc('job')]},
  {name:'interruptedAtRow',value:INTERRUPTED_AT,citations:[doc('job')]},
  {name:'addedRows',value:ADDED,citations:[doc('job')]},
  // The latest scope, read again at recovery: what the snapshot held and what was added since.
  {name:'latestRows',value:SNAPSHOT+ADDED,citations:[doc('job')]},
]
// The record as it stands before anyone was asked.
export const baseline=(over={})=>({
  revision:0,
  behaviours:[structuredClone(EXPORT)],
  readings:structuredClone(READINGS),
  rules:[structuredClone(RULE)],
  decisions:[],
  facts:structuredClone(FACTS),
  ...over,
})
export const failure=(over={})=>({
  source:'failure',
  goal:'订单导出中断后恢复，得到一份完整的导出文件',
  target:{projectId:'orders',versionId:'V2'},
  about:['export.file'],
  excludes:[],
  failure:{observed:'导出 1248 笔，进行到第 600 笔时进程中断；恢复前新增 36 笔'},
  ...over,
})
// What a search that found nothing says, completely.
export const EMPTY={hits:[],counterexamples:[],complete:true}
// The record after the responsible person chose a reading of the question the draft asked.
export const answered=(held,draft,reading)=>{
  const option=draft.questions.flatMap(question=>question.options).find(option=>option.reading===reading)
  assert.ok(option,`the draft offers no reading ${reading}`)
  return {...held,revision:held.revision+1,decisions:[...held.decisions,structuredClone(option.decision)]}
}

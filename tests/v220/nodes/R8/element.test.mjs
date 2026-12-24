import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {createHash} from 'node:crypto'
import {matching,pageOf} from '../../../../apps/tally-web/src/elements/views.ts'
import {findElements,candidate} from '../../../../apps/tally-web/src/elements/find.mjs'
import {layout} from '../../../../apps/tally-web/src/features/v220/tasks/index.ts'
import {syncDraftContext} from '../../../../apps/tally-web/src/features/v220/conversations/index.ts'

test('locked projections are unchanged and catalog is a shortlist only',()=>{
 const dir=new URL('../../../../apps/tally-web/src/elements/r3/',import.meta.url)
 const pin=JSON.parse(readFileSync(new URL('pin.json',dir)))
 for(const name of ['ui','core'])assert.equal(createHash('sha256').update(readFileSync(new URL(name+'.mjs',dir))).digest('hex'),pin.sha256[name])
 assert.equal(findElements('').length,14)
 for(const [input,id] of [['Chat 对话页面','ui.chat.page'],['Task DAG页面','ui.dag.page'],['列表页面','ui.list.page'],['模型路由','agent.llm.route']]){
  const result=candidate(input)
  assert.equal(result.adopted,false)
  assert.equal(result.candidates[0].id,id)
  assert.equal(result.commit,pin.commit)
 }
 assert.deepEqual(findElements('语义去重'),[])
 assert.deepEqual(findElements('unknowncapability'),[])
})
test('search sees projected values only and page retains identity',()=>{
 const rows=[{name:'A12',hidden:'secret'},{name:'A2'}]
 const page=(query,n)=>pageOf(rows,r=>({name:r.name}),query,'name',false,n,1)
 assert.equal(page('secret',1).total,0)
 assert.equal(page('',1).items[0],rows[1])
 assert.equal(page('',3).items[0],rows[0])
 assert.equal(page(' A2 ',2).page,1)
})
test('long history crosses element batch limit without dropping messages',()=>{
 const rows=Array.from({length:5002},(_,i)=>({seq:i,text:i>=4999?'Hit':'other'}))
 assert.deepEqual(matching(rows,'hit'),rows.slice(-3))
})
test('same-layer source order preserved, duplicate and missing edges rejected',()=>{
 const n=(taskId,...deps)=>({key:{taskId},dependsOn:deps.map(taskId=>({taskId}))})
 const {rows}=layout([n('A'),n('B'),n('C','B'),n('D','A')])
 assert.deepEqual(rows[1].map(v=>v.key.taskId),['C','D'])
 assert.throws(()=>layout([n('A'),n('B','A','A')]))
 assert.throws(()=>layout([n('A','B')]))
 assert.throws(()=>layout([n('A','B'),n('B','A')]))
 assert.equal(layout(Array.from({length:1001},(_,i)=>n('t'+i))).rows[0].length,1001)
})
test('old host large schemas preserve text and pending receipt identity',()=>{
 const pending={id:'old'},fields=Array.from({length:129},(_,i)=>({name:'a'+i}))
 const {draft,pruned}=syncDraftContext({pending,text:'draft',form:{a128:'value',old:'drop'}},{fields,targetRevision:2})
 assert.deepEqual(draft.form,{a128:'value'})
 assert.deepEqual(pruned,['old'])
 assert.equal(draft.text,'draft')
 assert.equal(draft.pending,pending)
})

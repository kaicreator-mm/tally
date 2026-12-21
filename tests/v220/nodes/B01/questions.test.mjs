// W02: the intent and its scope. Asked only where the readings differ in what would be observed.
import test from 'node:test'
import assert from 'node:assert/strict'
import {EMPTY,EXPORT,FACTS,LABEL,READINGS,RULE,answered,baseline,doc,failure,load,ok} from './fixtures.mjs'

test('the interrupted order export asks one question: the original snapshot or the latest scope, and nothing else',async()=>{
  const {deriveCriteria}=await load()
  const draft=ok(deriveCriteria(failure(),baseline(),EMPTY))
  assert.equal(draft.questions.length,1)
  const [question]=draft.questions
  assert.deepEqual([question.id,question.behaviour,question.when],['export.file@1','export.file','导出中断后恢复'])
  assert.deepEqual(question.options.map(option=>[option.reading,option.text]),
    [['export.file/snapshot','恢复后仍导出开始时的那份快照'],['export.file/latest','恢复时按最新范围重新导出']])
  // The reading that writes part of each scope into one file is ruled out by the project rule first.
  assert.deepEqual(draft.excluded,[{reading:'export.file/mixed',by:'rule',rule:'one-scope'}])
  assert.equal(draft.status,'clarification')
})

test('the known facts, the open readings and the observable results are listed apart',async()=>{
  const {deriveCriteria}=await load()
  const draft=ok(deriveCriteria(failure(),baseline(),EMPTY))
  assert.deepEqual(draft.known.map(fact=>[fact.name,fact.value]),[['snapshotRows',1248],['latestRows',1284]])
  assert.deepEqual(draft.criteria.map(criterion=>criterion.id),['export.file'])
  assert.deepEqual(draft.questions[0].options.map(option=>[option.reading,option.criterion.expected]),
    [['export.file/snapshot',{text:'文件笔数等于原快照笔数',value:1248}],
      ['export.file/latest',{text:'文件笔数等于最新范围笔数',value:1284}]])
})

test('a question is not asked where the readings differ in words only',async()=>{
  const {deriveCriteria}=await load()
  const alike=[
    {...READINGS[0],id:'export.file/kept',text:'恢复后仍导出开始时的那份快照'},
    {...READINGS[1],id:'export.file/original',text:'恢复后导出原来的那份快照',expected:READINGS[0].expected,observed:'snapshotRows'},
  ]
  const draft=ok(deriveCriteria(failure(),baseline({readings:alike}),EMPTY))
  assert.deepEqual(draft.questions,[])
  assert.deepEqual(draft.settled,[{behaviour:'export.file',when:'导出中断后恢复',readings:['export.file/kept','export.file/original']}])
  assert.deepEqual(draft.criteria.map(criterion=>[criterion.id,criterion.expected.value]),[['export.file',undefined],['export.file/kept',1248]])
  assert.equal(draft.status,'ready')
})

test('a single admissible reading is followed without a question',async()=>{
  const {deriveCriteria}=await load()
  const rules=[{...RULE,excludes:['export.file/mixed','export.file/latest']}]
  const draft=ok(deriveCriteria(failure(),baseline({rules}),EMPTY))
  assert.deepEqual(draft.questions,[])
  assert.deepEqual(draft.criteria.map(criterion=>criterion.id),['export.file','export.file/snapshot'])
})

test('a copy fix starts no analysis of persistence: only the behaviours it names are asked about',async()=>{
  const {deriveCriteria}=await load()
  const cut={hits:[],counterexamples:[],complete:false}
  const held=baseline({behaviours:[EXPORT,LABEL],readings:READINGS.map(reading=>({...reading,
    citations:[...reading.citations,{kind:'key',key:'P36-EXPORT'}]}))})
  const intent={source:'maintenance',goal:'把导出按钮的英文文案改成中文',target:{projectId:'orders',versionId:'V1'},
    about:['export.label'],excludes:[],maintenance:{versionId:'V1',feedback:'按钮显示的是英文'}}
  const copy=ok(deriveCriteria(intent,held,cut))
  assert.deepEqual([copy.questions,copy.known,copy.excluded,copy.gaps,copy.nonGoals],
    [[],[],[],[],[{basis:'scope',behaviours:['export.file']}]])
  assert.deepEqual(copy.criteria.map(criterion=>[criterion.id,criterion.expected]),[['export.label',{text:'按钮显示「导出订单」'}]])
  assert.equal(copy.status,'ready')
  // The same record, asked about the export file itself with the same cut search, is another matter.
  const file=ok(deriveCriteria({...intent,about:['export.file']},held,cut))
  assert.equal(file.gaps.some(gap=>gap.code==='EVIDENCE_INCOMPLETE'),true)
  assert.equal(file.status,'blocked')
})

test('a decision made on what is unchanged settles the question: the chosen reading becomes a criterion',async()=>{
  const {deriveCriteria}=await load()
  const first=ok(deriveCriteria(failure(),baseline(),EMPTY))
  const kept=ok(deriveCriteria(failure(),answered(baseline(),first,'export.file/snapshot'),EMPTY))
  assert.deepEqual([kept.questions,kept.gaps,kept.status,kept.revision,kept.parent,kept.baseline.revision],
    [[],[],'ready',2,1,1])
  assert.deepEqual(kept.criteria.map(criterion=>[criterion.id,criterion.expected.value]),
    [['export.file',undefined],['export.file/snapshot',1248]])
  const rebuilt=ok(deriveCriteria(failure(),answered(baseline(),first,'export.file/latest'),EMPTY))
  assert.deepEqual(rebuilt.criteria.map(criterion=>[criterion.id,criterion.expected.value]),
    [['export.file',undefined],['export.file/latest',1284]])
})

test('a decision of an earlier version does not hold once what it was made on changed',async()=>{
  const {deriveCriteria}=await load()
  const first=ok(deriveCriteria(failure(),baseline(),EMPTY))
  const recorded=answered(baseline(),first,'export.file/snapshot')
  const move=(change)=>ok(deriveCriteria(failure(),{...recorded,...change(recorded)},EMPTY))
  // A new interruption: the snapshot is another one now.
  const other=move(held=>({revision:held.revision+1,
    facts:held.facts.map(fact=>fact.name==='snapshotRows'?{...fact,value:1300}:fact)}))
  assert.deepEqual(other.gaps.map(gap=>[gap.code,gap.about]),[['DECISION_STALE','export.file/snapshot']])
  assert.match(other.gaps[0].detail,/已知事实 snapshotRows 已变化/)
  assert.deepEqual([other.questions.length,other.status],[1,'clarification'])
  assert.equal(other.criteria.some(criterion=>criterion.id==='export.file/snapshot'),false)
  assert.match(move(held=>({revision:held.revision+1,
    readings:held.readings.map(reading=>reading.id==='export.file/latest'?{...reading,text:'改过的说法'}:reading)})).gaps[0].detail,
  /口径 export\.file\/latest 的文字已修订/)
  assert.match(move(held=>({revision:held.revision+1,
    behaviours:held.behaviours.map(behaviour=>({...behaviour,forbidden:'改过的禁止结果'}))})).gaps[0].detail,/行为陈述已修订/)
  assert.match(move(held=>({revision:held.revision+1,
    readings:[...held.readings,{...READINGS[0],id:'export.file/again',text:'另一种说法'}]})).gaps[0].detail,/可选项有增减/)
  // A change that touches none of it leaves the decision standing.
  const aside=move(held=>({revision:held.revision+1,facts:[...held.facts,{name:'windowWidth',value:375,citations:[doc('job')]}]}))
  assert.deepEqual([aside.gaps,aside.questions,aside.status],[[],[],'ready'])
})

test('a decision that names a reading the project rules out does not hold',async()=>{
  const {deriveCriteria}=await load()
  const held=baseline({decisions:[{reading:'export.file/mixed',decidedOn:{facts:{},readings:{},behaviour:'b'.repeat(64)}}]})
  const draft=ok(deriveCriteria(failure(),held,EMPTY))
  assert.deepEqual(draft.gaps.map(gap=>[gap.code,gap.about]),[['DECISION_STALE','export.file/mixed']])
  assert.match(draft.gaps[0].detail,/项目规则 one-scope/)
  assert.deepEqual(draft.questions[0].options.map(option=>option.reading),['export.file/snapshot','export.file/latest'])
})

test('an intent that is bound to no version stays a draft',async()=>{
  const {deriveCriteria}=await load()
  const draft=ok(deriveCriteria({...failure(),target:{projectId:'orders',versionId:null}},baseline(),EMPTY))
  assert.equal(draft.scheduled,false)
  assert.equal(draft.questions.length,1)
})

test('readings for different situations are different questions',async()=>{
  const {deriveCriteria}=await load()
  const parallel='两个导出同时开始'
  const readings=[...READINGS,
    {...READINGS[0],id:'export.file/snapshot-parallel',when:parallel,text:'两份文件各自成一个范围'},
    {...READINGS[1],id:'export.file/latest-parallel',when:parallel,text:'合并成一份文件'}]
  const draft=ok(deriveCriteria(failure(),baseline({readings}),EMPTY))
  assert.deepEqual(draft.questions.map(question=>[question.id,question.when,question.options.length]),
    [['export.file@1','导出中断后恢复',2],['export.file@2',parallel,2]])
})

test('a fact the readings of the scope rely on is listed, one the scope never touches is not',async()=>{
  const {deriveCriteria}=await load()
  const draft=ok(deriveCriteria(failure(),baseline({facts:[...FACTS,{name:'windowWidth',value:375,citations:[doc('job')]}]}),EMPTY))
  assert.deepEqual(draft.known.map(fact=>fact.name),['snapshotRows','latestRows'])
})

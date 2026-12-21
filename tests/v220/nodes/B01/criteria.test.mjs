// W03: behaviour as criteria. A result is expected only while a contract states it.
import test from 'node:test'
import assert from 'node:assert/strict'
import {EMPTY,EXPORT,FACTS,LABEL,READINGS,RULE,answered,baseline,failure,load,ok,ref} from './fixtures.mjs'

test('a criterion names its premise, its action, the result to observe and the result that must not occur',async()=>{
  const {deriveCriteria}=await load()
  const draft=ok(deriveCriteria(failure(),baseline(),EMPTY))
  const [statement]=draft.criteria
  assert.deepEqual(statement,{
    id:'export.file',
    behaviour:'export.file',
    premise:EXPORT.premise,
    action:EXPORT.action,
    expected:{text:EXPORT.expected},
    forbidden:EXPORT.forbidden,
    proofs:[{kind:'ref',ref:ref('product-requirements','product')}],
    counterexamples:[],
  })
  for(const {criterion} of draft.questions[0].options){
    assert.equal(criterion.premise,'导出中断后恢复')
    assert.equal(criterion.action,EXPORT.action)
    assert.match(criterion.forbidden,/混有两个范围/)
    assert.deepEqual(criterion.proofs.map(proof=>proof.kind),['ref','ref'])
  }
})

test('keeping the snapshot gives 1248 rows and rebuilding gives 1284: never both in one set, never a mix',async()=>{
  const {deriveCriteria}=await load()
  const open=ok(deriveCriteria(failure(),baseline(),EMPTY))
  // While the question is open, neither reading is adopted.
  assert.deepEqual(open.criteria.map(criterion=>criterion.id),['export.file'])
  for(const [reading,total,other] of [['export.file/snapshot',1248,1284],['export.file/latest',1284,1248]]){
    const draft=ok(deriveCriteria(failure(),answered(baseline(),open,reading),EMPTY))
    assert.deepEqual(draft.criteria.map(criterion=>criterion.expected.value),[undefined,total])
    assert.equal(JSON.stringify(draft.criteria).includes(String(other)),false)
    assert.equal(draft.criteria.some(criterion=>criterion.id==='export.file/mixed'),false)
  }
})

test('a statement nobody approved sets no expectation',async()=>{
  const {deriveCriteria}=await load()
  const draft=ok(deriveCriteria(failure(),baseline({behaviours:[{...EXPORT,approval:undefined}]}),EMPTY))
  assert.deepEqual([draft.criteria,draft.questions,draft.known],[[],[],[]])
  assert.deepEqual(draft.gaps.map(gap=>[gap.code,gap.about]),[['APPROVAL_MISSING','export.file']])
  assert.deepEqual(draft.behaviours.map(behaviour=>[behaviour.change,behaviour.standing]),[['added','draft']])
  assert.equal(draft.status,'blocked')
})

test('an intent about a behaviour nobody stated has no contract to set an expectation from',async()=>{
  const {deriveCriteria}=await load()
  const draft=ok(deriveCriteria({...failure(),about:['export.file','nobody.stated']},baseline(),EMPTY))
  assert.deepEqual(draft.gaps,[{code:'NO_CONTRACT',about:'nobody.stated',detail:'基线没有这条行为的陈述。预期无处可依，回查合同。'}])
  assert.deepEqual(draft.behaviours.map(behaviour=>behaviour.id),['export.file'])
  assert.equal(draft.status,'blocked')
})

test('what the intent says the result should be never becomes an expected result',async()=>{
  const {deriveCriteria}=await load()
  const open=ok(deriveCriteria(failure(),baseline(),EMPTY))
  const held=answered(baseline(),open,'export.file/snapshot')
  const draft=ok(deriveCriteria({...failure(),goal:'恢复后文件应有 1284 笔，不是 1248 笔'},held,EMPTY))
  assert.deepEqual([draft.questions,draft.gaps],[[],[]])
  assert.deepEqual(draft.criteria.map(criterion=>criterion.expected.value),[undefined,1248])
})

test('a reading nothing vouches for is not offered, and the requirement stops on it',async()=>{
  const {deriveCriteria}=await load()
  const readings=READINGS.map(reading=>reading.id==='export.file/latest'
    ?{...reading,citations:[{kind:'key',key:'P36-NOWHERE'}]}:reading)
  const draft=ok(deriveCriteria(failure(),baseline({readings}),EMPTY))
  assert.deepEqual(draft.excluded,[{reading:'export.file/latest',by:'unfounded'},
    {reading:'export.file/mixed',by:'rule',rule:'one-scope'}])
  assert.deepEqual(draft.gaps,[{code:'SOURCE_UNCONFIRMED',about:'P36-NOWHERE',detail:'检索没有返回这条带出处、已核实的记录。'}])
  assert.deepEqual([draft.questions,draft.status],[[],'blocked'])
})

test('a project rule that lost its source rules nothing out: its reading is asked about like the others',async()=>{
  const {deriveCriteria}=await load()
  const rules=[{...RULE,citations:[{kind:'key',key:'P36-NOWHERE'}]}]
  const draft=ok(deriveCriteria(failure(),baseline({rules}),EMPTY))
  assert.deepEqual(draft.excluded,[])
  assert.deepEqual(draft.questions[0].options.map(option=>option.reading),
    ['export.file/snapshot','export.file/latest','export.file/mixed'])
  assert.deepEqual(draft.gaps.map(gap=>gap.code),['SOURCE_UNCONFIRMED'])
  assert.equal(draft.status,'blocked')
})

test('a reading whose fact the record does not hold cannot be observed',async()=>{
  const {deriveCriteria}=await load()
  const draft=ok(deriveCriteria(failure(),baseline({facts:FACTS.filter(fact=>fact.name!=='latestRows')}),EMPTY))
  assert.deepEqual(draft.excluded,[{reading:'export.file/latest',by:'fact-missing'},
    {reading:'export.file/mixed',by:'rule',rule:'one-scope'}])
  assert.deepEqual(draft.gaps.map(gap=>[gap.code,gap.about]),[['FACT_MISSING','export.file/latest']])
  assert.deepEqual([draft.questions,draft.status],[[],'blocked'])
})

test('non-goals are what the requester rules out and the behaviours outside the scope',async()=>{
  const {deriveCriteria}=await load()
  const draft=ok(deriveCriteria({...failure(),excludes:['不改导出文件的编码']},
    baseline({behaviours:[EXPORT,LABEL],readings:READINGS}),EMPTY))
  assert.deepEqual(draft.nonGoals,[{basis:'request',text:'不改导出文件的编码'},{basis:'scope',behaviours:['export.label']}])
})

test('the behaviour comparison says what is added, what is fixed and what is kept',async()=>{
  const {deriveCriteria}=await load()
  const held=baseline({behaviours:[EXPORT,{...LABEL,approval:undefined}]})
  const fixed=ok(deriveCriteria(failure(),held,EMPTY))
  assert.deepEqual(fixed.behaviours.map(behaviour=>[behaviour.id,behaviour.change,behaviour.standing]),
    [['export.file','fixed','approved']])
  const goal={source:'goal',goal:'导出中断后也能得到文件',target:{projectId:'orders',versionId:'V2'},
    about:['export.file','export.label'],excludes:[]}
  const kept=ok(deriveCriteria(goal,held,EMPTY))
  assert.deepEqual(kept.behaviours.map(behaviour=>[behaviour.id,behaviour.change]),
    [['export.file','kept'],['export.label','added']])
  // The record holds one gap, for the statement that is a draft.
  assert.deepEqual(kept.gaps.map(gap=>gap.about),['export.label'])
})

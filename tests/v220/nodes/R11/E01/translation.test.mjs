import test from 'node:test'
import assert from 'node:assert/strict'
import {sha256} from '../../../../../packages/tally-contracts/src/r11/index.ts'
import {evaluateDirections,termGaps} from '../../../../../packages/tally-research-business/src/r11/quality.ts'
import {design,devRuns,retentionSamples,retentionOutputs} from './fixtures.mjs'

const arms={baseline:design.baseline,candidate:design.candidate}
const policy={budgetEqual:true}

test('per-direction paired tables preserve frozen sample order and direction separation',()=>{
  const tables=evaluateDirections(design,devRuns,arms,policy)
  assert.deepEqual(tables.map(table=>table.direction),['zh-my','my-zh'])
  const zh=tables[0],my=tables[1]
  assert.deepEqual(zh.sampleIds,['zh-my-1','zh-my-2'])
  assert.deepEqual(my.sampleIds,['my-zh-1','my-zh-2'])
  assert.deepEqual(zh.rows.map(row=>row.delta),[8,7])
  assert.deepEqual(my.rows.map(row=>row.delta),[8,7])
  assert.equal(zh.meanScoredDelta,7.5)
  assert.equal(my.meanScoredDelta,7.5)
  assert.equal(zh.scoredPairs,2)
  assert.equal(my.scoredPairs,2)
  assert.equal(zh.eligible,true)
  assert.equal(my.eligible,true)
  assert.equal(zh.verdict,'CANDIDATE')
  assert.equal(my.verdict,'CANDIDATE')
  assert.equal(zh.totalSamples,2)
  assert.equal(zh.qualityDenominator,2)
  assert.deepEqual(zh.scoredSamples,{baseline:2,candidate:2})
  assert.equal(my.totalSamples,2)
  const reversed=evaluateDirections(design,[...devRuns].reverse(),arms,policy)
  assert.deepEqual(reversed,tables)
})

test('NFC terminology, empty failed output, real ms/mib and missing terms remain independent checks',()=>{
  assert.deepEqual(termGaps(['é'],'e\u0301'),[])
  assert.deepEqual(termGaps(['仰光'],'仰光市'),[])
  assert.deepEqual(termGaps(['仰光'],'其他'),['仰光'])
  assert.deepEqual(termGaps(['仰光'],''),['仰光'])
  assert.deepEqual(termGaps(['仰光'],null),['仰光'])
  const failed=[...devRuns]
  const index=failed.findIndex(run=>run.sample==='zh-my-2'&&run.arm==='candidate')
  failed[index]={sample:'zh-my-2',arm:'candidate',protocol:design.protocol,budget:design.budget,
    failure:'timeout',ms:15,mib:22}
  const zh=evaluateDirections(design,failed,arms,policy)[0]
  const row=zh.rows.find(item=>item.id==='zh-my-2')
  assert.equal(row.candidate.status,'FAILED')
  assert.equal(row.candidate.quality,null)
  assert.equal(row.candidate.ms,15)
  assert.equal(row.candidate.mib,22)
  assert.equal(row.candidate.outputDigest,sha256(''))
  assert.equal(row.delta,null)
  assert.deepEqual(row.candidate.missingTerms,['ဆေးရုံ'])
  assert.equal(zh.failures.candidate,1)
  assert.equal(zh.failureRate.candidate,0.5)
  assert.equal(zh.totalSamples,2)
  assert.equal(zh.qualityDenominator,2)
  assert.deepEqual(zh.scoredSamples,{baseline:2,candidate:1})
  assert.equal(zh.scoredPairs,1)
  assert.equal(zh.meanScoredDelta,8)
  assert.equal(zh.verdict,'BASELINE')
  assert.equal(zh.reason,'FAILED_SAMPLE')
})

test('missing rows and unequal budgets are incomplete rather than silently ranked',()=>{
  const missing=devRuns.filter(run=>!(run.sample==='zh-my-1'&&run.arm==='baseline'))
  const tables=evaluateDirections(design,missing,arms,policy)
  const zh=tables[0]
  assert.equal(zh.verdict,'INCOMPLETE')
  assert.equal(zh.reason,'MISSING_ARM')
  assert.deepEqual(zh.missing,[{sample:'zh-my-1',arm:'baseline'}])
  assert.equal(zh.totalSamples,2)
  assert.equal(zh.qualityDenominator,2)
  assert.deepEqual(zh.scoredSamples,{baseline:1,candidate:2})
  assert.equal(zh.scoredPairs,1)
  assert.equal(zh.meanScoredDelta,7)
  assert.equal(zh.rows[0].baseline.status,'MISSING')
  assert.equal(tables[1].verdict,'CANDIDATE')
  const budget=evaluateDirections(design,devRuns,arms,{budgetEqual:false})
  assert.ok(budget.every(table=>table.verdict==='INCOMPLETE'&&table.reason==='BUDGET_MISMATCH'))
  const retention=evaluateDirections(
    {...design,samples:retentionSamples},
    retentionSamples.flatMap(sample=>['baseline','candidate'].map(arm=>({
      sample:sample.id,arm,protocol:design.protocol,budget:design.budget,quality:arm==='baseline'?80:88,
      ms:12,mib:20,output:retentionOutputs[sample.id][arm],
    }))),
    arms,
    {minQuality:80,budgetEqual:true},
  )
  assert.deepEqual(retention.map(table=>table.sampleIds),[['ret-zh-my'],['ret-my-zh']])
  assert.ok(retention.every(table=>table.rows[0].candidate.missingTerms.length===0))
})

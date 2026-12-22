import test from 'node:test'
import assert from 'node:assert/strict'
import {followUpGoal, validateFollowUp} from '../../../../apps/tally-web/src/features/v220/delivery/model.ts'

const row = {source: 'release/rel-42', decision: 'rollback', actor: 'ops', time: '2026-12-22T09:00:00.000Z'}

test('runtime follow-up carries the exact source and decision reference in the persisted goal', () => {
  const goal = followUpGoal(row, 'restore orders after rollback')
  assert.ok(goal.includes(row.source), 'source must be exact')
  assert.ok(goal.includes(row.decision), 'decision must be exact')
  assert.ok(goal.includes(row.actor), 'actor identifies who made the decision')
  assert.ok(goal.includes(row.time), 'time identifies the exact record')
  assert.ok(goal.endsWith('restore orders after rollback'))
})

test('runtime follow-up validates version, goal and acceptance before any write', () => {
  const input = {canonicalVersion: ' 2.3-followup ', goal: ' restore orders ', acceptance: ' all rows restored '}
  assert.deepEqual(validateFollowUp(row, input), {
    versionName: '2.3-followup',
    goal: followUpGoal(row, 'restore orders'),
    acceptance: 'all rows restored'
  })
  for (const bad of [
    {...input, canonicalVersion: '   '},
    {...input, canonicalVersion: '2.3\nnext'},
    {...input, goal: '   '},
    {...input, acceptance: '   '},
    {...input, acceptance: 'x'.repeat(4097)},
    {...input, goal: 'x'.repeat(4096)}
  ]) assert.throws(() => validateFollowUp(row, bad), Error, JSON.stringify(bad).slice(0, 80))
})

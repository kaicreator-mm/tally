import test from 'node:test'
import assert from 'node:assert/strict'
import {setup,approveCli,candidate,checkCommand,saveCommand} from '../H03/fixtures.mjs'
import {parseExecution} from '../../../../packages/tally-contracts/src/teams/index.ts'
import {driverOf} from '../../../../apps/tally-host/src/executor/index.ts'
test('the host-approved executable for a checked CLI model survives profile resolution',async t=>{
 const s=await setup();t.after(()=>s.space.remove())
 const model='approved-z'
 assert.equal(approveCli(s.store,model,'zcode').kind,'applied')
 const {endpoint,...rest}=candidate()
 const cli={...rest,source:'CODEX_CLI',model}
 const checked=(await checkCommand(s.owner,{candidate:cli},'check-2')).body.check
 assert.equal(checked.passed,true)
 assert.equal((await saveCommand(s.owner,{candidate:cli,checkId:checked.checkId},'save-1')).status,200)
 const resolved=await s.policy.resolveProfile(s.ownerAccountId,s.P.projectId)
 assert.equal(resolved.ok,true)
 const task=parseExecution({mode:'agent',adapterId:'zcode',profileRevision:resolved.value.profileRevision,capabilities:['edit'],writeSet:['src/A']})
 assert.equal(task.ok,true)
 assert.equal(driverOf(resolved.value),task.value.adapterId)
})

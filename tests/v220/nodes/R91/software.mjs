// Test-only software chain for the temporary installed.py project.
import assert from 'node:assert/strict'
import {join} from 'node:path'
import {openKnown} from '../../../../apps/tally-host/src/storage/index.ts'
import {withCutover} from '../../../../apps/tally-host/src/routes/index.ts'
import {CUTOVER} from '../../../../apps/tally-host/src/cutover/index.ts'
import {projectFixture} from '../I01/project-fixture.mjs'

const [directory,projectId,versionId]=process.argv.slice(2)
assert.equal(directory,join(process.env.R91_TEST_ROOT,'data'))
const {store}=openKnown({directory,evidenceDirectory:directory+'.continuity',namespace:'tally',migrations:withCutover(CUTOVER)})
const cleanup=[]
try{
 const {stage}=projectFixture({after:f=>cleanup.push(f)},{existing:{store,scope:{projectId,versionId}}})
 await stage('requirements')('PRD')
 await stage('architecture')('ARCH')
 const build=stage('implementation')
 await build('D1')
 await build('IT','FAILED')
 const fixed=await build('D1')
 await build('IT')
 const verify=stage('testing')
 for(const task of ['Q1','Q2','Q3'])await verify(task)
 const review=await verify('QA','CHANGED','bob','ACCEPT '+fixed.candidate)
 assert.equal(review.candidate,fixed.candidate)
 assert.notEqual(review.actor,fixed.actor)
}finally{
 store.close()
 for(const f of cleanup)f()
}

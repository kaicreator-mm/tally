import {softwareSteps} from './extension.ts'
export const software={id:'software',steps:softwareSteps.map(s=>s.id),outputs:['software'],rule:'Bind independent QA to the exact build candidate.'}
export {proposePhase} from './plan.ts'

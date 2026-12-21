// The quality module (B03): the verdict on one candidate's evidence, and what to verify again.
export {classifyEvidence} from './verdict.ts'
export type {AtomState,Gap,GapCode,MatrixRow,Outcome,Verdict,Where} from './verdict.ts'
export {planRecheck} from './recheck.ts'
export type {Because,Fix,Recheck} from './recheck.ts'
export type {Binding,Candidate,Contract,Observation,Observations,Obligation,Required,Source,Stated,Standing,Tests}
  from './evidence.ts'
export type {Facts,Hit,Limit,Place} from './search.ts'

// Project model policies: the decision table of CORE §3, the resolution of a request to a profile
// revision, the binding of INHERIT, OFF or a PIN, and the project's policy page. I01 mounts `routes`
// in front of its own table; E04, E01, H11 and W02 call `resolveProfile` or read the page.
export type {PolicyDeps,PolicyService,Resolution,Snapshot} from './service.ts'
export {createModelPolicy} from './service.ts'
export {MODEL_POLICY} from './schema.ts'
export {decide,requiredProbes} from './decide.ts'
export type {Facts,Line,Needs,PolicyMode,PolicyRecord,Stopped,Unavailable,Use,Verdict} from './decide.ts'

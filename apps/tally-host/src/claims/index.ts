// The claims module: its tables, registered by it; the service over them; and the rules over
// resources, native dependencies and readiness, as pure functions for whoever judges a task.
export {CLAIMS} from './schema.ts'
export {createClaims} from './service.ts'
export type {AcquireRequest,ClaimDeps,ClaimOptions,ClaimRecord,ClaimRef,ClaimService,ClaimState,Head,Liveness,NativeEdges,Owner}
  from './service.ts'
export {assess} from './readiness.ts'
export type {Facts,Holder,Readiness,Ready,Stopped} from './readiness.ts'
export {closure,edgesOf,loop} from './edges.ts'
export type {Closure,Edge,EdgeView,Loop,Unclosed} from './edges.ts'
export {exclusive,normalizePath,overlaps,resourceKey,resourcesOf} from './resources.ts'

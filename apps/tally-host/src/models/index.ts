// Model profiles and their checks: list, check, save. A revision is immutable; a check binds who ran
// it, the digest of the configuration, the connection and how long it holds; a save verifies that
// again or, for a disabled profile, needs none of it. I01 mounts `routes` in front of its own table
// and hands `createLoopbackGateway` the host's credentials.
export type {ApprovedBinding,ApprovedCliModel,Binding,CliTarget,CredentialRefs,CredentialSource,Gateway,Probe,ProbeKind,ProbeResult,
  Route} from './ports.ts'
export type {Change,CheckReceipt,Config,ProbeLine,ProfileRevision} from './values.ts'
export {configDigest,redactedDiff} from './values.ts'
export {createLoopbackGateway} from './gateway.ts'
export type {GatewayOptions} from './gateway.ts'
export {MODELS} from './schema.ts'
export {CHECK_TTL_MS,createModels} from './service.ts'
export type {ModelDeps,ModelOptions,ModelService} from './service.ts'
// What the policy module reads of the same tables, and the one way to write.
export {bindingRow,cliModelRow,hasProfile,profileRow,profileRows,rowOf,validChecks,writing} from './store.ts'
export type {Decision,Read} from './store.ts'

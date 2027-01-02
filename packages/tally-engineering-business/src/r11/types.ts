// R11-F01 Task Chat & cross-day memory contracts (pure DTOs, browser-safe, model-free).
import type {Phase,TaskKey} from '../../../tally-contracts/src/index.ts'

export type R14Bindings = {
  pin?: {commit?:string,packageVersion?:string,digests?:Record<string,string>},
  digests?: Record<string,string>,
  planRoutes?: (...args: any[]) => any,
  reduceProposal?: (...args: any[]) => any,
  prefillValues?: (...args: any[]) => any,
  planMemory?: (...args: any[]) => any,
  guardTransition?: (...args: any[]) => any,
  validateTemplate?: (...args: any[]) => any,
  assessData?: (...args: any[]) => any,
}

export type R14CapabilityReport = {
  connected: boolean,
  r14Connected: boolean,
  completion: 'CONNECTED_R14_1'|'PARTIAL_NO_R14',
  mode: 'R14_1'|'MANUAL_FALLBACK',
  manualEntryAvailable: true,
  pin: {repository:string,commit:string,packageVersion:string,standard:string},
  componentVersion: string,
  capabilities: Record<string,boolean>,
  missingCapabilities: string[],
  reasonCodes: string[],
}

export type AuthContext = {
  userId: string,
  grantId: string,
  epoch: number,
  projectIds: string[],
  versionId: string,
  revoked?: boolean,
  expiresAt?: number,
  revokedRefs?: string[],
}

export type VisibleTask = {
  id: string,
  revision?: number,
  phase?: string,
  allowedOps?: string[],
}

export type TemplateId = 'train'|'intake'|'general'
export type ProposalStatus = 'pending'|'consumed'|'expired'|'invalidated'|'cancelled'

export type FieldSpec = {
  name: string,
  label: {zh:string,en:string},
  schema: Record<string,unknown>,
}

export type ProposalTemplate = {
  templateId: TemplateId,
  definitionId: string,
  version: string,
  phase: Phase,
  label: {zh:string,en:string},
  requiredFields: string[],
  fields: FieldSpec[],
  schema: {type:'object',properties:Record<string,Record<string,unknown>>},
}

export type ProposalCard = {
  schemaVersion: 1,
  proposalId: string,
  revision: number,
  userId: string,
  projectId: string,
  versionId: string,
  timeZone: string,
  messageId: string,
  partKey: string,
  partIndex: number,
  span: [number,number],
  fragment: string,
  origin: 'chat'|'manual',
  templateId: TemplateId,
  action: 'CREATE'|'OPEN_EXISTING',
  targetTaskId?: string,
  expectedRevision?: number,
  dispatchBlock?: 'TARGET_NOT_VISIBLE',
  status: ProposalStatus,
  values: Record<string,unknown>,
  fieldSources: Record<string,string>,
  missingFields: string[],
  grantId: string,
  grantEpoch: number,
  contextVersion: string,
  createdAt: number,
  expiresAt: number,
  r14Connected: boolean,
  mode: 'R14_1'|'MANUAL_FALLBACK',
  completion: 'CONNECTED_R14_1'|'PARTIAL_NO_R14',
  r14Doc?: Record<string,any>,
  r14CreateIntent?: Record<string,any>,
  openedTaskId?: string,
  openedTaskKey?: TaskKey,
  consumedAt?: number,
  invalidReason?: string,
}

export type SourceMessage = {
  messageId: string,
  userId: string,
  projectId: string,
  versionId: string,
  timeZone: string,
  text: string,
  digest: string,
  createdAt: number,
  grantId: string,
  grantEpoch: number,
}

export type TaskReceipt = {
  taskId: string,
  taskKey: TaskKey,
  proposalId: string,
  userId: string,
  projectId: string,
  versionId: string,
  values: Record<string,unknown>,
  initialStatus: string,
  status: string,
  action: 'CREATE'|'OPEN_EXISTING',
  openedAt: number,
  idempotencyKey: string,
  autoStart: false,
}

export type SummaryPartition = {
  userId: string,
  projectId: string,
  versionId: string,
  localDate: string,
  timeZone: string,
  key: string,
}

export type DailySummary = {
  summaryId: string,
  version: number,
  partition: SummaryPartition,
  localDate: string,
  timeZone: string,
  text: string,
  sourceRefs: string[],
  taskRefs: string[],
  proposalIds: string[],
  sourceDigests: Record<string,string>,
  sourceVersions: Record<string,string>,
  grantId: string,
  grantEpoch: number,
  observedAt: number,
  createdAt: number,
  status: 'active'|'withdrawn'|'superseded'|'revoked',
  supersedes?: string,
  withdrawnAt?: number,
  clueOnly: true,
  authoritative: false,
  kind: 'daily-clue',
  r14Connected: boolean,
}

export type ChatState = {
  schemaVersion: 1,
  projectId: string,
  versionId: string,
  timeZone: string,
  proposalTtlMs: number,
  proposals: ProposalCard[],
  messages: SourceMessage[],
  summaries: DailySummary[],
  tasks: TaskReceipt[],
  revokedSourceIds: string[],
  audit: Array<Record<string,unknown>>,
}

export type TaskPort = {
  createOrGet?: (req: Record<string,any>) => {taskId?:string}|void,
  openExisting?: (req: Record<string,any>) => {taskId?:string}|void,
}

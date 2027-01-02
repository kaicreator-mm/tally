// R11-F01 Task Chat & cross-day memory read-only consumer surface (Round-2 remediated).
// Chat never dispatches execution or trains models. Without a verified Domain Elements R14.1 binding
// it explicitly reports PARTIAL_NO_R14 and serves deterministic manual entry. Task creation/opening
// always requires a caller-provided TaskPort (async or sync) and consumes only on port success.
export {
  R14_PIN,R14_FILE_SHA256,R14_CLOSURE_FILES,R14_CAPABILITIES,inspectR14Capability,resolveR14Adapter,isForbiddenFieldKey,
} from './r14.ts'
export {
  PROPOSAL_TEMPLATES,TEMPLATE_DEFINITION_IDS,getTemplate,matchesFieldSchema,missingAndInvalidFields,
} from './templates.ts'
export {
  CHAT_SCHEMA_VERSION,DEFAULT_PROPOSAL_TTL_MS,createChatState,checkScopeAuth,isValidNow,isValidGrant,
  submitChatInput,createManualProposal,fillProposalFields,confirmProposal,listProjectProposals,
} from './chat.ts'
export {
  localDateOf,archiveDailySummary,withdrawSummary,revokeSourceRef,listDailySummaries,continueCrossDay,
} from './memory.ts'
export type {
  R14Bindings,R14CapabilityReport,R14Functions,ResolvedR14Adapter,
  AuthContext,VisibleTask,KnownVisibleTask,TemplateId,ProposalStatus,
  FieldSpec,ProposalTemplate,ProposalCard,SourceMessage,RevokedSourceRecord,TaskReceipt,SummaryPartition,DailySummary,
  ChatState,TaskPort,TaskPortResponse,
} from './types.ts'

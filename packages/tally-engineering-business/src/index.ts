export {composeWorkflow,checkInput,renderInput} from './workflows/index.ts'
export {proposePhase} from './phase-plans/index.ts'
export {applyPatch,validateFlow,graphDigest} from './impact/index.ts'
export {classifyEvidence,planRecheck} from './quality/index.ts'
export {assessDelivery,draftMaintenance,freezeMaintenance,publishMaintenance} from './delivery/index.ts'
export {recordExperience} from './experience/index.ts'
export {resolveBlueprint} from './blueprint/index.ts'
export type {ActionProposal,Packet} from './workflows/index.ts'
export type {Candidate,Required,Observations,Verdict} from './quality/index.ts'
export type {CriteriaDraft} from './requirements/index.ts'
export type {Manifest,Selection} from './blueprint/index.ts'
export {DIMENSIONS} from './decision/options.ts'
export {deriveCriteria} from './requirements/index.ts'
export {digest,requireFact,valid} from './tasks/index.ts'
export * from './engineering.ts'
export * from './project-plan.ts'
export * from './quality-run.ts'

export * from './compact-agent.ts'
export * from './semantic.ts'

// R8.1 C03 continuity reconciliation, evidence grading and affected scope (pure domain contracts).
export {
  reconcileContinuity,reconcileTasks,tryReconcileContinuity,
  classifyCriterionEvidence,isIndependentPassEvidence,observationFactsOf,
  CONFLICT_REASONS,
} from './continuity/reconcile.ts'
export type {
  ReconcileInput,ReconcileResult,TaskAssessment,CriterionAssessment,CriterionState,
  TaskExecutionSummary,IndependentVerification,TaskIndexTaskEntry,ContinuityCriterionInput,
  ContinuityTaskSpec,RegisteredTaskLink,ExplicitTaskLink,NativeIssueBinding,QualityEvidenceInput,
  SourceReadSummary,MatchDetail,ConflictDetail,UnmatchedCandidate,SkippedSource,
} from './continuity/reconcile.ts'
export {
  computeContinuityImpact,writeSetMatchesPath,normalizeRepoPath,isDocumentationPath,
  taskKeyString,compareTaskKeys,sameTaskKey,
} from './continuity/impact.ts'
export type {
  ImpactTaskNode,ContinuityImpactInput,ContinuityImpactResult,ImpactDetail,
} from './continuity/impact.ts'
export {
  UNMATCHED_MATERIAL_ACTION,UNMATCHED_GAP_CODE,materialBriefFromCard,materialBriefsFromProposal,
  smartBodyExcerpt,sanitizeExcerptField,sourceHrefForScope,externalGithubUrlOf,
} from './continuity/material-brief.ts'
export type {MaterialBriefView} from './continuity/material-brief.ts'

// R8.1 D02B manual candidate confirmation projection, reason codec and diff helpers (pure, browser-safe).
export {
  CANDIDATE_REQUIREMENTS_ACTION,CANDIDATE_REASON_MARK,LOCAL_CANDIDATE_SOURCE_PREFIX,
  encodeCandidateDecisionReason,decodeCandidateDecisionReason,localCandidateSourceId,localCandidateObservation,
  requirementHrefForSource,candidateTitleForItem,projectCandidateConfirmation,
  buildCandidateConfirmationDiff,candidateRequirementContextFromState,
} from './continuity/candidate-confirmation.ts'
export type {
  CandidateDecisionEdit,LocalCandidateLike,CandidateTaskOption,ProjectCandidateConfirmationInput,
  ProjectCandidateConfirmationResult,CandidateDiffRow,
} from './continuity/candidate-confirmation.ts'

// R8.1 C04/C06 continuity handoff package pure domain exports (via the original Business entry).
export {
  HANDOFF_RETURN_FORMAT,HANDOFF_MODES,HANDOFF_GAP_CODES,
  containsHandoffSecret,normalizeHandoffLang,handoffPlanDigest,redactHandoffText,
  handoffTaskKeyString,sameHandoffTaskKey,normalizeHandoffWriteSet,
  buildHandoff,tryBuildHandoff,buildReceiptTemplate,buildHandoffReturnInstructions,
  renderHandoffPrompt,buildHandoffContextMarkdown,renderHandoffPackageFromContext,buildHandoffPackage,
} from './continuity/handoff.ts'
export type {
  HandoffMode,HandoffLang,HandoffCriterionInput,HandoffTaskInput,HandoffAttemptInput,
  HandoffSourceRefInput,HandoffFailureInput,HandoffEvidenceInput,HandoffEvidenceSummary,
  HandoffRenderContext,BuildHandoffInput,HandoffPackage,
} from './continuity/handoff.ts'

// R8.1 C05/C06 external return, decision normalization and pure preview projection exports.
export {
  REPORT_POLICY_VERSION,DECISION_ACTIONS,PREVIEW_ITEM_CATEGORIES,CLAIM_CONFLICT_CODE,REPORT_GAP_CODES,
  ExternalInputError,reportTaskKeyString,extractGitHubLink,normalizeSafeRepoPath,extractReport,
  normalizeExternalReceipt,normalizeDecisionInputs,normalizeExternalMaterials,tryNormalizeExternalMaterials,
  buildExternalPreviewView,projectPreviewDecisions,previewUiLang,previewCopy,categoryLabel,unwrapReceiptPreview,
} from './continuity/report.ts'
export type {
  DecisionAction,PreviewItemCategory,ReportCheckClaim,ReportExtraction,ReportExtractOptions,
  TrustedLinkOptions,VerifiableLink,UnverifiedLink,GitHubLinkResult,NormalizeReceiptOptions,
  NormalizedReceiptValue,NormalizeReceiptResult,PreviewDecision,DecisionErrorCode,NormalizeDecisionsResult,
  ReceiptPreviewItem,PendingClue,ClaimConflict,MaterialMeta,MaterialBundle,ExternalMaterialInput,
  NormalizeMaterialsOptions,ReconcileViewLike,BuildExternalPreviewViewInput,ExternalPreviewView,PreviewUiLang,
} from './continuity/report.ts'

// R8.1 C07 project-level conversation intent rules and next recommendation contracts (model-free, pure).
export {
  PROJECT_INTENT_KINDS,PROJECT_INTENT_ACTIONS,PROJECT_INTENT_LABELS,PROJECT_NEXT_CLARIFY_REASONS,PROJECT_INTENT_UI_COPY,
  intentUiLang,projectIntentLabel,isProjectIntentKind,resolveProjectIntent,classifyProjectIntent,parseProjectIntent,
  isSafeTargetHref,safeExternalPrUrl,cleanIntentText,clarifyQuestions,buildProjectNextRequest,
  tryParseProjectNextResult,parseProjectNextResult,projectIntentUiCopy,
} from './continuity/intent.ts'
export type {
  ProjectIntentKind,ProjectIntentLang,ProjectIntentResolution,ProjectNextClarifyReason,ClarificationOption,
  ProjectNextTarget,RecentPullItem,ProjectNextC06Binding,ProjectNextCard,ProjectNextOk,ProjectNextClarify,
  ProjectNextResult,ProjectNextRequest,BuildProjectNextRequestInput,
} from './continuity/intent.ts'

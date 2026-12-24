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

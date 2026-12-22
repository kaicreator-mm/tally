// F1 BASELINE.md @e104a286. Keep both the intent and the corresponding effect.
export const intents = [
  "inspectTaskReadiness:effect:tally-readiness-observation",
  "admitClaimedTask:effect:tally-claim-execution-admission",
  "runLocalCodexAttempt:effect:tally-local-codex-attempt",
  "joinReviewedCandidates:effect:tally-reviewer-candidate-join",
  "reviewSingleCandidate:effect:tally-single-candidate-review",
  "publishReviewedCandidate:effect:tally-reviewed-candidate-publication",
  "freezeProductIntake:effect:tally-product-intake-freeze",
  "admitProjectIntake:effect:tally-project-intake-admission",
  "persistMaintenanceDraft:effect:tally-maintenance-draft-persist",
  "freezeReviewedMaintenanceCandidate:effect:tally-maintenance-candidate-freeze",
  "publishMaintenanceIssue:effect:tally-maintenance-issue-publication",
  "recordTaskLearningOutcome:effect:tally-task-learning-outcome",
  "deliverQualifiedRelease:effect:tally-qualified-release-delivery",
  "addNativeTaskDependency:effect:tally-native-task-dependency-write",
  "freezeVersionTaskDag:effect:tally-version-task-dag-freeze",
  "persistProductDraft312:effect:tally-product-review-draft-persist",
  "freezeProductReview312:effect:tally-product-review-witness-freeze"
]

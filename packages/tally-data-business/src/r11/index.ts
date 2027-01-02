// R11 data-business subpath: read-only real project / authorized manifest intake (B01).
export {
  INTAKE_MANIFEST_SCHEMA, INTAKE_RESULT_SCHEMA, computeIdsDigest, createIntakeLedger,
  idsMatchByDigest, importR11Intake, parseIntakeManifest, verifyPublishedIntake,
} from './intake.ts'
export type {
  ImportR11IntakeOptions, IntakeFinding, IntakeLedger, IntakeManifest, IntakePoolSpec,
  IntakeSourceSpec, R11IntakeResult, VerifyPublishedReport,
} from './intake.ts'

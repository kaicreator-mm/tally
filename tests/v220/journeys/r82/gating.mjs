// R8.2 T08 pure external-prerequisite gates. Zero Node imports and browser-safe.
// Never inspect user HOME rclone config, never infer real-Drive permission from remote names,
// never use Gemini API keys or cookies as evidence of a human Gemini Web session.

const LOGICAL_KEY_RE = /^[A-Za-z0-9][A-Za-z0-9_-]{0,62}$/

function safeRelativeSubfolder(value) {
  if (typeof value !== 'string') return null
  const raw = value.trim().replaceAll('\\', '/')
  if (!raw || raw === '/' || raw === '.' || raw.endsWith('/')) {
    if (!raw || raw === '/' || raw === '.') return null
  }
  if (raw.startsWith('/') || /^[A-Za-z]:\//.test(raw) || raw.includes('://') || raw.length > 200) return null
  const segs = raw.split('/')
  if (segs.length < 1) return null
  for (const s of segs) if (!s || s === '.' || s === '..' || /[\x00-\x1f\x7f]/.test(s)) return null
  return segs.join('/')
}

// Explicit real-Drive approval requires ALL FOUR caller-supplied settings:
//  1. TALLY_R82_ALLOW_REAL_DRIVE === '1' (exact opt-in string)
//  2. TALLY_R82_DRIVE_APPROVED_CONFIG (isolated rclone config path explicitly approved by operator)
//  3. TALLY_R82_DRIVE_APPROVED_REMOTE (logical remote key mapped to an approved root by the test harness)
//  4. TALLY_R82_DRIVE_APPROVED_ROOT (non-root relative subfolder path, never bare remote root)
// configExists is supplied by caller (boolean) so this function stays pure.
export function evaluateRealDriveGate(env = {}, opts = {}) {
  const missing = []
  if (env.TALLY_R82_ALLOW_REAL_DRIVE !== '1') missing.push('TALLY_R82_ALLOW_REAL_DRIVE')
  const cfg = typeof env.TALLY_R82_DRIVE_APPROVED_CONFIG === 'string' ? env.TALLY_R82_DRIVE_APPROVED_CONFIG.trim() : ''
  if (!cfg) missing.push('TALLY_R82_DRIVE_APPROVED_CONFIG')
  const remote = typeof env.TALLY_R82_DRIVE_APPROVED_REMOTE === 'string' ? env.TALLY_R82_DRIVE_APPROVED_REMOTE.trim() : ''
  if (!LOGICAL_KEY_RE.test(remote)) missing.push('TALLY_R82_DRIVE_APPROVED_REMOTE')
  const rawRoot = typeof env.TALLY_R82_DRIVE_APPROVED_ROOT === 'string' ? env.TALLY_R82_DRIVE_APPROVED_ROOT : ''
  if (!rawRoot.trim()) missing.push('TALLY_R82_DRIVE_APPROVED_ROOT')
  const rootPath = safeRelativeSubfolder(rawRoot)

  if (missing.length) {
    return {allowed: false, code: 'REAL_DRIVE_EXPLICIT_APPROVAL_MISSING', uniqueGap: 'REAL_DRIVE_EXPLICIT_APPROVAL_MISSING', missing}
  }
  if (!rootPath) {
    return {allowed: false, code: 'REAL_DRIVE_APPROVED_ROOT_UNSAFE', uniqueGap: 'REAL_DRIVE_APPROVED_ROOT_UNSAFE', missing: ['safeNonRootSubfolder']}
  }
  if (opts.configExists !== true) {
    return {allowed: false, code: 'REAL_DRIVE_EXPLICIT_APPROVAL_MISSING', uniqueGap: 'REAL_DRIVE_EXPLICIT_APPROVAL_MISSING', missing: ['existingApprovedConfigFile']}
  }
  return {allowed: true, code: 'REAL_DRIVE_EXPLICIT_APPROVAL_PRESENT', missing: [], remoteKey: remote, rootPath, configPath: cfg}
}

export function evaluateGeminiManualGate(env = {}, opts = {}) {
  const p = typeof env.TALLY_R82_GEMINI_HUMAN_RECEIPT === 'string' ? env.TALLY_R82_GEMINI_HUMAN_RECEIPT.trim() : ''
  if (!p || opts.receiptExists !== true) {
    return {started: false, code: 'GEMINI_HUMAN_SESSION_NOT_STARTED', uniqueGap: 'GEMINI_HUMAN_SESSION_NOT_STARTED'}
  }
  return {started: true, code: 'GEMINI_HUMAN_RECEIPT_FILE_PROVIDED', receiptPath: p}
}

export function validateHumanGeminiReceipt(obj) {
  const missing = []
  const o = obj && typeof obj === 'object' && !Array.isArray(obj) ? obj : {}
  if (o.humanConfirmed !== true) missing.push('humanConfirmed')
  if (o.openedDriveMaterials !== true) missing.push('openedDriveMaterials')
  if (o.geminiReturnedArtifact !== true) missing.push('geminiReturnedArtifact')
  if (typeof o.returnedFileSha256 !== 'string' || !/^[a-f0-9]{64}$/i.test(o.returnedFileSha256)) missing.push('returnedFileSha256')
  if (typeof o.operatorNote !== 'string' || o.operatorNote.trim().length < 4) missing.push('operatorNote')
  return {valid: missing.length === 0, missing}
}

export function evaluateMtPruningGate(env = {}, opts = {}) {
  const dir = typeof env.TALLY_R82_MT_PRUNING_APPROVED_DIR === 'string' ? env.TALLY_R82_MT_PRUNING_APPROVED_DIR.trim() : ''
  if (!dir) {
    return {approved: false, code: 'MT_PRUNING_APPROVED_SAMPLE_DIR_NOT_SPECIFIED', gapCode: 'MT_PRUNING_APPROVED_SAMPLE_DIR_NOT_SPECIFIED'}
  }
  if (opts.dirExists !== true) {
    return {approved: false, code: 'MT_PRUNING_APPROVED_DIR_NOT_FOUND', gapCode: 'MT_PRUNING_APPROVED_DIR_NOT_FOUND'}
  }
  return {approved: true, code: 'MT_PRUNING_APPROVED_DIR_EXPLICIT', dir}
}

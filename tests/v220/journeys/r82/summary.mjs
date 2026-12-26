// R8.2 T08 layered result aggregation & layer-cross-signing consistency rules. Pure module.

export const MANDATORY_JOURNEY_IDS = Object.freeze(['J01', 'J02', 'J03', 'J04', 'J05', 'J06', 'J09', 'J10', 'J11', 'J12'])

export const CANONICAL_LAYERS = Object.freeze([
  'pure', 'fake-runner', 'real-rclone-local', 'real-drive', 'human-gemini-web', 'installed-browser',
])

export const EXTERNAL_NOT_RUN_CODES = Object.freeze({
  J07: 'REAL_DRIVE_EXPLICIT_APPROVAL_MISSING',
  J08: 'GEMINI_HUMAN_SESSION_NOT_STARTED',
})

const REAL_LAYER_FOR_EXTERNAL = {J07: 'real-drive', J08: 'human-gemini-web'}

function layerConsistent(l) {
  if (!l || typeof l.layer !== 'string') return false
  if (l.status === 'PASS') {
    return l.exitCode === 0 && l.passFailSkip && l.passFailSkip.fail === 0
  }
  if (l.status === 'FAIL') {
    return l.passFailSkip && l.passFailSkip.fail >= 1
  }
  if (l.status === 'NOT_RUN' || l.status === 'ENV_BLOCKED') {
    return l.exitCode === null || l.exitCode === 0
  }
  return false
}

export function computeEngineeringGate(journeys) {
  const list = Array.isArray(journeys) ? journeys : []
  const byId = new Map(list.map(r => [r.id, r]))
  const mandatoryPass = [], mandatoryFailed = []

  for (const id of MANDATORY_JOURNEY_IDS) {
    const row = byId.get(id)
    if (row && row.status === 'PASS' && row.passFailSkip && row.passFailSkip.fail === 0) mandatoryPass.push(id)
    else mandatoryFailed.push(id)
  }

  let uniqueGapsOk = true
  let layerSigningConsistent = true

  for (const row of list) {
    const layers = Array.isArray(row.layers) ? row.layers : []
    if (!layers.length) layerSigningConsistent = false
    for (const l of layers) if (!layerConsistent(l)) layerSigningConsistent = false

    if (row.status === 'PASS') {
      if (layers.some(l => l.status !== 'PASS') || (row.passFailSkip && row.passFailSkip.fail > 0)) layerSigningConsistent = false
      if (row.uniqueGaps && row.uniqueGaps.length > 0) uniqueGapsOk = false
    } else if (row.status === 'NOT_RUN' || row.status === 'ENV_BLOCKED') {
      if (layers.some(l => l.status === 'PASS')) layerSigningConsistent = false
      if (row.passFailSkip && row.passFailSkip.fail > 0) layerSigningConsistent = false
    } else if (row.status === 'FAIL') {
      if (row.passFailSkip && row.passFailSkip.fail === 0) layerSigningConsistent = false
    } else {
      layerSigningConsistent = false
    }
  }

  // Cross-layer signing for external real-Drive and human-Gemini claims.
  for (const id of ['J07', 'J08']) {
    const row = byId.get(id)
    const reqLayer = REAL_LAYER_FOR_EXTERNAL[id]
    if (!row) { uniqueGapsOk = false; layerSigningConsistent = false; continue }
    if (row.status === 'PASS') {
      if (!row.layers.some(l => l.layer === reqLayer && l.status === 'PASS')) layerSigningConsistent = false
    } else if (row.status === 'NOT_RUN') {
      if (row.reasonCode !== EXTERNAL_NOT_RUN_CODES[id]) uniqueGapsOk = false
      if (!Array.isArray(row.uniqueGaps) || row.uniqueGaps.length !== 1 || row.uniqueGaps[0] !== row.reasonCode) uniqueGapsOk = false
    } else {
      // FAIL on J07/J08 is never silently absorbed by engineering gate.
      layerSigningConsistent = layerSigningConsistent
    }
  }

  const j07 = byId.get('J07'), j08 = byId.get('J08')
  const extOk = row => Boolean(row) && (row.status === 'PASS' || (row.status === 'NOT_RUN' && Array.isArray(row.uniqueGaps) && row.uniqueGaps.length === 1 && row.uniqueGaps[0] === row.reasonCode))
  const externalAllowed = extOk(j07) && extOk(j08) && j07 && j08 && j07.reasonCode !== 'INTERNAL_ERROR' && j08.reasonCode !== 'INTERNAL_ERROR'

  const allExpectedMet = Boolean(
    mandatoryFailed.length === 0 && uniqueGapsOk && layerSigningConsistent
    && extOk(j07) && extOk(j08)
    && (j07.status !== 'NOT_RUN' || j07.reasonCode === EXTERNAL_NOT_RUN_CODES.J07)
    && (j08.status !== 'NOT_RUN' || j08.reasonCode === EXTERNAL_NOT_RUN_CODES.J08)
    && externalAllowed,
  )

  return {
    mandatoryIds: [...MANDATORY_JOURNEY_IDS],
    mandatoryPass,
    mandatoryFailed,
    externalStatus: {J07: j07 ? j07.status : 'MISSING', J08: j08 ? j08.status : 'MISSING'},
    uniqueGapsOk,
    layerSigningConsistent,
    allExpectedMet,
  }
}

function bucket() {
  return {layers: 0, pass: 0, fail: 0, notRun: 0, envBlocked: 0, skip: 0, checkPass: 0, checkFail: 0}
}

export function computeLayerSummary(journeys) {
  const canonical = {}
  for (const l of CANONICAL_LAYERS) canonical[l] = bucket()
  const additional = {}
  for (const row of (Array.isArray(journeys) ? journeys : [])) {
    for (const l of (row.layers || [])) {
      const target = CANONICAL_LAYERS.includes(l.layer)
        ? canonical[l.layer]
        : (additional[l.layer] ?? (additional[l.layer] = bucket()))
      target.layers++
      if (l.status === 'PASS') target.pass++
      else if (l.status === 'FAIL') target.fail++
      else if (l.status === 'NOT_RUN') target.notRun++
      else if (l.status === 'ENV_BLOCKED') target.envBlocked++
      const pf = l.passFailSkip || {}
      target.checkPass += Number(pf.pass || 0)
      target.checkFail += Number(pf.fail || 0)
      target.skip += Number(pf.skip || 0)
    }
  }
  return {canonical, additional}
}

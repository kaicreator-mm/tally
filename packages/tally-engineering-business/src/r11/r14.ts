// Consumer adapter & capability verifier for Domain Elements R14.1 (implementation commit 56fd42b0).
// Pure, side-effect free, stateless across calls: there is NO cross-call mutable cache, so a caller
// mutating a returned report or mutating bindings after an earlier success can never penetrate or
// poison verification. Function references are snapshotted once per call, probed with positive and
// negative cases, and the exact snapshotted functions are returned in `fns` for callers to invoke.
import type {R14Bindings,R14CapabilityReport,R14Functions,ResolvedR14Adapter} from './types.ts'

export const R14_PIN = Object.freeze({
  repository: 'kaicreator-mm/domain-elements',
  commit: '56fd42b0203c93d3543e8453c462e7eb2dfd6a79',
  packageVersion: '0.1.0-alpha.12',
  standard: 'R14.1',
})

// Exact transitive import closure of the six R14.1 entry modules at commit 56fd42b0 (9 modules).
export const R14_CLOSURE_FILES: readonly string[] = Object.freeze([
  'core/dag.mjs','core/fields.mjs','core/graph.mjs',
  'core/proposal.mjs','core/router.mjs','core/task-memory.mjs',
  'core/task-policy.mjs','core/task-template.mjs','data/task-view.mjs',
])

// SHA-256 over canonical LF (git blob) bytes of all 9 closure modules at commit 56fd42b0...
// Windows consumers normalize CRLF -> LF before hashing. All 9 are mandatory.
export const R14_FILE_SHA256: Readonly<Record<string,string>> = Object.freeze({
  'core/dag.mjs': '70b4a3dc07c3327d453395f2dfef15a0e59da3ecee6bb8cff17b9e02e29a3653',
  'core/fields.mjs': '40f2496dab13c9687e04d4769e025ecd00ce2806759772e3057c17c921b7f082',
  'core/graph.mjs': '9e9f0e2ab012d4f3ae4ebedf644bb95c10bc37074534a577d4a545005e80a4fc',
  'core/proposal.mjs': 'a97cc78bedb46f4294f4e8264c52b965cea6810b74a0d0cd5d632d5c888cfa7f',
  'core/router.mjs': '3fc0827f767c511ff5dd118f13ae8bb34ba569991b2c34755826a3d7861ee6de',
  'core/task-memory.mjs': 'e9825674c34dbe53f92d8c3330bff2c618a2222f836a01bff190dafd749d03f1',
  'core/task-policy.mjs': 'b3d6f246dffae85a8da1de3dfe23fdfd11c0c7a6086e8005628d8852ce29d984',
  'core/task-template.mjs': '28a24baf58d8a63d6c9ba6e3fb4dfe4e898cb5f119692c0ce6f7feaf52f4c3f2',
  'data/task-view.mjs': 'fc032efbcd14a343e47f4e575ef8fbc21fa9afb61e2548c193ecc4f1dba4d98c',
})

export const R14_CAPABILITIES = Object.freeze([
  'planRoutes','reduceProposal','planMemory','guardTransition','validateTemplate','assessData',
]) as readonly string[]

function runAllSixProbes(f: R14Functions, reasonCodes: string[]): void {
  // 1. planRoutes: answer + new-task definition routing.
  try {
    const r1 = f.planRoutes!({
      v:1,messageId:'f01-probe-a',origin:'f01-adapter',text:'x',visible:[],definitions:[],
      parts:[{key:'p0',op:'answer',ids:[],evidenceRefs:[],span:[0,1]}],
    })
    const r2 = f.planRoutes!({
      v:1,messageId:'f01-probe-n',origin:'f01-adapter',text:'y',visible:[],definitions:['r11.general'],
      parts:[{key:'k1',op:'new',ids:[],evidenceRefs:[],span:[0,1],targetResolution:'NONE',definitionRef:'r11.general'}],
    })
    const okA = r1?.v === 1 && Array.isArray(r1.rows) && r1.rows.length === 1 &&
      r1.rows[0]?.key === 'p0' && r1.rows[0]?.decision === 'DIRECT_ANSWER'
    const okN = r2?.v === 1 && r2.kind === 'NEW_TASK' && Array.isArray(r2.rows) &&
      r2.rows[0]?.key === 'k1' && r2.rows[0]?.decision === 'NEW_TASK'
    if (!okA || !okN) reasonCodes.push('PROBE_PLAN_ROUTES')
  } catch { reasonCodes.push('PROBE_PLAN_ROUTES') }

  // 2. reduceProposal: preview->confirm createIntent + forbidden inherit rejection.
  try {
    const schema = {type:'object',properties:{goal:{type:'string',required:true,minLength:1},direction:{type:'string'}}}
    const base: Record<string,any> = {
      id:'probe-p',revision:0,definitionRef:'r11.general',schemaVersion:'1',
      source:{messageId:'probe-m',key:'k0'},values:{goal:'g'},fieldSources:{goal:'user'},
      expiresAt:100000,status:'draft',contextVersion:'probe-c',
    }
    const pv = f.reduceProposal!({
      proposal:base,event:{kind:'preview',requestId:'pv-probe',expectedRevision:0},now:10,policy:{schema},
    })
    const cf = pv?.next ? f.reduceProposal!({
      proposal:pv.next,
      event:{kind:'confirm',requestId:'cf-probe',expectedRevision:pv.next.revision,reviewRef:pv.next.review?.ref},
      now:11,policy:{schema},
    }) : null
    const badInherit = {
      ...base,
      derivedFrom:{taskId:'t9',revision:1,fields:['token'],values:{token:'abc'}},
    }
    const inh = f.reduceProposal!({
      proposal:badInherit,event:{kind:'preview',requestId:'pv-inh',expectedRevision:0},now:12,
      policy:{schema,inherit:{allowed:['direction']}},
    })
    const okCf = pv?.next?.status === 'previewed' && cf?.next?.status === 'consumed' &&
      cf.createIntent?.idempotencyKey === 'proposal:probe-p:r1' && cf.createIntent?.values?.goal === 'g'
    const okInh = Array.isArray(inh?.issues) && inh.issues.some((i:any) => i?.code === 'INHERIT_FORBIDDEN')
    if (!okCf || !okInh) reasonCodes.push('PROBE_REDUCE_PROPOSAL')
  } catch { reasonCodes.push('PROBE_REDUCE_PROPOSAL') }

  // 3. guardTransition: allowed ask->waitingUser AND terminal CLOSED denial.
  try {
    const gOpen = f.guardTransition!({
      instance:{taskId:'probe-t',revision:0,phase:'active'},
      event:{taskId:'probe-t',kind:'ask',expectedRevision:0},
      template:{transitions:[{from:'active',kind:'ask',to:'waitingUser'}]},
      evidence:[],now:0,
    })
    const gClosed = f.guardTransition!({
      instance:{taskId:'probe-t',revision:1,phase:'completed'},
      event:{taskId:'probe-t',kind:'ask',expectedRevision:1},
      template:{transitions:[{from:'*',kind:'ask',to:'waitingUser'}]},
      evidence:[],now:1,
    })
    if (gOpen?.allowed !== true || gOpen?.nextPhase !== 'waitingUser' ||
        gClosed?.allowed !== false || gClosed?.reason !== 'CLOSED') {
      reasonCodes.push('PROBE_GUARD_TRANSITION')
    }
  } catch { reasonCodes.push('PROBE_GUARD_TRANSITION') }

  // 4. planMemory: two-sided selection and source-revocation exclusion.
  try {
    const rec = {
      id:'probe_sum_1',version:1,scope:'probe_scope',layer:'daily',subject:'probe_sum_1',key:'2026-01-01',
      kind:'inference',status:'active',valueRef:'probe clue text',sourceRefs:['probe_msg_1'],observedAt:10,cost:5,
    }
    const q = {scope:'probe_scope',layers:['daily'],text:''}
    const pos = f.planMemory!({records:[rec],revokedRefs:[],query:q,liveTasks:[],now:20,budget:1000,reserved:0,turns:[]})
    const neg = f.planMemory!({records:[rec],revokedRefs:['probe_msg_1'],query:q,liveTasks:[],now:20,budget:1000,reserved:0,turns:[]})
    const okPos = Array.isArray(pos?.selectedRefs) && pos.selectedRefs.includes('probe_sum_1') &&
      Array.isArray(pos.invalidRefs)
    const okNeg = Array.isArray(neg?.selectedRefs) && !neg.selectedRefs.includes('probe_sum_1') &&
      Array.isArray(neg.invalidRefs)
    if (!okPos || !okNeg) reasonCodes.push('PROBE_PLAN_MEMORY')
  } catch { reasonCodes.push('PROBE_PLAN_MEMORY') }

  // 5. validateTemplate: dangerous shell field FORBIDDEN_FIELD and missing intent INTENT.
  try {
    const vDanger = f.validateTemplate!({template:{definitionId:'t1',version:'1',shell:'echo hi'},catalog:[],bindings:[]})
    const vIntent = f.validateTemplate!({template:{definitionId:'t1',version:'1'},catalog:[],bindings:[]})
    const okDanger = vDanger?.valid === false && Array.isArray(vDanger.issues) &&
      vDanger.issues.some((i:any) => i?.code === 'FORBIDDEN_FIELD' && i?.path === 'shell')
    const okIntent = vIntent?.valid === false && Array.isArray(vIntent.issues) &&
      vIntent.issues.some((i:any) => i?.code === 'INTENT' && i?.path === 'intent')
    if (!okDanger || !okIntent) reasonCodes.push('PROBE_VALIDATE_TEMPLATE')
  } catch { reasonCodes.push('PROBE_VALIDATE_TEMPLATE') }

  // 6. assessData: missing contract blocked+manual gap AND SHAPE precondition throw.
  try {
    const aMissing = f.assessData!({
      requirements:[{id:'req1',contractRef:{id:'c1'}}],contracts:[],facts:[],now:100,
    })
    const okMissing = aMissing?.availability === 'blocked' && Array.isArray(aMissing.gaps) &&
      aMissing.gaps.length === 1 && aMissing.gaps[0]?.reason === 'missing' && aMissing.gaps[0]?.next === 'manual'
    let threwCode: string|null = null
    try {
      f.assessData!({requirements:'bad-shape',contracts:[],facts:[],now:100})
    } catch (err: any) {
      threwCode = err && typeof err.code === 'string' ? err.code : 'UNKNOWN'
    }
    if (!okMissing || threwCode !== 'SHAPE') reasonCodes.push('PROBE_ASSESS_DATA')
  } catch { reasonCodes.push('PROBE_ASSESS_DATA') }
}

export function resolveR14Adapter(r14?: R14Bindings|null): ResolvedR14Adapter {
  const obj = (r14 && typeof r14 === 'object') ? r14 : null
  // Snapshot each property exactly once (getter/TOCTOU safe): probes and callers use the same refs.
  const f: R14Functions = {
    planRoutes: obj && typeof obj.planRoutes === 'function' ? obj.planRoutes : null,
    reduceProposal: obj && typeof obj.reduceProposal === 'function' ? obj.reduceProposal : null,
    planMemory: obj && typeof obj.planMemory === 'function' ? obj.planMemory : null,
    guardTransition: obj && typeof obj.guardTransition === 'function' ? obj.guardTransition : null,
    validateTemplate: obj && typeof obj.validateTemplate === 'function' ? obj.validateTemplate : null,
    assessData: obj && typeof obj.assessData === 'function' ? obj.assessData : null,
    prefillValues: obj && typeof obj.prefillValues === 'function' ? obj.prefillValues : null,
  }

  const missingCapabilities = R14_CAPABILITIES.filter(k => typeof f[k as keyof R14Functions] !== 'function')
  const capabilities: Record<string,boolean> = {}
  for (const k of R14_CAPABILITIES) capabilities[k] = !missingCapabilities.includes(k)

  const reasonCodes: string[] = []
  if (!obj) {
    reasonCodes.push('R14_NOT_PROVIDED')
  } else {
    if (obj.pin?.commit !== R14_PIN.commit) reasonCodes.push('PIN_COMMIT_MISMATCH')
    if (obj.pin?.packageVersion !== undefined && obj.pin.packageVersion !== R14_PIN.packageVersion) {
      reasonCodes.push('PACKAGE_VERSION_MISMATCH')
    }
    const digests = obj.digests ?? obj.pin?.digests
    if (!digests || typeof digests !== 'object' || Array.isArray(digests)) {
      reasonCodes.push('DIGEST_MISSING')
    } else {
      for (const rel of R14_CLOSURE_FILES) {
        const hex = (digests as Record<string,unknown>)[rel]
        if (typeof hex !== 'string' || !/^[0-9a-f]{64}$/.test(hex)) {
          reasonCodes.push('DIGEST_MISSING:'+rel)
        } else if (hex !== R14_FILE_SHA256[rel]) {
          reasonCodes.push('DIGEST_MISMATCH:'+rel)
        }
      }
    }
  }

  if (missingCapabilities.length === 0 && reasonCodes.length === 0) {
    runAllSixProbes(f,reasonCodes)
  }

  const connected = missingCapabilities.length === 0 && reasonCodes.length === 0
  const report: R14CapabilityReport = Object.freeze({
    connected,
    r14Connected: connected,
    completion: connected ? 'CONNECTED_R14_1' : 'PARTIAL_NO_R14',
    mode: connected ? 'R14_1' : 'MANUAL_FALLBACK',
    manualEntryAvailable: true,
    pin: R14_PIN,
    componentVersion: connected
      ? `de-core@${R14_PIN.packageVersion}+${R14_PIN.commit.slice(0,12)}`
      : `manual-fallback (de-core@${R14_PIN.packageVersion} not connected)`,
    capabilities: Object.freeze({...capabilities}),
    missingCapabilities: Object.freeze([...missingCapabilities]) as unknown as string[],
    reasonCodes: Object.freeze([...reasonCodes]) as unknown as string[],
  })

  // Only expose executable functions when all pin/digest/probe checks passed.
  const executableFns: R14Functions = Object.freeze(connected ? f : {
    planRoutes:null,reduceProposal:null,planMemory:null,guardTransition:null,validateTemplate:null,assessData:null,prefillValues:null,
  })
  return Object.freeze({report,fns: executableFns})
}

export function inspectR14Capability(r14?: R14Bindings|null): R14CapabilityReport {
  // Stateless fresh evaluation on every call: no cache exists to penetrate or poison.
  return resolveR14Adapter(r14).report
}

export function isForbiddenFieldKey(key: string): boolean {
  const lower = key.toLowerCase()
  const compact = lower.replace(/[^a-z0-9]/g,'')
  return /token|secret|password|credential|authorization|permission|outbound|apikey|grant/.test(compact) ||
    ['role','roles','scope','approval','approved','execute','execution','pending','capability','capabilities','action','actions','shell','command','argv'].includes(compact)
}

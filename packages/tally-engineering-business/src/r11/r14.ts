// Consumer adapter & capability verifier for Domain Elements R14.1 (implementation commit 56fd42b0).
// Pure, side-effect free. R14 functions are injected by the Host/consumer so locks and manifests are
// never upgraded implicitly. Unverified, mismatched or partial bindings never run as R14: callers
// receive an explicit PARTIAL_NO_R14 report and keep the deterministic manual path.
import type {R14Bindings,R14CapabilityReport} from './types.ts'

export const R14_PIN = Object.freeze({
  repository: 'kaicreator-mm/domain-elements',
  commit: '56fd42b0203c93d3543e8453c462e7eb2dfd6a79',
  packageVersion: '0.1.0-alpha.12',
  standard: 'R14.1',
})

// SHA-256 of the canonical LF (git blob) bytes of each module at commit 56fd42b0203c93d3543e8453c462e7eb2dfd6a79.
// Consumers loading from a Windows working tree normalize CRLF -> LF before hashing.
export const R14_FILE_SHA256: Readonly<Record<string,string>> = Object.freeze({
  'core/router.mjs': '3fc0827f767c511ff5dd118f13ae8bb34ba569991b2c34755826a3d7861ee6de',
  'core/proposal.mjs': 'a97cc78bedb46f4294f4e8264c52b965cea6810b74a0d0cd5d632d5c888cfa7f',
  'core/task-memory.mjs': 'e9825674c34dbe53f92d8c3330bff2c618a2222f836a01bff190dafd749d03f1',
  'core/task-policy.mjs': 'b3d6f246dffae85a8da1de3dfe23fdfd11c0c7a6086e8005628d8852ce29d984',
  'core/task-template.mjs': '28a24baf58d8a63d6c9ba6e3fb4dfe4e898cb5f119692c0ce6f7feaf52f4c3f2',
  'data/task-view.mjs': 'fc032efbcd14a343e47f4e575ef8fbc21fa9afb61e2548c193ecc4f1dba4d98c',
})

// Six capabilities named by R11 L2 对话与记忆 (five functions + template validation).
export const R14_CAPABILITIES = Object.freeze([
  'planRoutes','reduceProposal','planMemory','guardTransition','validateTemplate','assessData',
]) as readonly string[]

const probeCache = new WeakMap<object,R14CapabilityReport>()

function runProbes(r14: R14Bindings, reasonCodes: string[]): void {
  try {
    const r = r14.planRoutes!({
      v:1,messageId:'f01-probe',origin:'f01-adapter',text:'x',visible:[],definitions:[],
      parts:[{key:'p0',op:'answer',ids:[],evidenceRefs:[],span:[0,1]}],
    })
    if (r?.v !== 1 || !Array.isArray(r.rows) || r.rows.length !== 1 || r.rows[0]?.decision !== 'DIRECT_ANSWER') {
      reasonCodes.push('PROBE_PLAN_ROUTES')
    }
  } catch { reasonCodes.push('PROBE_PLAN_ROUTES') }

  try {
    const g = r14.guardTransition!({
      instance:{taskId:'probe-t',revision:0,phase:'active'},
      event:{taskId:'probe-t',kind:'ask',expectedRevision:0},
      template:{transitions:[{from:'active',kind:'ask',to:'waitingUser'}]},
      evidence:[],now:0,
    })
    if (g?.allowed !== true || g?.nextPhase !== 'waitingUser') reasonCodes.push('PROBE_GUARD_TRANSITION')
  } catch { reasonCodes.push('PROBE_GUARD_TRANSITION') }

  try {
    const schema = {type:'object',properties:{goal:{type:'string',required:true,minLength:1}}}
    const base = {
      id:'probe-p',revision:0,definitionRef:'r11.general',schemaVersion:'1',
      source:{messageId:'probe-m',key:'k0'},values:{goal:'g'},fieldSources:{goal:'user'},
      expiresAt:100000,status:'draft',contextVersion:'probe-c',
    }
    const pv = r14.reduceProposal!({
      proposal:base,event:{kind:'preview',requestId:'pv-probe',expectedRevision:0},now:10,policy:{schema},
    })
    const cf = pv?.next ? r14.reduceProposal!({
      proposal:pv.next,
      event:{kind:'confirm',requestId:'cf-probe',expectedRevision:pv.next.revision,reviewRef:pv.next.review?.ref},
      now:11,policy:{schema},
    }) : null
    if (pv?.next?.status !== 'previewed' || cf?.next?.status !== 'consumed' ||
        cf.createIntent?.idempotencyKey !== 'proposal:probe-p:r1') {
      reasonCodes.push('PROBE_REDUCE_PROPOSAL')
    }
  } catch { reasonCodes.push('PROBE_REDUCE_PROPOSAL') }
}

export function inspectR14Capability(r14?: R14Bindings|null): R14CapabilityReport {
  if (r14 && typeof r14 === 'object' && probeCache.has(r14 as object)) {
    return probeCache.get(r14 as object)!
  }
  const missingCapabilities = R14_CAPABILITIES.filter(k => typeof (r14 as any)?.[k] !== 'function')
  const capabilities: Record<string,boolean> = {}
  for (const k of R14_CAPABILITIES) capabilities[k] = !missingCapabilities.includes(k)

  const reasonCodes: string[] = []
  if (!r14 || typeof r14 !== 'object') {
    reasonCodes.push('R14_NOT_PROVIDED')
  } else {
    if (r14.pin?.commit !== R14_PIN.commit) reasonCodes.push('PIN_COMMIT_MISMATCH')
    if (r14.pin?.packageVersion !== undefined && r14.pin.packageVersion !== R14_PIN.packageVersion) {
      reasonCodes.push('PACKAGE_VERSION_MISMATCH')
    }
    const digests = r14.digests ?? r14.pin?.digests
    if (digests !== undefined) {
      if (!digests || typeof digests !== 'object') reasonCodes.push('DIGEST_SHAPE_INVALID')
      else {
        for (const [rel,hex] of Object.entries(digests)) {
          if (R14_FILE_SHA256[rel] !== undefined && R14_FILE_SHA256[rel] !== hex) {
            reasonCodes.push('DIGEST_MISMATCH:'+rel)
          }
        }
      }
    }
    if (missingCapabilities.length === 0 && reasonCodes.length === 0) {
      runProbes(r14,reasonCodes)
    }
  }

  const connected = missingCapabilities.length === 0 && reasonCodes.length === 0
  const report: R14CapabilityReport = {
    connected,
    r14Connected: connected,
    completion: connected ? 'CONNECTED_R14_1' : 'PARTIAL_NO_R14',
    mode: connected ? 'R14_1' : 'MANUAL_FALLBACK',
    manualEntryAvailable: true,
    pin: R14_PIN,
    // Intentionally no npm scope prefix so Web bundle closure checks never mistake display text for an SDK import.
    componentVersion: connected
      ? `de-core@${R14_PIN.packageVersion}+${R14_PIN.commit.slice(0,12)}`
      : `manual-fallback (de-core@${R14_PIN.packageVersion} not connected)`,
    capabilities,
    missingCapabilities,
    reasonCodes,
  }
  if (r14 && typeof r14 === 'object') probeCache.set(r14 as object,report)
  return report
}

export function isForbiddenFieldKey(key: string): boolean {
  const lower = key.toLowerCase()
  const compact = lower.replace(/[^a-z0-9]/g,'')
  return /token|secret|password|credential|authorization|permission|outbound|apikey|grant/.test(compact) ||
    ['role','roles','scope','approval','approved','execute','execution','pending','capability','capabilities','action','actions','shell','command','argv'].includes(compact)
}

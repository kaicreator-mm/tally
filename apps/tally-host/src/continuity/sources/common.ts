// Shared assembly of C02 SourceReadResult from partial collection accumulators.
// Applies the final aggregate Coverage to every observation, sorts observations and coverage lists
// deterministically, and computes a state content digest that does not depend on wall-clock
// observedAt or on which delta baseline was used (identical re-sync -> identical sourceDigest).
import type {Coverage,Observation} from '../../../../../packages/tally-contracts/src/continuity/index.ts'
import {id} from '../../../../../packages/tally-contracts/src/values.ts'
import {combineCoverage,digestOf,makeObservation} from '../delta.ts'
import type {SourceDiagnostic,SourceReadResult,WatermarkCandidate} from './types.ts'

const cmpStr=(a:string,b:string)=>a<b?-1:a>b?1:0

export function buildSourceResult(input:{
  kind:'github'|'local'
  repository:string|null
  ref:string
  headSha:string|null
  treeSha:string|null
  baseSha:string|null
  cursor:string|null
  observedAt:string
  observations:readonly Observation[]
  gaps:readonly string[]
  invisible:readonly string[]
  deleted:readonly string[]
  drafts:readonly string[]
  truncated:boolean
  mappingFrozen:boolean
  diagnostics:readonly SourceDiagnostic[]
  excluded?:ReadonlySet<string>
  // Extra source state digest input (local worktree metadata); omitted for delta-only state.
  stateKey?:unknown
}):SourceReadResult{
  const coverage:Coverage=combineCoverage([{
    status:(input.gaps.length>0||input.truncated)?'partial':'complete',
    truncated:input.truncated,
    invisible:[...input.invisible].map(s=>id(s,'invisible')),
    deleted:[...input.deleted].map(s=>id(s,'deleted')),
    drafts:[...input.drafts].map(s=>id(s,'drafts')),
    gaps:[...input.gaps].map(s=>id(s,'gaps')),
  }])
  // Deterministic list ordering inside coverage.
  const sortedCoverage:Coverage={
    status:coverage.status,
    truncated:coverage.truncated,
    invisible:[...coverage.invisible].sort(cmpStr).map(s=>id(s,'invisible')),
    deleted:[...coverage.deleted].sort(cmpStr).map(s=>id(s,'deleted')),
    drafts:[...coverage.drafts].sort(cmpStr).map(s=>id(s,'drafts')),
    gaps:[...coverage.gaps].sort(cmpStr).map(s=>id(s,'gaps')),
  }
  const excluded=input.excluded??new Set<string>()
  const byId=new Map<string,Observation>()
  for(const o of input.observations){
    if(excluded.has(o.stableId))continue
    byId.set(o.stableId,o)
  }
  const observations=[...byId.values()]
    .sort((a,b)=>cmpStr(a.stableId,b.stableId))
    .map(o=>makeObservation({
      sourceKind:o.sourceKind,stableId:o.stableId,sourceRevision:o.sourceRevision,digest:o.digest,
      observedAt:o.observedAt,scope:o.scope,locator:o.locator,coverage:structuredClone(sortedCoverage),
      changeSummary:o.changeSummary,
    }))

  // State digest: head/tree/cursor, coverage flags, and current resource identities+revisions.
  // Delta-only view fields (githubRef relation label, commit range observations) are omitted so
  // two reads that observe the same external state produce the same sourceDigest.
  const sourceDigest=digestOf({
    kind:input.kind,repository:input.repository,ref:input.ref,
    headSha:input.headSha,treeSha:input.treeSha,cursor:input.cursor,
    coverage:sortedCoverage,stateKey:input.stateKey??null,
  })
  const canAdvanceWatermark=sortedCoverage.status==='complete'&&!input.mappingFrozen
  const watermarkCandidate:WatermarkCandidate|null=canAdvanceWatermark
    ?{kind:input.kind,repository:input.repository,ref:input.ref,headSha:input.headSha,treeSha:input.treeSha,
      cursor:input.cursor,observedAt:input.observedAt,sourceDigest}
    :null

  // Deduplicate diagnostics on (code, resource, status), keeping first-seen message.
  const seenDiag=new Set<string>(),diagnostics:SourceDiagnostic[]=[]
  for(const d of input.diagnostics){
    const k=d.code+'|'+d.resource+'|'+String(d.status)
    if(seenDiag.has(k))continue
    seenDiag.add(k)
    diagnostics.push(d)
  }
  return {
    schemaVersion:1,observations,coverage:sortedCoverage,watermarkCandidate,canAdvanceWatermark,
    mappingFrozen:input.mappingFrozen,headSha:input.headSha,treeSha:input.treeSha,baseSha:input.baseSha,
    sourceDigest,diagnostics,
  }
}

// Safe static diagnostics messages: never contain transport bodies, headers, command stderr or paths.
const STATIC_MESSAGES:Record<string,string>={
  RATE_LIMITED:'GitHub rate limit reached before the read completed; watermark held and retry is allowed.',
  PAGINATION_INCOMPLETE:'A paginated list did not reach its last page; partial items are not treated as complete or deleted.',
  REPEATED_PAGE:'Pagination returned a repeated or non-advancing page; list completeness is unknown and watermark is held.',
  NON_FAST_FORWARD:'Head is not a fast-forward descendant of the previous base (force push or history rewrite); automatic mapping is frozen until a baseline is re-selected.',
  ANCESTRY_UNCONFIRMED:'Ancestry between previous base and current head could not be confirmed; automatic mapping and watermark are held.',
  REF_NOT_FOUND:'Target branch ref was not found; previous base is retained and baseline re-selection is required.',
  REF_MISMATCH:'Workspace is not on the scope ref branch; refusing to mix branch anchors.',
  FORBIDDEN:'Resource access was forbidden; visibility is incomplete and watermark is held.',
  UNAUTHORIZED:'GitHub credential was unauthorized; visibility is incomplete and watermark is held.',
  NOT_FOUND:'Explicitly requested resource was not found (deleted or no longer present); deletion recorded.',
  INVALID_SCOPE:'Input scope failed C01 scope validation; nothing was read.',
  INVALID_INPUT:'Input parameters failed validation; source was not read for this item.',
  SOURCE_REPO_MISMATCH:'Explicit source belongs to another repository than the scope repository; refused to avoid cross-repository merge.',
  WORKSPACE_NOT_REGISTERED:'Workspace alias is not registered to an approved local directory; nothing was read.',
  INVALID_ALIAS:'Workspace alias is not a valid approved alias identifier; nothing was read.',
  WORKSPACE_ROOT_REFUSED:'Resolved workspace is a filesystem or drive root; refused.',
  WORKSPACE_ROOT_MISMATCH:'Resolved git work tree root differs from the registered workspace root; refused to read outside it.',
  NOT_A_GIT_WORKSPACE:'Registered directory is not inside a git work tree.',
  GIT_READ_FAILED:'A read-only git command failed; local state could not be read completely.',
  UNBORN_HEAD:'Workspace HEAD has no commit yet; commit watermark cannot be advanced.',
  UNSAFE_PATH:'A repository path could not be represented as a safe locator; partial coverage.',
  WORKTREE_CHANGED_DURING_READ:'Worktree file metadata changed or vanished during read; partial snapshot.',
  DEPENDENCY_SCOPE_TRUNCATED:'Too many issues to refresh bidirectional dependencies in one complete read; watermark held.',
  COMPARE_TRUNCATED:'Compare commit or file range was truncated by the API; range delta is incomplete.',
  COMMITS_TRUNCATED:'Commit delta exceeded the per-read bound; watermark held.',
}

export function safeMessage(code:string):string{
  return STATIC_MESSAGES[code]??`Source part did not complete (${code.replace(/[^A-Za-z0-9_.-]/g,'_').slice(0,80)}); completeness is unknown and watermark is held.`
}

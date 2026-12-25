// R8.1 C06 takeover persistence on the formal Store: one migration and short synchronous Store
// transactions. Active scope pointers, immutable snapshot history, observations, evidence references,
// human decisions, watermarks and apply receipts are committed together in one Store transaction.
// Remote/source reads never run in here. Sidecar storage-witness evidence is never used as a table.
import type {SQLiteTransaction} from '@kaicreator/domain-harness'
import {migration} from '../storage/migrations.ts'
import type {Migration} from '../storage/migrations.ts'
import type {Store} from '../storage/store.ts'
import type {Id,TaskKey} from '../../../../packages/tally-contracts/src/index.ts'
import {parseTaskKey} from '../../../../packages/tally-contracts/src/index.ts'
import {parseSnapshot,parseObservation} from '../../../../packages/tally-contracts/src/continuity/index.ts'
import type {
  Scope,Anchor,Coverage,Snapshot,SnapshotTask,Handoff,Evidence,Observation,NextSuggestion,PendingDecision,Proposal,
} from '../../../../packages/tally-contracts/src/continuity/index.ts'
import type {PreviewDecision,PendingClue,ReceiptPreviewItem,ClaimConflict,UnmatchedCandidate} from '../../../../packages/tally-engineering-business/src/index.ts'
import type {HandoffStoragePort,StoredHandoffRecord} from './handoff.ts'
import type {ReceiptPreviewStore,StoredReceiptRequestRecord} from './receipt.ts'
import type {SourceReadResult,WatermarkCandidate,GithubSourceInput,LocalGitInput} from './sources/index.ts'

export const CONTINUITY_MIGRATIONS:readonly Migration[]=[migration('continuity/1',tx=>{
  tx.run('CREATE TABLE continuity_scope_state('
    +'scope_key TEXT PRIMARY KEY, project_id TEXT NOT NULL, version_id TEXT NOT NULL, repo_id TEXT NOT NULL,'
    +' ref TEXT NOT NULL, binding_revision INTEGER NOT NULL, revision INTEGER NOT NULL,'
    +' active_snapshot_revision INTEGER, updated_at TEXT NOT NULL)',[])
  tx.run('CREATE TABLE continuity_snapshots('
    +'scope_key TEXT NOT NULL, revision INTEGER NOT NULL, previous_revision INTEGER,'
    +' confirmed_at TEXT NOT NULL, body TEXT NOT NULL, PRIMARY KEY(scope_key, revision))',[])
  tx.run('CREATE TABLE continuity_apply_receipts('
    +'request_key TEXT PRIMARY KEY, request_digest TEXT NOT NULL, scope_key TEXT NOT NULL, actor TEXT NOT NULL,'
    +' request_id TEXT NOT NULL, kind TEXT NOT NULL, snapshot_revision INTEGER NOT NULL,'
    +' body TEXT NOT NULL, created_at TEXT NOT NULL)',[])
  tx.run('CREATE TABLE continuity_previews('
    +'preview_id TEXT PRIMARY KEY, scope_key TEXT NOT NULL, owner TEXT NOT NULL, source_digest TEXT NOT NULL,'
    +' expected_revision INTEGER NOT NULL, binding_revision INTEGER NOT NULL, expires_at TEXT NOT NULL,'
    +' created_at TEXT NOT NULL, body TEXT NOT NULL)',[])
  tx.run('CREATE TABLE continuity_observations('
    +'scope_key TEXT NOT NULL, stable_id TEXT NOT NULL, source_revision TEXT NOT NULL, digest TEXT NOT NULL,'
    +' source_kind TEXT NOT NULL, body TEXT NOT NULL,'
    +' PRIMARY KEY(scope_key, stable_id, source_revision, digest))',[])
  tx.run('CREATE TABLE continuity_evidence('
    +'scope_key TEXT NOT NULL, evidence_id TEXT NOT NULL, task_key TEXT NOT NULL, source_sha TEXT NOT NULL,'
    +' tree_sha TEXT NOT NULL, result TEXT NOT NULL, kind TEXT NOT NULL, body TEXT NOT NULL,'
    +' PRIMARY KEY(scope_key, evidence_id))',[])
  tx.run('CREATE TABLE continuity_decisions('
    +'seq INTEGER PRIMARY KEY AUTOINCREMENT, scope_key TEXT NOT NULL, decision_id TEXT NOT NULL UNIQUE,'
    +' source_id TEXT NOT NULL, action TEXT NOT NULL, decided_by TEXT NOT NULL, body TEXT NOT NULL)',[])
  tx.run('CREATE INDEX continuity_decisions_scope ON continuity_decisions(scope_key, seq)',[])
  tx.run('CREATE TABLE continuity_watermarks('
    +'scope_key TEXT NOT NULL, kind TEXT NOT NULL, head_sha TEXT, tree_sha TEXT, cursor TEXT,'
    +' source_digest TEXT NOT NULL, body TEXT NOT NULL, updated_at TEXT NOT NULL, PRIMARY KEY(scope_key, kind))',[])
  tx.run('CREATE TABLE continuity_handoffs('
    +'seq INTEGER PRIMARY KEY AUTOINCREMENT, handoff_id TEXT NOT NULL UNIQUE, request_key TEXT NOT NULL UNIQUE,'
    +' request_digest TEXT NOT NULL, owner TEXT NOT NULL, project_id TEXT NOT NULL, version_id TEXT NOT NULL,'
    +' repo_id TEXT NOT NULL, ref TEXT NOT NULL, task_key TEXT NOT NULL, revision INTEGER NOT NULL,'
    +' created_at TEXT NOT NULL, body TEXT NOT NULL)',[])
  tx.run('CREATE TABLE continuity_receipt_preview_requests('
    +'request_key TEXT PRIMARY KEY, request_digest TEXT NOT NULL, created_at TEXT NOT NULL, body TEXT NOT NULL)',[])
  tx.run('CREATE TABLE continuity_receipt_preview_clues('
    +'clue_id TEXT PRIMARY KEY, project_id TEXT NOT NULL, version_id TEXT NOT NULL, repo_id TEXT NOT NULL,'
    +' body TEXT NOT NULL)',[])
  tx.run('CREATE TABLE continuity_receipt_preview_decisions('
    +'seq INTEGER PRIMARY KEY AUTOINCREMENT, decision_id TEXT NOT NULL UNIQUE, project_id TEXT NOT NULL,'
    +' version_id TEXT NOT NULL, source_id TEXT NOT NULL, body TEXT NOT NULL)',[])
})]

export const CONTINUITY_STORE=CONTINUITY_MIGRATIONS

export class ContinuityStoreError extends Error {
  readonly status:number
  readonly code:string
  readonly path:string|undefined
  constructor(code:string,status=409,path?:string){
    super(code)
    this.name='ContinuityStoreError'
    this.code=code
    this.status=status
    this.path=path
  }
}

const clone=<T>(v:T):T=>structuredClone(v)
const canonicalTaskKey=(k:{projectId:string,versionId:string,phase:string,taskId:string}):string=>
  JSON.stringify({projectId:k.projectId,versionId:k.versionId,phase:k.phase,taskId:k.taskId})

export const scopeKeyOf=(scope:Pick<Scope,'projectId'|'versionId'|'repoId'|'ref'>):string=>
  JSON.stringify([String(scope.projectId),String(scope.versionId),String(scope.repoId),String(scope.ref)])

export type StagedContinuityPreview={
  kind:'preview'|'receipt'
  previewId:string
  scopeKey:string
  owner:string
  scope:Scope
  anchor:Anchor
  proposal:Proposal
  sourceDigest:string
  expectedRevision:number
  bindingRevision:number
  rootRef:string|null
  planDigest:string
  hasPlanSource:boolean
  coverage:Coverage
  mappingFrozen:boolean
  readyForConfirmation:boolean
  snapshotTasks:SnapshotTask[]
  observations:Observation[]
  evidence:Evidence[]
  decisions:PreviewDecision[]
  pendingDecisions:PendingDecision[]
  items:ReceiptPreviewItem[]
  claimConflicts:ClaimConflict[]
  allClaimConflicts:ClaimConflict[]
  candidateMode?:boolean
  candidateBriefs?:UnmatchedCandidate[]
  taskOptions?:{taskKey:TaskKey,title?:string}[]
  sourceReads:SourceReadResult[]
  githubRecheckInput:GithubSourceInput|null
  localRecheckInput:LocalGitInput|null
  githubHeadSha:string|null
  githubSourceDigest:string|null
  localHeadSha:string|null
  localSourceDigest:string|null
  createdAt:string
}

export type ScopeContinuityState={
  scopeKey:string
  revision:number
  activeSnapshotRevision:number|null
  bindingRevision:number
}

export type StoredContinuityReceipt={
  requestKey:string
  requestDigest:string
  scopeKey:string
  actor:string
  requestId:string
  kind:string
  snapshotRevision:number
  snapshot:Snapshot
  createdAt:string
}

export type ApplyCommitArgs={
  scopeKey:string
  scope:Scope
  bindingRevision:number
  requestKey:string
  requestDigest:string
  actor:string
  requestId:string
  expectedRevision:number
  nowIso:string
  anchor:Anchor
  coverage:Coverage
  tasks:readonly SnapshotTask[]
  activeHandoffs:readonly Handoff[]
  leaseRefs:readonly Id[]
  pendingDecisions:readonly PendingDecision[]
  suggestions:readonly NextSuggestion[]
  observations:readonly Observation[]
  evidence:readonly Evidence[]
  decisions:readonly PreviewDecision[]
  watermarks:readonly {kind:string,watermark:WatermarkCandidate}[]
  beforeCommit?:()=>void
}

export type RestoreCommitArgs={
  scopeKey:string
  scope:Scope
  bindingRevision:number
  requestKey:string
  requestDigest:string
  actor:string
  requestId:string
  expectedRevision:number
  targetRevision:number
  nowIso:string
  leaseRefs:readonly Id[]
  beforeCommit?:()=>void
}

// Retry only Store optimistic-revision conflicts. Business/validation errors thrown by work roll the
// whole SDK transaction back and propagate immediately without a retry loop.
function runTx<T>(store:Store,work:(tx:SQLiteTransaction)=>T):T{
  for(let attempt=0;attempt<32;attempt++){
    const out=store.transact<T>(store.snapshot().revision,work)
    if(out.kind==='applied')return out.value
    if(out.kind==='conflict')continue
    throw new ContinuityStoreError('STORE_'+out.reason,503)
  }
  throw new ContinuityStoreError('REVISION_CONFLICT',409,'expectedRevision')
}

type BodyRow={body:string}
type HandoffRow={body:string,seq?:number}

export type ContinuityStore={
  handoffs:HandoffStoragePort
  receiptPreviews:ReceiptPreviewStore
  putPreviewIfAbsent:(record:StagedContinuityPreview)=>StagedContinuityPreview
  getPreview:(previewId:string)=>StagedContinuityPreview|null
  getScopeState:(scopeKey:string)=>ScopeContinuityState|null
  getActiveSnapshot:(scopeKey:string)=>Snapshot|null
  listSnapshots:(scopeKey:string)=>Snapshot[]
  getReceipt:(requestKey:string)=>StoredContinuityReceipt|null
  getWatermark:(scopeKey:string,kind:string)=>WatermarkCandidate|null
  listObservations?:(scopeKey:string)=>Observation[]
  listAppliedDecisions?:(scopeKey:string)=>PreviewDecision[]
  applyCommit:(args:ApplyCommitArgs)=>{snapshot:Snapshot,replayed:boolean}
  restoreCommit:(args:RestoreCommitArgs)=>{snapshot:Snapshot,replayed:boolean}
}

function readReceiptRow(row:Record<string,unknown>|undefined):StoredContinuityReceipt|null{
  if(!row)return null
  return {
    requestKey:String(row.request_key),
    requestDigest:String(row.request_digest),
    scopeKey:String(row.scope_key),
    actor:String(row.actor),
    requestId:String(row.request_id),
    kind:String(row.kind),
    snapshotRevision:Number(row.snapshot_revision),
    snapshot:JSON.parse(String(row.body)) as Snapshot,
    createdAt:String(row.created_at),
  }
}

export function createContinuityStore(store:Store):ContinuityStore{
  const handoffs:HandoffStoragePort={
    getById(handoffId){
      const row=store.select<HandoffRow>('SELECT body FROM continuity_handoffs WHERE handoff_id=?',[String(handoffId)],1)[0]
      return row?JSON.parse(row.body) as StoredHandoffRecord:null
    },
    getByRequest(requestKey){
      const row=store.select<HandoffRow>('SELECT body FROM continuity_handoffs WHERE request_key=?',[String(requestKey)],1)[0]
      return row?JSON.parse(row.body) as StoredHandoffRecord:null
    },
    putIfAbsent(record){
      return runTx(store,tx=>{
        const byId=tx.get<BodyRow>('SELECT body FROM continuity_handoffs WHERE handoff_id=?',[record.handoff.handoffId])
        if(byId)return JSON.parse(byId.body) as StoredHandoffRecord
        const byReq=tx.get<BodyRow>('SELECT body FROM continuity_handoffs WHERE request_key=?',[record.requestKey])
        if(byReq)return JSON.parse(byReq.body) as StoredHandoffRecord
        tx.run('INSERT INTO continuity_handoffs(handoff_id,request_key,request_digest,owner,project_id,version_id,repo_id,ref,task_key,revision,created_at,body)'
          +' VALUES(?,?,?,?,?,?,?,?,?,?,?,?)',[
          record.handoff.handoffId,record.requestKey,record.requestDigest,String(record.owner),
          String(record.handoff.scope.projectId),String(record.handoff.scope.versionId),String(record.handoff.scope.repoId),record.handoff.scope.ref,
          canonicalTaskKey(record.handoff.taskKey),record.revision,record.createdAt,JSON.stringify(record),
        ])
        return clone(record)
      })
    },
    findLatest(scope,taskKey){
      const row=store.select<HandoffRow>(
        'SELECT body FROM continuity_handoffs WHERE project_id=? AND version_id=? AND task_key=? ORDER BY seq DESC LIMIT 1',
        [String(scope.projectId),String(scope.versionId),canonicalTaskKey(taskKey)],1)[0]
      return row?JSON.parse(row.body) as StoredHandoffRecord:null
    },
    listByScope(scope){
      return store.select<HandoffRow>(
        'SELECT body FROM continuity_handoffs WHERE project_id=? AND version_id=? ORDER BY handoff_id ASC LIMIT 100000',
        [String(scope.projectId),String(scope.versionId)],100000).map(r=>JSON.parse(r.body) as StoredHandoffRecord)
    },
  }

  const receiptPreviews:ReceiptPreviewStore={
    getRequest(requestKey){
      const row=store.select<BodyRow>('SELECT body FROM continuity_receipt_preview_requests WHERE request_key=?',[String(requestKey)],1)[0]
      return row?JSON.parse(row.body) as StoredReceiptRequestRecord:null
    },
    putRequestIfAbsent(record){
      return runTx(store,tx=>{
        const ex=tx.get<BodyRow>('SELECT body FROM continuity_receipt_preview_requests WHERE request_key=?',[record.requestKey])
        if(ex)return JSON.parse(ex.body) as StoredReceiptRequestRecord
        tx.run('INSERT INTO continuity_receipt_preview_requests(request_key,request_digest,created_at,body) VALUES(?,?,?,?)',
          [record.requestKey,record.requestDigest,record.createdAt,JSON.stringify(record)])
        return clone(record)
      })
    },
    putClueIfAbsent(clue:PendingClue){
      return runTx(store,tx=>{
        const ex=tx.get<BodyRow>('SELECT body FROM continuity_receipt_preview_clues WHERE clue_id=?',[String(clue.clueId)])
        if(ex)return JSON.parse(ex.body) as PendingClue
        tx.run('INSERT INTO continuity_receipt_preview_clues(clue_id,project_id,version_id,repo_id,body) VALUES(?,?,?,?,?)',
          [String(clue.clueId),String(clue.scope.projectId),String(clue.scope.versionId),String(clue.scope.repoId??''),JSON.stringify(clue)])
        return clone(clue)
      })
    },
    listClues(scope){
      return store.select<BodyRow>(
        'SELECT body FROM continuity_receipt_preview_clues WHERE project_id=? AND version_id=? ORDER BY clue_id ASC LIMIT 100000',
        [String(scope.projectId),String(scope.versionId)],100000)
        .map(r=>JSON.parse(r.body) as PendingClue)
        .filter(c=>!scope.repoId||c.scope.repoId===scope.repoId)
    },
    putDecisionIfAbsent(decision,scope){
      return runTx(store,tx=>{
        const ex=tx.get<BodyRow>('SELECT body FROM continuity_receipt_preview_decisions WHERE decision_id=?',[String(decision.decisionId)])
        if(ex)return JSON.parse(ex.body) as PreviewDecision
        tx.run('INSERT INTO continuity_receipt_preview_decisions(decision_id,project_id,version_id,source_id,body) VALUES(?,?,?,?,?)',
          [String(decision.decisionId),String(scope.projectId),String(scope.versionId),String(decision.sourceId),JSON.stringify(decision)])
        return clone(decision)
      })
    },
    listDecisions(scope){
      return store.select<{seq:number,body:string}>(
        'SELECT seq,body FROM continuity_receipt_preview_decisions WHERE project_id=? AND version_id=? ORDER BY seq ASC LIMIT 100000',
        [String(scope.projectId),String(scope.versionId)],100000)
        .map(r=>({decision:JSON.parse(r.body) as PreviewDecision,seq:Number(r.seq)}))
    },
  }

  const getScopeState=(scopeKey:string):ScopeContinuityState|null=>{
    const row=store.select<{revision:number,active_snapshot_revision:number|null,binding_revision:number}>(
      'SELECT revision,active_snapshot_revision,binding_revision FROM continuity_scope_state WHERE scope_key=?',[scopeKey],1)[0]
    return row?{scopeKey,revision:Number(row.revision),activeSnapshotRevision:row.active_snapshot_revision===null?null:Number(row.active_snapshot_revision),bindingRevision:Number(row.binding_revision)}:null
  }

  return {
    handoffs,receiptPreviews,
    putPreviewIfAbsent(record){
      return runTx(store,tx=>{
        const ex=tx.get<BodyRow>('SELECT body FROM continuity_previews WHERE preview_id=?',[record.previewId])
        if(ex){
          const prior=JSON.parse(ex.body) as StagedContinuityPreview
          if(prior.sourceDigest!==record.sourceDigest||prior.scopeKey!==record.scopeKey)
            throw new ContinuityStoreError('PREVIEW_CONFLICT',409,'previewId')
          // Identical content re-staged after expiry refreshes only the temporary preview TTL/record;
          // active scope pointers, confirmed snapshots and receipts are untouched.
          if(prior.proposal.expiresAt!==record.proposal.expiresAt)
            tx.run('UPDATE continuity_previews SET expires_at=?,body=? WHERE preview_id=?',[record.proposal.expiresAt,JSON.stringify(record),record.previewId])
          return clone(record)
        }
        tx.run('INSERT INTO continuity_previews(preview_id,scope_key,owner,source_digest,expected_revision,binding_revision,expires_at,created_at,body)'
          +' VALUES(?,?,?,?,?,?,?,?,?)',[
          record.previewId,record.scopeKey,record.owner,record.sourceDigest,record.expectedRevision,
          record.bindingRevision,record.proposal.expiresAt,record.createdAt,JSON.stringify(record),
        ])
        return clone(record)
      })
    },
    getPreview(previewId){
      const row=store.select<BodyRow>('SELECT body FROM continuity_previews WHERE preview_id=?',[String(previewId)],1)[0]
      return row?JSON.parse(row.body) as StagedContinuityPreview:null
    },
    getScopeState,
    getActiveSnapshot(scopeKey){
      const row=store.select<BodyRow>(
        'SELECT s.body AS body FROM continuity_scope_state c JOIN continuity_snapshots s ON s.scope_key=c.scope_key AND s.revision=c.active_snapshot_revision WHERE c.scope_key=?',
        [scopeKey],1)[0]
      if(!row)return null
      const parsed=parseSnapshot(JSON.parse(row.body))
      return parsed.ok?parsed.value:null
    },
    listSnapshots(scopeKey){
      const out:Snapshot[]=[]
      for(const row of store.select<BodyRow>('SELECT body FROM continuity_snapshots WHERE scope_key=? ORDER BY revision ASC LIMIT 100000',[scopeKey],100000)){
        const parsed=parseSnapshot(JSON.parse(row.body))
        if(parsed.ok)out.push(parsed.value)
      }
      return out
    },
    getReceipt(requestKey){
      const row=store.select<Record<string,unknown>>('SELECT * FROM continuity_apply_receipts WHERE request_key=?',[String(requestKey)],1)[0]
      return readReceiptRow(row)
    },
    getWatermark(scopeKey,kind){
      const row=store.select<{body:string}>('SELECT body FROM continuity_watermarks WHERE scope_key=? AND kind=?',[scopeKey,kind],1)[0]
      return row?JSON.parse(row.body) as WatermarkCandidate:null
    },
    // Read-only Store observation projection for a single exact scope_key (project+version+repo+ref).
    // Dedupes by stableId keeping the highest (source_revision, digest) deterministically.
    listObservations(scopeKey){
      const byStable=new Map<string,Observation>()
      const rows=store.select<BodyRow>(
        'SELECT body FROM continuity_observations WHERE scope_key=? ORDER BY stable_id ASC, source_revision ASC, digest ASC LIMIT 100000',
        [String(scopeKey)],100000)
      for(const r of rows){
        try{
          const p=parseObservation(JSON.parse(r.body))
          if(p.ok)byStable.set(String(p.value.stableId),p.value)
        }catch{/* skip unreadable historical row */}
      }
      return [...byStable.entries()].sort((a,b)=>a[0]<b[0]?-1:a[0]>b[0]?1:0).map(([,o])=>o)
    },
    listAppliedDecisions(scopeKey){
      const out:PreviewDecision[]=[]
      const actionSet=new Set(['INCLUDE','EXCLUDE','REMAP','CLASSIFY'])
      const rows=store.select<BodyRow&{decided_by?:string}>('SELECT body,decided_by FROM continuity_decisions WHERE scope_key=? ORDER BY seq ASC LIMIT 100000',[String(scopeKey)],100000)
      for(const r of rows){
        try{
          const v:unknown=JSON.parse(r.body)
          if(!v||typeof v!=='object')continue
          const rec=v as Record<string,unknown>
          if(typeof rec.sourceId!=='string'||typeof rec.action!=='string'||!actionSet.has(rec.action))continue
          const action=rec.action as PreviewDecision['action']
          const taskKeys=(Array.isArray(rec.taskKeys)?rec.taskKeys:[]).flatMap(k=>{const p=parseTaskKey(k);return p.ok?[p.value]:[]})
          out.push({
            decisionId:(typeof rec.decisionId==='string'&&rec.decisionId?rec.decisionId:'pd-stored') as Id,
            sourceId:rec.sourceId as Id,action,
            taskKeys:action==='EXCLUDE'?[]:taskKeys,
            decidedBy:(typeof rec.decidedBy==='string'&&rec.decidedBy?rec.decidedBy:String(r.decided_by??'unknown')) as Id,
            origin:'HUMAN',
            reason:typeof rec.reason==='string'?rec.reason:'',
            decidedAt:typeof rec.decidedAt==='string'&&rec.decidedAt?rec.decidedAt:'1970-01-01T00:00:00.000Z',
          })
        }catch{/* skip unreadable row */}
      }
      return out
    },
    applyCommit(args){
      return runTx(store,tx=>{
        // 1. Receipt idempotency under writer lock: same key + same requestDigest returns original Snapshot.
        const prior=tx.get<{request_digest:string,body:string}>('SELECT request_digest,body FROM continuity_apply_receipts WHERE request_key=?',[args.requestKey])
        if(prior){
          if(prior.request_digest!==args.requestDigest)throw new ContinuityStoreError('REQUEST_CONFLICT',409,'requestId')
          return {snapshot:JSON.parse(prior.body) as Snapshot,replayed:true}
        }
        // 2. Per-scope compare-and-swap on continuity revision.
        const state=tx.get<{revision:number}>('SELECT revision FROM continuity_scope_state WHERE scope_key=?',[args.scopeKey])
        const currentRev=state?Number(state.revision):0
        if(currentRev!==args.expectedRevision)throw new ContinuityStoreError('REVISION_CONFLICT',409,'expectedRevision')

        // 3. Validate the complete Snapshot contract BEFORE writing any row.
        const candidate:Snapshot={
          revision:currentRev+1,anchor:clone(args.anchor),coverage:clone(args.coverage),confirmedAt:args.nowIso,
          tasks:clone(args.tasks) as SnapshotTask[],activeHandoffs:clone(args.activeHandoffs) as Handoff[],leaseRefs:[...args.leaseRefs] as Id[],
          pendingDecisions:clone(args.pendingDecisions) as PendingDecision[],suggestions:clone(args.suggestions) as NextSuggestion[],
          previousRevision:currentRev===0?null:currentRev,schemaVersion:1,
        }
        const parsed=parseSnapshot(candidate)
        if(!parsed.ok)throw new ContinuityStoreError('INVALID_SNAPSHOT:'+String(parsed.error.path),500)
        const snapshot=parsed.value
        const snapshotJson=JSON.stringify(snapshot)

        // 4. Atomic data writes: observations (stableId+version+digest dedupe), evidence, human decisions,
        // immutable snapshot row, active pointer, complete-only watermarks and durable receipt.
        const seenObs=new Set<string>()
        for(const o of args.observations){
          const key=o.stableId+'\u0000'+o.sourceRevision+'\u0000'+o.digest
          if(seenObs.has(key))continue
          seenObs.add(key)
          tx.run('INSERT OR IGNORE INTO continuity_observations(scope_key,stable_id,source_revision,digest,source_kind,body) VALUES(?,?,?,?,?,?)',
            [args.scopeKey,String(o.stableId),o.sourceRevision,o.digest,String(o.sourceKind),JSON.stringify(o)])
        }
        const seenEv=new Set<string>()
        for(const e of args.evidence){
          if(seenEv.has(String(e.evidenceId)))continue
          seenEv.add(String(e.evidenceId))
          tx.run('INSERT OR IGNORE INTO continuity_evidence(scope_key,evidence_id,task_key,source_sha,tree_sha,result,kind,body) VALUES(?,?,?,?,?,?,?,?)',
            [args.scopeKey,String(e.evidenceId),canonicalTaskKey(e.taskKey),e.sourceSha,e.treeSha,String(e.result),String(e.kind),JSON.stringify(e)])
        }
        for(const d of args.decisions){
          tx.run('INSERT OR IGNORE INTO continuity_decisions(scope_key,decision_id,source_id,action,decided_by,body) VALUES(?,?,?,?,?,?)',
            [args.scopeKey,String(d.decisionId),String(d.sourceId),String(d.action),String(d.decidedBy),JSON.stringify(d)])
        }
        tx.run('INSERT INTO continuity_snapshots(scope_key,revision,previous_revision,confirmed_at,body) VALUES(?,?,?,?,?)',
          [args.scopeKey,snapshot.revision,snapshot.previousRevision,snapshot.confirmedAt,snapshotJson])
        tx.run('INSERT INTO continuity_scope_state(scope_key,project_id,version_id,repo_id,ref,binding_revision,revision,active_snapshot_revision,updated_at)'
          +' VALUES(?,?,?,?,?,?,?,?,?) ON CONFLICT(scope_key) DO UPDATE SET binding_revision=excluded.binding_revision,'
          +' revision=excluded.revision, active_snapshot_revision=excluded.active_snapshot_revision, updated_at=excluded.updated_at',[
          args.scopeKey,String(args.scope.projectId),String(args.scope.versionId),String(args.scope.repoId),args.scope.ref,
          args.bindingRevision,snapshot.revision,snapshot.revision,args.nowIso,
        ])
        for(const w of args.watermarks){
          tx.run('INSERT INTO continuity_watermarks(scope_key,kind,head_sha,tree_sha,cursor,source_digest,body,updated_at)'
            +' VALUES(?,?,?,?,?,?,?,?) ON CONFLICT(scope_key,kind) DO UPDATE SET head_sha=excluded.head_sha,tree_sha=excluded.tree_sha,'
            +' cursor=excluded.cursor,source_digest=excluded.source_digest,body=excluded.body,updated_at=excluded.updated_at',[
            args.scopeKey,w.kind,w.watermark.headSha,w.watermark.treeSha,w.watermark.cursor,w.watermark.sourceDigest,JSON.stringify(w.watermark),args.nowIso,
          ])
        }
        tx.run('INSERT INTO continuity_apply_receipts(request_key,request_digest,scope_key,actor,request_id,kind,snapshot_revision,body,created_at)'
          +' VALUES(?,?,?,?,?,?,?,?,?)',[
          args.requestKey,args.requestDigest,args.scopeKey,args.actor,args.requestId,'apply',snapshot.revision,snapshotJson,args.nowIso,
        ])
        args.beforeCommit?.()
        return {snapshot,replayed:false}
      })
    },
    restoreCommit(args){
      return runTx(store,tx=>{
        const prior=tx.get<{request_digest:string,body:string}>('SELECT request_digest,body FROM continuity_apply_receipts WHERE request_key=?',[args.requestKey])
        if(prior){
          if(prior.request_digest!==args.requestDigest)throw new ContinuityStoreError('REQUEST_CONFLICT',409,'requestId')
          return {snapshot:JSON.parse(prior.body) as Snapshot,replayed:true}
        }
        const state=tx.get<{revision:number}>('SELECT revision FROM continuity_scope_state WHERE scope_key=?',[args.scopeKey])
        const currentRev=state?Number(state.revision):0
        if(currentRev!==args.expectedRevision)throw new ContinuityStoreError('REVISION_CONFLICT',409,'expectedRevision')
        const targetRow=tx.get<BodyRow>('SELECT body FROM continuity_snapshots WHERE scope_key=? AND revision=?',[args.scopeKey,args.targetRevision])
        if(!targetRow)throw new ContinuityStoreError('TARGET_REVISION_NOT_FOUND',404,'targetRevision')
        const target=JSON.parse(targetRow.body) as Snapshot
        const candidate:Snapshot={
          revision:currentRev+1,anchor:{...clone(target.anchor),revision:currentRev+1},coverage:clone(target.coverage),confirmedAt:args.nowIso,
          tasks:clone(target.tasks),activeHandoffs:clone(target.activeHandoffs),leaseRefs:[...args.leaseRefs] as Id[],
          pendingDecisions:clone(target.pendingDecisions),suggestions:clone(target.suggestions),
          previousRevision:currentRev===0?null:currentRev,schemaVersion:1,
        }
        const parsed=parseSnapshot(candidate)
        if(!parsed.ok)throw new ContinuityStoreError('INVALID_SNAPSHOT:'+String(parsed.error.path),500)
        const snapshot=parsed.value
        const snapshotJson=JSON.stringify(snapshot)
        tx.run('INSERT INTO continuity_snapshots(scope_key,revision,previous_revision,confirmed_at,body) VALUES(?,?,?,?,?)',
          [args.scopeKey,snapshot.revision,snapshot.previousRevision,snapshot.confirmedAt,snapshotJson])
        tx.run('INSERT INTO continuity_scope_state(scope_key,project_id,version_id,repo_id,ref,binding_revision,revision,active_snapshot_revision,updated_at)'
          +' VALUES(?,?,?,?,?,?,?,?,?) ON CONFLICT(scope_key) DO UPDATE SET binding_revision=excluded.binding_revision,'
          +' revision=excluded.revision, active_snapshot_revision=excluded.active_snapshot_revision, updated_at=excluded.updated_at',[
          args.scopeKey,String(args.scope.projectId),String(args.scope.versionId),String(args.scope.repoId),args.scope.ref,
          args.bindingRevision,snapshot.revision,snapshot.revision,args.nowIso,
        ])
        // Observations, evidence, decisions, watermarks and prior snapshots are intentionally NOT rewritten.
        tx.run('INSERT INTO continuity_apply_receipts(request_key,request_digest,scope_key,actor,request_id,kind,snapshot_revision,body,created_at)'
          +' VALUES(?,?,?,?,?,?,?,?,?)',[
          args.requestKey,args.requestDigest,args.scopeKey,args.actor,args.requestId,'restore',snapshot.revision,snapshotJson,args.nowIso,
        ])
        args.beforeCommit?.()
        return {snapshot,replayed:false}
      })
    },
  }
}

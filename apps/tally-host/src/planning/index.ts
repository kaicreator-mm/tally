import {toRequest} from '../adapters/task-publication/index.ts'
import type {Store} from '../storage/store.ts'
import {migration} from '../storage/migrations.ts'
import {allowed,createDesigns} from '../designs/index.ts'
import type {Context,Document} from '../designs/index.ts'
import {compare,edge,identify,tickets} from './native.ts'
import type {Port,Publication,Repository,Ticket} from './native.ts'
import {applyPatch,graphDigest,validateFlow} from '../../../../packages/tally-engineering-business/v220.ts'
import {digest,requireFact as check,valid} from '../../../../packages/tally-engineering-business/v220.ts'
import {resolveBlueprint} from '../../../../packages/tally-engineering-business/v220.ts'
import type {Manifest,Selection} from '../../../../packages/tally-engineering-business/v220.ts'
import type {ActionProposal} from '../../../../packages/tally-engineering-business/v220.ts'
import {parseRef} from '../../../../packages/tally-contracts/src/teams/index.ts'
import type {Graph,Patch,Phase,Ref} from '../../../../packages/tally-contracts/src/teams/index.ts'

export const PLANNING=[migration('planning/1',tx=>{
  tx.run('CREATE TABLE plan_events(scope TEXT, seq INTEGER, record TEXT NOT NULL, PRIMARY KEY(scope,seq))',[])
  tx.run('CREATE TABLE publication_ops(id TEXT PRIMARY KEY, scope TEXT NOT NULL, item TEXT NOT NULL, kind TEXT NOT NULL, request TEXT NOT NULL, receipt TEXT)',[])
}),migration('planning/2',tx=>{
  // Skip records live beside graph plans. They never fabricate a graph or reuse plan_events.
  tx.run('CREATE TABLE skip_events(scope TEXT, seq INTEGER, record TEXT NOT NULL, PRIMARY KEY(scope,seq))',[])
})]
export const PLANNING_NEXT=[migration('planning/2',tx=>{
  // Skip records live beside graph plans. They never fabricate a graph or reuse plan_events.
  tx.run('CREATE TABLE skip_events(scope TEXT, seq INTEGER, record TEXT NOT NULL, PRIMARY KEY(scope,seq))',[])
})]
type Rules=Parameters<typeof validateFlow>[1]
export type VerifiedOutput={kind:string,verified:boolean,ref:Ref}
export type Sources={documents:Document['kind'][],proposals:ActionProposal[],
  blueprints:{manifest:Manifest,selection:Selection}[],outputs?:VerifiedOutput[]}
export type Facts=Context&Repository&{phase:Phase,policyRevision:number,upstream:string[],unresolved:string[],
  active:string[],later:Phase[],qualified:boolean,mutationApproved:string|null}
type OnRevision=(tx:Parameters<Parameters<Store['transact']>[1]>[0],result:ReturnType<typeof applyPatch>)=>void
export type Decision={actor:string,reason:string}
export type SkipInput={reason:string,evidence:Ref}
export type SkipChange={reason?:string,evidence?:Ref}
export type SkipRecord={seq:number,projectId:string,versionId:string,phase:Phase,reason:string,evidence:Ref,
  context:string,digest:string,author:string,review:Decision|null,approval:Decision|null,previous:string|null}
type Plan={seq:number,graph:Graph,rules:Rules,digest:string,context:string,inputs:string,author:string,
  review:Decision|null,approval:Decision|null,frozen:boolean,impact:ReturnType<typeof applyPatch>|null}
const version='$version'
const skipKinds:Partial<Record<Phase,string>>={requirements:'product',architecture:'architecture',operations:'ops-waiver'}
const repoOf=(c:Facts)=>({repo:c.repo,repoId:c.repoId})
const versionOf=(c:Facts)=>[c.repoId,c.projectId,c.versionId]
const scopeOf=(c:Facts)=>digest([...versionOf(c),c.phase])
const pin=(c:Facts)=>digest([scopeOf(c),c.repo,c.head,c.policyRevision,c.upstream])
const skipDigest=(context:string,reason:string,evidence:Ref,previous:string|null)=>digest([context,reason,evidence,previous])
const mapping=(c:Facts,name:string)=>name===version?digest(versionOf(c)):digest([scopeOf(c),name])
type Op={id:string,item:string,request:string,receipt:string|null}
const validRepo=(c:Facts)=>Number.isSafeInteger(c.repoId)&&c.repoId>0&&/^[\w.-]+\/[\w.-]+$/.test(c.repo)
export function createPlanner(store:Store,context:()=>Facts,sources:()=>Sources,port:Port){
  const docs=createDesigns(store,context)
  function gate(right:string){
    const c=structuredClone(context())
    allowed(c,right)
    check(validRepo(c),'REPOSITORY')
    if(right!=='read')check(!c.unresolved.length&&!c.active.length,'UNRESOLVED')
    return c
  }
  function inputs(g:Graph){
    const s=sources()
    const refs=s.documents.map(kind=>{
      const d=docs.read(kind)
      check(d?.stage==='frozen'&&d.doc.head===context().head,'DESIGN_REQUIRED')
      return d.digest
    })
    const constraints=s.blueprints.map(({manifest,selection})=>{
      check(g.projectId===manifest.projectId&&g.versionId===manifest.versionId&&
        g.nodes.some(n=>n.key.taskId===selection.taskId),'BLUEPRINT_SCOPE')
      return [selection.taskId,resolveBlueprint(manifest,selection)]
    })
    const packets=s.proposals.map(p=>{
      check(p.packet.baseline===context().head&&p.packet.policyRevision===g.policyRevision&&
        digest(p.packet)===p.digest&&digest(p.packet.node)===digest(p.node)&&
        g.nodes.some(n=>digest(n)===digest(p.node)),'PROPOSAL')
      return p.digest
    })
    check(refs.length||packets.length===g.nodes.length&&new Set(packets).size===packets.length,'MISSING_SOURCE')
    return digest({refs,constraints,packets})
  }
  function graphAt(c:Facts,seq?:number){
    const row=store.select<{record:string}>('SELECT record FROM plan_events WHERE scope=? AND seq<=? ORDER BY seq DESC LIMIT 1',
      [scopeOf(c),seq??Number.MAX_SAFE_INTEGER],1)[0]
    return row?JSON.parse(row.record) as Plan:null
  }
  function skipAt(c:Facts,seq?:number){
    const row=store.select<{record:string}>('SELECT record FROM skip_events WHERE scope=? AND seq<=? ORDER BY seq DESC LIMIT 1',
      [scopeOf(c),seq??Number.MAX_SAFE_INTEGER],1)[0]
    return row?JSON.parse(row.record) as SkipRecord:null
  }
  function read(seq?:number){
    const c=gate('read')
    return graphAt(c,seq)
  }
  function readHistory(limit=10){
    const c=gate('read')
    check(Number.isSafeInteger(limit)&&limit>=1&&limit<=100,'LIMIT')
    return store.select<{record:string}>('SELECT record FROM plan_events WHERE scope=? ORDER BY seq DESC LIMIT ?',
      [scopeOf(c),limit],limit).map(row=>JSON.parse(row.record) as Plan).reverse()
  }
  function readSkip(seq?:number){
    const c=gate('read')
    return skipAt(c,seq)
  }
  // Same authoritative rules as proposePhase: only requirements, architecture and operations may be
  // skipped, and the basis must be an exact verified output of the required kind held by the host.
  function skipBasis(c:Facts,input:unknown){
    const required=skipKinds[c.phase]
    check(required,'SKIP_DENIED')
    const raw=input as {reason?:unknown,evidence?:unknown}|null|undefined
    check(raw!==null&&typeof raw==='object','SKIP_DENIED')
    if(!raw||typeof raw!=='object')throw Error('SKIP_DENIED')
    const reason=raw.reason
    check(valid(reason),'SKIP_DENIED')
    if(!valid(reason))throw Error('SKIP_DENIED')
    const parsed=parseRef(raw.evidence)
    const evidence=parsed.ok?parsed.value:null
    check(evidence!==null,'SKIP_DENIED')
    if(!evidence)throw Error('SKIP_DENIED')
    const matches=(sources().outputs??[]).filter(output=>output.kind===required&&output.verified===true&&
      parseRef(output.ref).ok&&digest(output.ref)===digest(evidence))
    check(matches.length===1,'SKIP_DENIED')
    const match=matches[0]
    if(!match)throw Error('SKIP_DENIED')
    return {reason,evidence:structuredClone(match.ref)}
  }
  function saveSkip(c:Facts,s:SkipRecord){
    check(digest(context())===digest(c),'STALE')
    const r=store.transact(store.snapshot().revision,tx=>{
      tx.run('INSERT INTO skip_events VALUES(?,?,?)',[scopeOf(c),s.seq,JSON.stringify(s)])
    })
    check(r.kind==='applied','CONFLICT')
    return structuredClone(s)
  }
  function currentSkip(c:Facts,expected:string){
    const s=skipAt(c)
    check(s&&expected===s.digest&&pin(c)===s.context,'STALE')
    const basis=skipBasis(c,s)
    check(basis.reason===s.reason&&digest(basis.evidence)===digest(s.evidence),'STALE')
    return s
  }
  function recordSkip(input:SkipInput){
    const c=gate('draft')
    check(!read(),'GRAPH_EXISTS')
    check(!skipAt(c),'SKIP_EXISTS')
    check(!pending(c),'UNKNOWN_EFFECT')
    const basis=skipBasis(c,input),ctx=pin(c)
    return saveSkip(c,{seq:1,projectId:c.projectId,versionId:c.versionId,phase:c.phase,reason:basis.reason,
      evidence:basis.evidence,context:ctx,digest:skipDigest(ctx,basis.reason,basis.evidence,null),
      author:c.actor,review:null,approval:null,previous:null})
  }
  // Replacement/reconfirmation is a new unapproved draft bound to the current context. It never
  // inherits review or approval from the record it supersedes.
  function reconfirmSkip(expected:string,change:SkipChange={}){
    const c=gate('draft')
    check(!read(),'GRAPH_EXISTS')
    const previous=skipAt(c)
    check(previous&&previous.digest===expected,'STALE')
    check(!pending(c),'UNKNOWN_EFFECT')
    const patch=change&&typeof change==='object'?change:{}
    const basis=skipBasis(c,{reason:patch.reason!==undefined?patch.reason:previous.reason,
      evidence:patch.evidence!==undefined?patch.evidence:previous.evidence})
    const ctx=pin(c)
    return saveSkip(c,{seq:previous.seq+1,projectId:c.projectId,versionId:c.versionId,phase:c.phase,reason:basis.reason,
      evidence:basis.evidence,context:ctx,digest:skipDigest(ctx,basis.reason,basis.evidence,previous.digest),
      author:c.actor,review:null,approval:null,previous:previous.digest})
  }
  function save(c:Facts,p:Plan,onRevision?:OnRevision){
    check(digest(context())===digest(c),'STALE')
    const r=store.transact(store.snapshot().revision,tx=>{
      if(onRevision&&p.impact)onRevision(tx,p.impact)
      tx.run('INSERT INTO plan_events VALUES(?,?,?)',[scopeOf(c),p.seq,JSON.stringify(p)])
    })
    check(r.kind==='applied','CONFLICT')
    return structuredClone(p)
  }
  function stage(c:Facts,g:Graph,rules:Rules,seq:number,impact:Plan['impact'],onRevision?:OnRevision){
    check(g.projectId===c.projectId&&g.versionId===c.versionId&&g.phase===c.phase&&g.policyRevision===c.policyRevision&&
      digest(g.upstreamDigests)===digest(c.upstream)&&g.nodes.every(n=>n.key.taskId!==version),'SCOPE')
    const input=inputs(g),ctx=pin(c)
    return save(c,{graph:g,rules,context:ctx,seq,digest:digest([ctx,g,rules,input]),inputs:input,impact,
      author:c.actor,frozen:false,review:null,approval:null},onRevision)
  }
  function draftGraph(graph:Graph,rules:Rules){
    const c=gate('draft')
    check(!read()&&graph.revision===1,'USE_PATCH')
    check(!skipAt(c),'SKIP_EXISTS')
    return stage(c,validateFlow(graph,rules),rules,1,null)
  }
  // Explicit re-planning after a changed project brief/upstream. Preserve previous approval records.
  function replaceStale(expected:string,graph:Graph,rules:Rules){
    const c=gate('draft'),old=read()
    check(old&&old.digest===expected&&old.author===c.actor&&old.graph.revision+1===graph.revision,'STALE')
    check(pin(c)!==old.context&&!pending(c)&&!c.later.length,'UNCHANGED_OR_ACTIVE')
    return stage(c,validateFlow(graph,rules),rules,old.seq+1,null)
  }
  function current(c:Facts,expected:string){
    const p=read()
    check(p&&expected===p.digest&&pin(c)===p.context&&inputs(p.graph)===p.inputs,'STALE')
    return p
  }
  const pending=(c:Facts)=>store.select<Op>('SELECT * FROM publication_ops WHERE scope=? AND receipt IS NULL',[scopeOf(c)],1)[0]
  function adjust(expected:string,patch:Patch|Patch[],rules:Rules,specs:Graph['nodes']=[],onRevision?:OnRevision){
    const c=gate('draft'),p=read()
    check(p&&p.digest===expected&&pin(c)===p.context,'STALE')
    check(!pending(c),'UNKNOWN_EFFECT')
    const result=applyPatch(p.graph,patch,{...rules,expectedRevision:p.graph.revision,baseDigest:graphDigest(p.graph),
      later:c.later,active:c.active,unresolvedEffects:c.unresolved,specs})
    return stage(c,result.next,{...rules,children:result.children},p.seq+1,result,onRevision)
  }
  function review(expected:string,reason:string):Plan|SkipRecord{
    const c=gate('review'),p=read()
    if(p){
      check(expected===p.digest&&pin(c)===p.context&&inputs(p.graph)===p.inputs,'STALE')
      check(!p.frozen&&!p.review&&p.author!==c.actor&&valid(reason),'INDEPENDENT_REVIEW')
      return save(c,{...p,seq:p.seq+1,review:{actor:c.actor,reason}})
    }
    const s=currentSkip(c,expected)
    check(!pending(c),'UNKNOWN_EFFECT')
    check(!s.review&&!s.approval&&s.author!==c.actor&&valid(reason),'INDEPENDENT_REVIEW')
    return saveSkip(c,{...s,seq:s.seq+1,review:{actor:c.actor,reason}})
  }
  function approve(expected:string,reason:string):Plan|SkipRecord{
    const c=gate('approve'),p=read()
    if(p){
      check(expected===p.digest&&pin(c)===p.context&&inputs(p.graph)===p.inputs,'STALE')
      check(!p.frozen&&p.review&&!p.approval&&valid(reason),'REVIEW')
      return save(c,{...p,seq:p.seq+1,approval:{actor:c.actor,reason}})
    }
    const s=currentSkip(c,expected)
    check(!pending(c),'UNKNOWN_EFFECT')
    check(s.review&&!s.approval&&valid(reason),'REVIEW')
    return saveSkip(c,{...s,seq:s.seq+1,approval:{actor:c.actor,reason}})
  }
  function freezeGraph(expected:string){
    const c=gate('freeze'),p=current(c,expected)
    check(p.review&&p.approval?.actor===c.actor&&!p.frozen,'APPROVAL')
    validateFlow(p.graph,p.rules)
    return save(c,{...p,seq:p.seq+1,frozen:true})
  }
  const operation=(id:string)=>store.select<Op>('SELECT * FROM publication_ops WHERE id=?',[id],1)[0]
  function request(c:Facts,p:Plan,name:string){
    const node=p.graph.nodes.find(n=>n.key.taskId===name)
    check(name===version||node,'UNKNOWN_TASK')
    const title=name===version?'['+c.projectId+'] '+c.versionId:'['+c.versionId+']['+name+'] '+node!.goal
    return identify(repoOf(c),mapping(c,name),title)
  }
  const issueId=(key:string)=>digest(['issue',key])
  const edgeId=(c:Facts,key:string)=>digest(['edge',scopeOf(c),key])
  async function readDiff(expected:string){
    const c=gate('read'),p=read()
    check(p?.frozen&&p.digest===expected,'FROZEN_REQUIRED')
    const repo=repoOf(c),expectedEdges=p.graph.nodes.flatMap(n=>n.dependsOn.map(d=>edge(d.taskId,n.key.taskId)))
    const names=[version,...p.graph.nodes.map(n=>String(n.key.taskId))]
    const links=new Map<string,Ticket>(),absent:string[]=[],problems:string[]=[]
    let all:Map<string,Ticket>
    try{all=await tickets(port,repo)}catch{all=new Map();problems.push('INCOMPLETE_INVENTORY')}
    // Look beyond the current nodes. A removed issue may still be live even if no edge points at it.
    const prior=store.select<Op>("SELECT * FROM publication_ops WHERE scope=? AND kind='issue'",[scopeOf(c)],10000)
    if(prior.length===10000)problems.push('HISTORY_LIMIT')
    for(const old of prior)if(!names.includes(old.item)){
      const ticket=all.get(mapping(c,old.item))
      if(!ticket||ticket.state!=='closed'||!old.receipt||JSON.parse(old.receipt).id!==ticket.id)
        problems.push('RETIRED/'+old.item)
    }
    for(const name of names){
      const wanted=request(c,p,name),actual=all.get(wanted.key),op=operation(issueId(wanted.key))
      if(!actual){absent.push(name);if(op)problems.push('UNCONFIRMED/'+name);continue}
      if(!op||op.request!==digest(wanted)||actual.title!==wanted.title||actual.body!==wanted.body||
        actual.state!=='open'||op.receipt&&JSON.parse(op.receipt).ticket!==digest(actual)){
        problems.push('MAPPING_DRIFT/'+name);continue
      }
      if(!op.receipt)problems.push('PENDING/'+name)
      links.set(name,actual)
    }
    const diff=await compare(port,repo,new Map([...links].filter(([name])=>name!==version)),expectedEdges)
    for(const item of diff.actual)if(!operation(edgeId(c,item)))problems.push('UNMANAGED/'+item)
    for(const item of diff.missing)if(operation(edgeId(c,item)))problems.push('UNCONFIRMED/'+item)
    const gaps=[...problems,...diff.gaps]
    if(digest(c)!==digest(context())||read()?.seq!==p.seq||pin(c)!==p.context||inputs(p.graph)!==p.inputs)gaps.push('STALE')
    const inflight=pending(c)
    return {...diff,absent,gaps,mappings:[...links].map(([task,ticket])=>({task,ticket})),
      complete:!absent.length&&!diff.missing.length&&!diff.extra.length&&!gaps.length&&!inflight,
      pending:inflight?.id??null,digest:expected}
  }
  function authorized(expected:string){
    const c=gate('publish'),p=current(c,expected)
    check(p.frozen&&p.approval&&c.qualified===true,'NOT_APPROVED')
    if(p.impact)check(c.mutationApproved===p.digest,'MUTATION_REVIEW')
    return c
  }
  async function send(expected:string,name:string,link?:[string,string]){
    const c=authorized(expected),plan=read()!
    const again=()=>check(digest(c)===digest(authorized(expected))&&read()?.seq===plan.seq,'STALE')
    const before=await readDiff(expected)
    again()
    const get=(k:string)=>before.mappings.find(x=>x.task===k)?.ticket
    const key=link?edgeId(c,name):issueId(mapping(c,name))
    check(!before.pending||before.pending===key,'UNKNOWN_EFFECT')
    let cmd:Publication
    if(link){
      const [from,to]=link,a=get(from),b=get(to)
      check(!before.absent.length&&a&&b&&plan.graph.nodes.some(n=>n.key.taskId===to&&
        n.dependsOn.some(d=>d.taskId===from)),'INVALID_EDGE')
      cmd={...repoOf(c),kind:'edge',blocked:b.number,blockerId:a.id,blocker:a.number}
    }else{
      check(name===version||get(version),'VERSION_FIRST')
      cmd=request(c,plan,name)
    }
    toRequest(repoOf(c),cmd)
    const op=operation(key)
    // Reconcile an independently updated issue by its immutable identity. No outbound mutation.
    if(op&&op.request!==digest(cmd)&&cmd.kind==='issue'&&op.receipt&&plan.impact){
      const prior=JSON.parse(op.receipt)
      const ticket=(await tickets(port,repoOf(c))).get(cmd.key)
      again()
      check(ticket&&ticket.state==='open'&&ticket.id===prior.id&&ticket.number===prior.number&&
        ticket.title===cmd.title&&ticket.body===cmd.body&&ticket.repoId===prior.repoId&&prior.graph!==expected,'COMMAND_DRIFT')
      const proof=JSON.stringify({...prior,ticket:digest(ticket),actor:c.actor,graph:expected,
        previous:{request:op.request,receipt:prior}})
      const update=store.transact(store.snapshot().revision,tx=>tx.run(
        'UPDATE publication_ops SET request=?,receipt=? WHERE id=? AND request=? AND receipt=?',
        [digest(cmd),proof,key,op.request,op.receipt]))
      check(update.kind==='applied'&&update.value.changes===1,'CONFLICT')
      return readDiff(expected)
    }
    if(op)check(op.request===digest(cmd),'COMMAND_DRIFT')
    else{
      check(!before.gaps.length&&!before.extra.length,'NATIVE_DRIFT')
      check(link?before.missing.includes(name):before.absent.includes(name),'ALREADY_PRESENT')
      const r=store.transact(store.snapshot().revision,tx=>{
        if(tx.get('SELECT id FROM publication_ops WHERE scope=? AND receipt IS NULL',[scopeOf(c)]))return false
        tx.run('INSERT INTO publication_ops VALUES(?,?,?,?,?,NULL)',[key,scopeOf(c),name,cmd.kind,digest(cmd)])
        return true
      })
      check(r.kind==='applied'&&r.value,'CONFLICT')
      again()
      try{await port.start({key,slot:cmd.kind,subject:c.actor,input:cmd})}catch{/* response lost: observe, never resend */}
    }
    const after=await readDiff(expected)
    again()
    const seen=after.mappings.find(x=>x.task===name)?.ticket
    if(after.gaps.every(g=>!link&&g==='PENDING/'+name)&&!after.extra.length&&(link?after.actual.includes(name):seen)&&!op?.receipt){
      const proof=JSON.stringify({ticket:seen?digest(seen):null,number:seen?.number,id:seen?.id,graph:expected,
        repoId:c.repoId,actor:c.actor,receipt:after.receipt,direction:link??null})
      const result=store.transact(store.snapshot().revision,tx=>{
        tx.run('UPDATE publication_ops SET receipt=? WHERE id=? AND receipt IS NULL',[proof,key])
      })
      check(result.kind==='applied','CONFLICT')
      return readDiff(expected)
    }
    return after
  }
  return {docs,read,readHistory,readSkip,recordSkip,reconfirmSkip,draftGraph,replaceStale,adjust,review,approve,freezeGraph,readDiff,
    publishTask:(expected:string,name:string)=>send(expected,name),
    addDependency:(expected:string,from:string,to:string)=>send(expected,edge(from,to),[from,to])}
}

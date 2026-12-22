// planRecheck: what to verify again after a fix. The earlier verdict is only read: it is named by its
// digest and its conclusions are carried as they were. On the same candidate only what was not passed
// is planned again. A new candidate is verified all over again: nothing that passed for the old one
// vouches for the new one by itself.
import {parseCandidate} from './evidence.ts'
import {parseLimit} from './search.ts'
import {ATOM_STATES,GAP_CODES,VERDICTS} from './verdict.ts'
import type {AtomState,Gap,GapCode,MatrixRow,Outcome,Verdict,Where} from './verdict.ts'
import {attempt,choice,digest,exact,handle,text,HEX64,list,natural,only,refuseVerdicts,unique} from './values.ts'
import {refuse} from './values.ts'
import type {Result} from './values.ts'

export type Because='NOT_PASSED'|'AFFECTED'|'APPLICABILITY'
export type Fix={
  candidate:Verdict['candidate']
  // The obligations the fix says it touches. Absent: nothing is known, so every obligation is touched.
  affects?:string[]
}
export type Recheck={
  // The verdict this plan continues.
  of:{digest:string,outcome:Outcome,candidate:Verdict['candidate']}
  candidate:Verdict['candidate']
  // Whether the fix produced a new candidate.
  moved:boolean
  items:{obligation:string,atom:string,before:AtomState,because:Because}[]
  // The gaps still to clear.
  gaps:Gap[]
  // What the earlier verdict concluded, as it was.
  previous:{outcome:Outcome,matrix:MatrixRow[]}
  // Where to start. Nothing can be verified while tests are not found; then the evidence, the
  // environment, and only then the candidate.
  first:'DISCOVERY'|'EVIDENCE'|'ENVIRONMENT'|'CANDIDATE'|null
}

const handles=(x:unknown,path:string):string[]=>list(x,4096,path).map((item,at)=>handle(item,`${path}[${at}]`))
function where(x:unknown,path:string):Where{
  const o=exact(x,'obligation atom runs',path)
  return {obligation:handle(o.obligation,`${path}.obligation`),atom:handle(o.atom,`${path}.atom`),runs:handles(o.runs,`${path}.runs`)}
}
function row(x:unknown,path:string):MatrixRow{
  const o=exact(x,'obligation atom state runs',path)
  return {
    obligation:handle(o.obligation,`${path}.obligation`),
    atom:handle(o.atom,`${path}.atom`),
    state:choice(o.state,ATOM_STATES,`${path}.state`),
    runs:handles(o.runs,`${path}.runs`),
  }
}
function gap(x:unknown,path:string):Gap{
  const o=only(x,['code','detail','about'],path)
  refuse(typeof o.detail==='string'&&o.detail!=='',`${path}.detail`)
  const found:Gap={code:choice(o.code,GAP_CODES,`${path}.code`),detail:o.detail as string}
  if(o.about!==undefined)found.about=found.code==='SOURCE_UNCONFIRMED'||found.code==='SOURCE_MISMATCH'?text(o.about,200,`${path}.about`):handle(o.about,`${path}.about`)
  return found
}

// A verdict as this module concluded it. Its digest must still say so.
export function parseVerdict(x:unknown):Verdict{
  const FIELDS=['outcome','candidate','matrix','blocking','failures','conflicts','request','aside','counterexamples','digest']
  // The producer accepts up to 256 obligations of 64 atoms each.
  refuseVerdicts(x,'verdict',{count:0,limit:1048576})
  const o=only(x,FIELDS,'verdict')
  for(const field of FIELDS)refuse(Object.hasOwn(o,field),'verdict')
  const blocking=exact(o.blocking,'states gaps','verdict.blocking')
  const request=exact(o.request,'selected omitted claims','verdict.request')
  const aside=exact(o.aside,'binding selfReported stale unknown outside unrequired','verdict.aside')
  const core={
    outcome:choice(o.outcome,VERDICTS,'verdict.outcome') as Outcome,
    candidate:parseCandidate(o.candidate,'verdict.candidate'),
    matrix:list(o.matrix,256*64,'verdict.matrix').map((item,at)=>row(item,`verdict.matrix[${at}]`)),
    blocking:{
      states:list(blocking.states,ATOM_STATES.length,'verdict.blocking.states')
        .map((state,at)=>choice(state,ATOM_STATES,`verdict.blocking.states[${at}]`)) as AtomState[],
      gaps:list(blocking.gaps,1024,'verdict.blocking.gaps').map((item,at)=>gap(item,`verdict.blocking.gaps[${at}]`)),
    },
    failures:list(o.failures,256*64,'verdict.failures').map((item,at)=>where(item,`verdict.failures[${at}]`)),
    conflicts:list(o.conflicts,256*64,'verdict.conflicts').map((item,at)=>where(item,`verdict.conflicts[${at}]`)),
  }
  refuse(typeof o.digest==='string'&&HEX64.test(o.digest),'verdict.digest')
  refuse(typeof aside.binding==='string'&&HEX64.test(aside.binding)&&o.digest===digest({...core,binding:aside.binding}),'verdict.digest')
  return {
    ...core,
    request:{
      selected:handles(request.selected,'verdict.request.selected'),
      omitted:handles(request.omitted,'verdict.request.omitted'),
      claims:natural(request.claims,'verdict.request.claims'),
    },
    aside:{
      binding:aside.binding as string,
      selfReported:handles(aside.selfReported,'verdict.aside.selfReported'),
      stale:handles(aside.stale,'verdict.aside.stale'),
      unknown:handles(aside.unknown,'verdict.aside.unknown'),
      outside:handles(aside.outside,'verdict.aside.outside'),
      unrequired:handles(aside.unrequired,'verdict.aside.unrequired'),
    },
    counterexamples:list(o.counterexamples,2000,'verdict.counterexamples')
      .map((item,at)=>parseLimit(item,`verdict.counterexamples[${at}]`)),
    digest:o.digest as string,
  }
}

function parseFix(x:unknown):Fix{
  refuseVerdicts(x,'fix')
  const o=only(x,['candidate','affects'],'fix')
  const found:Fix={candidate:parseCandidate(o.candidate,'fix.candidate')}
  if(o.affects!==undefined){
    found.affects=list(o.affects,256,'fix.affects').map((id,at)=>handle(id,`fix.affects[${at}]`))
    unique(found.affects,'fix.affects')
  }
  return found
}

export function planRecheck(verdict:unknown,fix:unknown):Result<Recheck>{
  return attempt(()=>{
    const before=parseVerdict(verdict),change=parseFix(fix)
    return plan(before,change)
  })
}

function plan(before:Verdict,change:Fix):Recheck{
  const {candidate}=change
  const moved=candidate.repoId!==before.candidate.repoId||candidate.commit!==before.candidate.commit
    ||candidate.tree!==before.candidate.tree
  const judged=[...new Set(before.matrix.map(row=>row.obligation))]
  change.affects?.forEach((id,at)=>refuse(judged.includes(id),`fix.affects[${at}]`))
  const touched=(obligation:string):boolean=>change.affects===undefined||change.affects.includes(obligation)
  // A new candidate is verified all over again. The same candidate: only what was not passed.
  const items:Recheck['items']=before.matrix
    .filter(row=>moved||row.state!=='PASS')
    .map(row=>({obligation:row.obligation,atom:row.atom,before:row.state,because:!moved||row.state!=='PASS'?'NOT_PASSED'
      :touched(row.obligation)?'AFFECTED':'APPLICABILITY'}))
  const has=(state:AtomState):boolean=>before.matrix.some(row=>row.state===state)
  const first:Recheck['first']=has('NO_TESTS')?'DISCOVERY'
    :before.blocking.gaps.length>0||has('CONFLICT')||has('STALE')||has('UNKNOWN')?'EVIDENCE'
    :has('NOT_RUN')||has('MISSING')?'ENVIRONMENT'
    :has('FAIL')?'CANDIDATE':null
  return {
    of:{digest:before.digest,outcome:before.outcome,candidate:before.candidate},
    candidate,
    moved,
    items,
    gaps:before.blocking.gaps.map(gap=>({...gap})),
    previous:{outcome:before.outcome,matrix:before.matrix.map(row=>({...row,runs:[...row.runs]}))},
    first,
  }
}

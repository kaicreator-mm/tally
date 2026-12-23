// Host owns subject and target access. Only an authenticated route may call these functions.
import {randomUUID,createHash} from 'node:crypto'
import {migration} from '../storage/migrations.ts'
import type {Store} from '../storage/store.ts'
import {parseTarget,targetKey,parseMessage,parseComplete,checkWindow,parseSummary,
  parsePatch,parseRunRequest,canonicalJson} from '../../../../packages/tally-contracts/src/teams/index.ts'
import type {Target,FormPatch,Message,Summary,RunRequest} from '../../../../packages/tally-contracts/src/teams/index.ts'

export const CONVERSATIONS=[migration('chat/1',tx=>{
  for(const sql of [
    'CREATE TABLE chat_thread(id TEXT PRIMARY KEY,actor TEXT NOT NULL,target_key TEXT NOT NULL,target TEXT NOT NULL,revision INTEGER NOT NULL,last INTEGER NOT NULL,checkpoint INTEGER NOT NULL,round INTEGER NOT NULL,updated INTEGER NOT NULL,UNIQUE(actor,target_key))',
    'CREATE INDEX chat_recent ON chat_thread(actor,updated DESC,id DESC)',
    'CREATE TABLE chat_message(thread TEXT NOT NULL,seq INTEGER NOT NULL,client TEXT NOT NULL,body TEXT NOT NULL,PRIMARY KEY(thread,seq),UNIQUE(thread,client))',
    'CREATE TABLE chat_checkpoint(thread TEXT NOT NULL,round INTEGER NOT NULL,boundary INTEGER NOT NULL,actor TEXT NOT NULL,command TEXT NOT NULL,fingerprint TEXT NOT NULL,receipt TEXT NOT NULL,PRIMARY KEY(thread,round),UNIQUE(thread,boundary),UNIQUE(actor,command))',
    'CREATE TABLE chat_outbox(request TEXT PRIMARY KEY,thread TEXT NOT NULL,round INTEGER NOT NULL,body TEXT NOT NULL,UNIQUE(thread,round))'
  ])tx.run(sql,[])
})]
type Policy={revision:number,allowedFields:readonly string[],deleted:boolean,blocked:boolean,frozen:boolean,graphExists:boolean,notesOnly?:boolean}
type Ports={access:(actor:string,target:Target)=>Policy|null,now:()=>number}
type Row={id:string,target:string,revision:number,last:number,checkpoint:number,round:number,updated:number}
type Thread=Omit<Row,'target'>&{target:Target}
type Proposal={text?:string,intervalDigest?:string,patch?:unknown}
type Entry={seq:number,message:Message}
type List={projectId?:string,versionId?:string,taskId?:string,phase?:string,since?:number,until?:number,limit?:number,after?:{updated:number,id:string}}
export type Checkpoint={executionText?:string,summary:Summary,form:FormPatch,intervalDigest:string,targetRevision:number,
  state:'NOT_EXECUTED'|'WAITING'|'REQUESTED',reason:'DELETED'|'NOTES_ONLY'|'APPROVAL'|'DEPENDENCY'|null,request:RunRequest|null}
function get<T>(r:{ok:true,value:T}|{ok:false},code='INVALID'):T{if(!r.ok)throw Error(code);return r.value}
const hash=(v:unknown)=>createHash('sha256').update(canonicalJson(v)).digest('hex')
const hydrate=(r:Row):Thread=>({...r,target:get(parseTarget(JSON.parse(r.target)))})
const size=(n=50)=>{if(!Number.isSafeInteger(n)||n<1||n>200)throw Error('PAGE');return n}
const validate=(p:Policy,f:FormPatch)=>{
  for(const k of Object.keys(f))if(!p.allowedFields.includes(k)||['constructor','prototype','__proto__'].includes(k))throw Error('FIELD')
}
export function createConversations(db:Store,ports:Ports){
  const one=<T>(sql:string,args:(string|number)[])=>db.select<T>(sql,args,1)[0]
  const policy=(who:string,t:Target)=>{
    if(!who.trim())throw Error('DENIED')
    const p=ports.access(who,structuredClone(t))
    if(!p)throw Error('DENIED')
    return p
  }
  const write=<T>(revision:number,fn:Parameters<Store['transact']>[1]):T=>{
    const r=db.transact(revision,fn)
    if(r.kind!=='applied')throw Error(r.kind==='conflict'?'CONFLICT':'ISOLATED')
    return r.value as T
  }
  function read(who:string,id:string){
    const r=one<Row>('SELECT * FROM chat_thread WHERE id=? AND actor=?',[id,who])
    if(!r)throw Error('DENIED')
    const x=hydrate(r)
    policy(who,x.target)
    return x
  }
  function getOrCreate(who:string,input:unknown){
    const target=get(parseTarget(input)),p=policy(who,target),key=targetKey(target)
    const find=()=>one<Row>('SELECT * FROM chat_thread WHERE actor=? AND target_key=?',[who,key])
    const old=find()
    if(old)return hydrate(old)
    if(p.deleted)throw Error('DELETED')
    const id=randomUUID()
    try{
      write(db.snapshot().revision,tx=>tx.run('INSERT OR IGNORE INTO chat_thread VALUES(?,?,?,?,0,0,0,0,?)',
        [id,who,key,canonicalJson(target),ports.now()]))
    }catch(e){if(!(e instanceof Error&&e.message==='CONFLICT'&&find()))throw e}
    const row=find()
    if(!row)throw Error('CONFLICT')
    return read(who,row.id)
  }
  function append(who:string,id:string,after:number,input:unknown){
    const rev=db.snapshot().revision,x=read(who,id),m=get(parseMessage(input)),body=canonicalJson(m)
    if(m.event.kind==='form')validate(policy(who,x.target),m.event.formPatch)
    const old=one<{seq:number,body:string}>('SELECT seq,body FROM chat_message WHERE thread=? AND client=?',[id,m.clientMessageId])
    if(old){if(old.body!==body)throw Error('CONFLICT');return old.seq}
    if(after!==x.last)throw Error('CONFLICT')
    return write<number>(rev,tx=>{
      tx.run('INSERT INTO chat_message VALUES(?,?,?,?)',[id,after+1,m.clientMessageId,body])
      tx.run('UPDATE chat_thread SET last=last+1,revision=revision+1,updated=? WHERE id=?',[ports.now(),id])
      return after+1
    })
  }
  function entries(id:string,start:number,end:number,limit:number):Entry[]{
    return db.select<{seq:number,body:string}>('SELECT seq,body FROM chat_message WHERE thread=? AND seq>? AND seq<=? ORDER BY seq LIMIT ?',
      [id,start,end,limit],limit).map(r=>({seq:r.seq,message:{...get(parseMessage(JSON.parse(r.body))),schemaVersion:1 as const}}))
  }
  function messages(who:string,id:string,after=0,limit=50){
    const x=read(who,id)
    if(!Number.isSafeInteger(after)||after<0)throw Error('PAGE')
    return entries(id,after,x.last,size(limit))
  }
  // Build proposals before the transaction. The provider receives only this exact window via E04.
  function interval(who:string,id:string,input:unknown){
    const x=read(who,id),cmd=get(parseComplete(input)),p=policy(who,x.target)
    if(cmd.expectedRevision!==x.revision||cmd.targetRevision!==p.revision)throw Error('CONFLICT')
    const {fromExclusive,toInclusive}=get(checkWindow(cmd.expectedCheckpoint,cmd.throughSeq,x.checkpoint,x.last),'CONFLICT')
    const items:Entry[]=[],form:FormPatch={},notes:string[]=[]
    for(let start=fromExclusive;start<toInclusive;start+=100)items.push(...entries(id,start,toInclusive,100))
    if(items.length!==toInclusive-fromExclusive)throw Error('INCOMPLETE')
    for(const {message:{event:e}} of items){
      if(e.kind==='form'){validate(p,e.formPatch);Object.assign(form,e.formPatch)}
      else notes.push(e.text)
    }
    validate(p,cmd.formPatch)
    Object.assign(form,cmd.formPatch)
    if(Object.keys(form).length)notes.push(canonicalJson(form))
    const intervalDigest=hash({who,id,cmd,items,form})
    return {fromExclusive,toInclusive,items,form,intervalDigest,text:notes.join(' · ')}
  }
  type Propose=(window:ReturnType<typeof interval>,revision:number)=>unknown
  function complete(who:string,id:string,input:unknown,proposal:Proposal={},propose?:Propose):Checkpoint{
    const rev=db.snapshot().revision,x=read(who,id),cmd=get(parseComplete(input))
    const fingerprint=hash({id,cmd,proposal:propose?'trusted-graph-patch':proposal}),args=[who,cmd.commandId]
    type Prior={fingerprint:string,receipt:string}
    const lookup='SELECT fingerprint,receipt FROM chat_checkpoint WHERE actor=? AND command=?'
    function replay(old:Prior):Checkpoint{
      if(old.fingerprint!==fingerprint)throw Error('CONFLICT')
      return JSON.parse(old.receipt)
    }
    const old=one<Prior>(lookup,args)
    if(old)return replay(old)
    const w=interval(who,id,cmd),p=policy(who,x.target)
    if(p.revision!==cmd.targetRevision)throw Error('CONFLICT')
    if(propose){
      if(x.target.kind!=='DAG'||!p.graphExists||p.deleted)throw Error('CONFLICT')
      proposal={intervalDigest:w.intervalDigest,patch:propose(w,p.revision)}
      if(policy(who,x.target).revision!==p.revision)throw Error('CONFLICT')
    }
    if((proposal.text!==undefined||proposal.intervalDigest!==undefined)&&proposal.intervalDigest!==w.intervalDigest)throw Error('STALE_SUMMARY')
    const requestId=randomUUID(),round=x.round+1
    // The display projection can be abbreviated. Execution always uses the whole window.
    const display=w.text.length<=8000?w.text:
      w.text.slice(0,3960).replace(/[\uD800-\uDBFF]$/u,'')+' … [完整记录已保存] … '+
      w.text.slice(-3960).replace(/^[\uDC00-\uDFFF]/u,'')
    const summary=get(parseSummary({round,fromExclusive:w.fromExclusive,toInclusive:w.toInclusive,
      formDigest:hash(w.form),requestId,text:proposal.text??display}))
    const target=x.target,kind=target.kind==='TASK'?'runTask':x.round||p.graphExists?'applyPatch':'generateGraph'
    const request={schemaVersion:1,requestId,conversationId:id,round,target,kind}
    if(kind!=='applyPatch'&&proposal.patch!==undefined)throw Error('PATCH')
    const notes=p.notesOnly===true&&(target.kind==='TASK'||!p.graphExists)
    if(notes&&proposal.patch!==undefined)throw Error('PATCH')
    if(!notes&&kind==='applyPatch'&&target.kind==='DAG'){
      const patch=get(parsePatch(proposal.patch),'PATCH')
      if(patch.key.projectId!==target.projectId||patch.key.versionId!==target.versionId||patch.key.phase!==target.phase)throw Error('PATCH')
      Object.assign(request,{patch})
    }
    const record:Checkpoint={summary,...(display!==w.text||proposal.text!==undefined?{executionText:w.text}:{}),form:w.form,intervalDigest:w.intervalDigest,targetRevision:cmd.targetRevision,
      state:p.deleted||notes?'NOT_EXECUTED':p.frozen||p.blocked?'WAITING':'REQUESTED',
      reason:p.deleted?'DELETED':notes?'NOTES_ONLY':p.frozen?'APPROVAL':p.blocked?'DEPENDENCY':null,
      request:p.deleted||notes?null:get(parseRunRequest(request))}
    return write<Checkpoint>(rev,tx=>{
      const receipt=tx.get<Prior>(lookup,args)
      if(receipt)return replay(receipt)
      const updated=tx.run('UPDATE chat_thread SET checkpoint=?,round=?,revision=revision+1,updated=? WHERE id=? AND revision=? AND checkpoint=?',
        [w.toInclusive,round,ports.now(),id,cmd.expectedRevision,cmd.expectedCheckpoint])
      if(updated.changes!==1)throw Error('CONFLICT')
      const json=JSON.stringify(record)
      tx.run('INSERT INTO chat_checkpoint VALUES(?,?,?,?,?,?,?)',[id,round,w.toInclusive,who,cmd.commandId,fingerprint,json])
      if(record.request)tx.run('INSERT INTO chat_outbox VALUES(?,?,?,?)',[requestId,id,round,json])
      return record
    })
  }
  function list(who:string,q:List={}){
    const limit=size(q.limit),items:Thread[]=[]
    let updated=q.after?.updated??Number.MAX_SAFE_INTEGER,id=q.after?.id??'~'
    do{
      const rows=db.select<Row>('SELECT * FROM chat_thread WHERE actor=? AND (updated,id)<(?,?) ORDER BY updated DESC,id DESC LIMIT 100',[who,updated,id],100)
      for(const r of rows){
        updated=r.updated;id=r.id
        const x=hydrate(r),t=x.target,k=t.kind==='TASK'?t.key:t
        if(!ports.access(who,t)||q.since!==undefined&&updated<q.since||q.until!==undefined&&updated>q.until||
          q.projectId!==undefined&&k.projectId!==q.projectId||q.versionId!==undefined&&k.versionId!==q.versionId||
          q.phase!==undefined&&k.phase!==q.phase||q.taskId!==undefined&&(t.kind!=='TASK'||t.key.taskId!==q.taskId))continue
        if(items.length===limit){const last=items.at(-1)!;return {items,after:{updated:last.updated,id:last.id}}}
        items.push(x)
      }
      if(rows.length<100)return {items,after:null}
    }while(true)
  }
  function history(who:string,id:string,after=0,limit=50):Checkpoint[]{
    read(who,id)
    return db.select<{receipt:string}>('SELECT receipt FROM chat_checkpoint WHERE thread=? AND round>? ORDER BY round LIMIT ?',[id,after,size(limit)],size(limit)).map(r=>JSON.parse(r.receipt))
  }
  // Immutable outbox. H10 owns the applied request ID set. Reads do not acknowledge or execute.
  function pending(who:string,afterRow=0,limit=50){
    const result:(Checkpoint&{ordinal:number})[]=[],count=size(limit)
    for(;;){
      const batch=db.select<{ordinal:number,body:string}>('SELECT o.rowid AS ordinal,o.body FROM chat_outbox o JOIN chat_thread t ON t.id=o.thread WHERE t.actor=? AND o.rowid>? ORDER BY o.rowid LIMIT ?',[who,afterRow,100],100)
      for(const r of batch){
        afterRow=r.ordinal
        const c=JSON.parse(r.body) as Checkpoint
        if(c.request&&ports.access(who,c.request.target))result.push({...c,ordinal:r.ordinal})
        if(result.length===count)return result
      }
      if(batch.length<100)return result
    }
  }
  function completeWithPatch(who:string,id:string,cmd:unknown,propose:Propose){
    return complete(who,id,cmd,{},propose)
  }
  return {getOrCreate,read,append,messages,interval,complete,completeWithPatch,list,history,pending}
}

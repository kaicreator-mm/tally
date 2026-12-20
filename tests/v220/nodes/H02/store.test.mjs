// The business store: first creation, reopen by known identity only, and transactions under one
// revision. The negatives are the ones of the task: an old copy, a missing database, a wrong
// identity and a stale revision never rebuild the store or extend its authority.
import test from 'node:test'
import assert from 'node:assert/strict'
import {copyFileSync,mkdirSync,readdirSync,rmSync,writeFileSync} from 'node:fs'
import {join} from 'node:path'
import {CORE,PROBE,advance,atRevision,fingerprints,load,opened,paths,readEvidence,reopened,scratch} from './fixtures.mjs'

const work=tx=>{tx.run('INSERT INTO probe(note) VALUES (?)',['row'])}
const LATER={id:'probe/2',module:'probe',apply:tx=>{tx.run("ALTER TABLE probe ADD COLUMN tag TEXT NOT NULL DEFAULT ''",[])}}
// Rewrite the evidence file of a store, as a crash or a tamper would leave it.
const evidenceOf=(store,patch)=>writeFileSync(store.evidencePath,JSON.stringify({...readEvidence(store.evidencePath),...patch}))

test('the first creation makes a writable store, and only an empty place may create',async()=>{
  const space=scratch()
  try{
    const store=await opened(space.directory)
    const snapshot=store.snapshot()
    assert.deepEqual([snapshot.namespace,snapshot.status,snapshot.revision,snapshot.generation,snapshot.schema],
      ['tally','writable',0,1,['store/1','probe/1']])
    assert.match(snapshot.storeId,/^[0-9a-f]{32}$/)
    assert.deepEqual(readdirSync(space.directory).sort(),['tally.continuity.json','tally.sqlite'])
    const evidence=readEvidence(store.evidencePath)
    assert.deepEqual([evidence.schema,evidence.storeId,evidence.namespace,evidence.generation,evidence.pending],
      [1,snapshot.storeId,'tally',1,null])
    assert.deepEqual([evidence.confirmed.revision,evidence.confirmed.nonce.length],[0,32])
    // The identity in the database and the identity kept outside it agree.
    const identity=store.select('SELECT store_id, namespace, generation FROM store_identity',[],1)[0]
    assert.deepEqual([identity.store_id,identity.namespace,identity.generation],[snapshot.storeId,'tally',1])
    const {createNew}=await load()
    assert.deepEqual(createNew({directory:space.directory,namespace:'tally',migrations:CORE}),{kind:'refused',reason:'STORE_EXISTS'})
    const before=fingerprints(space.directory)
    store.close()
    assert.deepEqual(fingerprints(space.directory),before,'a refused creation writes nothing')
  }finally{space.remove()}
})

test('the revision moves one step per transaction and a normal reopen finds it where it was',async()=>{
  const space=scratch()
  try{
    const store=await opened(space.directory)
    const first=store.snapshot()
    for(let i=1;i<=7;i++)assert.equal(store.transact(store.snapshot().revision,work).snapshot.revision,i)
    store.close()
    const again=await reopened(space.directory)
    assert.equal(again.kind,'opened')
    assert.deepEqual([again.store.snapshot().storeId,again.store.snapshot().revision,again.store.snapshot().status],
      [first.storeId,7,'writable'])
    assert.equal(again.store.select('SELECT count(*) AS n FROM probe',[],1)[0].n,7)
    assert.equal(readEvidence(again.store.evidencePath).confirmed.revision,7)
    again.store.close()
  }finally{space.remove()}
})

test('two connections that both read r7: only one advances to r8, and a reopen still reads r8',async()=>{
  const space=scratch()
  try{
    await atRevision(space.directory,7)
    const a=(await reopened(space.directory)).store,b=(await reopened(space.directory)).store
    assert.deepEqual([a.snapshot().revision,b.snapshot().revision],[7,7])
    let ran=0
    const first=a.transact(7,tx=>{ran++;work(tx);return 'a'})
    const second=b.transact(7,tx=>{ran++;work(tx);return 'b'})
    assert.deepEqual([first.kind,first.value,first.snapshot.revision],['applied','a',8])
    assert.deepEqual([second.kind,second.snapshot.revision,second.value],['conflict',8,undefined])
    assert.equal(ran,1,'the losing work never ran')
    assert.equal(b.select('SELECT count(*) AS n FROM probe',[],1)[0].n,8)
    a.close();b.close()
    const after=await reopened(space.directory)
    assert.equal(after.store.snapshot().revision,8)
    after.store.close()
  }finally{space.remove()}
})

test('an old copy put in place of the current database is isolated and left exactly as it was',async()=>{
  // The evidence is kept in its own trusted place; the database directory is what gets copied.
  const space=scratch(),trusted=scratch()
  const options={evidenceDirectory:trusted.directory}
  try{
    await atRevision(space.directory,7,options)
    const keep=join(space.directory,'copy')
    mkdirSync(keep)
    for(const name of readdirSync(space.directory))if(name!=='copy')copyFileSync(join(space.directory,name),join(keep,name))
    const store=(await reopened(space.directory,options)).store
    assert.equal(store.snapshot().revision,7)
    assert.equal(store.evidencePath.startsWith(trusted.directory),true)
    advance(store,'eighth')
    store.close()
    for(const name of readdirSync(space.directory))if(name!=='copy')rmSync(join(space.directory,name))
    for(const name of readdirSync(keep))copyFileSync(join(keep,name),join(space.directory,name))
    rmSync(keep,{recursive:true})
    const before=fingerprints(space.directory),evidence=fingerprints(trusted.directory)
    const result=await reopened(space.directory,options)
    assert.equal(result.kind,'isolated')
    assert.deepEqual([result.reason,result.snapshot.revision,result.snapshot.status,result.snapshot.reason],
      ['ROLLBACK_SUSPECTED',7,'isolated','ROLLBACK_SUSPECTED'])
    assert.deepEqual(fingerprints(space.directory),before,'the isolated copy is not written')
    assert.deepEqual(fingerprints(trusted.directory),evidence,'and the evidence that disproved it is not written either')
  }finally{space.remove();trusted.remove()}
})

test('a missing database is isolated and never recreated in place of the original',async()=>{
  const space=scratch()
  try{
    await atRevision(space.directory,7)
    const {database}=paths(space.directory)
    for(const name of readdirSync(space.directory))if(name.startsWith('tally.sqlite'))rmSync(join(space.directory,name))
    const before=fingerprints(space.directory)
    assert.deepEqual(await reopened(space.directory),{kind:'isolated',reason:'DATABASE_MISSING',snapshot:null})
    assert.deepEqual(fingerprints(space.directory),before)
    // The evidence of the original is still there: that place is not empty and may not be rebuilt.
    const {createNew}=await load()
    assert.deepEqual(createNew({directory:space.directory,namespace:'tally',migrations:CORE}),{kind:'refused',reason:'STORE_EXISTS'})
    assert.deepEqual(fingerprints(space.directory),before)
  }finally{space.remove()}
})

test('evidence that is missing or damaged isolates the database without rewriting anything',async()=>{
  for(const [damage,reason] of [[file=>rmSync(file),'EVIDENCE_MISSING'],[file=>writeFileSync(file,'{"schema":1,'),'EVIDENCE_DAMAGED']]) {
    const space=scratch()
    try{
      await atRevision(space.directory,7)
      damage(paths(space.directory).evidence)
      const before=fingerprints(space.directory)
      const result=await reopened(space.directory)
      assert.deepEqual([result.kind,result.reason,result.snapshot.revision,result.snapshot.status],['isolated',reason,7,'isolated'])
      assert.deepEqual(fingerprints(space.directory),before)
    }finally{space.remove()}
  }
})

test('evidence of another store, namespace or generation does not vouch for this database',async()=>{
  const space=scratch()
  try{
    await atRevision(space.directory,7)
    const other=join(space.directory,'other')
    mkdirSync(other)
    const foreign=await opened(other)
    const foreignEvidence=readEvidence(foreign.evidencePath)
    foreign.close()
    rmSync(other,{recursive:true})
    const {evidence}=paths(space.directory)
    const own=readEvidence(evidence)
    for(const patch of [foreignEvidence,{...own,namespace:'elsewhere'},{...own,generation:2},{...own,storeId:'0'.repeat(32)}]) {
      writeFileSync(evidence,JSON.stringify(patch))
      const before=fingerprints(space.directory)
      const result=await reopened(space.directory)
      assert.deepEqual([result.kind,result.reason,result.snapshot.revision],['isolated','IDENTITY_MISMATCH',7])
      assert.deepEqual(fingerprints(space.directory),before)
    }
  }finally{space.remove()}
})

test('a commit that landed before its evidence was confirmed is recognised by its nonce and confirmed',async()=>{
  const space=scratch()
  try{
    const store=await opened(space.directory)
    const initial=readEvidence(store.evidencePath).confirmed
    advance(store)
    const landed=readEvidence(store.evidencePath).confirmed
    store.close()
    // The crash between commit and confirm: the evidence names the old revision and the pending one.
    const base=readEvidence(store.evidencePath)
    writeFileSync(store.evidencePath,JSON.stringify({...base,confirmed:initial,pending:landed}))
    const result=await reopened(space.directory)
    assert.equal(result.kind,'opened')
    assert.equal(result.store.snapshot().revision,1)
    const evidence=readEvidence(result.store.evidencePath)
    assert.deepEqual([evidence.confirmed,evidence.pending],[landed,null])
    result.store.close()
  }finally{space.remove()}
})

test('a pending step that never committed is dropped and the store opens where it is',async()=>{
  const space=scratch()
  try{
    const store=await opened(space.directory)
    advance(store)
    store.close()
    evidenceOf(store,{pending:{revision:2,nonce:'f'.repeat(32)}})
    const result=await reopened(space.directory)
    assert.equal(result.kind,'opened')
    assert.equal(result.store.snapshot().revision,1)
    assert.equal(readEvidence(result.store.evidencePath).pending,null)
    result.store.close()
  }finally{space.remove()}
})

test('a database between its confirmed and its pending revision, or under a nonce nobody announced, is unproven',async()=>{
  const space=scratch()
  try{
    const store=await opened(space.directory)
    const initial=readEvidence(store.evidencePath).confirmed
    advance(store)
    store.close()
    for(const patch of [
      {confirmed:initial,pending:{revision:1,nonce:'0'.repeat(32)}},
      {confirmed:initial,pending:{revision:2,nonce:'f'.repeat(32)}},
    ]) {
      evidenceOf(store,patch)
      const result=await reopened(space.directory)
      assert.deepEqual([result.kind,result.reason,result.snapshot.revision],['isolated','CONTINUITY_UNPROVEN',1],JSON.stringify(patch))
    }
  }finally{space.remove()}
})

test('work that throws is rolled back with its revision and leaves no pending step behind',async()=>{
  const space=scratch()
  try{
    const store=await opened(space.directory)
    advance(store)
    const before=readEvidence(store.evidencePath)
    assert.throws(()=>store.transact(1,tx=>{work(tx);throw new Error('business failure')}),/business failure/)
    assert.equal(store.snapshot().revision,1)
    assert.equal(store.select('SELECT count(*) AS n FROM probe',[],1)[0].n,1)
    assert.deepEqual(readEvidence(store.evidencePath),before)
  }finally{space.remove()}
})

test('asynchronous work is refused before any transaction opens: a business transaction never waits on a call',async()=>{
  const space=scratch()
  try{
    const store=await opened(space.directory)
    const before=readEvidence(store.evidencePath)
    assert.deepEqual(store.transact(0,async tx=>{work(tx)}),{kind:'refused',reason:'ASYNC_WORK'})
    assert.deepEqual(store.transact(0,tx=>Promise.resolve(work(tx))),{kind:'refused',reason:'ASYNC_WORK'})
    assert.equal(store.snapshot().revision,0)
    assert.deepEqual(readEvidence(store.evidencePath),before)
  }finally{space.remove()}
})

test('a stale expected revision is a conflict that runs no work and returns the current revision',async()=>{
  const space=scratch()
  try{
    const store=await opened(space.directory)
    advance(store)
    let ran=false
    const outcome=store.transact(0,tx=>{ran=true;work(tx)})
    assert.deepEqual([outcome.kind,outcome.snapshot.revision,ran],['conflict',1,false])
    assert.equal(store.select('SELECT count(*) AS n FROM probe',[],1)[0].n,1)
  }finally{space.remove()}
})

test('evidence replaced under an open store isolates it at its next step, whichever way it moved',async()=>{
  const space=scratch()
  try{
    const store=await opened(space.directory)
    advance(store)
    const own=readEvidence(store.evidencePath)
    const ahead={...own,confirmed:{revision:own.confirmed.revision+1,nonce:'a'.repeat(32)},pending:null}
    const behind={...own,confirmed:{revision:own.confirmed.revision-1,nonce:'0'.repeat(32)},pending:null}
    for(const patch of [ahead,behind]) {
      const other=(await reopened(space.directory)).store
      writeFileSync(store.evidencePath,JSON.stringify(patch))
      const before=fingerprints(space.directory)
      assert.deepEqual(other.transact(other.snapshot().revision,work),{kind:'refused',reason:'ISOLATED'})
      assert.deepEqual(other.transact(own.confirmed.revision,work),{kind:'refused',reason:'CLOSED'})
      assert.deepEqual(fingerprints(space.directory),before,'the isolated connection writes nothing')
      writeFileSync(store.evidencePath,JSON.stringify(own))
    }
    assert.equal(store.transact(1,work).kind,'applied','the connection that saw nothing wrong goes on')
  }finally{space.remove()}
})

test('a registered migration missing from the database is applied on reopen as one transaction',async()=>{
  const space=scratch()
  try{
    const store=await opened(space.directory)
    store.close()
    const result=await reopened(space.directory,{migrations:[PROBE,LATER]})
    assert.equal(result.kind,'opened')
    assert.deepEqual([result.store.snapshot().revision,result.store.snapshot().schema,result.store.snapshot().status],
      [1,['store/1','probe/1','probe/2'],'writable'])
    result.store.transact(1,tx=>{tx.run('INSERT INTO probe(note,tag) VALUES (?,?)',['row','tagged'])})
    assert.equal(result.store.select('SELECT tag FROM probe',[],10)[0].tag,'tagged')
    result.store.close()
    const again=await reopened(space.directory,{migrations:[PROBE,LATER]})
    assert.deepEqual([again.store.snapshot().revision,again.store.snapshot().schema],[2,['store/1','probe/1','probe/2']])
    again.store.close()
  }finally{space.remove()}
})

test('an applied migration that is not registered, or registered in another order, keeps the store isolated',async()=>{
  const cases=[
    {applied:[PROBE],registered:[]},
    {applied:[PROBE,LATER],registered:[PROBE]},
    {applied:[PROBE,LATER],registered:[LATER,PROBE]},
  ]
  for(const {applied,registered} of cases) {
    const space=scratch()
    try{
      const store=await opened(space.directory,{migrations:applied})
      store.close()
      const before=fingerprints(space.directory)
      const result=await reopened(space.directory,{migrations:registered})
      assert.deepEqual([result.kind,result.reason,result.snapshot.status],['isolated','UNREGISTERED_MIGRATION','isolated'],
        JSON.stringify(registered.map(item=>item.id)))
      assert.deepEqual(fingerprints(space.directory),before)
    }finally{space.remove()}
  }
})

test('reads are bounded: more rows than the limit are refused and a partial page is never returned',async()=>{
  const space=scratch()
  try{
    const store=await opened(space.directory)
    store.transact(0,tx=>{for(let i=0;i<3;i++)tx.run('INSERT INTO probe(note) VALUES (?)',[String(i)])})
    assert.equal(store.select('SELECT id FROM probe ORDER BY id',[],3).length,3)
    assert.throws(()=>store.select('SELECT id FROM probe ORDER BY id',[],2))
  }finally{space.remove()}
})

test('a closed store refuses transactions and reads',async()=>{
  const space=scratch()
  try{
    const store=await opened(space.directory)
    store.close()
    assert.deepEqual(store.transact(0,work),{kind:'refused',reason:'CLOSED'})
    assert.throws(()=>store.snapshot())
    assert.throws(()=>store.select('SELECT 1 AS one',[],1))
  }finally{space.remove()}
})

test('every store of these tests is under the system temp directory, never a user data directory',async()=>{
  const space=scratch()
  try{
    const store=await opened(space.directory)
    assert.equal(store.path.startsWith(space.temp),true,store.path)
    assert.equal(store.evidencePath.startsWith(space.temp),true,store.evidencePath)
    store.close()
  }finally{space.remove()}
})

test('review: an open writer checks identity and nonce even at the same revision',async()=>{
  for(const edit of [e=>({storeId:e.storeId+'-other'}),e=>({generation:e.generation+1}),
    e=>({namespace:'other'}),e=>({confirmed:{...e.confirmed,nonce:'different'}})]){
    const space=scratch()
    try{
      const store=await opened(space.directory)
      evidenceOf(store,edit(readEvidence(store.evidencePath)))
      const before=readEvidence(store.evidencePath)
      let ran=false
      assert.deepEqual(store.transact(0,()=>{ran=true}),{kind:'refused',reason:'ISOLATED'})
      assert.equal(ran,false)
      assert.deepEqual(readEvidence(store.evidencePath),before)
    }finally{space.remove()}
  }
})

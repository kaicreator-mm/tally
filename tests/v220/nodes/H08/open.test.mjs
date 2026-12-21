// Opening a ref: the permission is read now, the scope is the run's, the media type is judged
// again, and the bytes are read back and verified against the digest before anything is shown.
// A tampered object is not opened; a vanished one is gone; what a subject may not see is not found.
import test from 'node:test'
import assert from 'node:assert/strict'
import {rmSync,writeFileSync} from 'node:fs'
import {join} from 'node:path'
import {artifact,attempt,bytesOf,a2,commit,contextEntry,digestOf,key,load,log,page,put,putContext,ref,refused,setup,withContent} from './fixtures.mjs'

const objectPath=(s,digest)=>join(s.space.directory,'objects','objects',digest.slice(0,2),digest)

test('a ref opens with its bytes verified against its digest, in the media type it declares, for the run it belongs to',async()=>{
  const s=await setup()
  try{
    await s.service.recordAttempt('id_owner',attempt())
    const archived=await put(s,artifact('report_1'),'the report')
    const opened=await s.service.openRef('id_owner','report_1')
    assert.deepEqual([opened.attemptId,opened.kind,opened.ref.refId,opened.ref.digest,opened.mediaType,opened.inline,digestOf(opened.bytes)],
      ['att_1','artifact','report_1',archived.ref.digest,'text/plain',true,archived.ref.digest])
    assert.equal(new TextDecoder().decode(opened.bytes),'the report')
    assert.equal(Object.keys(opened).sort().join(','),'attemptId,bytes,inline,kind,mediaType,ref')
    // The opening is logged by what it answered, never by what was in it.
    const event=s.records.find(record=>record.event==='ref.opened')
    assert.deepEqual([event.attemptId,event.kind,event.size],['att_1','artifact',10])
    assert.equal(JSON.stringify(s.records).includes('the report'),false)
    // A log and a diagnostic open the same way.
    await put(s,log('stdout',1,{}),'a log line')
    await put(s,artifact('diag_1',{kind:'diagnostic'}),'why it failed')
    assert.deepEqual([new TextDecoder().decode((await s.service.openRef('id_owner','log_stdout_1')).bytes),(await s.service.openRef('id_owner','diag_1')).kind],
      ['a log line','diagnostic'])
    // A package is opened for download, never inline.
    const zip=Uint8Array.from([0x50,0x4b,0x03,0x04,0x14,0,0,0,0,0])
    await s.service.appendResource('id_owner',artifact('pkg_1',{ref:ref('package','pkg_1',digestOf(zip),{mediaType:'application/zip'})}),zip)
    assert.equal((await s.service.openRef('id_owner','pkg_1')).inline,false)
  }finally{s.space.remove()}
})
test('a ref whose object no longer hashes to its digest is not opened: nothing of it is shown',async()=>{
  const s=await setup()
  try{
    await s.service.recordAttempt('id_owner',attempt())
    const {digest}= (await put(s,artifact('report_1'),'the report')).ref
    writeFileSync(objectPath(s,digest),'THE REPORT')
    const error=await refused(s.service.openRef('id_owner','report_1'),409,'REF_DAMAGED')
    assert.deepEqual([error.path,error.retryable,error.actions],['ref.digest',false,[]])
    // The row still says what was archived; only the opening refuses.
    assert.equal((await s.service.listResources('id_owner','att_1','artifacts')).data[0].ref.digest,digest)
    // Put back, it opens again: the refusal judged the object, not the record.
    writeFileSync(objectPath(s,digest),'the report')
    assert.equal(new TextDecoder().decode((await s.service.openRef('id_owner','report_1')).bytes),'the report')
  }finally{s.space.remove()}
})
test('a ref whose object is gone is gone, named so, and not shown as an empty success',async()=>{
  const s=await setup()
  try{
    await s.service.recordAttempt('id_owner',attempt())
    const {digest}=(await put(s,artifact('report_1'),'the report')).ref
    rmSync(objectPath(s,digest))
    await refused(s.service.openRef('id_owner','report_1'),410,'REF_GONE')
  }finally{s.space.remove()}
  // Gone between the size and the read: an object store that states a size and hands back nothing.
  const vanished=await setup()
  try{
    await vanished.service.recordAttempt('id_owner',attempt())
    await put(vanished,artifact('report_1'),'the report')
    const {createAttempts}=await load('attempts/index.ts')
    const blind=createAttempts({store:vanished.store,...vanished.base,projects:vanished.base.projects,
      objects:{put:async bytes=>({digest:digestOf(bytes),size:bytes.length}),stat:async()=>({size:10}),read:async()=>null}},{})
    await refused(blind.openRef('id_owner','report_1'),410,'REF_GONE')
  }finally{vanished.space.remove()}
})
test('permission is read at the opening: a reader opens, a stranger does not, access withdrawn closes the ref, access granted opens it',async()=>{
  const s=await setup()
  try{
    await s.service.recordAttempt('id_owner',attempt())
    await put(s,artifact('report_1'),'the report')
    await s.service.recordAttempt('id_owner',attempt({attemptId:'att_q',requestId:'run_q',target:{kind:'TASK',key:key('Q01',{projectId:'id_q',versionId:'id_w1'})}}))
    await put(s,artifact('report_q',{attemptId:'att_q'}),'q')
    // Alice reads P: the ref of P opens for her; the ref of Q does not exist for her.
    assert.equal((await s.service.openRef('id_alice','report_1')).ref.refId,'report_1')
    const hidden=await refused(s.service.openRef('id_alice','report_q'),404,'NOT_FOUND')
    assert.equal(JSON.stringify(hidden).includes(digestOf(bytesOf('q'))),false,'nothing of it leaks, not the digest')
    await refused(s.service.openRef('id_nobody','report_1'),404,'NOT_FOUND')
    // The owner's access to P is withdrawn: the ref he archived is not opened for him now.
    s.store.transact(s.store.snapshot().revision,tx=>tx.run("DELETE FROM grants WHERE project_id = 'id_p' AND account_id = 'id_owner'",[]))
    await refused(s.service.openRef('id_owner','report_1'),404,'NOT_FOUND')
    await refused(s.service.listResources('id_owner','att_1','artifacts'),404,'NOT_FOUND')
    // Granted again to read, it opens.
    s.store.transact(s.store.snapshot().revision,tx=>tx.run("INSERT INTO grants(project_id, account_id, access) VALUES ('id_p','id_owner','read')",[]))
    assert.equal((await s.service.openRef('id_owner','report_1')).inline,true,'reading is enough to open')
  }finally{s.space.remove()}
})
test('the media type is judged again at the opening: a row that carries a type the host would not have kept is refused',async()=>{
  const s=await setup()
  try{
    await s.service.recordAttempt('id_owner',attempt())
    const bytes=bytesOf('<script>alert(1)</script>')
    await s.objects.put(bytes)
    // A row written around the service, as a bug or a restore might leave one.
    const insert=(refId,mediaType)=>s.store.transact(s.store.snapshot().revision,tx=>tx.run('INSERT INTO attempt_resources(attempt_id, namespace, kind, ref_id, ref, extra, size, created_at)'
      +' VALUES (?,?,?,?,?,?,?,?)',['att_1','artifact:'+refId,'artifact',refId,JSON.stringify(ref('file',refId,digestOf(bytes),{mediaType})),'{}',bytes.length,'2026-12-21T10:00:00.000Z']))
    insert('evil_1','text/html')
    await refused(s.service.openRef('id_owner','evil_1'),415,'MEDIA_TYPE_REFUSED')
    // A row whose content does not match its type is refused too, even with the digest right.
    insert('lie_1','image/png')
    await refused(s.service.openRef('id_owner','lie_1'),422,'INVALID_INPUT')
    // Text with a blank byte in the middle of it is not text, at the opening as at the archiving.
    const blank=Uint8Array.from([0x41,0x00,0x42])
    await s.objects.put(blank)
    s.store.transact(s.store.snapshot().revision,tx=>tx.run('INSERT INTO attempt_resources(attempt_id, namespace, kind, ref_id, ref, extra, size, created_at)'
      +' VALUES (?,?,?,?,?,?,?,?)',['att_1','artifact:blank_1','artifact','blank_1',JSON.stringify(ref('report','blank_1',digestOf(blank),{mediaType:'text/plain'})),'{"inline":true}',blank.length,'2026-12-21T10:00:00.000Z']))
    await refused(s.service.openRef('id_owner','blank_1'),422,'INVALID_INPUT')
  }finally{s.space.remove()}
})
test('a ref too large to show is refused by name, and the limit is the one the host states',async()=>{
  const s=await setup({maxInlineBytes:8})
  try{
    await s.service.recordAttempt('id_owner',attempt())
    await put(s,artifact('report_1'),'0123456789')
    const error=await refused(s.service.openRef('id_owner','report_1'),413,'REF_TOO_LARGE')
    assert.equal(error.path,'ref.digest')
    assert.equal((await s.service.listResources('id_owner','att_1','artifacts')).data[0].size,10)
  }finally{s.space.remove()}
  const bad=await setup({maxInlineBytes:0}).then(()=>null,error=>error)
  assert.ok(bad instanceof Error,'a limit of nothing is not a limit')
})
test('a ref that names more than one resource is refused, never guessed; a commit has no ref; an unknown ref is not found',async()=>{
  const s=await setup()
  try{
    for(const run of [attempt(),a2()])await s.service.recordAttempt('id_owner',run)
    await put(s,artifact('same_1'),'one')
    await put(s,artifact('same_1',{attemptId:'att_2'}),'two')
    await refused(s.service.openRef('id_owner','same_1'),409,'REF_AMBIGUOUS')
    // Within one run, a ref is one resource in each namespace: the artifact and the context entry of the same id.
    const bytes=bytesOf('c')
    await put(s,artifact('both_1'),'c')
    await s.service.appendContext('id_owner','att_1',contextEntry(ref('report','both_1',digestOf(bytes),{label:'c'})),bytes)
    assert.deepEqual((await s.service.listResources('id_owner','att_1','context')).data.map(item=>item.entry.ref.refId),['both_1'])
    await refused(s.service.openRef('id_owner','both_1'),409,'REF_AMBIGUOUS')
    await putContext(s,'att_1',contextEntry(ref('report','ctx_1',null,{label:'c'})),'c')
    assert.equal((await s.service.openRef('id_owner','ctx_1')).kind,'context')
    await s.service.appendResource('id_owner',commit())
    await refused(s.service.openRef('id_owner','a'.repeat(40)),404,'NOT_FOUND')
    await refused(s.service.openRef('id_owner','never_seen'),404,'NOT_FOUND')
    await refused(s.service.openRef('id_owner','../etc/passwd'),422,'INVALID_INPUT')
    // The lists of the run page as everywhere: a page of one, then the rest.
    const first=await s.service.listResources('id_owner','att_1','artifacts',page({limit:1}))
    const rest=await s.service.listResources('id_owner','att_1','artifacts',page({limit:1,cursor:first.nextCursor}))
    assert.deepEqual([first.data.map(item=>item.ref.refId),rest.data.map(item=>item.ref.refId),rest.nextCursor],[['same_1'],['both_1'],undefined])
  }finally{s.space.remove()}
})
test('a link opens as its address, never as content; a file opens as its bytes and says where it was',async()=>{
  const s=await setup()
  try{
    await s.service.recordAttempt('id_owner',attempt())
    await putContext(s,'att_1',contextEntry(ref('link','ctx_link',digestOf('https://example.com/spec'),{mediaType:'text/uri-list',label:'the spec'}),{url:'https://example.com/spec'}))
    const link=await s.service.openRef('id_owner','ctx_link')
    assert.deepEqual(link,{attemptId:'att_1',kind:'context',ref:ref('link','ctx_link',digestOf('https://example.com/spec'),{mediaType:'text/uri-list',label:'the spec'}),
      entry:{schemaVersion:1,ref:ref('link','ctx_link',digestOf('https://example.com/spec'),{mediaType:'text/uri-list',label:'the spec'}),historic:false,url:'https://example.com/spec'},
      mediaType:'text/uri-list',inline:false,url:'https://example.com/spec'})
    assert.equal(Object.hasOwn(link,'bytes'),false)
    await putContext(s,'att_1',contextEntry(ref('file','ctx_file',null,{label:'spec.md'}),{path:'docs/spec.md',historic:true}),'# spec')
    const file=await s.service.openRef('id_owner','ctx_file')
    assert.deepEqual([file.kind,file.entry.historic,file.entry.path,new TextDecoder().decode(file.bytes)],['context',true,'docs/spec.md','# spec'])
  }finally{s.space.remove()}
})

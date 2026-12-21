// Appending to a run: the run is recorded first, then its logs, commits, artifacts and context go
// to their own namespaces. The same key with the same content adds nothing; the same key with
// another content is a conflict. Nothing is appended to a run that ended. A declared output must
// have been archived, in the content it declares. Content is checked against the digest and the
// media type it claims. A subject without write access to the project records nothing.
import test from 'node:test'
import assert from 'node:assert/strict'
import {writeFileSync} from 'node:fs'
import {join} from 'node:path'
import {GIF,GZIP,JPEG,PDF,PNG,TAR,WEBP,ZIP,artifact,attempt,bytesOf,a2,commit,contextEntry,digestOf,finished,key,log,put,putContext,ref,refused,setup,withContent} from './fixtures.mjs'

const of2=(item)=>({...item,attemptId:'att_2'})
const rowsOf=(s,attemptId)=>s.store.select('SELECT namespace FROM attempt_resources WHERE attempt_id = ? ORDER BY position',[attemptId],100).map(row=>row.namespace)

test('a run is recorded once, and recording the same run again changes nothing',async()=>{
  const s=await setup()
  try{
    const first=await s.service.recordAttempt('id_owner',attempt())
    assert.deepEqual([first.recorded,first.finished,first.attempt.attemptId,first.counts],[true,false,'att_1',{logs:0,commits:0,artifacts:0,diagnostics:0,context:0}])
    const again=await s.service.recordAttempt('id_owner',attempt())
    assert.equal(again.recorded,false)
    assert.deepEqual(again.counts,first.counts)
    assert.equal(s.store.select('SELECT COUNT(*) AS n FROM attempts',[],1)[0].n,1)
    // The second attempt of the same request is another run.
    const second=await s.service.recordAttempt('id_owner',a2())
    assert.deepEqual([second.recorded,second.attempt.attemptNo],[true,2])
  }finally{s.space.remove()}
})
test('a run that ends is recorded with its outputs, and every declared output must have been archived in the content it declares',async()=>{
  const s=await setup()
  try{
    await s.service.recordAttempt('id_owner',attempt())
    const [one,oneBytes]=withContent(log('stdout',1,{}),'log_1')
    const [two,twoBytes]=withContent(log('stdout',2,{}),'log_2')
    await s.service.appendResource('id_owner',one,oneBytes)
    await s.service.appendResource('id_owner',two,twoBytes)
    const unknown=await refused(s.service.recordAttempt('id_owner',finished({outputs:[one,log('stdout',3,{})]})),422,'OUTPUT_UNKNOWN')
    assert.equal(unknown.path,'outputs[1]')
    // The same slot under another content is not the archived one either.
    const changed=await refused(s.service.recordAttempt('id_owner',finished({outputs:[one,log('stdout',2,{digest:digestOf(bytesOf('another content'))})]})),422,'OUTPUT_UNKNOWN')
    assert.equal(changed.path,'outputs[1]')
    const done=await s.service.recordAttempt('id_owner',finished({outputs:[one,two]}))
    assert.deepEqual([done.recorded,done.finished,done.attempt.endedAt,done.attempt.exitCode],[false,true,'2026-12-21T10:05:00.000Z',0])
    // Ending the same run again is the same record; a run that ended is not in force again, nor ended differently.
    assert.equal((await s.service.recordAttempt('id_owner',finished({outputs:[one,two]}))).finished,true)
    await refused(s.service.recordAttempt('id_owner',attempt()),409,'ATTEMPT_FINISHED')
    await refused(s.service.recordAttempt('id_owner',finished({outputs:[one]})),409,'ATTEMPT_CONFLICT')
    assert.equal(JSON.parse(s.store.select('SELECT record FROM attempts WHERE attempt_id = ?',['att_1'],1)[0].record).exitCode,0)
    // A run stated whole for the first time cannot have outputs: nothing could have been archived under it yet.
    const first=await refused(s.service.recordAttempt('id_owner',finished({attemptId:'att_9',requestId:'run_9',outputs:[one]})),422,'OUTPUT_UNKNOWN')
    assert.equal(first.path,'outputs[0]')
    // Stated whole with no output, it is recorded as ended.
    assert.equal((await s.service.recordAttempt('id_owner',finished({attemptId:'att_9',requestId:'run_9',outputs:[]}))).finished,true)
  }finally{s.space.remove()}
})
test('a run is one identity: the same request and number is one run, and the same id is one run, whichever way they are sent',async()=>{
  const s=await setup()
  try{
    await s.service.recordAttempt('id_owner',attempt())
    // Another id for the same request and number.
    await refused(s.service.recordAttempt('id_owner',attempt({attemptId:'att_x'})),409,'ATTEMPT_CONFLICT')
    // The same id with another request, number, target, claim, start, input or workspace.
    for(const extra of [{requestId:'run_9'},{target:{kind:'TASK',key:key('A03')}},{claim:'claim_9'},{startedAt:'2026-12-21T10:01:00.000Z'},
      {inputDigest:'cd'.repeat(32)},{workspace:'ws_9'},{attemptNo:3}])
      await refused(s.service.recordAttempt('id_owner',attempt(extra)),409,'ATTEMPT_CONFLICT')
    // The same run with its end is still the run: it ends, it does not begin again.
    await s.service.recordAttempt('id_owner',finished())
    // A run on a DAG target has a project and a version and no task.
    const dag=await s.service.recordAttempt('id_owner',attempt({attemptId:'att_d',requestId:'run_d',target:{kind:'DAG',projectId:'id_p',versionId:'id_v1',phase:'implementation'}}))
    assert.deepEqual([dag.recorded,dag.attempt.target.kind],[true,'DAG'])
  }finally{s.space.remove()}
})
test('two runs each with two logs: one row per log, the same log again adds nothing, another content in the same slot is a conflict',async()=>{
  const s=await setup()
  try{
    for(const run of [attempt(),a2()])await s.service.recordAttempt('id_owner',run)
    await put(s,log('stdout',1,{attemptId:'att_1'}),'one')
    await put(s,log('stderr',1,{attemptId:'att_1'}),'two')
    const one=await put(s,of2(log('stdout',1,{})),'log_1')
    const same=await put(s,of2(log('stdout',1,{})),'log_1')
    assert.deepEqual([one.appended,same.appended,one.position,same.position],[true,false,3,3],'positions are given in the order of appending, over every run')
    const two=await put(s,of2(log('stderr',1,{})),'err_1')
    assert.equal(two.position,one.position+1)
    // The same stream and number under another content.
    const error=await refused(put(s,of2(log('stdout',1,{})),'changed'),409,'RESOURCE_CONFLICT')
    assert.equal(error.path,'ref.digest')
    // Another stream is another namespace: the same number under the same content is a log of its own.
    const other=await put(s,of2(log('stderr',2,{})),'log_1')
    assert.deepEqual([other.appended,other.stream],[true,'stderr'])
    assert.deepEqual(rowsOf(s,'att_1'),['log:stdout:1','log:stderr:1'])
    assert.deepEqual(rowsOf(s,'att_2'),['log:stdout:1','log:stderr:1','log:stderr:2'])
    assert.deepEqual((await s.service.listAttempts('id_owner',key())).data.map(item=>[item.attempt.attemptId,item.counts.logs]),
      [['att_2',3],['att_1',2]],'the runs of a task, the latest first, each with the count of its own rows')
  }finally{s.space.remove()}
})
test('commits are their own rows, never read out of logs: a run with two logs and no commit has no commit',async()=>{
  const s=await setup()
  try{
    await s.service.recordAttempt('id_owner',attempt())
    await put(s,log('stdout',1,{}),'committed '+'a'.repeat(40)+' to repo_1')
    await put(s,log('stdout',2,{}),'pushed')
    const none=await s.service.listAttempts('id_owner',key())
    assert.deepEqual([none.data[0].counts.commits,none.data[0].counts.logs],[0,2])
    const first=await s.service.appendResource('id_owner',commit())
    const again=await s.service.appendResource('id_owner',commit())
    const other=await s.service.appendResource('id_owner',commit({commit:'b'.repeat(40)}))
    const another=await s.service.appendResource('id_owner',commit({repoId:'repo_2'}))
    assert.deepEqual([first.appended,again.appended,other.appended,another.appended,first.size],[true,false,true,true,undefined])
    assert.deepEqual((await s.service.listAttempts('id_owner',key())).data[0].counts.commits,3)
    // A commit is read back as it was recorded: no ref, no digest, no object.
    const commits=await s.service.listResources('id_owner','att_1','commits')
    assert.deepEqual(commits.data.map(item=>[item.repoId,item.commit]),[['repo_1','a'.repeat(40)],['repo_1','b'.repeat(40)],['repo_2','a'.repeat(40)]])
    assert.equal(JSON.stringify(commits.data).includes('digest'),false)
    // A commit id is a full object id.
    await refused(s.service.appendResource('id_owner',commit({commit:'abc'})),422,'INVALID_INPUT')
    // A run ends with the commits it archived, not with one it did not.
    await refused(s.service.recordAttempt('id_owner',finished({outputs:[commit({commit:'e'.repeat(40)})]})),422,'OUTPUT_UNKNOWN')
    assert.equal((await s.service.recordAttempt('id_owner',finished({outputs:[commit(),commit({commit:'b'.repeat(40)}),commit({repoId:'repo_2'})]}))).finished,true)
  }finally{s.space.remove()}
})
test('artifacts are deduplicated by their ref; another content under the same ref is a conflict; a failed run may keep diagnostics and no commit',async()=>{
  const s=await setup()
  try{
    await s.service.recordAttempt('id_owner',attempt())
    const report=await put(s,artifact('report_1'),'the report')
    const again=await put(s,artifact('report_1'),'the report')
    assert.deepEqual([report.appended,again.appended,report.position,again.position,report.kind],[true,false,1,1,'artifact'])
    const changed=await refused(put(s,artifact('report_1'),'replaced'),409,'RESOURCE_CONFLICT')
    assert.equal(changed.path,'ref.digest')
    const diff=await put(s,artifact('diff_1',{ref:ref('file','diff_1',null,{mediaType:'text/x-diff',label:'the change'})}),'--- a\n+++ b\n')
    assert.deepEqual([diff.kind,diff.ref.kind,diff.ref.mediaType,diff.inline],['artifact','file','text/x-diff',true])
    const packed=await s.service.appendResource('id_owner',artifact('pkg_1',{ref:ref('package','pkg_1',digestOf(ZIP),{mediaType:'application/zip'})}),ZIP)
    assert.deepEqual([packed.ref.kind,packed.inline],['package',false],'a package is downloaded, never shown inline')
    const diagnosis=await put(s,artifact('diag_1',{kind:'diagnostic'}),'exit 3: tests failed')
    assert.deepEqual([diagnosis.kind,diagnosis.inline],['diagnostic',true])
    // The run failed: it ends with the diagnostic it archived, and no commit.
    const failed=await s.service.recordAttempt('id_owner',finished({exitCode:3,outputs:[{schemaVersion:1,attemptId:'att_1',kind:'diagnostic',ref:diagnosis.ref}]}))
    assert.deepEqual([failed.finished,failed.attempt.exitCode,failed.counts],[true,3,{logs:0,commits:0,artifacts:3,diagnostics:1,context:0}])
  }finally{s.space.remove()}
})
test('content is judged against the digest it declares: bytes that are not the digest are refused, a digest without an object is refused, an object put before is enough',async()=>{
  const s=await setup()
  try{
    await s.service.recordAttempt('id_owner',attempt())
    const stated=await refused(s.service.appendResource('id_owner',artifact('report_1',{digest:digestOf(bytesOf('something else'))}),bytesOf('the report')),422,'INVALID_INPUT')
    assert.equal(stated.path,'ref.digest')
    const missing=await refused(s.service.appendResource('id_owner',artifact('report_2')),409,'OBJECT_MISSING')
    assert.equal(missing.path,'ref.digest')
    // The executor put the object first and states its digest.
    const bytes=bytesOf('put before')
    const put0=await s.objects.put(bytes)
    const byDigest=await s.service.appendResource('id_owner',artifact('report_2',{digest:put0.digest}))
    assert.deepEqual([byDigest.appended,byDigest.size,byDigest.ref.digest],[true,bytes.length,put0.digest])
    // An object that no longer hashes to its name is not archived.
    writeFileSync(join(s.space.directory,'objects','objects',put0.digest.slice(0,2),put0.digest),'rotted!!!')
    await refused(s.service.appendResource('id_owner',artifact('report_3',{digest:put0.digest})),409,'OBJECT_DAMAGED')
    assert.equal(rowsOf(s,'att_1').length,1)
  }finally{s.space.remove()}
})
test('nothing is appended to a run that ended',async()=>{
  const s=await setup()
  try{
    await s.service.recordAttempt('id_owner',finished())
    const [item,bytes]=withContent(log('stdout',1,{}),'x')
    for(const resource of [item,commit(),withContent(artifact('report_1'),'x')[0],withContent(artifact('diag_1',{kind:'diagnostic'}),'x')[0]])
      await refused(s.service.appendResource('id_owner',resource,bytes),409,'ATTEMPT_FINISHED')
    await refused(putContext(s,'att_1',contextEntry(ref('link','link_1',null,{mediaType:'text/uri-list'}),{url:'https://example.com/a'})),409,'ATTEMPT_FINISHED')
    assert.deepEqual(rowsOf(s,'att_1'),[])
  }finally{s.space.remove()}
})
test('content is judged by the media type it claims: what a browser would run is refused, what does not match the type is refused',async()=>{
  const s=await setup()
  try{
    await s.service.recordAttempt('id_owner',attempt())
    for(const mediaType of ['text/html','image/svg+xml','application/javascript','text/javascript','application/xhtml+xml','application/wasm','text/xml','model/vnd.parallax.wafer'])
      await refused(put(s,artifact('bad_1',{ref:ref('file','bad_1',null,{mediaType})}),'<script/>'),415,'MEDIA_TYPE_REFUSED')
    await refused(put(s,artifact('notpng',{ref:ref('file','notpng',null,{mediaType:'image/png'})}),'not a png'),422,'INVALID_INPUT')
    await refused(put(s,artifact('notpdf',{ref:ref('report','notpdf',null,{mediaType:'application/pdf'})}),'not a pdf'),422,'INVALID_INPUT')
    await refused(s.service.appendResource('id_owner',withContent(log('stdout',1,{}),'')[0],Uint8Array.from([0xff,0xfe])),422,'INVALID_INPUT')
    // A character cut off at the end is not text either.
    const cut=Uint8Array.from([0x41,0xc3])
    await refused(s.service.appendResource('id_owner',log('stdout',3,{ref:ref('text','t3',digestOf(cut),{label:'x'})}),cut),422,'INVALID_INPUT')
    await refused(put(s,log('stdout',1,{ref:ref('text','t1',null,{mediaType:'application/json'})}),'{not json'),422,'INVALID_INPUT')
    for(const [mediaType,bytes] of [['image/png',PNG],['image/jpeg',JPEG],['application/pdf',PDF],['application/zip',ZIP],['image/gif',GIF],['image/webp',WEBP],
      ['application/gzip',GZIP],['application/x-tar',TAR]]){
      const appended=await s.service.appendResource('id_owner',artifact('ok_'+mediaType.split('/')[1],{ref:ref('file','ok_'+mediaType.split('/')[1],digestOf(bytes),{mediaType})}),bytes)
      // Images and a PDF are shown inline; an archive is only downloaded.
      assert.deepEqual([appended.appended,appended.inline],[true,['image/','application/pdf'].some(prefix=>mediaType.startsWith(prefix))],mediaType)
      // The same type over bytes that are not what it says is refused.
      const [lie,lieBytes]=withContent(artifact('lie_'+mediaType.split('/')[1],{ref:ref('file','lie_'+mediaType.split('/')[1],null,{mediaType})}),'not what it says')
      await refused(s.service.appendResource('id_owner',lie,lieBytes),422,'INVALID_INPUT')
    }
    // Text that is not text: a blank byte in the middle of otherwise valid UTF-8.
    const blank=Uint8Array.from([0x41,0x00,0x42])
    await refused(s.service.appendResource('id_owner',log('stdout',2,{ref:ref('text','t2',digestOf(blank),{label:'x'})}),blank),422,'INVALID_INPUT')
    // Nothing is asked of the object store for a type that is not kept.
    assert.equal(await s.objects.stat(digestOf(bytesOf('<script/>'))),null)
    assert.equal((await put(s,log('stdout',9,{}),'plain text')).ref.mediaType,'text/plain')
  }finally{s.space.remove()}
})
test('only a writer of the project records a run or appends to it; a stranger sees nothing',async()=>{
  const s=await setup()
  try{
    await refused(s.service.recordAttempt('id_nobody',attempt()),404,'NOT_FOUND')
    await refused(s.service.recordAttempt('id_alice',attempt()),403,'FORBIDDEN')
    await s.service.recordAttempt('id_owner',attempt())
    await refused(put(s,log('stdout',1,{attemptId:'att_none'}),'x'),404,'NOT_FOUND')
    await refused(put(s,log('stdout',1,{}),'x','id_alice'),403,'FORBIDDEN')
    await refused(put(s,log('stdout',1,{}),'x','id_nobody'),404,'NOT_FOUND')
    // A run of Q: the owner records it; a reader of P alone cannot reach it.
    const q=await s.service.recordAttempt('id_owner',attempt({attemptId:'att_q',requestId:'run_q',target:{kind:'TASK',key:key('Q01',{projectId:'id_q',versionId:'id_w1'})}}))
    assert.equal(q.recorded,true)
    await refused(put(s,log('stdout',1,{attemptId:'att_q'}),'x','id_alice'),404,'NOT_FOUND')
    await refused(s.service.listAttempts('id_alice',key('Q01',{projectId:'id_q',versionId:'id_w1'})),404,'NOT_FOUND')
    // The version must be the project's, and the project one the subject sees.
    await refused(s.service.recordAttempt('id_owner',attempt({attemptId:'att_v',requestId:'run_v',target:{kind:'TASK',key:key('A02',{versionId:'id_v9'})}})),422,'TARGET_MISMATCH')
    await refused(s.service.recordAttempt('id_owner',attempt({attemptId:'att_x',requestId:'run_x',target:{kind:'TASK',key:key('A02',{projectId:'id_nowhere',versionId:'id_x1'})}})),404,'NOT_FOUND')
    // Input that is not a run, or not a resource, is invalid where it is wrong.
    await refused(s.service.recordAttempt('id_owner',{...attempt(),exitCode:0}),422,'INVALID_INPUT')
    await refused(put(s,log('stdout',1,{seq:-1}),'x'),422,'INVALID_INPUT')
  }finally{s.space.remove()}
})
test('the context of a run is text, files, links and knowledge provenance; a link is https only and needs no object; history says so',async()=>{
  const s=await setup()
  try{
    await s.service.recordAttempt('id_owner',attempt())
    const text=await putContext(s,'att_1',contextEntry(ref('text','ctx_text',null,{label:'the request'})),'make it fast')
    const file=await putContext(s,'att_1',contextEntry(ref('file','ctx_file',null,{label:'spec.md'}),{path:'docs/spec.md'}),'# spec')
    const link=await putContext(s,'att_1',contextEntry(ref('link','ctx_link',digestOf('https://example.com/spec'),{mediaType:'text/uri-list'}),
      {url:'https://example.com/spec',historic:true}))
    const source=await putContext(s,'att_1',contextEntry(ref('source','ctx_src',null,{origin:'knowledge-K01'}),{locator:'K01/reverse/testing/jest'}),'Jest is a test runner.')
    assert.deepEqual([text.kind,file.entry.path,link.entry.url,link.entry.historic,link.size,source.entry.locator,source.size],
      ['context','docs/spec.md','https://example.com/spec',true,null,'K01/reverse/testing/jest',22])
    // The same entry again adds nothing; another content under the same ref, or another link, is a conflict.
    assert.equal((await putContext(s,'att_1',contextEntry(ref('link','ctx_link',digestOf('https://example.com/spec'),{mediaType:'text/uri-list'}),
      {url:'https://example.com/spec',historic:true}))).appended,false)
    const changed=await refused(putContext(s,'att_1',contextEntry(ref('text','ctx_text',null,{label:'the request'})),'other'),409,'RESOURCE_CONFLICT')
    assert.equal(changed.path,'ref.digest')
    const relinked=await refused(putContext(s,'att_1',contextEntry(ref('link','ctx_link',digestOf('https://example.com/spec'),{mediaType:'text/uri-list'}),
      {url:'https://example.org/elsewhere',historic:true})),409,'RESOURCE_CONFLICT')
    assert.equal(relinked.path,'url')
    // Only an approved protocol, and a file says where it is.
    for(const url of ['javascript:alert(1)','http://example.com/a','data:text/html,x','file:///etc/passwd','ftp://example.com/a'])
      await refused(putContext(s,'att_1',contextEntry(ref('link','ctx_bad',null,{mediaType:'text/uri-list'}),{url})),422,'INVALID_INPUT')
    await refused(putContext(s,'att_1',contextEntry(ref('file','ctx_file2',null,{label:'x'})),'x'),422,'INVALID_INPUT')
    await refused(putContext(s,'att_1',contextEntry(ref('file','ctx_file2',null,{label:'x'}),{path:'../escape.md'}),'x'),422,'INVALID_INPUT')
    assert.deepEqual((await s.service.listAttempts('id_owner',key())).data[0].counts.context,4)
  }finally{s.space.remove()}
})
test('the namespaces are apart: one ref as an artifact and as context is two rows, and the log carries no content',async()=>{
  const s=await setup()
  try{
    await s.service.recordAttempt('id_owner',attempt())
    const bytes=bytesOf('the report')
    await s.service.appendResource('id_owner',artifact('same_1',{digest:digestOf(bytes)}),bytes)
    await s.service.appendContext('id_owner','att_1',contextEntry(ref('report','same_1',digestOf(bytes),{label:'as context'})),bytes)
    assert.deepEqual(rowsOf(s,'att_1'),['artifact:same_1','context:same_1'])
    assert.deepEqual((await s.service.listAttempts('id_owner',key())).data[0].counts,{logs:0,commits:0,artifacts:1,diagnostics:0,context:1})
    // The log of the host says what happened, never what was in it.
    assert.equal(JSON.stringify(s.records).includes('the report'),false)
    assert.ok(s.records.some(record=>record.event==='attempt.recorded'))
    const appended=s.records.find(record=>record.event==='resource.appended')
    assert.deepEqual([appended.kind,appended.size,appended.attemptId],['artifact',10,'att_1'])
    assert.ok(s.records.every(record=>record.event==='resource.appended'||record.event==='attempt.recorded'))
  }finally{s.space.remove()}
})

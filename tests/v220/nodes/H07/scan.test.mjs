// The scan over the real store and the host's own catalog: tasks across two projects and two
// versions page in a stable order; a cursor belongs to the query and the authorization it was
// issued under; what the subject may not see is not a row and an invisible target is not found; a
// source that cannot be read is named; the answer is a Read the contract accepts.
import test from 'node:test'
import assert from 'node:assert/strict'
import {D0,D1,ZONE,ask,attempt,finished,key,load,request,setup,tuples} from './fixtures.mjs'

const {parseRead}=await import('../../../../packages/tally-contracts/src/index.ts')
const refused=async(promise,status,code)=>{
  try{await promise}catch(error){assert.deepEqual([error.status,error.code],[status,code],error.stack);return error}
  assert.fail('refused was expected: '+code)
}
const at=(minutes)=>new Date(Date.parse(D0)+minutes*60000).toISOString()
const rowKeyOf=row=>[row.key.projectId,row.key.versionId,row.key.phase,row.key.taskId].join('/')
// Twelve tasks over two projects and two versions: distinct times, two of them equal.
const K1=key('A01'),K2=key('A02'),K3=key('B01',{versionId:'id_v2'}),K4=key('C01',{projectId:'id_q',versionId:'id_w1'})
const MANY=[finished(K1,{attemptId:'m01',startedAt:at(1),endedAt:at(1)}),finished(K2,{attemptId:'m02',startedAt:at(2),endedAt:at(2)}),
  finished(K3,{attemptId:'m03',startedAt:at(3),endedAt:at(3)}),finished(K4,{attemptId:'m04',startedAt:at(4),endedAt:at(4)}),
  finished(key('A03'),{attemptId:'m05',startedAt:at(5),endedAt:at(5)}),attempt(key('A04'),{attemptId:'m06',startedAt:at(6)}),
  finished(key('B02',{versionId:'id_v2'}),{attemptId:'m07',startedAt:at(7),endedAt:at(7),exitCode:2}),
  finished(key('C02',{projectId:'id_q',versionId:'id_w1'}),{attemptId:'m08',startedAt:at(7),endedAt:at(7)}),
  finished(key('A05'),{attemptId:'m09',startedAt:at(7),endedAt:at(7)}),finished(key('A06'),{attemptId:'m10',startedAt:at(10),endedAt:at(10)}),
  attempt(key('A07'),{attemptId:'m11',startedAt:at(11)}),finished(key('A08'),{attemptId:'m12',startedAt:at(12),endedAt:at(12)})]
const expected=[...MANY].map(run=>{const end='endedAt'in run?run.endedAt:null;return [end??run.startedAt,run.target.key.projectId,run.target.key.versionId,
  run.target.key.phase,run.target.key.taskId]}).sort((a,b)=>a[0]<b[0]?1:a[0]>b[0]?-1:a.slice(1).join('/')<b.slice(1).join('/')?-1:1)
const allPages=async(index,subject,extra)=>{
  const pages=[];let cursor=null
  for(;;){
    const page=await index.scanTasks(subject,{...ask(extra),...(cursor===null?{}:{cursor})})
    pages.push(page)
    if(page.nextCursor===undefined)return pages
    assert.equal(pages.length<20,true,'the cursor keeps naming a next page')
    cursor=page.nextCursor
  }
}

test('tasks across two projects and two versions page in a stable order: following the cursor loses and repeats nothing',async()=>{
  const s=await setup({data:{requests:[],attempts:MANY},timeZone:ZONE})
  try{
    const pages=await allPages(s.index,'id_owner',{limit:5})
    assert.deepEqual(pages.map(page=>page.data.length),[5,5,2])
    assert.equal(pages[2].nextCursor,undefined)
    assert.deepEqual(pages.flatMap(tuples),expected)
    assert.deepEqual(new Set(pages.flatMap(page=>page.data.map(row=>rowKeyOf(row)))).size,12)
    assert.ok(pages.every(page=>page.completeness.status==='complete'))
    // The cursor is read from the call as well as from the query: the same page either way.
    assert.deepEqual(tuples(await s.index.scanTasks('id_owner',ask({limit:5}),pages[0].nextCursor)),tuples(pages[1]))
  }finally{s.space.remove()}
})
test('phase, status, project and version filter the scan before anything is counted, and the rows are the tasks now',async()=>{
  const data={requests:[request(key('A09'),'run_9')],attempts:[...MANY,finished(key('T01',{phase:'testing'}),{attemptId:'m13',startedAt:at(13),endedAt:at(13)})]}
  const s=await setup({data,timeZone:ZONE})
  try{
    const ids=async(extra)=>(await s.index.scanTasks('id_owner',ask(extra))).data.map(row=>row.key.taskId)
    assert.deepEqual(await ids({phase:'testing'}),['T01'])
    assert.deepEqual(await ids({phase:'implementation',status:'RUNNING'}),['A07','A04'])
    assert.deepEqual(await ids({status:'FAILED'}),['B02'])
    assert.deepEqual(await ids({status:'REQUESTED'}),['A09'])
    assert.deepEqual(await ids({projectId:'id_q'}),['C02','C01'])
    assert.deepEqual(await ids({projectId:'id_p',versionId:'id_v2'}),['B02','B01'])
    assert.deepEqual(await ids({versionId:'id_w1',status:'SUCCEEDED'}),['C02','C01'])
    // A filter that selects nothing is an empty whole page, with no cursor.
    const empty=await s.index.scanTasks('id_owner',ask({phase:'operations'}))
    assert.deepEqual([empty.data.length,empty.completeness,empty.nextCursor,empty.scope],[0,{status:'complete'},undefined,{kind:'VISIBLE_SET'}])
  }finally{s.space.remove()}
})
test('a cursor belongs to the query and the authorization it was issued under: another version restarts from the head, the same query continues',async()=>{
  const T01=finished(key('T01',{phase:'testing'}),{attemptId:'m13',startedAt:at(13),endedAt:at(13)})
  const s=await setup({data:{requests:[],attempts:[...MANY,T01]},timeZone:ZONE})
  try{
    const pages=await allPages(s.index,'id_owner',{versionId:'id_v1',limit:3})
    assert.deepEqual(pages.map(page=>page.data.length),[3,3,3],'nine tasks of the version, three pages')
    const first=pages[0],next=pages[1]
    assert.notDeepEqual(tuples(next),tuples(first))
    assert.deepEqual(pages.flatMap(tuples),[[at(13),'id_p','id_v1','testing','T01'],...expected].filter(tuple=>tuple[1]==='id_p'&&tuple[2]==='id_v1'))
    // The cursor of one version, sent with another: it is not that page's cursor; the answer is the head of the new query.
    for(const cursor of [pages[0].nextCursor,pages[1].nextCursor]){
      const switched=await s.index.scanTasks('id_owner',{...ask({versionId:'id_v2',limit:3}),cursor})
      assert.deepEqual(tuples(switched),tuples(await s.index.scanTasks('id_owner',ask({versionId:'id_v2',limit:3}))))
      assert.notEqual(switched.nextCursor,cursor)
    }
    // Another filter, another page size or another subject is another query too: each of these
    // differs from the query of the cursor in one part alone. A cursor from further down the list
    // would resume into fewer rows than the head has, so a cursor that is honored shows.
    for(const cursor of [pages[0].nextCursor,pages[1].nextCursor])
      for(const extra of [{versionId:'id_v1',limit:3,status:'RUNNING'},{versionId:'id_v1',limit:2},{versionId:'id_v1',limit:3,from:'2026-12-20'},
        {versionId:'id_v1',limit:3,until:'2026-12-19'},{versionId:'id_v1',phase:'implementation',limit:3},{projectId:'id_p',versionId:'id_v1',limit:3}])
        assert.deepEqual(tuples(await s.index.scanTasks('id_owner',{...ask(extra),cursor})),tuples(await s.index.scanTasks('id_owner',ask(extra))),JSON.stringify(extra))
    // The same cursor in the hand of another subject: her set is not his, and she reads from the head.
    const hers=await s.index.scanTasks('id_alice',{...ask({versionId:'id_v1',limit:3}),cursor:first.nextCursor})
    assert.deepEqual(tuples(hers),tuples(await s.index.scanTasks('id_alice',ask({versionId:'id_v1',limit:3}))))
    // The zone is part of the query: a cursor of an index in one zone, read by an index in another, names another query.
    const spread=Array.from({length:8},(_,i)=>finished(key('S0'+i),{attemptId:'s'+i,startedAt:at((i+1)*60),endedAt:at((i+1)*60)}))
    const east=await setup({data:{requests:[],attempts:spread},timeZone:ZONE}),west=await setup({data:{requests:[],attempts:spread},timeZone:'Asia/Kolkata'})
    try{
      const day=ask({from:'2026-12-20',until:'2026-12-20',limit:3})
      const here=await east.index.scanTasks('id_owner',day)
      // The local midnight of Kolkata is two and a half hours later: fewer of these runs fall in its day.
      const there=await west.index.scanTasks('id_owner',{...day,cursor:here.nextCursor})
      assert.deepEqual(tuples(there),tuples(await west.index.scanTasks('id_owner',day)))
      assert.equal((await allPages(west.index,'id_owner',{from:'2026-12-20',until:'2026-12-20'})).flatMap(page=>page.data).length,6)
    }finally{east.space.remove();west.space.remove()}
  }finally{s.space.remove()}
})
test('tasks without a time page by their key alone: the last row of a page is not read again',async()=>{
  const s=await setup({data:{requests:[request(key('A09'),'run_9'),request(key('A05'),'run_5'),request(key('N01'),'run_n')],attempts:[finished(key('A01'))]},timeZone:ZONE})
  try{
    const pages=await allPages(s.index,'id_owner',{limit:2})
    assert.deepEqual(pages.map(page=>page.data.map(row=>[row.key.taskId,row.updatedAt])),
      [[['A01',D0],['A05',null]],[['A09',null],['N01',null]]])
    // Every page size splits the rows without a time the same way.
    assert.deepEqual((await allPages(s.index,'id_owner',{limit:3})).map(page=>page.data.map(row=>row.key.taskId)),[['A01','A05','A09'],['N01']])
  }finally{s.space.remove()}
})
test('authorization is recomputed before every page: access gained or withdrawn between pages restarts the paging, and the hidden project is not a row',async()=>{
  const s=await setup({data:{requests:[],attempts:MANY},timeZone:ZONE})
  try{
    const first=await s.index.scanTasks('id_alice',ask({limit:2}))
    assert.ok(first.data.every(row=>row.key.projectId==='id_p'),'alice sees P alone')
    // Alice is given Q: the set she sees is no longer the one the cursor was issued under.
    s.store.transact(s.store.snapshot().revision,tx=>tx.run("INSERT INTO grants(project_id, account_id, access) VALUES ('id_q','id_alice','read')",[]))
    const after=await s.index.scanTasks('id_alice',{...ask({limit:2}),cursor:first.nextCursor})
    assert.deepEqual(tuples(after),tuples(await s.index.scanTasks('id_alice',ask({limit:2}))))
    assert.equal(after.revision>first.revision,true)
    // The owner's access to Q is withdrawn: Q's tasks leave the set without a word.
    s.store.transact(s.store.snapshot().revision,tx=>tx.run("DELETE FROM grants WHERE project_id = 'id_q' AND account_id = 'id_owner'",[]))
    const pages=await allPages(s.index,'id_owner',{limit:4})
    assert.deepEqual(pages.flatMap(page=>page.data.map(row=>row.key.projectId)),pages.flatMap(page=>page.data.map(row=>row.key.projectId)).filter(id=>id==='id_p'))
    assert.equal(JSON.stringify(pages).includes('"name":"Q"'),false)
  }finally{s.space.remove()}
})
test('an invisible project or version is not found; a visible version of another project is invalid input; a stranger sees an empty set and finds nothing',async()=>{
  const s=await setup({data:{requests:[],attempts:MANY},timeZone:ZONE})
  try{
    for(const extra of [{projectId:'id_q'},{versionId:'id_w1'},{projectId:'id_q',versionId:'id_v1'}])
      await refused(s.index.scanTasks('id_alice',ask(extra)),404,'NOT_FOUND')
    const mixed=await refused(s.index.scanTasks('id_owner',ask({projectId:'id_p',versionId:'id_w1'})),422,'INVALID_INPUT')
    assert.equal(mixed.path,'versionId')
    for(const extra of [{projectId:'id_nowhere'},{versionId:'id_nowhere'},{projectId:'id_nowhere',versionId:'id_v1'}])
      await refused(s.index.scanTasks('id_owner',ask(extra)),404,'NOT_FOUND')
    const stranger=await s.index.scanTasks('id_nobody',ask())
    assert.deepEqual([stranger.data.length,stranger.scope,stranger.completeness.status,stranger.nextCursor],[0,{kind:'VISIBLE_SET'},'complete',undefined])
    await refused(s.index.scanTasks('id_nobody',ask({projectId:'id_p'})),404,'NOT_FOUND')
  }finally{s.space.remove()}
})
test('the scope names what was asked: the visible set, a project, or a version of a project',async()=>{
  const s=await setup({data:{requests:[],attempts:MANY},timeZone:ZONE})
  try{
    const scopes=async extra=>(await s.index.scanTasks('id_owner',ask(extra))).scope
    assert.deepEqual([await scopes({}),await scopes({projectId:'id_p'}),await scopes({versionId:'id_v2'}),await scopes({projectId:'id_q',versionId:'id_w1'})],
      [{kind:'VISIBLE_SET'},{kind:'PROJECT',projectId:'id_p',versionId:null},{kind:'PROJECT',projectId:'id_p',versionId:'id_v2'},{kind:'PROJECT',projectId:'id_q',versionId:'id_w1'}])
  }finally{s.space.remove()}
})
test('a project source that cannot be read makes the page partial and names the gap; a run source that cannot be read names the gap and shows no row it cannot vouch for',async()=>{
  const split=await setup({sources:['local','remote'],data:{requests:[],attempts:MANY},timeZone:ZONE})
  try{
    const page=await split.index.scanTasks('id_owner',ask({limit:50}))
    assert.deepEqual([page.completeness,page.data.length],[{status:'partial',gaps:['source:remote']},12])
    assert.equal(page.nextCursor,undefined)
    // Reading again reaches the source: the same facts are whole.
    const whole=await setup({data:{requests:[],attempts:MANY},timeZone:ZONE})
    try{assert.deepEqual((await whole.index.scanTasks('id_owner',ask({limit:50}))).completeness,{status:'complete'})}finally{whole.space.remove()}
  }finally{split.space.remove()}
  const runsDown=await setup({data:{down:'attempts',requests:[request(key('A01'),'run_1')],attempts:MANY},timeZone:ZONE})
  try{
    const page=await runsDown.index.scanTasks('id_owner',ask())
    assert.deepEqual([page.data,page.completeness,page.nextCursor],[[],{status:'partial',gaps:['runs:attempts']},undefined])
  }finally{runsDown.space.remove()}
  // A task of a version that is not its project's can be placed nowhere: it is no row, and the version is named.
  const dangling=await setup({data:{requests:[],attempts:[...MANY,finished(key('D01',{versionId:'id_v9'}),{attemptId:'m99',startedAt:at(99),endedAt:at(99)})]},timeZone:ZONE})
  try{
    const page=await dangling.index.scanTasks('id_owner',ask({limit:50}))
    assert.deepEqual([page.data.length,page.completeness,page.data.some(row=>row.key.taskId==='D01')],[12,{status:'partial',gaps:['version:id_v9']},false])
    await refused(dangling.index.readTask('id_owner',key('D01',{versionId:'id_v9'})),404,'NOT_FOUND')
  }finally{dangling.space.remove()}
  // An error that is not a source out of reach is not a gap: it is thrown, and nothing is answered as if it were whole.
  const broken=await setup({data:{requests:[],attempts:MANY},timeZone:ZONE,projects:host=>({...host,listBySource:()=>Promise.reject(new Error('the catalog is not a database'))})})
  try{
    await assert.rejects(broken.index.scanTasks('id_owner',ask()),{message:'the catalog is not a database'})
  }finally{broken.space.remove()}
  const requestsDown=await setup({data:{down:'requests',requests:[request(key('A01'),'run_1')],attempts:MANY},timeZone:ZONE})
  try{
    // Runs are whole: their rows stand; a task that was only asked for cannot be seen, and that is named.
    const page=await requestsDown.index.scanTasks('id_owner',ask({limit:50}))
    assert.deepEqual([page.data.length,page.completeness],[12,{status:'partial',gaps:['runs:requests']}])
  }finally{requestsDown.space.remove()}
})
test('the answer is a Read the contract accepts, with the revision of the store, the instant of the clock and no action',async()=>{
  const s=await setup({data:{requests:[],attempts:MANY},timeZone:ZONE})
  try{
    const page=await s.index.scanTasks('id_owner',ask({limit:50}))
    const parsed=parseRead(page)
    assert.deepEqual([parsed.ok,parsed.error],[true,undefined])
    assert.deepEqual([page.revision,page.observedAt,page.allowedActions,page.data[0].projectName,page.data[0].canonicalVersion],
      [s.store.snapshot().revision,'2026-12-21T10:00:00.000Z',[],'P','1.0.0'])
    // The columns a list shows, and nothing of a run record.
    assert.deepEqual(Object.keys(page.data[0]).sort(),['attempts','canonicalVersion','completedAt','key','projectName','startedAt','status','updatedAt'])
    assert.equal(JSON.stringify(page).includes('workspace'),false)
  }finally{s.space.remove()}
})
test('a query that is not a query is invalid input, named where it is wrong; a cursor that is not a cursor reads from the head',async()=>{
  const s=await setup({data:{requests:[],attempts:MANY},timeZone:ZONE})
  try{
    for(const [extra,path] of [[{phase:'deploy'},'phase'],[{status:'DONE'},'status'],[{from:'2026-13-01'},'from'],[{until:'2026-02-30'},'until'],
      [{from:'2026-12-22',until:'2026-12-20'},'until'],[{limit:0},'limit'],[{limit:1001},'limit'],[{limit:'5'},'limit'],[{projectId:''},'projectId'],
      [{status:'RUNNING',page:2},'page'],[{from:'2026-12-20',until:null,zone:'UTC'},'zone']]){
      const error=await refused(s.index.scanTasks('id_owner',extra),422,'INVALID_INPUT')
      assert.equal(error.path,path,JSON.stringify(extra))
    }
    const head=await s.index.scanTasks('id_owner',ask({limit:3}))
    for(const cursor of ['not-a-cursor','', '{"v":1}','AAAA',5,{v:1}])
      assert.deepEqual(tuples(await s.index.scanTasks('id_owner',{...ask({limit:3}),cursor})),tuples(head),JSON.stringify(cursor))
    // A cursor altered after it was issued is no cursor: it reads from the head.
    const forged=head.nextCursor.slice(0,-2)+'AA'
    assert.deepEqual(tuples(await s.index.scanTasks('id_owner',{...ask({limit:3}),cursor:forged})),tuples(head))
    // A query that is not an object at all is invalid input, named at the root.
    for(const bad of [null,5,'x',true,[],[{}]])
      assert.deepEqual((await refused(s.index.scanTasks('id_owner',bad),422,'INVALID_INPUT')).path,'$',JSON.stringify(bad)??String(bad))
  }finally{s.space.remove()}
})
test('the local day decides what hits, in the zone the host runs in: the first instant of the day is in, the one before it is out',async()=>{
  const tasks=[attempt(key('A01'),{startedAt:D0}),attempt(key('A02'),{startedAt:new Date(Date.parse(D0)-1).toISOString()}),
    finished(key('A03'),{startedAt:D1,endedAt:D1}),request(key('A04'),'run_4')]
  const s=await setup({data:{requests:tasks.filter(item=>item.kind==='runTask'),attempts:tasks.filter(item=>item.kind===undefined)},timeZone:ZONE})
  try{
    assert.equal(s.index.timeZone,ZONE)
    const day=await s.index.scanTasks('id_owner',ask({from:'2026-12-20',until:'2026-12-20'}))
    assert.deepEqual(day.data.map(row=>row.key.taskId),['A01'])
    const next=await s.index.scanTasks('id_owner',ask({from:'2026-12-21',until:'2026-12-21'}))
    assert.deepEqual(next.data.map(row=>row.key.taskId),['A03'])
    // Without a time, every task hits, the one only asked for included.
    assert.deepEqual((await s.index.scanTasks('id_owner',ask())).data.map(row=>row.key.taskId),['A03','A01','A02','A04'])
    // From a day on, or until a day before: one side open.
    assert.deepEqual((await s.index.scanTasks('id_owner',ask({from:'2026-12-21'}))).data.map(row=>row.key.taskId),['A03'])
    assert.deepEqual((await s.index.scanTasks('id_owner',ask({until:'2026-12-19'}))).data.map(row=>row.key.taskId),['A02'])
    // Paged: the task without a time is the last row of the last page, after every row with one.
    const paged=await allPages(s.index,'id_owner',{limit:3})
    assert.deepEqual(paged.map(page=>page.data.map(row=>[row.key.taskId,row.updatedAt])),[[['A03',D1],['A01',D0],['A02',new Date(Date.parse(D0)-1).toISOString()]],[['A04',null]]])
  }finally{s.space.remove()}
  // No zone stated: the zone the host runs in, named by the index. A zone the runtime does not know,
  // or a page size out of range, is refused when the index is made.
  const hostZone=await setup({data:{requests:[],attempts:[]}})
  try{
    assert.equal(hostZone.index.timeZone,Intl.DateTimeFormat().resolvedOptions().timeZone)
    const {createTaskIndex}=await load('task-index/index.ts')
    const deps={store:hostZone.store,...hostZone.base,projects:hostZone.base.projects,runs:hostZone.runs}
    for(const options of [{timeZone:'Mars/Olympus'},{timeZone:''},{pageSize:0},{pageSize:201},{pageSize:2.5}])
      assert.throws(()=>createTaskIndex(deps,options),Error,JSON.stringify(options))
    assert.equal(createTaskIndex(deps,{pageSize:1,timeZone:ZONE}).timeZone,ZONE)
  }finally{hostZone.space.remove()}
})
test('the index is read from the facts at every scan: a run that lands is in the next page, and the rows name every source it read',async()=>{
  const data={requests:[],attempts:[finished(key('A01'),{startedAt:D0,endedAt:D0})]}
  const s=await setup({data,timeZone:ZONE})
  try{
    assert.deepEqual((await s.index.scanTasks('id_owner',ask())).data.map(row=>row.key.taskId),['A01'])
    data.attempts.push(finished(key('A02'),{attemptId:'a2',requestId:'run_2',startedAt:D1,endedAt:D1}))
    assert.deepEqual((await s.index.scanTasks('id_owner',ask())).data.map(row=>row.key.taskId),['A02','A01'])
    // Both lists of the run source were read, and the log says what was answered, not what was in it.
    assert.deepEqual(s.runs.calls.slice(-2),['requests','attempts'])
    const record=s.records.filter(item=>item.event==='tasks.scanned').at(-1)
    assert.deepEqual([record.rows,record.gaps,record.zone],[2,[],ZONE])
    assert.equal(JSON.stringify(record).includes('A02'),false)
  }finally{s.space.remove()}
})
test('a page holds fifty rows by default and at most two hundred',async()=>{
  const many=Array.from({length:230},(_,i)=>finished(key('T'+String(i).padStart(3,'0')),{attemptId:'m'+i,startedAt:at(i),endedAt:at(i)}))
  const s=await setup({data:{requests:[],attempts:many},timeZone:ZONE})
  try{
    const pages=await allPages(s.index,'id_owner',{})
    assert.deepEqual(pages.map(page=>page.data.length),[50,50,50,50,30])
    const big=await allPages(s.index,'id_owner',{limit:200})
    assert.deepEqual(big.map(page=>page.data.length),[200,30])
  }finally{s.space.remove()}
})

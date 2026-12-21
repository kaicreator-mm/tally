// The GitHub adapter over a transport that answers like the REST API: every list is read to its
// last page and says where it stopped; a page that fails on the way is a gap, never a shorter
// list; an issue is checked for the repository it belongs to; a branch head is read as it is now.
import test from 'node:test'
import assert from 'node:assert/strict'
import {apiScript,load,REPO} from './fixtures.mjs'

const {createGithub}=await load('adapters/github/index.ts')
const FOUR=[682,685,686,687]
const github=(data,options)=>{const script=apiScript(data);return {...createGithub(script.transport,options),calls:script.calls}}

test('a list is read to its last page: every page is asked for, the terminus is recorded',async()=>{
  const g=github({blocking:{684:FOUR}},{perPage:2})
  const read=await g.blocking(REPO,684)
  assert.deepEqual(read,{ok:true,value:{items:FOUR.map(number=>({number,repo:REPO,state:'open',stateReason:null})),pages:2,perPage:2}})
  assert.equal(g.calls.length,2)
  assert.match(g.calls[0],/\/issues\/684\/dependencies\/blocking\?per_page=2&page=1$/)
  assert.match(g.calls[1],/per_page=2&page=2$/)
})
test('a list that fits one page is asked for once, and an empty list is still a complete page',async()=>{
  const g=github({blockedBy:{681:[],684:[681]}},{perPage:100})
  const empty=await g.blockedBy(REPO,681),one=await g.blockedBy(REPO,684)
  assert.deepEqual([empty.ok,empty.value.items,empty.value.pages,one.value.items.map(i=>i.number)],[true,[],1,[681]])
  assert.equal(g.calls.length,2)
})
test('a page that fails on the way is a gap: what was read is not handed over as the whole list',async()=>{
  const g=github({blocking:{684:FOUR},drop:path=>/[?&]page=2$/.test(path)},{perPage:2})
  const read=await g.blocking(REPO,684)
  assert.deepEqual([read.ok,read.reason,read.retryable,read.pages],[false,'PAGINATION_INCOMPLETE',true,1])
  assert.equal(read.items,undefined,'a partial list is not a list')
  const zero=github({blocking:{684:FOUR},drop:()=>true},{perPage:2})
  const nothing=await zero.blocking(REPO,684)
  assert.deepEqual([nothing.ok,nothing.pages,nothing.retryable],[false,0,true])
})
test('the answers of the service are named and say whether asking again can help',async()=>{
  const script=apiScript({issues:{684:{missing:true}}})
  const g=createGithub(async path=>{
    if(path.includes('/issues/684')&&!path.includes('dependencies'))return script.transport(path)
    if(path.includes('blocked_by'))return {status:403,headers:{'x-ratelimit-remaining':'0'},body:'{"message":"API rate limit exceeded"}'}
    if(path.includes('blocking'))return {status:429,headers:{},body:'{}'}
    if(path.includes('/git/ref/'))return {status:401,headers:{},body:'{"message":"Bad credentials"}'}
    return {status:503,headers:{},body:'{"message":"Service Unavailable"}'}
  })
  const missing=await g.issue(REPO,684),limited=await g.blockedBy(REPO,684),again=await g.blocking(REPO,684),
    denied=await g.head(REPO,'main')
  assert.deepEqual([missing.ok,missing.reason,missing.retryable,missing.status],[false,'NOT_FOUND',false,404])
  assert.deepEqual([limited.reason,limited.retryable],[ 'RATE_LIMITED',true])
  assert.deepEqual([again.reason,again.retryable],['RATE_LIMITED',true])
  assert.deepEqual([denied.ok,denied.reason,denied.retryable],[false,'UNAUTHORIZED',false])
  const down=createGithub(async()=>({status:500,headers:{},body:'{}'}))
  assert.deepEqual([ (await down.issue(REPO,684)).reason,(await down.issue(REPO,684)).retryable],['UNAVAILABLE',true])
})
test('a transport that cannot be reached, answers something that is not JSON, or is cut off is a retryable gap',async()=>{
  const reset=createGithub(async()=>{throw new Error('socket hang up')})
  const broken=createGithub(async()=>({status:200,headers:{},body:'{"message": "nope"'}))
  const wrongShape=createGithub(async()=>({status:200,headers:{},body:'{"not":"a list"}'}))
  assert.deepEqual([(await reset.issue(REPO,684)).reason,(await broken.issue(REPO,684)).reason,(await wrongShape.blockedBy(REPO,684)).reason],
    ['UNREACHABLE','MALFORMED','MALFORMED'])
  assert.equal((await reset.blockedBy(REPO,684)).retryable,true)
  // A transport that never answers is given up on: the adapter keeps its own clock.
  const hung=createGithub(()=>new Promise(()=>{}),{timeoutMs:20})
  const started=Date.now()
  assert.equal((await hung.issue(REPO,684)).reason,'UNREACHABLE')
  assert.equal(Date.now()-started<5000,true)
})
test('an issue is checked for the repository it belongs to: the same number in another repository is not the target',async()=>{
  const elsewhere=github({repo:'acme/widgets',issues:{684:{repo:'acme/other'}}})
  const read=await elsewhere.issue(REPO,684)
  assert.deepEqual([read.ok,read.reason],[false,'ISSUE_ELSEWHERE'])
  const lie=github({issues:{684:{}}})
  const swapped=await createGithub(async path=>path.includes('/issues/684')&&path.includes('/dependencies')===false
    ?{status:200,headers:{},body:JSON.stringify({number:685,state:'open',repository_url:'https://api.github.com/repos/'+REPO})}
    :apiScript().transport(path)).issue(REPO,684)
  assert.deepEqual([swapped.ok,swapped.reason],[false,'MALFORMED'])
})
test('an issue keeps what readiness needs: its state and why it closed, never its body or its labels',async()=>{
  const g=github({issues:{681:{state:'closed',stateReason:'completed'}}})
  const read=await g.issue(REPO,681)
  assert.deepEqual(read,{ok:true,value:{number:681,repo:REPO,state:'closed',stateReason:'completed'}})
  assert.equal(JSON.stringify(read).includes('body'),false)
  // A state the API does not have is not an answer to read a state from.
  const strange=await github({issues:{681:{state:'pending'}}}).issue(REPO,681)
  assert.deepEqual([strange.ok,strange.reason],[false,'MALFORMED'])
})
test('a branch head is read as it is now, as a full object id; a ref that is not a commit is not a head',async()=>{
  const sha='ab'.repeat(20)
  const g=github({heads:{'heads/main':sha}}, {perPage:30})
  const read=await g.head(REPO,'main')
  assert.deepEqual([read.ok,read.value,read.pages],[true,sha,1])
  assert.match(g.calls[0],/\/git\/ref\/heads\/main$/)
  const annotated=createGithub(async path=>path.includes('/git/ref/')
    ?{status:200,headers:{},body:JSON.stringify({object:{sha:'a'.repeat(40),type:'tag'}})}:apiScript().transport(path))
  assert.equal((await annotated.head(REPO,'main')).reason,'NOT_A_COMMIT')
  const short=createGithub(async()=>({status:200,headers:{},body:JSON.stringify({object:{sha:'ab12',type:'commit'}})}))
  assert.equal((await short.head(REPO,'main')).ok,false)
})
test('a target is judged before any request: a repository, a number or a ref that is not one is refused without a call',async()=>{
  const calls=[]
  const g=createGithub(async path=>{calls.push(path);return {status:200,headers:{},body:'[]'}})
  for(const repo of ['acme','acme/other/widgets','../tally','acme/wi dgets','acme/widgets?x=1','acme//widgets',''])
    assert.equal((await g.blockedBy(repo,684)).reason,'INVALID_TARGET',JSON.stringify(repo))
  for(const number of [0,-1,1.5,Number.MAX_SAFE_INTEGER+2,'684'])
    assert.equal((await g.blockedBy(REPO,number)).reason,'INVALID_TARGET')
  for(const ref of ['..','a..b','main ','-x','refs/heads/x y','a?b','a#b','a\\b',''])
    assert.equal((await g.head(REPO,ref).catch(()=>({reason:'THREW'}))).reason,'INVALID_TARGET',JSON.stringify(ref))
  assert.equal(calls.length,0)
  // A ref with a slash is one path segment after another, and a page is asked for explicitly.
  await g.head(REPO,'refs/heads/task/A02')
  await g.blockedBy(REPO,684)
  assert.deepEqual(calls,['/repos/acme/widgets/git/ref/heads/task/A02','/repos/acme/widgets/issues/684/dependencies/blocked_by?per_page=30&page=1'])
})
test('what a failure says is a reason: the text of a transport, a header or a body never passes through',async()=>{
  const noisy=createGithub(async()=>{throw new Error('could not reach https://x.example/?client_secret=S3CR3T-VALUE')})
  const read=await noisy.issue(REPO,684)
  assert.equal(JSON.stringify(read).includes('S3CR3T-VALUE'),false)
  const headed=createGithub(async()=>({status:403,headers:{'x-oauth-scopes':'repo'},body:'{"message":"nope"}'}))
  assert.equal(JSON.stringify(await headed.issue(REPO,684)).includes('oauth'),false)
})

// ---- the transport over a stand-in for fetch -------------------------------------------------------------------------
// The one place the host reaches GitHub from, over a fetch that stands in for the network: what
// goes out on the wire is fixed, the credential is the one the host hands over for this request
// and no other, a redirect is not followed, and a request that cannot be reached or does not
// answer in time is given up on without a word of why.
const {createFetchTransport}=await load('adapters/github/index.ts')
const realFetch=globalThis.fetch
const overFetch=answer=>{
  const calls=[]
  globalThis.fetch=async(input,init)=>{calls.push({input,init});return answer(input,init)}
  return {calls,restore:()=>{globalThis.fetch=realFetch}}
}
test('the transport sends GET with the API version and the authorization handed over for this request, and follows no redirect',async()=>{
  const link='<https://api.github.com/x?page=2>; rel="next"'
  const wire=overFetch(()=>new Response('{"ok":true}',{status:200,headers:{Link:link}}))
  try{
    const given=['credential-one','credential-two',null]
    const transport=createFetchTransport({authorization:async()=>given.shift(),baseUrl:'https://api.github.example/'})
    const first=await transport('/repos/acme/widgets/issues/684?per_page=30&page=1')
    await transport('/x')
    const bare=await transport('/y')
    assert.deepEqual(wire.calls.map(call=>[call.input,call.init.method,call.init.redirect,call.init.headers.authorization??null]),
      [['https://api.github.example/repos/acme/widgets/issues/684?per_page=30&page=1','GET','manual','credential-one'],
        ['https://api.github.example/x','GET','manual','credential-two'],['https://api.github.example/y','GET','manual',null]])
    assert.deepEqual([wire.calls[0].init.headers['x-github-api-version'],wire.calls[0].init.headers.accept,wire.calls[0].init.headers['user-agent']],
      ['2022-11-28','application/vnd.github+json','tally-host'])
    // The answer as it came: its status, its text and its headers, named without case.
    assert.deepEqual([first.status,first.body,first.headers.link,bare.headers.authorization], [200,'{"ok":true}',link,undefined])
  }finally{wire.restore()}
})
test('a fetch that throws, or does not answer in time, is given up on without a word of why, and reads as unreachable',async()=>{
  const down=overFetch(()=>{throw new Error('ECONNREFUSED secret-host internal')})
  try{
    await assert.rejects(createFetchTransport({authorization:async()=>'credential'})('/x'),error=>error.message==='UNANSWERED')
  }finally{down.restore()}
  const slow=overFetch(()=>new Promise(()=>{}))
  try{
    const transport=createFetchTransport({authorization:async()=>'credential',timeoutMs:50})
    // The wait is bounded here too: a transport that never gives up fails, it does not hang.
    const giveUp=(promise,ms)=>Promise.race([promise,new Promise((_,reject)=>setTimeout(()=>reject(new Error('NOT GIVEN UP')),ms))])
    await assert.rejects(giveUp(transport('/x'),5000),error=>error.message==='UNANSWERED')
    const read=await createGithub(transport,{timeoutMs:50}).issue('acme/widgets',684)
    assert.deepEqual([read.ok,read.reason,read.retryable,read.status],[false,'UNREACHABLE',true,null])
  }finally{slow.restore()}
})

// R8.1 C02 real HTTP transport verification: createFetchTransport (host's real fetch-based GitHub
// transport) wired into createGithubReadPort and readGithubSource against a loopback HTTP server.
// Proves the independent read-only port works over real HTTP requests, Link headers and statuses,
// not only injected in-memory transport functions, and never follows redirects.
import test from 'node:test'
import assert from 'node:assert/strict'
import {createServer} from 'node:http'
import {createFetchTransport} from '../../../../../apps/tally-host/src/adapters/github/index.ts'
import {createGithubReadPort} from '../../../../../apps/tally-host/src/adapters/github/read.ts'
import {readGithubSource} from '../../../../../apps/tally-host/src/continuity/sources/index.ts'
import {parseObservation} from '../../../../../packages/tally-contracts/src/continuity/index.ts'
import {reply,sha,issueObj,prObj,commentObj,commitObj,REPO,T1,T2} from './fake-api.mjs'

async function startServer(handler){
  const server=createServer((req,res)=>{
    const chunks=[]
    req.on('data',c=>chunks.push(c))
    req.on('end',()=>{
      const out=handler(req.url??'/',req.headers)
      res.writeHead(out.status,out.headers??{'content-type':'application/json'})
      res.end(out.body??'')
    })
  })
  await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve)})
  const address=server.address()
  const origin=`http://127.0.0.1:${address.port}`
  return {origin,close:()=>new Promise(r=>server.close(()=>r()))}
}

test('real createFetchTransport drives head/commit/compare/pulls/issues/comments end-to-end over loopback HTTP',async()=>{
  const H=sha('http-head'),T=sha('http-tree')
  const hits=[]
  let mode='ok'
  const srv=await startServer((rawUrl)=>{
    const url=new URL(rawUrl,'http://127.0.0.1')
    hits.push(rawUrl)
    if(url.pathname==='/redirect-me')return {status:302,headers:{location:'/redirect-target'}}
    if(url.pathname==='/redirect-target')return {status:200,body:JSON.stringify({followed:true})}
    if(mode==='rate'&&url.pathname.includes('/issues'))return {status:429,headers:{'retry-after':'60','content-type':'application/json'},body:JSON.stringify({message:'rate limit'})}
    if(url.pathname===`/repos/${REPO}/git/ref/heads/main`){
      return {status:200,headers:{'content-type':'application/json'},body:JSON.stringify({ref:'refs/heads/main',object:{type:'commit',sha:H}})}
    }
    if(url.pathname===`/repos/${REPO}/commits/${H}`){
      return {status:200,headers:{'content-type':'application/json'},body:JSON.stringify(commitObj(H,T,'http commit',[],T1))}
    }
    if(url.pathname===`/repos/${REPO}/pulls`){
      return {status:200,headers:{'content-type':'application/json'},body:JSON.stringify([prObj(5,{headSha:sha('http-pr-head')})])}
    }
    if(url.pathname===`/repos/${REPO}/issues`){
      return {status:200,headers:{'content-type':'application/json'},body:JSON.stringify([issueObj(3,{updated_at:T2})])}
    }
    if(url.pathname===`/repos/${REPO}/issues/comments`){
      return {status:200,headers:{'content-type':'application/json'},body:JSON.stringify([commentObj(77,3,{updated_at:T2})])}
    }
    if(url.pathname.includes('/dependencies/')){
      return {status:200,headers:{'content-type':'application/json'},body:'[]'}
    }
    return {status:404,headers:{'content-type':'application/json'},body:JSON.stringify({message:'Not Found'})}
  })
  try{
    const transport=createFetchTransport({authorization:async()=>null,baseUrl:srv.origin,timeoutMs:3000})
    const port=createGithubReadPort(transport,{perPage:5,timeoutMs:3000})
    const h=await port.head(REPO,'main')
    assert.deepEqual(h,{ok:true,value:H,pages:1})
    const c=await port.commit(REPO,H)
    assert.equal(c.ok,true)
    assert.equal(c.value.treeSha,T)

    const res=await readGithubSource(port,{
      scope:{projectId:'proj-http',versionId:'ver-http',repoId:'repo-http',ref:'main'},
      repository:REPO,
    })
    assert.equal(res.coverage.status,'complete',JSON.stringify(res.diagnostics))
    assert.equal(res.canAdvanceWatermark,true)
    assert.equal(res.headSha,H)
    assert.equal(res.treeSha,T)
    for(const o of res.observations)assert.equal(parseObservation(o).ok,true,JSON.stringify(o))
    assert.ok(hits.some(u=>u.startsWith(`/repos/${REPO}/issues?`)&&u.includes('state=all')))
    assert.ok(hits.some(u=>u.startsWith(`/repos/${REPO}/issues/comments?`)))

    // Rate limit over real HTTP status + header propagates as RATE_LIMITED and blocks watermark.
    mode='rate'
    const limited=await readGithubSource(port,{
      scope:{projectId:'proj-http',versionId:'ver-http',repoId:'repo-http',ref:'main'},
      repository:REPO,
      previous:res.watermarkCandidate,
    })
    assert.equal(limited.canAdvanceWatermark,false)
    assert.equal(limited.watermarkCandidate,null)
    assert.ok(limited.coverage.gaps.includes('RATE_LIMITED'))

    // Redirects are never followed by createFetchTransport (302 surfaces as non-200 refusal).
    mode='ok'
    const redirected=await transport('/redirect-me')
    assert.equal(redirected.status,302)
    assert.ok(!hits.includes('/redirect-target'),'fetch transport followed a redirect')
  }finally{
    await srv.close()
  }
})

test('real HTTP transport paginates Link headers across requests',async()=>{
  const seenPages=[]
  const srv=await startServer(rawUrl=>{
    const url=new URL(rawUrl,'http://127.0.0.1')
    const page=Number(url.searchParams.get('page')??'1')
    seenPages.push(page)
    const items=[commentObj(10*page+1,1,{updated_at:T1}),commentObj(10*page+2,1,{updated_at:T1})]
    const headers={'content-type':'application/json'}
    if(page<3){
      headers.link=`<http://127.0.0.1:${srvPort(url)}/repos/${REPO}/issues/comments?per_page=2&page=${page+1}>; rel="next"`
    }
    return {status:200,headers,body:JSON.stringify(items)}
  })
  function srvPort(){return new URL(srv.origin).port}
  try{
    const port=createGithubReadPort(createFetchTransport({authorization:async()=>null,baseUrl:srv.origin,timeoutMs:3000}),{perPage:2})
    const r=await port.comments(REPO)
    assert.equal(r.ok,true)
    assert.equal(r.value.pages,3)
    assert.equal(r.value.items.length,6)
    assert.deepEqual(seenPages,[1,2,3])
  }finally{
    await srv.close()
  }
})

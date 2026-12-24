// R8.1 C02 independent GitHub read-only extension port: full commit/tree IDs, compare ancestry,
// PR head & merge commit, issue and comment revisions, bidirectional dependencies, and pagination
// that refuses repeated pages and cut-short lists without leaking transport text.
import test from 'node:test'
import assert from 'node:assert/strict'
import {createGithub} from '../../../../../apps/tally-host/src/adapters/github/index.ts'
import {createGithubReadPort} from '../../../../../apps/tally-host/src/adapters/github/read.ts'
import {createFakeGithub,reply,sha,issueObj,prObj,commentObj,commitObj,REPO,T0,T1,T2} from './fake-api.mjs'

test('extension port is independent and reads full commit SHA, Tree SHA and branch head',async()=>{
  const H=sha('c1'),T=sha('tree1'),P=sha('c0')
  const {state,transport,addCommit}=createFakeGithub({refs:{'heads/main':H}})
  addCommit(H,T,'feat: add widget\n\nbody with details',[P],T2)
  const port=createGithubReadPort(transport,{perPage:2})
  assert.equal(typeof port.compare,'function')
  assert.equal(typeof port.commit,'function')
  assert.equal(typeof port.pulls,'function')
  assert.equal(typeof port.comments,'function')
  // Legacy createGithub still lacks the extension methods and is untouched.
  const legacy=createGithub(transport)
  assert.equal(legacy.compare,undefined)
  assert.equal(legacy.pull,undefined)

  const head=await port.head(REPO,'main')
  assert.deepEqual(head,{ok:true,value:H,pages:1})
  const c=await port.commit(REPO,H)
  assert.equal(c.ok,true)
  assert.equal(c.value.sha,H)
  assert.equal(c.value.treeSha,T)
  assert.deepEqual(c.value.parentShas,[P])
  assert.match(c.value.messageDigest,/^[a-f0-9]{64}$/)
  assert.equal(c.value.messageSummary,'feat: add widget')
  assert.equal(c.value.committedAt,new Date(T2).toISOString())

  // Short SHA or malformed target is refused before touching transport.
  const before=state.calls.length
  const shortSha=await port.commit(REPO,'abc123')
  assert.equal(shortSha.ok,false)
  assert.equal(shortSha.reason,'INVALID_TARGET')
  assert.equal(state.calls.length,before)
  assert.equal((await port.pull(REPO,0)).reason,'INVALID_TARGET')
  assert.equal((await port.compare(REPO,'../main','main')).reason,'INVALID_TARGET')
})

test('compare reads ancestry status, ahead/behind counts, merge base, commits and changed files',async()=>{
  const A=sha('a'),B=sha('b'),T1S=sha('t1'),T2S=sha('t2')
  const {transport,addCommit}=createFakeGithub()
  addCommit(B,T2S,'second',[A],T2)
  const {transport:t2}=createFakeGithub()
  const fake=createFakeGithub({
    compare:{
      [`${A}...${B}`]:reply({
        status:'ahead',ahead_by:1,behind_by:0,total_commits:1,
        merge_base_commit:{sha:A},
        commits:[commitObj(B,T2S,'second',[A],T2)],
        files:[{filename:'src/a.ts',status:'modified'},{filename:'src/b.ts',status:'added'},{filename:'src/c.ts',status:'renamed',previous_filename:'src/old.ts'}],
      }),
    },
  })
  void transport; void t2
  const port=createGithubReadPort(fake.transport,{perPage:2})
  const cmp=await port.compare(REPO,A,B)
  assert.equal(cmp.ok,true,JSON.stringify(cmp))
  assert.equal(cmp.value.status,'ahead')
  assert.equal(cmp.value.aheadBy,1)
  assert.equal(cmp.value.behindBy,0)
  assert.equal(cmp.value.mergeBaseSha,A)
  assert.equal(cmp.value.totalCommits,1)
  assert.equal(cmp.value.truncated,false)
  assert.equal(cmp.value.commits[0].treeSha,T2S)
  assert.deepEqual(cmp.value.files,[
    {path:'src/a.ts',status:'modified',previousPath:null},
    {path:'src/b.ts',status:'added',previousPath:null},
    {path:'src/c.ts',status:'renamed',previousPath:'src/old.ts'},
  ])
})

test('PRs, issues and comments are parsed across real Link pages; PRs excluded from issue list; drafts flagged',async()=>{
  const fake=createFakeGithub({
    issues:[issueObj(1),issueObj(2),issueObj(3,{state:'closed',state_reason:'not_planned',title:'password=leakme closed'})],
    pulls:[
      prObj(11,{draft:true,headSha:sha('pr11h'),mergeCommitSha:null,title:'Draft PR with ghp_1234567890abcdef token'}),
      prObj(12,{state:'closed',headSha:sha('pr12h'),mergeCommitSha:sha('pr12m'),mergedAt:T2}),
      prObj(13,{draft:false,headSha:sha('pr13h')}),
    ],
    comments:[commentObj(101,1),commentObj(102,1,{body:'secret body text',updated_at:T2}),commentObj(103,2)],
  })
  const port=createGithubReadPort(fake.transport,{perPage:2})
  const pulls=await port.pulls(REPO,{state:'all'})
  assert.equal(pulls.ok,true)
  assert.equal(pulls.value.pages,2)
  assert.equal(pulls.value.items.length,3)
  assert.deepEqual(pulls.value.items.map(p=>p.number),[11,12,13])
  assert.equal(pulls.value.items[0].draft,true)
  assert.equal(pulls.value.items[0].headSha,sha('pr11h'))
  assert.equal(pulls.value.items[1].mergeCommitSha,sha('pr12m'))
  assert.equal(pulls.value.items[1].mergedAt,new Date(T2).toISOString())
  assert.ok(!/ghp_/.test(pulls.value.items[0].title),'title redacted before leaving adapter')

  const issues=await port.issues(REPO,{state:'all'})
  assert.equal(issues.ok,true)
  // 3 issues (PRs from /issues are excluded), 2 pages at per_page=2.
  assert.equal(issues.value.items.length,3)
  assert.deepEqual(issues.value.items.map(i=>i.number),[1,2,3])
  assert.equal(issues.value.items[2].state,'closed')
  assert.ok(!/password=/.test(issues.value.items[2].title))
  assert.ok(!('body' in issues.value.items[2]),'raw body text is never carried by port issue objects')

  const one=await port.pull(REPO,12)
  assert.equal(one.ok,true)
  assert.equal(one.value.mergeCommitSha,sha('pr12m'))
  assert.equal(one.value.headSha,sha('pr12h'))

  const detail=await port.issueDetail(REPO,1)
  assert.equal(detail.ok,true)
  assert.equal(detail.value.number,1)
  assert.ok(!('body' in detail.value))

  const comments=await port.comments(REPO)
  assert.equal(comments.ok,true)
  assert.equal(comments.value.items.length,3)
  assert.deepEqual(comments.value.items.map(c=>c.id),[101,102,103])
  assert.equal(comments.value.items[1].issueNumber,1)
  assert.equal(comments.value.items[1].updatedAt,new Date(T2).toISOString())
  assert.ok(!('body' in comments.value.items[1]))

  const ic=await port.issueComments(REPO,1)
  assert.equal(ic.ok,true)
  assert.deepEqual(ic.value.items.map(c=>c.id),[101,102])
  const singleComment=await port.comment(REPO,103)
  assert.equal(singleComment.ok,true)
  assert.equal(singleComment.value.id,103)
  assert.equal(singleComment.value.issueNumber,2)
})

test('comment-only update via since returns edited comment with new revision timestamp',async()=>{
  const fake=createFakeGithub({comments:[commentObj(101,1,{updated_at:T1}),commentObj(102,2,{updated_at:T0})]})
  const port=createGithubReadPort(fake.transport,{perPage:10})
  const before=await port.comments(REPO,{since:T1})
  assert.equal(before.ok,true)
  assert.deepEqual(before.value.items.map(c=>c.id),[101])
  // Edit comment 101 at T2; since=T1 returns it again with new updatedAt and new bodyDigest.
  const oldDigest=before.value.items[0].bodyDigest
  fake.state.comments[0].body='edited body'
  fake.state.comments[0].updated_at=T2
  const after=await port.comments(REPO,{since:T1})
  assert.equal(after.ok,true)
  assert.equal(after.value.items.length,1)
  assert.notEqual(after.value.items[0].bodyDigest,oldDigest)
  assert.equal(after.value.items[0].updatedAt,new Date(T2).toISOString())
  // Repo-wide since queries carry since= on the wire.
  assert.ok(fake.state.calls.some(c=>c.includes('/issues/comments?')&&c.includes('since=')))
})

test('bidirectional dependencies are read to last page in both directions',async()=>{
  const nums=Array.from({length:5},(_,i)=>i+10)
  const fake=createFakeGithub({
    issues:nums.map(n=>issueObj(n)),
    deps:{blockedBy:{1:[11,12,13]},blocking:{1:[14,15,16,17]}},
  })
  const port=createGithubReadPort(fake.transport,{perPage:2})
  const [bb,bl]=await Promise.all([port.blockedBy(REPO,1),port.blocking(REPO,1)])
  assert.equal(bb.ok,true)
  assert.equal(bl.ok,true)
  assert.equal(bb.value.pages,2)
  assert.equal(bl.value.pages,2)
  assert.deepEqual(bb.value.items.map(i=>i.number),[11,12,13])
  assert.deepEqual(bl.value.items.map(i=>i.number),[14,15,16,17])
})

test('repeated page loops are detected immediately without exhausting MAX_PAGES or leaking partial lists',async()=>{
  // 1) Self-referencing next link on page 2.
  const selfLoop=createFakeGithub({issues:[issueObj(1),issueObj(2),issueObj(3)]})
  selfLoop.state.intercept=(url)=>{
    if(url.pathname===`/repos/${REPO}/issues`&&url.searchParams.get('page')==='2'){
      return reply([issueObj(3)],200,{link:`<https://api.github.com/repos/${REPO}/issues?per_page=2&page=2>; rel="next"`})
    }
    return undefined
  }
  const p1=createGithubReadPort(selfLoop.transport,{perPage:2})
  const r1=await p1.issues(REPO,{state:'all'})
  assert.equal(r1.ok,false)
  assert.equal(r1.reason,'REPEATED_PAGE')
  assert.equal(r1.retryable,true)
  assert.equal(r1.pages,1)
  assert.equal(r1.value,undefined)
  assert.ok(selfLoop.state.calls.length<=3,'stopped immediately instead of paging to MAX_PAGES: '+selfLoop.state.calls.length)

  // 2) Identical page body repeated under a fresh page= number while rel="next" continues.
  const dupBody=createFakeGithub({issues:[issueObj(1),issueObj(2),issueObj(3),issueObj(4)]})
  dupBody.state.intercept=(url)=>{
    if(url.pathname===`/repos/${REPO}/issues`&&url.searchParams.get('page')==='3'){
      // Page 3 returns the exact body of page 2 (items 3,4) again.
      return reply([issueObj(3),issueObj(4)],200,{link:`<https://api.github.com/repos/${REPO}/issues?per_page=2&page=4>; rel="next"`})
    }
    return undefined
  }
  // Even better: server always returns item 4 on page>=2 with a fresh page number in Link.
  dupBody.state.intercept=(url)=>{
    if(url.pathname===`/repos/${REPO}/issues`){
      const pg=Number(url.searchParams.get('page')??'1')
      if(pg>=2)return reply([issueObj(4)],200,{link:`<https://api.github.com/repos/${REPO}/issues?per_page=2&page=${pg+1}>; rel="next"`})
    }
    return undefined
  }
  const p2=createGithubReadPort(dupBody.transport,{perPage:2})
  const r2=await p2.issues(REPO,{state:'all'})
  assert.equal(r2.ok,false)
  assert.equal(r2.reason,'REPEATED_PAGE')
  assert.ok(dupBody.state.calls.length<=5,'duplicate-only page loop stopped early: '+dupBody.state.calls.length)
})

test('mid-list failure and rate limit refuse to hand over a cut-short list; reasons are named and retryable',async()=>{
  const fake=createFakeGithub({issues:[issueObj(1),issueObj(2),issueObj(3),issueObj(4)]})
  fake.state.intercept=(url)=>{
    if(url.searchParams.get('page')==='2'){
      if(fake.mode==='rate')return reply({message:'API rate limit exceeded, secret-detail'},403,{'x-ratelimit-remaining':'0'})
      return reply({message:'boom'},503)
    }
    return undefined
  }
  fake.mode='rate'
  const port=createGithubReadPort(fake.transport,{perPage:2})
  const limited=await port.issues(REPO,{state:'all'})
  assert.equal(limited.ok,false)
  assert.equal(limited.reason,'RATE_LIMITED')
  assert.equal(limited.retryable,true)
  assert.equal(limited.status,403)
  assert.equal(limited.pages,1)
  assert.ok(!JSON.stringify(limited).includes('secret-detail'))
  assert.ok(!JSON.stringify(limited).includes('API rate limit'))

  fake.mode='down'
  const down=await port.issues(REPO,{state:'all'})
  assert.equal(down.ok,false)
  assert.equal(down.reason,'PAGINATION_INCOMPLETE')
  assert.equal(down.pages,1)
  assert.equal(down.value,undefined)
})

test('foreign repository items, cross-repo links and unreachable/timeout transports are refused safely',async()=>{
  const foreign=createFakeGithub({issues:[issueObj(1,{repository_url:'https://api.github.com/repos/evil/other'})]})
  const p=createGithubReadPort(foreign.transport)
  const r=await p.issueDetail(REPO,1)
  assert.equal(r.ok,false)
  assert.equal(r.reason,'ISSUE_ELSEWHERE')
  assert.equal(r.retryable,false)

  const unreachable=createGithubReadPort(async()=>{throw new Error('connect ECONNREFUSED ghp_secretsecret123')})
  const u=await unreachable.pull(REPO,1)
  assert.deepEqual(u,{ok:false,reason:'UNREACHABLE',retryable:true,status:null,pages:0})
  assert.ok(!JSON.stringify(u).includes('ghp_'))

  const hanging=createGithubReadPort(()=>new Promise(()=>{}),{timeoutMs:25})
  const h=await hanging.commit(REPO,sha('x'))
  assert.equal(h.ok,false)
  assert.equal(h.reason,'UNREACHABLE')
  assert.equal(h.retryable,true)
})

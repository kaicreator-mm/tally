// Paginated fake GitHub REST transport for C02 tests. Behaves like GitHub REST: `Link: rel="next"`
// pages, `state` default 'open' on lists, `/issues` including pull requests, `since` filtering on
// updated_at, and overridable responses for repeated pages, rate limits and deletions.
import {createHash} from 'node:crypto'

export const sha=label=>createHash('sha256').update(String(label)).digest('hex').slice(0,40)
export const OWNER='acme',NAME='widgets',REPO=`${OWNER}/${NAME}`
export const REPO_URL=`https://api.github.com/repos/${REPO}`
export const T0='2026-12-20T10:00:00Z',T1='2026-12-21T10:00:00Z',T2='2026-12-22T10:00:00Z',T3='2026-12-23T10:00:00Z'

export function issueObj(number,overrides={}){
  const state=overrides.state??'open'
  return {
    number,state,state_reason:state==='closed'?'completed':null,
    title:`Issue ${number}`,body:`body of issue ${number}`,
    labels:[{name:'task'}],created_at:T0,updated_at:overrides.updated_at??T1,closed_at:state==='closed'?T1:null,
    repository_url:REPO_URL,html_url:`https://github.com/${REPO}/issues/${number}`,
    ...overrides,
  }
}
export function prObj(number,overrides={}){
  const headSha=overrides.headSha??sha(`pr-${number}-head`)
  const mergeSha=overrides.mergeCommitSha===undefined?null:overrides.mergeCommitSha
  const base=issueObj(number,{title:`PR ${number}`,...overrides})
  delete base.pull_request
  return {
    ...base,
    draft:overrides.draft??false,
    head:{sha:headSha,ref:overrides.headRef??`task/pr-${number}`},
    base:{ref:overrides.baseRef??'main',sha:overrides.baseSha??sha('base')},
    merge_commit_sha:mergeSha,
    merged_at:overrides.mergedAt??null,
    updated_at:overrides.updated_at??T1,
  }
}
export function prAsIssue(pr){
  const {head,base,draft,merge_commit_sha,merged_at,...rest}=pr
  return {...rest,pull_request:{url:`${REPO_URL}/pulls/${pr.number}`}}
}
export function commentObj(id,issueNumber,overrides={}){
  return {
    id,issue_url:`${REPO_URL}/issues/${issueNumber}`,
    body:`comment ${id} body`,created_at:T1,updated_at:T1,
    user:{login:'octocat'},repository_url:REPO_URL,
    ...overrides,
  }
}
export function commitObj(shaValue,treeSha,message='commit message',parentShas=[],date=T1){
  return {
    sha:shaValue,
    commit:{message,tree:{sha:treeSha},committer:{date},author:{date}},
    parents:parentShas.map(p=>({sha:p})),
  }
}

export function reply(body,status=200,headers={}){
  return {status,headers:{...headers},body:typeof body==='string'?body:JSON.stringify(body)}
}

export function createFakeGithub(initial={}){
  const state={
    refs:{'heads/main':sha('head-1'),...(initial.refs??{})},
    commits:{...(initial.commits??{})},
    trees:{...(initial.trees??{})},
    compare:{...(initial.compare??{})},
    issues:[...(initial.issues??[])],
    pulls:[...(initial.pulls??[])],
    comments:[...(initial.comments??[])],
    deps:{blockedBy:{...(initial.deps?.blockedBy??{})},blocking:{...(initial.deps?.blocking??{})}},
    issue404:new Set(initial.issue404??[]),
    pull404:new Set(initial.pull404??[]),
    repoAccessible:true,
    calls:[],
  }
  function addCommit(shaValue,treeSha,message='msg',parentShas=[],date=T1){
    state.commits[shaValue]=commitObj(shaValue,treeSha,message,parentShas,date)
  }
  function paginate(items,url,extraParams={}){
    const perPage=Number(url.searchParams.get('per_page')??'30')||30
    const page=Number(url.searchParams.get('page')??'1')||1
    const start=(page-1)*perPage
    const slice=items.slice(start,start+perPage)
    const headers={}
    if(start+perPage<items.length){
      const next=new URLSearchParams({...extraParams,per_page:String(perPage),page:String(page+1)})
      headers.link=`<https://api.github.com${url.pathname}?${next.toString()}>; rel="next"`
    }
    return reply(slice,200,headers)
  }
  const transport=async rawPath=>{
    state.calls.push(rawPath)
    const url=new URL(rawPath,'https://api.github.com')
    const p=decodeURIComponent(url.pathname)
    if(state.intercept){
      const hit=state.intercept(url,rawPath,state)
      if(hit!==undefined&&hit!==null)return hit
    }
    if(!state.repoAccessible)return reply({message:'Not Found'},404)
    const prefix=`/repos/${REPO}`
    if(p.startsWith(prefix+'/git/ref/')){
      const key=p.slice((prefix+'/git/ref/').length)
      const value=state.refs[key]
      if(!value)return reply({message:'Not Found'},404)
      if(typeof value==='object')return reply(value)
      return reply({ref:'refs/'+key,object:{type:'commit',sha:value}})
    }
    if(p.startsWith(prefix+'/compare/')){
      const key=p.slice((prefix+'/compare/').length)
      const entry=state.compare[key]
      if(entry===undefined)return reply({message:'Not Found'},404)
      return typeof entry==='function'?entry(url,state):entry
    }
    if(p.startsWith(prefix+'/commits/')&&!p.slice((prefix+'/commits/').length).includes('/')){
      const target=p.slice((prefix+'/commits/').length)
      const c=state.commits[target]
      return c?reply(c):reply({message:'Not Found'},404)
    }
    if(p.startsWith(prefix+'/pulls/')){
      const n=Number(p.slice((prefix+'/pulls/').length))
      const pr=state.pulls.find(x=>x.number===n)
      if(!pr||state.pull404.has(n))return reply({message:'Not Found'},404)
      return reply(pr)
    }
    if(p===prefix+'/pulls'){
      const wanted=url.searchParams.get('state')??'open'
      const items=state.pulls.filter(pr=>wanted==='all'||pr.state===wanted)
      return paginate(items,url,{state:wanted})
    }
    if(p===prefix+'/issues/comments'){
      const since=url.searchParams.get('since')
      const items=state.comments.filter(c=>!since||c.updated_at>=since)
      return paginate(items,url,since?{since}:{})
    }
    if(p.startsWith(prefix+'/issues/comments/')){
      const id=Number(p.slice((prefix+'/issues/comments/').length))
      const c=state.comments.find(x=>x.id===id)
      return c?reply(c):reply({message:'Not Found'},404)
    }
    if(p.startsWith(prefix+'/issues/')){
      const rest=p.slice((prefix+'/issues/').length)
      const depMatch=/^(\d+)\/dependencies\/(blocked_by|blocking)$/.exec(rest)
      if(depMatch){
        const n=Number(depMatch[1]),kind=depMatch[2]==="blocked_by"?"blockedBy":"blocking"
        const nums=state.deps[kind][n]??[]
        const items=nums.map(num=>state.issues.find(i=>i.number===num)??issueObj(num))
        return paginate(items,url)
      }
      const cmMatch=/^(\d+)\/comments$/.exec(rest)
      if(cmMatch){
        const n=Number(cmMatch[1]),since=url.searchParams.get('since')
        const items=state.comments.filter(c=>c.issue_url===`${REPO_URL}/issues/${n}`&&(!since||c.updated_at>=since))
        return paginate(items,url,since?{since}:{})
      }
      const n=Number(rest)
      if(state.issue404.has(n))return reply({message:'Not Found'},404)
      const iss=state.issues.find(i=>i.number===n)
      if(iss)return reply(iss)
      const pr=state.pulls.find(x=>x.number===n)
      if(pr)return reply(prAsIssue(pr))
      return reply({message:'Not Found'},404)
    }
    if(p===prefix+'/issues'){
      const wanted=url.searchParams.get('state')??'open'
      const since=url.searchParams.get('since')
      const all=[...state.issues.map(i=>({...i})),...state.pulls.map(prAsIssue)]
      const items=all.filter(i=>(wanted==='all'||i.state===wanted)&&(!since||i.updated_at>=since))
      return paginate(items,url,{state:wanted,...(since?{since}:{})})
    }
    return reply({message:'Not Found'},404)
  }
  return {state,transport,addCommit}
}

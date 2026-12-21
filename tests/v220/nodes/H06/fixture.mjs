import {openStore,scratchHere} from '../H04/fixtures.mjs'
import {HOST_CORE} from '../../../../apps/tally-host/src/storage/index.ts'
import {PLANNING,createPlanner} from '../../../../apps/tally-host/src/planning/index.ts'
import {DESIGNS} from '../../../../apps/tally-host/src/designs/index.ts'
import {createGithub} from '../../../../apps/tally-host/src/adapters/github/index.ts'
export const tables=[...HOST_CORE,...DESIGNS,...PLANNING]
export function scenario(store,port,versionId='v2',repo='team/isolated',repoId=101){
  const target={projectId:'TallyProbe',versionId,phase:'implementation'}
  const key=taskId=>({...target,taskId})
  const spec=(id,...parents)=>({key:key(id),goal:'check-'+id,rev:1,dependsOn:parents.map(key),inputs:[],
    criteria:['observe'],expected:['receipt-'+id],executor:{mode:'agent',adapterId:'codex',profileRevision:1,
      capabilities:['edit'],writeSet:['src/'+id]}})
  const graph={...target,revision:1,policyRevision:1,upstreamDigests:['c'.repeat(64)],nodes:[spec('A01'),spec('A02','A01')]}
  const facts={...target,repo,repoId,actor:'author',head:'a'.repeat(40),rights:['read','draft','review','approve','freeze',
    'revise','requestReview','publish'],policyRevision:1,upstream:graph.upstreamDigests,unresolved:[],active:[],later:['testing'],
    mutationApproved:null,qualified:true}
  const source={documents:['Product','L2'],proposals:[],blueprints:[]}
  const bind=db=>createPlanner(db,()=>facts,()=>source,port)
  const host=bind(store)
  // These are test personas, never independent human endorsements.
  function design(kind){
    const d=host.docs
    facts.actor='author'
    const first=d.decide(kind,0,'revise','example',{kind,revision:1,content:'observe both directions',sources:['scenario'],
      criteria:['no replay'],head:facts.head})
    d.decide(kind,1,'requestReview','ready',first.digest)
    facts.actor='fixture-review'
    d.decide(kind,2,'review','matched',first.digest)
    facts.actor='fixture-owner'
    d.decide(kind,3,'approve','test only',first.digest)
    d.decide(kind,4,'freeze','test only',first.digest)
  }
  function draft(input=graph){facts.actor='author';return host.draftGraph(input,{exit:'A02'})}
  function review(p){
    facts.actor='fixture-review';host.review(p.digest,'verify readback')
    facts.actor='fixture-owner';host.approve(p.digest,'probe only')
  }
  function freeze(){const p=draft();review(p);return host.freezeGraph(p.digest).digest}
  async function nodes(d){
    for(const name of ['$version','A01','A02'])await host.publishTask(d,name)
  }
  return {facts,host,graph,source,bind,design,draft,review,freeze,nodes}
}
export async function fixture(t){
  const {directory,remove}=scratchHere()
  t.after(remove)
  const {store,other}=await openStore(directory,tables)
  const posts=[],issues=[],edges=[],mode={}
  const github=createGithub(async path=>{
    const [,n,dir,page]=path.match(/issues\/(\d+)\/dependencies\/(blocking|blocked_by).*page=(\d+)$/)
    if(mode.unreadable&&dir==='blocking')throw Error('down')
    const ids=edges.filter(([a,b])=>dir==='blocking'?a===+n:b===+n).map(([a,b])=>dir==='blocking'?b:a)
    const all=mode.half&&dir==='blocking'?[]:ids
    return {status:200,headers:{},body:JSON.stringify(all.map(number=>({number,state:'open',
      repository_url:'https://api.github.com/repos/team/isolated'})))}
  },{timeoutMs:75})
  const port={github,
    async list(repo,page){
      if(mode.broken&&page>1)throw Error('missing page')
      return {repoId:repo.repoId,items:issues.slice(page-1,page),next:page<issues.length}
    },
    async start(command){
      posts.push(command)
      if(mode.before)throw Error('before')
      const c=command.input
      if(c.kind==='edge')edges.push([c.blocker,c.blocked])
      else issues.push({...c,number:issues.length+1,id:500+issues.length,state:'open'})
      if(mode.lost)throw Error('lost')
      return {number:3}
    }}
  const f=scenario(store,port)
  f.design('Product');f.design('L2')
  return {...f,other,port,posts,issues,edges,mode}
}

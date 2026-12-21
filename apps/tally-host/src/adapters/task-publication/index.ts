// The adapter maps data only. H04 owns GitHub reads. H05 owns dispatch and recovery.
// A node response or a POST body cannot serve as a receipt for an edge.
type Repo={repo:string,repoId:number}
type Request=Repo&({kind:'issue',key:string,title:string,body:string}|{kind:'edge',blocked:number,blocker:number,blockerId:number})
const valid=(n:number)=>Number.isSafeInteger(n)&&n>0
export function toRequest(expected:Repo,input:Request){
  if(input.repo!==expected.repo||input.repoId!==expected.repoId||!valid(input.repoId)||
    !/^[a-zA-Z0-9-]+\/[a-zA-Z0-9_.-]+$/.test(input.repo)||/\/(?:\.|\.\.)$/.test(input.repo))throw Error('REPO')
  const path='/repos/'+expected.repo+'/issues'
  if(input.kind==='issue'){
    if(!/^[a-f0-9]{64}$/.test(input.key)||input.body!=='<!-- tally-plan '+input.key+' -->'||
      !input.title.trim()||input.title.length>256||/[\x00-\x1f\x7f]/.test(input.title))throw Error('ISSUE')
    return {method:'POST' as const,path,body:{title:input.title,body:input.body}}
  }
  if(input.kind!=='edge'||![input.blocked,input.blocker,input.blockerId].every(valid)||
    input.blocked===input.blocker)throw Error('EDGE')
  return {method:'POST' as const,path:path+'/'+input.blocked+'/dependencies/blocked_by',body:{issue_id:input.blockerId}}
}

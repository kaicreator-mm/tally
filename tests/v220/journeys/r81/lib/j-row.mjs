// R8.1 C12 (#780) structured J-result helpers with resilient per-check execution.

export function makeJRow({id,environment,sourceCategory,inputSummary,expected,observed,commands=[],exitCodes=[],pass=0,fail=0,skip=0,evidencePaths=[],status,gaps}){
  const st=status||(fail===0?'PASS':'FAIL')
  return {
    id,environment,sourceCategory,inputSummary,expected,observed,
    commands,exitCodes:exitCodes.length?exitCodes:[st==='PASS'?0:1],
    passFailSkip:{pass,fail,skip},
    evidencePaths,status:st,
    ...(gaps&&gaps.length?{gaps}:{}),
  }
}

export async function runSubChecks(list,ew,fileName){
  const out=[]
  for(const item of list){
    try{
      const detail=await item.fn()
      out.push({name:item.name,ok:true,expected:item.expected||'',detail:detail===undefined?'ok':detail})
    }catch(e){
      out.push({name:item.name,ok:false,expected:item.expected||'',error:String(e&&e.message?e.message:e).slice(0,1200)})
    }
  }
  const pass=out.filter(c=>c.ok).length,fail=out.length-pass
  const evidencePath=ew?ew.json(fileName,{file:fileName,total:out.length,pass,fail,checks:out}):null
  return {checks:out,pass,fail,skip:0,evidencePaths:evidencePath?[evidencePath]:[],summary:out.map(c=>({name:c.name,ok:c.ok,error:c.error}))}
}

export function assertThat(cond,msg){
  if(!cond)throw new Error(msg||'assertion failed')
}

// Summarize named browser checks strictly: a named check missing from the result is counted as failed.
export function browserCheckSubset(br,names){
  const all=br?.result?.checks||[]
  const items=[]
  for(const n of names){
    const found=all.find(c=>c.name===n)
    if(found)items.push({name:found.name,ok:!!found.ok,error:found.ok?undefined:JSON.stringify(found.detail).slice(0,600),detail:found.detail})
    else items.push({name:n,ok:false,error:'check missing from browser result (scenario error: '+JSON.stringify(all.find(c=>c.name==='scenario_fatal')?.detail||br?.exitCode)+')'})
  }
  const pass=items.filter(c=>c.ok).length,fail=items.length-pass
  return {items,pass,fail,skip:0}
}

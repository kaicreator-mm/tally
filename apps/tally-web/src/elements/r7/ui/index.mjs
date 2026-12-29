// Serializable projections. See ./browser for interactive mounting.
function reject(code){throw Object.assign(new TypeError(code),{code})}
function indexed(rows,max){
  if(!Array.isArray(rows)||rows.length>max)reject('BAD_ROWS')
  const ids=new Set()
  for(const row of rows){
    if(!row||typeof row.id!=='string'||!row.id.trim()||ids.has(row.id))reject('BAD_ID')
    ids.add(row.id)
  }
  return ids
}
const contains=(v,q)=>String(v).toLowerCase().includes(q.toLowerCase())
export function chatPage({messages,query=''}){
  indexed(messages,5000)
  if(typeof query!=='string'||messages.some(m=>!['user','assistant','system'].includes(m.role)||typeof m.text!=='string'))
    reject('BAD_MESSAGE')
  const visible=messages.filter(m=>contains(m.text,query)).map(({id,role,text})=>({id,role,text}))
  return {visible,total:messages.length}
}

export function dagPage(tasks){
  const ids=indexed(tasks,1000)
  const targets=new Map(tasks.map(t=>[t.id,[]]))
  const remaining=new Map()
  for(const task of tasks){
    const deps=task.dependsOn
    if(typeof task.label!=='string'||!['pending','running','done','failed'].includes(task.status)||
      !Array.isArray(deps)||deps.length>128||new Set(deps).size!==deps.length)reject('BAD_TASK')
    for(const dep of deps){
      if(!ids.has(dep))reject('MISSING_DEPENDENCY')
      targets.get(dep).push(task.id)
    }
    remaining.set(task.id,deps.length)
  }
  const byId=new Map(tasks.map(t=>[t.id,t]))
  const layers=[],ready=[],blocked=new Set()
  let wave=tasks.filter(t=>!remaining.get(t.id)).map(t=>t.id),count=0
  while(wave.length){
    layers.push(wave)
    const next=[]
    for(const id of wave){
      count++
      const t=byId.get(id)
      if(t.dependsOn.some(d=>byId.get(d).status!=='done'||blocked.has(d)))blocked.add(id)
      if(t.status==='pending'&&!blocked.has(id))ready.push(id)
      for(const child of targets.get(id)){
        remaining.set(child,remaining.get(child)-1)
        if(!remaining.get(child))next.push(child)
      }
    }
    wave=next
  }
  if(count!==tasks.length)reject('CYCLE')
  return {layers,ready,blocked:[...blocked]}
}

export function listPage({rows,columns,query='',sort='',descending=false,page=1,size=10}){
  indexed(rows,50000)
  if(!Array.isArray(columns)||!columns.length||columns.length>32||new Set(columns).size!==columns.length||
    columns.some(k=>typeof k!=='string'||!k.trim()||['__proto__','prototype','constructor'].includes(k))||typeof query!=='string'||typeof descending!=='boolean'||
    !Number.isSafeInteger(page)||page<1||!Number.isSafeInteger(size)||size<1||size>200||
    (sort!==''&&!columns.includes(sort)))reject('BAD_LIST')
  for(const row of rows)if(Object.values(row).some(v=>!['string','boolean'].includes(typeof v)&&!Number.isSafeInteger(v)))reject('BAD_ROW')
  const found=rows.filter(r=>!query||columns.some(k=>Object.hasOwn(r,k)&&contains(r[k],query)))
  if(sort)found.sort((a,b)=>{
    const x=a[sort]??'',y=b[sort]??''
    return (descending?-1:1)*(typeof x==='number'&&typeof y==='number'?x-y:
      String(x).localeCompare(String(y),'en',{numeric:true}))
  })
  const pages=Math.max(1,Math.ceil(found.length/size)),current=Math.min(page,pages)
  return {visible:found.slice((current-1)*size,current*size).map(row=>Object.fromEntries(
    ['id',...columns].map(k=>[k,Object.hasOwn(row,k)?row[k]:'']))),page:current,pages,total:found.length}
}

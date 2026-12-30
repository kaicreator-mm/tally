export function check(ok,code='INVALID_GRAPH'){
  if(!ok)throw Object.assign(new TypeError(code),{code})
}
export const id=x=>typeof x==='string'&&x.trim().length>0&&x.length<=256
export const record=x=>x!==null&&typeof x==='object'&&Object.getPrototypeOf(x)===Object.prototype
export function shape(x,required,optional=[]){
  check(record(x)&&required.every(k=>Object.hasOwn(x,k))&&
    Object.keys(x).every(k=>required.includes(k)||optional.includes(k)),'SHAPE')
}
export function reference(ref){
  shape(ref,['host','scope','graphId','revision'])
  check(Object.values(ref).every(id),'REF')
  return ref
}
// Plain JSON only. Reject lossy values before comparing a proposal or a receipt.
export function canonical(x){
  let budget=500000,chars=0
  function visit(v,depth){
    check(depth<=32&&--budget>=0,'LIMIT')
    if(typeof v==='string'){chars+=v.length;check(chars<=4194304,'LIMIT');return v}
    if(v===null||typeof v==='boolean'||Number.isFinite(v))return v
    if(Array.isArray(v)){
      check(v.length<=50000&&Object.keys(v).length===v.length,'LIMIT')
      return Array.from(v,a=>visit(a,depth+1))
    }
    check(record(v),'JSON')
    return Object.fromEntries(Object.keys(v).sort().map(k=>{
      check(k.length<=256,'LIMIT')
      return [k,visit(v[k],depth+1)]
    }))
  }
  const s=JSON.stringify(visit(x,0))
  check(s.length<=4194304,'LIMIT')
  return s
}
export const equal=(a,b)=>canonical(a)===canonical(b)
export function immutable(x){
  if(x&&typeof x==='object'){
    for(const v of Object.values(x))immutable(v)
    Object.freeze(x)
  }
  return x
}
export function graphIndex(input){
  const g=JSON.parse(canonical(input))
  shape(g,['schema','ref','sourceDigest','nodes','edges'])
  check(g.schema==='graph.v1'&&id(g.sourceDigest),'SCHEMA')
  reference(g.ref)
  check(Array.isArray(g.nodes)&&g.nodes.length<=10000&&Array.isArray(g.edges)&&g.edges.length<=40000,'LIMIT')
  const nodes=new Map(),edges=new Map(),ports=new Map(),up=new Map(),down=new Map(),used=new Set()
  for(const n of g.nodes){
    shape(n,['id','label','ports'])
    check(id(n.id)&&typeof n.label==='string'&&n.label.length<=2000&&Array.isArray(n.ports)&&n.ports.length<=256,'NODE')
    check(!nodes.has(n.id),'DUPLICATE_NODE')
    nodes.set(n.id,n);up.set(n.id,new Set());down.set(n.id,new Set())
    const byId=new Map()
    for(const p of n.ports){
      shape(p,['id','direction','typeRef','many'])
      check(id(p.id)&&id(p.typeRef)&&['in','out'].includes(p.direction)&&typeof p.many==='boolean'&&!byId.has(p.id),'PORT')
      byId.set(p.id,p)
    }
    ports.set(n.id,byId)
  }
  function endpoint(e,direction,data){
    shape(e,['node'],['port'])
    check(nodes.has(e.node),'DANGLING')
    if(!data){check(!Object.hasOwn(e,'port'),'PORT');return}
    const p=ports.get(e.node).get(e.port)
    check(p?.direction===direction,'PORT')
    check(p.many||!used.has(p),'CARDINALITY')
    used.add(p)
    return p.typeRef
  }
  const seen=new Set()
  for(const e of g.edges){
    shape(e,['id','kind','from','to'],['ruleRef'])
    check(id(e.id)&&['control','data','reference'].includes(e.kind)&&
      (!Object.hasOwn(e,'ruleRef')||id(e.ruleRef)),'EDGE')
    const signature=JSON.stringify([e.from,e.to,e.kind,e.ruleRef])
    check(!edges.has(e.id)&&!seen.has(signature),'DUPLICATE_EDGE')
    seen.add(signature);edges.set(e.id,e)
    check(endpoint(e.from,'out',e.kind==='data')===endpoint(e.to,'in',e.kind==='data'),'TYPE')
    if(e.kind!=='reference'){
      down.get(e.from.node).add(e.to.node)
      up.get(e.to.node).add(e.from.node)
    }
  }
  function walk(ids,direction='down'){
    check(['up','down'].includes(direction)&&Array.isArray(ids)&&ids.every(k=>nodes.has(k)),'NODE')
    const result=new Set(ids),links=direction==='down'?down:up
    for(const k of result)for(const next of links.get(k))result.add(next)
    return [...result]
  }
  function subgraph(ids){
    check(Array.isArray(ids)&&ids.every(k=>nodes.has(k)),'NODE')
    const set=new Set(ids)
    return {ref:g.ref,complete:false,nodes:g.nodes.filter(n=>set.has(n.id)),
      edges:g.edges.filter(e=>set.has(e.from.node)&&set.has(e.to.node))}
  }
  return {graph:immutable(g),nodes,edges,up,down,walk,subgraph}
}

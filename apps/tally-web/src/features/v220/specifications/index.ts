export type Spec={path:string,hash:string,review:string|null,sources:string[],tasks:string[],counterexamples:string[],content:string,approved:boolean}
export function files(list:Spec[]){
 const keys=new Set<string>()
 for(const f of list){
  if(keys.has(f.path)||f.path.includes('\\')||f.path.split('/').some(p=>!p||p==='.'||p==='..')||!/^[0-9a-f]{64}$/.test(f.hash))throw Error('PATH')
  keys.add(f.path)
 }
 return [...list].sort((a,b)=>a.path.localeCompare(b.path))
}
export function canPublish(list:Spec[],selection:string[],frozen:boolean){
 const set=files(list)
 return frozen===true&&new Set(selection).size===selection.length&&selection.every(path=>{
  const file=set.find(x=>x.path===path)
  return !!file&&file.review===file.hash&&file.approved===true&&!!file.sources.length&&!!file.tasks.length&&
    [...file.sources,...file.tasks].every(x=>x.trim().length>0)
 })
}

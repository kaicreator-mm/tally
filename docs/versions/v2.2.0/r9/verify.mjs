import {readFileSync} from 'node:fs'
function verify(dag) {
  const nodes = dag.nodes
  const ids = new Set(nodes.map(n => n.id))
  if (ids.size !== nodes.length || !ids.has('Z01')) throw Error('duplicate or missing terminal')
  const ancestors = new Map(), waves = [], paths = new Map()
  for (const n of nodes) {
    if (!n.title || !n.write.length || !n.acceptance || !n.steps || !n.test || !n.evidence) throw Error(n.id)
    if (new Set(n.dependsOn).size !== n.dependsOn.length || n.dependsOn.some(id => !ids.has(id))) throw Error(n.id)
    if ((n.id === 'A01') !== !n.dependsOn.length) throw Error('unexpected root ' + n.id)
  }
  while (ancestors.size < nodes.length) {
    const ready = nodes.filter(n => !ancestors.has(n.id) && n.dependsOn.every(id => ancestors.has(id)))
    if (!ready.length) throw Error('cycle')
    waves.push(ready.map(n => n.id))
    for (const n of ready) {
      ancestors.set(n.id,new Set(n.dependsOn.flatMap(id => [id,...ancestors.get(id)])))
      const best = n.dependsOn.map(id => paths.get(id)).sort((a,b) => b.length-a.length)[0] || []
      paths.set(n.id,[...best,n.id])
    }
  }
  if (ancestors.get('Z01').size !== nodes.length-1) throw Error('unreachable terminal')
  for (const a of nodes) for (const b of nodes) {
    if (a.id >= b.id || ancestors.get(a.id).has(b.id) || ancestors.get(b.id).has(a.id)) continue
    for (const p of a.write) for (const q of b.write)
      if (p === q || (q.endsWith('/') && p.startsWith(q)) || (p.endsWith('/') && q.startsWith(p))) throw Error([a.id,b.id,p,q].join(' '))
  }
  return {nodes:nodes.length,edges:nodes.reduce((s,n)=>s+n.dependsOn.length,0),waves,longestByNodes:paths.get('Z01')}
}
console.log(JSON.stringify(verify(JSON.parse(readFileSync(new URL('./tasks.json',import.meta.url),'utf8'))),null,2))

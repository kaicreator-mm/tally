import {graphIndex,check} from './graph.mjs'

// Iterative Kosaraju keeps long chains off the JS stack.
function diagnose(rest,down,up){
  const visited=new Set(),order=[],cycles=[],cyclic=new Set()
  for(const root of rest){
    if(visited.has(root))continue
    const stack=[[root,false]]
    while(stack.length){
      const [v,exit]=stack.pop()
      if(exit){order.push(v);continue}
      if(visited.has(v))continue
      visited.add(v);stack.push([v,true])
      for(const next of down.get(v))if(rest.has(next))stack.push([next,false])
    }
  }
  visited.clear()
  for(const root of order.reverse()){
    if(visited.has(root))continue
    const members=new Set([root])
    for(const v of members){
      visited.add(v)
      for(const next of up.get(v))if(rest.has(next)&&!visited.has(next))members.add(next)
    }
    if(members.size===1&&!down.get(root).has(root))continue
    for(const v of members)cyclic.add(v)
    const path=[],position=new Map()
    let v=root
    while(!position.has(v)){
      position.set(v,path.length);path.push(v)
      v=[...down.get(v)].find(k=>members.has(k))
    }
    cycles.push({members:[...members],path:[...path.slice(position.get(v)),v]})
  }
  return {cycles,blocked:[...rest].filter(v=>!cyclic.has(v))}
}

export function analyzeDag(input){
  const {nodes,up,down}=graphIndex(input)
  const degree=new Map([...up].map(([v,set])=>[v,set.size]))
  const layer=new Map(),layers=[],queue=[...nodes.keys()].filter(v=>!degree.get(v))
  for(const v of queue){
    for(const next of down.get(v)){
      degree.set(next,degree.get(next)-1)
      layer.set(next,Math.max(layer.get(next)??0,(layer.get(v)??0)+1))
      if(degree.get(next)===0)queue.push(next)
    }
  }
  const rest=new Set()
  for(const v of nodes.keys()){
    if(degree.get(v))rest.add(v)
    else (layers[layer.get(v)??0]??=[]).push(v)
  }
  return {valid:rest.size===0,layers,...diagnose(rest,down,up)}
}
export function validateDag(graph){
  const report=analyzeDag(graph)
  check(report.valid,'CYCLE')
  return report
}

import {check,id,record} from './graph.mjs'

const dimensions=['host','tenant','actor','kind','target']
export function bindScope(scope,authorize){
  check(record(scope)&&Object.keys(scope).length===dimensions.length&&dimensions.every(k=>Object.hasOwn(scope,k)),'SCOPE')
  const identity=Object.freeze(Object.fromEntries(dimensions.map(k=>[k,scope[k]])))
  check(Object.values(identity).every(id),'SCOPE')
  check(typeof authorize==='function','DENIED')
  return (key,op)=>{
    check(authorize(identity,key,op)===true,'DENIED')
    return identity
  }
}

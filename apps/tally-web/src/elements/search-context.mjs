import entries from './r3/index.json' with {type:'json'}
export const catalog={entries}
export const records=new Map(entries.map(e=>[e.id,e]))
export const CONTRACTS=Object.fromEntries(entries.flatMap(e=>[e.inputContract,e.outputContract]).map(k=>[k,true]))
export function reject(code){throw Object.assign(new Error(code),{code})}

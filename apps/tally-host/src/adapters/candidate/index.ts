// Deliberately separate the four capabilities. A draft operation cannot carry a merge payload.
export const order=['push','draft','review','merge'] as const
export type Action=typeof order[number]
export type Command={key:string,action:Action,seal:string,repoId:string,commit:string,tree:string}
export function candidatePort<T>(destinations:Record<Action,(command:Command)=>Promise<void>>,read:(command:Command)=>Promise<T|null>){
 function command(c:{digest:string,head:{repoId:string,commit:string,tree:string}},action:Action,key:string){
  if(!order.includes(action)||!key||!c.digest)throw Error('UNSUPPORTED_ACTION')
  const {repoId,commit,tree}=c.head
  return {repoId,commit,tree,key,action,seal:c.digest}
 }
 return {
  send:(...args:Parameters<typeof command>)=>{const msg=command(...args);return destinations[msg.action](msg)},
  lookup:(...args:Parameters<typeof command>)=>read(command(...args))
 }
}

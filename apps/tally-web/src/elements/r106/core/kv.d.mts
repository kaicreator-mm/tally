export type Scope={host:string,tenant:string,actor:string,kind:string,target:string}
export function memoryStorage(map:Map<string,string>,scope:Scope,authorize:(scope:Scope,key:string,op:string)=>boolean):{
 get(key:string):{found:boolean,value?:unknown},set(key:string,value:unknown):void,delete(key:string):boolean
}

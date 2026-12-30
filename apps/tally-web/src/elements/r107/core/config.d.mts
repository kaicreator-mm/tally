import type {memoryStorage} from './kv.mjs'
export function config<T extends object>(storage:ReturnType<typeof memoryStorage>,properties:Record<keyof T,object>,defaults:T,application:Partial<T>):{
 get<K extends keyof T>(key:K):{source:'default'|'application'|'user',value:T[K]}
 set<K extends keyof T>(key:K,value:T[K]):void
 reset(key:keyof T):boolean
}

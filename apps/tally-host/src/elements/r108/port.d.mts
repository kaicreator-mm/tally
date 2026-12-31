type Output={id:string,project:string,version:string,kind:string,label:string,sha:string}
export function findOutputs(actor:string,rows:Output[],query:string):{items:Output[],more:boolean}
export function outputManifest(row:Output&{body:string}):{manifest:unknown,ref:{sha256:string}}
export function preferencePatch(actor:string,input:unknown):{language:'zh-CN'|'en',background:'light'|'dark'|'system',agentConcurrency?:number}

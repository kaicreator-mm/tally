type Row={id:string,[key:string]:string|number|boolean}
export function listPage(input:{rows:Row[],columns:string[],query:string,sort:string,descending:boolean,page:number,size:number}):
 {visible:Row[],page:number,pages:number,total:number}
type Message={id:string,role:'system'|'assistant'|'user',text:string}
export function chatPage(input:{messages:Message[],query:string}):{visible:Message[],total:number}
export function dagPage(tasks:{id:string,label:string,status:'pending'|'done'|'running'|'failed',dependsOn:string[]}[]):
 {layers:string[][],blocked:string[],ready:string[]}

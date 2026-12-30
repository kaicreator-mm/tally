export function mountProgress(host:HTMLElement):{update:(id:string,state:{label:string,status:'running'|'completed'|'failed'})=>string,destroy:()=>void}

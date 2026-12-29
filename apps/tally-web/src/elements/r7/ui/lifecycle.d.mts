type Instance<T>={update:(model:T)=>void|string,destroy:()=>void}
export function controlledMount<T>(host:HTMLElement,factory:(host:HTMLElement,value:T,current:()=>boolean)=>Instance<T>,onFailure?:()=>void):{
 update(binding:string,model:T):string,destroy():void
}

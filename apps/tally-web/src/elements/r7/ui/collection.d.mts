type Channel='page'|'filteredCount'|'authorizedCount'
type Ticket=Readonly<{generation:number,sequence:number,channel:Channel,cursor:string|null}>
export function collection():{
 reset(q:{scope:string,authEpoch:string,filter:string,sort:string,timeZone:string,size:number,snapshot:string|null}):unknown
 request(channel?:Channel):Ticket
 accept(t:Ticket,value:unknown):boolean
 destroy():void
}
export function mountCollection<T>(host:HTMLElement,initial:T):{update(model:T):string,destroy():void}

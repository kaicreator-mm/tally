type Event={v:1,conversationId:string,id:string,sequence:number,senderId:string,type:string,payload:{text:string}}
export function messageStore(id:string):{merge(events:Event[]):Event[],messages():Event[],cursor():number}

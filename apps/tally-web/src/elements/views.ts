import {chatPage,listPage} from './r7/ui/index.mjs'

// Keep full objects and identifiers in the caller. Only display values enter the index.
export function pageOf<T>(rows:readonly T[],project:(row:T)=>Record<string,string|number|boolean>,
  query:string,sort:string,descending:boolean,page:number,size=12){
 const values=rows.map((row,i)=>({...project(row),id:String(i)}))
 const columns=Object.keys(values[0]??{}).filter(k=>k!=='id')
 if(!columns.length||rows.length>50000)return {items:rows,total:rows.length,page:1,pages:1,indexed:false}
 const result=listPage({rows:values,columns,query:query.trim(),sort,descending,page,size})
 return {...result,items:result.visible.map(r=>rows[Number(r.id)]),indexed:true}
}

export function matching<T extends {text:string}>(items:T[],query:string){
 if(!query.trim())return items
 const found:T[]=[]
 for(let start=0;start<items.length;start+=5000){
  const messages=items.slice(start,start+5000).map((m,i)=>({id:String(start+i),role:'system' as const,text:m.text}))
  for(const row of chatPage({messages,query:query.trim()}).visible)found.push(items[Number(row.id)])
 }
 return found
}

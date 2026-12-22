// The cursor of the lists of this module: where a page stopped. It carries the list it belongs
// to, so that the cursor of one list is no cursor of another, and it is not trusted: one that is
// not a cursor of this module, or of another list, reads from the head.
export type Cursor={list:string,after:number|string|[string,number]}
type Wire={v:1,list:string,after:number|string|[string,number]}
const isAfter=(value:unknown):value is Wire['after']=>typeof value==='number'&&Number.isSafeInteger(value)&&value>=0
  ||typeof value==='string'||(Array.isArray(value)&&value.length===2&&typeof value[0]==='string'&&Number.isSafeInteger(value[1])&&value[1]>=0)

export const encodeCursor=(cursor:Cursor):string=>Buffer.from(JSON.stringify({v:1,list:cursor.list,after:cursor.after}),'utf8').toString('base64url')
export function decodeCursor(value:unknown,list:string):Cursor['after']|null{
  if(typeof value!=='string'||value.length===0||value.length>4096||!/^[A-Za-z0-9_-]+$/.test(value))return null
  let parsed:unknown
  try{parsed=JSON.parse(Buffer.from(value,'base64url').toString('utf8'))}catch{return null}
  if(parsed===null||typeof parsed!=='object'||Array.isArray(parsed))return null
  const wire=parsed as Record<string,unknown>
  if(Object.keys(wire).sort().join(',')!=='after,list,v'||wire.v!==1||wire.list!==list||!isAfter(wire.after))return null
  return wire.after
}

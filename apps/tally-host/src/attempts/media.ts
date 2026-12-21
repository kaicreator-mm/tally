// What a browser may be given. An inline type is shown; an attachment type is only downloaded;
// anything else is refused at the archiving and again at the opening: what a browser would run, or
// turn into something that runs, is never kept as a previewable artifact. The content is judged
// against the type it claims while it is read, chunk by chunk.
export const INLINE_TYPES=['text/plain','text/markdown','text/csv','text/x-diff','text/x-patch','application/json','image/png','image/jpeg',
  'image/gif','image/webp','application/pdf'] as const
export const ATTACHMENT_TYPES=['application/zip','application/gzip','application/x-tar','application/octet-stream'] as const

export type Placed={inline:boolean,check:()=>ContentCheck}
// The content is not what its type says.
export class NotTheType extends Error {}
export interface ContentCheck{push(chunk:Uint8Array):void;end():void}

const TEXT=new Set<string>(['text/plain','text/markdown','text/csv','text/x-diff','text/x-patch','application/json'])
const ascii=(bytes:Uint8Array,text:string):boolean=>bytes.length>=text.length&&[...text].every((char,at)=>bytes[at]===char.charCodeAt(0))
const starts=(bytes:Uint8Array,signature:readonly number[]):boolean=>bytes.length>=signature.length&&signature.every((byte,at)=>bytes[at]===byte)
const concat=(head:Uint8Array,tail:Uint8Array):Uint8Array=>{
  const joined=new Uint8Array(head.byteLength+tail.byteLength)
  joined.set(head,0);joined.set(tail,head.byteLength)
  return joined
}
// How much of the start of the content a signature is judged on.
const SIGNATURES:Record<string,{bytes:number,judge:(prefix:Uint8Array)=>boolean}>={
  'image/png':{bytes:8,judge:prefix=>starts(prefix,[0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a])},
  'image/jpeg':{bytes:3,judge:prefix=>starts(prefix,[0xff,0xd8,0xff])},
  'image/gif':{bytes:6,judge:prefix=>ascii(prefix,'GIF87a')||ascii(prefix,'GIF89a')},
  'image/webp':{bytes:12,judge:prefix=>ascii(prefix,'RIFF')&&ascii(prefix.slice(8),'WEBP')},
  'application/pdf':{bytes:5,judge:prefix=>ascii(prefix,'%PDF-')},
  'application/zip':{bytes:4,judge:prefix=>starts(prefix,[0x50,0x4b,0x03,0x04])||starts(prefix,[0x50,0x4b,0x05,0x06])||starts(prefix,[0x50,0x4b,0x07,0x08])},
  'application/gzip':{bytes:2,judge:prefix=>starts(prefix,[0x1f,0x8b])},
  'application/x-tar':{bytes:262,judge:prefix=>ascii(prefix.slice(257,262),'ustar')},
}
// Text is decoded strictly as UTF-8 while it is read; a blank byte is not text; JSON must parse.
// A sequence the strict decoder refuses, cut off at the end or malformed, is not text either.
const textCheck=(json:boolean):ContentCheck=>{
  const decoder=new TextDecoder('utf-8',{fatal:true})
  let text=''
  const take=(chunk:Uint8Array,stream:boolean):string=>{
    try{return decoder.decode(chunk,{stream})}catch{throw new NotTheType('not UTF-8')}
  }
  return {
    push(chunk){for(const byte of chunk)if(byte===0)throw new NotTheType('a blank byte in text');text+=take(chunk,true)},
    end(){text+=take(new Uint8Array(),false);if(json){try{JSON.parse(text)}catch{throw new NotTheType('not JSON')}}},
  }
}
const signatureCheck=(signature:{bytes:number,judge:(prefix:Uint8Array)=>boolean}):ContentCheck=>{
  let prefix=new Uint8Array(),judged=false
  // Judged once enough of the start is in hand, and at the end whatever came: a content shorter
  // than its signature is not what the type says either.
  const judge=(all:boolean)=>{
    if(judged||(!all&&prefix.byteLength<signature.bytes))return
    judged=true
    if(!signature.judge(prefix))throw new NotTheType('not what the type says')
  }
  return {
    push(chunk){
      if(prefix.byteLength>=signature.bytes)return
      const room=signature.bytes-prefix.byteLength
      prefix=concat(prefix,chunk.byteLength>room?chunk.subarray(0,room):chunk)
      judge(false)
    },
    end(){judge(true)},
  }
}

// Where a media type may be shown, and the check its content must pass; null for a type the host
// does not keep, which is refused before anything is read.
export function placed(mediaType:string):Placed|null{
  if(TEXT.has(mediaType))return {inline:true,check:()=>textCheck(mediaType==='application/json')}
  const signature=SIGNATURES[mediaType]
  if(signature!==undefined)return {inline:(INLINE_TYPES as readonly string[]).includes(mediaType),check:()=>signatureCheck(signature)}
  return (ATTACHMENT_TYPES as readonly string[]).includes(mediaType)?{inline:false,check:()=>({push(){},end(){}})}:null
}

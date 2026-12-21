import {createServer} from 'node:http'
import {readFileSync,realpathSync,statSync} from 'node:fs'
import {extname,resolve,sep} from 'node:path'
import type {Host} from '../entry.ts'
import type {Request} from '../ports/index.ts'
const types:Record<string,string>={'.css':'text/css','.js':'application/javascript','.html':'text/html','.svg':'image/svg+xml'}
export function serveWeb(host:Host,web?:string){
 const root=web?realpathSync.native(web):null
 return createServer(async(req,res)=>{
  res.setHeader('Cache-Control','no-store')
  res.setHeader('X-Content-Type-Options','nosniff')
  res.setHeader('Content-Security-Policy',"default-src 'self'; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; object-src 'none'")
  try{
   if(!req.url?.startsWith('/')||req.url.startsWith('//')||!['GET','POST','DELETE'].includes(req.method??''))throw Error()
   const url=new URL(req.url,'http://localhost')
   if(!url.pathname.startsWith('/api/v1/')){
    const path=url.pathname
    if(root&&req.method==='GET'&&(path==='/'||path.startsWith('/app/'))){
     const part=path==='/'||path==='/app/'?'index.html':path.slice(5)
     const file=realpathSync.native(resolve(root,part)),mime=types[extname(file)]
     if(mime&&file.startsWith(root+sep)&&statSync(file).isFile()){
      res.writeHead(200,{'Content-Type':mime+';charset=utf-8'});res.end(readFileSync(file));return
     }
    }
    res.writeHead(404);res.end();return
   }
   const chunks:Buffer[]=[]
   let size=0
   for await(const c of req){
    size+=c.length
    if(size>2*1024*1024){res.writeHead(413);res.end();return}
    chunks.push(c)
   }
   if(size&&(req.method==='GET'||!/^application\/json(?:;|$)/i.test(req.headers['content-type']??'')))throw Error()
   const input:Request={method:req.method as Request['method'],path:url.pathname}
   if(req.headers.cookie)input.cookie=req.headers.cookie
   if(req.headers.origin)input.origin=req.headers.origin
   const csrf=req.headers['x-csrf-token']
   if(typeof csrf==='string')input.csrf=csrf
   if(size)input.body=JSON.parse(Buffer.concat(chunks).toString())
   if(url.search){
    if(req.method!=='GET'||new Set(url.searchParams.keys()).size!==url.searchParams.size)throw Error()
    Object.assign(input,{query:Object.fromEntries(url.searchParams)})
   }
   const reply=await host.handle(input)
   const json=JSON.stringify(reply.body)
   res.writeHead(reply.status,{'Content-Type':'application/json;charset=utf-8',...reply.headers});res.end(json)
  }catch{res.writeHead(400);res.end()}
 })
}

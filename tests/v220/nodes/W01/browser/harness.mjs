// A loopback mount of the W01 shell for a real browser: the Web app served by Vite from its sources
// under /app/, and /api/v1/ mapped onto the real host (`createHost`) over the in-memory ports the host
// tests use. It is a test mount, not the production wiring (I01 maps HTTP onto the host); nothing here
// is part of the app. Accounts are not copied in: the first account is claimed through the page.
//
//   node tests/v220/nodes/W01/browser/harness.mjs        prints the origin and serves until stopped
//
// Scripting, for the checks that need a host that is slow, down, or has forgotten the session:
//   POST /__w01  {"op":"hold","path":"/api/v1/projects/<id>/versions"}   answer that path only once released
//   POST /__w01  {"op":"release","path":...}
//   POST /__w01  {"op":"down"} / {"op":"up"}                            the API cannot be reached / can be
//   POST /__w01  {"op":"odd","on":true|false}                          the session is answered outside the contract
//   POST /__w01  {"op":"expire"}                                       every session is forgotten by the host
//   POST /__w01  {"op":"seed","password":"..."}                         the first account makes projects P and Q
//   GET  /__w01                                                       what the host holds and what was asked of it
import {createServer as createHttpServer} from 'node:http'
import {createRequire} from 'node:module'
import {dirname,join} from 'node:path'
import {fileURLToPath,pathToFileURL} from 'node:url'
import {loadPassword,setup} from '../../H01/fixtures.mjs'

const here=dirname(fileURLToPath(import.meta.url))
const web=join(here,'../../../../../apps/tally-web')

const held=new Map()
let down=false
// While set, the session is answered outside the contract, as a host of another version might.
let odd=false
const asked=[]
const json=(res,status,body)=>{
  res.writeHead(status,{'content-type':'application/json','cache-control':'no-store'})
  res.end(JSON.stringify(body))
}
const read=async req=>{
  const chunks=[]
  for await(const chunk of req)chunks.push(chunk)
  return Buffer.concat(chunks).toString('utf8')
}

export async function start(){
  const server=createHttpServer()
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve))
  const origin='http://127.0.0.1:'+server.address().port
  const {scryptHasher}=await loadPassword()
  const {host,memory}=await setup({origin,hasher:scryptHasher()})
  const require=createRequire(join(web,'package.json'))
  const {createServer}=await import(pathToFileURL(require.resolve('vite')).href)
  const vite=await createServer({root:web,logLevel:'warn',server:{middlewareMode:true}})

  // HTTP onto the host's `handle`, as the contract routes are registered: the cookie and the
  // anti-forgery and origin headers as the page sent them, the body as JSON.
  const api=async(req,res,url)=>{
    if(down){res.destroy();return}
    if(odd&&url.pathname==='/api/v1/session'&&req.method==='GET'){
      await read(req)
      asked.push({method:req.method,path:url.pathname,status:200,code:'(outside the contract)'})
      return json(res,200,{user:'someone'})
    }
    const wait=held.get(url.pathname)
    if(wait!==undefined)await wait
    let body
    const text=await read(req)
    if(text!==''){try{body=JSON.parse(text)}catch{body=undefined}}
    const request={method:req.method,path:url.pathname}
    if(req.headers.origin!==undefined)request.origin=req.headers.origin
    if(req.headers.cookie!==undefined)request.cookie=req.headers.cookie
    if(req.headers['x-csrf-token']!==undefined)request.csrf=req.headers['x-csrf-token']
    if(body!==undefined)request.body=body
    const reply=await host.handle(request)
    asked.push({method:req.method,path:url.pathname,status:reply.status,code:reply.body?.error?.code})
    const headers={'content-type':'application/json','cache-control':'no-store'}
    const set=(reply.headers?.['set-cookie']??[]).flat()
    if(set.length>0)headers['set-cookie']=set
    res.writeHead(reply.status,headers)
    res.end(JSON.stringify(reply.body))
  }

  // The first account makes two projects, each bound and holding versions, through the host's commands.
  const seed=async password=>{
    const jar={}
    const send=async(method,path,body)=>{
      const request={method,path,origin}
      if(jar.cookie!==undefined)request.cookie=jar.cookie
      if(body!==undefined){request.body=body;if(jar.csrf!==undefined)request.csrf=jar.csrf}
      const reply=await host.handle(request)
      const set=(reply.headers?.['set-cookie']??[]).flat()[0]
      if(set)jar.cookie=set.split(';')[0]
      if(reply.body?.session?.csrfToken!==undefined)jar.csrf=reply.body.session.csrfToken
      if(reply.status>=400)throw new Error(path+' answered '+reply.status+' '+reply.body?.error?.code)
      return reply.body
    }
    await send('POST','/api/v1/session',{name:'owner',password})
    const made={}
    for(const letter of ['P','Q']){
      const commandId=letter.toLowerCase()
      const projectId=(await send('POST','/api/v1/projects',{schemaVersion:1,commandId:'create-'+commandId,scope:{kind:'GLOBAL'},
        expectedRevision:0,action:'createProject',payload:{name:letter}})).evidenceRefs[0]
      // The repository and the root the binding names, as the host's tests register them.
      memory.register('repo-'+commandId,'root-'+commandId+'-1')
      await send('POST',`/api/v1/projects/${projectId}/bindings`,{schemaVersion:1,commandId:'bind-'+commandId,
        scope:{kind:'PROJECT',projectId,versionId:null},expectedRevision:0,action:'bindProject',
        payload:{repoId:'repo-'+commandId,rootRef:'root-'+commandId+'-1',executor:'local-builder',environment:'windows'}})
      const versions=[]
      for(const [canonicalVersion,expectedRevision] of (letter==='P'?[['v1',1],['D2',2]]:[['v1',1]])){
        // The host names the version it made in the first evidence reference of its receipt.
        const receipt=await send('POST',`/api/v1/projects/${projectId}/versions`,{schemaVersion:1,commandId:'version-'+commandId+'-'+canonicalVersion,
          scope:{kind:'PROJECT',projectId,versionId:null},expectedRevision,action:'createVersion',payload:{canonicalVersion}})
        versions.push({versionId:receipt.evidenceRefs[0],canonicalVersion})
      }
      made[letter]={projectId,name:letter,versions}
    }
    return made
  }

  const control=async(req,res,url)=>{
    if(url.pathname!=='/__w01')return false
    if(req.method==='GET'){
      const projects=[...memory.rows.sources.get('local').values()]
      json(res,200,{origin,accounts:memory.rows.accounts.size,sessions:memory.rows.sessions.size,
        projects:projects.map(project=>({projectId:project.projectId,name:project.name,
          versions:[...(memory.rows.versions.get(project.projectId)?.keys()??[])]})),
        asked})
      return true
    }
    const op=JSON.parse((await read(req))||'{}')
    if(op.op==='hold'){
      let release
      held.set(op.path,new Promise(resolve=>{release=resolve}))
      held.set(op.path+'#release',release)
    }else if(op.op==='release'){held.get(op.path+'#release')?.();held.delete(op.path);held.delete(op.path+'#release')}
    else if(op.op==='down')down=true
    else if(op.op==='up')down=false
    else if(op.op==='odd')odd=op.on===true
    else if(op.op==='expire')memory.rows.sessions.clear()
    else if(op.op==='seed'){json(res,200,{made:await seed(op.password)});return true}
    else{json(res,400,{error:'unknown op'});return true}
    json(res,200,{ok:true})
    return true
  }

  server.on('request',async(req,res)=>{
    try{
      const url=new URL(req.url,origin)
      if(await control(req,res,url))return
      if(url.pathname.startsWith('/api/'))return await api(req,res,url)
      vite.middlewares(req,res)
    }catch(error){
      json(res,500,{error:String(error?.message??error)})
    }
  })
  const close=async()=>{await vite.close();server.closeAllConnections();await new Promise(resolve=>server.close(resolve))}
  return {origin,url:origin+'/app/',close,memory,host}
}

if (process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url){
  const {url}=await start()
  process.stdout.write('W01_BROWSER_MOUNT '+url+'\n')
}

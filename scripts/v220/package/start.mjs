import {fileURLToPath} from 'node:url'
import {join,resolve,sep} from 'node:path'
import {mkdirSync,realpathSync,openSync,closeSync,unlinkSync} from 'node:fs'
import {verify} from './integrity.mjs'
const root=realpathSync.native(fileURLToPath(new URL('../../../',import.meta.url)))
const [mode,location,port,pin]=process.argv.slice(2)
if(process.versions.node.split('.')[0]!=='24'||!['init','open'].includes(mode)||!location||
 !/^[1-9]\d{3,4}$/.test(port)||+port<1024||+port>65535||process.argv.length!==6)throw Error('USAGE')
verify(root,pin)
const directory=resolve(location)
if(directory===root||directory.startsWith(root+sep)||root.startsWith(directory+sep))throw Error('DATA_PATH')
if(mode==='init'){
 if(realpathSync.native(resolve(directory,'..'))!==resolve(directory,'..'))throw Error('ALIAS')
 mkdirSync(directory,{mode:0o700})
}
if(realpathSync.native(directory)!==directory)throw Error('ALIAS')
const {registerRoutes,registerMigrations,serveWeb}=await import('../../../apps/tally-host/src/routes/index.ts')
const {CUTOVER,initialize,writer,readState}=await import('../../../apps/tally-host/src/cutover/index.ts')
const {createNew,openKnown}=await import('../../../apps/tally-host/src/storage/index.ts')
const lock=join(directory,'writer.lock')
const fd=openSync(lock,'wx',0o600)
let store,closed=false
function finish(){
 if(closed)return
 closed=true
 store?.close();closeSync(fd);unlinkSync(lock)
}
try{
 const result=(mode==='init'?createNew:openKnown)({directory,namespace:'tally',migrations:[...registerMigrations(),...CUTOVER]})
 if(result.kind!=='opened')throw Error(result.reason)
 store=result.store
 const generation=mode==='init'?initialize(store,pin):readState(store)
 if(generation.mode!=='ACTIVE'||generation.build!==pin)throw Error('FENCED')
 const origin='http://127.0.0.1:'+port
 const host=registerRoutes(writer(store,generation),{origin})
 const server=serveWeb(host,join(root,'web'))
 server.on('error',e=>{finish();console.error(e.code);process.exitCode=1})
 const stop=()=>server.close(finish)
 process.once('SIGINT',stop)
 process.once('SIGTERM',stop)
 // Closing piped stdin gives test runners a graceful cross-platform shutdown.
 if(!process.stdin.isTTY){process.stdin.on('end',stop);process.stdin.resume()}
 server.listen(Number(port),'127.0.0.1',()=>console.log(JSON.stringify({origin,pin,generation:generation.generation})))
}catch(e){finish();throw e}

import {candidate} from '../src/elements/find.mjs'
const q=process.argv.slice(2).join(' ').trim()
if(!q||q.length>512){
 console.log(JSON.stringify({ok:false,error:q?'QUERY_TOO_LONG':'QUERY_REQUIRED'}))
 process.exitCode=2
}else console.log(JSON.stringify({ok:true,...candidate(q)}))

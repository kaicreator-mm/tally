// Deliberately benign child for the Linux signal test. No external operations.
import {spawn} from 'node:child_process'
import {appendFileSync,writeFileSync,readFileSync} from 'node:fs'
if(process.argv[2]==='parent'){
  const child=spawn(process.execPath,['--permission','--allow-fs-write=src/A','--allow-fs-read=src/A',process.argv[1],'child'],
    {stdio:'ignore',env:{}})
  writeFileSync('src/A/pid',String(child.pid))
  child.on('exit',()=>process.exit())
}else{
  const probe=fn=>{try{fn();return false}catch(e){return e.code==='ERR_ACCESS_DENIED'}}
  writeFileSync('src/A/probes',JSON.stringify([probe(()=>readFileSync('private-marker')),
    probe(()=>writeFileSync('protected','probe')),probe(()=>spawn(process.execPath,['-v'])),!process.env.FIXTURE_SECRET]))
  setInterval(()=>appendFileSync('src/A/count','.'),15)
}

import {isAbsolute} from 'node:path'
import {execute,requireValid,validate} from './process.mjs'

// OpenSSH sends one string to the remote login shell. Quote every POSIX word.
const quote=s=>"'"+s.replaceAll("'","'\\''")+"'"
export function ssh({host,config,executable='ssh',maxOutput}){
  requireValid(typeof host==='string'&&/^[a-zA-Z0-9_][a-zA-Z0-9_.-]*$/.test(host))
  requireValid(config===undefined||typeof config==='string'&&isAbsolute(config))
  const options=['-T','-o','BatchMode=yes','-o','StrictHostKeyChecking=yes',
    ...(config?['-F',config]:[]),'--',host]
  async function run(input,signal){
    const {program,args,cwd,env,stdin,timeoutMs}=validate(input)
    requireValid(!program.startsWith('-')&&!program.includes('=')&&(cwd===undefined||cwd.startsWith('/')))
    const words=[...Object.entries(env).map(([k,v])=>k+'='+v),program,...args]
    const command=(cwd?'cd '+quote(cwd)+' && ':'')+'exec env -- '+words.map(quote).join(' ')
    return execute(executable,[...options,command],{stdin,timeoutMs},signal,maxOutput,true)
  }
  return {run,check:signal=>run({program:'true'},signal)}
}

export {local} from './local.mjs'
export {ssh} from './ssh.mjs'

function lookup(targets,key){
  if(typeof key!=='string'||!targets.has(key))throw Error('UNKNOWN_TARGET')
  return targets.get(key)
}
export async function check(targets,{target},signal){
  return lookup(targets,target).check(signal)
}
export async function run(targets,{target,...request},signal){
  return lookup(targets,target).run(request,signal)
}

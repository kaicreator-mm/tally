import {createHash} from 'node:crypto'
import {fail} from './local.mjs'
export {local} from './local.mjs'
export {rclone} from './rclone.mjs'

function lookup(endpoints,key){
  if(typeof key!=='string'||!endpoints.has(key))fail('UNKNOWN_ENDPOINT')
  return endpoints.get(key)
}
export const stat=(endpoints,{endpoint,path})=>lookup(endpoints,endpoint).stat(path)
export const list=(endpoints,{endpoint,path})=>lookup(endpoints,endpoint).list(path)
export const read=(endpoints,{endpoint,path})=>lookup(endpoints,endpoint).read(path)
export const write=(endpoints,{endpoint,path,data})=>lookup(endpoints,endpoint).write(path,data)

export async function hash(endpoints,ref){
  const digest=createHash('sha256')
  for await(const chunk of read(endpoints,ref))digest.update(chunk)
  return digest.digest('hex')
}
export async function verify(endpoints,{sha256,...ref}){
  if(typeof sha256!=='string'||!/^[0-9a-f]{64}$/i.test(sha256))fail('INVALID_DIGEST')
  return await hash(endpoints,ref)===sha256.toLowerCase()
}
export async function copy(endpoints,{source,target}){
  const digest=createHash('sha256')
  let bytes=0
  async function* measured(){
    for await(const chunk of read(endpoints,source)){
      bytes+=chunk.byteLength
      digest.update(chunk)
      yield chunk
    }
  }
  const receipt=await write(endpoints,{...target,data:measured()})
  const sha256=digest.digest('hex')
  // A trusted provider may already have performed full destination readback.
  const actual=receipt?.verifiedSha256??await hash(endpoints,target)
  if(actual!==sha256)fail('INTEGRITY')
  return {bytes,sha256}
}

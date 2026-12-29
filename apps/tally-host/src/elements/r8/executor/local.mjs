import {execute,validate} from './process.mjs'
export function local({maxOutput}={}){
  async function run(input,signal){
    const request=validate(input)
    return execute(request.program,request.args,{...request,env:{...process.env,...request.env}},signal,maxOutput)
  }
  return {run,check:signal=>run({program:process.execPath,args:['-e','0']},signal)}
}

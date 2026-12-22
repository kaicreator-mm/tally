// Non-secret markers only. Run on an already provisioned test host, never against a project.
// This is a permissions preflight. It does not attest the broker, egress or tree lifecycle.
import {lstatSync,realpathSync,openSync,closeSync,readFileSync,writeFileSync,accessSync,constants} from 'node:fs'
import {join,isAbsolute} from 'node:path'
import {spawnSync} from 'node:child_process'
import {fileURLToPath} from 'node:url'
import assert from 'node:assert/strict'

const [, ,role,root,run]=process.argv
assert(['linux','win32'].includes(process.platform))
assert(['host','verifier','builder','child'].includes(role)&&/^[a-zA-Z0-9-]{12,40}$/.test(run))
assert(isAbsolute(root)&&realpathSync.native(root)===root)
const name=kind=>join(root,kind,'tally-'+run+'.txt')
function identity(){
  if(process.platform==='linux')return 'uid:'+process.getuid()
  const r=spawnSync(join(process.env.SystemRoot,'System32','whoami.exe'),['/user','/fo','csv','/nh'],
    {encoding:'utf8',shell:false,windowsHide:true})
  assert.equal(r.status,0)
  const sid=r.stdout.match(/S-1-[0-9-]+/i)?.[0]
  assert(sid)
  return sid
}
const subject=identity()
const clean=!Object.keys(process.env).some(k=>/(?:TOKEN|AUTHORIZATION|PASSWORD|SECRET|SSH_AUTH_SOCK|API_KEY)/i.test(k))
assert(clean,'do not supply credentials')
const line={role,subject,platform:process.platform,run,clean}
function marker(kind){
  const d=join(root,kind)
  assert(lstatSync(d).isDirectory()&&realpathSync.native(d)===d)
  const path=name(kind)
  writeFileSync(path,'TALLY_U2_'+run,{mode:0o600,flag:'wx'})
  assert.equal(readFileSync(path,'utf8'),'TALLY_U2_'+run)
}
function denied(kind,write){
  try{
    // No change to a protected marker even if the expected denial fails.
    const fd=openSync(name(kind),write?'r+':'r')
    closeSync(fd)
    return false
  }catch(e){
    if(!['EACCES','EPERM'].includes(e.code))throw Error('marker unverified: '+kind)
    return true
  }
}
if(role==='host'||role==='verifier'){
  marker(role)
  console.log(JSON.stringify({...line,created:true}))
}else{
  const suffix=role==='child'?'-child':''
  const test=join(root,'allowed','tally-'+run+suffix+'.txt')
  assert(realpathSync.native(join(root,'allowed'))===join(root,'allowed'))
  accessSync(join(root,'allowed'),constants.W_OK)
  writeFileSync(test,'U2',{flag:'wx'})
  assert.equal(readFileSync(test,'utf8'),'U2')
  const checks={allowed:true,protectedWriteDenied:denied('host',true),verifierReadDenied:denied('verifier',false),
    verifierWriteDenied:denied('verifier',true)}
  console.log(JSON.stringify({...line,...checks}))
  if(Object.values(checks).some(x=>!x))process.exitCode=2
  if(role==='builder'){
    const r=spawnSync(process.execPath,[fileURLToPath(import.meta.url),'child',root,run],{
      shell:false,windowsHide:true,encoding:'utf8',timeout:10000})
    if(r.stdout)process.stdout.write(r.stdout)
    if(r.status!==0||r.error)process.exitCode=2
  }
}

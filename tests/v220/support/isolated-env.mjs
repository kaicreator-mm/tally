// Environment for isolated test children: never forward credentials or the operator's profile.
// Windows browsers need a few non-secret OS variables and a resolvable local AppData directory,
// so those are keep-listed while APPDATA/LOCALAPPDATA/USERPROFILE point at the disposable root.
import {mkdirSync} from 'node:fs'
import {join} from 'node:path'

const WINDOWS_OS_VARS=[
 'SystemRoot','SystemDrive','WINDIR','COMPUTERNAME','COMSPEC','ProgramData',
 'ProgramFiles','ProgramFiles(x86)','CommonProgramFiles','CommonProgramFiles(x86)'
]

export function isolatedEnv(root,source=process.env){
 const env={PATH:source.PATH,HOME:root,TEMP:root,TMP:root}
 if(process.platform==='win32'){
  for(const key of WINDOWS_OS_VARS)if(source[key]!==undefined)env[key]=source[key]
  Object.assign(env,{APPDATA:join(root,'AppData','Roaming'),LOCALAPPDATA:join(root,'AppData','Local'),USERPROFILE:root})
  mkdirSync(env.APPDATA,{recursive:true})
  mkdirSync(env.LOCALAPPDATA,{recursive:true})
 }
 return env
}

export function pythonCommand(source=process.env){
 return source.PYTHON??(process.platform==='win32'?'python':'python3')
}

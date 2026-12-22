// On Windows a loaded native addon holds its file open until the process exits, so an in-process
// staged run cannot remove its temporary tree. Resolve the identical native package from the
// repository checkout there; the staged tree stays intact and is still verified by its pin.
import {registerHooks} from 'node:module'

const hostPackage=new URL('../../../apps/tally-host/package.json',import.meta.url).href

export function stageNativeFromRepo(){
 if(process.platform!=='win32')return
 registerHooks({resolve(specifier,context,nextResolve){
  if(specifier==='@photostructure/sqlite'||specifier.startsWith('@photostructure/sqlite/'))return nextResolve(specifier,{...context,parentURL:hostPackage})
  return nextResolve(specifier,context)
 }})
}

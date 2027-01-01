import {canonical,parseManifestJSON} from '../extensions.ts'
import type {ArtifactPin} from '../extensions.ts'
import type {Result} from '../values.ts'
import {id,requireValue,revision} from '../values.ts'
import {PURPOSES,ROLES,artifacts,digest,invalid,literal,parsed,record,sha256,strings} from './common.ts'
import type {Digest,Purpose,Role} from './common.ts'

export type SourceLockInput={
  schemaVersion:1,project:string,version:string,artifacts:ArtifactPin[],licenseScope:string,reviewDigest:Digest,
  purposes:Purpose[],roles:Role[],directions:string[],familyDigest:Digest,orderingVersion:string,filteringVersion:string,
  loaderVersion:string,denominators:{raw:number,families:number,directed:number}
}
export type SourceLock=SourceLockInput&{lock:Digest}

function body(x:unknown):SourceLockInput{
  const o=record(x,'schemaVersion project version artifacts licenseScope reviewDigest purposes roles directions familyDigest orderingVersion filteringVersion loaderVersion denominators')
  requireValue(o.schemaVersion===1,'schemaVersion')
  const d=record(o.denominators,'raw families directed','denominators')
  const raw=revision(d.raw,'denominators.raw'),families=revision(d.families,'denominators.families'),directed=revision(d.directed,'denominators.directed')
  requireValue(raw>=families&&families>0&&directed>=families,'denominators')
  const pins=artifacts(o.artifacts,'artifacts')
  const purposes=strings(o.purposes,'purposes').map(v=>literal(v,PURPOSES,'purposes'))
  const roles=strings(o.roles,'roles').map(v=>literal(v,ROLES,'roles'))
  const project=id(o.project,'project'),version=id(o.version,'version')
  requireValue(pins.every(p=>p.project===project&&p.version===version),'artifacts.project')
  requireValue(pins.every(p=>roles.includes(p.role as Role)&&purposes.includes(p.purpose as Purpose)),'artifacts.role')
  requireValue(roles.every(r=>pins.some(p=>p.role===r))&&purposes.every(p=>pins.some(a=>a.purpose===p)),'artifacts.role')
  requireValue(!purposes.includes('FIT')||pins.some(p=>p.purpose==='FIT'),'artifacts')
  return {schemaVersion:1,project,version,artifacts:pins,
    licenseScope:id(o.licenseScope,'licenseScope'),reviewDigest:digest(o.reviewDigest,'reviewDigest'),purposes,roles,
    directions:strings(o.directions,'directions'),familyDigest:digest(o.familyDigest,'familyDigest'),
    orderingVersion:id(o.orderingVersion,'orderingVersion'),filteringVersion:id(o.filteringVersion,'filteringVersion'),
    loaderVersion:id(o.loaderVersion,'loaderVersion'),denominators:{raw,families,directed}}
}
export function createSourceLock(x:unknown):SourceLock{
  const value=body(x)
  return {...value,lock:sha256({type:'R11.SourceLock',value})}
}
export function parseSourceLock(x:unknown):Result<SourceLock>{
  const structural=parsed(()=>{
    const o=record(x,'schemaVersion project version artifacts licenseScope reviewDigest purposes roles directions familyDigest orderingVersion filteringVersion loaderVersion denominators lock')
    const {lock,...rest}=o
    return {...body(rest),lock:digest(lock,'lock')}
  })
  if(!structural.ok)return structural
  const {lock,...rest}=structural.value
  const expected=sha256({type:'R11.SourceLock',value:body(rest)})
  return expected===structural.value.lock?structural:invalid('lock')
}
export function parseSourceLockJSON(text:string):Result<SourceLock>{
  try{return parseSourceLock(parseManifestJSON(text))}
  catch{return invalid('$')}
}
export function sourceLockCanonical(x:SourceLock){return canonical(x)}

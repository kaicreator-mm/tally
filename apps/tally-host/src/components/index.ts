import {createHash} from 'node:crypto'
import {canonicalJson,parseTaskKey} from '../../../../packages/tally-contracts/src/teams/index.ts'
import type {TaskKey} from '../../../../packages/tally-contracts/src/teams/index.ts'
import type {Store} from '../storage/store.ts'
import {migration} from '../storage/migrations.ts'

export const COMPONENTS=[migration('components/1',tx=>{
  tx.run('CREATE TABLE component_locks(project TEXT NOT NULL,version TEXT NOT NULL,revision INTEGER NOT NULL,'+
    'record TEXT NOT NULL,PRIMARY KEY(project,version,revision))',[])
  tx.run('CREATE TABLE component_digests(project TEXT NOT NULL,source TEXT NOT NULL,name TEXT NOT NULL,'+
    'release TEXT NOT NULL,digest TEXT NOT NULL,PRIMARY KEY(project,source,name,release))',[])
}),migration('components/2',tx=>{
  tx.run('CREATE TABLE component_impacts(project TEXT NOT NULL,version TEXT NOT NULL,revision INTEGER NOT NULL,'+
    'record TEXT NOT NULL,digest TEXT NOT NULL,PRIMARY KEY(project,version,revision))',[])
})]
type Scope={projectId:string,versionId:string}
type Version={name:string,version:string}
type Pin=Version&{source:string,digest:string}
type Release=Pin&{runtimes:string[],dependencies:Version[]}
type Change=Scope&Version&{expectedRevision:number}
export type Catalog=Scope&{runtime:string,access:'read'|'write',claim:string|null,revision:number,
  allowedSources:string[],releases:Release[],consumers:{key:TaskKey,components:string[]}[]}
export type LockRevision=Scope&{revision:number,roots:Version[],pins:Pin[],previous:string|null,digest:string}
type Impact=Scope&{revision:number,lockDigest:string,previous:string|null,previewDigest:string,affected:TaskKey[]}
type Resolver=(subject:string,scope:Scope)=>Catalog|null
const hash=(x:unknown)=>createHash('sha256').update(canonicalJson(x)).digest('hex')
const check=(test:unknown,code:string)=>{if(!test)throw new Error(code)}
const same=(a:Scope,b:Scope)=>a.projectId===b.projectId&&a.versionId===b.versionId
const order=(a:Version,b:Version)=>a.name<b.name?-1:a.name>b.name?1:0
const historical='SELECT digest FROM component_digests WHERE project=? AND source=? AND name=? AND release=?'
const pinKey=(project:string,p:Pin)=>[project,p.source,p.name,p.version]
const safe=(v:string)=>typeof v==='string'&&v.length>0&&v.length<201&&!/[\s\u0000-\u001f]/.test(v)

// The catalog and live claim come from trusted ports. The request contains no source, bytes or grant.
export function createComponents(store:Store,resolve:Resolver){
  function catalog(subject:string,s:Scope){
    const value=resolve(subject,{projectId:s.projectId,versionId:s.versionId})
    if(!value||!['read','write'].includes(value.access)||!same(s,value)||!safe(subject)||!safe(s.projectId)||!safe(s.versionId))throw new Error('SCOPE')
    return value
  }
  function listComponents(subject:string,s:Scope,name?:string){
    const c=catalog(subject,s)
    return c.releases.filter(r=>c.allowedSources.includes(r.source)&&(name===undefined||name===r.name))
      .map(r=>({name:r.name,version:r.version,source:r.source,digest:r.digest,
        compatible:r.runtimes.includes(c.runtime),dependencies:r.dependencies.map(d=>({name:d.name,version:d.version}))}))
  }
  function readLock(subject:string,s:Scope,revision?:number):LockRevision|null{
    catalog(subject,s)
    return stored(s,revision)
  }
  function stored(s:Scope,revision?:number):LockRevision|null{
    const rows=store.select<{record:string}>('SELECT record FROM component_locks WHERE project=? AND version=?'+
      (revision===undefined?' ORDER BY revision DESC LIMIT 1':' AND revision=?'),
      revision===undefined?[s.projectId,s.versionId]:[s.projectId,s.versionId,revision],1)
    if(!rows[0])return null
    const lock=JSON.parse(rows[0].record) as LockRevision
    const {digest,...rest}=lock
    check(same(s,lock)&&digest===hash(rest)&&(revision===undefined||lock.revision===revision),'CORRUPT_LOCK')
    return lock
  }
  // A downstream reader must consume the frozen impact, never recompute it from a later catalog.
  function readImpact(subject:string,s:Scope,revision:number):Impact|null{
    catalog(subject,s)
    check(Number.isSafeInteger(revision)&&revision>0,'REVISION')
    const lock=stored(s,revision)
    if(!lock)return null
    const row=store.select<{record:string,digest:string}>(
      'SELECT record,digest FROM component_impacts WHERE project=? AND version=? AND revision=?',
      [s.projectId,s.versionId,revision],1)[0]
    if(!row)throw new Error('MISSING_IMPACT')
    const impact=JSON.parse(row.record) as Impact
    check(hash(impact)===row.digest&&same(s,impact)&&impact.revision===revision&&
      impact.lockDigest===lock.digest&&impact.previous===lock.previous&&
      Array.isArray(impact.affected)&&impact.affected.every(k=>parseTaskKey(k).ok&&same(k,s)),'CORRUPT_IMPACT')
    return impact
  }
  function previewPin(subject:string,change:Change){
    return preview(subject,change,catalog(subject,change))
  }
  function preview(subject:string,change:Change,c:Catalog){
    const {name,version,projectId,versionId}=change
    const old=stored(change)
    check((old?.revision??0)===change.expectedRevision,'REVISION')
    const roots=[...(old?.roots??[]).filter(x=>x.name!==name),{name,version}].sort(order)
    const pins=new Map<string,Pin>(),visiting=new Set<string>()
    function include(v:Version){
      check(safe(v.name)&&safe(v.version),'INVALID_COMPONENT')
      const found=pins.get(v.name)
      if(found){
        check(found.version===v.version,'CONFLICT')
        check(!visiting.has(v.name),'CYCLE')
        return
      }
      const matches=c.releases.filter(x=>x.name===v.name&&x.version===v.version)
      const r=matches[0]
      if(!r||matches.length!==1)throw new Error('RESOLUTION')
      check(c.allowedSources.includes(r.source)&&safe(r.source)&&/^[a-f0-9]{64}$/.test(r.digest),'SOURCE')
      check(r.runtimes.includes(c.runtime),'INCOMPATIBLE')
      const saved=store.select<{digest:string}>(historical,pinKey(projectId,r),1)[0]
      const known=old?.pins.find(x=>x.name===r.name&&x.version===r.version)
      check((!saved||saved.digest===r.digest)&&(!known||known.source===r.source&&known.digest===r.digest),'DRIFT')
      visiting.add(v.name)
      pins.set(v.name,{name:v.name,version:v.version,source:r.source,digest:r.digest})
      for(const dep of r.dependencies)include(dep)
      visiting.delete(v.name)
    }
    for(const item of roots)include(item)
    const previous=old?.digest??null
    const lock={projectId,versionId,revision:change.expectedRevision+1,roots,pins:[...pins.values()].sort(order),previous}
    const changed=new Set<string>()
    for(const item of [...lock.pins,...old?.pins??[]]){
      if(canonicalJson(pins.get(item.name)??null)!==canonicalJson(old?.pins.find(p=>p.name===item.name)??null))changed.add(item.name)
    }
    const affected=c.consumers.filter(x=>x.components.some(k=>changed.has(k))).map(x=>{
      check(same(x.key,change)&&parseTaskKey(x.key).ok,'SCOPE')
      return structuredClone(x.key)
    })
    const digest=hash({lock,subject,affected,claim:c.claim,catalogRevision:c.revision,runtime:c.runtime})
    return {...lock,affected,digest}
  }
  function lockComponent(subject:string,change:Change,previewDigest:string):LockRevision{
    const snap=store.snapshot(),c=catalog(subject,change)
    check(snap.status==='writable'&&c.access==='write'&&c.claim&&safe(c.claim),'CLAIM')
    const {affected,digest,...data}=preview(subject,change,c)
    check(digest===previewDigest,'PREVIEW')
    const lock={...data,digest:hash(data)}
    const result=store.transact(snap.revision,tx=>{
      for(const pin of data.pins){
        const values=pinKey(data.projectId,pin)
        tx.run('INSERT OR IGNORE INTO component_digests(project,source,name,release,digest) VALUES(?,?,?,?,?)',[...values,pin.digest])
        const old=tx.get(historical,values) as {digest:string}|undefined
        check(old?.digest===pin.digest,'DRIFT')
      }
      tx.run('INSERT INTO component_locks(project,version,revision,record) VALUES(?,?,?,?)',
        [lock.projectId,lock.versionId,lock.revision,JSON.stringify(lock)])
      const event:Impact={projectId:lock.projectId,versionId:lock.versionId,revision:lock.revision,
        previous:lock.previous,lockDigest:lock.digest,previewDigest:digest,affected}
      tx.run('INSERT INTO component_impacts(project,version,revision,record,digest) VALUES(?,?,?,?,?)',
        [event.projectId,event.versionId,event.revision,JSON.stringify(event),hash(event)])
      return lock
    })
    if(result.kind!=='applied')throw new Error('REVISION')
    return result.value
  }
  return {listComponents,previewPin,lockComponent,readLock,readImpact}
}

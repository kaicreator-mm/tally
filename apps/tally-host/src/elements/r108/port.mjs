import {DatabaseSync} from 'node:sqlite'
import {sqliteRecords} from './core/record.mjs'
import {sqliteSearch} from './core/search.mjs'
import {config} from './core/config.mjs'
import {memoryStorage} from './core/kv.mjs'
import {artifactCodec} from './exchange/manifest.mjs'
import {inspect} from './artifact/index.mjs'

const identity=(actor,kind,target)=>({host:'tally',tenant:'local',actor,kind,target})
const preferences={
 language:{type:'string',enum:['zh-CN','en']},
 background:{type:'string',enum:['system','light','dark']},
 agentConcurrency:{type:'integer',min:1,max:6}
}
// Validate only the supplied patch. The account store owns persistence and revision checks.
export function preferencePatch(actor,{language,background,agentConcurrency}){
 const store=memoryStorage(new Map(),identity(actor,'preferences','account'),
  (s,key)=>s.actor===actor&&Object.hasOwn(preferences,key))
 const draft=config(store,preferences,{language:'zh-CN',background:'system',agentConcurrency:3})
 draft.set('language',language)
 draft.set('background',background)
 if(agentConcurrency!==undefined)draft.set('agentConcurrency',agentConcurrency)
 return {language:draft.get('language').value,background:draft.get('background').value,
  ...(agentConcurrency===undefined?{}:{agentConcurrency:draft.get('agentConcurrency').value})}
}

const fields=['project','version','kind','label','sha']
const schema={type:'object',properties:Object.fromEntries(fields.map(key=>[key,{type:'string',required:true}]))}
// Only metadata from the current grant-filtered SQL snapshot enters this request-local index.
export function findOutputs(actor,rows,query){
 const db=new DatabaseSync(':memory:')
 let index
 try{
  const records=sqliteRecords(db,identity(actor,'outputs','delivered'),
   (s,_,op)=>s.actor===actor&&['list','create','get'].includes(op),schema)
  records.list({limit:1})
  db.exec('BEGIN')
  for(const row of rows)records.create(row.id,Object.fromEntries(fields.map(k=>[k,row[k]])))
  db.exec('COMMIT')
  index=sqliteSearch(records,fields,{maxRows:10000})
  index.refresh()
  const hits=index.find(query,{limit:51})
  return {items:hits.slice(0,50).map(({id,value})=>({id,...value})),more:hits.length>50}
 }finally{index?.close();db.close()}
}

// The descriptor refers to the exact UTF-8 export, never to model weights or a local path.
export function outputManifest({project,version,id,kind,sha,body}){
 const path=kind+(kind==='dataset'?'.jsonl':'.txt')
 const header={schema:'domain-artifact/v2',packageId:id,handoffId:id,direction:'outbox',peer:'tally',
  scope:{projectId:project,versionId:version},source:{kind:kind==='dataset'?'dataset':'document',id,version:sha}}
 const {manifest}=artifactCodec.buildManifest({header,files:[{path,kind,sha256:sha,bytes:Buffer.byteLength(body)}]})
 const result=inspect({},manifest)
 return {manifest:result.manifest,ref:result.ref}
}

// Dependency-free SQLite Store used only when the pinned Domain Harness package is not installed
// in a source-only CI checkout. It implements the same synchronous Store contract over Node 24's
// built-in node:sqlite so C01 still exercises real SQLite transactions and cross-process reopen.
import {existsSync,mkdirSync} from 'node:fs'
import {join} from 'node:path'
import {DatabaseSync} from 'node:sqlite'

function revisionOf(db){
 const row=db.prepare('SELECT revision FROM test_store_state WHERE id=1').get()
 return Number(row?.revision??0)
}
function paths(options){
 if(!/^[a-z0-9][a-z0-9._-]{0,63}$/.test(options.namespace))throw Error('INVALID_NAMESPACE')
 return join(options.directory,`${options.namespace}.sqlite`)
}
function txOf(db){
 return {
  get(sql,parameters=[]){return db.prepare(sql).get(...parameters)},
  run(sql,parameters=[]){
   const result=db.prepare(sql).run(...parameters)
   return {changes:Number(result.changes),lastInsertRowid:Number(result.lastInsertRowid)}
  },
 }
}
function openStore(db,path,namespace){
 let live=true
 const snapshot=()=>({storeId:'r11-c01-test',namespace,generation:1,revision:live?revisionOf(db):0,schema:[],status:'writable'})
 return {
  path,
  evidencePath:path+'.test-evidence',
  snapshot(){
   if(!live)throw Error('CLOSED')
   return snapshot()
  },
  select(sql,parameters,limit){
   if(!live)throw Error('CLOSED')
   const rows=db.prepare(sql).all(...parameters)
   if(rows.length>limit)throw Error('LIMIT')
   return rows
  },
  transact(expectedRevision,work){
   if(!live)return {kind:'refused',reason:'CLOSED'}
   db.exec('BEGIN IMMEDIATE')
   try{
    const here=revisionOf(db)
    if(here!==expectedRevision){
     db.exec('ROLLBACK')
     return {kind:'conflict',snapshot:snapshot()}
    }
    const value=work(txOf(db))
    if(value&&typeof value.then==='function'){
     db.exec('ROLLBACK')
     return {kind:'refused',reason:'ASYNC_WORK'}
    }
    db.prepare('UPDATE test_store_state SET revision=? WHERE id=1').run(here+1)
    db.exec('COMMIT')
    return {kind:'applied',value,snapshot:snapshot()}
   }catch(error){
    try{db.exec('ROLLBACK')}catch{}
    if(/^SQLITE_CONSTRAINT/.test(String(error?.code??error?.message??'')))return {kind:'conflict',snapshot:snapshot()}
    throw error
   }
  },
  close(){if(live){live=false;db.close()}},
 }
}
export function createTestStore(options){
 const path=paths(options)
 if(existsSync(path))return {kind:'refused',reason:'STORE_EXISTS'}
 mkdirSync(options.directory,{recursive:true})
 const db=new DatabaseSync(path)
 try{
  db.exec('CREATE TABLE test_store_state(id INTEGER PRIMARY KEY, revision INTEGER NOT NULL)')
  db.prepare('INSERT INTO test_store_state(id,revision) VALUES(1,0)').run()
  const tx=txOf(db)
  for(const item of options.migrations)item.apply(tx)
 }catch(error){db.close();throw error}
 return {kind:'opened',store:openStore(db,path,options.namespace)}
}
export function openTestStore(options){
 const path=paths(options)
 if(!existsSync(path))return {kind:'isolated',reason:'DATABASE_MISSING',snapshot:null}
 let db
 try{db=new DatabaseSync(path)}catch{return {kind:'isolated',reason:'DATABASE_UNREADABLE',snapshot:null}}
 try{revisionOf(db)}catch{db.close();return {kind:'isolated',reason:'DATABASE_UNREADABLE',snapshot:null}}
 return {kind:'opened',store:openStore(db,path,options.namespace)}
}

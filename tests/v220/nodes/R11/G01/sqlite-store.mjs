// Minimal node:sqlite Store for G01 Host tests (same synchronous Store contract as C01 test-store).
import {existsSync,mkdirSync} from 'node:fs'
import {join} from 'node:path'
import {DatabaseSync} from 'node:sqlite'

const revisionOf=db=>Number(db.prepare('SELECT revision FROM test_store_state WHERE id=1').get()?.revision??0)
const txOf=db=>({
 get(sql,parameters=[]){return db.prepare(sql).get(...parameters)},
 run(sql,parameters=[]){
  const result=db.prepare(sql).run(...parameters)
  return {changes:Number(result.changes),lastInsertRowid:Number(result.lastInsertRowid)}
 },
})
function openStore(db,path,namespace){
 let live=true
 const snapshot=()=>({storeId:'r11-g01-test',namespace,generation:1,revision:live?revisionOf(db):0,schema:[],status:'writable'})
 return {
  path,evidencePath:path+'.evidence',
  snapshot(){if(!live)throw Error('CLOSED');return snapshot()},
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
    if(here!==expectedRevision){db.exec('ROLLBACK');return {kind:'conflict',snapshot:snapshot()}}
    const value=work(txOf(db))
    if(value&&typeof value.then==='function'){db.exec('ROLLBACK');return {kind:'refused',reason:'ASYNC_WORK'}}
    db.prepare('UPDATE test_store_state SET revision=? WHERE id=1').run(here+1)
    db.exec('COMMIT')
    return {kind:'applied',value,snapshot:snapshot()}
   }catch(error){
    try{db.exec('ROLLBACK')}catch{}
    const code=String(error?.code??''),message=String(error?.message??'')
    if(/^SQLITE_CONSTRAINT/.test(code)||(code==='ERR_SQLITE_ERROR'&&/constraint failed/i.test(message))||
       /SQLITE_CONSTRAINT|UNIQUE constraint failed|PRIMARY KEY must be unique/i.test(message))
     return {kind:'conflict',snapshot:snapshot()}
    throw error
   }
  },
  close(){if(live){live=false;db.close()}},
 }
}
function dbPath(directory,namespace='tally'){return join(directory,`${namespace}.sqlite`)}
export function createTestStore({directory,namespace='tally',migrations}){
 const path=dbPath(directory,namespace)
 if(existsSync(path))return {kind:'refused',reason:'STORE_EXISTS'}
 mkdirSync(directory,{recursive:true})
 const db=new DatabaseSync(path)
 try{
  db.exec('CREATE TABLE test_store_state(id INTEGER PRIMARY KEY, revision INTEGER NOT NULL)')
  db.prepare('INSERT INTO test_store_state(id,revision) VALUES(1,0)').run()
  for(const item of migrations)item.apply(txOf(db))
 }catch(error){db.close();throw error}
 return {kind:'opened',store:openStore(db,path,namespace)}
}
export function openTestStore({directory,namespace='tally'}){
 const path=dbPath(directory,namespace)
 if(!existsSync(path))return {kind:'isolated',reason:'DATABASE_MISSING',snapshot:null}
 let db
 try{db=new DatabaseSync(path);revisionOf(db)}catch{try{db?.close()}catch{};return {kind:'isolated',reason:'DATABASE_UNREADABLE',snapshot:null}}
 return {kind:'opened',store:openStore(db,path,namespace)}
}

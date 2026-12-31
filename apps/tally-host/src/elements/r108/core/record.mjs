import {randomUUID} from 'node:crypto'
import {bindScope} from './scope.mjs'
import {canonical,check,id} from './graph.mjs'
import {validateFields,validateSchema} from './fields.mjs'

// Authorization covers a whole collection per operation, including list.
// Use the insertion sequence for seek pagination and an independent token for CAS.
export function sqliteRecords(db,scope,authorize,schema){
  const grant=bindScope(scope,authorize)
  const rule=structuredClone(schema)
  check(rule?.type==='object','SCHEMA')
  validateSchema(rule,{})
  let initialized=false
  function access(op){
    const space=canonical(grant(null,op))
    if(!initialized){
      db.exec(`CREATE TABLE IF NOT EXISTS de_records_v1(
        seq INTEGER PRIMARY KEY AUTOINCREMENT, space TEXT NOT NULL,
        name TEXT NOT NULL, version TEXT NOT NULL, payload TEXT NOT NULL,
        UNIQUE(space,name));
        CREATE INDEX IF NOT EXISTS de_records_page ON de_records_v1(space,seq)`)
      initialized=db.isTransaction===false
    }
    return space
  }
  function name(key){
    check(id(key),'KEY')
    return canonical(key)
  }
  function decode(row){
    return {id:JSON.parse(row.name),version:row.version,value:validateFields(rule,JSON.parse(row.payload))}
  }
  function write(key,value,expected,op){
    const space=access(op),encoded=name(key)
    const payload=canonical(validateFields(rule,value)),version=randomUUID()
    if(op==='create'){
      const result=db.prepare('INSERT INTO de_records_v1(space,name,version,payload) VALUES(?,?,?,?) ON CONFLICT(space,name) DO NOTHING')
        .run(space,encoded,version,payload)
      check(result.changes===1,'DUPLICATE')
    }else{
      check(id(expected),'VERSION')
      const result=db.prepare('UPDATE de_records_v1 SET version=?,payload=? WHERE space=? AND name=? AND version=?')
        .run(version,payload,space,encoded,expected)
      check(result.changes===1,'STALE')
    }
    return {id:key,version,value:JSON.parse(payload)}
  }
  return Object.freeze({
    create:(key,value)=>write(key,value,null,'create'),
    update:(key,version,value)=>write(key,value,version,'update'),
    get(key){
      const space=access('get')
      const row=db.prepare('SELECT * FROM de_records_v1 WHERE space=? AND name=?').get(space,name(key))
      return row?decode(row):null
    },
    delete(key,version){
      const space=access('delete')
      check(id(version),'VERSION')
      check(db.prepare('DELETE FROM de_records_v1 WHERE space=? AND name=? AND version=?')
        .run(space,name(key),version).changes===1,'STALE')
    },
    list({after=0,limit=25}={}){
      check(Number.isSafeInteger(after)&&after>=0&&Number.isInteger(limit)&&limit>=1&&limit<=100,'PAGE')
      const space=access('list')
      const rows=db.prepare('SELECT * FROM de_records_v1 WHERE space=? AND seq>? ORDER BY seq LIMIT ?')
        .all(space,after,limit+1)
      return {items:rows.slice(0,limit).map(decode),next:rows.length>limit?rows[limit-1].seq:null}
    }
  })
}

import {DatabaseSync} from 'node:sqlite'
import {check,id} from './graph.mjs'

const normalize=text=>text.normalize('NFC').toLowerCase()

// One ephemeral index per scoped Record facade. Never return cached payloads.
export function sqliteSearch(records,fields,{maxRows=50000,maxBytes=33554432}={}){
  check(Array.isArray(fields)&&fields.length>0&&fields.every(id),'FIELDS')
  check([maxRows,maxBytes].every(n=>Number.isSafeInteger(n)&&n>0),'LIMIT')
  const keys=[...new Set(fields)]
  let db,closed=false
  function refresh(){
    check(!closed,'CLOSED')
    const next=new DatabaseSync(':memory:')
    try{
      // JavaScript owns case folding; SQLite must not add extra Unicode folds.
      next.exec("CREATE VIRTUAL TABLE docs USING fts5(name UNINDEXED,version UNINDEXED,body,tokenize='trigram case_sensitive 1')")
      const insert=next.prepare('INSERT INTO docs VALUES(?,?,?)')
      let after=0,count=0,bytes=0
      do{
        const page=records.list({after,limit:100})
        for(const row of page.items){
          check(++count<=maxRows,'LIMIT')
          const texts=[]
          for(const field of keys){
            if(!Object.hasOwn(row.value,field))continue
            const text=row.value[field]
            check(typeof text==='string'&&text.isWellFormed()&&!text.includes('\0'),'TEXT')
            const normalized=normalize(text)
            bytes+=Buffer.byteLength(normalized)
            check(bytes<=maxBytes,'LIMIT')
            texts.push(normalized)
          }
          insert.run(JSON.stringify(row.id),row.version,texts.join('\n'))
        }
        after=page.next
      }while(after!==null)
      db?.close()
      db=next
      return count
    }catch(error){next.close();throw error}
  }
  function find(query,{limit=25}={}){
    check(!closed&&db,closed?'CLOSED':'NOT_READY')
    check(id(query)&&query.isWellFormed()&&!/[\0\r\n]/.test(query),'QUERY')
    check(Number.isInteger(limit)&&limit>=1&&limit<=100,'LIMIT')
    // Recheck list permission even on a miss. A cached hit additionally needs get.
    records.list({limit:1})
    const term=normalize(query)
    const short=[...term].length<3
    const sql='SELECT name,version FROM docs WHERE '+(short?'instr(body,?)>0':'body MATCH ?')+' ORDER BY rowid'
    const literal=short?term:'"'+term.replaceAll('"','""')+'"'
    const hits=[]
    for(const item of db.prepare(sql).iterate(literal)){
      const row=records.get(JSON.parse(item.name))
      if(row?.version===item.version)hits.push(row)
      if(hits.length===limit)break
    }
    return hits
  }
  return Object.freeze({refresh,find,close(){if(!closed){db?.close();closed=true}}})
}

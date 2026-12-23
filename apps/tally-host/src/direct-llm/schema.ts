// The stored facts of the direct LLM provider: one row per project with the name, the URL, the
// model, the revision, whether a key is available and where it lives, and the receipt of the check
// the save was bound to. The key value itself is never a column; it lives in the secrets directory.
import {migration} from '../storage/migrations.ts'
import type {Migration} from '../storage/migrations.ts'

export type DirectLlmRecord={project:string,name:string,url:string,model:string,revision:number,
 has_key:number,key_source:string,check:string}

export const DIRECT_LLM:Migration=migration('direct-llm/1',tx=>{
 tx.run('CREATE TABLE direct_llm(project TEXT NOT NULL PRIMARY KEY,name TEXT NOT NULL,url TEXT NOT NULL,'
  +'model TEXT NOT NULL,revision INTEGER NOT NULL,has_key INTEGER NOT NULL,key_source TEXT NOT NULL,"check" TEXT NOT NULL)',[])
})

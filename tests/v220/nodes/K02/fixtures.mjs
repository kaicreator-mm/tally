// Shared helpers for the K02 tests.
import assert from 'node:assert/strict'
import {dirname,join} from 'node:path'
import {fileURLToPath,pathToFileURL} from 'node:url'
export {vendored} from '../K01/fixtures.mjs'
export const pkg=join(dirname(fileURLToPath(import.meta.url)),'../../../../packages/tally-engineering-business')
export const load=async()=>await import(pathToFileURL(join(pkg,'src/knowledge/query/index.ts')).href)
export const loadImport=async()=>await import(pathToFileURL(join(pkg,'src/knowledge/import/index.ts')).href)
export const ok=(result)=>{assert.equal(result.ok,true,JSON.stringify(result));return result.value}
export const refused=(result,path)=>assert.deepEqual(result,{ok:false,error:{code:'INVALID_INPUT',path,retryable:false}})
export const DOMAINS=Array.from({length:11},(_,i)=>'K'+String(i+1).padStart(2,'0'))
export const PLENTY={maxVisited:5000}

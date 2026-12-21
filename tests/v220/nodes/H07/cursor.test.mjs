// The cursor: opaque on the wire, bound to the snapshot of the query and the authorization it was
// issued under, carrying the position after the last row of the page. Anything that is not a
// cursor of this index — altered, truncated, of another version — decodes to nothing.
import test from 'node:test'
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {D0,load} from './fixtures.mjs'

const {canonicalJson}=await import('../../../../packages/tally-contracts/src/teams/index.ts')
const {encodeCursor,decodeCursor}=await load('task-index/cursor.ts')
const cursor={snapshot:'a'.repeat(64),position:[D0,'id_p','id_v1','implementation','A02']}
// The seal as the module computes it, over the content it seals.
const sumOf=(wire)=>createHash('sha256').update(canonicalJson(wire)).digest('hex').slice(0,16)
const sealed=(content,sum=sumOf(content))=>Buffer.from(JSON.stringify({...content,sum})).toString('base64url')

test('a cursor encodes its snapshot and its position, and decodes to exactly them',async()=>{
  const wire=encodeCursor(cursor)
  assert.equal(typeof wire,'string')
  assert.deepEqual(decodeCursor(wire),cursor)
  assert.equal(encodeCursor(cursor),wire,'the same cursor encodes the same way')
  // A task with no time is a position too: the last rows of every page are ordered by key alone.
  const untimed={snapshot:'b'.repeat(64),position:[null,'id_p','id_v1','implementation','N01']}
  assert.deepEqual(decodeCursor(encodeCursor(untimed)),untimed)
})
test('a cursor is an opaque identifier as the contract judges one: no blank, no separator, no control character',async()=>{
  const wire=encodeCursor(cursor)
  assert.deepEqual([wire.length>16,/^[A-Za-z0-9_-]+$/.test(wire)],[true,true])
  assert.equal(wire.includes('='),false,'no padding: the wire form is the URL-safe alphabet')
})
test('anything that is not a cursor of this index decodes to nothing: garbage, emptiness, other values, an altered or truncated cursor',async()=>{
  for(const bad of ['not-a-cursor','','AAAA','{"v":1}',null,undefined,5,{v:1},[],Buffer.from('{"v":1,"s":"x","p":[]}').toString('base64url')])
    assert.equal(decodeCursor(bad),null,JSON.stringify(bad)??String(bad))
  const wire=encodeCursor(cursor)
  assert.equal(decodeCursor(wire.slice(0,-2)),null,'truncated')
  assert.equal(decodeCursor(wire.slice(0,-3)+(wire.endsWith('A')?'B':'A')),null,'altered')
  assert.equal(decodeCursor(wire+'A'),null,'extended')
  // The content changed and the seal was not made again: well formed, sealed, and no cursor.
  const seal=sumOf({v:1,snapshot:cursor.snapshot,position:cursor.position})
  assert.equal(decodeCursor(sealed({v:1,snapshot:cursor.snapshot,position:[D0,'id_p','id_v1','implementation','A03']},seal)),null,'another task under the old seal')
  assert.equal(decodeCursor(sealed({v:1,snapshot:'b'.repeat(64),position:cursor.position},seal)),null,'another snapshot under the old seal')
})
test('a position that is not a position, a snapshot that is not a digest, or another version is not a cursor, even with a seal of its own',async()=>{
  const good={v:1,snapshot:cursor.snapshot,position:cursor.position},seal=sumOf(good)
  assert.deepEqual(decodeCursor(sealed(good)),cursor,'a cursor of the right shape and seal is a cursor')
  // Forged the way the module seals a cursor, so that only the shape of the content can refuse it.
  // Where the seal itself would refuse a shape (another version, a part too many, a part that is
  // not wanted), the seal of the well-formed content is put on it: the rule of the shape is judged.
  const cases=[
    [{...good,v:2},seal,'another version'],
    [{...good,extra:1},seal,'a part that is not wanted'],
    [{...good,position:[...cursor.position,'A03']},seal,'a position of six parts'],
    [{...good,snapshot:'short'},undefined,'a snapshot that is not a digest'],
    [{...good,position:[D0]},undefined,'a position of one part'],
    [{...good,position:['yesterday','id_p','id_v1','implementation','A02']},undefined,'a time that is not an instant'],
    [{...good,position:[D0,'id_p','id_v1','deploy','A02']},undefined,'a phase that is not a phase'],
    [{...good,position:[null,'id_p','id_v1','implementation','']},undefined,'no task'],
    [{...good,position:[D0,'id p','id_v1','implementation','A02']},undefined,'an identifier with a blank'],
    [{...good,position:[D0,'id_p','id_v1','implementation','A/B']},undefined,'an identifier with a separator'],
    [{...good,position:null},undefined,'no position'],
  ]
  for(const [content,sum,why] of cases)assert.equal(decodeCursor(sealed(content,sum)),null,why)
})

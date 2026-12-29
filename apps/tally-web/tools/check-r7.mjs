import {readFileSync} from 'node:fs'
import {createHash} from 'node:crypto'
import {join} from 'node:path'
import assert from 'node:assert/strict'
import pin from '../src/elements/r7/pin.json' with {type:'json'}
const root=process.argv[2]
assert.equal(pin.commit,'2eff2a152b984f6005b93f92201e65e3942938db')
assert.equal(Object.keys(pin.sha256).length,13)
for(const [path,sha] of Object.entries(pin.sha256)){
 const prefix=path.startsWith('agent/')?'../../tally-host/src/integrations/r7/':'../src/elements/r7/'
 const bytes=readFileSync(new URL(prefix+path,import.meta.url))
 assert.equal(createHash('sha256').update(bytes).digest('hex'),sha,path)
 if(root)assert.ok(bytes.equals(readFileSync(join(root,'packages',path))),path)
}
console.log(pin.commit,'13 R7 modules verified')

import {translation} from '../../../../packages/tally-translation-business/src/index.ts'
import {software} from '../../../../packages/tally-software-business/src/index.ts'
import {model} from '../../../../packages/tally-model-business/src/index.ts'
import {research} from '../../../../packages/tally-research-business/src/index.ts'
import {data} from '../../../../packages/tally-data-business/src/index.ts'

import {engineering} from '../../../../packages/tally-engineering-business/src/domains.ts'
export const available=[engineering,software,data,model,research]
export function compose(ids:string[]){
 if(!Array.isArray(ids)||!ids.includes('engineering')||new Set(ids).size!==ids.length)throw Error('DOMAIN')
 const packs=[...available,translation].filter(p=>ids.includes(p.id))
 if(packs.length!==ids.length)throw Error('DOMAIN')
 return {domains:packs.map(p=>p.id),rules:packs.map(p=>p.rule),steps:packs.flatMap(p=>p.steps)}
}

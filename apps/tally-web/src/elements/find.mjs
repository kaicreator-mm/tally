import {search} from './r3/search.mjs'
import {catalog,records} from './search-context.mjs'
import source from './r3/pin.json' with {type:'json'}

export function findElements(query){
 if(!query.trim())return catalog.entries.slice()
 return search(query).map(hit=>records.get(hit.id))
}
export function candidate(query){
 return {source:source.repository,commit:source.commit,adopted:false,candidates:findElements(query).slice(0,5)}
}

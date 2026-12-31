import type {Manifest,Step} from '../../tally-contracts/src/extensions.ts'

const flow:[string,Step['phase'],number[]][]=[
 ['data-scope','requirements',[1,2]],
 ['data-split','architecture',[3,8,9]],
 ['screen-fit','implementation',[4,5,10]],
 ['data-review','testing',[6,7,9]],
 ['data-freeze','operations',[11,12]]
]
export function datasetExtension(base:Manifest):Manifest{
 return {...base,version:'0.2.0',outputs:['dataset','report'],
  rule:'Declare license, source revision and FIT purpose. Isolate protected families before freezing a reviewed FIT view.',
  steps:flow.map(([id,phase,cards],i)=>({id,phase,skill:'data.'+id,
   parents:i?[flow[i-1]![0]]:[],knowledge:cards.map(n=>'data.D'+String(n).padStart(2,'0'))}))}
}
export function governed(locks?:{id:string,version:string}[]){
 return !!locks?.some(l=>l.id==='data'&&l.version==='0.2.0')
}

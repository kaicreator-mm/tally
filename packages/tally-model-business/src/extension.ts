import type {Manifest,Step} from '../../tally-contracts/src/extensions.ts'

const flow:[string,Step['phase'],number[]][]=[
 ['model-scope','requirements',[1,2,3]],
 ['model-budget','architecture',[4,7,9,15]],
 ['recipe','implementation',[5,6,8]],
 ['score-dev','testing',[12,16,17]],
 ['model-ref','operations',[19,20]]
]
export function modelExtension(base:Manifest):Manifest{
 const cpu={...base.requires[0]!,schema:'tally.cpu.char.v1'}
 return {...base,version:'0.2.0',provides:[cpu],requires:[cpu],outputs:['report','model','recipe'],
  rule:'Bounded CPU SFT / LoRA only. DEV selects candidates, independent evaluation remains separate.',
  steps:flow.map(([id,phase,keys],i)=>({id,phase,parents:i?[flow[i-1]![0]]:[],
   skill:'model.'+id,knowledge:keys.map(k=>'model.M'+String(k).padStart(2,'0'))}))}
}

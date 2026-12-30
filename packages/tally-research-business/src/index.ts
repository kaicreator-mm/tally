export const research={id:'research',steps:['compare'],outputs:['report'],rule:'Report paired changes including losses. Do not infer generalization from a development set.'}
export function compare(raw:string){
 const pairs:unknown=JSON.parse(raw)
 if(!Array.isArray(pairs)||!pairs.length||pairs.some(p=>!Array.isArray(p)||p.length!==2||!p.every(Number.isFinite)))throw Error('PAIRS')
 const delta=pairs.map(([a,b])=>b-a)
 const mean=delta.reduce((a,b)=>a+b,0)/delta.length
 if(!Number.isFinite(mean))throw Error('RANGE')
 return {count:pairs.length,meanDelta:mean,losses:delta.filter(n=>n<0).length,ties:delta.filter(n=>!n).length}
}

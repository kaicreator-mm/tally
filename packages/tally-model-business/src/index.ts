export const model={id:'model',steps:['recipe','model-ref'],outputs:['recipe','model'],rule:'Pin FIT and DEV separately. Compare matched budgets and keep final evaluation independent.'}
export function fitInputs(rows:{kind:string,id:string}[]){
 return rows.filter(r=>r.kind==='dataset').map(r=>r.id)
}

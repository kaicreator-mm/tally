import {validateSchema} from '../../../elements/r105/core/fields.mjs'

// Validate each pair independently so long, valid lists retain Host compatibility.
const pair={type:'array',minItems:2,maxItems:2,items:{type:'number'}}
export function pairError(raw:string,en:boolean){
 let rows:unknown
 try{rows=JSON.parse(raw)}catch{return en?'Check the JSON syntax.':'请检查 JSON 格式。'}
 if(!Array.isArray(rows)||!rows.length)return en?'Enter at least one pair.':'请至少输入一组配对数据。'
 for(const [i,row] of rows.entries()){
  const result=validateSchema(pair,row)
  if(!result.ok){
   const index=result.error.path[0]
   if(typeof index==='number')return en?`Pair ${i+1}, value ${index+1} must be a number.`:`第 ${i+1} 组的第 ${index+1} 项应为数字。`
   return en?`Pair ${i+1} needs two numbers.`:`第 ${i+1} 组需要两个数字。`
  }
 }
 return ''
}

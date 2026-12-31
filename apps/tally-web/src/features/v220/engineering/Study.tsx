import {useState} from 'react'
type Design={baseline:string,candidate:string,protocol:string,budget:number,samples:{id:string,scenario:string,direction:string,terms:string[]}[]}
type Output={id:string,label:string,task:string,review:string|null,body:string,proof:string}

export function registrations(outputs:Output[],pin:string){
 const stopped=new Set(outputs.filter(x=>x.task==='compare').map(x=>JSON.parse(x.proof).evidence?.stopped))
 return outputs.filter(x=>x.task==='register-study'&&x.review&&JSON.parse(x.proof).plan===pin&&!stopped.has(x.id))
}

export function studyPayload(d:FormData,task:string,outputs:Output[]){
 if(task==='register-study'){
  const plan={hypothesis:d.get('hypothesis'),protocol:d.get('protocol'),baseline:d.get('baseline'),
   candidate:d.get('candidate'),budget:Number(d.get('budget')),minQuality:Number(d.get('minQuality')),
   maxFailures:Number(d.get('maxFailures'))}
  return {body:JSON.stringify(plan).slice(0,-1)+',"samples":'+d.get('samples')+'}'}
 }
 const registration=d.get('registration')
 const plan:Design=JSON.parse(outputs.find(o=>o.id===registration)!.body).design
 const runs=plan.samples.flatMap((s,i)=>[plan.baseline,plan.candidate].map((arm,j)=>{
  const value=(k:string)=>String(d.get(i+'-'+j+'-'+k)??'').trim()
  const common={sample:s.id,arm,protocol:plan.protocol,budget:Number(value('budget'))}
  if(value('failure'))return {...common,failure:value('failure')}
  const number=(k:string)=>value(k)?Number(value(k)):null
  return {...common,quality:number('quality'),ms:number('ms'),mib:number('mib'),output:value('output')}
 }))
 return {registration,body:JSON.stringify(runs)}
}

export function Study({en,bilingual,task,outputs,pin}:{en:boolean,bilingual:boolean,task:string,outputs:Output[],pin:string}){
 const t=(zh:string,english:string)=>en?english:zh
 const choices=registrations(outputs,pin)
 const [id,select]=useState('')
 const current=choices.find(x=>x.id===id)??choices[0]
 if(task==='register-study')return <fieldset>
  <legend>{t('预注册实验，验收后锁定','Register the study before collecting observations')}</legend>
  {Object.entries({hypothesis:t('研究假设','Hypothesis'),protocol:t('评测协议版本','Protocol revision'),
   baseline:t('基线名称','Baseline'),candidate:t('实验臂名称','Candidate')}).map(([name,title])=>
    <label key={name}>{title}<input name={name} required maxLength={256}/></label>)}
  <label>{t('每臂预算','Budget per arm')}<input name="budget" type="number" min="1" required/></label>
  <label>{t('最低质量分','Minimum quality')}<input name="minQuality" type="number" min="0" max="100" required/></label>
  <label>{t('失败停止次数','Stop after failures')}<input name="maxFailures" type="number" min="1" defaultValue="1" required/></label>
  <label>{t('样本、场景、方向与必需术语','Samples, scenarios, directions and required terms')}<textarea name="samples" required
   defaultValue={JSON.stringify((bilingual?['zh-my','my-zh']:['all']).map((direction,i)=>({id:String(i+1),scenario:'general',direction,terms:[]})),null,2)}/></label>
 </fieldset>
 if(!current)return <p role="status">{t('请先生成预注册方案并在验证页验收。','Register and accept a study first.')}</p>
 const plan:Design=JSON.parse(current.body).design
 return <fieldset><legend>{t('配对记录','Paired observations')}</legend>
  <label>{t('已验收方案','Accepted design')}<select name="registration" value={current.id} onChange={e=>select(e.target.value)}>
   {choices.map(o=><option key={o.id} value={o.id}>{o.label}</option>)}</select></label>
  <p>{plan.protocol} · {t('每臂预算','Budget per arm')} {plan.budget}</p>
  <p>{t('按实际测量填写。失败时填写原因，所有失败均保留。','Enter measurements or record a failure reason.')}</p>
  {plan.samples.map((s,i)=>[plan.baseline,plan.candidate].map((arm,j)=>{
   const prefix=i+'-'+j+'-'
   return <fieldset key={current.id+prefix}><legend>{s.id} · {s.direction} · {s.scenario} · {arm}</legend>
    <label>{t('实际预算','Actual budget')}<input name={prefix+'budget'} type="number" required defaultValue={plan.budget}/></label>
    <label>{t('质量分','Quality')}<input type="number" min="0" max="100" step="any" name={prefix+'quality'}/></label>
    <label>ms<input type="number" min="0" step="any" name={prefix+'ms'}/></label>
    <label>MiB<input type="number" min="0" step="any" name={prefix+'mib'}/></label>
    {bilingual&&<label>{t('译文','Translation')} · {s.terms.join(', ')}<textarea name={prefix+'output'}/></label>}
    <label>{t('失败原因','Failure reason')}<input name={prefix+'failure'} maxLength={256}/></label>
   </fieldset>
  }))}
 </fieldset>
}

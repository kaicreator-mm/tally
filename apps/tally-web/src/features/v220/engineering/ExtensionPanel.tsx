import {useEffect,useRef,useState} from 'react'
import {mountProgress} from '../../../elements/r107/ui/progress.mjs'

type Plan={type:string,digest:string,missing:string[],locks:{id:string,version:string}[],nodes:{id:string,phase:string}[]}
export type Extension={stale:boolean,projectTypes:{type:string,facets:string[],view:string}[],plan:Plan|null}
export type Preview=(type:string,facets:string[])=>Promise<Plan&{revision:number}>
const views=new Map([['domain.summary',mountProgress]])
const titles:Record<string,string>={'engineering.general':'通用工程','software.development':'软件开发','data.dataset':'数据集建设',
 'model.finetune':'模型微调','model.evaluate':'模型评测','research.study':'实验研究'}
export function ExtensionPanel({extension,preview,save,en,revision}:{
 extension:Extension,preview:Preview,save:(body:object)=>Promise<void>,en:boolean,revision:number
}){
 const t=(zh:string,english:string)=>en?english:zh
 const {projectTypes,plan,stale}=extension
 const [type,setType]=useState(plan?.type??'')
 const schema=projectTypes.find(p=>p.type===type)
 const [facets,setFacets]=useState(plan?.locks.map(l=>l.id).filter(id=>schema?.facets.includes(id))??[])
 const [candidate,setCandidate]=useState<Plan>()
 const [message,setMessage]=useState('')
 const [pending,setPending]=useState(false)
 const progress=useRef<HTMLDivElement>(null)
 const mount=schema&&views.get(schema.view)
 useEffect(()=>{
  if(!mount||!progress.current||!candidate)return
  const control=mount(progress.current)
  control.update(candidate.digest,{status:'completed',label:t('已生成预览','Preview ready')})
  return ()=>control.destroy()
 },[candidate,mount,en])
 useEffect(()=>{
  let live=true
  setCandidate(undefined)
  setMessage('')
  if(type&&mount)preview(type,facets).then(result=>{
   if(live&&result.type===type&&result.revision===revision)setCandidate(result)
   else if(live)setMessage(t('版本已更新，请刷新','Version changed. Refresh to continue.'))
  }).catch(()=>{if(live)setMessage(t('请检查输入依赖和访问权限','Check dependencies and permissions'))})
  return ()=>{live=false}
 },[type,facets,revision,mount])
 const submit=async(body:object)=>{
  if(pending)return
  setPending(true)
  try{await save(body)}
  catch{setMessage(t('保存失败，请刷新版本后重试','Save failed. Refresh this version and retry.'))}
  finally{setPending(false)}
 }
 return <details>
  <summary>{t('项目类型与扩展版本','Project type and versions')} · {plan?.type??t('未锁定','Unlocked')}</summary>
  {plan&&<p>{plan.locks.map(l=>l.id+' '+l.version).join(' · ')}</p>}
  {stale&&<p role="alert">{t('原版本不可用，历史只读','Original package unavailable. History is read-only.')}</p>}
  <fieldset disabled={pending}>
   <label>{t('主类型','Primary type')}
    <select value={type} onChange={e=>{setCandidate(undefined);setFacets([]);setType(e.target.value)}}>
     <option value="">{t('请选择','Select')}</option>
     {projectTypes.map(p=><option key={p.type} value={p.type}>{en?p.type:titles[p.type]??p.type}</option>)}
    </select>
   </label>
   {type&&!mount&&<p>{t('视图不可用，仅显示摘要','View unavailable. Summary only.')}</p>}
   {mount&&schema?.facets.map(id=><label key={id}>
    <input type="checkbox" checked={facets.includes(id)} onChange={e=>{
     setCandidate(undefined)
     setFacets(e.target.checked?[...facets,id]:facets.filter(x=>x!==id))
    }}/>{id}</label>)}
   <div ref={progress}/>
   {candidate&&<>
    <p>{candidate.locks.map(l=>l.id+' '+l.version).join(' · ')}</p>
    <p>{candidate.nodes.map(n=>n.id).join(' → ')}</p>
    {candidate.missing.length>0&&<p>{t('仅可预览，缺少执行能力','Preview only. Missing capabilities')} · {candidate.missing.join(', ')}</p>}
    <button type="button" disabled={!!candidate.missing.length||plan?.digest===candidate.digest}
      onClick={()=>submit({action:'pin',type,facets,digest:candidate.digest,confirm:true})}>
      {t('确认并锁定配置','Confirm and lock configuration')}</button>
   </>}
   {plan&&<button type="button" onClick={()=>submit({action:'unpin',digest:plan.digest,confirm:true})}>{t('解除锁定，保留历史','Unlock and keep history')}</button>}
  </fieldset>
  <p role="status">{message}</p>
 </details>
}

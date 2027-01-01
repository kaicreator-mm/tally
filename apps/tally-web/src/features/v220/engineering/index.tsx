import {Study,studyPayload,registrations} from './Study.tsx'
import {CpuRecipe,cpuRequest} from './CpuRecipe.tsx'
import {Dataset,datasetBody,Quality} from './Dataset.tsx'
import {ExtensionPanel,type Preview,type Extension} from './ExtensionPanel.tsx'
import {Manifest,OutputFinder,type OutputPorts} from './Outputs.tsx'
import {FilterBar} from '../shared/FilterBar.tsx'
import {useRef,useState,type FormEvent} from 'react'
import './style.css'
import {Feedback} from '../shared/Feedback.tsx'
import {pairError} from './input.ts'
type Scope={project:string,version:string}
type Choice=Scope&{name:string,goal:string,acceptance:string}
type Link=Scope&{kind:string,id:string,task:string}
type Output=Link&{label:string,body:string,sha:string,review:string|null,proof:string,inputs:string,created:string}
type JournalStep={id:string,phase:string,title:string,hint:string,ready:boolean,entry:{note:string,evidence:string,revision:number}|null}
const guidance:Record<string,string>={
 objective:'Define the outcome, boundaries and measurable acceptance criteria.',
 scope:'Confirm the domain, inputs and exclusions.',
 feasibility:'List constraints, risks, owners and mitigation.',
 options:'Compare at least two alternatives, one per line.',
 breakdown:'Choose a solution and identify tasks, dependencies and owners.',
 resources:'Check permissions, equipment, time and budget.',
 run:'Record actual work, results and checkpoints.',
 recover:'Record recovery or evidence of a clean run.',
 impact:'Review changes, affected tasks and regression results.',
 verify:'A separate reviewer must check the evidence against the objective.',
 delivery:'Record the deliverable, version and source.',
 retro:'Document lessons, limits and follow-up actions.'
}
type Snapshot={workflow?:JournalStep[],extension?:Extension,domains:string[],steps:string[],rules:string[],links:Link[],outputs:Output[],catalog:Pick<Output,"project"|"version"|"label"|"id"|"kind"|"sha">[],refs:Link[],revision:number}
type Props={preview?:Preview,outputs?:OutputPorts,choices:Choice[],scope:Scope,en:boolean,view:string,initial:Snapshot,
 save:(body:object)=>Promise<Snapshot>,follow:(row:Output,name:string,goal:string)=>Promise<void>,
 navigate:(page:string,scope:Scope)=>void}
const tasks=['report','milestone','screen-fit','recipe','score-dev','model-ref','register-study','compare','QA']
const sample:Record<string,string>={
 'score-dev':'{"replay":{"dev":[],"retention":[]}}',recipe:'{"rank":8,"max_steps":100,"max_new_tokens":64}',compare:'[[12,14],[19,17]]',
 'screen-fit':'{"role":"FIT","origin":"local","id":"1","group":"g","direction":"zh-my","source":"你好","target":"မင်္ဂလာပါ"}'
}
export function Engineering({preview,choices,scope,en,view,initial,save,follow,navigate,outputs}:Props){
 const sourceField=useRef<HTMLSelectElement>(null)
 const [data,set]=useState(initial),[status,notice]=useState(''),[busy,lock]=useState(false)
 const [failed,setFailed]=useState(false)
 const [choice,select]=useState('report')
 const [filter,search]=useState('')
 const t=(zh:string,english:string)=>en?english:zh
 const title=(s:Scope)=>choices.find(x=>x.project===s.project&&x.version===s.version)?.name??'—'
 const selected=choices.find(x=>x.project===scope.project&&x.version===scope.version)
 const others=choices.filter(x=>x.project!==scope.project||x.version!==scope.version)
 const options=data.steps.filter(x=>tasks.includes(x))
 const task=options.includes(choice)?choice:(options[0]??'')
 const plan=data.extension?.plan
 const study=!!plan?.locks.some(l=>l.id==='research'&&l.version==='0.2.0')&&['register-study','compare'].includes(task)
 const noStudy=study&&task==='compare'&&!registrations(data.outputs,plan!.digest).length
 const train=task==='recipe'&&data.extension?.plan?.locks.some(l=>l.id==='model'&&l.version==='0.2.0')
 const labels:Record<string,string>={
 'register-study':t('实验预注册','Register study'),hypothesis:t('研究假设','Hypothesis'),
 'observe-study':t('采集观测','Observe'),'publish-study':t('发布研究报告','Publish report'),
 'score-dev':t('重评已交付的 CPU 模型','Rescore delivered CPU model'), 'data-scope':t('来源与用途','Source and purpose'),'data-split':t('样本族与划分','Families and splits'),
 'data-review':t('质量与隔离复核','Quality and isolation review'),'data-freeze':t('冻结版本','Freeze version'),
 milestone:t('里程碑证据','Milestone evidence'),'model-ref':t('登记模型与独立评测引用','Register model references'),report:t('研究报告','Report'),recipe:t('LoRA 训练配方','LoRA recipe'),compare:t('配对指标对比','Paired comparison'),'screen-fit':t('筛选中缅 FIT 数据','Screen FIT data'),QA:t('提取独立验收的软件','Collect verified software')}
 const batch=task==='screen-fit'&&data.extension?.plan?.locks.some(l=>l.id==='data'&&l.version==='0.2.0')
 const action=(fn:(d:FormData)=>Promise<unknown>)=>async(e:FormEvent<HTMLFormElement>)=>{
  e.preventDefault()
  if(busy)return
  const form=e.currentTarget
  const payload=new FormData(form)
  if(!study&&view==='implementation'&&task==='compare'){
   const issue=pairError(String(payload.get('body')),en)
   if(issue){setFailed(true);notice(issue);form.querySelector('textarea')?.focus();return}
  }
  lock(true);notice('');setFailed(false)
  try{await fn(payload);notice(t('已保存','Saved'))}
  catch{setFailed(true);notice(t('未能保存。请检查输入、访问权限及当前版本，保留草稿后再刷新。','Could not save. Check the input, permissions and version. Copy your draft before refreshing.'))}
  finally{lock(false)}
 }
 const post=async(body:object)=>set(await save({...body,revision:data.revision}))
 const link=(x:Scope,kind:string,id:string,task:string)=>post({action:'link',source:x.project,sourceVersion:x.version,kind,id,task})
 const waiting=data.links.some(x=>x.task===task&&!x.id)
 const needsDataset=task==='recipe'&&!data.links.some(x=>x.task===task&&x.kind==='dataset'&&x.id)
 const purpose=(x:Output)=>x.kind==='model'&&x.task==='recipe'?t('重评已交付模型','Re-evaluate the accepted model'):
  x.kind==='report'&&x.task==='score-dev'?t('以评测报告为依据开展研究','Study the evaluation report'):x.kind==='dataset'?t('基于数据集制定训练方案','Plan training from dataset'):x.kind==='model'?t('验证模型兼容性并设计部署方案','Validate model compatibility and plan deployment'):x.kind==='software'?t('制定软件部署与回滚方案','Plan deployment and rollback'):t('使用已交付成果','Consume output')
 const visible=data.outputs.filter(x=>view==='operations'?!!x.review:!x.review)
 const matches=visible.length<2?visible:visible.filter(x=>(x.label+' '+x.kind).toLowerCase().includes(filter.trim().toLowerCase()))
 const rules:Record<string,string>={translation:'分方向检查质量、场景覆盖及术语。',engineering:'记录目标、依据、局限与验收证据。',software:'独立验收必须绑定实际构建候选。',data:'只筛选 FIT 数据，检查重复、冲突及评测集重叠。',model:'隔离训练与验证数据，使用可比预算并保留独立评测。',research:'记录每组差异和退化，不从开发集推断泛化效果。'}
 const names=[['software','软件工程'],['data','数据工程'],['model','模型工程'],['research','研究与实验']]
 return <section className="eng91">
 <header><strong>{title(scope)}</strong><span>{data.domains.join(' · ')}</span></header>
<nav className="eng-stages" aria-label={t('项目阶段','Project phases')}>{['requirements','architecture','implementation','testing','operations'].map((p,i)=><button key={p} aria-current={view===p?'step':undefined} disabled={busy||view===p} onClick={()=>navigate(p,scope)}>{(en?['Requirements','Design','Execution','Validation','Outputs']:['需求','方案','执行','验证','成果'])[i]}</button>)}</nav>
 <Feedback pending={busy?t('正在保存…','Saving…'):''} problem={failed?status:''} message={status}/>
 <fieldset disabled={busy} aria-busy={busy}>
 {data.workflow&&<section>
  <h3>{t('工程进度','Engineering progress')} · {data.workflow.filter(x=>x.entry).length}/{data.workflow.length}</h3>
  <ol>{data.workflow.map(x=><li key={x.id}>
   <button type="button" aria-current={x.phase===view?'step':undefined} onClick={()=>navigate(x.phase,scope)}>
    {x.entry?'✓ ':''}{en?x.id:x.title}
   </button>
  </li>)}</ol>
  {data.workflow.filter(x=>x.phase===view).map(x=><details key={x.id+'-'+(x.entry?.revision??0)} open={x.ready&&!x.entry}>
   <summary>{en?x.id:x.title} · {x.entry?t('已记录','Recorded'):x.ready?t('待完成','Ready'):t('等待前置步骤','Waiting')}</summary>
   <p>{en?guidance[x.id]:x.hint}</p>
   {x.ready&&<form onSubmit={action(d=>post({action:'recordStep',step:x.id,digest:data.extension?.plan?.digest,note:d.get('note'),evidence:d.get('evidence')}))}>
    <label>{t('结论','Decision')}<textarea required maxLength={2048} name="note" defaultValue={x.entry?.note}/></label>
    <label>{t('证据或引用','Evidence or reference')}<input required maxLength={512} name="evidence" defaultValue={x.entry?.evidence}/></label>
    {x.entry&&<p>{t('重新保存将清除依赖此步骤的后续确认。','Saving again invalidates dependent confirmations.')}</p>}
    <button>{t('记录步骤','Record step')}</button>
   </form>}
  </details>)}
 </section>}
  {view==='requirements'&&<>
 <h3>{t('目标与验收条件','Objective and criteria')}</h3>
 <dl className="eng-brief">
 <dt>{t('目标','Goal')}</dt><dd>{selected?.goal||t('待填写','Not set')}</dd>
 <dt>{t('验收条件','Criteria')}</dt><dd>{selected?.acceptance||t('待填写','Not set')}</dd></dl>
 {preview&&data.extension&&<ExtensionPanel key={data.revision} extension={data.extension} revision={data.revision} preview={preview} save={post} en={en}/>}
 <fieldset disabled={!!data.extension?.plan}>
 <form key={data.revision} className="eng-domains" onSubmit={action(d=>post({action:'configure',domains:['engineering',...d.getAll('domain')]}))}>
 <strong>{t('版本领域','Version domains')}</strong>
 {names.map(([id,zh])=><label key={id}><input type="checkbox" name="domain" value={id} defaultChecked={data.domains.includes(id!)}/>{en?id:zh}</label>)}
 <button>{t('保存领域','Save domains')}</button></form></fieldset></>}
 {view==='architecture'&&<>
 <h3>{t('工作流与输入','Workflow and inputs')}</h3>
 <ol className="eng-flow">{data.steps.map(x=><li key={x}>{labels[x]??x}</li>)}</ol>
 <ul>{data.rules.map((rule,i)=><li key={rule}>{en?rule:rules[data.domains[i]!]}</li>)}</ul>
 <h3>{t('项目依赖','Project dependencies')} · {data.links.length}</h3>
 {!data.links.length&&<p>{t('本版本尚未绑定其他项目的成果。','This version has no linked outputs.')}</p>}
 {data.links.map(l=><form key={JSON.stringify(l)} onSubmit={action(()=>post({action:'unlink',source:l.project,sourceVersion:l.version,kind:l.kind,id:l.id,task:l.task}))}>
 <span>{l.task} ← {title(l)} · {l.kind} · {data.catalog.find(c=>c.id===l.id)?.label??(l.id?t('不可用','Unavailable'):t('等待交付','Waiting'))}</span>
 <button className="eng-secondary">{t('解除依赖','Remove')}</button></form>)}
 {outputs&&others.length>0&&<OutputFinder en={en} find={outputs.find} title={title} pick={row=>{
  const field=sourceField.current
  const index=others.findIndex(x=>x.project===row.project&&x.version===row.version)
  if(!field||index<0||!data.catalog.some(x=>x.id===row.id&&x.sha===row.sha&&x.project===row.project&&x.version===row.version))return false
  field.value=index+':'+row.id
  field.focus()
  return true
 }}/>}
 {others.length>0&&<form onSubmit={action(d=>{
  const [index,id]=String(d.get('source')).split(':')
  const source=others[Number(index)]!
  return link(source,data.catalog.find(c=>c.id===id)?.kind??String(d.get('kind')),id??'',String(d.get('task')))
 })}>
 <label>{t('输入来源','Source')}<select ref={sourceField} name="source">{others.map((o,i)=><optgroup key={o.version} label={o.name}>
 <option value={i}>{o.name} · {t('等待预期成果','Wait for output')}</option>
 {data.catalog.filter(c=>c.project===o.project&&c.version===o.version).map(c=><option key={c.id} value={i+':'+c.id}>{o.name} · {c.kind} · {c.label}</option>)}
 </optgroup>)}</select></label>
 <label>{t('预期类型','Expected kind')}<select name="kind">{['dataset','report','recipe','model','software','milestone'].map(x=><option key={x}>{x}</option>)}</select></label>
 <label>{t('消费任务 ID','Consumer task ID')}<input name="task" required list="eng-steps" defaultValue={options.includes('recipe')?'recipe':options.includes('compare')?'compare':'report'}/></label>
 <datalist id="eng-steps">{data.steps.map(x=><option key={x}>{x}</option>)}</datalist>
 <button>{t('建立依赖','Add dependency')}</button></form>}
 </>}
 {(data.workflow?view==='operations'&&data.workflow.every(x=>x.entry):view==='implementation')&&<><h3>{t('生成交付候选','Prepare a candidate')}</h3><form onSubmit={action(d=>post({action:'produce',task,label:d.get('label'),...(study?studyPayload(d,task,data.outputs):{body:train?cpuRequest(d):batch?datasetBody(d):d.get('body')})}))}>
 <label>{t('专业任务','Domain task')}<select value={task} onChange={e=>{select(e.target.value);notice('')}}>{options.map(x=><option value={x} key={x}>{labels[x]}</option>)}</select></label>
 <label>{t('本版本内唯一名称','Unique output name')}<input name="label" required maxLength={128}/></label>
 {study?<Study en={en} task={task} outputs={data.outputs} bilingual={data.domains.includes('translation')} pin={plan!.digest}/>:train?<CpuRecipe en={en} outputs={data.outputs}/>:batch?<Dataset en={en} sample={sample['screen-fit']!}/>:task!=='QA'&&<textarea key={task} name="body" aria-label={t('输入','Input')} required maxLength={32768} placeholder={sample[task]??t('报告正文','Report text')}/>}
 {!study&&task==='compare'&&<p>{t('按顺序填写每组的基线值和实验值，例如 [[12,14],[19,17]]。','Enter baseline and trial values in pairs, e.g. [[12,14],[19,17]].')}</p>}
 {!batch&&task==='screen-fit'&&<p>{t('每行一个 FIT 对象。需复核或拒绝的数据只生成报告。','One FIT object per line. Flagged rows produce a report only.')}</p>}
 {task==='model-ref'&&<p>{t('输入 xModel-Ext 的 model 和 evaluation 对象。仅核对引用关系，权重与独立评测结果需另行查验。','Supply model and evaluation objects. Verify weights and actual evaluation separately.')}</p>}
 {task==='score-dev'&&<p>{t('先将已验收的 CPU 模型绑定到 score-dev，输入原 DEV 数组，或按示例同时提供 DEV 与保留集进行完整 CPU 回放。','Bind the accepted CPU model to score-dev and provide the original DEV array or both pools for full CPU replay.')}</p>}
 {!train&&task==='recipe'&&<p>{t('在方案中将数据集绑定到 recipe。仅校验训练参数，不启动训练。','Bind a dataset to recipe in Design. Validates parameters only.')}</p>}
 {(waiting||needsDataset)&&<p>{needsDataset?t('请先将已交付的数据集绑定到 recipe。','Link a delivered dataset to recipe first.'):t('仍在等待上游成果。','Waiting for upstream delivery.')} <button type="button" className="eng-secondary" onClick={()=>navigate('architecture',scope)}>{t('查看依赖','View dependencies')}</button></p>}
 <button disabled={noStudy||!task||waiting||needsDataset}>{train?t('启动 CPU 训练','Start CPU training'):t('生成候选','Produce candidate')}</button></form></>}
 {(view==='testing'||view==='operations')&&<>
 <h3>{view==='operations'?t('已交付成果','Delivered outputs'):t('候选验收','Candidate review')}</h3>
 {!visible.length&&<p>{view==='operations'?t('完成候选验收后，成果将显示在这里。','Accepted candidates appear here.'):t('当前没有待验收的候选。请在执行阶段生成候选。','No candidates to review. Create a candidate in Execution.')}</p>}
 {visible.length>1&&<FilterBar en={en} label={t('筛选记录','Filter outputs')} hint={t('按名称或类型筛选','Filter by name or kind')}
  query={filter} change={search} count={matches.length} total={visible.length}/>}
 {matches.map(x=><details key={x.id}><summary>{x.label} · {x.kind} · {x.created.slice(0,10)}</summary>
 <p>SHA-256 · {x.sha}</p>
 {x.kind==='model'&&x.task==='recipe'&&<p>{t('CPU 试验适配器，DEV 选优，尚未独立评测','CPU pilot adapter, DEV selection only')} · {JSON.parse(x.body).E2.label}</p>}
 {x.kind==='model'&&x.task!=='recipe'&&<p>{t('本页核对的是模型与评测的引用。摘要对应清单，未在此读取模型权重。','References only. The digest covers the manifest. Model weights have not been inspected.')}</p>}
 {x.kind==='recipe'&&JSON.parse(x.body).state==='paused'&&<p>{t('已暂停，可从执行页恢复。','Paused. Resume in Execution.')}</p>}
 {x.kind==='recipe'&&JSON.parse(x.body).state!=='paused'&&<p>{t('设计配方，尚未训练。','Recipe design only. No training run.')}</p>}
 {x.task==='compare'&&JSON.parse(x.body).status&&<p>{JSON.parse(x.body).status} · {t('仅报告，不自动更改配方','Report only, no recipe changes')}</p>}
 {x.task==='screen-fit'&&<Quality proof={x.proof} en={en}/>}
 <pre>{x.body}</pre>
 <details><summary>{t('输入与验证证据','Inputs and evidence')}</summary><pre>{JSON.stringify([JSON.parse(x.inputs),JSON.parse(x.proof),x.review&&JSON.parse(x.review)],null,2)}</pre></details>
 {!x.review?<form onSubmit={action(d=>post({action:'accept',id:x.id,sha:x.sha,reason:d.get('reason')}))}>
 <label>{t('人工验收依据','Manual review evidence')}<input name="reason" required maxLength={2048}/></label>
 <button>{t('确认交付','Accept output')}</button></form>:<>
 <button onClick={()=>{const a=document.createElement('a');a.download=x.kind+(x.kind==='dataset'?'.jsonl':'.txt');a.href=URL.createObjectURL(new Blob([x.body]));a.click();setTimeout(()=>URL.revokeObjectURL(a.href),5000)}}>{t('导出','Export')}</button>
 {outputs&&<Manifest en={en} row={x} receipt={outputs.receipt}/>}
 {data.refs.filter(r=>r.id===x.id).map(r=><p key={r.version+r.task}>{t('引用','Used by')} · {title(r)} · {r.task}</p>)}
 <form onSubmit={action(d=>follow(x,String(d.get('name')),String(d.get('goal'))))}>
 <label>{t('后续项目','New project')}<input name="name" required/></label>
 <label>{t('目标','Goal')}<input name="goal" required defaultValue={purpose(x)+' · '+x.label}/></label>
 <button>{t('基于成果创建项目','Create from output')}</button></form></>}
 </details>)}</>}
 </fieldset>

 </section>
}

import type {Card,Step} from '../../tally-contracts/src/extensions.ts'

// Each dependency is also an invalidation edge. Risk and alternatives can be revised separately.
const definitions:[string,Step['phase'],string[],string,string,string][]=[
 ['objective','requirements',[],'目标澄清','写明目标、范围、可测验收条件','缺少成功条件不能开始'],
 ['scope','requirements',['objective'],'项目分类','确认主领域、输入用途与排除项','目标不清先澄清'],
 ['feasibility','architecture',['scope'],'可行性与风险','列出约束、风险、责任人及缓解措施','未知风险保留为待决'],
 ['options','architecture',['scope'],'方案比较','逐行填写至少两种备选方案及取舍','重复方案不计入比较'],
 ['breakdown','architecture',['feasibility','options'],'任务分解','选定方案，记录依赖、负责人及完成标准','不得跳过风险和方案比较'],
 ['resources','architecture',['breakdown'],'资源检查','核对资源、权限、预算及可用时间','缺少资源须暂停'],
 ['run','implementation',['resources'],'执行与监控','记录实际工作、结果及检查点','计划不能代替执行结果'],
 ['recover','implementation',['run'],'异常与恢复','记录故障、恢复结果或无故障依据','未知效果先对账，禁止重复执行'],
 ['impact','implementation',['recover'],'变更影响','核对目标、受影响任务与回归结果','变更上游后重新验证下游'],
 ['verify','testing',['impact'],'独立验证','由另一位成员逐项核对目标及证据','执行者不能自验'],
 ['delivery','operations',['verify'],'交付清单','登记交付内容、版本和来源','缺少独立验收不能交付'],
 ['retro','operations',['delivery'],'项目复盘','记录成功与失败、适用条件及改进','单次成功不能自动升级为规则']
]
export const generalSteps:Step[]=definitions.map(([id,phase,parents])=>({
 id,phase,parents,skill:'engineering.'+id,knowledge:['engineering.'+id]
}))
export const generalCards:Card[]=definitions.map(([id,,,topic,procedure,limit])=>({
 key:'engineering.'+id,topic,procedure,limit,sources:['tally.engineering/0.2.0']
}))
export type Entry={actor:string,note:string,evidence:string,revision:number}
export type Journal=Partial<Record<string,Entry>>
export function recordStep(current:Journal,id:string,value:Entry){
 const step=generalSteps.find(s=>s.id===id)
 if(!step||!value.note.trim()||!value.evidence.trim()||!value.actor||step.parents.some(p=>!current[p]))throw Error('MISSING_EVIDENCE')
 if(id==='options'&&new Set(value.note.split('\n').map(x=>x.trim()).filter(Boolean)).size<2)throw Error('OPTIONS')
 if(id==='verify'&&['run','recover','impact'].some(k=>current[k]?.actor===value.actor))throw Error('SELF_REVIEW')
 const next:Journal={...current,[id]:value}
 const changed=new Set([id])
 for(const node of generalSteps)if(node.parents.some(p=>changed.has(p))){
  changed.add(node.id)
  delete next[node.id]
 }
 return next
}

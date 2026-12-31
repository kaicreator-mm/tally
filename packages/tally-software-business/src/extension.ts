import type {Card,Step} from '../../tally-contracts/src/extensions.ts'
const pipeline:[string,Step['phase'],string[],string,string][]=[
 ['PRD','requirements',[],'需求与验收标准','列出可测试行为和禁止行为'],
 ['ARCH','architecture',['PRD'],'架构设计','绑定已核准需求与接口边界'],
 ['D1','implementation',['ARCH'],'实现候选','记录变更路径与候选摘要'],
 ['IT','implementation',['D1'],'集成验证','验证同一候选的可运行性'],
 ['Q1','testing',['IT'],'测试计划','冻结候选、环境和样本'],
 ['Q2','testing',['Q1'],'系统测试','独立记录系统回归及失败'],
 ['Q3','testing',['Q1'],'验收测试','逐项核对需求验收条件'],
 ['QA','testing',['Q2','Q3'],'交付审核','核对两份报告、计划、候选和独立审查人']
]
export const softwareSteps:Step[]=pipeline.map(([id,phase,parents])=>({
 id,phase,parents,skill:'software.'+id,knowledge:['software.'+id]
}))
export const softwareCards:Card[]=pipeline.map(([id,,,topic,procedure])=>({
 key:'software.'+id,topic,procedure,limit:'不使用其他候选或版本的证据',sources:['tally.software/0.2.0']
}))
export function upstream(task:string):string[]{
 const ids=new Set([task])
 for(const node of [...softwareSteps].reverse())if(ids.has(node.id))for(const parent of node.parents)ids.add(parent)
 return softwareSteps.filter(s=>s.id!==task&&ids.has(s.id)).map(s=>s.id)
}

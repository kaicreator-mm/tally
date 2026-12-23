import type {Phase,Ref,Execution} from '../../tally-contracts/src/teams/index.ts'
import {deriveCriteria} from './requirements/index.ts'
import {DIMENSIONS} from './decision/options.ts'
import {digest,requireFact as check} from './tasks/index.ts'
import type {proposePhase} from './phase-plans/index.ts'

type Args=Parameters<typeof proposePhase>
export type ProjectBrief={projectId:string,versionId:string,requirements:string[],revision:string}
export class ProjectPlanElement{
 readonly #brief:ProjectBrief
 constructor(brief:ProjectBrief){this.#brief=structuredClone(brief)}
 plan(phase:Phase,outputs:Args[2]):Args{
  const {projectId,versionId,requirements,revision}=this.#brief
  const ref={kind:'report',refId:'confirmed-intake',label:'Confirmed project requirements',
   digest:revision,mediaType:'application/json',origin:'conversation'} as Ref
  // Keep complete requirements in the execution packet. Only the board title is a projection.
  const lines=requirements.flatMap(t=>t.split(/[。；\n]+/u)).map(t=>t.replace(/\s+/g,' ').trim()).filter(Boolean)
  const conditions=lines.flatMap(t=>Array.from(t).join('').match(/.{1,240}/gu)??[])
  check(conditions.length>0&&conditions.length<=64,'REQUIREMENTS_NEED_SPLIT')
  const behaviours=conditions.map((line,i)=>({
   id:'req-'+(i+1)+'-'+digest(line).slice(0,10),premise:'当前项目版本的已确认需求',
   action:'构造可复现的正向和边界场景，逐项核对需求',
   expected:line,forbidden:'不得遗漏、反转或擅自放宽该要求',citations:[],approval:{versionId,ref}}))
  const goal=conditions[0]!,target={projectId,versionId}
  const derived=deriveCriteria({source:'goal',goal,target,about:behaviours.map(b=>b.id),excludes:[]},
   {revision:0,behaviours,readings:[],rules:[],decisions:[],facts:[]},{hits:[],counterexamples:[],complete:true})
  check(derived.ok&&derived.value.status==='ready','REQUIREMENTS_INCOMPLETE')
  const citations=[{kind:'ref' as const,ref}]
  // This decision concerns only the output boundary. Architecture must compare domain alternatives.
  const option={id:'isolated-proposal',kind:'local' as const,boundary:'只提交隔离的候选文档与补丁，不写入项目仓库',
   callers:[{repoId:'tally',path:'candidate/draft'}],readOnlyTriggersWrite:false,
   semantics:DIMENSIONS.map(dimension=>({dimension,compatible:'YES' as const,citations})),
   costs:{maintenance:{estimate:'每个版本独立归档',citations},compatibility:{estimate:'无在线迁移',citations}},
   falsifiable:['生成候选后原工作区发生修改']}
  const profiles=[
   {mode:'agent',adapterId:'direct-llm',capabilities:['document','design','code','unit','test-plan','scripts'],
    profileRevision:1,writeSet:['candidate']},
   {mode:'ci',adapterId:'host-check',capabilities:['integration','startup','system','acceptance','staging','cutover','health'],writeSet:[]},
   {mode:'human',adapterId:'project-review',capabilities:['review','approve'],writeSet:[]}] as Execution[]
  return [{kind:'feature',phase,goal,criteria:derived.value,modules:phase==='operations'?
    ['candidate/deploy','candidate/rollback']:['candidate/patch']},
   {revision:1,baseline:revision.slice(0,40),builder:'direct-llm',reviewer:'independent-review',
    required:behaviours.map(b=>b.id),factRefs:[ref,...outputs.map(o=>o.ref)],facts:{options:[option]},profiles,
    readiness:{ready:true,verdict:{kind:'ready',readOnly:false}}},outputs]
 }
}

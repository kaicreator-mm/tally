import type {Ref} from '../../../../packages/tally-contracts/src/teams/index.ts'
import {AcceptanceCriteriaElement,ArchitectureConstraintElement,ChangeScopeElement,EngineeringWorkflowElement,
 ProjectPlanElement,RequirementAnalysisElement,TestDesignElement,digest,proposePhase,type FileMap,type FailureFacts}
 from '../../../../packages/tally-engineering-business/v220.ts'

type Request={arm:string,spec:string,question:string,answer:string,files:FileMap,initial:FileMap,
 architecture:string,examples:unknown[],checks:unknown[],feedback:string,failure?:FailureFacts,
 step:'policy'|'service'|'both',previousInput?:string}
export function prepareAgent(x:Request){
 const analysis=new RequirementAnalysisElement().recognize(x.spec,x.question,x.answer)
 const requirements=analysis.status==='ASK'?[x.spec]:analysis.requirements
 const args=new ProjectPlanElement({projectId:'engineering',versionId:'v1',requirements,revision:digest(requirements)})
 const phase=args.plan('implementation',[{kind:'architecture',verified:true,ref:{
  kind:'report',refId:'design',label:'Architecture',origin:'host',mediaType:'application/json',digest:digest(x.architecture)} as Ref}])
 phase[0].modules=['candidate/src']
 const action=proposePhase(...phase).actions[0]!
 const ids=new AcceptanceCriteriaElement().trace(action)
 const plan=new ArchitectureConstraintElement().plan(x.initial,ids)
 const unit=plan.find(u=>u.id===x.step)
 const scope=unit?.writes??plan.flatMap(u=>u.writes)
 const structure=['D','E','F'].includes(x.arm)
 const split=['E','F'].includes(x.arm)
 const body={scope,files:x.files,examples:x.examples,feedback:x.feedback,
  instruction:'Only write the requested scope. If essential facts are unknown, ask a precise question in questions. Otherwise deliverable must be a JSON-encoded string mapping each requested path to its complete module source. No markdown.',
  ...(structure?{contract:'Check the policy independently, preserve row order and verify the reducer on empty, repeated and boundary inputs. Validate imports against the supplied interface before delivery.',
    trace:ids.map((id,i)=>({id,requirementIndex:i}))}:{}),
  ...(split?{plan,step:x.step,developmentTests:x.checks}:{}),
  ...(x.arm==='B'?{requirements,architecture:x.architecture}:{})}
 const direct=JSON.stringify({...body,requirements,architecture:x.architecture,response:'Return JSON {questions:[],deliverable:string}.'})
 const request={action,requirements,upstream:[x.architecture],instruction:JSON.stringify(body),compact:x.arm!=='B',
  ...(x.failure?{failure:x.failure}:{}),...(x.previousInput?{previousInput:x.previousInput}:{})}
 const prepared=x.arm==='A'?{input:direct,inputDigest:digest(direct),projection:null}:
  new EngineeringWorkflowElement(async()=>{throw Error('NO_DISPATCH')}).prepare(request)
 return {...prepared,scope,ids,plan,tests:new TestDesignElement().map(ids,x.checks),request}
}
// Raw proposal text stays in memory. The Host owns all external effects.
export async function recognizeAgent(x:Request,prepared:ReturnType<typeof prepareAgent>,raw:string){
 let content=raw
 if(x.arm!=='A'){
  const result=await new EngineeringWorkflowElement(async input=>{
   if(input!==prepared.input)throw Error('STALE_PACKET')
   return raw
  }).run(prepared.request)
  if(result.status==='ASK')return {code:'CLARIFICATION',questions:JSON.parse(result.reason.message)}
  if(result.status!=='COMPLETE')return {code:result.status==='FAILED'?'INVALID_PROPOSAL':'REJECT'}
  content=result.value.content
 }
 try{
  const out=JSON.parse(content)
  if(Array.isArray(out.questions)&&out.questions.length&&out.questions.every((q:unknown)=>typeof q==='string'&&q.trim()))
   return {code:'CLARIFICATION',questions:out.questions}
  const files=JSON.parse(out.deliverable)
  new ChangeScopeElement().validate(files,prepared.scope)
  return {code:'READY',files:{...x.files,...files} as FileMap}
 }catch{return {code:'INVALID_PROPOSAL'}}
}

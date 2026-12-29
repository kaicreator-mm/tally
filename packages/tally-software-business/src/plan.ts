import type {Graph,Phase,Execution,Ref} from '../../tally-contracts/src/teams/index.ts'
import {parseRef} from '../../tally-contracts/src/teams/index.ts'
import type {CriteriaDraft} from '../../tally-engineering-business/src/requirements/index.ts'
import {composeWorkflow,checkInput,renderInput} from '../../tally-engineering-business/src/workflows/index.ts'
import type {Step,Goal,WorkflowPolicy,ActionProposal} from '../../tally-engineering-business/src/workflows/index.ts'
import {validateFlow} from '../../tally-engineering-business/src/impact/index.ts'
import {requireFact as check,valid,digest} from '../../tally-engineering-business/src/tasks/index.ts'

type Artifact={kind:string,verified:boolean,ref:Ref}
type Skip={reason:string,evidence:Ref}
type Target=Goal&{goal:string,criteria:CriteriaDraft,modules?:string[],acceptReport?:boolean,scriptsOnly?:boolean,skip?:Skip}
type Policy=Omit<WorkflowPolicy,'steps'|'skip'>&{profiles:Execution[],defaultModule?:string,knowledge?:{complete:boolean,inventory:{complete:boolean,sourceDigest:string}}}
export type PhasePlan={graph:Graph|null,exit:string|null,actions:ActionProposal[],skip:Skip|null}
const previous:Record<Phase,string|null>={requirements:null,architecture:'product',implementation:'architecture',testing:'runnable',operations:'accepted'}
const contains=(base:string,path:string)=>path===base||path.startsWith(base+'/')

// Profiles and verified artifacts come from the host. A request selects a subset, never a wider grant.
export function proposePhase(target:Target,policy:Policy,outputs:Artifact[]):PhasePlan{
  const {kind,phase,criteria,goal}=target
  check(valid(goal)&&Object.hasOwn(previous,phase),'INVALID_GOAL')
  if(policy.knowledge){
    const k=policy.knowledge
    check(k.complete&&k.inventory?.complete&&policy.factRefs.some(r=>r.digest===k.inventory.sourceDigest),'INCOMPLETE_KNOWLEDGE')
  }
  if(target.skip){
    check(['architecture','requirements','operations'].includes(phase),'SKIP_DENIED')
    const requiredKind=phase==='requirements'?'product':phase==='architecture'?'architecture':'ops-waiver'
    const matches=outputs.filter(x=>x.kind===requiredKind&&x.verified===true&&parseRef(x.ref).ok&&parseRef(target.skip!.evidence).ok&&digest(x.ref)===digest(target.skip!.evidence))
    check(matches.length===1,'SKIP_DENIED')
    const skip={reason:target.skip.reason,evidence:matches[0]!.ref}
    composeWorkflow({...policy,steps:[],skip},{kind,phase},criteria)
    return {graph:null,exit:null,actions:[],skip:structuredClone(skip)}
  }
  function input(name:string){
    const matches=outputs.filter(x=>x.kind===name)
    const hit=matches[0]
    check(matches.length===1&&hit?.verified===true&&parseRef(hit.ref).ok,'INPUT_REQUIRED',name)
    return hit.ref
  }
  const upstream=previous[phase]
  const source=upstream?[input(upstream)]:[]
  const steps:Step[]=[]
  function add(id:string,label:string,mode:'agent'|'human'|'ci',abilities:string[],products:string[],consumes:string[]=[],writes:string[]=[]){
    const profile=policy.profiles.find(e=>(e.mode===mode||mode==='agent'&&e.mode==='agent_with_mcp')&&
      abilities.every(a=>e.capabilities.some(c=>c===a))&&writes.every(w=>e.writeSet.some(base=>contains(base,w))))
    check(profile,'CAPABILITY_UNAVAILABLE',id)
    const executor={...profile,capabilities:profile.capabilities.filter(a=>abilities.includes(a)),
      writeSet:writes as Execution['writeSet']}
    steps.push({id,goal:label+' · '+goal,executor,inputs:[...source],produces:products,consumes})
  }
  let exit:string
  switch(phase){
    case 'requirements':
      add('PRD','记录行为、禁止行为与验收标准','agent',['document'],['product'])
      exit='PRD'
      break
    case 'architecture':
      add('ARCH','比较模块边界、接口、故障恢复与成本','agent',['design'],['architecture','diagram'])
      exit='ARCH'
      break
    case 'implementation':{
      const modules=target.modules??(policy.defaultModule?[policy.defaultModule]:[])
      check(modules.length,'TARGET_REQUIRED')
      for(const [i,path] of modules.entries()){
        add('D'+(i+1),'修改 '+path+' 并执行单元测试','agent',['code','unit'],['patch-'+i,'unit-'+i],[],[path])
      }
      const artifacts=steps.flatMap(x=>x.produces)
      add('IT','联合集成测试和启动验证','ci',['integration','startup'],['runnable'],artifacts)
      exit='IT'
      break
    }
    case 'testing':
      if(target.acceptReport){
        source.push(input('system-report'))
        add('QA','复核已有报告和独立判据','human',['review'],['accepted'])
      }else{
        add('Q1','制定测试与验收方案','agent',['test-plan'],['plan'])
        add('Q2','独立系统测试','ci',['system'],['system-report'],['plan'])
        add('Q3','执行验收测试','ci',['acceptance'],['acceptance-report'],['plan'])
        add('QA','核对候选和两份报告','human',['review'],['accepted'],['system-report','acceptance-report'])
      }
      exit='QA'
      break
    case 'operations':{
      const paths=target.modules??['scripts/deploy','scripts/rollback']
      check(paths.length===2&&paths[0]&&paths[1],'SCRIPT_PATHS')
      add('O1','编制部署脚本','agent',['scripts'],['deploy-script'],[],[paths[0]])
      add('O2','编制恢复与回退脚本','agent',['scripts'],['rollback-script'],[],[paths[1]])
      if(target.scriptsOnly){
        add('SCRIPTS','验收脚本，不切换环境','human',['review'],['scripts'],['deploy-script','rollback-script'])
        exit='SCRIPTS'
      }else{
        add('O3','预发布演练并核对恢复点','ci',['staging'],['staging-report'],['deploy-script','rollback-script'])
        add('OP','核对目标与授权','human',['approve'],['approval'],['staging-report'])
        add('SWITCH','按批准对象切换','ci',['cutover'],['active-build'],['approval'])
        add('HEALTH','读回实际版本与健康状态','ci',['health'],['health-report'],['active-build'])
        exit='HEALTH'
      }
      break
    }
  }
  const actions=composeWorkflow({...policy,steps},{kind,phase},criteria)
  check(actions.length&&actions.every(a=>checkInput(a,renderInput(a))),'INVALID_HANDOFF')
  const first=actions[0]!.node.key
  const graph=validateFlow({projectId:first.projectId,versionId:first.versionId,phase,revision:1,policyRevision:policy.revision,
    upstreamDigests:source.map(ref=>ref.digest),nodes:actions.map(a=>a.node)},
    {exit,...(phase!=='operations'?{}:target.scriptsOnly?{scriptsOnly:true}:{cutover:'SWITCH',health:['HEALTH']})})
  return {graph,exit,actions,skip:null}
}

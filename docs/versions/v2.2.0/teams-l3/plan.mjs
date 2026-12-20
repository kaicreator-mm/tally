import {resolve} from 'node:path'
import {realpathSync,readFileSync} from 'node:fs'
import {spawnSync} from 'node:child_process'
import assert from 'node:assert/strict'

const read = name => readFileSync(new URL(name,import.meta.url),'utf8').replaceAll('\r\n','\n')
const plan = JSON.parse(read('TASK_DAG.json'))
const cards = read('TASKS.md'), baseline = read('BASELINE.md'), l3 = read('L3.md')
const section = (s,k) => s.split(/^## /m).slice(1).find(x=>x.startsWith(k+' ')||x.startsWith(k+'\n'))?.trim()
const codes = Array.from({length:10},(_,i)=>'AC'+String(i+1).padStart(2,'0'))
const conflicts = (a,b) => a===b || (a.endsWith('/')&&b.startsWith(a)) || (b.endsWith('/')&&a.startsWith(b))
function check(p,edges=read('edges.tsv')){
  assert.equal(p.status,'DESIGN_FROZEN')
  const m = new Map(p.nodes.map(n=>[n.id,n])), seen=new Map(), active=new Set()
  assert.equal(m.size,p.nodes.length,'duplicate')
  const rows=['prerequisite\tdependent\tcontract']
  function visit(id){
    if(seen.has(id))return seen.get(id)
    const n=m.get(id)
    assert(n,'unknown '+id)
    assert(!active.has(id),'cycle '+id)
    active.add(id)
    assert.equal(n.depends.length,new Set(n.depends).size,'duplicate edge')
    const all=new Set(n.depends)
    for(const d of n.depends)for(const a of visit(d))all.add(a)
    active.delete(id)
    seen.set(id,all)
    return all
  }
  const all=visit('Z01')
  assert.equal(all.size,m.size-1,'unreachable')
  for(const [id,n] of m){
    assert.match(id,/^[A-Z]\d\d$/)
    assert.equal(n.wave,1+Math.max(0,...n.depends.map(d=>m.get(d).wave)),id+' layer')
    assert(n.depends.length || id==='A01','extra root')
    assert.deepEqual(Object.keys(n.inputs),n.depends)
    for(const d of n.depends){
      assert.equal(n.inputs[d],m.get(d).interface)
      rows.push([d,id,n.inputs[d]].join('\t'))
    }
    const card=section(cards,id)
    for(const key of ['title','design','interface','steps','positive','negative','evidence','verify','forbidden']){
      assert(n[key]?.trim() && card?.includes(n[key]),id+' '+key)
    }
    assert(section(l3,n.section))
    assert(n.requirements.length&&n.requirements.every(c=>codes.includes(c)&&card.includes(c)),id+' AC')
    assert(n.writes.length&&n.writes.every(w=>/^[a-zA-Z0-9./_-]+$/.test(w)&&!w.startsWith('/')&&!w.includes('..')&&card.includes(w)),id+' paths')
    for(const [other,b] of m)if(id<other&&!seen.get(id).has(other)&&!seen.get(other).has(id))
      for(const w of n.writes)for(const t of b.writes)assert(!conflicts(w,t),'overlap '+id+' '+other+' '+w)
    assert.equal(n.nativeIssue,null)
    assert.equal(n.executor,['V01','Z01'].includes(id)?'independent-validator':'builder')
    assert(n.review==='required' && n.gates.includes(n.scope)&&n.gates.includes('review'))
    if(id.startsWith('W'))assert(n.gates.includes('browser'))
  }
  for(const c of codes){
    assert(baseline.includes('| '+c+' |'))
    assert(p.nodes.some(n=>n.scope==='concern'&&n.requirements.includes(c)))
    assert(m.get('V01').requirements.includes(c))
  }
  assert.deepEqual(m.get('V01').depends,['M01'])
  assert.deepEqual(m.get('Z01').depends,['V01'])
  for(const d of ['H09','H08','E04','E03','H06','H07','H12','B08'])assert(m.get('H10').depends.includes(d))
  for(const [id,d] of Object.entries({D02:'D01',I02:'I01',M01:'I02',W08:'W06',E03:'E01'}))assert(m.get(id).depends.includes(d))
  assert.equal(rows.join('\n'),edges.trimEnd(),'edge projection')
  assert.equal(baseline.match(/^\| W\d\d /gm)?.length,20)
  assert.equal(baseline.match(/^\| \d+ \|/gm)?.length,17)
  assert.equal(l3.match(/^\| J\d\d /gm)?.length,8)
  const stats=[m.size,rows.length-1,m.get('Z01').wave]
  assert.deepEqual(stats,[48,120,20])
  return stats
}

const playbook = JSON.parse(read('RECIPES.json'))
function recipe(id){
  const [locate,act,expect,record]=playbook[id]
  return [
    '## 本项操作与断言',
    '以下是复现路径。以核准合同为准，示例值只进入测试。每个复合场景拆成独立断言。',
    '1. **找依据**　'+locate+'。',
    '2. **执行顺序**　'+act+'。',
    '3. **逐项断言**　'+expect+'。',
    '4. **保留证据**　'+record+'。'
  ].join('\n')
}
function guide(n){
  const children=plan.nodes.filter(t=>t.depends.includes(n.id)).map(t=>t.id+' '+t.title)
  const independent=n.executor!=='builder'
  const out=[
    '## 本轮工作边界',
    '先检查对应 Issue、冻结 SHA 和实际路径。下面列的是冻结写集。只在正式允许的交集内工作。目录缺失时先核实所属包。不得推断有权补齐其他包。',
    ...n.depends.map(id=>{const p=plan.nodes.find(t=>t.id===id)
      return '- 只读 '+id+'　'+p.interface+'。从 '+p.writes.slice(0,3).map(w=>'`'+w+'`').join('、')+' 或已集成的公开导出定位。'}),
    '- 直接使用本项的后继　'+(children.join('、')||'无，交版本负责人')+'。只检查兼容性，不代做后继。',
    recipe(n.id),
    '## 逐步核验',
    independent?'1. 在获准独立环境固定候选、树、制品摘要、必检清单和执行身份。核准材料与 Builder 提供的结论分开。仅可在受权验证写集保留测试和报告。':'1. 在 `tests/v220/nodes/'+n.id+'/` 中采用仓库已核准的测试方式。写出最小输入、动作、观察点和禁止结果。先看它因预期业务原因失败。若功能已存在，记录原行为并查覆盖缺口，无需人为破坏代码。',
    independent?'2. 各项独立复现，记录首次结果。失败交还责任任务复验。不可替受验方修复或删除失败样本。':'2. 先接输入校验，再实现单一行为，再接已有端口或 UI。每次只改一处责任边界并跑对应测试。不要在公共入口提前注册临时实现。',
    '3. 在产品工作区执行 `'+n.verify+'`，再执行实际包定义的受影响回归。保留命令、退出码、发现数和失败信息，不用计划校验脚本替代产品测试。',
    ...(n.gates.includes('browser')?['4. 使用浏览器操作实际页面或当前任务的独立挂载。先键盘进入，再操作并返回。核对选择、请求对象、错误恢复和焦点。至少用 1440 与 390 复现关键路径，其余尺寸按版本验收。隔离挂载不得当成整机联调。']:[]),
    ...(n.gates.includes('physical')?['- 此项需要真实环境证据。单测可以用替身覆盖错误分支。另列实际授权目标、身份、版本、操作前后读数和回执。缺环境或授权时保留已完成结果及未跑清单。']:[]),
    '- 核对写集、反例、正例和回归四项。任何一项缺证都要指明具体缺口，不得自行关闭 Issue。'
  ]
  return out.join('\n\n')
}

function prompt(n){
  const core={1:'1–2',2:'2',3:'2–3',4:'2、4',5:'2–3',6:'2–3',7:'4',8:'3–4',9:'1–4'}[n.section]
  return [
    '# Tally v2.2.0 · '+n.id+' 单任务提示词',
    '你是 '+n.executor+'。执行环境 '+n.transport+'。风险 '+n.risk+'，权限 '+n.freedom+'，验证责任 '+n.validationOwner+'。',
    'F1 设计已冻结。先读 FREEZE.md 与 L2.md。先按 CODEX_START.md 核验有效规则、已批准的精确设计、原生 Issue 与依赖两端、集成 SHA、Claim、当前独立工作区和角色。未满足时只读分析并列出实际缺口。严禁据此直接写入规划分支或版本分支。',
    '## '+section(cards,n.id),
    guide(n),
    ...(n.id==='A01'?[read('A01.md')]:[]),
    '## 局部设计',
    '遵守 L3 §1 以及 CORE §'+core+'。以下 AC 为责任边界，只改当前任务所列部分。',
    ...baseline.split('\n').filter(line=>n.requirements.some(c=>line.startsWith('| '+c+' |'))),
    '## '+section(l3,n.section),
    '## 交接',
    n.executor==='builder'?'复现反例，记录失败原因，再做最小修改并跑正反例及受影响回归。禁止跨写集补前置。若前置不符，给出最小复现、责任任务和受影响后继，停止本项。':'用独立身份和证据检查，发现问题交回责任任务。禁止更改受验代码或接受自证。',
    n.id==='A01'?'验证命令由本任务建立。先确认现有包命令，区分入口不存在与目标行为失败。':'脚本缺失、零发现、跳过或缺少真实平台必须单列，不得计作通过。',
    '回报任务、Issue、基线、实际变更路径、命令、发现/通过/失败/跳过数、证据位置、风险与下一责任人。仅本项。不得自审、合并、发布或自动领取下一项。'
  ].join('\n\n')
}
function preview(n){
  const base='docs/versions/v2.2.0/teams-l3/'
  const c={task_id:n.id,goal:n.design,integration_target:plan.target,baseline_sha:plan.baseAtPlanning,
    review_policy:n.review,validation_scope:n.scope,validation_owner:n.validationOwner,required_gates:n.gates,
    acceptance:[n.positive,n.negative,'回交 '+n.evidence],allowed_changes:n.writes,forbidden_changes:[n.forbidden],
    task_pack_ref:base+'TASKS.md §'+n.id,agent_freedom:n.freedom,execution_pack:base+'plan.mjs '+n.id,
    jit_branch:true,l3_reference:base+'L3.md §'+n.section}
  return ['<!-- ads:github -->','```yaml','schema: ads/github/v3','kind: work_item','data:',
    '  profile: type:task','  contract:',...Object.entries(c).map(([k,v])=>'    '+k+': '+JSON.stringify(v)),
    '```','','# 仅供评审 · '+n.id+' '+n.title,
    '基线仅为冻结时的版本快照。登记前换成获批的精确基线与不可变设计引用，核验 Issue 类型和策略。禁止直接发布此预览。',
    '按模板补入冻结输入、测量和证据。前置映射到真实原生 blocked-by 后双向读回。候选前置 '+(n.depends.join('、')||'无')+'。'].join('\n')
}
function preflight(dir,mirror){
  const git=(...args)=>{
    const p=spawnSync('git',['--no-optional-locks','-C',dir,...args],{encoding:'utf8',timeout:15000,env:{...process.env,GIT_TERMINAL_PROMPT:'0',GIT_NO_LAZY_FETCH:'1'}})
    return p.status===0?p.stdout.trimEnd():null
  }
  const ref='refs/remotes/origin/'+plan.target
  const remote=git('remote','get-url','origin')||''
  const trusted=/^(https:\/\/github\.com\/|git@github\.com:|ssh:\/\/git@github\.com\/)kaicreator-mm\/tally(?:\.git)?\/?$/i
  let originOK=trusted.test(remote), mirrorVerified=false
  if(mirror && !originOK){
    try{
      const path=realpathSync(mirror)
      if(!remote.includes('://')&&realpathSync(resolve(dir,remote))===path){
        const up=git('-C',path,'remote','get-url','origin')||''
        const tip=git('-C',path,'rev-parse','--verify','refs/heads/'+plan.target+'^{commit}')
        mirrorVerified=git('-C',path,'rev-parse','--is-bare-repository')==='true'&&trusted.test(up)&&!!tip&&tip===git('rev-parse','--verify',ref+'^{commit}')
        originOK=mirrorVerified
      }
    }catch{}
  }
  const head=git('rev-parse','--verify','HEAD^{commit}'),version=git('rev-parse','--verify',ref+'^{commit}')
  const dirty=git('status','--porcelain','--untracked-files=normal')
  const pin=git('show',ref+':.dev-standard/VERSION')?.replaceAll('\r','').split('\n')
  const data={originOK,mirrorVerified,head,version,planningSnapshotMatch:version===plan.baseAtPlanning,
    changedEntries:dirty==null?null:dirty?dirty.split('\n').length:0,node24:process.versions.node.split('.')[0]==='24',
    adsPin:!!pin&&['repository=kaicreator-mm/ai-development-standard','version='+plan.ads,'revision='+plan.adsRef].every(k=>pin.filter(x=>x.startsWith(k.split('=')[0]+'=')).join('')===k),
    agents:!!git('show',ref+':AGENTS.md'),nativeState:'NOT_CHECKED',authorization:'NOT_CHECKED',result:'HOLD'}
  console.log(JSON.stringify(data,null,2))
  if(!originOK||!head||!data.planningSnapshotMatch||dirty!==''||!data.node24||!data.adsPin||!data.agents)process.exitCode=2
}
function selfTest(){
  assert.deepEqual(Object.keys(playbook).sort(),[...plan.prerequisites,...plan.nodes.map(n=>n.id)].sort())
  for(const row of Object.values(playbook))assert(row.length===4 && row.every(t=>t.trim().length>8))
  const tests=[
    p=>p.nodes.push(p.nodes[0]),p=>p.nodes[1].depends.push('X99'),
    p=>p.nodes[0].depends.push('Z01'),p=>p.nodes[1].depends.push('A01'),
    p=>p.nodes[1].wave++,p=>p.nodes.at(-2).executor='builder',
    p=>p.nodes[1].negative='',p=>p.nodes.find(n=>n.id==='H08').writes.push('apps/tally-host/src/task-index/'),
    p=>p.nodes.at(-2).requirements.pop(),p=>p.nodes[0].nativeIssue=1]
  for(const mutate of tests){const copy=structuredClone(plan); mutate(copy);assert.throws(()=>check(copy))}
  assert.throws(()=>check(plan,read('edges.tsv').replace('A01\tA02','A02\tA01')))
  assert(conflicts('x/','x/y')&&!conflicts('x/','xx/y'))
  for(const n of plan.nodes){
    assert(prompt(n).includes(n.steps)&&!prompt(n).includes('undefined'))
    assert(preview(n).includes('task_id: "'+n.id+'"'))
  }
  console.log('PASS · 11 invalid plans rejected · 48 prompts · 48 previews')
}
const [arg,id]=process.argv.slice(2)
const stats=check(plan)
if(arg==='--check')console.log('PASS · nodes / edges / layers',stats.join(' / '))
else if(arg==='--self-test')selfTest()
else if(arg==='--preflight'&&id)preflight(id,process.argv[4])
else if(plan.prerequisites.includes(arg)){
  const doc=read('PRE_FREEZE.md')
  console.log('# '+arg+' 验证提示词\n先核对 CODEX_START.md。仅在已授权隔离环境补缺口，不改产品。先列原有证据，再给本项复现及反例，记录输入摘要、平台、退出码和裁决。无真实运行不得填 PASS。\n'+
    recipe(arg)+'\n\n## 必须覆盖的验证条件\n\n'+doc.split('\n').find(line=>line.startsWith('| '+(arg.startsWith('U2')?'U2L':arg)+' '))+
    (arg.startsWith('U2')?'\n本轮只验证 '+(arg==='U2L'?'Linux':'原生 Windows')+'。':'')+
    '\n\n**报告**　先列目标、平台、既有证据和缺口，再逐项给出输入、干预时点、预期、实测、原始记录、结论及责任人。限本项，禁止推断已批准。\n\n'+
    (arg==='U4'?'\n'+section(doc,'必须区分的验证向量').toString():''))
}else{
  const n=plan.nodes.find(n=>n.id===(arg==='--issue'?id:arg))
  if(!n){console.error('node plan.mjs --check | --self-test | --preflight REPO | --issue ID | ID');process.exitCode=2}
  else console.log(arg==='--issue'?preview(n):prompt(n))
}

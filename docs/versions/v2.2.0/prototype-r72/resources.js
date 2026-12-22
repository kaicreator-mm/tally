'use strict';
// Offline fixtures. No production credentials, network calls or remote permissions.
function makeResources({copy,same,archive:A}){
  const groups={
    llm:['LLM 配置','BrainCircuit'],agent:['Agent 配置','Bot'],ci:['CI 流水线','Workflow'],
    github:['GitHub','FolderGit2'],sdk:['SDK 与工厂','Boxes']
  };
  const defaults=()=>({
    llm:{provider:'本机兼容服务',endpoint:'http://127.0.0.1',port:'11434',model:'tally-code-14b',context:'32768',timeout:'90',auth:'本机无凭据'},
    agent:{runner:'本地执行器',parallel:'4',host:'Linux',isolation:'每次尝试独立工作区',limit:'30',planner:'继承工程模型',tester:'继承工程模型',builder:'继承工程模型',validator:'独立确定性校验'},
    ci:{provider:'Woodpecker',pipeline:'.woodpecker/verify.yml',trigger:'候选生成后手动运行',runner:'linux-x64',minutes:'20',auth:'ref.ci.runner'},
    github:{owner:'tally-lab',repo:'domain-{id}',branch:'version/v1',mode:'按任务分支',auth:'ref.github.project',rights:'读取与提交草案'},
    sdk:{version:'0.11.11',forge:'本机服务',ux:'本机服务',sim:'本机服务',target:'staging'}
  });
  const initial=()=>({base:defaults(),overrides:{},log:[],drafts:{},pins:{validity:'1.0.0',approval:'1.0.0',roles:'1.0.0',inbox:'1.0.0',boundary:'1.0.0'},custom:[],changes:[]});
  const current=(d,key)=>d.env.overrides[key]||d.env.base[key];
  const effective=d=>Object.fromEntries(Object.keys(groups).map(k=>[k,copy(current(d,k))]));
  const repo=(d,c)=>c.owner+'/'+c.repo.replace('{id}',d.id.toLowerCase());
  const model=x=>x.provider==='关闭'?'关闭':x.provider+' / '+x.model;
  const full=(n,lo,hi)=>/^[1-9]\d*$/.test(n)&&Number(n)>=lo&&Number(n)<=hi;
  const pathOK=s=>/^[a-zA-Z0-9._/-]+$/.test(s)&&!s.includes('..')&&!s.startsWith('/')&&!s.endsWith('/')&&!s.includes('//');
  function inspect(d,key,c){
    const rows=[];
    const check=(field,label,ok,fail)=>rows.push({field,label,ok:!!ok,detail:ok?'通过':fail});
    if(key==='llm'){
      const local=c.provider==='本机兼容服务';
      if(local)check('port','本机端点响应',['http://127.0.0.1','http://localhost'].includes(c.endpoint)&&c.port==='11434','模拟服务仅在本机 11434 端口响应。');
      if(c.provider!=='关闭'){
        check('model','模型档位',(local?['tally-code-14b','tally-code-7b']:['codex-local']).includes(c.model),'所选档位未安装，请选择可用模型。');
        check('context','上下文窗口',[8192,16384,32768,65536].includes(+c.context),'请选择 8K 到 64K 的上下文。');
        check('timeout','响应超时',full(c.timeout,10,600),'请输入 10 至 600 秒。');
        check('auth','授权引用',c.auth===(local?'本机无凭据':'ref.codex.local'),'CLI 需要 ref.codex.local，不能沿用失效引用。');
      }else check('provider','仅确定性工具',true);
    }
    if(key==='agent'){
      check('parallel','任务并发上限',full(c.parallel,1,8),'请输入 1 至 8 的整数。');
      check('limit','单次任务时限',full(c.limit,1,120),'请输入 1 至 120 分钟。');
      check('runner','执行器与宿主',c.runner!=='远程执行器（失联）','执行器无回执。请选择本地执行器。');
      check('isolation','写入范围隔离',c.isolation==='每次尝试独立工作区','共享写目录无法隔离不同任务。');
      check('validator','验包职责隔离',c.validator!=='由构建者自验','验包必须与构建者分开。');
    }
    if(key==='ci'){
      const prefix=c.provider==='Woodpecker'?'.woodpecker/':c.provider==='GitHub Actions'?'.github/workflows/':'local/';
      check('pipeline','流水线入口',pathOK(c.pipeline)&&c.pipeline.startsWith(prefix)&&/\.ya?ml$/.test(c.pipeline),'请使用 '+prefix+' 下的 YAML 文件。');
      check('runner','运行节点',c.runner!=='节点离线','当前运行节点离线，请重新选择。');
      check('minutes','运行时限',full(c.minutes,5,120),'请输入 5 至 120 分钟。');
      check('auth','读取检查结果',c.auth!=='引用已失效','无法读取流水线结果，检查凭据引用。');
    }
    if(key==='github'){
      check('owner','组织或用户',/^[\w-]{1,39}$/.test(c.owner),'请填写组织名，不要粘贴 URL。');
      check('repo','领域仓库路径',/^[a-zA-Z0-9._-]+$/.test(c.repo.replace('{id}',d.id))&&!c.repo.includes('..')&&c.repo!=='.','请输入仓库名，可使用一次 {id}。');
      check('branch','目标分支',pathOK(c.branch)&&!c.branch.endsWith('.lock')&&!c.branch.startsWith('-'),'请使用合法的目标分支名，例如 version/v1。');
      check('auth','授权引用',c.auth!=='引用已失效','当前凭据引用不可用。');
      check('rights','任务提交权限',c.rights==='读取与提交草案','只读连接不能创建任务提交，请选择草案权限。');
    }
    if(key==='sdk'){
      check('version','SDK 基线',c.version==='0.11.11','当前样例要求 0.11.11，请切回目标版本。');
      for(const [k,s] of [['forge','Domain Forge'],['ux','Domain UX'],['sim','Domain Simulator']])
        check(k,s,c[k]!=='服务不可用','模拟服务未响应，请切换到可用的工厂实例。');
    }
    return rows;
  }
  const valid=rows=>!!rows?.length&&rows.every(r=>r.ok);
  const keyFor=(scope,key)=>scope+'-'+key;
  function draft(d,scope,key){
    const k=keyFor(scope,key);
    if(!d.env.drafts[k])d.env.drafts[k]={value:copy(scope==='base'?d.env.base[key]:current(d,key)),inherit:false};
    return d.env.drafts[k];
  }
  function probe(d,scope,key){
    const f=draft(d,scope,key);
    const val=f.inherit?d.env.base[key]:f.value;
    f.proof={value:copy(val),inherit:f.inherit,rows:inspect(d,key,val),when:new Date().toISOString()};
    return valid(f.proof.rows);
  }
  const verified=(d,scope,key,f)=>valid(f.proof?.rows)&&f.proof.inherit===f.inherit&&same(f.proof.value,f.inherit?d.env.base[key]:f.value);
  function apply(domains,d,scope,key){
    const f=draft(d,scope,key),base=scope==='base';
    if(!verified(d,scope,key,f))return false;
    const targets=base?domains:[d],val=f.inherit?d.env.base[key]:f.value;
    if(targets.some(x=>!valid(inspect(x,key,val))))return false;
    for(const x of targets){
      const before=copy(base?x.env.base[key]:current(x,key)),previouslyInherited=!x.env.overrides[key];
      if(base)x.env.base[key]=copy(val);
      else if(f.inherit)delete x.env.overrides[key];
      else x.env.overrides[key]=copy(val);
      x.env.log.unshift({key,scope,before,after:copy(val),previouslyInherited,inherit:f.inherit,when:new Date().toISOString(),proof:copy(f.proof)});
      x.model=model(current(x,'llm'));
      delete x.env.drafts[keyFor(scope,key)];
      if(base&&previouslyInherited){
        const local=x.env.drafts[keyFor('domain',key)];
        if(local&&!local.dirty)delete x.env.drafts[keyFor('domain',key)];
      }
    }
    return true;
  }
  function entry(id,name,type,owner,icon,task,summary,input,output,effect,avoid,change,deps=[],extra={}){
    return {id,name,type,owner,icon,task,summary,input,output,effect,avoid,change,deps,
      source:'sample/'+owner.toLowerCase().replace(/ /g,'-')+'/'+id,
      versions:[
        {v:'1.2.0-rc.1',state:'候选',sdk:'0.12.0',note:'切换到下一版接口，未通过当前 SDK 消费验证。'},
        {v:'1.1.0',state:'稳定',sdk:'0.11.11',note:change},
        {v:'1.0.0',state:'稳定',sdk:'0.11.11',note:'首个稳定接口，保留基础判断和异常出口。'},
        {v:'0.9.0',state:'已停用',sdk:'0.11.11',note:'来源已失效，仅保留历史记录，禁止新增引用。'}
      ],...extra};
  }
  const catalog=[
    entry('validity','有效期检查','Element','Domain Forge','CalendarCheck','T02','识别制度、价表和手册是否在有效期内。','生效日、截止日、检查日','有效 / 已过期 / 待补证','只读','无法判断设备型号是否匹配','新增反向日期校验和异常原因，不再将无效区间当作过期。'),
    entry('approval','金额审批决策','领域包','Domain Forge','GitPullRequest','T02','按已确认的规则和策略阈值返回审批路径。','申请金额、策略、制度依据','免审 / 交主管 / 待补证','只读','不提交订单，不授予审批权限','增加阈值依据回传，保留等额边界。',['validity']),
    entry('roles','审批身份约束','Element','DomainHarness','ShieldCheck','T03','核对处理人身份，阻止申请人自批。','申请人、处理人、角色','允许 / 拒绝 / 待补证','只读','不能代替审计记录','补充未核实身份的拒绝原因。'),
    entry('inbox','主管审批待办','交互组件','Domain UX','Inbox','T03','使用统一的审批决定显示主管待办。','申请摘要、审批决定、角色','待办列表与处理入口','确认后请求业务写入','不能独立计算审批阈值','加入回执未知时的查询动作。',['roles']),
    entry('boundary','金额边界场景','验证工具','Domain Simulator','FlaskConical','T04','生成阈值上下界、等额和缺证输入。','阈值、比较方式','公开测试向量','仅写场景文件','不产生独立验收结论','补充最小阈值为 1 时的零值反例。'),
    entry('quote','普通商品报价适配','领域包','Domain Forge','ShoppingCart','T05','用有效价表试算普通商品的整数总额。','单价、件数、价表状态','金额 / 拒绝 / 待补证','只读','不适用于折扣或批量优惠','加入价目冲突识别及明确的失败出口。',['validity']),
    entry('receipt','回执去重','Element','DomainHarness','CheckCheck','T06','对同一业务请求只接受一次写入。','业务标识、已确认事件','首次确认 / 已处理','写入一次事件','不能用新请求标识重放未知结果','新增重复请求的原回执引用。'),
    entry('admin','领域管理后台','工程模板','Domain UX','PanelsTopLeft','T06','组装领域建设、业务管理及版本入口。','业务根、已验证的包和使用端','管理后台模块','只写生成目录','禁止派生凭据、训练材料或历史单据','增加按模块的差异预览和独立恢复点。'),
    entry('smoke','交付冒烟检查','验证工具','Domain Simulator','Activity','T07','回放写入、审批端和等额规则。','候选清单、预发布目标','检查结果和失败项','隔离样例写入','不能替代完整回归','增加等额规则回放。'),
    entry('stamp','电子签章适配','交互组件','Domain UX','FileCheck2','T03','预留审批后签章入口，需要签章服务。','已批准订单引用','签章回执','外部副作用','缺少服务合同时禁止启用','尚未核实外部服务来源。',[],{blocked:'未取得签章服务来源及执行契约，仅供浏览。'})
  ];
  const list=d=>[...catalog,...d.env.custom];
  const find=(d,id)=>list(d).find(c=>c.id===id);
  const versions=(c,v)=>c?.versions.find(n=>n.v===v);
  const recommended=c=>c.versions.find(n=>n.state==='稳定').v;
  const pins=(d,r=d.draft)=>Object.fromEntries(Object.entries(d.env.pins).filter(([id])=>r.pricing!==false||find(d,id)?.task!=='T05').sort(([a],[b])=>a.localeCompare(b)));
  function reason(d,c,v,r=d.draft){
    const version=versions(c,v);
    if(!version)return '该版本不存在。';
    if(c.blocked)return c.blocked;
    if(version.state==='已停用')return '该版本来源失效，禁止新增引用。';
    if(version.sdk!==current(d,'sdk').version)return '要求 SDK '+version.sdk+'，当前为 '+current(d,'sdk').version+'。';
    if(version.state!=='稳定')return '候选版本不能用于交付。';
    if(c.task==='T05'&&r.pricing===false)return '当前领域没有报价范围。';
    return '';
  }
  const family=c=>c.from||c.id;
  function evaluate(c,v,scenario,r){
    const modern=v!=='1.0.0'&&v!=='0.9.0';
    const cases={
      validity:[['有效 · 适配 M2','有效，后续适配检查通过'],['手册已过期','已过期，要求补证'],['有效 · 仅适配 M1','有效，后续适配检查拒绝 · 机型不符'],['缺截止日','待补证'],['截止日早于生效日',modern?'无效日期区间，待补证':'已过期']],
      approval:[['等于阈值 '+r.limit,r.op==='gte'?'待主管审批':'免主管审批'],['高于阈值','待主管审批'],['缺少制度','待补证']],
      roles:[['主管 B','允许'],['申请人 A 兼主管','拒绝自批'],['角色未确认','待补证']],
      inbox:[['待主管审批','在主管端展示'],['已批准','移出待办'],['写后断连',modern?'先查询回执':'结果未知']],
      boundary:[['当前阈值',[+r.limit-1,+r.limit,+r.limit+1].join(' / ')],['阈值为 1',modern?'0 拒绝 / 1 等额 / 2 超额':'1 等额 / 2 超额']],
      quote:[['三件普通商品',String(3*Number(r.price||1250))],['负数量','拒绝'],['缺价','待补证']],
      receipt:[['首次提交','新增一次事件'],['重复提交',modern?'返回原回执，零新增':'已处理，零新增']],
      admin:[['首次建设','仅建立后台骨架'],['增量建设','保留原业务记录']],
      smoke:[['服务正常','通过'],['存储超时','检查失败，保留原版']],
      stamp:[['缺签章服务','拒绝启用']]
    };
    const options=cases[family(c)],i=Number(scenario)||0;
    return {options,result:options[i]?.[1]||options[0][1]};
  }
  function trial(d,id,v,scenario){
    const c=find(d,id),input=copy(d.draft);
    if(!c||!versions(c,v)||!evaluate(c,v,scenario,input).options[+scenario])return null;
    const {options,result}=evaluate(c,v,scenario,input);
    return {id,v,scenario,example:options[+scenario][0],result,block:reason(d,c,v),input,when:new Date().toISOString()};
  }
  function pin(d,id,v,proof){
    const c=find(d,id);
    if(reason(d,c,v)||!proof||proof.id!==id||proof.v!==v||proof.block||!same(proof.input,d.draft)||
       !same(evaluate(c,v,proof.scenario,d.draft).options[+proof.scenario],[proof.example,proof.result])||d.env.pins[id]===v)return false;
    const before=copy(d.env.pins),next=copy(before);
    for(const k of c.deps){
      const obj=find(d,k),depVersion=next[k]||recommended(obj);
      if(reason(d,obj,depVersion))return false;next[k]=depVersion;
    }
    next[id]=v;d.env.pins=next;
    d.env.changes.unshift({id,v,before,after:copy(next),proof,when:new Date().toISOString()});return true;
  }
  function undo(d){
    const last=d.env.changes[0];
    if(!last||!same(last.after,d.env.pins))return false;
    if(Object.entries(last.before).some(([id,v])=>reason(d,find(d,id),v,{pricing:true})))return false;
    d.env.pins=copy(last.before);(d.env.undone||(d.env.undone=[])).push(d.env.changes.shift());return true;
  }
  function derive(d,c,v,name){
    if(!name.trim()||c.from||list(d).some(t=>t.name===name.trim())||reason(d,c,v))return false;
    const item={...copy(c),id:'fork-'+d.id+'-'+(d.env.custom.length+1),from:c.id,fromVersion:v,owner:d.name,name:name.trim(),
      source:'private/'+d.id+'/'+c.id+'@'+v,versions:[{...versions(c,v),note:'继承公开接口及样例，保留上游版本引用。'}]};
    d.env.custom.push(item);return item;
  }
  function snapshot(d,r){
    const config=effective(d),components=pins(d,r);
    const rules=Object.entries(components).map(([id,v])=>{
      const c=find(d,id);
      return {id,v,task:c.task==='T05'?'T06':c.task,source:c.source,origin:c.from||id,requires:copy(c.deps)};
    });
    const body={config,components,rules,repository:repo(d,config.github)};
    return {...body,key:A.oid(body),label:model(config.llm)};
  }
  const match=(d,j)=>snapshot(d,j.r).key===j.resources.key;
  function adopt(d,j){
    if(!j||j.stage!=='plan'||j.domain!==d.id||match(d,j))return false;
    const before=j.resources.key;
    const next=snapshot(d,j.r);
    if(j.previous&&same(next.components,j.previous.components)&&same(j.r,j.previous.r))return false;
    j.resources=next;j.model=next.label;j.review.design=null;
    j.audit.push({n:j.audit.length+1,time:new Date().toISOString(),role:'工程负责人',action:'更新待审批次配置',detail:before.slice(0,10)+' → '+j.resources.key.slice(0,10),subject:j.resources.key});
    return true;
  }
  return {groups,defaults,initial,current,effective,repo,model,inspect,valid,draft,probe,verified,apply,catalog,list,find,versions,recommended,pins,reason,evaluate,trial,pin,undo,derive,snapshot,match,adopt};
}
if(typeof module!=='undefined'&&module.exports)module.exports=makeResources;

if(!Array.prototype.at)Object.defineProperty(Array.prototype,"at",{value:function(n){return this[n<0?this.length+n:n]}});
const procurement=[
 [
  "C1",
  "",
  "工程 Agent",
  "将已核准的 L2 接口投影为可执行契约和测试替身",
  "contracts/approval/",
  "决策枚举、角色、回执、反馈字段与 L2 一致，拒绝未声明状态"
 ],
 [
  "F1",
  "C1",
  "Forge",
  "细化审批包内部模块、SDK 选型与测试映射",
  "engineering/approval/",
  "每条规则有实现位置和测试，未改变接口或写入权限"
 ],
 [
  "F2",
  "F1",
  "Forge",
  "实现有效策略解析与来源核对",
  "packages/approval/policy/",
  "缺失、失效、冲突的参数均不能产生放行结果"
 ],
 [
  "F3",
  "F1",
  "Forge",
  "实现纯金额判断函数",
  "packages/approval/decide/",
  "用已解析策略样本验证 999、1000、1001 及无效金额，无写入"
 ],
 [
  "F4",
  "F2 F3",
  "Forge",
  "将策略与判断组合为审批工作流，定义补证出口",
  "packages/approval/flow/",
  "缺证后补交再判断，未确认时无审批副作用"
 ],
 [
  "F5",
  "F4",
  "Forge",
  "生成静态公开入口、依赖清单和审批包候选",
  "packages/approval/export/",
  "仅导出批准入口，可从已接受输出重建同一包"
 ],
 [
  "V1",
  "F5",
  "独立验证者",
  "仅凭包与公开依赖，在干净宿主验包",
  "evidence/package/",
  "按独立预期验证公开行为、错误和副作用，回执绑定包摘要"
 ],
 [
  "H1",
  "C1",
  "宿主 Agent",
  "实现订单授权、幂等确认及写后回读",
  "apps/host/approval/",
  "自批被拒绝，重试最多产生一次事件，断连可查询"
 ],
 [
  "U1",
  "C1",
  "UX",
  "规划角色旅程、页面状态与恢复动作",
  "engineering/ux/",
  "覆盖待补证、拒绝、未知、过期及恢复，不复制业务规则"
 ],
 [
  "U2",
  "U1",
  "UX",
  "生成申请端提交与结果页",
  "apps/request/",
  "按契约替身展示实际结果与补证，金额不在客户端判定"
 ],
 [
  "U3",
  "U1",
  "UX",
  "生成主管待办、确认与回读",
  "apps/review/",
  "待办来自宿主，响应未知时先查询，禁止盲目重试"
 ],
 [
  "U4",
  "U2 U3 H1 V1",
  "UX",
  "绑定两端、宿主和已验包版本",
  "apps/bindings/",
  "同一订单两端状态一致，回读关联原请求 ID"
 ],
 [
  "EV1",
  "C1",
  "Simulator",
  "实现授权反馈投影、去重与版本关联",
  "evolution/feedback/",
  "未授权数据不进入实验，重复事件只计一次"
 ],
 [
  "EV2",
  "C1",
  "Simulator",
  "生成边界场景与确定性回放工具",
  "evolution/replay/",
  "同输入和版本可复现，模拟数据独立于真实订单"
 ],
 [
  "EV3",
  "EV1 EV2 V1",
  "Simulator",
  "实现新旧候选对照、硬约束检查和退化报告",
  "evolution/evaluation/",
  "固定两版、数据与预算，违反硬约束拒绝建议，禁止直接生效"
 ],
 [
  "EV4",
  "EV3",
  "Simulator",
  "封装可安装的进化后端与模型策略",
  "evolution/export/",
  "可脱离工厂运行，反馈中断可恢复，未获准模型关闭"
 ],
 [
  "A1",
  "U4 EV4",
  "集成 Agent",
  "组合已验包、宿主、交互、进化后端和复用的报价包",
  "integration/app/",
  "锁定准确版本，应用脱离工厂服务启动，禁止覆盖手写扩展"
 ],
 [
  "V2",
  "A1",
  "独立验证者",
  "执行跨端、权限、恢复和进化隔离验收",
  "evidence/app/",
  "核对真实回读、反馈去重和原订单，模拟结果无生产写入"
 ],
 [
  "R1",
  "V2",
  "封装 Agent",
  "封装应用候选并生成证据索引",
  "dist/candidate/",
  "只引用已验组合，记录最终制品摘要并转交交付页复检"
 ]
];
const teams=[
 ['需求','产品经理','产品文档','FileText','提取用户目标、异常和验收标准','哪些人遇到什么问题，什么结果才算完成？','行为规格与反例','订单恢复的范围和例外'],
 ['架构','架构师','架构图与技术方案','Layers','确定模块、接口与数据边界','现有模块能否复用？需要隔离哪些写入？','依赖方向与接口契约','作业状态和重试幂等'],
 ['实现','开发工程师','通过集成测试的可运行产品','CodeXml','拆分可独立提交的实现工作','如何拆分可并行开发的模块？我会保留集成测试作为交付条件。','工作区隔离与局部验证','按请求键复用作业'],
 ['测试','测试工程师','测试方案与验收报告','FlaskConical','制定系统验证和验收策略','哪些场景必须独立验证？谁来确认验收结果？','边界值与故障注入','中断、重放和未授权访问'],
 ['运维','运维工程师','部署脚本与运行记录','Activity','确定发布、观察和恢复策略','发布前需要检查哪些指标，异常时如何恢复？','渐进发布与回退','超时后先查询写入回执']
];
const defaults={
 models:[['工程推理','LiteLLM','planning','启用'],['轻量执行','LiteLLM','builder','启用']],
 agents:['codex','zcode','domain-forge','domain-ux','domain-simulator'].map((x,i)=>[x,x,i?'轻量执行':'工程推理','启用']),
 ci:['Woodpecker','https://ci.example.test','.woodpecker.yml','启用'],
 system:['Tally 用户','tally','浅灰','简体中文'],limit:'3'
};
const samples=[
 ['Atlas 订单中心','ATL','v2.4.1','订单导出断点续传','服务重启后继续导出 CSV，重复请求不能生成第二份文件。','第 600 行重启后仍为 1,248 笔，同一请求只生成一份文件。'],
 ['Relay 数据导入','RLY','v1.8.2','修复 CSV 首列乱码','导入带 BOM 的 CSV 时识别首列 order_id，正文保持原值。','仅清除首字符 BOM，空文件返回原错误码。'],
 ['采购协同','PO','v1.1.0','采购审批与主管待办','申请达到 1,000 元转主管审批，禁止自批，依据缺失要求补证。','等额单进入主管待办，重复批准只有一次事件。'],
 ['Domain Harness SDK','SDK','v0.11.11','公开契约兼容性','在消费方样例中验证公开入口与回执类型。','消费方仅依赖公开模块，类型检查和回放均通过。']
];
const options=[
 ['标准产品分析','精简需求','领域蓝图'],
 ['模块化设计','沿用现有架构','隔离适配层'],
 ['并行开发','串行开发','最小修改'],
 ['完整验证','串行验证','验收已测制品'],
 ['预发布后切换','仅准备脚本','快速发布']
];
function rowsFor(w,i,d){
 const topic=d.goal,ac=d.check,small=d.mode===1,domain=w.domain||i===0&&d.mode===2;
 let rows;
 if(i===0){
 rows=[['P1','','提炼用户场景','product/stories.md',topic],['P2','P1','定义验收与反例','product/acceptance.md',ac]];
 if(domain)rows.push(['PB','P1','产品蓝图与规则审查','blueprint/index.md','DKE → SAP → DIS / ECP · 来源、规则、示例与约束可追踪','domain-forge']);
 rows.push(['PR',domain?'P2 PB':'P2','整理产品文档','product/PRD.md',ac]);
 if(small)rows=rows.slice(-1)
 }
 if(i===1){
 rows=[['A1','','技术方案与选型','architecture/decision.md',d.mode===2?'隔离适配层，旧接口保留只读访问':'复用既有存储与公开契约'],
 ['A2','A1','模块划分与架构图','architecture/modules.md','界面仅访问服务，存储由服务端持有'],['A3','A1','定义接口与异常','architecture/api.md','约束写入者、重试和冲突返回值'],
 ['AR','A2 A3','汇总架构设计','architecture/L2.md','模块职责、失败路径与测试约束一致']];
 if(small)rows=rows.slice(-1)
 }
 if(i===2){
 const atlas=w.case==='ATL',csv=w.case==='RLY';
 rows=[['D1','','定义行为契约','src/contract.ts',ac],
 ['D2','D1',atlas?'保存作业与游标':csv?'清理表头 BOM':'实现业务处理','src/service.ts',ac],
 ['D3','D1',atlas?'按请求键去重':'检查历史输入','src/guard.ts',atlas?'同租户重复请求只创建一次作业':'保留旧调用与拒绝条件'],
 ['D4','D1',atlas?'恢复入口与进度':'调整结果呈现','ui/result.ts','错误可恢复，回读结果与服务一致','zcode'],
 ['D5','D2 D3 D4','组装可运行制品','app/main.ts','入口可启动，配置与接口已绑定'],
 ['IT','D5','集成测试与启动检查','reports/integration.json','跨模块调用、权限、启动和回读全部通过','Woodpecker']];
 if(domain)rows=procurement.map(([id,deps,tool,name,file,check])=>[id,deps,name,file.endsWith('/')?file+'index.ts':file,check,({Forge:'domain-forge',UX:'domain-ux',Simulator:'domain-simulator'})[tool]||'codex']);
 if(domain)rows[rows.length-1]=['IT','V2','集成测试与制品封装','dist/integration.json','脱离工厂启动，审批、回读与反馈隔离通过','Woodpecker'];
 if(d.mode===2)rows=[rows[1],rows.at(-1)];
 }
 if(i===3){
 rows=[['Q1','','制定测试方案','qa/plan.md','区域覆盖、输入数据和退出条件明确'],
 ['Q2','Q1','设计验收方案','qa/acceptance.md',ac],['Q3','Q1','独立系统测试','qa/system.md','正常、越权、重放、中断恢复','Woodpecker'],
 ['QA','Q2 Q3','验收测试与报告','qa/report.md',ac]];
 if(d.mode===2)rows=rows.slice(-1)
 }
 if(i===4){
 rows=[['O1','','生成部署脚本','ops/deploy.sh','校验版本后执行预发布'],['O2','','准备回退脚本','ops/rollback.sh','恢复旧入口，不重复写入'],
 ['O3','O1 O2','预发布与冒烟','ops/smoke.md','启动、读写、旧数据与回退验证','Woodpecker'],
 ['OP','O3','确认生产切换','ops/release.md','仅切换已验收的候选'],['O5','OP','核对运行指标','ops/health.md','写入成功，读回与生产记录一致']];
 if(small)rows=rows.slice(0,2)
 }
 const serial=rows.length===1||(small&&i!==4)||i===2&&d.mode===2||i===4&&d.mode===2;
 return rows.map(([id,deps,name,file,check,agent],n)=>node(id,serial?(n?rows[n-1][0]:''):deps,name,file,check,agent||d.agent))
}
function scaffold(w,t){
 if(t.id==='D3'&&w.case==='ATL')return `export function requestKey(tenant: string, id: string) {
  return JSON.stringify([tenant, id])
}`;
 if(t.id==='D2'&&w.case==='RLY')return "export const header = (s: string) => s.replace(/^\\uFEFF/, '')";
 if(t.id==='D2'&&w.case==='ATL')return `export function resume(saved: number, size: number) {
  return Math.min(Math.max(0, saved), size)
}`;
 if(t.file.endsWith('.sh'))return '#!/bin/sh\nset -eu\n# 演练脚本，只输出拟执行动作\nprintf "%s\\n" "'+(t.id==='O1'?'stage $CANDIDATE && smoke':'restore $PREVIOUS && check')+'"';
 return '// '+t.name+'\nexport function execute(input: string) {\n  if (!input.trim()) throw new Error("missing input")\n  return input.trim()\n}'
}
const libs=[['持久作业','1.1','游标与快照一起保存','jobs/checkpoint.ts'],['表头解码器','1.2','支持流式首字符与 UTF-8 BOM','csv/header.ts'],['策略读取器','1.1','缺少审批依据时拒绝放行','policy/read.ts'],['公开契约','0.11.11','仅调用已公开的 SDK 入口','sdk/public.ts']];
function decisions(w,i,mode){
 if(i===0){
 if(mode===2)return ['产品蓝图依据','确认规则与边界案例，后续逐项实现',['制度与审批规则','既有产品契约','用户访谈与样例']];
 if(w.case==='ATL')return ['重启后数据范围','决定导出行数与恢复断点',['沿用发起时快照','按当前数据重建']];
 if(w.case==='RLY')return ['输入覆盖','保持正文和原有错误码',['只覆盖 CSV 文件','流式与批量入口']];
 return ['目标用户','产品文档的主要服务对象',null]
 }
 return [
 null,['异常处理','影响架构约束和任务验收',['失败后按请求键重试','失败即停止，转人工处理']],
 ['实现约束','影响领取时的任务上下文',['保留公开接口，复用现有组件','使用适配层隔离旧接口','先固定反例，再调整实现']],
 ['重点验证','形成独立测试样本和验收记录',['中断恢复与重复请求','权限收回与越权访问','旧接口兼容与空输入']],
 ['回退条件','生产只接受已验证的候选',['写入失败立即隔离','连续三次超时后隔离','健康检查失败后隔离']]
 ][i]
}
function decisionOf(w,i,d){
 const [name,,opts]=decisions(w,i,+d.mode);
 const value=d.rule&&(!opts||opts.includes(d.rule))?d.rule:opts?.[0]||'项目使用者';
 return [name,value]
}
function testsFor(w,g){
 const k=g.rule?.[1],sample=k==='权限收回与越权访问'?['移除调用者写权限后提交','拒绝请求，原记录保持不变']:k==='旧接口兼容与空输入'?['旧客户端提交空值','沿用历史校验错误']:['中断后重复提交同一请求','只保留一次有效结果'];
 return [['主场景',w.goal,w.check||g.check],['独立验证',...sample],['验收样本',g.goal,g.check]]
}

// Each verification row defines one concrete input, expected response, and
// responsible implementation node. Executed receipts live on task attempts.
function systemCases(w,g){
 const id=(n)=>'TS-'+String(n).padStart(2,'0');
 const rows=w.case==='ATL'?[
 ['锁定快照与导出','从样例租户读取 '+(g.check.includes('1,284')?'1,284':'1,248')+' 笔订单并完成 CSV 导出',g.check.includes('1,284')?'新快照 1,284 笔；旧分片作废':'原快照 1,248 笔，文件仅一份','导出文件数量与固定快照一致，校验摘要相符','D2'],
 ['断点恢复','写到第 600 行主动重启服务','从有效检查点续写，无漏行或重复行','600 行检查点已恢复，余下分片仅写入一次','D2'],
 ['幂等重放','两次并发请求后重试三次，使用同一请求键','只生成一个作业和一份文件','返回同一作业 ID JOB-208，产物数 1','D3'],
 ['权限撤回','写到第 600 行后撤回下载权限，再发起续写','拒绝续写，不生成第 601 行，记录拒绝事件','HTTP 403；临时分片未追加；审计记录 1 条','D2'],
 ['旧客户端','使用已有客户端查询完成作业','公开字段与老版一致，状态可查询','旧客户端读到 completed 和同一文件引用','D4'],
 ['异常响应与读回','写入成功后断开响应，再查询同一作业','可查询实际回执，未知结果不盲目重试','读回 job_id 与写入回执一致，无重复文件','D5']
 ]:w.case==='RLY'?[
 ['合法输入','导入带 UTF-8 BOM 的 CSV','首列为 order_id，正文保持原值','order_id 正确识别，正文摘要相同','D2'],
 ['非法输入','提交空文件','返回原有参数错误码','EMPTY_CSV，无数据写入','D2'],
 ['兼容回归','导入不含 BOM 的历史样例','原结果保持一致','旧样例行数与摘要一致','D2']
 ]:w.case==='PO'?[
 ['等额边界','申请金额 1000','进入主管待办','待办记录 1 条','A1'],
 ['角色拒绝','申请人自行审批','拒绝自批，不产生审批事件','拒绝自批，审批事件 0 条','H1'],
 ['回执重放','主管批准后断开，再查询相同请求','只产生一次有效审批记录','批准记录 1 条，读回一致','H1'],
 ['缺失依据','未附有效策略依据','进入待补证，停止批准','补证状态可见，原订单不变','F4']
 ]:[
 ['公开契约',w.goal,w.check,'按当前契约得到预期输出','D2'],
 ['异常输入','提交空值或未授权请求','拒绝非法输入，不产生业务副作用','返回拒绝回执，业务数据不变','D2'],
 ['回归验证','重放原有合法样例','已确认行为及公开接口保持一致','原有样例全部通过','D3']
 ];
 return rows.map(([name,input,expected,actual,task],n)=>({id:id(n+1),name,input,expected,actual,task:get(w.graphs[2]||{nodes:[]},task)?.id||w.graphs[2]?.nodes.find(t=>t.id!=='IT')?.id||'IT',duration:[420,1830,720,960,340,550][n]}))
}
function opsCases(w,p,g,t){
 const target=g.candidate||w.graphs[2]?.output||'待绑定';
 const prev=g.restore||g.base,shared=[
 ['OP-01','制品与配置','核对候选摘要及部署配置','制品与验收报告匹配；必需参数齐全',target+' · 摘要匹配；配置校验通过'],
 ['OP-02','启动与就绪','部署隔离环境 staging，查询 /ready','HTTP 200；依赖就绪','HTTP 200 · 数据库可连接 · 3/3 实例就绪'],
 ['OP-03','读写与回读','脱敏样例提交一次写入后按请求键查询','一次写入；读回同一记录；无重复','写入 1 次 · 回读 1 次 · 重复 0'],
 ['OP-04','兼容与迁移','从上一稳定版本复制隔离样例，验证旧入口','旧数据可读；迁移可恢复','旧版样例回归通过，未修改生产数据'],
 ['OP-05','10 分钟观察窗口','模拟预发布流量，采集错误率和队列','错误率低于 0.5%；队列不持续增长','0.2%（2/1000） · 队列 18 → 7 → 0'],
 ['OP-06','回退演练','隔离环境切回 '+prev+' 并核查在途写入','恢复旧入口；无重复请求；生产保持原版','隔离回退成功；请求去重通过；生产保留 '+prev]
 ];
 const rows=t.id==='O5'?[
 ['H-01','运行制品读回','查询 /version 和 /ready','运行版本等于已批准候选；入口可达',p.active+' · HTTP 200'],
 ['H-02','业务回归','使用脱敏样例检查一次写入和回读','写入成功且读回一致','写入 1 次 · 回读一致 · 重复 0'],
 ['H-03','运行指标','模拟切换后 10 分钟健康探针','错误率低于 0.5%；P95 不超过 300ms；队列无积压','错误率 0.1% · P95 168ms · 队列 0']
 ]:shared;
 return rows.map(([id,name,input,expected,actual])=>({id,name,input,expected,actual,task:t.id,duration:300}))
}

const priorDemo=demo;
demo=function(){
 const s=priorDemo();
 for(const [key,k] of [['T-314','ATL'],['OPS-087','ATL']]){const z=testFixtures.find(t=>t.key===key),w=work(s.projects[0],z.title,z.goal,z.check,k);w.version=z.version;w.special=key}

 const p=s.projects[0],t=p.items.find(x=>x.special==='T-314');
 let g=graph(t,p,3,{goal:t.goal,check:t.check,mode:0,rule:'权限撤回后停止写入',notes:'测试快照 8c241d · 脱敏订单集'});
 t.graphs[0]={i:0,goal:t.goal,check:t.check,skip:'已确认 PRD · QA-178',output:'PRD @prd-781',nodes:[]};
 t.graphs[1]={i:1,goal:t.goal,check:t.check,skip:'已确认 API 契约 · API-902',output:'契约 @api-902',nodes:[]};
 for(let q of g.nodes){
 q.status='完成';q.evidence='测试方案校验通过';q.body=artifact(t,p,g,q);q.sha=hash(t.id+q.id);
 q.runs=[{at:'09:02',agent:q.agent,branch:'T314/'+q.id,sha:q.sha,tests:testFixtures[0].cases.map(r=>r.slice(0,3)),log:['创建隔离快照','加载 '+q.file,'测试规划器完成 6 条场景','提交 '+q.sha]}]
 }
 g.output='TEST-PLAN @8c241d';t.graphs[3]=g;t.rev++;
 const w=p.items.find(x=>x.special==='OPS-087');
 w.graphs[0]={i:0,goal:w.goal,check:w.check,skip:'发布需求 PRD-741 已通过',output:'PRD @prd-741',nodes:[]};
 w.graphs[1]={i:1,goal:w.goal,check:w.check,skip:'运行拓扑及恢复点 ARCH-188 已批准',output:'ARCH @arch-188',nodes:[]};
 w.graphs[2]={i:2,goal:w.goal,check:w.check,skip:'构建 ATL-2.4.1+5d72 已完成集成',output:w.shipped='ATL-2.4.1+5d72',base:'ATL-2.4.0+41b9',nodes:[]};
 const og=graph(w,p,4,{goal:w.goal,check:w.check,mode:0,rule:'错误率阈值 0.5%',notes:'预发布 · us-west-2-staging'});
 w.graphs[3]={i:3,goal:w.goal,check:w.check,skip:'系统测试与验收报告 QA-414 已通过',output:'QA-414 @7a21c2',nodes:[]};
 for(let tsk of og.nodes){
 tsk.status='完成';tsk.sha=hash(w.id+tsk.id);tsk.body=artifact(w,p,og,tsk);
 tsk.runs=[{at:'09:20',agent:tsk.agent,branch:'OPS087/'+tsk.id,sha:tsk.sha,log:['读取预发布清单','环境 us-west-2-staging',...testFixtures[1].log]}]
 }
 const smoke=get(og,'O3');smoke.tests=testFixtures[1].cases.map(x=>x.slice(0,4));smoke.evidence='OP-01..03 冒烟 3/3';
 const gate=get(og,'OP');gate.status='完成';gate.approval='错误率 0.2%，运行 6 分钟。继续观察到 10 分钟再切换。';
 gate.runs=[{at:'09:27',agent:'运维负责人',branch:'release/'+w.id,sha:'5d72',log:['人工评估 OP-04/05','未批准生产切换，等待剩余 4 分钟','稳定版仍为 '+p.active]}];
 og.base=p.active;og.output='等待观察与切换许可';w.graphs[4]=og;
 p.events.unshift(['09:27','预发布观察',w.shipped,'6 分钟 · 错误率 0.2% · 队列 18 → 7 · 生产保持稳定版']);
 return s
}

(()=>{
 let checks=0,errors=[];
 function ok(expr,text){if(!expr)throw Error(text+' · '+page+' / '+i+' · '+$('#toast').textContent);checks++}
 function click(a){
 const el=$('[data-a="'+a+'"]');ok(el&&!el.disabled,'找不到 '+a);el.click();
 if(document.documentElement.scrollWidth>innerWidth+1)errors.push(page+' '+a)
 }
 function val(k,v){
 let el=$('#'+k);ok(el,k);el.value=v;el.dispatchEvent(new Event('input',{bubbles:true}));
 if(el.tagName==='SELECT')el.dispatchEvent(new Event('change',{bubbles:true}))
 }
 function accept(){click('preview');click('commit');ok(page!=='chat','已确认')}
 function plan(){click('chat:plan');accept();click('auto')}
 function reset(){click('me');click('reset');click('resetYes')}
 if(page==='login'){val('pass','wrong');click('login');ok(page==='login','密码校验');click('demo')}
 reset();ok($('.graph')&&!$('table'),'入口为图');click('task:D2');click('fail');ok(get(w.graphs[2],'D2').status==='失败','失败阻断');click('retry');click('auto');
 ok(done(w.graphs[2]),'集成');click('task:D2');ok($('#app').innerText.includes('单元测试'),'单测');click('editor');val('source',$('#source').value+'\n// 兼容边界');val('why','保留游标');click('saveCode');ok(!w.graphs[2].output,'手改触发重验');
 click('editor');click('chat:code');click('hint:0');accept();ok(get(w.graphs[2],'D2').source.includes('missing input'),'代码修改');
 click('chat:task');val('f-action','重构');val('f-reason','抽取模块');accept();click('team:2');click('auto');click('result:2');click('launch');click('try');ok($('#out').innerText.includes('600'),'运行');
 click('team:2');click('chat:dag');val('f-action','拆分子任务');val('f-target','D3');val('f-name','补充并发复现');val('f-reason','重复请求');accept();ok(get(w.graphs[2],'N1').parent==='D3','子任务');
 click('chat:dag');val('f-action','删除任务');val('f-target','N1');val('f-reason','合并测试');accept();ok(!get(w.graphs[2],'N1'),'删除');
 click('chat:dag');val('f-action','调整前置');$('#deps input[value=IT]').checked=true;val('f-reason','检查环路');click('preview');ok(!activeDialog().preview,'成环');click('drop');
 click('resume:1');ok(!$('#f-text'),'只读');click('snapshot');click('team:2');click('auto');click('team:3');plan();
 ok(held(w.graphs[3]).id==='QA','人工验收');click('task:QA');click('return');val('cause','D2');val('why','接续时失败');click('doReturn');ok(!w.graphs[3],'下游归档');click('team:2');click('auto');click('team:3');plan();
 click('task:QA');click('approve');ok(!done(w.graphs[3]),'空依据');val('why','逐项确认');click('approve');click('team:4');plan();click('task:OP');val('why','回退演练通过');click('approve');click('auto');ok(p.active===w.shipped&&done(w.graphs[4]),'切换');click('runtime');click('outage');click('probe');click('recover');click('outage');click('rollback');ok(p.active===w.shipped,'缺少回退依据');val('reason','故障复发');click('rollback');ok(p.active===w.previous,'回退');
 click('projects');click('project:PO');click('pick:PO-101');ok(document.querySelectorAll('.node').length===19,'领域任务');click('team:0');click('task:PB');click('artifact');click('team:1');click('result:1');
 click('home');click('pick:RLY-101');ok(!$('.graph')&&$('table'),'仅列表');click('chat:dag');val('f-action','添加前置');val('f-target','IT');val('f-name','回归样例');val('f-reason','旧文件');click('history');click('resume:1');accept();ok(w.graphs[2].nodes.length===3,'恢复草稿');
 click('settings');click('config:new');val('alias','test');val('model','test-lite');click('saveConfig');click('tab:1');click('config:new');val('alias','worker');val('bin','local');val('model','test');click('saveConfig');ok(agentList(s.config).includes('worker'),'多执行器');click('tab:2');click('testCI');click('saveSettings');click('tab:3');click('auth');click('device');click('allow');click('verifyAuth');ok(p.git[4]==='已认证','回读');click('cli');val('command','gh repo view');click('execute');ok($('#console').innerText.includes(p.git[0]),'gh');
 click('settings');click('tab:4');click('project:SDK');click('lib');click('library:3');click('pin:0.11.10');click('me');click('tab:5');val('bg','暖白');val('lang','English');click('saveSettings');click('password');val('old','demo');val('pass','test');val('again','test');click('changePass');click('logout');val('pass','test');click('login');ok(page==='stage','登录');
 click('projects');click('create');val('projectName','新项目');val('title','测试交接');val('goal','覆盖空输入');click('make');val('f-text','验收：空输入被拒绝');click('send');click('hint:1');accept();click('auto');click('team:1');click('skip');val('why','沿用公开接口');click('doSkip');click('team:2');plan();ok(done(w.graphs[2]),'自定义');click('info:'+w.id);
 reset();click('team:0');click('chat:plan');val('f-rule','按当前数据重建');ok($('#f-check').value.includes('1,284'),'动态口径');accept();ok(!w.graphs[2],'上游变更');click('auto');click('team:1');plan();click('team:2');plan();click('team:3');click('chat:plan');click('hint:2');click('preview');ok(!activeDialog().preview,'需已有报告');val('f-notes','系统回归报告 A');accept();ok(!$('article .graph')&&w.graphs[3].nodes.length===1,'单验收任务');click('auto');click('task:QA');val('why','核对依据');click('approve');
 reset();return {width:innerWidth,checks,errors:[...new Set(errors)]}
})()

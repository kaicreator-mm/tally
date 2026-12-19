(()=>{
 let checks=0,errors=[];
 function ok(expr,text){if(!expr)throw Error(text+' · '+page+' / '+i+' · '+$('#toast').textContent);checks++}
 function click(a){const el=$('[data-a="'+a+'"]');ok(el&&!el.disabled,'找不到 '+a);el.click();if(document.documentElement.scrollWidth>innerWidth+1)errors.push(page+' '+a)}
 function val(k,v){let el=$('#'+k);ok(el,k);el.value=v;el.dispatchEvent(new Event('input',{bubbles:true}));if(el.tagName==='SELECT')el.dispatchEvent(new Event('change',{bubbles:true}))}
 function reset(){click('me');click('reset');click('resetYes')}
 const body=()=>$('#app').innerText;
 function choose(id){click('projects');click('project:ATL');click('pick:'+id)}
 function send(x){val('f-text',x);click('send')}
 function complete(){click('commit');ok(page==='chat','完成不结束会话')}
 function reviewStage(j,why){click('team:'+j);ok(w.graphs[j].needsReview,'保留待复核 DAG');ok(!$('[data-a=auto]'),'执行被阻断');click('chat:dag');val('f-action','复核上游输入');val('f-reason',why);complete();ok(!w.graphs[j].needsReview,'重新绑定');click('team:'+j)}
 if(page==='login'){val('pass','wrong');click('login');ok(page==='login','密码校验');click('demo')}
 reset();ok(page==='home'&&$('h1').textContent==='工作台','默认工作台');
 const headers=Array.from(document.querySelectorAll('th')).map(x=>x.textContent).join('|');
 ok(headers==='项目|版本|流程|任务|进度|开始时间|完成时间','七列，无操作');
 const total=document.querySelectorAll('tbody tr').length;ok(total>40,'跨项目全部任务');
 val('filter-project','ATL');ok($('#filter-version').options.length===5,'关联版本选项');val('filter-version','ATL-101');val('filter-flow','3');click('filterApply');
 ok(document.querySelectorAll('tbody tr').length===4,'精确版本流程筛选');val('filter-status','完成');click('filterApply');ok(document.querySelectorAll('tbody tr').length===4,'状态筛选');
 val('filter-from','2099-01-01');click('filterApply');ok(document.querySelectorAll('tbody tr').length===0,'日期筛选');click('filterClear');ok(document.querySelectorAll('tbody tr').length===total,'重置');
 click('openTask:ATL-101:3:Q3');ok(i===3&&tid==='Q3','任务名称深链');ok(get(w.graphs[3],'Q3').runs.length>=2&&body().includes('6 / 6 通过')&&body().includes('任务上下文')&&body().includes('执行日志')&&body().includes('Git 提交记录')&&body().includes('产物'),'测试证据及分区');
 click('resource:context:0');ok(page==='resource','上下文文件可查看');click('task:Q3');click('resource:log:'+(get(w.graphs[3],'Q3').runs.length-1)+':1');ok(body().includes('TS-04'),'独立 CI 日志');click('task:Q3');click('resource:artifact:'+(get(w.graphs[3],'Q3').runs.length-1)+':1');ok(body().includes('checks'),'独立 JSON 产物');click('task:Q3');
 const oldRuns=get(w.graphs[3],'Q3').runs.length,oldQA=get(w.graphs[3],'QA').runs.length;
 click('chat:task');const session=cid,rounds=activeDialog().rounds.length;
 ok(document.querySelectorAll('article>.bar .primary').length===1&&$('[data-a=commit]').innerText.includes('完成'),'右上只有完成');send('补充独立验证 600 行');complete();
 ok(cid===session&&activeDialog().rounds.length===rounds+1,'保持相同会话');ok(get(w.graphs[3],'Q3').runs.length===oldRuns+1&&get(w.graphs[3],'QA').runs.length===oldQA&&get(w.graphs[3],'QA').status==='待执行','手工仅重跑目标任务');
 send('再次核查去重回执');complete();ok(activeDialog().rounds.length===rounds+2&&activeDialog().rounds.at(-1).summary.includes('再次核查')&&!activeDialog().rounds.at(-1).summary.includes('补充独立验证'),'两轮增量摘要');
 click('history');val('filter-project','ATL');val('filter-version','ATL-101');val('filter-task','Q3');click('filterApply');ok(document.querySelectorAll('tbody tr').length===1,'全局会话定位唯一任务');
 click('openchat:ATL-101:'+session);ok(cid===session&&activeDialog().rounds.length===rounds+2,'历史继续');
 click('team:3');ok(!$('[data-a=result]')&&!body().includes('查看成果')&&!body().includes('重新分析'),'无成果/重新分析入口');click('auto');click('task:QA');val('why','人工业务验收通过');click('approve');
 reviewStage(4,'核对新验收报告，保持原发布图');click('auto');click('task:OP');val('why','验证候选与预发布结果');click('approve');click('auto');ok(done(w.graphs[4])&&p.active===w.shipped,'生产切换及健康检查完成');
 const published=p.active,release=JSON.stringify(w.releases);click('history');click('openchat:ATL-101:'+session);send('已发布后复查旧客户端');complete();ok(p.active===published&&JSON.stringify(w.releases)===release&&w.graphs[4].needsReview,'项目结束后同一会话接受修订，生产不变');
 click('team:3');click('task:Q3');ok(get(w.graphs[3],'Q3').runs.length===oldRuns+3&&document.querySelectorAll('details').length>=8,'多次执行独立记录');
 reset();choose('ATL-101');click('team:2');click('task:D2');click('chat:task');const taskSession=cid;click('chatmode:code');ok(cid===taskSession,'代码和任务共用会话');click('hint:0');complete();ok(cid===taskSession&&get(w.graphs[2],'D2').source.includes('missing input'),'代码建议与重新执行');
 click('team:2');click('chat:dag');const dagSession=cid;val('f-action','拆分子任务');val('f-target','D3');val('f-name','补充并发复现');val('f-reason','并发边界');complete();ok(get(w.graphs[2],'N1').parent==='D3','新增子任务');
 click('team:2');click('chat:dag');ok(cid===dagSession,'DAG 调整继续同一会话');val('f-action','删除任务');val('f-target','N1');val('f-reason','合并检查');complete();ok(!get(w.graphs[2],'N1'),'删除任务');
 click('team:2');click('chat:dag');val('f-action','调整前置');val('f-target','D1');$('#deps input[value=IT]').checked=true;val('f-reason','循环负例');const rev=w.rev;click('commit');ok(w.rev===rev&&$('#toast').textContent.includes('环'),'环路拒绝');
 click('team:2');click('auto');reviewStage(3,'核对新集成制品');click('auto');click('task:QA');val('why','验收通过');click('approve');reviewStage(4,'核对验收报告');click('auto');ok(held(w.graphs[4]).id==='OP','下游逐阶段复核后解锁');
 reset();choose('ATL-103');click('team:3');click('task:Q3');ok(body().includes('SEC-204'),'失败案例');click('return');ok($('#cause').value==='D2'&&$('#why').value.includes('SEC-204'),'缺陷退回携带证据');click('doReturn');ok(w.graphs[3].needsReview&&w.graphs[4].needsReview,'下游图保留');click('team:2');click('auto');reviewStage(3,'缺陷修复新候选');click('auto');ok(held(w.graphs[3]).id==='QA','修复、重验');
 click('projects');click('project:RLY');click('pick:RLY-101');ok(!$('article .graph')&&$('article table'),'串行仅列表');
 click('projects');click('project:PO');click('pick:PO-101');ok(document.querySelectorAll('.node').length===19,'领域实现 DAG 保留');
 click('projects');click('project:ATL');ok(!body().includes('工作项')&&body().includes('版本数')===false,'项目内仅版本');click('new');val('version','v2.4.2');val('title','重复');val('goal','复核');click('make');ok(page==='new','重复版本被拒绝');val('version','v2.5.0');click('make');ok(page==='chat','新版本需求会话');send('验收：空输入被拒绝');const firstDAG=cid;complete();ok(w.graphs[0]&&activeDialog().kind==='dag','首次完成生成 DAG');click('team:0');ok($('[data-a="chat:dag"]').innerText.includes('调整'),'生成后调整');click('chat:dag');ok(cid===firstDAG,'开始和调整同一会话');
 click('settings');click('tab:1');ok(page==='settings','Agent 设置');click('tab:2');ok(page==='settings','CI 设置');click('tab:3');ok(page==='settings','GitHub 设置');click('tab:4');ok(page==='settings','SDK 设置');
 reset();return {width:innerWidth,checks,errors:[...new Set(errors)]}
})()

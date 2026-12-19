(()=>{
 let checks=0,errors=[];
 function ok(c,m){if(!c)throw Error(m+' · '+page+' '+w.phase);checks++}
 function click(a){let q=$(dlg.hasAttribute('open')?'dialog [data-a="'+a+'"]':'#app [data-a="'+a+'"]');ok(q&&!q.disabled,'缺少按钮 '+a);q.click();if(document.documentElement.scrollWidth>document.documentElement.clientWidth+1)errors.push(page+'/'+a)}
 function value(s,v){ok($(s),s);$(s).value=v}
 function review(id){click('task:'+id);value('#why','核对文件与授权范围');click('pass:'+id)}
 function gate(a){if($('#reason'))value('#reason','审查通过，记录本次决定');click('gate:'+a)}
 function reset(){click('reset');click('resetYes')}
 reset();click('guide');click('close');click('filter:my');click('filter:all');click('choice:1');click('confirm');ok(scope(w).includes('1,284'),'需求影响');
 click('solution:1');click('generate');ok(w.tasks.length===8,'兼容');click('tv:board');click('tv:list');click('tv:files');click('tv:dag');
 click('task:T1');value('#dep','T2');click('saveTask:T1');ok(dlg.hasAttribute('open')&&!w.tasks[0].deps.length,'循环拒绝');click('close');
 click('approve');click('start');click('task:T1');click('pause:T1');click('resume:T1');click('auto');ok(pendingReview(w).id==='T3','等待审查');
 click('task:T3');click('reject:T3');ok(dlg.hasAttribute('open'),'空结论被阻断');value('#why','未展示去重逻辑');click('reject:T3');click('auto');review('T3');click('auto');ok(w.phase==='qa','装配');
 click('lost');ok(w.phase==='qa','无 CI 回执');click('test');ok(w.phase==='fail','测试失败');let first=getTask(w,'T1').sha;click('repair');click('auto');review('T3');click('auto');click('test');
 ok(w.phase==='accept'&&getTask(w,'T1').sha===first&&w.tests.length===3,'修复与复验');
 click('next');click('trial');ok(w.tryout.result.includes('1,284'),'样例');gate('accept');gate('freeze');click('badgate');ok(w.phase==='independent','回执阻断');gate('independent');gate('release');click('badgate');ok(w.phase==='stage','冒烟失败');gate('stage');gate('switch');click('outage');click('probe');click('restore');click('outage');click('backout');value('#why','错误复发');click('rollback');ok(w.phase==='rollback','回退');
 click('go:home');click('pick:RLY-101');click('next');click('repair');click('auto');click('test');click('next');click('trial');ok(w.tryout.result.includes('识别'),'BOM');click('revise');value('#why','需要支持流式');click('return');ok(w.revision===2&&!w.rc,'旧回执失效');click('quick');click('auto');ok(w.phase==='qa','局部授权');
 click('go:home');click('pick:PO-101');click('next');ok(w.tasks.length===19,'领域图');click('go:req');click('blueprint');click('bp:4');click('close');click('go:tasks');click('task:F2');value('#mode','Agent + MCP');click('saveTask:F2');
 click('go:lib');click('comp:2');click('lock:1.0');click('go:settings');$('#mcp').checked=false;click('saveSettings');click('go:tasks');click('sync');ok(issues(w).length&&w.pin==='1.0','配置阻断');click('go:settings');$('#mcp').checked=true;click('saveSettings');click('go:tasks');click('sync');click('approve');click('auto');review('U3');click('auto');click('test');click('repair');click('auto');review('U3');click('auto');click('test');click('next');click('trial');ok(w.tryout.result.includes('待办 1'),'等额待办');click('audit');click('close');
 click('go:projects');click('create');value('#projectName','新项目');value('#goal','访客可以查阅公开文章');click('send');value('#add','草稿禁止访问');click('make');ok(p.name==='新项目'&&w.kind===3,'自定义');click('confirm');click('generate');click('approve');click('auto');review('D2');click('auto');click('test');ok(w.phase==='accept','通用');
 reset();click('chatItem');click('chatWhy');click('chatNext');
 ok($('#param-keep')&&!$('#param-replace'),'原快照字段');
 value('#param-limit','8');click('chatNext');ok(convo().stage===1,'字段范围校验');
 value('#message','改用第二项，最多重试 3 次');click('chatSend');
 ok($('#param-replace')&&!$('#param-keep')&&convo().params.limit==='3','依赖字段重建');
 click('chatNext');click('chatExample');click('chatAdd');click('chatNext');ok(convo().stage===2,'空验收阻断');
 click('chatRemove:1');click('chatNext');ok(w.choice===0&&!w.agreement,'确认前隔离');
 click('go:pool');click('chatResume:ATL-101');click('chatCommit');ok(page==='pool'&&w.choice===1&&w.agreement.criteria.length===3,'持久表单');
 click('detail:ATL-101');click('chatRecord:0');click('close');click('chatItem');click('chatChoice:0');click('chatNext');click('chatNext');click('chatNext');
 ok($('#inThread').innerText.includes('上次确认')&&$('#inThread').innerText.includes('移除'),'核对修订差异');
 click('chatCommit');ok(w.agreements.length===2&&w.revision===2&&w.choice===0&&w.agreements[0].choice===1,'旧版本保留');
 click('go:design');click('generate');click('approve');click('auto');review('T3');click('auto');click('test');click('repair');click('auto');review('T3');click('auto');click('test');click('next');
 gate('accept');ok(w.phase==='accept','补充的验收必须复核');$('#manualChecks').checked=true;gate('accept');ok(w.phase==='freeze','验收确认');
 click('go:pool');click('chatNew');value('#message','访客只能阅读已公开的资料');click('chatSend');click('chatNext');
 value('#param-actor','访客');value('#param-action','已公开的文档可见');click('chatNext');click('chatNext');click('chatCommit');
 ok(p.items.length===2&&w.agreement.criteria[0][0]==='访客','新增到需求池');
 click('chatNew');click('chatSample:2');click('chatNext');click('chatDrop');click('chatDiscard');ok(p.items.length===2,'放弃草稿无影响');
 reset();return {width:innerWidth,checks,errors:[...new Set(errors)]}
})()

function assistSpec(x){
 const t=pendingReview(x),k=x.phase,c=meta(x),e=environment(findProject(x));
 const options={
 design:['评审设计','工程负责人','方案如何满足「'+scope(x)+'」？'+c[5],c[6],'生成任务草案'],
 plan:['审核执行策略','工程负责人','关键任务 '+sourceTask(x)+' 由谁处理？请核对执行方式和资源上限。',['保留当前调度','沿用各任务已选的复核点。','加强人工复核','额外复核关键实现和最终装配结果。'],'批准计划'],
 run:t&&['复核 '+t.id,'任务复核人',t.name+' · '+t.file+'。核对标准为「'+t.check+'」。',['接受结果','提交可用于后继任务。','退回重做','记录原因，保留这次尝试，暂停依赖它的任务。'],'提交复核'],
 qa:['补充测试','测试负责人','已组装 '+x.rc+'，是否要额外验证重放场景？',['按现有计划验证','执行全部已约定的自动化用例。','增加重放验证',repeatCheck(x).input+' → '+repeatCheck(x).result],'启动完整测试'],
 fail:['分析缺陷','工程负责人',x.tests.at(-1)?.defect+'。预期行为正确吗？',['修复实现','重做 '+(k==='fail'?affected(x,sourceTask(x)).join('、'):'')+'，保留其他提交。','修订需求','归档旧候选，重新确认业务口径，再设计和拆解。'],'确认处理'],
 accept:['讨论验收','业务验收人','核对 '+x.rc+' 的实际表现和人工判据。',['满足约定','逐项核实后进入冻结。','退回需求','记录不一致之处并新建修订，旧回执仅供追溯。'],'提交验收'],
 incident:['处置故障','运维负责人',x.probed?'最近一次写入已经入库，连接池耗尽。':'写入已隔离。恢复之前需要先查询最后一次写入。',['恢复并回归','重建连接，核对读回、幂等和写入。','回退版本','恢复到 '+x.previous?.active+'，保留历史业务。'],'执行处置']
 };
 if(k==='qa'&&x.extraTest)return null;
 if(['live','rollback'].includes(k))return ['运行复盘','项目负责人','当前运行 '+e.active+'。这次观察需要怎样的后续改进？',['修复问题','带上故障线索、原候选与回归条件。','改进体验','明确使用场景和可以观察的改进。'],'创建跟进需求'];
 if(['freeze','release','switch'].includes(k)){
 const [,name,who,desc,action]=shipSteps.find(s=>s[0]===k);
 return ['讨论'+name,who,desc+'。当前运行 '+e.active+'，候选 '+x.rc+'。',[action,'只推进这一步，后续仍需独立回执。','暂缓','记录待补证据，保持当前阶段和线上版本。'],action]
 }
 return options[k]
}
function discussionBase(){
 const e=environment(p);
 return JSON.stringify([binding(w),w.phase,w.tests.length,w.history.length,p.config,p.locks,w.probed,e.active,e.blocked,w.tasks.map(t=>t.attempts.length)])
}
function decisionStrip(){
 const s=assistSpec(w),current=stagePage[w.phase]===page;
 const records=(w.decisions||[]).map((r,i)=>[r,i]).filter(([r])=>r.rev===w.revision&&stagePage[r.phase]===page);
 const detail=records.length?link('engRecord:'+records.at(-1)[1],'最近决定 · '+records.at(-1)[0].title,'FileText'):'';
 const stale=deploymentCheck(w,p),delivery=['qa','fail','accept','freeze','independent','release','stage','switch'].includes(w.phase);
 const rebase=delivery&&stale?note(stale,'bad')+(environment(p).blocked?link('go:ops','查看项目故障'):b('engRebase','按新基线重新集成','','RefreshCw')):'';
 return (current?rebase:'')+spread(row(current&&s?b('engOpen',w.pendingDiscussion?'继续讨论':s[0],'','Bot'):'',current&&s?small(s[1]+' · '+(w.pendingDiscussion?'草稿未生效':'可先讨论再确认')):small(w.plan||'需求 r'+w.revision)),row(detail,link('go:journey','全流程追踪','Workflow')))
}
function manualList(checks=[]){
 return manualCases(w).map(([a,b],i)=>'<label class="check"><input class="manualCase" type="checkbox" id="manualChecks'+(i||'')+'" '+(checks[i]?'checked':'')+'><span>'+esc(a)+' → '+esc(b)+'</span></label>').join('')
}
const checkedCases=()=>Array.from(document.querySelectorAll('.manualCase'),el=>el.checked);
function newDiscussion(){
 const s=assistSpec(w);
 if(!s)return;
 let d=w.pendingDiscussion={key:discussionBase(),k:w.phase,messages:[],choice:w.phase==='design'?w.solution:w.phase==='qa'&&w.extraTest?1:0,
 risk:!!w.qualityRule,limit:w.config?.limit,mode:getTask(w,sourceTask(w))?.mode,reason:'',text:'',checks:[],title:'',goal:'',ver:'',criterion:''};
 entry(d,'bot',s[2]);return d
}
function readEngine(){
 const d=w.pendingDiscussion;
 if(!d||page!=='discuss')return;
 for(const key of ['reason','title','goal','ver','criterion','mode','limit'])if($('#eng'+key))d[key]=read('eng'+key);
 if($('#risk'))d.risk=$('#risk').checked;
 if($('#manualChecks'))d.checks=checkedCases();
 if($('#engineMsg'))d.text=$('#engineMsg').value;
 chatSave()
}
function trialPolicy(d){
 const x=copy(w),t=getTask(x,sourceTask(x));
 x.config.limit=d.limit;t.mode=d.mode;
 if(t.mode==='人工'||d.choice)t.review=true;
 if(d.choice)x.tasks.at(-1).review=true;
 x.executionPolicy=d.choice?'增加关键复核':'沿用复核点';
 return x
}
function discussionFacts(d,s){
 const k=d.k,j=d.choice,out=[['处理方式',s[3][2*j]],['影响',s[3][2*j+1]]];
 if(k==='design'){
 const x=copy(w);x.solution=j;x.qualityRule=d.risk;generate(x,p);
 out.push(['任务草案',x.tasks.length+' 项 · '+layers(x).length+' 层 · '+getTask(x,sourceTask(x)).id+' 需复核'],['边界测试',d.risk?'新增 X2 · '+risks[w.kind][1]:'沿用标准场景'])
 }
 if(k==='plan'){
 const x=trialPolicy(d);out.push(['执行',sourceTask(w)+' · '+d.mode+' · 并发 '+d.limit],['复核点',x.tasks.filter(t=>t.review).map(t=>t.id).join(' / ')||'无'],['配置检查',issues(x).join('、')||'通过'])
 }
 if(k==='run'){const t=pendingReview(w);out.push(['复核对象',t.id+' / 第 '+t.attempts.length+' 次 / '+(t.attempts.at(-1).sha||'人工交付')])}
 if(k==='accept'&&!j)out.push(...manualCases(w).map(([a,b])=>[a,b]),['人工确认',d.checks.filter(Boolean).length+' / '+manualCases(w).length+' 条']);
 if(['live','rollback'].includes(k))out.push(['工作项',d.title],['目标版本',d.ver],['目标',d.goal],['验收',d.criterion]);
 out.push(['决定依据',d.reason]);return out
}
function discussionForm(d,s){
 const k=d.k,j=d.choice,t=pendingReview(w);
 if(d.preview)return '<h3>核对本次决定</h3>'+discussionFacts(d,s).map(a=>kv(...a)).join('')+row(b('engEdit','返回修改'),main('engApply',j&&['freeze','release','switch'].includes(k)?'确认暂缓':s[4],'Check'));
 const risk=risks[w.kind];
 return choices('engChoice',s[3],j)+
 (k==='design'?'<label class="check"><input id="risk" type="checkbox" '+(d.risk?'checked':'')+'>增加边界任务 · '+esc(risk[0])+'</label>'+(d.risk?note(risk[1]+' → '+risk[2]):''):'')+
 (k==='plan'?'<div class="fieldrow"><label>'+sourceTask(w)+' 执行方式'+select('engmode',strategies,d.mode)+'</label><label>并发上限'+select('englimit',profiles.limit[1],d.limit)+'</label></div>':'')+
 (k==='run'?'<pre>'+esc(t.attempts.at(-1).change||t.attempts.at(-1).log.slice(-3).join('\n'))+'</pre>'+link('task:'+t.id,'查看尝试和提交'):'')+
 (k==='accept'&&!j?manualList(d.checks):'')+
 (['live','rollback'].includes(k)?field('engtitle',j?'改进标题':'问题标题',d.title)+field('engver','后续版本',d.ver)+field('enggoal',j?'用户目标':'复现步骤和修复目标',d.goal,true)+field('engcriterion',j?'预期改善':'回归条件',d.criterion):'')+
 field('engreason',j?'补充依据或待解决的问题':'决定依据与观察',d.reason,true)+main('engPreview','预览影响')
}
function discussion(){
 const d=w.pendingDiscussion,s=assistSpec(w);
 if(!d||!s||d.key!==discussionBase())return box('草稿已过期',note('工程记录或运行基线有变化，请按最新状态重新判断。','bad')+row(b('engRestart','重新讨论'),main('next','查看当前记录')));
 const q=w.tests.at(-1),t=pendingReview(w);
 return '<div class="chatpage">'+title(s[0],row(b('next','返回记录','','ArrowLeft'),b('engDrop','放弃草稿','','X')))+
 '<div class="duo"><section class="threadbox panel"><div class="conversationBar">'+ico('Bot')+'<b>Tally 助手</b>'+small(w.id+' · '+s[1])+'<span class="stretch"></span>'+tag(d.preview?'待确认':'草稿')+'</div>'+
 '<div id="thread"><div class="feed">'+bubbles(d.messages)+'<div id="inThread">'+discussionForm(d,s)+'</div></div></div>'+
 '<div class="composer">'+row(link('engWhy','会影响什么？'),link('engOther','改用另一项'),d.k==='design'?link('engRisk','增加边界测试'):d.k==='accept'?link('engReport','发现实现缺陷'):'')+
 '<div class="sendline"><textarea id="engineMsg" rows="2" maxlength="500" aria-label="发消息" placeholder="选择方案、询问影响或补充决定依据…">'+esc(d.text)+'</textarea>'+main('engSend','发送','Send')+'</div>'+small('本地模拟 · 发送只修改草稿，核对后由你确认')+'</div></section>'+
 '<div class="sideform">'+box('正在讨论',kv('项目',p.name+' · '+w.version)+kv('需求',w.id+' / r'+w.revision+' · '+w.title)+kv('范围',scope(w))+
 (w.plan?kv('计划',w.plan):'')+(t?kv('提交',t.attempts.at(-1).sha||'等待人工交付'):'')+(w.rc?kv('候选',w.rc):'')+
 (q&&q.rc===w.rc?kv('测试 #'+q.num,q.rows.filter(x=>x.status==='通过').length+' / '+q.rows.length+' 通过')+q.rows.map(x=>kv(x.id,x.actual)).join(''):'')+
 (d.k==='accept'&&w.tryout?kv('试用结果',w.tryout.result):'')+kv('线上',environment(p).active)+link('go:journey','查看全流程追踪'))+box('预计变更',discussionFacts(d,s).slice(0,-1).map(a=>kv(...a)).join(''))+'</div></div></div>'
}
function validateDiscussion(d){
 if(d.text.trim())return '有未发送的消息，请发送或清空。';
 if(!d.reason)return '请补充这次决定的依据。';
 const k=d.k;
 if(k==='plan')return issues(trialPolicy(d)).join('、');
 if(k==='incident'&&!d.choice&&!w.probed)return '请先返回运维查询最后一次写入。';
 if(k==='accept'&&!d.choice&&d.checks.filter(Boolean).length!==manualCases(w).length)return '每一项人工判据都需要确认。';
 if(['live','rollback'].includes(k)&&(!d.title||!d.goal||!d.criterion||!d.ver||d.ver===w.version))return '请补齐跟进内容，并指定不同的后续版本。';
 if(['accept','freeze','release','switch'].includes(k)&&!d.choice)return deploymentCheck(w,p);
}
function commitDiscussion(d,s){
 const x=w,k=d.k,j=d.choice,why=d.reason;
 const snapshot={rev:x.revision,plan:x.plan,rc:x.rc,phase:k,role:s[1],title:s[0],facts:discussionFacts(d,s),messages:copy(d.messages),at:new Date().toLocaleString('zh-CN')};
 let child;
 if(k==='design'){x.solution=j;x.qualityRule=d.risk;generate(x,p);taskView='dag'}
 else if(k==='plan'){
 const candidate=trialPolicy(d);
 if(!approvePlan(candidate))return msg('请先解决计划冲突');
 Object.assign(x,candidate)
 }
 else if(k==='run')inspect(x,pendingReview(x),!j,why);
 else if(k==='qa'){if(j)x.extraTest=repeatCheck(x);verify(x)}
 else if(k==='fail')j?revise(x,why):repair(x);
 else if(k==='accept'&&j)revise(x,why);
 else if(['live','rollback'].includes(k)){
 child=openFollowup(x,p,d.title,d.goal,d.ver,d.criterion);
 if(!child)return msg('请核查后续版本和目标');
 child.category=j?'改进':'缺陷';child.parent.reason=why
 }
 else if(k==='incident'){
 if(!handoff(x,j?'rollback':'recover',why,p))return msg('请重新核对运行版本和诊断结果')
 }
 else if(j)record(x,s[1],'暂缓 · '+names[k],why);
 else if(!handoff(x,k,why,p,d.checks))return msg('当前候选或回执不匹配，请先核查。');
 snapshot.result=child?.id||names[x.phase];snapshot.outPlan=x.plan;snapshot.outRc=x.rc;
 x.decisions=x.decisions||[];x.decisions.push(snapshot);x.pendingDiscussion=null;
 record(x,s[1],s[0]+' · '+s[3][2*j],why);
 if(child)use(child);
 go(stagePage[w.phase]);msg(child?'已创建 '+child.id:'已记录 · '+snapshot.result)
}
function engineControl(a,v){
 if(a==='engReport')return defectForm(sourceTask(w));
 if(a==='engDefect')return reportDefect(w,read('causeTask'),read('repro'),read('observed'),read('expected'))?go('tasks'):msg('请完整填写复现、实际结果和应有结果');
 if(a==='engRebase')return modal('按当前版本重新集成',note('原候选和放行记录留档，重新执行集成及下游任务，再次测试和验收。')+field('why','重新集成依据','',true)+main('engRetarget','确认重新集成'));
 if(a==='engRetarget')return retarget(w,p,read('why'))?go('tasks'):msg('请核对当前基线并填写依据');
 if(a==='engRecord'){
 const r=w.decisions[v];return modal(r.title+' · r'+r.rev,kv('确认',r.role+' · '+r.at)+kv('对象',[r.plan||r.outPlan,r.rc||r.outRc].filter(Boolean).join(' / ')||w.id)+r.facts.map(a=>kv(...a)).join('')+kv('结果',r.result)+bubbles(r.messages))
 }
 if(a==='engArchive')return modal('历史修订 · 只读','<pre>'+esc(JSON.stringify(w.archives[v],null,2))+'</pre>');
 if(a==='engOpen'||a==='engRestart'){
 if(!assistSpec(w))return go(stagePage[w.phase]);
 if(a==='engRestart'||!w.pendingDiscussion)newDiscussion();
 go('discuss');jumpChat();return
 }
 if(a==='engDrop'){w.pendingDiscussion=null;return go(stagePage[w.phase])}
 const d=w.pendingDiscussion,s=assistSpec(w);
 if(!s||!d||page!=='discuss'||d.key!==discussionBase())return render();
 readEngine();
 if(['engSend','engWhy','engOther','engRisk','engChoice'].includes(a)){
 const text=a==='engSend'?d.text.trim():a==='engWhy'?'会影响什么？':a==='engRisk'?'增加边界测试':(a==='engChoice'?+v:1-d.choice)?'改用第二项':'改用第一项';
 if(!text)return msg('请填写消息');
 entry(d,'user',text);d.preview=false;if(a==='engSend')d.text='';
 if(/[?？]|影响什么|为什么/.test(text)){
 entry(d,'bot',s[3][0]+' · '+s[3][1]+' '+s[3][2]+' · '+s[3][3]+' 当前选择保持不变。');return chatUpdate()
 }
 let reply=[];
 if(/第[一二12]项/.test(text)){d.choice=+(/第[二2]项/.test(text));reply.push('已选择「'+s[3][2*d.choice]+'」。')}
 if(d.k==='design'&&/边界测试/.test(text)){d.risk=!/取消|去掉/.test(text);reply.push(d.risk?'已加入 X2 任务和 XR 用例。':'已从草稿去掉边界任务。')}
 const limit=text.match(/并发\s*(\d+)/);
 if(d.k==='plan'&&limit){
 if(profiles.limit[1].includes(limit[1])){d.limit=limit[1];reply.push('草案并发上限已调整为 '+d.limit+'。')}else reply.push('可选并发为 1 到 4。')
 }
 if(!reply.length){d.reason=[d.reason,text].filter(Boolean).join('\n').slice(0,1000);reply.push('已补充到决定依据。')}
 entry(d,'bot',reply.join(' ')+s[3][2*d.choice+1])
 }
 if(a==='engEdit')d.preview=false;
 if(a==='engPreview'||a==='engApply'){
 const error=validateDiscussion(d);if(error)return msg(error);
 if(a==='engApply'&&d.preview)return commitDiscussion(d,s);
 d.preview=true;entry(d,'user',s[3][2*d.choice]+' · '+d.reason);entry(d,'bot','请核对影响。确认后将写入工程记录。')
 }
 chatUpdate()
}
function journey(){
 const e=environment(p),q=w.tests.at(-1),[attempts,retries,passed,total,defects]=historyCounts(w),s=assistSpec(w);
 const rows=[
 ['req','需求 r'+w.revision,w.phase==='req'?'待确认':scope(w)+' · 人工判据 '+manualCases(w).length+' 条','产品负责人'],
 ['design','设计与约束',w.tasks.length?meta(w)[6][2*w.solution]+(w.kind===2?' · 采购蓝图':''):'待评审','工程负责人'],
 ['tasks','计划与执行',w.tasks.length?(w.plan||'待批准')+' · '+w.tasks.filter(t=>t.sha).length+'/'+w.tasks.length+' 项已接受':'待拆解','Agent / 复核人'],
 ['qa','候选与验证',w.rc?w.rc+' · '+(testOK(w)?'完整通过':q?.rc===w.rc?q.defect||'无有效回执':'待测试'):'待组装','独立验证者'],
 ['ship','交付回执',w.receipt?w.receipt.rc+' · '+w.receipt.records.slice(0,6).length+'/6 步':'待验收','业务 / 发布负责人'],
 ['ops','项目运行',e.active+(e.blocked?' · 写入隔离':e.holder===w.id?' · 本项已生效':' · 项目当前版本'),'运维负责人']
 ];
 const links=[w.parent?.id,...(w.links||[])].filter(Boolean);
 return title('全流程追踪',row(link('audit','活动记录','History'),b('download','导出证据','','Download')))+
 box(w.id+' · '+w.title,spread(row(tag(status(w)),esc(w.version),small(w.history[0].action)),row(s?b('engOpen','讨论下一步','','Bot'):'',main('next',nextLabel(w))))+
 (links.length?row(small('关联工作项'),...links.map(id=>link('open:'+id,id+' · '+all().find(x=>x.id===id).title))):''))+
 box('工程对象',table(['环节','当前记录','责任方'],rows.map(([path,label,value,role])=>[link('go:'+path,label),esc(value),role])),link('method','工程判断依据'),'flush')+
 box('已确认的对话',((w.agreements||[]).length||(w.decisions||[]).length)?table(['修订','决定','责任方','结果','查看'],[
 ...(w.agreements||[]).map((r,i)=>[r.rev,'需求确认',esc(r.by),esc(meta(w)[4][2*r.choice]),link('chatRecord:'+i,'表单和对话')]),
 ...(w.decisions||[]).map((r,i)=>[r.rev,esc(r.title),esc(r.role),esc(r.facts[0][1])+' → '+esc(r.result),link('engRecord:'+i,'表单和对话')])].sort((a,b)=>b[0]-a[0]).map(([rev,...r])=>['r'+rev,...r])):'<p class="pad">暂未确认对话。直接操作可在活动记录中查看。</p>',link('audit','全部操作'),'flush')+
 pair(box('本次修订',kv('任务尝试',attempts+' 次，其中重做 '+retries+' 次')+kv('完整测试',passed+' / '+total+' 次通过，'+defects+' 次发现缺陷')+kv('交付状态',w.phase==='rollback'?'已回退':e.holder===w.id?e.blocked?'故障隔离':'当前生效':w.release?.switch?'已被后续版本取代':'尚未切换')+small('仅统计本地演练记录。')),box('历史基线',(w.archives||[]).map((r,i)=>row(link('engArchive:'+i,'需求 r'+r.rev),esc(r.reason))).join('')+(w.displaced||[]).map(r=>kv(r.rc,r.base+' · '+r.reason)).join('')||'尚无历史修订。'))
}

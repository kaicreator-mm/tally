const scenes={
 plan:['分析','任务规划','请给出目标或直接编辑下面的建议。'],
 dag:['调整','调整后的依赖关系','选择结构操作。我会校验前置、检查环路，列出需要重新执行的任务。'],
 task:['任务对话','任务执行说明','选择重构、优化或重新实现。补充目标、完成标准和执行者。'],
 code:['修改代码','单文件修改','输入“增加输入检查”或“优化”，也可直接编辑建议内容。确认后交给任务重新验证。']
};
const actions=['复核上游输入','调整目标与约束','添加前置','添加后继','拆分子任务','删除任务','调整前置','调整顺序'];
const methods=['重构','优化','重新实现'];
const activeDialog=()=>w.dialogs.find(a=>a.id===cid);
function say(c,role,text){c.messages.push({role,text});c.updatedAt=iso()}
function ensureSession(version,j,focus,kind){
 const key=focus?'task:'+j+':'+focus:'dag:'+j,old=version.dialogs.find(c=>c.key===key);
 if(old){const current=get(version.graphs[j],focus);if(current)old.title=teams[j][0]+' · '+focus+' '+current.name;else if(!focus)old.title=teams[j][0]+' · Task DAG';return old}
 const t=get(version.graphs[j],focus),title=teams[j][0]+' · '+(focus?focus+' '+(t?.name||'历史任务'):'Task DAG');
 const c={id:Math.max(0,...version.dialogs.map(a=>a.id))+1,key,owner:'local',kind,focus,i:j,title,at:now(),createdAt:iso(),updatedAt:iso(),checkpoint:0,rounds:[],messages:[],drafts:{}};
 say(c,'bot',focus?'任务 '+(t?.name||focus)+'。补充要求后点击完成，本轮仅重新执行该任务。':'讨论'+teams[j][0]+'的任务 DAG；首次完成生成任务图，之后在同一会话调整。');
 version.dialogs.unshift(c);return c
}
function ensureStageSessions(version,j){
 const g=version.graphs[j];if(!g||g.skip)return;
 ensureSession(version,j,'','dag');for(const t of g.nodes)ensureSession(version,j,t.id,'task')
}
function initForm(c,kind){
 const g=w.graphs[c.i],t=get(g,c.focus),obj=t||g?.nodes[0];
 c.kind=kind;c.removed=!!c.focus&&!t;
 c.d={goal:g?.goal||w.goal,check:t?.check||g?.check||w.check,agent:t?.agent||agentList(s.config)[0],notes:g?.notes||'',
 rule:g?.rule?.[1]||decisionOf(w,c.i,{mode:g?.mode??(c.i===0&&w.domain?2:0)})[1],mode:String(g?.mode??(c.i===0&&w.domain?2:0)),
 action:kind==='dag'?(g?.needsReview?'复核上游输入':'调整目标与约束'):methods[0],target:obj?.id||'',other:g?.nodes[1]?.id||'',
 deps:obj?.deps.slice()||[],name:t?.name||'',reason:'',code:kind==='code'?w.edits[c.i+':'+c.focus]??t?.source??'':'',text:''};
 c.formBase=clone(c.d);c.formRev=w.rev;return c.d
}
function enterConversation(c,kind){
 const g=w.graphs[c.i];
 kind=c.focus?(kind==='code'&&get(g,c.focus)&&isCode(get(g,c.focus))?'code':'task'):g&&!g.skip?'dag':'plan';
 c.drafts=c.drafts||{};
 if(c.d&&c.kind!==kind)c.drafts[c.kind]={d:c.d,base:c.formBase,rev:c.formRev};
 if(!c.d||c.kind!==kind){if(c.drafts[kind]){const saved=c.drafts[kind];c.d=saved.d;c.formBase=saved.base;c.formRev=saved.rev;c.kind=kind}else initForm(c,kind)}
 if(c.formRev!==w.rev){
 const old=c.d,base=c.formBase||{};initForm(c,kind);
 for(const k of Object.keys(old))if(JSON.stringify(old[k])!==JSON.stringify(base[k]))c.d[k]=old[k];
 say(c,'bot','当前 DAG 或输入已有变化；表单已同步，保留你尚未提交的修改。请核对本轮内容。')
 }
 if(c.kind==='dag'&&!get(g,c.d.target)){c.d.target=g.nodes[0]?.id||'';c.d.deps=get(g,c.d.target)?.deps.slice()||[]}
 c.removed=!!c.focus&&!get(g,c.focus);cid=c.id;i=c.i;tid=c.focus&&!c.removed?c.focus:'';
 return go('chat')
}
function begin(kind){
 const focus=['task','code'].includes(kind)?tid:'';
 if(!focus)tid='';
 const c=ensureSession(w,i,focus,kind);return enterConversation(c,kind)
}
function readChat(){
 const c=activeDialog();if(!c?.d)return;
 for(const k of Object.keys(c.d))if($('#f-'+k))c.d[k]=k==='code'||k==='text'?$('#f-'+k).value:read('f-'+k);
 if($('#deps'))c.d.deps=Array.from(document.querySelectorAll('#deps input:checked'),el=>el.value);
 persist()
}
function changeChat(k){
 const c=activeDialog(),d=c.d,g=w.graphs[i];readChat();
 if(k==='target')d.deps=get(g,d.target)?.deps.slice()||[];
 if(k==='mode'){d.rule=decisionOf(w,i,{mode:d.mode})[1];say(c,'bot',strategy(i,+d.mode))}
 if(k==='rule'&&w.case==='ATL'&&i===0&&d.mode!=='2')d.check=d.rule.includes('重建')?'丢弃旧分片，以最新 1,284 笔重建，重复请求仅生成一份文件。':samples[0][5];
 render()
}
function strategy(i,n){
 return [
 ['提取场景与反例，汇总为 PRD。','合并为一份产品文档。','加入产品蓝图，并在实现阶段使用领域 Agent。'],
 ['模块设计与接口定义并行推进。','以一个任务核对现有方案。','以适配层隔离旧调用，定义异常映射。'],
 ['拆出独立模块，再组装和集成。','同一时间只执行一个实现任务。','保留一个实现任务和独立集成测试。'],
 ['并行制定验收方案与运行系统测试。','测试方案、验收方案、系统测试依次进行。','使用已有测试依据，只生成验收任务。'],
 ['部署与回退脚本并行，冒烟后再确认切换。','只输出脚本，不切换生产。','沿用同样的切换门槛，串行执行。']
 ][i][n]
}
function sendChat(text){
 const c=activeDialog(),d=c.d,g=w.graphs[i];text=text.trim();if(!text)return;
 say(c,'user',text);d.text='';
 if(c.removed){d.reason=text;say(c,'bot','已记录。任务已从当前 DAG 移除，完成会保存本轮摘要；请先恢复任务才能重新执行。');render();return scrollChat()}
 let reply='已记录，请核对表单。';
 if(/[？?]|为什么/.test(text))reply='本次只输出'+scenes[c.kind][1]+'。'+(c.kind==='plan'?strategy(i,+d.mode):'完成时会校验依赖并保留受影响任务的历史记录。');
 else if(c.kind==='plan'){
 const n=options[i].findIndex(v=>text.includes(v));
 if(n>=0||/串行|并行|精简|最小修改|领域蓝图/.test(text)){
 d.mode=String(n>=0?n:/串行|精简/.test(text)?1:/最小修改|领域蓝图/.test(text)?2:0);d.rule=decisionOf(w,i,{mode:d.mode})[1];reply=strategy(i,+d.mode)
 }else if(/^验收[：:]/.test(text))d.check=text.slice(3);
 else if(/^目标[：:]/.test(text))d.goal=text.slice(3);
 else d.notes=[d.notes,text].filter(Boolean).join('\n')
 }else if(c.kind==='dag'){
 const a=actions.find(v=>text.includes(v))||(/删除/.test(text)?'删除任务':/子任务/.test(text)?'拆分子任务':/添加|新增/.test(text)?'添加前置':'');
 if(a)d.action=a;
 if(/^目标[：:]/.test(text)){d.action='调整目标与约束';d.goal=text.slice(3)}
 if(/^验收[：:]/.test(text)){d.action='调整目标与约束';d.check=text.slice(3)}
 const ids=(text.match(/[A-Z]+\d*|IT|QA/g)||[]).filter(id=>get(g,id));
 if(ids.length){d.target=ids[0];d.deps=d.action==='调整前置'?ids.slice(1):get(g,d.target).deps.slice();if(ids[1])d.other=ids[1]}
 if(/[：:]/.test(text))d.name=text.split(/[：:]/).slice(1).join(' ');
 d.reason=text;reply='拟对 '+d.target+' 执行「'+d.action+'」。请核对依赖和具体内容。'
 }else if(c.kind==='task'){
 d.action=methods.find(x=>text.includes(x))||d.action;d.reason=text;reply='已将要求写入「'+d.action+'」任务说明。'
 }else{
 if(/检查|校验/.test(text)){
 if(d.code.includes('{\n')){const arg=d.code.match(/function \w+\((\w+)/)?.[1]||'input';d.code=d.code.replace('{\n','{\n  if ('+arg+' == null) throw new Error("missing input")\n')}
 else if(d.code.startsWith('#!'))d.code=d.code.replace('set -eu','set -eu\n: "\${CANDIDATE:?missing candidate}"');
 else d.code=d.code.replace('=> s.replace','=> (s ?? "").replace')
 }else if(/优化/.test(text))d.code=d.code.replace('Math.min(Math.max(0, saved), size)','Math.max(0, Math.min(saved, size))').replace('input.trim()\n','input.trim()\n').replace('return JSON.stringify([tenant, id])','return JSON.stringify([tenant, id.trim()])');
 if(d.code===get(g,c.focus).source)reply='没有匹配的本地编辑规则。请直接修改建议内容。';
 else reply='请检查下方代码，完成时执行本轮修改。';d.reason=text
 }
 say(c,'bot',reply);render();scrollChat()
}
function schema(c){
 const d=c.d,g=w.graphs[i],f=(key,l,type)=>field('f-'+key,l,d[key],type),sel=(key,l,opts)=>select('f-'+key,opts,d[key],l);
 const agent=()=>d.agent==='Woodpecker'?kv('执行者','Woodpecker'):sel('agent','执行 Agent',agentList(s.config));
 const question=decisions(w,i,+d.mode);
 if(c.removed)return note('原 Task 已移除，历史会话仍可继续。')+f('reason','本轮补充','area');
 if(c.kind==='plan')return (i>0?kv('输入',baseline(w,i).join(' / ')):'')+f('goal','交付目标','area')+sel('mode','拆分策略',options[i].map((v,n)=>[n,v]))+sm(strategy(i,+d.mode))+(question[2]?sel('rule',question[0],question[2]):f('rule',question[0]))+sm(question[1])+
 (d.mode==='2'&&i===0?note('蓝图交由 domain-forge 作为一个独立任务生成，后续按任务使用。'):'')+
 f('check',i===3&&d.mode==='2'?'已有测试依据和验收标准':'通过条件','area')+agent()+f('notes','补充约束','area');
 if(c.kind==='dag'){
 const opts=g.nodes.map(t=>[t.id,t.id+' · '+t.name]);
 const allActions=g.needsReview?actions:actions.slice(1);
 if(d.action==='复核上游输入'&&!g.needsReview)d.action='调整目标与约束';
 const start=sel('action','调整内容',allActions);
 if(d.action==='复核上游输入')return start+kv('旧输入',g.needsReview.previous.join(' / '))+kv('当前输入',baseline(w,i).join(' / '))+kv('当前版本目标',w.goal)+kv('当前版本验收条件',w.check)+note('保留全部 Task 和依赖；确认新输入后重新执行必要的任务。')+f('reason','复核依据','area');
 if(d.action==='调整目标与约束')return start+f('goal','流程目标','area')+f('check','完成标准','area')+f('rule','决策约束')+f('notes','补充约束','area')+f('reason','调整依据','area');
 return start+sel('target','目标 Task',opts)+
 (d.action==='调整前置'?'<div id="deps"><b>保留以下前置</b>'+opts.filter(([id])=>id!==d.target).map(([id,v])=>`<label class="check"><input type="checkbox" value="${id}" ${d.deps.includes(id)?'checked':''}>${esc(v)}</label>`).join('')+'</div>':
 d.action==='调整顺序'?note('将目标移到指定任务前，并按新顺序串行执行。仅调整单条依赖时选择“调整前置”。')+sel('other','移到哪一项前面',opts):
 d.action==='删除任务'?note('直接后继将继承被删任务的前置。'):f('name','新增任务名称')+f('check','完成标准','area')+agent())+f('reason','调整依据')
 }
 if(c.kind==='task')return sel('action','维护方式',methods)+f('name','任务名称')+f('check','完成标准','area')+agent()+f('reason','具体要求','area');
 return '<label>建议内容<textarea id="f-code" class="code short">'+esc(d.code)+'</textarea></label>'+f('reason','修改依据')
}
function proposal(c){
 const g=w.graphs[i],d=c.d;
 if(!d.check||!d.goal)throw Error('请补全目标与完成标准。');
 if(c.kind==='plan'){
 if(g&&!g.skip)throw Error('任务图已存在，请调整现有任务图。');
 if(!available(w,i))throw Error('上游未完成，暂不能生成任务图。');
 if(!d.agent||!d.rule)throw Error('请填写分析条件与执行者。');
 if(i===3&&d.mode==='2'&&!d.notes)throw Error('请提供已有测试报告的依据。');
 return graph(w,p,i,d)
 }
 if(!d.reason)throw Error('请补充本轮要求或复核依据。');
 if(c.kind==='dag'){
 let x;
 if(d.action==='调整目标与约束'){
 x=clone(g);x.goal=d.goal;x.check=d.check;x.notes=d.notes;x.rule=[g.rule[0],d.rule];
 const terminal=get(x,['PR','AR','IT','QA','O5'][i]);if(terminal&&d.check!==g.check)terminal.check=terminal.check+'；新版约束：'+d.check;
 // Keep node identities; an explicit goal/constraint change invalidates this stage.
 rework(x,x.nodes.map(t=>t.id))
 }else{
 if(['添加前置','添加后继','拆分子任务'].includes(d.action)&&!d.agent)throw Error('请选择执行者。');
 if(d.action==='复核上游输入'&&(!g.needsReview||!available(w,i)))throw Error('上游尚未完成，无法复核绑定。');
 x=planEdit(w,g,d)
 }
 if(x.needsReview&&available(w,i))rebind(w,p,x);
 return x
 }
 if(c.kind==='task'&&!d.agent)throw Error('请选择执行者。');
 return taskEdit(g,{...d,target:c.focus,code:c.kind==='code'?d.code:null,action:c.kind==='code'?'修改代码':d.action})
}
function scopeNotice(c){
 const g=w.graphs[i],later=w.graphs.slice(i+1).filter(Boolean),t=get(g,c.focus);
 const local=t?impacted(g,t.id):g?g.nodes.map(n=>n.id):[];
 return note((t?'当前影响：'+local.join('、')+'。完成后只手工触发 '+t.id+'，后继按依赖重新调度。':g?'在现有 DAG 内调整，保留 Task 标识及历史；不会重新生成整个图。':'首次完成后生成本流程 Task DAG。')+(later.length?' 下游 '+later.map(x=>teams[x.i][0]).join('、')+' 将保留原图、标记待复核，并停止执行直到重新绑定上游输入。':'')+(w.shipped?' 已发布快照与当前运行制品保持不变；本轮是同版本的新修订。':''))
}
function commitChat(c){
 readChat();if(c.d.text.trim())sendChat(c.d.text); // send and keep the message within this completion interval
 const d=c.d,from=c.checkpoint||0,last=c.messages.length;
 const summary=[...c.messages.slice(from,last).filter(m=>m.role==='user').map(m=>m.text),d.reason||d.notes||d.goal].filter(Boolean).join('；');
 let outcome='',label=c.title+' · '+(c.kind==='plan'?'生成 Task DAG':c.kind==='code'?'修改代码':d.action);
 if(c.removed){if(!summary||!d.reason)throw Error('请补充本轮内容');outcome='历史会话已摘要；Task 已移除，未执行'}
 else{
 const x=proposal(c),err=checkGraph(x);if(err)throw Error(err);
 if(c.kind==='plan'&&w.graphs[i]&&!w.graphs[i].skip)throw Error('必须调整现有 DAG');
 replace(w,i,x,label,p);ensureStageSessions(w,i);
 if(c.focus){
 delete w.edits[c.i+':'+c.focus];try{outcome='手工执行 '+c.focus+'：'+runOne(w,p,x,s.config,c.focus)}catch(e){outcome='手工执行请求待处理：'+e.message}
 }else outcome=c.kind==='plan'?'已生成 Task DAG':x.needsReview?'已保存调整，等待上游复核':'已完成 DAG 调整';
 }
 say(c,'user','完成本轮');say(c,'bot','本轮摘要：'+summary+'\n'+outcome+'。可在本会话继续。');
 c.rounds.push({at:now(),from,to:last,summary,outcome});c.checkpoint=c.messages.length;c.saved=now();c.updatedAt=iso();c.drafts={};initForm(c,c.focus?(c.kind==='code'?'code':'task'):'dag');persist();render();scrollChat();msg(outcome)
}
function scrollChat(){const t=$('#thread');if(t)t.scrollTop=Math.max(0,($('#schema')?.offsetTop||t.scrollHeight)-100)}
function discussion(){
 const c=activeDialog(),g=w.graphs[i],t=get(g,c.focus);
 const hints=c.removed?[]:c.kind==='plan'?options[i]:c.kind==='dag'?['拆分子任务','调整前置','删除任务']:c.kind==='task'?methods:['增加输入检查','优化'];
 const form='<div id="schema">'+(t&&isCode(t)?row(btn('chatmode:task','任务要求','',c.kind==='task'?'primary':''),btn('chatmode:code','代码修改','',c.kind==='code'?'primary':'')):'')+schema(c)+scopeNotice(c)+'</div>';
 return head(c.title,main('commit','完成','Check'),p.name+' / '+w.version+' · 已完成 '+c.rounds.length+' 轮')+
 box('<div id="thread"><div class="feed">'+c.messages.map((m,j)=>`<div class="bubble ${m.role}">${sm(m.role==='user'?'我':'Tally 助手')}${c.rounds.some(r=>r.to===j)?sm(' · 完成检查点'):''}<p>${esc(m.text)}</p></div>`).join('')+form+'</div></div>'+
 '<div class="composer">'+row(...hints.map((a,n)=>link('hint:'+n,a)))+row(`<textarea placeholder="继续对话，或补充本轮要求…" aria-label="消息" id="f-text" rows="2">${esc(c.d.text||'')}</textarea>`,main('send','发送','Send'))+sm('点击完成：仅总结上次完成后的内容，提交本轮任务执行。')+'</div>','conversation')
}
function historyPage(){
 const f=filters.history,all=s.projects.flatMap(o=>o.versions.flatMap(v=>v.dialogs.map(c=>({o,v,c}))));
 const filtered=all.filter(({o,v,c})=>matches(f,o,v)&&(!f.task||(c.title+' '+c.focus).toLowerCase().includes(f.task.toLowerCase()))&&timeMatch(f,[c.updatedAt||c.createdAt]));
 return head('会话记录','', s.config.system[0]+' · '+s.config.system[1]+' · 所有项目、版本与历史会话')+box(filterPanel('history',true)+sm(filtered.length+' 条会话')+table(['项目','版本','流程','任务 / 会话','完成次数','最近活动'],filtered.sort((a,b)=>(b.c.updatedAt||'').localeCompare(a.c.updatedAt||'')).map(({o,v,c})=>[esc(o.name),esc(v.version),teams[c.i][0],link('openchat:'+v.id+':'+c.id,c.title),c.rounds.length,esc(formatTime(c.updatedAt)||c.at)]))+(filtered.length?'':note('无符合条件的会话。')))
}

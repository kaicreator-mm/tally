const scenes={
 plan:['分析','任务规划','请给出目标或直接编辑下面的建议。'],
 dag:['维护任务图','调整后的依赖关系','选择结构操作。我会校验前置、检查环路，列出需要重新执行的任务。'],
 task:['维护 Task','任务执行说明','选择重构、优化或重新实现。补充目标、完成标准和执行者。'],
 code:['修改代码','单文件修改','输入“增加输入检查”或“优化”，也可直接编辑建议内容。确认后交给任务重新验证。']
};
const actions=['添加前置','添加后继','拆分子任务','删除任务','调整前置','调整顺序'];
const methods=['重构','优化','重新实现'];
const stamp=()=>JSON.stringify([w.rev,p.active,p.git,p.locks,s.config,w.edits[tid]]);
const activeDialog=()=>w.dialogs.find(a=>a.id===cid);
function say(c,role,text){c.messages.push({role,text})}
function begin(kind){
 const g=w.graphs[i],focus=['task','code'].includes(kind)?tid:'',t=focus&&get(g,tid);
 if(sealed(w)||!available(w,i))throw Error('当前记录只读');
 const existing=w.dialogs.find(c=>c.i===i&&c.kind===kind&&c.focus===focus&&!c.closed);
 if(existing){cid=existing.id;return go('chat')}
 const cfg=scenes[kind],obj=t||g?.nodes[0];
 const d={goal:g?.goal||w.goal,check:g?.check||w.check,agent:t?.agent||agentList(s.config)[0],notes:g?.notes||'',
 rule:g?.rule?.[1]||decisionOf(w,i,{mode:g?.mode??(i===0&&w.domain?2:0)})[1],mode:String(g?.mode??(i===0&&w.domain?2:0)),action:kind==='dag'?actions[0]:methods[0],target:obj?.id||'',other:g?.nodes[1]?.id||'',
 deps:obj?.deps.slice()||[],name:t?.name||'',reason:'',code:kind==='code'?w.edits[tid]??t.source:'',text:''};
 if(t)d.check=t.check;
 const c={id:w.dialogs.length+1,kind,focus,i,at:now(),stamp:stamp(),title:teams[i][0]+(kind==='plan'?'分析':' · '+cfg[0])+(focus?' '+focus:''),d,messages:[]};
 say(c,'bot',(kind==='plan'?teams[i][5]+' ':'')+cfg[2]);w.dialogs.unshift(c);cid=c.id;go('chat')
}
function readChat(){
 const c=activeDialog();if(!c||c.closed)return;
 for(const k of Object.keys(c.d))if($('#f-'+k))c.d[k]=k==='code'||k==='text'?$('#f-'+k).value:read('f-'+k);
 if($('#deps'))c.d.deps=Array.from(document.querySelectorAll('#deps input:checked'),el=>el.value);
 persist()
}
function changeChat(k){
 const c=activeDialog(),d=c.d,g=w.graphs[i];readChat();
 if(k==='target')d.deps=get(g,d.target).deps.slice();
 if(k==='mode'){d.rule=decisionOf(w,i,{mode:d.mode})[1];say(c,'bot',strategy(i,+d.mode))}
 if(k==='rule'&&w.case==='ATL'&&i===0&&d.mode!=='2')d.check=d.rule.includes('重建')?'丢弃旧分片，以最新 1,284 笔重建，重复请求仅生成一份文件。':samples[0][5];
 c.preview=false;render()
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
 say(c,'user',text);d.text='';c.preview=false;
 let reply='已记录，请核对表单。';
 if(/[？?]|为什么/.test(text))reply='本次只输出'+scenes[c.kind][1]+'。'+(c.kind==='plan'?strategy(i,+d.mode):'确认前可预览对已有任务和下游成果的影响。');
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
 else reply='请检查下方代码，再预览变更。';d.reason=text
 }
 say(c,'bot',reply);render();scrollChat()
}
function schema(c){
 const d=c.d,g=w.graphs[i],f=(key,l,type)=>field('f-'+key,l,d[key],type),sel=(key,l,opts)=>select('f-'+key,opts,d[key],l);
 const agent=()=>d.agent==='Woodpecker'?kv('执行者','Woodpecker'):sel('agent','执行 Agent',agentList(s.config));
 const question=decisions(w,i,+d.mode);
 if(c.kind==='plan')return (i>0?kv('输入',baseline(w,i).join(' / ')):'')+f('goal','交付目标','area')+sel('mode','拆分策略',options[i].map((v,n)=>[n,v]))+sm(strategy(i,+d.mode))+(question[2]?sel('rule',question[0],question[2]):f('rule',question[0]))+sm(question[1])+
 (d.mode==='2'&&i===0?note('蓝图交由 domain-forge 作为一个独立任务生成，后续按任务使用。'):'')+
 f('check',i===3&&d.mode==='2'?'已有测试依据和验收标准':'通过条件','area')+agent()+f('notes','补充约束','area');
 if(c.kind==='dag'){
 const opts=g.nodes.map(t=>[t.id,t.id+' · '+t.name]);
 return sel('action','结构调整',actions)+sel('target','目标 Task',opts)+
 (d.action==='调整前置'?'<div id="deps"><b>保留以下前置</b>'+opts.filter(([id])=>id!==d.target).map(([id,v])=>`<label class="check"><input type="checkbox" value="${id}" ${d.deps.includes(id)?'checked':''}>${esc(v)}</label>`).join('')+'</div>':
 d.action==='调整顺序'?note('将目标移到指定任务前，并按新顺序串行执行。仅调整单条依赖时选择“调整前置”。')+sel('other','移到哪一项前面',opts):
 d.action==='删除任务'?note('直接后继将继承被删任务的前置。'):f('name','新增任务名称')+f('check','完成标准','area')+agent())+f('reason','调整依据')
 }
 if(c.kind==='task')return sel('action','维护方式',methods)+f('name','任务名称')+f('check','完成标准','area')+agent()+f('reason','具体要求','area');
 return '<label>建议内容<textarea id="f-code" class="code short">'+esc(d.code)+'</textarea></label>'+f('reason','修改依据')
}
function proposal(c){
 const g=w.graphs[i],d=c.d;
 if(c.stamp!==stamp())throw Error('任务、环境或配置已经变化，请结束旧草稿后重新讨论。');
 if((c.kind==='plan'||c.kind==='task'||c.kind==='dag'&&actions.slice(0,3).includes(d.action))&&!d.agent)throw Error('请在设置中启用可用的 Agent 和模型。');
 if(!d.check||!d.goal)throw Error('请补全目标与完成标准。');
 if(c.kind==='plan'){
 if(!d.rule)throw Error('请填写分析条件');
 if(i===3&&d.mode==='2'&&!d.notes)throw Error('请在补充约束中提供已有测试报告的依据。');
 return graph(w,p,i,d)
 }
 if(!d.reason)throw Error('请补充依据');
 if(c.kind==='dag')return planEdit(w,g,d);
 return taskEdit(g,{...d,code:c.kind==='code'?d.code:null,action:c.kind==='code'?'修改代码':d.action})
}
function previewChange(x,c){
 const d=c.d;
 return (c.kind==='plan'?kv('交付目标',x.goal)+kv(...x.rule)+kv('通过条件',x.check)+kv('拆分策略',options[i][x.mode]):kv('依据',d.reason)+kv('需重做或移除',x.affected.join('、')))+
 (['dag','plan'].includes(c.kind)?table(['任务','前置','执行方'],layers(x).flat().map(t=>[esc(t.id+' · '+t.name),esc(t.deps.join('、')||'无'),esc(t.agent)])):
 c.kind==='code'?'<h3>原内容</h3><pre>'+esc(get(w.graphs[i],d.target).source)+'</pre><h3>建议内容</h3><pre>'+esc(d.code)+'</pre>':kv('任务',d.name+' · '+d.action)+kv('标准',d.check)+kv('执行者',d.agent))+
 note('确认后'+(w.graphs.slice(i+1).some(Boolean)?'下游成果将归档，后续环节需重新分析。':'生成一份结果并结束本次会话。'))
}
function commitChat(c){
 if(!c.preview||c.closed)return;
 const x=proposal(c),err=checkGraph(x);if(err)throw Error(err);
 const label=c.title+' · '+(c.kind==='plan'?options[i][x.mode]:c.kind==='code'?'保存文件':c.d.action);
 if(c.kind==='plan'&&w.graphs[i])x.edition=(w.graphs[i].edition||0)+1;
 replace(w,i,x,label);c.closed=true;c.result=clone(x);c.saved=now();c.preview=false;say(c,'user','确认输出');say(c,'bot','已经保存。此会话只读。');
 if(c.kind==='plan'&&i<=2)w.edits={};else if(c.focus)delete w.edits[c.focus];
 go(c.focus?'detail':'stage');msg('已保存 · '+label)
}
function scrollChat(){const t=$('#thread');if(t)t.scrollTop=Math.max(0,($('#schema')?.offsetTop||t.scrollHeight)-120)}
function discussion(){
 const c=activeDialog(),closed=c.closed;
 let content='';
 if(!closed){
 let form='';
 if(c.preview)try{form=previewChange(proposal(c),c)+row(btn('edit','返回修改'),main('commit','确认并结束会话','Check'))}catch(e){form=note(e.message)}
 else form=schema(c)+main('preview','预览结果');
 content='<div id="schema">'+form+'</div>'
 }else if(c.result)content=kv('已确认',c.saved)+kv('输出',scenes[c.kind][1])+link('snapshot','查看保存结果','FileText');
 const hints=c.kind==='plan'?options[i]:c.kind==='dag'?['拆分子任务','调整前置','删除任务']:c.kind==='task'?methods:['增加输入检查','优化'];
 return head(c.title,row(!closed?btn('drop','结束并保留记录','X'):'',btn('history','会话记录','History')),w.id+' · '+w.title+' · '+(closed?'只读':'输出 '+scenes[c.kind][1]))+
 box('<div id="thread"><div class="feed">'+c.messages.map(m=>`<div class="bubble ${m.role}">${sm(m.role==='user'?'我':'Tally 助手')}<p>${esc(m.text)}</p></div>`).join('')+content+'</div></div>'+
 (!closed&&!c.preview?'<div class="composer">'+row(...hints.map((a,n)=>link('hint:'+n,a)))+row(`<textarea placeholder="补充要求或选择上面的建议… " aria-label="消息" id="f-text" rows="2">${esc(c.d.text)}</textarea>`,main('send','发送','Send'))+sm('本地规则演练 · Enter 发送，Shift + Enter 换行')+'</div>':''),'conversation')
}
function historyPage(){
 return head('会话记录',btn('info:'+w.id,'工作项记录'),w.title)+box(w.dialogs.length?table(['会话','发起时间','状态','唯一输出'],w.dialogs.map(c=>[link('resume:'+c.id,c.title),esc(c.at),tag(c.result?'已完成':c.closed?'已结束':'草稿'),c.result?link('snap:'+c.id,scenes[c.kind][1]):'—'])):note('当前工作项暂无会话。'))
}

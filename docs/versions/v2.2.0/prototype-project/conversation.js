const stages=['确认范围','补齐规则','验收条件','核对并保存'];
const workOf=d=>all().find(x=>x.id===d.target);
const projectOf=d=>state.projects.find(o=>o.key===d.project);
function convo(){return state.chats?.[state.activeChat]}
function entry(d,role,text,edit){d.messages.push({role,text,edit})}
function beginChat(x=null){
 state.chats=state.chats||{};
 const key=x?x.id:'new-'+p.key;state.activeChat=key;
 if(!state.chats[key]){
 const k=x?.kind??-1,old=x?.agreement;
 const d={project:p.key,target:x?.id||'',revision:x?.revision,baseline:x?JSON.stringify([x.phase,x.revision,x.choice,x.extra,x.tasks]):'',
 kind:k,goal:x?.goal||'',title:x?.title||'',version:x?.version||p.ver,priority:x?.priority||'中',choice:x?.choice||0,
 stage:x?0:-1,params:copy(old?.params||{}),cases:copy(old?.cases||[]),remarks:copy(old?.remarks||[]),messages:[],text:'',last:old?copy(old):null};
 state.chats[key]=d;
 if(x){entry(d,'user',x.goal);entry(d,'bot',meta(x)[5]+(old?' 将在已确认记录上起草修订。':''))}
 else entry(d,'bot','你想为'+p.name+' 增加什么？可以描述用户目标、已有故障，或选择下面的样例。')
 }
}
function chatStart(x){beginChat(x);go('chat');jumpChat()}
function chatSave(){
 try{localStorage.setItem(storage,JSON.stringify(state))}catch(e){}
}
function jumpChat(){
 const pane=$('#thread'),form=$('#inThread');
 if(pane&&form)pane.scrollTop=Math.max(0,form.offsetTop-115);
}
function chatUpdate(){render();jumpChat()}
function spec(d){
 const pick=d.choice;
 return [
 [['limit','最多自动重试次数','number','2'],pick?['replace','旧文件处理','select',['旧文件标记为过期','保留只读历史']]:['keep','快照保留时间','select',['24 小时','48 小时','7 天']]],
 [['file','复现文件名','text','orders.csv'],pick?['source','扩展入口','select',['流式及批量上传','流式上传']]:['encoding','输入编码','select',['UTF-8','UTF-8 与 UTF-8 BOM']]],
 [['invalid','依据缺失时','select',['要求补证','暂停审批，等待复核']],['notify','通知渠道','select',['站内待办','站内待办和邮件']]],
 [['actor','使用者','text',''],['action','期望行为','text',''],...(pick?[['legacy','须兼容的旧行为','text','']]:[])]
 ][d.kind]||[]
}
function applyDefaults(d){
 d.params=Object.fromEntries(spec(d).map(([k,l,t,opt])=>[k,d.params[k]??(t==='select'?opt[0]:opt)]))
}
function brief(d){return spec(d).map(([k,l])=>[l,d.params[k]||'待补充'])}
function decisionText(d){return d.kind<0?'未确定':catalog[d.kind][4][d.choice*2]}
function checksFor(d){
 const m=d.params;
 return [
 [['导出中断并重启',d.choice?'用最新 1,284 笔重建，'+m.replace:'续写原 1,248 笔，保留快照 '+m.keep],['连续失败','自动重试最多 '+m.limit+' 次，仍失败后转人工处理']],
 [['导入 '+m.file,'首列表头可识别，正文不改写'],[d.choice?m.source:m.encoding,'正常输入通过，空文件沿用错误码']],
 [['等额 1,000 元申请',d.choice?'免主管审批':'进入主管审批'],['缺少审批依据',m.invalid+'，禁止直接通过'],['主管收到申请',m.notify]],
 [[m.actor||'使用者',m.action||'待补充'],...(d.choice?[['兼容性',m.legacy]]:[])]
 ][d.kind]||[]
}
function lines(d){return [...checksFor(d),...d.cases.map(a=>[a.input,a.expect])]}
function formFacts(d){
 return [['标题',d.title],['目标版本',d.version],['优先级',d.priority],['范围',decisionText(d)],...brief(d),['补充说明',d.remarks.join(' / ')||'无'],['人工验收',lines(d).map(a=>a.join(' → ')).join('；')]]
}
function compareForm(d){
 const past=new Map(d.last?.facts||[]),now=new Map(formFacts(d)),names=[...new Set([...past.keys(),...now.keys()])];
 const delta=names.filter(n=>past.get(n)!==now.get(n));
 return delta.length?table(d.last?['字段','上次确认','本次提议']:['字段','待保存内容'],delta.map(n=>[esc(n),...(d.last?[esc(past.get(n)||'—')]:[]),esc(now.get(n)||'移除')])):note('对比上次确认，没有字段变化。')
}
function bubbles(history,edit=false){
 return history.map(m=>'<div class="utter '+m.role+'"><span class="who">'+(m.role==='user'?'我':ico('Bot',18))+'</span><div><div class="speaker">'+(m.role==='user'?'我':'Tally 助手')+'</div><div class="says">'+esc(m.text)+'</div>'+(edit&&m.edit!=null?link('chatEdit:'+m.edit,'重新填写','Pencil'):'')+'</div></div>').join('')
}
function paramForm(d){
 return spec(d).map(([k,label,type,o])=>'<label>'+esc(label)+(type==='select'?select('param-'+k,o,d.params[k]):'<input id="param-'+k+'" '+(type==='number'?'type="number" min="0" max="5" step="1"':'maxlength="160"')+' value="'+esc(d.params[k])+'" placeholder="'+(type==='number'?'0 至 5':'请补充')+'">')+'</label>').join('')
}
function conversationForm(d){
 const c=catalog[d.kind];
 if(d.stage<0)return '<h3>从一个目标开始</h3>'+row(...catalog.slice(0,3).map((m,i)=>b('chatSample:'+i,m[1])))+small('也可直接输入自己的需求。')
 if(d.stage===0)return '<h3>'+esc(c[3])+'</h3>'+choices('chatChoice',c[4],d.choice)+main('chatNext','采用这个范围');
 if(d.stage===1)return '<h3>'+esc(decisionText(d))+'</h3>'+paramForm(d)+row(main('chatNext','生成验收条件'),link('chatEdit:0','更改范围'));
 if(d.stage===2)return '<h3>请核对可验证的行为</h3>'+table(['场景','预期结果'],checksFor(d).map(r=>r.map(esc)))+
 d.cases.map((o,i)=>'<div class="caseedit">'+field('in-'+i,'输入或触发条件',o.input)+field('out-'+i,'预期结果',o.expect)+link('chatRemove:'+i,'移除')+'</div>').join('')+
 row(b('chatAdd','增加一行','','Plus'),main('chatNext','核对保存内容'),link('chatEdit:1','改规则'));
 return '<h3>确认写入 '+esc(projectOf(d).name)+'</h3>'+compareForm(d)+
 (workOf(d)?.phase==='plan'?note('确认后旧计划草案存入历史，需要重新评审设计和生成任务。','bad'):'')+
 row(main('chatCommit',d.last?'确认保存修订':'确认保存需求','Check'),link('chatEdit:2','调整验收条件'))
}
function conversation(){
 const d=convo(),q=projectOf(d),x=workOf(d);
 return '<div class="chatpage">'+title('需求对话',row(b('go:pool','需求池','','List'),b('chatDrop','放弃草稿','','X')))+
 '<div class="duo"><section class="threadbox panel">'+
 '<div class="conversationBar">'+ico('Bot',19)+'<b>Tally 助手</b>'+small(q.name+' · '+(x?.id||'新需求'))+'<span class="stretch"></span>'+tag('草稿')+'</div>'+
 '<div id="thread"><div class="feed">'+bubbles(d.messages,true)+
 '<div id="inThread">'+conversationForm(d)+'</div></div></div>'+
 '<div class="composer">'+(d.stage>=0?row(link('chatWhy','为什么要确认？'),d.kind===0?link('chatRetry','最多重试 3 次'):'',link('chatExample','补充验收示例')):'')+
 '<div class="sendline"><textarea id="message" aria-label="消息" rows="2" maxlength="500" placeholder="'+(d.stage<0?'描述需求或故障…':'补充条件、提出问题，或输入“改用第二项”…')+'">'+esc(d.text)+'</textarea>'+main('chatSend','发送','Send')+'</div>'+small('Enter 发送 · Shift + Enter 换行 · 本地规则模拟对话')+'</div></section>'+
 '<div class="sideform">'+box('需求草稿',d.stage<0?note('发送目标后，待确认的字段将出现在这里。'):
 field('draftTitle','需求标题',d.title)+'<div class="fieldrow">'+field('draftVersion','目标版本',d.version)+'<label>优先级'+select('draftPriority',['高','中','低'],d.priority)+'</label></div>'+
 kv('范围',decisionText(d))+(d.stage>0?brief(d).map(([k,v])=>kv(k,v)).join(''):'')+
 (d.stage>1?kv('人工验收',lines(d).length+' 条'):'')+d.remarks.map((t,i)=>spread('<p>'+esc(t)+'</p>',link('chatUnnote:'+i,'移除'))).join('')+
 '<hr>'+stages.map((s,i)=>'<div class="step '+(d.stage===i?'here':'')+'">'+ico(i<d.stage?'CircleCheck':i===d.stage?'Play':'Clock',15)+s+(i<d.stage?link('chatEdit:'+i,'修改'):'')+'</div>').join('')+
 '<p>'+small('仅在最后确认时写入需求池。退出此页可继续草稿。')+'</p>',x?link('go:req','原记录'):'')+'</div></div></div>'
}
function readConversation(){
 if(page!=='chat'||!convo())return;
 const d=convo();
 if($('#message'))d.text=$('#message').value;
 if($('#draftTitle')){d.title=read('draftTitle');d.version=read('draftVersion');d.priority=read('draftPriority')}
 for(const [k] of spec(d))if($('#param-'+k))d.params[k]=read('param-'+k);
 d.cases.forEach((o,i)=>{if($('#in-'+i)){o.input=read('in-'+i);o.expect=read('out-'+i)}})
 chatSave()
}
function validate(d){
 if(!d.title.trim()||!d.version.trim())return '请在需求草稿中填写标题和版本';
 for(let [key,l,t] of spec(d)){
 if(!d.params[key]?.trim())return '请填写'+l;
 if(t==='number'&&!/^[0-5]$/.test(d.params[key]))return '重试次数应为 0 至 5 的整数'
 }
 if(d.cases.some(x=>!x.input||!x.expect))return '请补齐验收行的输入及预期，或移除空行';
 return ''
}
function parseChat(d,s){
 entry(d,'user',s);d.text='';
 if(d.stage<0){
 d.kind=/BOM|乱码/i.test(s)?1:/采购|审批/.test(s)?2:/订单.*导出|导出.*订单/.test(s)?0:3;
 d.goal=s;d.title=d.kind===3?s.slice(0,38):catalog[d.kind][1];d.stage=0;
 entry(d,'bot',catalog[d.kind][5]);return
 }
 if(/为什么|差别|区别|怎么选|[?？]$/.test(s)){
 entry(d,'bot',catalog[d.kind][5]+' 两个选项的影响分别是「'+catalog[d.kind][4][1]+'」和「'+catalog[d.kind][4][3]+'」。原选择保持不变。');return
 }
 let v=/第二项|选2/.test(s)||d.kind===0&&/最新|重建/.test(s)?1:/第一项|选1/.test(s)||d.kind===0&&/原快照|原来的快照/.test(s)?0:-1;
 const count=d.kind===0&&s.match(/重试\s*(\d+)\s*次/);
 if(v>=0||count){
 if(count&&!/^[0-5]$/.test(count[1])){entry(d,'bot','演练仅允许 0 至 5 次重试，请重新输入。');return}
 if(v>=0)d.choice=v;
 applyDefaults(d);if(count)d.params.limit=count[1];d.stage=1;
 entry(d,'bot','已调整为「'+decisionText(d)+'」。请复核相关字段，验收条件将重新生成。');return
 }
 let match=s.match(/^(.+?)(?:→|=>)(.+)$/);
 if(match){
 d.cases.push({input:match[1].trim(),expect:match[2].trim()});if(d.stage>1)d.stage=2;
 entry(d,'bot','已加入一条人工验收条件。请在验收表格中核对。');return
 }
 d.remarks.push(s);if(d.stage===3)d.stage=2;
 entry(d,'bot','已原样记入草稿的补充说明。若要转为验收行，请按“条件 → 期望结果”发送。')
}
function agreementForm(a){
 return '<div class="recordForm">'+a.facts.filter(([k])=>k!=='人工验收').map(([k,v])=>kv(k,v)).join('')+'</div>'+
 table(['人工验收场景','预期'],a.criteria.map(r=>r.map(esc)))
}
const activeAgreement=agreementFor;
function showAgreement(n){
 let a=w.agreements[n];modal('需求确认记录 · r'+a.rev,kv('确认人',a.by)+kv('时间',a.time)+agreementForm(a)+'<hr><h3>确认前的对话</h3>'+bubbles(a.messages))
}
function writeConversation(d){
 const error=validate(d);if(error||d.stage!==3)return msg(error||'请先完成核对');
 let x=workOf(d),q=projectOf(d);
 if(d.target&&(!x||JSON.stringify([x.phase,x.revision,x.choice,x.extra,x.tasks])!==d.baseline))return msg('原记录已变化。请放弃旧草稿后从最新记录重新发起。');
 if(d.last&&JSON.stringify(formFacts(d))===JSON.stringify(d.last.facts))return msg('没有字段变化。可以继续修改或放弃草稿。');
 entry(d,'user','确认保存 · '+d.title+' · '+d.version+' · '+d.priority+'优先级');
 if(!x)x=item(q,d.kind,d.goal,d.title);
 else if(x.phase!=='req')revise(x,'按已确认的对话修订重新规划');
 x.choice=d.choice;x.title=d.title;x.version=d.version;x.priority=d.priority;
 const a={rev:x.revision,by:'项目负责人（演练）',time:new Date().toLocaleString('zh-CN'),facts:formFacts(d),criteria:lines(d),remarks:d.remarks,params:d.params,cases:d.cases,choice:d.choice,messages:d.messages};
 x.agreements=x.agreements||[];x.agreements.push(copy(a));x.agreement=copy(a);
 x.extra=[...x.extra.filter(s=>!s.startsWith('对话约定 · ')),'对话约定 · '+[...brief(d).map(pair=>pair.join(' ')),...d.remarks,...lines(d).map(pair=>pair.join(' → '))].join(' / ')];
 analyze(x);record(x,'项目负责人','确认并写入需求池',x.title+' · '+decisionText(d));
 delete state.chats[state.activeChat];state.activeChat=null;use(x);go('pool');msg('已保存 '+x.id+' · r'+x.revision)
}
function pool(){
 let drafts=Object.entries(state.chats||{}).filter(([,d])=>d.project===p.key);
 return title('需求池',main('chatNew','对话新建','Plus'))+
 (p.items.some(x=>x.pendingDiscussion)?box('工程讨论草稿',p.items.filter(x=>x.pendingDiscussion).map(x=>spread(esc(x.id+' · '+names[x.pendingDiscussion.k]),link('open:'+x.id,'回到工程记录'))).join('')):'')+
 (drafts.length?box('未确认草稿',drafts.map(([key,d])=>spread(esc(d.title||'新需求'),link('chatResume:'+key,'继续对话','ArrowRight'))).join('')):'')+
 box('版本范围',table(['目标版本','工作项','待人工处理','已切换过','当前生产'],[...new Set(p.items.map(x=>x.version))].map(ver=>{
 const group=p.items.filter(x=>x.version===ver),env=environment(p);
 return [esc(ver),group.length,group.filter(human).length,group.filter(x=>x.release?.switch).length,env.version===ver&&env.holder?link('open:'+env.holder,env.active):'—']
 })),link('go:ops','查看运行版本'),'flush')+
 box(p.name,table(['需求','目标版本','优先级','修订','阶段','操作'],p.items.map(x=>[link('detail:'+x.id,x.id+' · '+x.title),esc(x.version),esc(x.priority||'—'),'r'+x.revision,tag(status(x)),link('detail:'+x.id,'查看详情')])),small(p.items.length+' 项'),'flush')+
 (activeAgreement(w)?box('已确认 · '+w.id,agreementForm(w.agreement)+row(main('next',nextLabel(w)),link('go:journey','全流程追踪'),link('chatRecord:'+(w.agreements.length-1),'追溯对话','History'))):'')
}
function chatControls(a,v){
 if(a==='chatRecord')return showAgreement(+v);
 if(a==='chatNew')return chatStart();
 if(a==='chatItem'){
 if(!['req','design','plan'].includes(w.phase))return msg('当前执行中的工作项不可直接改写。请创建后续需求。');
 return chatStart(w)
 }
 if(a==='chatResume'){state.activeChat=v;let d=convo();use(workOf(d)||projectOf(d).items[0]);go('chat');return jumpChat()}
 if(a==='chatDrop')return modal('放弃当前对话草稿？','<p>已保存的需求和确认历史保持不变。</p>'+row(main('chatDiscard','放弃草稿','X'),b('close','保留草稿')));
 if(a==='chatDiscard'){delete state.chats[state.activeChat];state.activeChat=null;return go('pool')}
 readConversation();const d=convo();
 if(a==='chatSend'||a==='chatWhy'||a==='chatRetry'||a==='chatSample'||a==='chatExample'){
 let s=a==='chatSample'?catalog[v][2]:a==='chatWhy'?'为什么要确认？':a==='chatRetry'?'最多重试 3 次':a==='chatExample'?['权限被收回 → 停止导出并返回拒绝原因','空文件 → 不创建导入记录','申请人自批 → 拒绝并保留原状态','未授权访问 → 拒绝并提示原因'][d.kind]:d.text.trim();
 if(!s)return msg('请输入消息');
 const draftText=d.text;parseChat(d,s);if(a!=='chatSend')d.text=draftText
 }
 if(a==='chatEdit'){d.stage=+v;if(d.stage===1)applyDefaults(d);entry(d,'bot','已返回「'+stages[+v]+'」。修改后请重新核对后续内容。')}
 if(a==='chatUnnote'){d.remarks.splice(+v,1)}
 if(a==='chatChoice'){d.choice=+v;applyDefaults(d)}
 if(a==='chatAdd'){d.cases.push({input:'',expect:''})}
 if(a==='chatRemove')d.cases.splice(+v,1);
 if(a==='chatNext'){
 if(d.stage===0){applyDefaults(d);entry(d,'user',decisionText(d),0);entry(d,'bot',['还需约定失败重试和文件处理。','请补充故障样本与修复边界。','接下来确认异常处理和审批通知。','请给出可观察的行为。'][d.kind]);d.stage=1}
 else if(d.stage===1){let error=validate({...d,cases:[]});if(error)return msg(error);entry(d,'user',brief(d).map(a=>a.join(' · ')).join('，'),1);entry(d,'bot','我把规则整理成以下验收条件。可以追加自己的场景。');d.stage=2}
 else if(d.stage===2){let error=validate(d);if(error)return msg(error);entry(d,'user','核对 '+lines(d).length+' 条验收条件',2);entry(d,'bot','保存后可在需求池查看、追溯和继续设计。');d.stage=3}
 }
 if(a==='chatCommit'){if(d.text.trim())return msg('还有未发送的内容，请发送或清空后再确认');return writeConversation(d)}
 chatUpdate()
}

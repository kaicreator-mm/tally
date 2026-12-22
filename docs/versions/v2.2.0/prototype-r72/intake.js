// Deterministic dialogue for the offline prototype. Suggestions never call an external model.
function freshConversation() {
  return {messages:[],text:'',goal:'',name:'',op:'',limit:'',scope:'',basis:'',price:'',extra:[],edit:false};
}
function interpret(c,raw) {
  const text=raw.trim();
  if (!text) return;
  c.messages.push({person:true,text}); c.text='';
  const named=text.match(/(?:名字叫|名称为|改名为?|命名为?|领域名[为叫：:]?)\s*([^，。\n；,]{1,24})/);
  const amount=text.match(/(?:阈值|金额|单笔|上限|超过|达到|满|大于|不少于|改为|改成|等于|高于|≥|>)\D{0,5}([1-9]\d{0,7})(?!\d)/);
  const price=text.match(/单价\D{0,5}([1-9]\d{0,7})(?!\d)/);
  const units=!price&&text.match(/([1-9]\d{0,7})\s*元/);
  const first=!c.goal;
  if(first) {
    c.goal=text;
    c.name=/报销|费用/.test(text)?'费用报销':/采购|报价/.test(text)?'采购审批':/合同/.test(text)?'合同审批':'';
    if(!c.name) c.name=text.replace(/^(我想要?|我们需要|帮我|做一个|创建一个|新建|一个)+/,'').split(/[，。,.；\s]/)[0].slice(0,14)||'新领域';
  } else c.extra.push(text);
  if(named) c.name=named[1].trim();
  if(amount) c.limit=amount[1];
  else if(units)c.limit=units[1];
  else if(/^[1-9]\d{0,7}$/.test(text)) c.limit=text;
  if(price)c.price=price[1];
  if(/不含等额|等额免|超过|严格大于|高于|>/.test(text)) c.op='gt';
  if(/等于也|含等额|达到|大于等于|不少于|≥|>=|满\s*\d/.test(text)&&!text.includes('不含等额')) c.op='gte';
  if(/审批和报价|带报价|同时报价|包含报价|加上报价|审批与报价/.test(text))c.scope='both';
  if(/仅审批|只做审批|先做审批|不要报价|只做金额审批/.test(text)) c.scope='approval';
  if(/暂时没有|还没|没有制度|稍后补|资料待补/.test(text)) c.basis='later';
  else if(/示例资料|示例制度/.test(text)) c.basis='sample';
  else if(/依据|来源|根据|按《/.test(text)) c.basis=text.replace(/^.*?(依据|来源|根据|按《)[：:]?/,'').replace(/^\s*《/,'').replace(/》.*$/,'').slice(0,80)||'later';
  c.edit=false;
  c.messages.push({person:false,text:reply(c,first)});
}
function reply(c,first) {
  const prefix=first?'我把目标整理成了「'+c.name+'」。':'已更新「'+c.name+'」。';
  if(!c.scope&&!/报销|金额|审批|采购|合同|报价|主管|申请|复核/.test(c.goal)) return prefix+' 当前原型可以演示金额审批和普通报价。你的业务包含其中的哪一部分？其他目标可保存为需求说明。';
  if(!c.scope) return prefix+(c.limit?' 我提取到金额 '+c.limit+'。':' 这次可以先设计按金额审批的流程。')+' 下面是两种首版范围，请选一种，或直接补充你的想法。';
  if(!c.limit) return prefix+' 员工提交后，多少金额需要主管处理？可以直接写“超过 3000 元”或“达到 3000 元”。';
  if(!c.op) return prefix+' 恰好 '+c.limit+' 时也要主管审批吗？这会改变包里的比较逻辑。';
  if(c.scope==='both'&&!c.price) return prefix+' 请补一个商品单价，我会用三件商品试算。';
  if(!c.basis) return prefix+' '+propose(c).rule+' 需要哪份制度作为依据？输入“依据《费用管理办法》”，或者先用样例。';
  return prefix+(c.basis==='later'?' 可以先生成管理后台，补齐制度和价表后才能交接。':' 规则和公开场景已经整理好。你可以继续补充、修改候选，或生成管理后台。');
}
function suggestions(c) {
  if(!c.goal)return ['采购申请超过 2000 元交主管审批','报销达到 500 元需要审批','合同金额超过 50000 元要复核'];
  if(!c.scope)return ['只做金额审批','审批和报价'];
  if(!c.limit)return ['超过 1000 元','达到 2000 元'];
  if(!c.op)return ['等额免审','等于也审批'];
  if(c.scope==='both'&&!c.price)return ['单价 1250','单价 1190'];
  if(!c.basis)return ['使用示例制度','资料稍后补'];
  return [c.op==='gt'?'等于也审批':'等额免审',c.scope==='both'?'先做审批':'加上报价',c.basis==='later'?'使用示例制度':'资料稍后补'];
}
function completeBrief(c) {
  return !!(c.name.trim()&&c.goal.trim()&&c.basis&&c.op&&c.scope&&demo.integer(c.limit)&&
    (c.scope!=='both'||demo.integer(c.price)));
}
function propose(c) {
  const approval=c.scope==='approval',both=c.scope==='both';
  const example=c.basis==='sample',later=c.basis==='later';
  return {name:c.name,goal:c.goal,scope:both?'审批和普通报价':approval?'金额审批':'待确认',
    rule:c.op&&c.limit?'当金额'+op(c)+' '+c.limit+'，转交主管审批。否则免主管审批。':'待补金额与边界',
    r:{op:c.op||'gt',limit:c.limit,policy:example?'示例 · 金额审批制度第 3 条':later?'':c.basis,
      root:true,manager:true,pricing:both,price:both?c.price:'',catalog:both&&!later?'示例 · 普通商品价表':''},
    supplements:c.extra,conversation:c.messages};
}
function chat() {
  const c=state.chat, can=completeBrief(c), suggestion=propose(c);
  const dup=state.domains.some(x=>x.name===c.name.trim());
  const msg=(mine,content)=>`<div class="msg ${mine?'mine':''}"><span>${ic(mine?'UserRound':'Sparkles',17)}</span><div><b>${mine?'你':'Tally'}</b><div>${esc(content)}</div></div></div>`;
  const options=suggestions(c).map((s,i)=>{
    if(!c.goal)return btn('say:'+i,s,'','choice');
    const next={...c,messages:[],extra:[]};
    interpret(next,s);
    const draft=propose(next);
    const meaning=!c.scope
      ?(i===0?'申请人提交 → 判断金额 → 主管处理':'增加商品价表和普通报价，缺价时等待补证')
      :!c.limit||!c.op||s.startsWith('等')
      ?draft.rule+' 金额为 '+next.limit+' 时'+(next.op==='gt'?'免主管审批。':'提交主管。')
      :s.startsWith('单价')?'普通商品 3 件合计 '+next.price*3
      :s.includes('报价')?'增加单价、价表和报价测试'
      :s.includes('审批')?'仅保留申请端和主管端'
      :next.basis==='later'?'先建后台，补齐来源后才能交接蓝图':'使用样例材料在本机完成试算';
    return btn('say:'+i,'<span><b>'+esc(s)+'</b><small>'+esc(meaning)+'</small></span>','', 'choice expression');
  }).join('');
  const choice=`<div class="replies">${can?'<div class="confirmed">'+esc(suggestion.rule)+'<br>缺少依据时退回补证，申请人不能自批。</div>'+btn('review-brief','核对规则与验收例','ArrowRight','primary'):''}${options}</div>`;
  const form=field('领域名称','briefName',c.name,false,24)+field('首版业务目标','briefGoal',c.goal,false,400)+
    select('交付范围','briefScope',[['approval','仅审批'],['both','审批与报价']],c.scope)+
    field('审批阈值','briefLimit',c.limit,true)+select('等额时','briefOp',[['gt','免主管审批'],['gte','主管审批']],c.op)+
    field('商品单价 · 含报价时填写','briefPrice',c.price,true)+actions(btn('edit-save','应用修改','Check','primary'),btn('chat-edit','取消'));
  const draft=`<div class="brief"><span class="caption">${ic('FileText',15)} 领域定义 · 草稿</span>
    <h2>${esc(c.name||'等待业务描述')}</h2><p>${esc(c.goal||'对话中确认的目标、规则和例子会出现在这里。')}</p></div>`+
    (c.goal?line('首版范围',suggestion.scope)+line('制度依据',esc(c.basis==='sample'?'示例制度':c.basis==='later'?'后台补齐':c.basis||'待确认'))+
      `<div class="rule">${esc(suggestion.rule)}</div>`+
      (c.limit&&c.op?list(['验收例','应有结果'],[[c.limit,c.op==='gte'?'主管审批':'免主管审批'],[+c.limit+1,'主管审批'],['缺少证据','等待补证'],...(c.scope==='both'&&c.price?[['商品 × 3',3*c.price]]:[])]):'')+
      (c.scope?line('使用端','员工申请 · 主管审批')+line('后台职责',c.scope==='both'?'规则、价表与业务记录':'规则、证据与业务记录'):'')+
      (dup?note('同名领域已存在，请修改名称。','warning'):'')+
      (can?note(c.basis==='later'?'有条件可行。先建后台，补齐来源后再交接蓝图。':'可以开始。将生成可编辑的后台，试算并保存蓝图后再进入构建。','success'):'')+
      actions(mainBtn('create','生成管理后台',!can||dup),btn('brief-download','保存说明','Download'))+
      '<small>自由补充保留在说明中。只有已确认的金额规则和选定的报价范围会生成可执行样例。</small>':
      row('Workflow','1　描述业务目标','谁在什么条件下做什么？')+row('GitCompareArrows','2　选择行为边界','确认范围、金额和处理方式。')+row('ClipboardCheck','3　核对验收例','生成可以继续编辑的管理后台。'));
  return head('新建领域','先说一件希望应用帮你完成的事。',btn('go:domains','保存并返回','ArrowLeft'))+
    `<div class="chatgrid"><section class="card chatbox"><header><h2>需求对话</h2>${pill('离线推演 · 未连接模型','blue')}</header>
    <div class="thread" role="log">${msg(false,'哪个环节最需要改进？可以从一句业务描述开始，我会把它整理成可修改的规则和验收例。')}
    ${c.messages.map(x=>msg(x.person,x.text)).join('')}${choice}
    </div><div class="compose"><textarea data-field="message" aria-label="输入需求" rows="3" maxlength="400" placeholder="描述需求、改名或补充条件…">${esc(c.text)}</textarea>
    <div><small>Enter 发送 · Shift + Enter 换行</small>${btn('speak','发送','Send','primary')}</div></div>
    </section>${panel(c.edit?'修改候选':'实时整理',c.edit?form:draft,c.goal&&!c.edit?btn('chat-edit','编辑','SlidersHorizontal','link'):'')}</div>`;
}
function onChat(act,arg) {
  const c=state.chat;
  if(act==='new') return go('chat');
  if(act==='review-brief')return $('.chatgrid>.card:last-child').scrollIntoView({block:'start'});
  if(act==='say'||act==='speak') {
    const msg=act==='say'?suggestions(c)[+arg]:c.text;
    if(!msg.trim()) return notify('请先输入要补充的内容');
    interpret(c,msg); render();
    const box=$('.thread');box.scrollTop=box.scrollHeight;
    if(innerWidth>820) $('[data-field="message"]').focus({preventScroll:true});
  } else if(act==='chat-edit') {c.edit=!c.edit;render();}
  else if(act==='edit-save') {
    const values={name:value('briefName'),goal:value('briefGoal'),op:value('briefOp'),
      scope:value('briefScope'),limit:value('briefLimit'),price:value('briefPrice')};
    if(!values.name||!values.goal||!demo.integer(values.limit)||(values.scope==='both'&&!demo.integer(values.price)))
      return notify('请填写名称、目标和有效的正整数金额');
    Object.assign(c,values,{edit:false});
    c.messages.push({person:true,text:'修改候选 · '+c.name+'，'+propose(c).rule},{person:false,text:reply(c,false)});
    render();
  } else if(act==='brief-download') download('domain-brief.json',propose(c));
  else if(act==='create'&&completeBrief(c)&&!state.domains.some(x=>x.name===c.name.trim())) {
    const x=demo.seed(c.name.trim(),'D'+(state.domains.length+1),true);
    x.env.base=demo.copy(d.env.base);x.model=demo.resources.model(x.env.base.llm);
    x.goal=c.goal;x.brief=demo.copy(propose(c));x.draft=demo.copy(x.brief.r);
    x.note='';state.domains.push(x);state.index=state.domains.length-1;
    state.tab='rule';selected=0;state.modelDraft=null;state.chat=freshConversation();state.back='domains';
    finish('rules','管理后台已生成。请核对来源并试算草稿。');
  }
}

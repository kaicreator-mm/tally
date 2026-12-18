const $ = s=>document.querySelector(s);
const esc = value=>String(value).replace(/[&<>"']/g,k=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[k]));
const ic = (name,size=18)=>`<svg class="i" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths[name]}</svg>`;
const btn = (action,label,icon='',cls='',off=false)=>`<button class="btn ${cls}" data-act="${action}" ${off?'disabled':''}>${icon?ic(icon,16):''}${label}</button>`;
const mainBtn = (a,t,off=false)=>btn(a,t+ic('ArrowRight',16),'','primary',off);
const pill = (t,cls='')=>`<span class="pill ${cls}">${t}</span>`;
const tile = (icon,cls='')=>`<span class="tile ${cls}">${ic(icon,19)}</span>`;
const line = (name,value)=>`<div class="line"><span>${name}</span><b>${value}</b></div>`;
const note = (t,cls='')=>`<div class="note ${cls}">${ic(cls==='warning'?'TriangleAlert':'CircleHelp',17)}<div>${t}</div></div>`;
const panel = (t,body,action='',cls='')=>`<section class="card ${cls}"><header><h2>${t}</h2>${action}</header>${body}</section>`;
const head = (t,sub='',action='')=>`<div class="heading"><div><h1 tabindex="-1">${t}</h1>${sub?`<p>${sub}</p>`:''}</div>${action}</div>`;
const row = (i,t,sub,tail='',cls='')=>`<div class="row">${tile(i,cls)}<div class="grow"><b>${t}</b><small>${sub}</small></div>${tail}</div>`;
const actions = (...a)=>`<div class="actions">${a.join('')}</div>`;
const field = (t,key,value,num=false,max=80)=>`<label>${t}<input data-field="${key}" value="${esc(value)}" maxlength="${num?key==='amount'?9:8:max}" ${num?'inputmode="numeric"':''}></label>`;
const select = (t,key,values,selected)=>`<label>${t}<select data-field="${key}">${values.map(([k,v])=>`<option value="${k}" ${selected===k?'selected':''}>${v}</option>`).join('')}</select></label>`;
const tabs = (opts,key,action)=>`<div class="tabs">${opts.map(([k,v])=>`<button data-act="${action}:${k}" aria-pressed="${k===key}">${v}</button>`).join('')}</div>`;
const list = (cols,rows)=>`<div class="table" tabindex="0"><table><thead><tr>${cols.map(c=>`<th>${c}</th>`).join('')}</tr></thead><tbody>${rows.map(r=>`<tr>${r.map(c=>`<td>${c}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;
const split = (l,r)=>`<div class="split"><div>${l}</div><div>${r}</div></div>`;
const op = r=>r.op==='gt'?'超过':'达到或超过';
const rule = r=>`金额${op(r)} ${esc(r.limit)||'—'} 时须主管审批`;
const version = v=>v?demo.fmt(v.n):'尚未保存';
const kinds = {components:'组件版本变更',initial:'首次构建',policy:'仅更新资产',logic:'重制审批包',same:'与运行版本一致'};
const stages = {plan:'交接复核',planning:'计划待审',tasks:'执行任务',built:'待测试',verified:'待交付',mismatch:'测试失败',delivered:'待部署',active:'已启用',cancelled:'已取消'};
const sections = {
  home:['工作台','LayoutDashboard'], domains:['领域管理','FolderKanban'], build:['应用构建','Hammer'],
  release:['应用交付','PackageCheck'], ops:['应用运维','Activity'], library:['组件库','Blocks'],settings:['设置','Settings']
};
const spaces = {
  overview:['概览','LayoutDashboard'], rules:['领域建设','Network'], versions:['蓝图与版本','GitBranch'],
  tools:['能力与模型','Boxes'], lab:['模拟与进化','FlaskConical'], orders:['业务管理','ClipboardList'],reports:['运营分析','ChartNoAxesCombined']
};
const probe=document.createElement('div');
probe.style.cssText='display:flex;flex-direction:column;gap:1px;position:absolute';
probe.append(document.createElement('div'),document.createElement('div'));
document.body.append(probe);
if (probe.scrollHeight!==1) document.documentElement.classList.add('no-gap');
probe.remove();
const key='tally.review.delivery.1';
function blank() {
  const po=demo.seed('采购协同','PO'), fresh=demo.seed('采购试点','LAB');
  const first=demo.submit(po,po.revisions[0],true);
  demo.fixturePlan(first);demo.runReady(first,false,true);demo.verify(first);
  demo.qualification.fixtureQualify(po);demo.release(po);demo.deploy(po);demo.activate(po);
  demo.order(po,1000);demo.order(po,1500);
  po.draft.op='gte';po.tested=demo.copy(po.draft);
  const j=demo.submit(po,demo.save(po,true),true);
  demo.fixturePlan(j);j.stale=true;demo.runReady(j,false,true);demo.verify(j);
  j.selected='T03';
  const liveDemo=demo.seed('采购执行演练','RUN');
  const pending=demo.submit(fresh,fresh.revisions[0],true);
  demo.gov.comment(pending,'S3','请说明等额时是否需要主管处理，并指出对应验收例。');
  const sample=demo.submit(liveDemo,liveDemo.revisions[0],true);
  demo.fixturePlan(sample,'key');demo.runReady(sample);demo.decide(sample,'T01',true,'演示复核 · 已核对入口');
  demo.start(sample,'T02');demo.start(sample,'T03');demo.start(sample,'T04');demo.pause(sample,'T04');
  sample.selected='T02';sample.tab='runs';
  return {domains:[po,fresh,liveDemo],index:1,page:'home',tab:'rule',online:true,broken:false,
    settingsKey:'llm',scope:'domain',chat:freshConversation()};
}
let state=blank(), stored=true, menu=false, selected=0, timer, d, v, j, live, admin;
try { state=JSON.parse(localStorage.getItem(key))||state; } catch { stored=false; }
selected=state.selected||0;
function saveState() {
  state.selected=selected;
  try {localStorage.setItem(key,JSON.stringify(state));} catch {stored=false;}
}
function context() {
  d=state.domains[state.index];
  live=d.live;
  admin=!!spaces[state.page];
  v=d.revisions.find(item=>item.n===selected)||d.revisions[d.revisions.length-1];
  j=demo.pending(d);
}
function notify(t) {
  clearTimeout(timer);
  $('#toast').textContent=t;
  timer=setTimeout(()=>$('#toast').textContent='',3800);
}
function modal(title,body) {
  const el=$('#dialog');
  el.innerHTML=`<header><h2 id="dialog-title">${title}</h2><button aria-label="关闭" class="square" data-act="close">${ic('X')}</button></header>${body}`;
  if (!el.open) el.showModal();
}
function render(top=false) {
  context();
  const current=state.page;
  const nav=admin?spaces:sections;
  const focus=document.activeElement?.dataset;
  const oldKey=focus?.act, oldField=focus?.field;
  const screens={chat,home,domains,build,release,ops,library,settings,overview,rules,versions,tools,lab,orders,reports};
  document.title=(current==='chat'?'新建领域':nav[current][0])+' · '+(admin?d.name+'管理后台':'Tally');
  document.body.className=(admin?'admin ':'')+(menu?'menu ':'')+'view-'+current;
  saveState();
  $('#app').innerHTML=`
    <aside>
      <div class="brand">${admin?`<span class="logo">${ic('Building2',21)}</span><span class="cut">${esc(d.name)}</span>`:
      '<svg viewBox="0 0 34 34" width="34" height="34" aria-hidden="true"><rect width="34" height="34" rx="10" fill="#345ff0"/><path d="M9 11v13m8-16v16m8-14v12M6 20l22-7" stroke="white" stroke-width="3.1" stroke-linecap="round"/></svg>Tally'}</div>
      <nav aria-label="${admin?'管理后台':'Tally'}">${Object.entries(nav).map(([id,[label,icon]],i)=>{
        if (admin && !live && i>=5) return '';
        const tag=admin?({0:'管理后台',1:'知识与能力',5:'业务运营'}[i]):({0:'工作空间',2:'应用工程',5:'资源与配置'}[i]);
        return (tag?`<div class="group">${tag}</div>`:'')+`<button data-act="go:${id}" ${(current===id||current==='chat'&&id==='domains')?'aria-current="page"':''}>${ic(icon,19)}${label}${id==='build'&&j?'<span class="badge">1</span>':''}</button>`;
      }).join('')}</nav>
      <footer>
        ${admin?btn('return','返回 Tally','ArrowLeft'):btn('guide','演示指南','CircleHelp','ghost')}
        <div class="stamp"><span class="dot"></span> ${admin?esc(d.id)+'-ADMIN':'Tally v2.2.0'}<span>交互原型</span></div>
      </footer>
    </aside>
    ${menu?'<button class="veil" data-act="menu" aria-label="收起导航"></button>':''}
    <div class="shell">
      <div class="top">
        <button data-act="menu" class="square mobile" aria-label="导航菜单">${ic('Menu')}</button>
        ${admin?`<button class="crumb" data-act="return">${ic('ArrowLeft',16)} Tally</button><span class="slash">/</span><span class="cut">${esc(d.name)}管理后台</span>`:
        `<button class="crumb" data-act="switch">${ic('Layers',18)}<span class="cut">${esc(d.name)}</span>${ic('ChevronDown',15)}</button><span class="slash">/</span><button class="crumb" data-act="revision">${version(v)}${ic('ChevronDown',15)}</button>`}
        <div class="spacer"></div><span class="localdemo">本地演示</span>
        <button class="signal ${state.online?'':'down'}" data-act="connection" aria-label="模拟连接状态">${ic(state.online?'CheckCheck':'CloudOff',16)}<span>${state.online?(stored?'已存于本机':'仅本次会话'):'模拟离线'}</span></button>
        <span class="divider"></span><button class="square" aria-label="演示指南" data-act="guide">${ic('CircleHelp',19)}</button>
        <span class="avatar">${admin?'专':'工'}</span>
      </div>
      <main>${!stored?note('浏览器限制了本地保存。关闭页面将丢失本次修改。','warning'):''}
      ${!state.online?note('模拟离线中。仍可编辑、试算和保存，待发送版本已保留。'+btn('toggle-online','恢复连接','','link')):''}
      ${['settings','library'].includes(current)?returnToSource():''}${screens[current]()}</main>
    </div>`;
  if(current==='chat') {const box=$('.thread');box.scrollTop=box.scrollHeight;}
  if (top) {
    window.scrollTo(0,0);
    $('h1')?.focus({preventScroll:true});
  } else {
    const target=oldKey?document.querySelector('[data-act="'+oldKey+'"]'):oldField?document.querySelector('[data-field="'+oldField+'"]'):null;
    target?.focus({preventScroll:true});
  }
}
function go(page) {
  if ($('#dialog').open) $('#dialog').close();
  menu=false;
  if (sections[state.page] && spaces[page]) state.back=state.page;
  const inResource=p=>['settings','library'].includes(p);
  if(inResource(page)&&!inResource(state.page)){
    delete state.resourceOrigin;
    if(['build','release','ops','tools','versions'].includes(state.page)){
      const x=candidateJob();
      state.resourceOrigin={domain:d.id,page:state.page,task:x?.tab==='dag'?x.selected:null};
    }
  }
  if(!inResource(page))delete state.resourceOrigin;
  state.page=page;
  render(true);
}

const libraryState=()=>d.libraryView||(d.libraryView={id:'validity',v:'1.1.0',type:'全部类型',filter:'all',q:'',pane:'summary',scenario:0});
const componentTone={'Element':'indigo','领域包':'teal','工程模板':'slate','验证工具':'amber','交互组件':'purple'};
const slot=c=>c.task==='T05'?'T06':c.task;
function chooseComponent(s,c,v,pane='summary'){
  s.id=c.id;s.v=v||R.recommended(c);s.pane=pane;s.scenario=0;delete s.proof;
  s.compare=d.env.pins[c.id]!==s.v&&d.env.pins[c.id]||c.versions.find(a=>a.v!==s.v&&a.state==='稳定')?.v||s.v;
}
function library(){
  const s=libraryState(),all=R.list(d),count=Object.keys(R.pins(d)).length;
  const options=[['all','全部 '+all.length],['chosen','领域已选 '+count],['up','可升级 '+upgradeable(d).length],['custom','私有派生 '+d.env.custom.length]];
  return head('组件库','查看接口、比较版本，用领域样例试跑后再加入构建。',btn('lib-history','版本变更记录','History'))+
    `<div class="library-tools">${segments(options,s.filter,'lib-filter')}
      <label class="lib-search">${ic('Search',17)}<input aria-label="搜索组件" type="search" placeholder="名称、标识或来源" data-field="lib-query" value="${esc(s.q)}"></label>
      <select aria-label="组件类型" data-field="lib-type">${['全部类型',...Object.keys(componentTone)].map(t=>`<option ${s.type===t?'selected':''}>${t}</option>`).join('')}</select>
    </div>`+adoptBanner()+'<div id="catalog-body">'+catalogBody()+'</div>';
}
function catalogBody(){
  const s=libraryState(),pins=R.pins(d),up=upgradeable(d);
  const visible=R.list(d).filter(c=>[c.id,c.name,c.owner,c.source,c.summary,c.type].join(' ').toLowerCase().includes(s.q.toLowerCase().trim())&&
    (s.type==='全部类型'||s.type===c.type)&&(s.filter==='all'||s.filter==='chosen'&&pins[c.id]||s.filter==='custom'&&c.from||s.filter==='up'&&up.includes(c)));
  if(!visible.length)return '<section class="surface nothing">'+empty('Search','没有符合条件的组件',s.filter==='custom'?'可从稳定版本派生本领域的私有副本。':'试着切换类型或清除搜索关键词。')+btn('lib-reset','显示全部组件','RotateCcw')+'</section>';
  if(!visible.some(c=>c.id===s.id))chooseComponent(s,visible[0]);
  const rows=visible.map(c=>{
    const v=pins[c.id],tag=c.blocked?pill('仅浏览','warn'):up.includes(c)?pill('可升级','blue'):v?pill('已选','ok'):pill(c.from?'私有':c.type);
    return `<button data-act="pick:${c.id}" class="catalog-item" aria-pressed="${c.id===s.id}">${symbol(c.icon,componentTone[c.type])}<span class="grow"><b>${esc(c.name)}</b><small>${c.type}　·　${v?'已选 '+v:'稳定版 '+R.recommended(c)}</small></span>${tag}${ic('ChevronRight',15)}</button>`;
  }).join('');
  return `<div class="catalog-layout ${s.open?'show-detail':''}"><div class="surface results"><header><b>组件目录</b><small>${visible.length} 项</small></header>${rows}</div>
    <section class="surface inspector">${componentDetail(R.find(d,s.id),s)}</section></div>`;
}
const versionSelect=(c,key,label,v)=>select(label,key,c.versions.map(x=>[x.v,x.v+' · '+x.state]),v);
function componentDetail(c,s){
  const pin=R.pins(d)[c.id],version=R.versions(c,s.v),block=R.reason(d,c,s.v);
  const options=[['summary','概览'],['versions','版本比较'],['trial','试用'],['use','使用方']];
  const info=`<div class="profile-title">${symbol(c.icon,componentTone[c.type])}<div class="grow"><h2>${esc(c.name)}</h2><small>${esc(c.owner)} · ${c.type} / ${esc(c.id)}</small></div>
    ${!c.from?btn('derive','派生','GitFork','',!!block):pill('私有副本')}</div>
    <div class="lib-meta">${versionSelect(c,'lib-version','查看版本',s.v)}<div><small>领域已选</small><b>${pin||'未选择'}</b></div><div><small>线上版本</small><b>${live?.components?.[c.id]||'未启用'}</b></div></div>
    ${tabs(options,s.pane,'lib-tab')}`;
  const primary=block?note(esc(block),'warning'):'';
  const action=btn('lib-tab:trial','试用 '+s.v,'Play','primary',!!block);
  let body;
  if(s.pane==='summary')body=`<p>${esc(c.summary)}</p>
    <div class="spec">${line('输入',c.input)+line('输出',c.output)+line('副作用',c.effect)+line('使用边界',c.avoid)+
    line('直接依赖',c.deps.map(id=>componentBtn(id+'@'+(d.env.pins[id]||R.recommended(R.find(d,id))))).join(' ')||'无')+
    line('目标任务',slot(c)+' · SDK '+version.sdk)+line('来源',esc(c.source))}</div>
    <details><summary>查看版本清单与输入样例</summary>${codebox({component:c.id,version:s.v,source:c.source,sdk:version.sdk,requires:c.deps,task:slot(c),input:c.input,output:c.output})}
    ${list(['预置输入','样例结果'],R.evaluate(c,s.v,0,d.draft).options.map(pair=>pair.map(esc)))}</details>
    <div class="release-note"><b>${s.v} 变更</b><small>${version.note}</small></div>${actions(action,btn('lib-tab:versions','比较版本','GitCompareArrows'))}`;
  if(s.pane==='versions'){
    const previous=R.versions(c,s.compare||'1.0.0')||version;
    const diff=a=>R.evaluate(c,a,0,d.draft).options;
    const samples=diff(s.v).map(([label,result],i)=>[esc(label),esc(diff(previous.v)[i][1]),esc(result)]).filter(row=>row[1]!==row[2]);
    body=`<div class="version-picker">${versionSelect(c,'lib-compare','对照版本',previous.v)}${ic('ArrowRight',19)}<div><small>查看版本</small><b>${version.v}</b></div></div>
      ${previous.v===s.v?note(c.from?'此副本只有一个版本。上游为 '+esc(c.from)+' '+esc(c.fromVersion)+'。':'当前为同一版本。请选择另一版进行比较。'):list(['对照项',previous.v,version.v],[['状态',previous.state,version.state],['SDK',previous.sdk,version.sdk],['发布说明',previous.note,version.note],...samples])}
      <h3>版本历史</h3>${c.versions.map(a=>`<button class="ver-row" data-act="lib-view:${a.v}" aria-pressed="${a.v===s.v}"><b>${a.v}</b>${pill(a.state,a.state==='稳定'?'ok':'')}<span>${esc(a.note)}</span>${ic('ChevronRight',16)}</button>`).join('')}
      ${actions(action)}`;
  }
  if(s.pane==='trial'){
    const values=R.evaluate(c,s.v,s.scenario,d.draft).options;
    const proof=s.proof&&demo.same(s.proof.input,d.draft)?s.proof:null;
    const verb=pin===s.v?'领域已选此版本':!pin?'加入领域':s.v===R.recommended(c)?'升级到 '+s.v:'降级到 '+s.v;
    body=`<p>使用 ${esc(d.name)} 的草稿和合成样例，结果不写入业务数据。</p>${select('试用输入','lib-scenario',values.map(([name],i)=>[String(i),esc(name)]),String(s.scenario))}
      ${btn('lib-run','运行样例','Play',proof?'':'primary',!!block)}
      ${proof?`<div class="test-result"><small>样例输出　·　${proof.v}</small><h2>${esc(proof.result)}</h2>
        ${line('输入',esc(proof.example))}${pin&&pin!==s.v?line('当前 '+pin+' 的结果',esc(R.evaluate(c,pin,s.scenario,d.draft).result)):''}
        <small>${dt(proof.when)}　·　${esc(c.avoid)}</small></div>`:''}
      ${actions(btn('lib-pin',verb,'LockKeyhole',proof&&pin!==s.v?'primary':'',!!block||!proof||pin===s.v),btn('lib-tab:use','查看使用方'))}
      <small>仅锁定到下次构建。已交接的批次需要单独核对。</small>`;
  }
  if(s.pane==='use'){
    const usage=state.domains.flatMap((x,i)=>{
      const selected=R.pins(x)[c.id],current=x.live?.components?.[c.id];
      const target=i===state.index?'当前领域':btn('switch:'+i,'打开领域','','link');
      const jobs=x.jobs.filter(y=>y.resources.components[c.id]).map(y=>{
        const t=y.tasks.find(z=>z.components.includes(c.id+'@'+y.resources.components[c.id]));
        const open=i===state.index&&y===candidateJob()&&t;
        return [esc(x.name),esc(y.key)+' · '+stageOf(y),y.resources.components[c.id],open?taskBtn(t.id):t?.id||'待拆分'];
      });
      return [...(selected||current?[[esc(x.name),'下次构建 / 线上',(selected||'—')+' / '+(current||'—'),target]]:[]),...jobs];
    });
    body='<p>按组件标识查找所有版本。运行版本随部署切换，历史批次保留原引用。</p>'+(usage.length?list(['领域','位置','版本','查看'],usage):empty('Boxes','暂无使用方','试用后可加入本领域。'))+
      actions(btn('go:build','查看应用构建','Hammer'),btn('go:versions','蓝图与交接','GitBranch'));
  }
  return btn('lib-back','返回目录','ArrowLeft','link back-list')+info+primary+body;
}
function libraryInput(k,val){
  const s=libraryState(),c=R.find(d,s.id);
  if(k==='query'||k==='type'){
    s[k==='query'?'q':'type']=val;s.open=false;
    $('#catalog-body').innerHTML=catalogBody();saveState();return;
  }
  if(k==='version')chooseComponent(s,c,val,s.pane);
  if(k==='compare')s.compare=val;
  if(k==='scenario'){s.scenario=Number(val);delete s.proof;}
  render();
}
function libraryAction(act,arg){
  if(!['pick','component','derive','make-copy'].includes(act)&&!act.startsWith('lib-'))return false;
  const s=libraryState(),c=R.find(d,s.id);
  function show(id,v,pane){
    s.q='';s.type='全部类型';s.filter='all';s.open=true;
    chooseComponent(s,R.find(d,id),v,pane);go('library');
  }
  switch(act){
    case 'lib-filter':s.filter=arg;s.open=false;render();break;
    case 'lib-reset':delete d.libraryView;go('library');break;
    case 'lib-back':s.open=false;go('library');break;
    case 'pick':chooseComponent(s,R.find(d,arg));s.open=true;render();if(window.innerWidth<=740||$('.inspector').getBoundingClientRect().top<60)$('.inspector')?.scrollIntoView({block:'start'});break;
    case 'component':show(...arg.split('@'));break;
    case 'lib-tab':s.pane=arg;s.open=true;render();break;
    case 'lib-view':chooseComponent(s,c,arg,'versions');render();break;
    case 'lib-run':s.proof=R.trial(d,s.id,s.v,s.scenario);render();$('.test-result')?.scrollIntoView({block:'nearest'});break;
    case 'lib-pin':
      modal('确认版本选择',line('领域',esc(d.name))+line(esc(c.name),(d.env.pins[c.id]||'未引用')+' → '+s.v)+line('下次构建任务',slot(c))+
        line('依赖',c.deps.map(id=>esc(R.find(d,id).name)+' '+(d.env.pins[id]||R.recommended(R.find(d,id)))).join('、')||'无')+
        note('保留当前运行版与已生成的计划。需要交接并通过测试和部署，才会改变线上版本。')+
        actions(btn('lib-confirm','确认锁定','Check','primary'),btn('close','取消')));break;
    case 'lib-confirm':
      if(!R.pin(d,s.id,s.v,s.proof)){refresh('试用结果已失效，请重新试用');break;}
      s.filter='all';s.pane='use';finish('library','已锁定到下次构建，可在版本变更记录中撤销');break;
    case 'lib-history':{
      const rows=d.env.changes.map((item,i)=>`<details ${!i?'open':''}><summary>${esc(R.find(d,item.id).name)}　${item.before[item.id]||'未选'} → ${item.v}</summary>${line('锁定时间',dt(item.when))+line('样例输入',esc(item.proof.example))+line('结果',esc(item.proof.result))}${i?'':btn('lib-undo','撤销最近一次选择','RotateCcw')}</details>`).join('');
      modal('领域组件变更 · '+esc(d.name),(rows||empty('History','暂无待撤销的变更','从稳定版本试用并锁定后查看记录。'))+
        (d.env.undone||[]).map(t=>line('已撤销',esc(R.find(d,t.id).name)+' '+t.v)).join('')+actions(btn('close','返回')));break;
    }
    case 'lib-undo':confirmStep('撤销组件选择','恢复上一次选择及其依赖。既有批次和线上版本保持不变。','lib-restore','确认撤销');break;
    case 'lib-restore':refresh(R.undo(d)?'已恢复先前选择':'当前选择发生变化，无法撤销');break;
    case 'derive':modal('派生领域私有副本',line('上游',esc(c.name)+' '+s.v)+field('新组件名称','fork-name',d.name+' · '+c.name,false,40)+
      note('仅复制接口和合成样例，不复制领域数据、凭据、运行记录或测试结论。副本需要单独试用。')+actions(btn('make-copy','创建私有副本','GitFork','primary'),btn('close','取消')));break;
    case 'make-copy':{
      const result=R.derive(d,c,s.v,value('fork-name'));
      if(result)show(result.id,s.v);else notify('请使用不重复的名称，并确认上游可用');
      break;
    }
    default:return false;
  }
  return true;
}

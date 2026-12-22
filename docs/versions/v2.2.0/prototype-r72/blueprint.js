'use strict';
function makeKnowledge({archive:A,outcome,fmt}){
  function nodes(d,v){
    const r=v.r,price=r.pricing!==false,all=[];
    function add(id,type,title,folder,refs,data){
      all.push({path:'blueprint/'+(folder?folder+'/'+id:'domain')+'.yaml',id,type,title,refs,data});
    }
    add('D0','Domain',d.name||d.id,'',['E0','L1'],{
      project:d.id,goal:d.goal||'金额审批',root:'W1',consumers:['员工申请端','主管端','管理后台'],
      scope:price?['金额审批','普通报价']:['金额审批'],excluded:price?['批量优惠缺少有效费率']:['商品报价未选'],
      rationale:'金额判断与写入分开，审批和报价可独立复验。跨端身份规则只有一个定义。'
    });
    add('A1','Concept','申请金额','concepts',[],{unit:'本项目约定的整数金额单位',min:1,max:999999999,invalid:'拒绝'});
    function source(id,title,meaning){
      add(id,'Source',title,'sources',[],{statement:meaning,locator:'sample://'+d.id+'/'+id,
        evidence:'合成条款 · 仅供本次样例',external:'UNKNOWN',invalid:'冲突、缺失或过期均待补证'});
    }
    source('S3',r.policy,'按有效策略'+(r.op==='gt'?'超过阈值才':'达到或超过阈值即')+'交主管。本人不得审批本人提交的申请。');
    add('K1','Claim','有效金额规则由制度和策略共同决定','knowledge',['S3','A1'],{scope:'员工申请',unknown:'待补证'});
    add('P1','Policy','当前审批阈值','policies',['S3','A1'],{limit:+r.limit,mutable:true,invalid:'待补证'});
    add('R17','Rule','金额审批判断','rules',['K1','P1','S3'],{field:'amount',op:r.op,parameter:'P1.limit',yes:'待主管审批',no:'免主管审批'});
    add('W1','Workflow','提交申请与补证','workflows',['W4','E1',...(price?['E2']:[])],
      {start:'申请人提交',missing:'退回申请人 → 补证后再检查',exit:['免审','主管处理完毕','取消']});
    add('W4','Workflow','主管待办与确认','workflows',['R17','G1'],{actor:'主管',effect:'写入一次审批事件',unknown:'先查原回执，不盲目重写'});
    add('E0','Element','申请业务根','elements',['E1','G1','W1','SAP0',...(price?['E2']:[])],{owner:'业务负责人',intent:'协调提交、待办和回读'});
    add('E1','Element','金额决策','elements',['R17','SAP1'],{owner:'制度负责人',intent:'给出决定，不写入业务状态'});
    add('G1','GlobalElement','跨端身份与幂等约束','elements',['S3','SAPG'],{owner:'内控负责人',invariants:['不得自批','同一申请至多一个批准事件','缺角色不写入']});
    add('L1','Relation','约束、执行与验证','relationships',['R17','W4','C8','G1'],{links:['R17 约束 W4','C8 核对 R17','G1 约束两个端']});
    add('C8','Scenario','金额正好等于阈值','scenarios',['R17'],{input:'amount = P1.limit',expected:outcome(r,r.limit)});
    add('C9','Scenario','无效来源或阈值','scenarios',['P1','S3'],{input:['缺少','冲突','过期'],expected:'待补证'});
    add('C10','Scenario','同一身份及结果未知','scenarios',['G1'],{self:'拒绝，零事件',missingRole:'拒绝',unknown:'查询回执，最多一次写入'});
    function sap(id,el,cq,refs,expected){
      add(id,'SAP',cq,'assurance',[el,...refs],{element:el,oracle:'业务样例与适用来源',expected,
        missing:'待补证或停止写入',stale:'重审来源及引用者',qualification:'CANDIDATE',independent:'NOT_RUN'});
    }
    sap('SAP0','E0','两个端是否对同一申请给出一致结果？',['W1','W4','C8','C10'],'结果一致且只写一次');
    sap('SAP1','E1','等额时谁处理？',['S3','C8','C9'],['低于免审，零值拒绝','等额见 C8','高于送审','失效见 C9']);
    sap('SAPG','G1','缺角色、自批或重试会额外写入吗？',['S3','C10'],'不得产生额外事件');
    if(price){
      source('S5',r.catalog,'普通件数按有效价表计价，不默认给予批量优惠。');
      add('Q2','Policy','普通单价','policies',['S5'],{unitPrice:+r.price,qty:'1..9999'});
      add('C12','Scenario','普通报价与例外','scenarios',['Q2'],{normal:'三件按价表计算',negative:'拒绝',bulk:'优惠未就绪',invalid:'待补证'});
      add('E2','Element','普通报价','elements',['Q2','SAP2'],{owner:'定价负责人',intent:'只读有效价目'});
      sap('SAP2','E2','没有费率能否默认普通价？',['S5','C12'],'不能，返回优惠未就绪');
    }
    return all;
  }
  function closure(rows,root,reverse=false){
    const seen=new Set(),queue=[root];
    while(queue.length){
      const id=queue.shift();if(seen.has(id))continue;seen.add(id);
      if(reverse)queue.push(...rows.filter(n=>n.refs.includes(id)).map(n=>n.id));
      else queue.push(...(rows.find(n=>n.id===id)?.refs||[]));
    }
    return [...seen];
  }
  function validate(rows){
    const errors=[],reach=closure(rows,'D0');
    for(const n of rows){
      if(rows.filter(x=>x.id===n.id||x.path===n.path).length!==1)errors.push(n.id+' 重复定义');
      if(!reach.includes(n.id))errors.push(n.id+' 不在选区闭包内');
      for(const ref of n.refs)if(!rows.some(x=>x.id===ref))errors.push(n.id+' → '+ref+' 悬空引用');
      if(n.type==='Source'&&!n.title.trim())errors.push(n.id+' 缺少来源');
      if(n.type.endsWith('Element')&&!rows.some(x=>x.type==='SAP'&&n.refs.includes(x.id)&&x.data.element===n.id))errors.push(n.id+' 缺少 SAP');
    }
    if(!rows.some(x=>x.id==='D0'))errors.push('缺少领域根');
    return errors;
  }
  function project(domain,rows){
    const ref=id=>({'@id':'urn:tally:'+domain+':'+id});
    return {'@context':{'@vocab':'urn:tally:review:'},'@graph':rows.map(n=>({...ref(n.id),'@type':n.type,title:n.title,
      refs:n.refs.map(ref),data:n.data})).sort((a,b)=>a['@id']<b['@id']?-1:1)};
  }
  function bundle(d,v){
    const items=nodes(d,v),errors=validate(items),files={};
    for(const {path,...record} of items)files[path]=A.json(record);
    const ids=A.index(files),sourceTree=A.tree(ids),graph=project(d.id,items);
    const manifest={format:'Tally BP/0.2',domain:d.id,version:fmt(v.n),revision:d.id+'-R'+v.n,sourceTree,
      root:'D0',scope:items[0].data.scope,excluded:items[0].data.excluded,
      selection:'D0 的完整引用闭包',selected:closure(items,'D0'),graphBlob:A.blob(A.json(graph)),
      qualification:'CANDIDATE',sourceQualification:'UNKNOWN',review:'NOT_RUN',errors,files:ids};
    const exchange={'exchange/manifest.json':A.json(manifest),'exchange/blueprint.jsonld':A.json(graph)};
    return {items,errors,manifest,graph,files,exchange};
  }
  function changes(now,prev){
    const all=new Set([...now.items,...(prev?.items||[])].map(x=>x.id));
    const get=(b,id)=>b?.items.find(x=>x.id===id);
    return [...all].map(id=>{
      const before=get(prev,id),after=get(now,id);
      return {id,before,after,kind:!before?'新增':!after?'删除':JSON.stringify(before)!==JSON.stringify(after)?'修改':'保持',
        impact:closure(after?now.items:prev.items,id,true).filter(x=>x!==id)};
    });
  }
  const graph=(d,v)=>project(d.id,nodes(d,v));
  return {nodes,closure,validate,bundle,changes,graph};
}
if(typeof module!=='undefined'&&module.exports)module.exports=makeKnowledge;

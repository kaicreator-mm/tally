const groups=['LLM 网关','Agent CLI','CI','GitHub','SDK 项目','系统'];
const tr=(a,b)=>s.config.system[3]==='English'?b:a;
let password='demo',auth=0;
function settings(){
 const c=s.config,x=c.system,multi=tab<2,kind=tab===0?'models':'agents',enable=['启用','停用'];
 let fields='';
 if(multi){
 const opts=c[kind];
 fields=bar(strong(tab?'本地 CLI 执行器':'模型路由'),btn('config:new',tab?'添加 Agent':'添加 LLM','Plus'))+
 table(tab?['名称','命令','模型','状态','操作']:['名称','网关类型','路由','状态','操作'],opts.map((r,n)=>[esc(r[0]),esc(r[1]),esc(r[2]),tag(r[3]),link('config:'+n,'编辑')]))+
 (tab?select('limit',[1,2,3,4,5,6],c.limit,'最大并发任务数')+main('limit','保存并发设置','Check'):note('网关统一转发模型请求。演练只保存连接信息与模型别名，不收集密钥。'))
 }
 if(tab===2)fields=kv('CI','Woodpecker')+field('server','服务地址',c.ci[1])+field('pipeline','流水线文件',c.ci[2])+select('enabled',enable,c.ci[3],'状态')+note('实现任务运行单元测试。集成、系统测试和冒烟任务使用同一构建服务。')+row(btn('testCI','检查配置'),main('saveSettings','保存 CI','Check'));
 if(tab===3)fields=bar(strong(p.name),tag(p.git[4]))+field('repo','GitHub 仓库',p.git[0])+field('branch','集成分支',p.git[1])+field('git','本地 git 命令',p.git[2])+field('gh','本地 gh 命令',p.git[3])+
 row(main('saveSettings','保存仓库','Check'),p.git[4]==='已认证'?btn('unlink','解除演练认证'):btn('auth','GitHub 设备认证','GitBranch'),btn('cli','本地客户端','SquareTerminal'))+note('此页仅模拟认证和本地命令。保存后再发起认证。');
 if(tab===4)fields=kv('依赖项目','Domain Harness SDK')+kv('使用方式','SDK 以独立项目管理，支持相同的五个工程环节。')+kv('当前项目锁定',p.locks[3])+row(main('project:SDK','进入 SDK 项目'),btn('library:3','更换依赖'));
 if(tab===5)fields=field('user','显示名称',x[0])+field('account','登录名',x[1])+select('bg',['浅灰','雾蓝','暖白'],x[2],'背景')+select('lang',['简体中文','English'],x[3],'导航语言')+row(btn('password','更改演练密码'),main('saveSettings','保存系统设置','Check'));
 return head(tr('设置','Settings'))+box('<div class="tabs">'+groups.map((x,n)=>btn('tab:'+n,x,'',tab===n?'sel':'')).join('')+'</div><div class="setting">'+fields+'</div>','flat')
}
function configPage(){
 const c=s.config,old=(tab?c.agents:c.models)[index]||['','',tab?c.models[0][0]:'','启用','https://gateway.example.test'];
 return head((index<0?'新增':'编辑')+(tab?' Agent':' LLM'))+box(field('alias','名称',old[0])+
 (tab?field('bin','CLI 可执行文件',old[1])+select('model',c.models.map(o=>o[0]),old[2],'调用模型'):
 select('provider',['LiteLLM','OpenAI 兼容网关','本地网关'],old[1],'网关类型')+field('address','网关地址',old[4]||'https://gateway.example.test')+field('model','模型路由名',old[2]))+
 select('enabled',['启用','停用'],old[3],'状态')+row(btn('settings','取消'),main('saveConfig','保存配置','Check')),'form')
}
function login(){
 return `<div class="login">${box('<div class="brand"><i></i>Tally</div><h1>登录工作空间</h1>'+sm('v2.2.0 · 离线交互演练')+field('login','用户名',s.config.system[1])+field('pass','演练密码','','password')+row(main('login','登录'),btn('demo','体验演示项目'))+note('初始密码 demo。请勿输入真实凭据。'),'form')}</div>`
}
function account(){
 return head(tr('我的','My account'))+box(kv('用户',s.config.system[0])+kv('账号',s.config.system[1])+row(btn('tab:5','个人设置','Settings'),btn('history','全部会话','History'),btn('logout','退出登录','LogOut'))+'<h3>待我处理</h3>'+
 (s.projects.flatMap(a=>a.versions).map(o=>{const g=o.graphs[current(o)],t=g&&!g.skip&&held(g);return t?row(link('openTask:'+o.id+':'+g.i+':'+t.id,o.version+' · '+t.name),tag(t.status)):''}).join('')||sm('当前没有待确认或受阻任务。'))+
 '<h3>最近会话</h3>'+s.projects.flatMap(a=>a.versions).flatMap(o=>o.dialogs.map(d=>row(link('openchat:'+o.id+':'+d.id,o.version+' · '+d.title),sm(d.at)))).slice(0,12).join('')+'<hr>'+link('reset','重置全部演示数据','RotateCcw'))
}
function passwordPage(){return head('更改演练密码')+box(note('密码仅在本次页面会话有效，刷新后恢复 demo。')+field('old','原演练密码','','password')+field('pass','新演练密码','','password')+field('again','确认新演练密码','','password')+main('changePass','确认修改','Check'),'form')}
function authorization(){
 return head('GitHub 设备认证',tag('本地演练'))+box(kv('项目仓库',p.git[0])+kv('调用方式',p.git[3]+' auth login --web')+
 (auth===0?note('生成一次演练设备码，不访问 GitHub。')+main('device','获取设备码'):auth===1?kv('模拟设备码','DEMO-TLY2')+main('allow','模拟在 GitHub 上授权'):note('授权已返回。等待 gh auth status 回读账号与仓库。')+main('verifyAuth','核对并完成认证'))+btn('settings','取消'),'form')
}
function clients(){
 return head('本地客户端演练')+box(select('command',['git status','git log','gh auth status','gh repo view','gh pr list'],undefined,'命令')+main('execute','模拟执行','SquareTerminal')+'<pre id="console">只允许选择预置样例，不访问本机。</pre>','form')
}
function library(){
 return head('组件库',sm(p.name))+box(table(['组件','项目锁定','能力','来源'],libs.map(([t,v,d,path],k)=>[link('library:'+k,t),esc(p.locks[k]),esc(d),esc(path)])),'flat')
}
function component(){
 const [t,v,d,path]=libs[index];return head(t,link('lib','返回组件库'))+box(kv('使用项目',p.name)+kv('来源',path)+kv('当前锁定',p.locks[index])+table(['可用版本','变更说明','操作'],[v,index===3?'0.11.10':'1.0'].map((n,j)=>[n,j?'历史兼容接口':d,n===p.locks[index]?tag('使用中'):btn('pin:'+n,'锁定')]))+note('只影响后续领取的任务。已执行尝试保留当时的依赖记录。'))
}
function admin(a,v){
 const c=s.config,k=tab?'agents':'models';
 if(a==='tab'){tab=+v;return go('settings')}
 if(a==='config'){index=v==='new'?-1:+v;return go('config')}
 if(a==='saveConfig'){
 const rows=c[k],newRow=[read('alias'),read(tab?'bin':'provider'),read('model'),read('enabled')];
 if(!tab)newRow.push(read('address'));
 if(newRow.some(x=>!x)||rows.some((x,j)=>j!==index&&x[0]===newRow[0]))throw Error('请使用唯一名称并补齐所有字段');
 if(tab&&newRow[0]==='Woodpecker')throw Error('此名称已由 CI 使用');
 if(index<0)rows.push(newRow);
 else{
 const prev=rows[index][0];
 if(tab&&prev!==newRow[0])throw Error('为保留任务引用，已有 Agent 的名称固定。可以复制配置新增。');
 if(!tab)for(const r of c.agents)if(r[2]===prev)r[2]=newRow[0];
 rows[index]=newRow
 }
 return go('settings')
 }
 if(a==='limit'){c.limit=read('limit');persist();return msg('并发上限已保存')}
 if(a==='saveSettings'||a==='testCI'){
 const keys={2:['server','pipeline','enabled'],3:['repo','branch','git','gh'],5:['user','account','bg','lang']}[tab],values=keys.map(read);
 if(values.some(v=>!v))throw Error('请补齐设置');
 if(tab===2){
 if(!/^https?:\/\//.test(values[0])||!/.ya?ml$/.test(values[1]))throw Error('请检查地址与 YAML 文件名');
 if(a==='testCI')return msg('地址与文件格式有效，未连接外部服务');
 c.ci=['Woodpecker',...values]
 }
 if(tab===3){if(!/^[\w.-]+\/[\w.-]+$/.test(values[0]))throw Error('仓库格式为 owner/repo');p.git=[...values,values.join()===p.git.slice(0,4).join()?p.git[4]:'未认证']}
 if(tab===5)c.system=values;
 render();return msg('设置已保存')
 }
 if(a==='auth'){auth=0;return go('auth')}
 if(a==='device'||a==='allow'){auth++;return render()}
 if(a==='verifyAuth'||a==='unlink'){p.git[4]=a==='unlink'?'未认证':'已认证';return go('settings')}
 if(a==='execute'){
 const [repo,branch,git,gh,status]=p.git,q=read('command');
 const result={'git status':'On branch '+branch+'\nworking tree clean','git log':w.graphs.filter(Boolean).flatMap(g=>g.nodes.filter(t=>t.sha).map(t=>t.sha+' '+t.name)).join('\n')||'暂无提交','gh auth status':status,'gh repo view':repo,'gh pr list':'暂无演练 PR'};
 $('#console').textContent='$ '+q.replace(/^\w+/,q.startsWith('gh')?gh:git)+'\n'+(q.startsWith('gh')&&status!=='已认证'?'请先完成设备认证':result[q]);return
 }
 if(a==='changePass'){
 if(read('old')!==password||!read('pass')||read('pass')!==read('again'))throw Error('原密码有误或两次新密码不一致');
 password=read('pass');return go('me')
 }
 if(a==='library'){index=+v;return go('component')}
 if(a==='pin'){p.locks[index]=v;return render()}
}

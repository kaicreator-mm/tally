const el=(tag,text,cls)=>{
  const n=document.createElement(tag)
  if(text!=null)n.textContent=text
  if(cls)n.className=cls
  return n
}
export function control(label,fn){
  const b=el('button',label);b.type='button';b.onclick=fn
  return b
}
export function renderers(){
  const entries=new Map()
  return {register(kind,name,fn){
    if(!['node','port','edge','group'].includes(kind)||typeof fn!=='function'||entries.has(kind+':'+name))throw Error('RENDERER')
    entries.set(kind+':'+name,fn);return this
  },get:(kind,name)=>entries.get(kind+':'+name)}
}
export function layeredLayout(layers,{width=210,height=100,gap=68,direction='right'}={}){
  const points=new Map(),vertical=direction==='down'
  const breadth=Math.max(1,...layers.map(l=>l.length))
  layers.forEach((layer,i)=>layer.forEach((id,j)=>{
    const offset=(breadth-layer.length)/2+j
    points.set(id,{x:24+(vertical?offset:i)*(width+gap),y:24+(vertical?i:offset)*(height+gap),width,height})
  }))
  return points
}
const styles=`
:host{display:block;font:14px/1.5 system-ui,sans-serif;color:#193444;--teal:var(--de-accent,#006c65);--line:#dae4e8}
*{box-sizing:border-box}section{border:1px solid var(--line);border-radius:14px;overflow:hidden;background:white}
header,nav,footer{display:flex;align-items:center;flex-wrap:wrap;gap:8px;padding:12px 16px}
header{background:#122f3b;color:white}header strong{margin-right:auto}header small{color:#b5e4d9}
button,input{font:inherit;color:inherit;background:white;cursor:pointer;border:1px solid var(--line);padding:7px 11px;border-radius:8px}
input{max-width:100%;width:150px;cursor:text}button:hover,button[aria-pressed=true]{border-color:var(--teal);background:#e8f7f4}
button:focus-visible,input:focus-visible{outline:3px solid #2685d0}button:disabled{cursor:default;opacity:.55}
main{overflow:auto;background:radial-gradient(#dce5ea .8px,transparent 1px) 0 0/16px 16px,#f5f8fa;max-height:var(--de-height,520px)}
.canvas{position:relative;transform-origin:0 0}.canvas button{position:absolute;box-shadow:0 3px 6px #0f30440c}
.item{display:flex;text-align:left;flex-direction:column;align-items:flex-start;justify-content:center;width:100%;min-width:0;gap:4px;padding:10px 14px}
.item>*{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;max-width:100%}.item small{color:var(--teal)}
.item span{color:#556b79;font-size:12px}.item[aria-pressed=true]{box-shadow:inset 3px 0 var(--teal)}
.list{padding:10px;display:grid;gap:6px}.notice{padding:10px 16px;background:#fff4dc;color:#75410c}
svg{position:absolute;pointer-events:none}footer{font-size:13px;overflow-wrap:anywhere}header strong{overflow-wrap:anywhere}
`
function svg(tag,attrs){
  const n=document.createElementNS('http://www.w3.org/2000/svg',tag)
  for(const [k,v] of Object.entries(attrs))n.setAttribute(k,v)
  return n
}
const sameRef=(a,b)=>a&&b&&['host','scope','graphId','revision'].every(k=>a[k]===b[k])
const key=x=>typeof x==='string'&&x.trim()&&x.length<=256
const validRef=x=>x&&Object.keys(x).length===4&&['host','scope','graphId','revision'].every(k=>key(x[k]))
export function locator(m,nodeId){
  const ref=m.graph.ref
  const s=m.locators===undefined?{ref,nodeId,projection:'source'}:m.locators?.get(nodeId)
  if(!s||!validRef(s.ref)||!sameRef(s.ref,ref)||s.nodeId!==nodeId||!key(nodeId))return null
  const extra=new Map([['source',[]],['expanded',['sourceRef','baseId','cellId']],
    ['run',['runId','attemptId']],['diff',['reviewId','side']]]).get(s.projection)
  if(!extra||!extra.every(k=>k==='sourceRef'?validRef(s[k])&&s[k].host===ref.host&&s[k].scope===ref.scope:key(s[k])))return null
  if(s.projection==='diff'&&!['before','after'].includes(s.side))return null
  if('portId' in s&&(!key(s.portId)||!m.graph.nodes.find(n=>n.id===nodeId)?.ports.some(p=>p.id===s.portId)))return null
  return Object.keys(s).every(k=>['nodeId','ref','projection','portId',...extra].includes(k))?s:null
}
export function nodeStatus(m,s){
  if(!s)return
  const row=m.status?.get(s.nodeId)
  if(!row||!sameRef(row.ref,s.ref)||row.nodeId!==s.nodeId)return
  if(s.projection==='run'&&(s.attemptId!==row.attemptId||s.runId!==row.runId))return
  return row
}
export function mountGraph(host,initial,events={}){
  const root=host.shadowRoot??host.attachShadow({mode:'open'})
  const shell=el('section'),head=el('header'),nav=el('nav'),main=el('main'),foot=el('footer')
  const search=el('input'),note=el('div'),media=matchMedia('(max-width: 600px)')
  search.type='search';search.placeholder='查找节点';search.setAttribute('aria-label','查找节点')
  note.setAttribute('role','status');main.tabIndex=0
  root.replaceChildren(el('style',styles),shell)
  shell.append(head,nav,note,main,foot)
  let generation=0,m,selected,buttons=new Map(),mode,scale=1,destroyed=false,invalid=null,canvasWidth=1
  const change=()=>events.viewportChanged?.({mode,scale,query:search.value,left:main.scrollLeft,top:main.scrollTop})
  const zoom=amount=>{scale=Math.max(.25,Math.min(2,amount));paint();change()}
  const fitView=()=>zoom((main.clientWidth||1)/canvasWidth)
  function focus(id){const b=buttons.get(id);b?.focus();b?.scrollIntoView({block:'nearest',inline:'nearest'});return !!b}
  function paint(){
    if(destroyed)return
    const token=++generation
    const {nodes,edges,ref}=m.graph
    const names=new Map(nodes.map(n=>[n.id,n]))
    const incoming=new Map(nodes.map(n=>[n.id,[]]))
    for(const e of edges)if(e.kind!=='reference')incoming.get(e.to.node)?.push(e.from.node)
    const q=search.value.toLowerCase(),rows=nodes.filter(n=>(n.label+' '+n.id).toLowerCase().includes(q))
    const flat=m.layers?.flat()??[]
    const diagnostics=[...(m.diagnostics??[])]
    const limited=nodes.length>1000||edges.length>4000||[...incoming.values()].some(v=>v.length>128)
    if(limited)diagnostics.push('超出画布容量，已切换列表')
    if(m.complete!==true)diagnostics.push('仅显示部分数据，请查看完整来源')
    if(flat.length!==nodes.length||new Set(flat).size!==nodes.length||flat.some(k=>!names.has(k)))diagnostics.push('缺少完整布局')
    const fallback=!!diagnostics.length||!!q
    const list=fallback||(mode??(media.matches?'list':'graph'))==='list'
    if(selected&&!rows.some(n=>n.id===selected))diagnostics.push('选中项已隐藏，请清除筛选')
    note.className=diagnostics.length?'notice':''
    note.textContent=diagnostics.join(' · ')
    head.replaceChildren(el('strong',m.title??'任务依赖'),el('small',(m.mode??'查看')+' · '+ref.revision+' · '+rows.length+' / '+nodes.length))
    const view=(name,value)=>{
      const b=control(name,()=>{mode=value;paint();change()})
      b.setAttribute('aria-pressed',String(list===(value==='list')))
      b.disabled=value==='graph'&&fallback
      return b
    }
    const active=root.activeElement===search,start=search.selectionStart
    nav.replaceChildren(search,view('依赖图','graph'),view('列表','list'))
    if(active){search.focus();search.setSelectionRange(start,start)}
    if(!list)nav.append(control('−',()=>zoom(scale-.15)),control('+',()=>zoom(scale+.15)),control('适应宽度',fitView))
    const pane=el('div',null,list?'list':'canvas')
    const points=list?null:(events.layout??layeredLayout)(m.layers,m.layout)
    if(points){
      canvasWidth=Math.max(1,...[...points.values()].map(p=>p.x+p.width+24))
      const h=Math.max(1,...[...points.values()].map(p=>p.y+p.height+24))
      Object.assign(pane.style,{width:canvasWidth+'px',height:h+'px',zoom:String(scale)})
      const lines=svg('svg',{width:canvasWidth,height:h,'aria-hidden':'true'})
      pane.append(lines)
      for(const e of edges){
        const a=points.get(e.from.node),b=points.get(e.to.node)
        if(!a||!b)continue
        const v=m.layout?.direction==='down'
        const x=a.x+a.width*(v?.5:1),y=a.y+a.height*(v?1:.5),X=b.x+b.width*(v?.5:0),Y=b.y+b.height*(v?0:.5)
        const d=v?'M'+x+' '+y+' V'+(y+Y)/2+' H'+X+' V'+Y+' m-4 -6 l4 6 4 -6':
          'M'+x+' '+y+' H'+(x+X)/2+' V'+Y+' H'+X+' m-6 -4 l6 4 -6 4'
        const path=svg('path',{d,stroke:e.kind==='data'?'#097e75':'#8195a1',fill:'none','stroke-width':1.6,
          'stroke-dasharray':e.kind==='reference'?'4 4':'none'})
        events.registry?.get('edge',e.kind)?.(path,e)
        lines.append(path)
      }
    }
    buttons=new Map()
    for(const n of rows){
      const loc=locator(m,n.id)
      const b=control('',()=>{if(loc&&!destroyed&&token===generation)events.select?.(structuredClone(loc))})
      b.disabled=!loc
      const status=nodeStatus(m,loc),deps=incoming.get(n.id)
      b.className='item';b.setAttribute('aria-pressed',String(selected===n.id))
      b.append(el('small',n.id+' · '+(status?.status??'未运行')),el('strong',n.label),
        el('span',deps.length?'前置 '+deps.join('、'):m.complete===true?'无前置':'前置未知'))
      b.title=[n.label,...(status?.reasons??[]),...deps].join(' · ')
      events.registry?.get('node',m.nodeKind?.get(n.id)??'default')?.(b,n,status)
      for(const p of n.ports)events.registry?.get('port',p.typeRef)?.(b,p,n)
      const point=points?.get(n.id)
      if(point)Object.assign(b.style,{left:point.x+'px',top:point.y+'px',width:point.width+'px',height:point.height+'px'})
      buttons.set(n.id,b);pane.append(b)
    }
    for(const group of m.groups??[])events.registry?.get('group',group.kind)?.(pane,group,points)
    if(!rows.length)pane.append(el('p',q?'没有匹配的节点':'暂无节点'))
    main.replaceChildren(pane)
    foot.textContent=selected?selected+' · '+names.get(selected).label:'选择节点查看详情'
  }
  function update(next){
    if(destroyed)return
    const had=Array.from(buttons).find(([,b])=>root.activeElement===b)?.[0]
    m=next
    const s=m.selection
    const allowed=s&&locator(m,s.nodeId)
    const valid=allowed&&sameRef(s.ref,m.graph.ref)&&m.graph.nodes.some(n=>n.id===s.nodeId)&&
      Object.keys({...s,...allowed}).every(k=>k==='ref'||k==='sourceRef'?sameRef(s[k],allowed[k]):s[k]===allowed[k])
    selected=valid?s.nodeId:null
    const bad=s&&!valid?JSON.stringify(s):null
    const notify=bad&&invalid!==bad
    invalid=bad
    paint()
    if(had)buttons.get(had)?.focus({preventScroll:true})
    if(notify)events.selectionInvalidated?.(s)
  }
  main.onkeydown=e=>{
    if(e.key==='Escape'){events.back?.();return}
    if(!['ArrowUp','ArrowDown','ArrowRight','ArrowLeft'].includes(e.key))return
    e.preventDefault()
    const keys=[...buttons.keys()],i=[...buttons.values()].indexOf(root.activeElement)
    focus(keys[Math.max(0,Math.min(keys.length-1,i+(['ArrowRight','ArrowDown'].includes(e.key)?1:-1)))])
  }
  search.oninput=()=>{paint();change()}
  if(initial.viewState){
    mode=initial.viewState.mode;scale=initial.viewState.scale??1;search.value=initial.viewState.query??''
  }
  update(initial)
  main.scrollTo(initial.viewState?.left??0,initial.viewState?.top??0)
  main.onscroll=change
  media.addEventListener('change',paint)
  return {update,focus,fitView,destroy(){
    destroyed=true;media.removeEventListener('change',paint);buttons.clear();main.onscroll=null;root.replaceChildren()
  }}
}

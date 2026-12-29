import {chatPage,dagPage,listPage} from './index.mjs'

const css=`
:host{display:block;color:var(--de-ink,#172e35);font:14px/1.55 system-ui,sans-serif;--accent:var(--de-accent,#086b60);--line:#dce5e6}
*{box-sizing:border-box}
section{background:white;border:1px solid var(--line);border-radius:16px;overflow:hidden}
header,footer,form,.bar{display:flex;align-items:center;gap:10px;flex-wrap:wrap;padding:16px 20px}
header{border-bottom:1px solid var(--line)}
h2{font-size:17px;margin:0 auto 0 0} small,output{color:#536873}
button,input,textarea{font:inherit;color:inherit;padding:8px 12px;border:1px solid var(--line);border-radius:9px;background:white}
button{cursor:pointer}button:hover:not(:disabled),button[aria-pressed=true]{background:#eaf6f3;border-color:var(--accent)}
button:disabled{opacity:.45;cursor:default}
button.primary{background:var(--accent);color:white}button.primary:hover:not(:disabled){background:#084e49}
:focus-visible{outline:3px solid #3597da;outline-offset:1px}
input{max-width:100%;width:200px}textarea{flex:1;resize:vertical;min-width:120px}
form,footer{border-top:1px solid var(--line)}footer output{margin-right:auto}
main{overflow:auto;max-height:var(--de-height,460px)}
article{margin:18px 20px;max-width:80%;width:fit-content}article.user{margin-left:auto;text-align:right}
p{white-space:pre-wrap;overflow-wrap:anywhere;margin:4px 0;padding:11px 15px;border-radius:12px;background:#f2f6f7;text-align:left}
.user p{background:#dcf4ed}.system p{background:#fef6e3}
.empty{padding:28px;text-align:center;color:#607580}
table{border-collapse:collapse;width:100%;white-space:nowrap}
th,td{padding:12px 18px;text-align:left;border-bottom:1px solid var(--line)}
th{background:#f6f8fa;position:sticky;top:0}th button{padding:0;border:none;background:none}
tr:last-child td{border:0}tbody tr:hover{background:#f5fbf9}
.graph{position:relative;background:radial-gradient(#dae6e6 .9px,transparent 1px) 0 0/16px 16px}
svg{position:absolute;inset:0;pointer-events:none}
.task{position:absolute;width:150px;height:78px;text-align:left;box-shadow:0 2px 5px #153e4310}
.task span,.task small{display:block;overflow:hidden;white-space:nowrap;text-overflow:ellipsis}
.task small{font-size:12px}.task span{font-weight:600}
.task.done{border-left:4px solid #0e8977}.task.failed{border-left:4px solid #cc4b43}
.task.running{border-left:4px solid #4d72dc}.task.ready{border-left:4px solid #db9128}
.detail{padding:14px 20px;border-top:1px solid var(--line);overflow-wrap:anywhere}
`
function el(tag,text,cls){
  const n=document.createElement(tag)
  if(text!==undefined)n.textContent=text
  if(cls)n.className=cls
  return n
}
function button(label,action){
  const n=el('button',label)
  n.type='button'
  n.onclick=action
  return n
}
function frame(host,title){
  const root=host.shadowRoot??host.attachShadow({mode:'open'})
  const section=el('section'),head=el('header'),body=el('main'),foot=el('footer')
  head.append(el('h2',title));section.append(head,body,foot)
  root.replaceChildren(el('style',css),section)
  return {head,body,foot,destroy:()=>section.remove()}
}
function filter(head,placeholder,update){
  const field=el('input')
  field.type='search';field.placeholder=placeholder;field.setAttribute('aria-label',placeholder)
  field.oninput=()=>update(field.value)
  head.append(field)
  return field
}
const empty=label=>el('div',label,'empty')
export function mountChat(host,{title='对话',messages=[],onSend,refresh}={}){
  let history=chatPage({messages}).visible,busy=false,closed=false,controller,pending
  const {head,body,foot,destroy}=frame(host,title)
  const names={user:'我',assistant:'助手',system:'系统'}
  body.setAttribute('role','log')
  const field=filter(head,'搜索对话',()=>paint(false))
  function paint(bottom=true){
    const {visible}=chatPage({messages:history,query:field.value})
    body.replaceChildren()
    for(const m of visible){
      const node=el('article',undefined,m.role)
      node.append(el('small',names[m.role]),el('p',m.text))
      body.append(node)
    }
    if(!visible.length)body.append(empty(history.length?'没有匹配的消息':'开始一段对话'))
    if(bottom)body.scrollTop=body.scrollHeight
  }
  const form=el('form'),draft=el('textarea'),send=el('button','发送','primary'),status=el('output')
  draft.rows=2;draft.placeholder='输入消息，Ctrl / ⌘ + Enter 发送';draft.setAttribute('aria-label','消息')
  draft.onkeydown=e=>{if(!e.isComposing&&e.key==='Enter'&&(e.ctrlKey||e.metaKey)){e.preventDefault();form.requestSubmit()}}
  form.append(draft,status,send);foot.replaceWith(form)
  if(!onSend){draft.disabled=send.disabled=true;status.textContent='只读'}
  form.onsubmit=async e=>{
    e.preventDefault()
    const text=draft.value.trim()
    if(!text||busy||closed||!onSend)return
    const initialIds=new Set(history.map(m=>m.id))
    busy=true;draft.readOnly=send.disabled=true;status.textContent='发送中…'
    controller=new AbortController()
    try{
      // Host owns persistence and idempotency. It returns the committed message batch.
      const batch=await onSend(text,{signal:controller.signal})
      if(closed)return
      if(!Array.isArray(batch)||!batch.length)throw Error()
      history=chatPage({messages:[...history,...batch]}).visible
      draft.value=field.value=status.textContent='';paint()
    }catch{if(!closed)status.textContent='未确认，请核对后重试'}
    finally{
      if(!closed&&pending){
        try{
          if(refresh){
            while(!closed){
              const observed=pending
              const snapshot=await refresh({signal:controller.signal})
              if(closed)break
              if(observed!==pending)continue
              history=chatPage({messages:snapshot}).visible
              break
            }
          }else{
            const ids=new Set(pending.map(m=>m.id))
            history=chatPage({messages:[...pending,...history.filter(m=>!ids.has(m.id)&&!initialIds.has(m.id))]}).visible
          }
          if(!closed)paint()
        }catch{if(!closed)status.textContent='请重新加载记录'}
        pending=null
      }
      busy=false;draft.readOnly=send.disabled=false;if(!closed)draft.focus()
    }
  }
  paint()
  return {update(messages){if(closed)return false;if(busy){pending=chatPage({messages}).visible;return false}history=chatPage({messages}).visible;paint();return true},
    destroy(){closed=true;controller?.abort();destroy()}}
}

export function mountList(host,{title='列表',columns,rows,size=10,labels={},onOpen}){
  const {head,body,foot,destroy}=frame(host,title)
  let closed=false,generation=0,state={columns,rows,size,query:'',page:1}
  filter(head,'搜索列表',query=>paint({...state,query,page:1}))
  function paint(next){
    if(closed)return
    const token=++generation
    const result=listPage(next)
    state={...next,page:result.page}
    const table=el('table'),thead=el('thead'),tr=el('tr'),tbody=el('tbody')
    for(const k of columns){
      const th=el('th'),active=state.sort===k
      th.scope='col'
      if(active)th.setAttribute('aria-sort',state.descending?'descending':'ascending')
      th.append(button((labels[k]??k)+(active?(state.descending?' ↓':' ↑'):' ↕'),()=>
        paint({...state,page:1,sort:k,descending:active&&!state.descending})))
      tr.append(th)
    }
    if(onOpen)tr.append(el('th','操作'))
    thead.append(tr)
    for(const row of result.visible){
      const line=el('tr')
      for(const k of columns)line.append(el('td',row[k]))
      if(onOpen){
        const td=el('td')
        td.append(button('打开',()=>{if(!closed&&token===generation)onOpen(row.id)}))
        line.append(td)
      }
      tbody.append(line)
    }
    table.append(thead,tbody)
    body.replaceChildren(table)
    if(!result.total)body.append(empty('暂无匹配记录'))
    const prev=button('上一页',()=>paint({...state,page:state.page-1}))
    const nextPage=button('下一页',()=>paint({...state,page:state.page+1}))
    prev.disabled=result.page===1;nextPage.disabled=result.page===result.pages
    foot.replaceChildren(el('output','共 '+result.total+' 条 · '+result.page+' / '+result.pages),prev,nextPage)
  }
  paint(state)
  return {update(rows){paint({...state,rows})},destroy(){closed=true;destroy()}}
}

export function mountDag(host,{title='任务依赖',tasks,onSelect}){
  const {head,body,foot,destroy}=frame(host,title)
  const detail=el('div',undefined,'detail'),summary=el('small')
  head.append(summary);foot.replaceWith(detail)
  let selected,closed=false,generation=0
  function paint(records){
    if(closed)return
    const token=++generation
    const {layers,ready,blocked}=dagPage(records)
    const map=new Map(records.map(r=>[r.id,r]))
    const names={done:'已完成',running:'执行中',failed:'失败',pending:'待处理',ready:'可开始',blocked:'等待依赖'}
    const width=Math.max(1,layers.length)*192,height=Math.max(1,...layers.map(l=>l.length))*104+24
    const canvas=el('div',undefined,'graph'),pos=new Map()
    canvas.style.width=width+'px';canvas.style.height=height+'px'
    const svg=document.createElementNS('http://www.w3.org/2000/svg','svg')
    svg.setAttribute('width',width);svg.setAttribute('height',height)
    svg.setAttribute('aria-hidden','true');canvas.append(svg)
    const nodes=new Map()
    function select(id,notify){
      if(closed||token!==generation)return
      selected=id
      for(const [key,b] of nodes)b.setAttribute('aria-pressed',String(key===id))
      const task=map.get(id)
      detail.textContent=task?task.id+' · '+task.label+'　前置任务：'+(task.dependsOn.join('、')||'无'):'暂无任务'
      if(notify)onSelect?.(id)
    }
    layers.forEach((layer,i)=>layer.forEach((id,j)=>{
      const x=i*192+21,y=(height-layer.length*104)/2+j*104+13
      pos.set(id,{x,y})
      const t=map.get(id)
      const status=ready.includes(id)?'ready':t.status==='pending'&&blocked.includes(id)?'blocked':t.status
      const b=button('',()=>select(id,true))
      b.className='task '+status;b.style.left=x+'px';b.style.top=y+'px'
      b.title=id+' · '+t.label
      b.append(el('small',id+' · '+names[status]),el('span',t.label))
      canvas.append(b);nodes.set(id,b)
    }))
    for(const t of records)for(const parent of t.dependsOn){
      const a=pos.get(parent),b=pos.get(t.id)
      const x=a.x+150,y=a.y+39,Y=b.y+39
      const path=document.createElementNS(svg.namespaceURI,'path')
      path.setAttribute('d',`M${x} ${y} C${x+21} ${y} ${b.x-21} ${Y} ${b.x} ${Y} m-7 -4 l7 4 -7 4`)
      path.setAttribute('fill','none');path.setAttribute('stroke','#74989a');path.setAttribute('stroke-width','1.6')
      svg.append(path)
    }
    summary.textContent=records.length+' 个任务 · '+ready.length+' 个可开始'
    body.replaceChildren(canvas);select(map.has(selected)?selected:ready[0]??records[0]?.id,false)
  }
  paint(tasks)
  return {update:paint,destroy(){closed=true;destroy()}}
}

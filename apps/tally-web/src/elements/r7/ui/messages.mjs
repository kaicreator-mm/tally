import {mountDag,mountList} from './browser.mjs'

import {check,key,node,root} from './shared.mjs'
import {mountEditor} from './editor.mjs'
import {mountForm} from './form.mjs'
export {mountForm,mountEditor}
// Key order is irrelevant when a JSON envelope is redelivered after reconnect.
function canonical(value){
  return JSON.stringify(value,(_,v)=>v&&typeof v==='object'&&!Array.isArray(v)
    ?Object.fromEntries(Object.keys(v).sort().map(k=>[k,v[k]])):v)
}

// Committed events are immutable. A change of interaction state is a new receipt.
export function messageStore(conversationId,{after=0}={}){
  check(Number.isSafeInteger(after)&&after>=0,"CURSOR")
  check(key(conversationId),'CONVERSATION')
  const ids=new Map(),seq=new Map()
  let cursor=after
  return {
    merge(batch){
      check(Array.isArray(batch)&&batch.length<=5000,'BATCH')
      const byId=new Map(),bySeq=new Map()
      for(const m of structuredClone(batch)){
        check(m?.v===1&&m.conversationId===conversationId&&key(m.id)&&key(m.senderId)&&
          Number.isSafeInteger(m.sequence)&&m.sequence>after&&key(m.type)&&m.payload&&
          typeof m.payload==='object','MESSAGE')
        const prior=byId.get(m.id)??ids.get(m.id)
        if(prior){check(canonical(prior)===canonical(m),'CONFLICT');continue}
        check(!seq.has(m.sequence)&&!bySeq.has(m.sequence),'CONFLICT')
        byId.set(m.id,m);bySeq.set(m.sequence,m)
      }
      check(ids.size+byId.size<=5000,'WINDOW_FULL')
      for(const m of byId.values()){ids.set(m.id,m);seq.set(m.sequence,m)}
      while(seq.has(cursor+1))cursor++
      return structuredClone([...byId.values()].sort((a,b)=>a.sequence-b.sequence))
    },
    cursor:()=>cursor,
    messages:()=>structuredClone([...seq.values()].sort((a,b)=>a.sequence-b.sequence))
  }
}
export function elementRegistry(){
  const entries=new Map()
  function register(name,version,mount){
    const k=name+'@'+version
    check(key(name)&&Number.isSafeInteger(version)&&version>0&&typeof mount==='function'&&!entries.has(k),'RENDERER')
    entries.set(k,mount)
    return api
  }
  const api={register,get:(name,version)=>typeof name==='string'&&Number.isSafeInteger(version)?entries.get(name+'@'+version):undefined}
  return register('ui.form',1,(host,p,emit)=>mountForm(host,{...p,onSubmit:emit}))
    .register('ui.dag',1,(host,p)=>mountDag(host,{title:p.title,tasks:p.tasks}))
    .register('ui.list',1,(host,p)=>mountList(host,{...p,onOpen:undefined}))
}

// Preserve unresolved IDs across views of the same channel. A host journal
// is required when the channel itself is recreated or the page reloads.
const channelJournals=new WeakMap()
function journalFor(channel){
  if(!channel)return
  if(!channelJournals.has(channel)){
    const entries=new Map()
    channelJournals.set(channel,{load:k=>entries.get(k),save:(k,v)=>v.length?entries.set(k,v):entries.delete(k)})
  }
  return channelJournals.get(channel)
}

// channel.send acknowledges transport only. Committed messages come from subscribe/update.
export function mountMessages(host,{conversationId,selfId,title='对话',messages=[],channel,
  after=0,canInteract=()=>after===0,journal=journalFor(channel),editor=mountEditor,registry=elementRegistry(),newId=()=>crypto.randomUUID()}){
  check(key(selfId),'SENDER')
  const store=messageStore(conversationId,{after})
  const box=root(host,`
    header,form{display:flex;align-items:center;gap:8px;flex-wrap:wrap;padding:12px}
    header{border-bottom:1px solid #e5eeec;justify-content:space-between}
    header input{width:140px}
    main{max-height:var(--de-height,460px);overflow:auto;padding:0 14px}
    article{margin:14px 0;max-width:92%;width:fit-content}
    article[data-own=true]{margin-left:auto;text-align:right}
    article[data-card=true]{width:100%;text-align:left}
    p{margin:4px 0;white-space:pre-wrap;background:#f0f5f5;padding:10px 14px;border-radius:12px;text-align:left}
    [data-own=true] p{background:#dcf4ed}
    form{border-top:1px solid #e5eeec}textarea{flex:1;resize:vertical}
    output{display:block;padding:0 12px}
  `)
  const head=node('header'),search=node('input'),list=node('main'),status=node('output')
  search.type='search';search.placeholder='搜索消息';search.setAttribute('aria-label','搜索消息')
  list.setAttribute('role','log')
  head.append(node('strong',title),search);box.append(head,list,status)
  const receipts=new Map(),rows=new Map(),closed=new Map(),controller=new AbortController()
  let disposed=false,input
  // A synchronous host journal can survive remounts. Never persist a card token here.
  const scope=JSON.stringify([selfId,conversationId])
  const pending=new Map((journal?.load(scope)??[]).map(item=>[item.slot,item]))
  const conflicts=new Set()
  const persist=()=>journal?.save(scope,structuredClone([...pending.values()]))
  const unsavedCard=()=>conflicts.size>0||[...rows.values()].some(row=>row.handle?.isDirty?.())
  const isDirty=()=>!!input?.isDirty()||unsavedCard()||pending.size>0
  const slotFor=id=>id?'card:'+id:'text'
  function settle(slot,clear=true){
    const item=pending.get(slot)
    if(!item)return
    pending.delete(slot)
    persist()
    if(clear&&slot==='text'&&input?.getValue().trim()===item.values.text){
      input.clear()
      status.textContent=''
    }
  }
  function sender(base){
    const slot=slotFor(base.replyTo)
    let busy=false
    return async payload=>{
      check(!disposed&&!busy&&channel?.send,'CLOSED')
      const values=base.replyTo?{interactionId:payload.interactionId,action:payload.action,values:payload.values}:payload
      const prior=pending.get(slot)
      if(prior&&canonical(prior.values)!==canonical(values))throw Error('UNRESOLVED_SEND')
      const item=prior??{slot,id:newId(),values:structuredClone(values)}
      pending.set(slot,item)
      persist()
      busy=true
      try{
        await channel.send({v:1,conversationId,id:item.id,...base,payload},{signal:controller.signal})
      }catch(error){
        if(disposed||!pending.has(slot))return
        if(error?.definitive===true)settle(slot,false)
        throw error
      }finally{busy=false}
    }
  }
  function closeCard(id,label,accepted=false){
    const row=rows.get(id)
    const sent=pending.get(slotFor(id))
    const sameValues=sent&&row?.handle?.readValues&&
      canonical(row.handle.readValues())===canonical(sent.values.values)
    closed.set(id,label)
    settle(slotFor(id))
    if(!row?.card)return
    const edited=row.handle?.isDirty?.()
    row.handle?.lock?.()
    row.card.inert=true
    row.note.textContent=label
    if((edited||sent)&&!(sameValues&&accepted)&&!conflicts.has(id)){
      conflicts.add(id)
      const discard=node('button','放弃未保存的修改'),warning=node('span',' 此处显示本地输入，未保存。 ')
      discard.type='button'
      discard.onclick=()=>{
        conflicts.delete(id)
        row.handle?.destroy?.()
        row.card.remove()
        warning.remove();discard.remove()
        row.note.textContent=label+' · 已放弃本地修改'
      }
      row.el.append(warning,discard)
    }
  }
  function render(m){
    const el=node('article'),p=m.payload,note=node('small')
    el.dataset.own=String(m.senderId===selfId)
    el.dataset.seq=m.sequence
    el.append(node('small',m.senderId))
    const row={el,note}
    rows.set(m.id,row)
    if(m.type==='element'){
      const mount=registry.get(p.element,p.version)
      if(mount){
        const card=node('div')
        row.card=card;el.dataset.card='true';el.append(card)
        const send=sender({type:'element.submit',replyTo:m.id})
        const emit=channel?.send&&canInteract(m)===true&&p.action==='submit_fields'&&key(p.interactionId)&&key(p.token)&&!closed.has(m.id)?
          async values=>{
            check(!closed.has(m.id),'CLOSED')
            await send({interactionId:p.interactionId,token:p.token,action:p.action,values})
            if(!disposed&&!closed.has(m.id))note.textContent='已发送，等待回执'
          }:undefined
        const restored=pending.get(slotFor(m.id))?.values
        let props=p.props
        if(restored&&p.element==='ui.form'&&restored.interactionId===p.interactionId)
          props={...props,fields:props.fields.map(f=>({...f,value:restored.values[f.name]}))}
        try{row.handle=mount(card,props,emit)}
        catch{card.replaceWith(node('p','无法展示此组件，请刷新'))}
        if(closed.has(m.id))closeCard(m.id,closed.get(m.id))
      }else el.append(node('p',p.summary??'当前版本不支持此组件'))
    }else if(m.type==='receipt'){
      const labels=new Map([['accepted','已受理'],['expired','已过期'],['replaced','已替换'],['rejected','未受理']])
      const label=labels.get(p.status)
      if(label&&key(m.replyTo)&&(receipts.get(m.replyTo)??0)<m.sequence){
        receipts.set(m.replyTo,m.sequence)
        closeCard(m.replyTo,label,p.status==='accepted'&&key(p.requestId)&&p.requestId===pending.get(slotFor(m.replyTo))?.id)
      }
      el.append(node('p',label??'未知回执'))
    }else el.append(node('p',m.type==='text'?p.text:p.summary??'暂不支持此消息'))
    el.append(note)
    row.index=[m.senderId,p.text,p.summary,p.props?.title].filter(x=>typeof x==='string').join(' ').toLowerCase()
    const next=Number(list.lastElementChild?.dataset.seq)>m.sequence?
      [...list.children].find(n=>Number(n.dataset.seq)>m.sequence):null
    list.insertBefore(el,next)
  }
  function filter(){
    const q=search.value.trim().toLowerCase()
    for(const {el,index} of rows.values())el.hidden=!index.includes(q)
  }
  search.oninput=filter
  function update(batch){
    if(disposed)return false
    const follow=list.scrollHeight-list.clientHeight-list.scrollTop<32
    const anchor=follow?null:[...list.children].find(n=>n.getBoundingClientRect().bottom>list.getBoundingClientRect().top)
    const top=anchor?.getBoundingClientRect().top
    const additions=store.merge(batch)
    for(const m of additions){
      const item=pending.get('text')
      const ack=m.type==='receipt'&&['accepted','expired','replaced','rejected'].includes(m.payload.status)
        ?m.payload.requestId:m.senderId===selfId&&m.type==='text'?m.id:null
      if(item&&ack===item.id)settle('text',m.type!=='receipt'||m.payload.status==='accepted')
      render(m)
    }
    filter()
    if(follow)list.scrollTop=list.scrollHeight
    else if(anchor)list.scrollTop+=anchor.getBoundingClientRect().top-top
    return true
  }
  if(channel?.send){
    const send=sender({type:'text'}),composer=node('form'),go=node('button','发送')
    input=editor(composer,{submit:()=>composer.requestSubmit()})
    if(pending.has('text'))input.setValue(pending.get('text').values.text)
    composer.append(go);box.append(composer)
    composer.onsubmit=async e=>{
      e.preventDefault()
      const text=input.getValue().trim()
      if(!text||go.disabled||disposed)return
      if(unsavedCard()){status.textContent='请先提交已修改的卡片';return}
      input.setReadonly(true);go.disabled=true
      try{
        await send({text})
        if(!disposed)status.textContent=pending.has('text')?'已发送，等待回执':''
      }
      catch(error){status.textContent=error?.definitive?'未受理，请修改后重试':'发送未确认，请核对后以原内容重试'}
      finally{input.setReadonly(false);go.disabled=false}
    }
  }
  update(messages)
  const stop=channel?.subscribe?.(update)
  return {update,isDirty,hasText:()=>!!input?.isDirty(),cursor:store.cursor,destroy(){
    if(disposed)return
    disposed=true;controller.abort();stop?.();input?.destroy();pending.clear()
    for(const row of rows.values())row.handle?.destroy?.()
    rows.clear();box.remove()
  }}
}

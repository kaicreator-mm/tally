import {check,key,node} from './shared.mjs'
import {listPage} from './index.mjs'

// Only the query identity resets navigation. Counts have independent races.
export function collection(){
  let identity,generation=0,seq=0,state,closed=false
  const active=new Map()
  function read(){check(!closed&&state,'CLOSED');return structuredClone(state)}
  function reset(q){
    check(!closed,'CLOSED')
    let query
    try{
      query=Object.fromEntries(['scope','authEpoch','filter','sort','timeZone','size','snapshot'].map(k=>[k,q[k]]))
      q=query
    check(key(q.scope)&&key(q.authEpoch)&&key(q.timeZone)&&typeof q.filter==='string'&&typeof q.sort==='string'&&
      Number.isSafeInteger(q.size)&&q.size>0&&q.size<=200&&(q.snapshot===null||key(q.snapshot)),'QUERY')
    }catch(error){
      active.clear();generation++;state=identity=null
      throw error
    }
    const parts=Object.values(query)
    if(identity!==JSON.stringify(parts)){
      identity=JSON.stringify(parts);generation++;active.clear()
      state={query:structuredClone(q),cursor:null,back:[],page:null,focus:null,scroll:0}
    }
    return read()
  }
  function request(channel='page',direction='stay'){
    read()
    check(['page','filteredCount','authorizedCount'].includes(channel),'CHANNEL')
    const token={generation,sequence:++seq,channel,cursor:state.cursor}
    const back=structuredClone(state.back)
    let pos={scroll:state.scroll,focus:state.focus}
    if(direction==='next'){
      check(channel==='page'&&key(state.page?.next),'END')
      back.push({...pos,cursor:state.cursor});token.cursor=state.page.next;pos={scroll:0,focus:null}
    }else if(direction==='back'){
      check(channel==='page'&&back.length,'START')
      pos=back.pop();token.cursor=pos.cursor
    }else check(direction==='stay','DIRECTION')
    active.set(channel,{token:Object.freeze(token),back,pos})
    return token
  }
  function accept(token,value){
    const entry=active.get(token.channel)
    if(closed||!entry||entry.token!==token)return false
    if(token.channel==='page'){
      check(['cursor','bounded'].includes(value?.kind)&&Array.isArray(value.rows)&&value.rows.length<=state.query.size&&
        value.rows.every(r=>key(r?.id))&&new Set(value.rows.map(r=>r.id)).size===value.rows.length,'PAGE')
      if(value.kind==='cursor'){
        const consistency=value.consistency??(value.snapshot===null?{kind:'live'}:{kind:'pinned',snapshot:value.snapshot})
        const pin=state.query.snapshot
        check((pin===null?consistency.kind==='live':consistency.kind==='pinned'&&consistency.snapshot===pin)&&(value.next===null||key(value.next)),'SNAPSHOT')
      }else check(value.complete===false&&key(value.reason)&&!value.next&&Number.isSafeInteger(value.visited)&&value.visited>=value.rows.length,'TRUNCATED')
      const page=structuredClone(value)
      for(const k of ['filteredCount','authorizedCount']){
        if(k in page)check(Number.isSafeInteger(page[k])&&page[k]>=0,'COUNT')
        if(active.has(k)||k in state)delete page[k]
      }
      state={...state,...entry.pos,back:entry.back,cursor:token.cursor,page}
    }else{
      check(Number.isSafeInteger(value)&&value>=0,'COUNT')
      state[token.channel]=value
    }
    active.delete(token.channel)
    return true
  }
  return {reset,read,request,accept,position(focus,scroll){
    read();check((focus===null||key(focus))&&Number.isFinite(scroll)&&scroll>=0,'POSITION')
    state.focus=focus;state.scroll=scroll
  },destroy(){closed=true;state=null;active.clear()}}
}

export function mountCollection(host,initial,{open,navigate}={}){
  let epoch=0,disposed=false
  function update(model){
    if(disposed)return 'disposed'
    const version=++epoch
    host.replaceChildren()
    const page=model.page
    if(!page)return 'applied'
    const local=page.kind==='local'
    check(['local','cursor','bounded'].includes(page.kind)&&(!local||page.complete===true),'PAGE')
    const view=local?listPage({...model.local,rows:page.rows,columns:model.columns}):null
    const table=node('table'),header=node('tr')
    for(const k of model.columns)header.append(node('th',model.labels?.[k]??k))
    table.append(header)
    function button(label,fn){
      const b=node('button',label);b.type='button'
      b.onclick=()=>{if(!disposed&&version===epoch)fn()}
      return b
    }
    for(const row of view?.visible??page.rows){
      const tr=node('tr')
      if(model.selection===row.id)tr.setAttribute('aria-current','true')
      for(const k of model.columns)tr.append(node('td',Object.hasOwn(row,k)?row[k]:''))
      if(open){const td=node('td');td.append(button('打开',()=>open(row.id)));tr.append(td)}
      table.append(tr)
    }
    const title=page.kind==='bounded'?'部分结果 · '+page.reason:local?'共 '+view.total:
      ((page.consistency?.kind==='pinned'||page.snapshot)?'固定快照':'实时页')+' · 匹配 '+(model.filteredCount??page.filteredCount??'未知')+' · 授权总数 '+(model.authorizedCount??page.authorizedCount??'未知')
    host.append(node('output',title),table)
    if(navigate&&page.kind!=='bounded'){
      if(local?view.page>1:model.back?.length)host.append(button('上一页',()=>navigate('back')))
      if(local?view.page<view.pages:page.next)host.append(button('下一页',()=>navigate('next')))
    }
    return 'applied'
  }
  update(initial)
  return {update,destroy(){if(!disposed){disposed=true;host.replaceChildren()}}}
}

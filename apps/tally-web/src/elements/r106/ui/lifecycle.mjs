import {check,key} from './shared.mjs'

// The container is dedicated to this controller. New identities never reuse old DOM.
export function controlledMount(host,factory,onFailure=()=>{}){
  let instance,identity,serial=0,disposed=false
  function clear(){
    serial++
    const old=instance;instance=identity=null
    host.replaceChildren()
    old?.destroy()
  }
  function update(binding,value){
    if(disposed)return 'disposed'
    let expected=serial
    try{
      if(!key(binding)){clear();return 'invalid'}
      if(identity!==binding){
        expected++
        clear()
        if(expected!==serial||disposed)return 'disposed'
        const token=serial,container=document.createElement('div')
        host.append(container)
        identity=binding
        const current=()=>!disposed&&token===serial
        const mounted=factory(container,value,current)
        if(!current()){mounted.destroy();return 'disposed'}
        instance=mounted
        return 'remount'
      }
      const result=instance.update(value)
      if(result===false||result==='busy')return 'busy'
      check(result===undefined||result===true||result==='applied','UPDATE')
      return 'applied'
    }catch{
      if(expected!==serial)return 'disposed'
      clear();if(serial===expected+1)onFailure(binding);return 'invalid'
    }
  }
  return {update,destroy(){if(!disposed){disposed=true;clear()}}}
}

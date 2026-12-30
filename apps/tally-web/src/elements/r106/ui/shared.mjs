function check(ok,code){
  if(!ok)throw Object.assign(new TypeError(code),{code})
}
const key=x=>typeof x==='string'&&x.trim()&&x.length<=256

const node=(tag,text)=>{
  const el=document.createElement(tag)
  if(text!==undefined)el.textContent=text
  return el
}
function root(host,css){
  const shadow=host.shadowRoot??host.attachShadow({mode:'open'})
  const box=node('section')
  shadow.replaceChildren(node('style',`
    :host{display:block;color:var(--de-ink,#183832);font:14px/1.55 system-ui;overflow-wrap:anywhere}
    *{box-sizing:border-box;min-width:0}
    section{border:1px solid #d6e4e1;border-radius:14px;background:white}
    input,button,select,textarea{font:inherit;border-radius:8px;border:1px solid #b2c9c4;padding:8px;max-width:100%}
    button{background:var(--de-accent,#066353);color:white;cursor:pointer;padding-inline:16px}
    button:disabled{opacity:.6;cursor:default}
    :focus-visible{outline:3px solid #4783c0}
    output,small{color:#48625d}
  `+css),box)
  return box
}
export {check,key,node,root}

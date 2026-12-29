// Canonical key ordering for bounded JSON rows, independent of the Tally Host.
function reject(code){throw Object.assign(new TypeError(code),{code})}
export function canonicalRowJson(row){
  if(!row || typeof row!=='object'||Array.isArray(row))reject('INVALID_ROW')
  const keys=Object.keys(row).sort()
  if(!keys.length||keys.length>64||keys.some(k=>!k.trim()||['constructor','__proto__','prototype'].includes(k)||
    !(['string','boolean'].includes(typeof row[k])||Number.isSafeInteger(row[k])))) reject('INVALID_ROW')
  return JSON.stringify(Object.fromEntries(keys.map(k=>[k,row[k]])))
}

// A server schema change must not discard a user's text or surviving fields.
export function reconcileDraft({text,form,fields,revision}){
  if(typeof text!=='string'||!Number.isSafeInteger(revision)||revision<0||
    !Array.isArray(fields)||fields.length>128||new Set(fields).size!==fields.length||
    fields.some(k=>typeof k!=='string'||!k.trim()||['__proto__','prototype','constructor'].includes(k))||!form||typeof form!=='object'||
    Array.isArray(form)||Object.keys(form).length>128||Object.values(form).some(v=>typeof v!=='string'))
    reject('INVALID_DRAFT')
  const allowed=new Set(fields)
  return {text,revision,form:Object.fromEntries(Object.entries(form).filter(([k])=>allowed.has(k))),
    pruned:Object.keys(form).filter(k=>!allowed.has(k))}
}

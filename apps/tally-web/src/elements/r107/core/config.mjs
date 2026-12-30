import {validateFields} from './fields.mjs'
import {check,record} from './graph.mjs'

// A dedicated scoped KV stores only user overrides. Restrict persistence to
// trusted preference definitions with a closed vocabulary, never arbitrary text.
export function config(storage,properties,defaults,application={}){
  check(record(properties),'SCHEMA')
  const rules=structuredClone(properties)
  for(const [name,rule] of Object.entries(rules)){
    const normalized=name.normalize('NFKC').replace(/[\s._\u200b-\u200d\ufeff-]/gu,'')
    check(!/password|passwd|passphrase|passcode|pwd|secret|credential|token|apikey|privatekey|accesskey|sessionkey|sshkey|authorization|cookie|bearer|^pin(?:code|number)?$|^otp(?:code|number)?$|密码|密碼|口令|密钥|密鑰|令牌/i.test(normalized),'SENSITIVE')
    check(record(rule)&&!rule.nullable&&!rule.required&&(
      rule.type==='boolean'||(rule.type==='string'&&Array.isArray(rule.enum))||
      (rule.type==='integer'&&Number.isSafeInteger(rule.min)&&Number.isSafeInteger(rule.max))
    ),'PREFERENCE')
  }
  const schema={type:'object',properties:rules}
  const base=validateFields(schema,defaults)
  const app=validateFields(schema,application)
  check(Object.keys(rules).every(k=>Object.hasOwn(base,k)),'DEFAULT')
  function field(key){
    check(typeof key==='string'&&Object.hasOwn(rules,key),'UNKNOWN_FIELD')
    return rules[key]
  }
  return Object.freeze({
    get(key){
      const rule=field(key)
      const saved=storage.get(key)
      if(saved.found)return {source:'user',value:validateFields(rule,saved.value)}
      if(Object.hasOwn(app,key))return {source:'application',value:app[key]}
      return {source:'default',value:base[key]}
    },
    set(key,value){storage.set(key,validateFields(field(key),value))},
    reset(key){field(key);return storage.delete(key)}
  })
}

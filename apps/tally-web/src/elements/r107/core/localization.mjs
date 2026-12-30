import {check,id,record} from './graph.mjs'

function tag(name){
  check(id(name),'LOCALE')
  return Intl.getCanonicalLocales(name)[0]
}

export function localization(dictionaries,{locale='en',fallback=['en']}={}){
  check(record(dictionaries)&&Array.isArray(fallback),'DICTIONARY')
  const catalogs=new Map()
  for(const [name,entries] of Object.entries(dictionaries)){
    const code=tag(name)
    check(!catalogs.has(code)&&record(entries),'DICTIONARY')
    const messages=new Map(Object.entries(entries))
    for(const [key,text] of messages)check(id(key)&&typeof text==='string','MESSAGE')
    catalogs.set(code,messages)
  }
  const defaults=Array.from(fallback,tag)
  const fixed=typeof locale==='function'?null:tag(locale)
  const locales=()=>[fixed??tag(locale()),...defaults]
  return Object.freeze({
    lookup(key){
      check(id(key),'KEY')
      for(const code of locales()){
        const {baseName,language,script}=new Intl.Locale(code)
        for(const candidate of new Set([code,baseName,script&&language+'-'+script,language])){
          const dict=catalogs.get(candidate)
          if(dict?.has(key))return {text:dict.get(key),locale:candidate}
        }
      }
      return null
    },
    number(value,options){
      check(Number.isFinite(value),'NUMBER')
      return new Intl.NumberFormat(locales(),options).format(value)
    },
    date(value,options={}){
      const ms=value instanceof Date?value.getTime():value
      check(Number.isFinite(ms),'DATE')
      return new Intl.DateTimeFormat(locales(),{...options,timeZone:options.timeZone??'UTC'}).format(ms)
    }
  })
}

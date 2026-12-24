import {catalog,records,reject,CONTRACTS} from '../search-context.mjs'
const tokens = s => s.toLowerCase().match(/[a-z0-9]+|[\p{Script=Han}]+/gu) ?? []
// Namespace tokens of composite ids are structural, not capability vocabulary.
const STOP = new Set(['data','text'])
// Bilingual lexical intent guards. Manifest avoid text is English-only, so ranking
// cannot see bilingual intent mismatch; these exact-match cues keep documented
// unsupported intents from wrong recommendations. Semantic intents match no
// element at all (whole dedup family suppressed); corpus intents suppress only
// the text row dedup, because data.pairs.dedup is the right answer there.
// Pure string matching, no model.
const PAIR_CUE = /parallel|paired|pairs|corpus|bilingual|平行|语料|配对|句对|中缅|翻译数据/u
const DEDUP_CUE = /dedup|duplicat|去重|重复/u
const MISSELECT_CUES = [
  [/semantic|fuzzy|similarity|相似|语义|模糊|近似/u, ['data.text.dedup','data.pairs.dedup']],
  [PAIR_CUE, ['data.text.dedup']]
]
export function search(query,options = {}) {
  if(typeof query!=='string'||!query.trim()||query.length>512) reject('INVALID_QUERY')
  const inputContract=typeof options==='string' ? options : options?.inputContract
  if(inputContract!==undefined && !CONTRACTS[inputContract]) reject('UNKNOWN_CONTRACT')
  const q=query.toLowerCase().trim()
  const exactId=records.has(q) ? q : null
  const pairIntent=PAIR_CUE.test(q)
  const genericDedup=DEDUP_CUE.test(q) && !pairIntent
  const words=new Set(tokens(q).filter(w=>!STOP.has(w)))
  const blocked=new Set()
  for(const [pattern,ids] of MISSELECT_CUES)
    if(pattern.test(q)) for(const id of ids) blocked.add(id)
  return catalog.entries.map(({id,summary,terms,avoid,capabilities,inputContract:entryInput,outputContract})=>{
    if(inputContract && entryInput!==inputContract) return {id,summary,avoid,score:0}
    const tags=new Map()
    const add=(tag,src)=>{
      if(STOP.has(tag)) return
      if(!tags.has(tag)) tags.set(tag,new Set())
      tags.get(tag).add(src)
    }
    for(const tag of tokens(id)) add(tag,'id')
    for(const tag of tokens(summary)) add(tag,'summary')
    for(const tag of terms) add(tag,'terms')
    for(const tag of capabilities ?? []) add(tag,'capabilities')
    // Generic schema fragments such as "lines" and "v1" are not task intent;
    // domain-specific contract words remain searchable.
    for(const tag of tokens(entryInput).filter(tag=>!['v1','lines'].includes(tag))) add(tag,'contract')
    for(const tag of tokens(outputContract ?? entryInput).filter(tag=>!['v1','lines'].includes(tag))) add(tag,'contract')
    let score=id===q?1000:0
    const matched=[]
    for(const [tag,src] of tags)
      if(words.has(tag) || (/\p{Script=Han}/u.test(tag) && q.includes(tag)))
        matched.push({tag,curated:src.has('id')||src.has('terms')||src.has('capabilities')||src.has('contract')})
    if(score<1000) {
      // A lone match from free summary prose is not evidence of intent.
      if(matched.length===1 && !matched[0].curated) matched.length=0
      for(const {tag} of matched) score+=tag.length
      // Data-shape evidence is explicit: pair cues select the pair element even
      // when its vocabulary is absent; shape-free dedup prefers text rows.
      if(pairIntent && DEDUP_CUE.test(q) && id==='data.pairs.dedup') score+=10
      if(genericDedup && id==='data.text.dedup' && score>0) score+=10
    }
    return {id,summary,avoid,score}
  }).filter(e=>e.score && !blocked.has(e.id) && (!exactId || e.id===exactId))
    .sort((a,b)=>b.score-a.score || (a.id<b.id?-1:1))
    .slice(0,5)
}

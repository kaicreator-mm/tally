export const translation={id:'translation',steps:[],outputs:[],rule:'Check both directions, scenario coverage and required terminology separately.'}
export const translationCards=[
{"key": "translation.T01", "topic": "语义等价", "procedure": "按主体、动作、条件和语气对齐语义", "limit": "逐字一致不保证语义正确", "sources": ["r463"]},
{"key": "translation.T02", "topic": "多语语料", "procedure": "按场景对齐语言，记录缺失和候选版本", "limit": "多轮对话不得交换说话者", "sources": ["prov"]},
{"key": "translation.T03", "topic": "翻译方向", "procedure": "分别统计每个方向，双向同场景共享来源族", "limit": "汇总值不能替代各方向门槛", "sources": ["mt154"]},
{"key": "translation.T04", "topic": "术语和借词", "procedure": "比较通行借词、本地译法与品牌原名，保留地区和语域", "limit": "同一术语不能跨场景强制替换", "sources": ["design"]},
{"key": "translation.T05", "topic": "低资源语言", "procedure": "按真实表达抽查分词和语料代表性", "limit": "合成频率不代表日常使用频率", "sources": ["r463"]},
{"key": "translation.T06", "topic": "风格与上下文", "procedure": "检查称谓、敬语、代词和上下文承接", "limit": "单句通顺不保证多轮一致", "sources": ["design"]},
{"key": "translation.T07", "topic": "关键事实", "procedure": "比较规范化事实，保留触发句复核等价表达", "limit": "否定规则可能误报，零命中也不证明无误译", "sources": ["r463"]},
{"key": "translation.T08", "topic": "自动指标", "procedure": "保留 chrF++ 签名、COMET 模型版本和分方向结果", "limit": "不同指标协议不能混用", "sources": ["sacre", "r463"]},
{"key": "translation.T09", "topic": "语义评价", "procedure": "打乱候选位置，核验评价分歧并保存原始判断", "limit": "自动评价者不是唯一真值", "sources": ["design"]},
{"key": "translation.T10", "topic": "错误分析", "procedure": "按误译、漏译、增译和事实错误聚类，用新样本复验修复", "limit": "保护测试集不得回流训练", "sources": ["mt154", "r463"]},
]

export const directions=['zh-my','my-zh']
export function coverage(rows:{direction:string,group:string}[]){
 return directions.map(direction=>{
  const subset=rows.filter(r=>r.direction===direction)
  return {direction,count:subset.length,families:new Set(subset.map(r=>r.group)).size}
 })
}
export function missingTerms(terms:string[],output:string){
 return terms.filter(t=>!output.normalize().includes(t.normalize()))
}

export function cpuRequest(d:FormData){
 const resume=d.get('resume')
 const held=String(d.get('retention')??'').trim()
 return JSON.stringify({base:'copy-prior-v1',tokenizer:'unicode-char-v1',device:'cpu',
  steps:Number(d.get('steps')),rank:Number(d.get('rank')),seed:Number(d.get('seed')),
  retention:held,recovery:d.has('recovery'),pause:d.has('pause'),resume:resume||undefined,dev:d.get('body')})
}

export function CpuRecipe({en,outputs}:{en:boolean,outputs:{kind:string,id:string,label:string,body:string}[]}){
 const t=(zh:string,english:string)=>en?english:zh
 const checkpoints=outputs.filter(x=>x.kind==='recipe'&&JSON.parse(x.body).state==='paused')
 return <fieldset>
  <legend>{t('CPU 小样本训练','CPU pilot training')} · copy-prior-v1 / unicode-char-v1</legend>
  <p>{t('仅限单向翻译。FIT 与 DEV 各最多 32 行，每句最多 64 字符，FIT 字符表最多 64 字。超限请改用更小的独立试验集。','One direction, up to 32 rows per pool, 64 characters per sentence and 64 unique FIT characters. Reduce the pilot set if needed.')}</p>
  <label>{t('训练步数','Steps')}<input type="number" name="steps" min="2" max="32" required defaultValue="8"/></label>
  <label>{t('低秩维度','Rank')}<input type="number" name="rank" min="1" max="4" required defaultValue="2"/></label>
  <label>{t('随机种子','Seed')}<input type="number" name="seed" min="0" max="4294967295" required defaultValue="42"/></label>
  <label><input type="checkbox" name="recovery" defaultChecked/>{t('比较难例恢复分支 D2','Compare hard-example recovery D2')}</label>
  <label><input type="checkbox" name="pause"/>{t('训练至一半后保存检查点','Pause halfway')}</label>
  <label>{t('恢复时保持原配置和 DEV 不变','Resume with identical configuration and DEV')}
   <select name="resume"><option value="">{t('新训练','New run')}</option>
    {checkpoints.map(x=><option key={x.id} value={x.id}>{x.label}</option>)}
   </select></label>
  <label>DEV_SELECTION JSONL<textarea name="body" required maxLength={30000} placeholder='{"id":"dev1","group":"dev1","origin":"local","role":"DEV_SELECTION","direction":"zh-my","source":"早安","target":"မင်္ဂလာပါ"}'/></label>
  <label>{t('可选 RETENTION JSONL，退化时回退至 SFT','Optional RETENTION JSONL, revert to SFT on regression')}<textarea name="retention"/></label>
 </fieldset>
}

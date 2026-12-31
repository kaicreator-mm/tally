import {useState} from 'react'

export function datasetBody(d:FormData){
 if(d.get('mode')==='batch')return String(d.get('body'))
 const lines=(key:string)=>String(d.get(key)??'').trim().split(/\r?\n/).filter(x=>x.trim()).map(line=>{
  const row=JSON.parse(line)
  if(!row||typeof row!=='object'||Array.isArray(row))throw Error('ROW')
  return line
 }).join(',')
 const source={kind:'local',locator:d.get('locator'),revision:d.get('revision'),license:d.get('license'),purpose:'FIT'}
 return '{"source":'+JSON.stringify(source)+',"rows":['+lines('body')+'],"protected":['+lines('protected')+']}'
}

export function Dataset({en,sample}:{en:boolean,sample:string}){
 const [batch,change]=useState(false)
 const [error,setError]=useState('')
 const t=(zh:string,english:string)=>en?english:zh
 return <fieldset>
  <legend>{t('数据来源与隔离','Source and isolation')}</legend>
  <label>{t('导入方式','Import mode')}
   <select name="mode" value={batch?'batch':'local'} onChange={e=>{change(e.target.value==='batch');setError('')}}>
    <option value="local">{t('本地 JSONL','Local JSONL')}</option>
    <option value="batch">{t('数据工厂批次 · 本地 / HF / 教师','Factory batch · local / HF / teacher')}</option>
   </select>
  </label>
  {!batch&&<>
   <label>{t('来源标识','Source ID')}<input name="locator" required maxLength={256}/></label>
   <label>{t('来源版本','Source revision')}<input name="revision" required maxLength={256}/></label>
   <label>{t('允许 FIT 用途的许可依据','License permitting FIT')}<input name="license" required maxLength={256}/></label>
   <label>{t('保护集 JSONL（如有）','Protected JSONL (if any)')}<textarea name="protected" maxLength={32768} placeholder="DEV_SELECTION / RETENTION / INDEPENDENT_EVAL"/></label>
  </>}
  {batch&&<label>{t('读取批次文件','Load batch file')}<input type="file" accept=".json" onChange={async e=>{
   const file=e.target.files?.[0],field=e.target.form?.elements.namedItem('body')
   if(!file||!(field instanceof HTMLTextAreaElement))return
   field.value=''
   try{
    if(file.size>131072)throw Error()
    const body=new TextDecoder('utf-8',{fatal:true}).decode(await file.arrayBuffer())
    if(body.length>32768)throw Error()
    JSON.parse(body)
    field.value=body
    setError('')
   }catch{setError(t('请选择有效的 UTF-8 JSON，最多 32768 字符。','Select UTF-8 JSON up to 32768 characters.'))}
  }}/></label>}
  {error&&<p role="alert">{error}</p>}
  <label>{batch?t('批次 JSON','Batch JSON'):'FIT JSONL'}<textarea key={String(batch)} name="body" required maxLength={32768} placeholder={batch?'{"source": …, "rows": […], "protected": […]}':sample}/></label>
  <p>{t('同族样本使用相同 group。最多 256 条。重复、冲突、保护集重叠或扫描不完整时只生成报告。','Use one group per family. Up to 256 rows. Duplicates, conflicts, protected overlap or incomplete scans produce a report only.')}</p>
 </fieldset>
}

export function Quality({proof,en}:{proof:string,en:boolean}){
 const report=JSON.parse(proof).evidence?.screen
 if(!report?.batch)return null
 const {source,fitFamilies}=report.batch
 return <section>
  <strong>{report.freezeBlocked?(en?'Report only · correct and resubmit':'仅报告 · 修订后重新提交'):(en?'Eligible for FIT review':'可进入 FIT 验收')}</strong>
  <p>{source.locator} · {source.revision} · {source.license}</p>
  <p>{en?'Rows / families / rejected / for review / protected overlaps':'记录 / 样本族 / 拒绝 / 待复核 / 保护集重叠'} · {report.rows} / {fitFamilies} / {report.rejected} / {report.review} / {report.isolation.findings.length}</p>
  {!report.isolation.families&&<p>{en?'No protected pool supplied.':'未提供保护集，未核验外部重叠。'}</p>}
  {report.near_scan_truncated&&<p>{en?'Scan incomplete. Reduce batch size.':'扫描不完整，请缩小批次。'}</p>}
 </section>
}

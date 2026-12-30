import {localization} from '../../../elements/r107/core/localization.mjs'

const zh={
 page:'本页任务',waiting:'等待执行',failed:'失败',projects:'项目概览',all:'全部项目',unbound:'未绑定仓库',noVersion:'暂无版本',
 versions:'版本概览',allVersions:'全部版本',missing:'待补目标',defined:'已有目标',plans:'已有计划',skipped:'跳过记录',
 snapshots:'历史快照',filter:'搜索快照',hint:'流程、状态、作者或摘要',shared:'共享服务与账户',
 dirty:'更改尚未保存',undo:'撤销更改',saving:'正在保存…',
 date:'日期范围',retry:'重新读取',empty:'当前分类下暂无记录'
}
const en:Record<keyof typeof zh,string>={
 page:'Tasks on this page',waiting:'Waiting',failed:'Failed',projects:'Project overview',all:'All projects',unbound:'No repository',noVersion:'No versions',
 versions:'Version overview',allVersions:'All versions',missing:'Missing goal',defined:'With goal',plans:'With plans',skipped:'Skip records',
 snapshots:'Snapshots',filter:'Search snapshots',hint:'Phase, status, author or digest',shared:'Shared services and account',
 dirty:'Unsaved changes',undo:'Discard changes',saving:'Saving…',
 date:'Date range',retry:'Retry',empty:'No records in this category'
}
const dictionaries={zh,en}
function make(locale:string){
 const i=localization(dictionaries,{locale,fallback:['en']})
 return {text:(key:keyof typeof zh)=>i.lookup(key)!.text,number:(value:number)=>i.number(value)}
}
const localized={'zh-CN':make('zh-CN'),en:make('en')}
export function overview(en:boolean){return en?localized.en:localized['zh-CN']}

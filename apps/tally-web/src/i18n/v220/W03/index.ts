export const messages={
  'zh-CN':{
    columns:['项目','版本','流程','任务','进度','开始时间','完成时间'],
    statuses:{CANCELLED:'已取消',REQUESTED:'等待执行',RUNNING:'执行中',FAILED:'失败',SUCCEEDED:'已完成'},
    phases:{requirements:'需求',architecture:'方案',implementation:'执行',testing:'验证',operations:'成果'},
    offline:'连接中断，无法读取任务',dates:'结束日期早于开始日期',failure:'无法读取当前范围，请刷新或重置筛选',
    all:'全部',title:'工作台',status:'状态',from:'开始日期',until:'结束日期',reset:'重置',refresh:'刷新',
    info:'按任一次执行的时间筛选，列表显示当前执行时间。时区',busy:'正在读取任务…',
    partial:'部分来源不可用，仅显示可确认的任务。',empty:'当前筛选下没有任务',pages:'工作台分页',
    prev:'上一页',next:'下一页',page:(n:number)=>'第 '+n+' 页',
    count:(shown:number|null,total:number|null)=>(shown??'…')+' / '+(total??'…')+' 项任务',
    waitingReasons:{
      DEPENDENCY:'等待上游',APPROVAL:'等待审批',REVIEW:'等待复核',AUTHORITY:'等待授权',
      STALE:'输入已变更，等待核对',RECONCILE:'待核对原操作',NOTES_ONLY:'仅保存摘要，未执行',
      DELETED:'任务已移除',INPUT:'输入待补齐',NO_PROGRESS:'无进展，等待处理',
      NO_REQUEST:'缺少执行请求',RUN_AUTHORITY:'等待执行授权'
    }
  },
  en:{
    columns:['Project','Version','Phase','Task','Progress','Started','Completed'],
    statuses:{CANCELLED:'Cancelled',REQUESTED:'Waiting',RUNNING:'Running',FAILED:'Failed',SUCCEEDED:'Completed'},
    phases:{requirements:'Requirements',architecture:'Design',implementation:'Execution',testing:'Validation',operations:'Outputs'},
    offline:'Offline. Tasks are unavailable.',dates:'End date precedes start date.',failure:'Tasks unavailable. Refresh or reset filters.',
    all:'All',title:'Workbench',status:'Status',from:'From',until:'Until',reset:'Reset',refresh:'Refresh',
    info:'Dates match any attempt. The table shows the current attempt. Time zone',busy:'Loading tasks…',
    partial:'Some sources are unavailable. Showing confirmed tasks only.',empty:'No matching tasks.',pages:'Task pages',
    prev:'Previous',next:'Next',page:(n:number)=>'Page '+n,
    count:(shown:number|null,total:number|null)=>(shown??'…')+' / '+(total??'…')+' tasks',
    waitingReasons:{
      DEPENDENCY:'Waiting for upstream',APPROVAL:'Waiting for approval',REVIEW:'Waiting for review',AUTHORITY:'Waiting for authority',
      STALE:'Stale input; needs refresh',RECONCILE:'Reconcile previous operation',NOTES_ONLY:'Notes saved; not executed',
      DELETED:'Task removed',INPUT:'Input required',NO_PROGRESS:'No progress; needs attention',
      NO_REQUEST:'No execution request',RUN_AUTHORITY:'Waiting for run authority'
    }
  }
}

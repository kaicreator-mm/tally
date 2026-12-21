export const messages={
  'zh-CN':{
    columns:['项目','版本','流程','任务','进度','开始时间','完成时间'],
    statuses:{REQUESTED:'等待执行',RUNNING:'执行中',FAILED:'失败',SUCCEEDED:'已完成'},
    phases:{requirements:'需求',architecture:'架构',implementation:'实现',testing:'测试',operations:'运维'},
    offline:'连接中断，无法读取任务',dates:'结束日期早于开始日期',failure:'无法读取当前范围，请刷新或重置筛选',
    all:'全部',title:'工作台',status:'状态',from:'开始日期',until:'结束日期',reset:'重置',refresh:'刷新',
    info:'按任一次执行的时间筛选，列表显示当前执行时间。时区',busy:'正在读取任务…',
    partial:'部分来源不可用，仅显示可确认的任务。',empty:'当前筛选下没有任务',pages:'工作台分页',
    prev:'上一页',next:'下一页',page:(n:number)=>'第 '+n+' 页'
  },
  en:{
    columns:['Project','Version','Phase','Task','Progress','Started','Completed'],
    statuses:{REQUESTED:'Waiting',RUNNING:'Running',FAILED:'Failed',SUCCEEDED:'Completed'},
    phases:{requirements:'Requirements',architecture:'Architecture',implementation:'Implementation',testing:'Testing',operations:'Operations'},
    offline:'Offline. Tasks are unavailable.',dates:'End date precedes start date.',failure:'Tasks unavailable. Refresh or reset filters.',
    all:'All',title:'Workbench',status:'Status',from:'From',until:'Until',reset:'Reset',refresh:'Refresh',
    info:'Dates match any attempt. The table shows the current attempt. Time zone',busy:'Loading tasks…',
    partial:'Some sources are unavailable. Showing confirmed tasks only.',empty:'No matching tasks.',pages:'Task pages',
    prev:'Previous',next:'Next',page:(n:number)=>'Page '+n
  }
}

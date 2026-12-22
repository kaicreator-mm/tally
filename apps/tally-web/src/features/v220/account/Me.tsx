import {Account} from '../settings/Settings.tsx'
import type {Ports} from '../settings/Settings.tsx'
import {taskHref,taskStatusText} from '../workbench/index.ts'
import type {Row as TaskRow} from '../workbench/index.ts'
import {sessionTitle} from '../conversations/index.ts'
import type {Thread} from '../conversations/index.ts'
import {pendingHumanActions,recentSessions} from './index.ts'

export type MePageProps={
 subject:string,name:string,lang:'zh-CN'|'en',
 preferences:{language:'zh-CN'|'en'|null,background:string,agentConcurrency:number},
 ports:Ports,tasks:readonly TaskRow[],sessions:readonly Thread[],
 openSession:(id:string)=>void,settingsHref?:string,sessionsHref?:string,timeZone?:string
}

export function MePage({subject,name,lang,preferences,ports,tasks,sessions,openSession,
 settingsHref='#/settings',sessionsHref='#/sessions',timeZone}:MePageProps){
 const en=lang==='en'
 const pending=pendingHumanActions(tasks)
 const recent=recentSessions(sessions,subject,12)
 const fmt=new Intl.DateTimeFormat(lang,{timeZone,dateStyle:'short',timeStyle:'medium',hour12:false})
 return <section className="account-page" aria-label={en?'My account':'我的'}>
  <dl className="account-identity">
   <div><dt>{en?'User':'用户'}</dt><dd>{name}</dd></div>
   <div><dt>{en?'Account':'账号'}</dt><dd>{subject}</dd></div>
  </dl>
  <nav aria-label={en?'Account links':'账户链接'}>
   <a href={settingsHref}>{en?'Personal settings':'个人设置'}</a>
   <a href={sessionsHref}>{en?'All sessions':'全部会话'}</a>
  </nav>
  <section className="account-pending">
   <h2>{en?'Waiting for me':'待我处理'}</h2>
   {pending.length===0?<p>{en?'No tasks currently need your attention.':'当前没有待确认或受阻任务。'}</p>:
    <ul>{pending.map(row=>{
     const task=row.name?row.key.taskId+' · '+row.name:row.key.taskId
     const label=[row.projectName,row.canonicalVersion,task].filter(Boolean).join(' · ')
     return <li key={taskHref(row.key)}>
      <a href={taskHref(row.key)}>{label}</a>{' · '}<span>{taskStatusText(row,lang)}</span>
     </li>
    })}</ul>}
  </section>
  <section className="account-recent">
   <h2>{en?'Recent sessions':'最近会话'}</h2>
   {recent.length===0?<p>{en?'No sessions yet.':'暂无会话。'}</p>:
    <ul>{recent.map(row=><li key={row.id}>
     <button type="button" onClick={()=>openSession(row.id)}>{sessionTitle(row)}</button>
     {' · '+fmt.format(new Date(row.updated))}
    </li>)}</ul>}
  </section>
  <Account ports={ports} lang={lang} background={preferences.background} agentConcurrency={preferences.agentConcurrency}
   key={JSON.stringify([preferences.language,preferences.background,preferences.agentConcurrency])}/>
 </section>
}

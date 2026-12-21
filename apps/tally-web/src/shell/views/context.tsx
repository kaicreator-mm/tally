// What every view of the shell reads: the controller and its state, and the language of the page.
import {createContext,useContext,useSyncExternalStore} from 'react'
import {translate} from '../../i18n/v220/W01/index.ts'
import type {Locale} from '../../i18n/v220/W01/index.ts'
import type {Shell,ShellState} from '../index.ts'

type Held={shell:Shell,locale:Locale}
export const ShellContext=createContext<Held|null>(null)

export function useShell():Shell{
  const held=useContext(ShellContext)
  if(held===null)throw new Error('a view of the shell renders inside App')
  return held.shell
}
export function useShellState():ShellState{
  const shell=useShell()
  return useSyncExternalStore(shell.subscribe,shell.getState,shell.getState)
}
export function useT():(key:string,params?:Record<string,string|number>)=>string{
  const held=useContext(ShellContext)
  const locale=held===null?'zh-CN':held.locale
  return (key,params)=>translate(locale,key,params)
}

// A failure is named by its code and its trace. What a server happened to say is never shown.
export function failureText(failure:{kind:string,code:string,status?:number,traceId?:string,retryable?:boolean},t:(key:string,params?:Record<string,string|number>)=>string):string{
  if(failure.code==='AUTH_FAILED')return t('login.failed')
  if(failure.code==='FIRST_RUN_CLOSED')return t('login.firstRunClosed')
  const named=failure.kind==='http'?`${failure.code} · ${t('common.trace',{trace:failure.traceId??''})}`:failure.code
  return failure.kind==='offline'?t('offline.title'):named
}

// SessionGuard: what the page shows while there is no session. A first start offers the first account;
// a host with accounts offers the sign-in; a host that cannot be reached, or answers outside the
// contract, says so and offers to try again. A failed sign-in keeps the name that was typed and never
// the password, and says one thing for an unknown account and a wrong password.
import {useEffect,useRef,useState,type FormEvent,type ReactNode} from 'react'
import type {Failure} from '../../client/http.ts'
import {failureText,useShell,useShellState,useT} from './context.tsx'

export function SessionGuard({children}:{children:ReactNode}){
  const state=useShellState()
  if(state.session.phase==='signed-in')return <>{children}</>
  switch(state.session.phase){
    case 'anonymous':return <LoginView/>
    case 'offline':return <OfflineView/>
    case 'unavailable':return <UnavailableView failure={state.session.failure}/>
    default:return <main id="w01-main" className="w01-main" tabIndex={-1}><p className="w01-status" role="status">…</p></main>
  }
}

export function LoginView(){
  const shell=useShell(),state=useShellState(),t=useT()
  const [busy,setBusy]=useState(false)
  const nameField=useRef<HTMLInputElement>(null)
  const setup=state.session.phase==='anonymous'&&state.session.entry==='setup'
  const refused=state.login.failure
  // The keyboard starts at the name, and comes back to it after a refused sign-in.
  useEffect(()=>{nameField.current?.focus()},[refused])
  const submit=(event:FormEvent<HTMLFormElement>)=>{
    event.preventDefault()
    const form=event.currentTarget
    const field=(name:string)=>(form.elements.namedItem(name) as HTMLInputElement|null)?.value??''
    const name=field('name'),password=field('password')
    // The password is used once, here, and leaves the page with the request.
    form.reset()
    setBusy(true)
    void shell.login(name,password,setup).then(()=>setBusy(false))
  }
  return <main id="w01-main" className="w01-main w01-guard" tabIndex={-1}>
    <form className="w01-login" onSubmit={submit} aria-labelledby="w01-login-title">
      <h1 id="w01-login-title">{setup?t('login.setup'):t('login.title')}</h1>
      <p className="w01-subtitle">{t('login.subtitle')}</p>
      {setup&&<p className="w01-note">{t('login.setup.note')}</p>}
      {refused&&<p className="w01-error" role="alert">{failureText(refused,t)}</p>}
      <label htmlFor="w01-name">{t('login.name')}</label>
      <input ref={nameField} id="w01-name" name="name" autoComplete="username" defaultValue={state.login.name} required/>
      <label htmlFor="w01-password">{t('login.password')}</label>
      <input id="w01-password" name="password" type="password" autoComplete={setup?'new-password':'current-password'}
        minLength={setup?8:undefined} required/>
      <button type="submit" disabled={busy||state.login.pending}>{setup?t('login.setup.submit'):t('login.submit')}</button>
      <p className="w01-hint">{t('login.hint')}</p>
    </form>
  </main>
}

function Retry(){
  const shell=useShell(),t=useT()
  return <button type="button" onClick={()=>shell.retry()}>{t('common.retry')}</button>
}
// A view that stands alone: the keyboard starts where the view begins.
function Guard({children}:{children:ReactNode}){
  const main=useRef<HTMLElement>(null)
  useEffect(()=>{main.current?.focus()},[])
  return <main ref={main} id="w01-main" className="w01-main w01-guard" tabIndex={-1}>{children}</main>
}
function OfflineView(){
  const t=useT()
  return <Guard>
    <section className="w01-login">
      <h1>{t('offline.title')}</h1>
      <p className="w01-note">{t('offline.note')}</p>
      <Retry/>
    </section>
  </Guard>
}
function UnavailableView({failure}:{failure:Failure}){
  const t=useT()
  return <Guard>
    <section className="w01-login">
      <h1>{t('unavailable.title')}</h1>
      <p className="w01-error" role="alert">{failureText(failure,t)}</p>
      <p className="w01-note">{t('unavailable.note')}</p>
      <Retry/>
    </section>
  </Guard>
}

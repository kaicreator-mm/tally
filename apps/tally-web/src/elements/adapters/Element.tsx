import {useLayoutEffect,useRef,useState} from 'react'
import {controlledMount} from '../r7/ui/lifecycle.mjs'
type Mount<T>=(host:HTMLElement,model:T,current:()=>boolean)=>{update:(value:T)=>string|void,destroy:()=>void}
export function Element<T>({identity,mount,model,failure}:{identity:string,mount:Mount<T>,model:T,failure:string}){
 const ref=useRef<HTMLDivElement>(null)
 const api=useRef<ReturnType<typeof controlledMount<T>>>()
 const [error,setError]=useState(false)
 useLayoutEffect(()=>{
  const adapter=controlledMount<T>(ref.current!,mount)
  api.current=adapter
  return ()=>{api.current=undefined;adapter.destroy()}
 },[mount])
 useLayoutEffect(()=>{setError(api.current?.update(identity,model)==='invalid')},[mount,identity,model])
 return <>{error&&<p role="alert">{failure}</p>}<div className="r9-element" ref={ref}/></>
}

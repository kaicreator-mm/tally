import {useEffect,useRef} from 'react'
import {mountProgress} from '../../../elements/r105/ui/progress.mjs'

// The HTTP write has no cancellation contract. Only show indeterminate progress.
export function Saving({label}:{label:string}){
 const host=useRef<HTMLDivElement>(null)
 useEffect(()=>{
  const element=host.current!
  const progress=mountProgress(element)
  progress.update('save',{label,status:'running'})
  const status=element.querySelector('[role=status]')
  if(status)status.textContent=label
  return ()=>progress.destroy()
 },[label])
 return <div className="eng-saving" ref={host}/>
}

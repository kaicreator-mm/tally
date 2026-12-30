import {useEffect,useRef} from 'react'
import {mountProgress} from '../../../elements/r107/ui/progress.mjs'

// The HTTP write has no cancellation contract. Only show indeterminate progress.
export function Pending({label}:{label:string}){
 const host=useRef<HTMLDivElement>(null)
 useEffect(()=>{
  const element=host.current!
  const progress=mountProgress(element)
  progress.update('operation',{label,status:'running'})
  const status=element.querySelector('[role=status]')
  if(status)status.textContent=label
  return ()=>progress.destroy()
 },[label])
 return <div className="ux-pending" ref={host}/>
}

export function Feedback({pending,problem,message}:{pending?:string,problem?:string,message?:string}){
 if(pending)return <Pending label={pending}/>
 if(problem)return <p className="ux-feedback" role="alert">{problem}</p>
 if(message)return <p className="ux-feedback" role="status">{message}</p>
 return null
}

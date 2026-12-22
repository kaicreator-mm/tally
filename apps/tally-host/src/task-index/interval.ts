// The local day as a UTC half-open interval. A date is judged by the calendar of a zone, never by
// a fixed offset: the day a zone changes its clock is 23 or 25 hours long. Anything that is not a
// date or not a zone is invalid input, named where it is wrong.
import type {Result} from '../../../../packages/tally-contracts/src/index.ts'

export type Interval={from:string|null,until:string|null}
export type Dates={from:unknown,until:unknown}
type Problem={ok:false,error:{code:'INVALID_INPUT',path:string,retryable:false}}
const DATE=/^(\d{4})-(\d{2})-(\d{2})$/
const OFFSET=/^GMT(?:([+-])(\d{2}):(\d{2}))?$/
const problem=(path:string):Problem=>({ok:false,error:{code:'INVALID_INPUT',path,retryable:false}})

// The zone's offset from UTC at an instant, in milliseconds: local time is UTC plus it.
export function zoneOffset(utc:number,timeZone:string):number{
  const named=new Intl.DateTimeFormat('en-US',{timeZone,timeZoneName:'longOffset'}).formatToParts(new Date(utc))
    .find(item=>item.type==='timeZoneName')?.value??'GMT'
  const match=OFFSET.exec(named) as RegExpExecArray|null
  if(match===null)throw new Error('a zone offset that is not one: '+named)
  const size=(Number(match[2]??0)*60+Number(match[3]??0))*60000
  return match[1]==='-'?-size:size
}
// Whether the runtime knows the zone.
export const knownZone=(timeZone:unknown):timeZone is string=>{
  if(typeof timeZone!=='string'||timeZone.length===0||timeZone.length>64)return false
  try{new Intl.DateTimeFormat('en-US',{timeZone});return true}catch{return false}
}
// The parts of a calendar date, or null for anything that is not one. The day must exist: the
// 30th of February is not a date.
function dayOf(input:unknown):{y:number,m:number,d:number}|null{
  if(typeof input!=='string')return null
  const match=DATE.exec(input) as RegExpExecArray|null
  if(match===null)return null
  const y=Number(match[1]),m=Number(match[2]),d=Number(match[3])
  const date=new Date(Date.UTC(y,m-1,d))
  return date.getUTCFullYear()===y&&date.getUTCMonth()===m-1&&date.getUTCDate()===d?{y,m,d}:null
}
// The instant of local midnight that starts a date in a zone. The offset is read at the instant
// being converted and again at the answer, since a zone may change its clock at midnight.
export function midnightOf(input:unknown,timeZone:unknown):Result<string>{
  const day=dayOf(input)
  if(day===null)return problem('date')
  if(!knownZone(timeZone))return problem('timeZone')
  const wall=Date.UTC(day.y,day.m-1,day.d)
  // A transition can skip midnight or repeat it. Locate the first instant of the local date.
  let low=wall-36*3600000,high=wall+36*3600000
  while(high-low>1){
    const t=low+Math.floor((high-low)/2)
    if(t+zoneOffset(t,timeZone)>=wall)high=t
    else low=t
  }
  return {ok:true,value:new Date(high).toISOString()}
}

// The interval two dates bound: from the midnight that starts the first in the zone to the midnight
// that starts the day after the last. A date left out leaves its side open. The last day cannot
// end before the first begins.
export function intervalOf(dates:Dates,timeZone:unknown):Result<Interval>{
  const stated={from:dates.from!==null&&dates.from!==undefined,until:dates.until!==null&&dates.until!==undefined}
  if((stated.from||stated.until)&&!knownZone(timeZone))return problem('timeZone')
  const zone=timeZone as string
  const from=stated.from?midnightOf(dates.from,zone):null
  if(from!==null&&!from.ok)return problem('from')
  const last=stated.until?dayOf(dates.until):null
  if(stated.until&&last===null)return problem('until')
  const after=last===null?null:new Date(Date.UTC(last.y,last.m-1,last.d+1)).toISOString().slice(0,10)
  const until=after===null?null:midnightOf(after,zone)
  if(until!==null&&!until.ok)return problem('until')
  const fromAt=from===null?null:Date.parse(from.value),untilAt=until===null?null:Date.parse(until.value)
  if(fromAt!==null&&untilAt!==null&&untilAt<=fromAt)return problem('until')
  return {ok:true,value:{from:from===null?null:from.value,until:until===null?null:until.value}}
}

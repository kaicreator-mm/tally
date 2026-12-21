// What a caller may ask for and how much may be visited while answering. A question narrows where to
// look (terms, domains, keys, shelves, direction). It has no field that could drop a counterexample,
// raise a qualification or state a verdict: those are the inventory's, not the requester's.
import {attempt,count,list,record,refuse,refuseVerdicts} from './values.ts'
import type {Result} from './values.ts'

export const SURFACES=['keys','titles','nodes'] as const
export type Surface=typeof SURFACES[number]
export const DIRECTIONS=['OUT','IN','BOTH'] as const
export type Direction=typeof DIRECTIONS[number]
export const MAX_TERMS=16,MAX_OWNERS=11,MAX_KEYS=64

export type Question={
  terms?:string[]
  owners?:string[]
  keys?:string[]
  surfaces?:Surface[]
  direction?:Direction
}
export type Budget={maxVisited:number,maxReturned?:number}

function fields(o:Record<string,unknown>,allowed:readonly string[]):void{
  for(const key of Object.keys(o))refuse(allowed.includes(key),'$')
}

export function parseQuestion(x:unknown):Result<Question>{
  return attempt(()=>{
    refuseVerdicts(x,'$')
    const o=record(x,'$')
    fields(o,['terms','owners','keys','surfaces','direction'])
    const question:Question={}
    if(Object.hasOwn(o,'terms')){
      const terms=list(o.terms,'terms',MAX_TERMS)
      question.terms=terms.map(term=>term.toLowerCase())
    }
    if(Object.hasOwn(o,'owners'))
      question.owners=list(o.owners,'owners',MAX_OWNERS).map((owner,i)=>{
        refuse(/^K(0[1-9]|1[01])$/.test(owner),`owners[${i}]`)
        return owner
      })
    if(Object.hasOwn(o,'keys'))question.keys=list(o.keys,'keys',MAX_KEYS)
    if(Object.hasOwn(o,'surfaces'))
      question.surfaces=list(o.surfaces,'surfaces',SURFACES.length).map((surface,i)=>{
        refuse((SURFACES as readonly string[]).includes(surface),`surfaces[${i}]`)
        return surface as Surface
      })
    if(Object.hasOwn(o,'direction')){
      refuse((DIRECTIONS as readonly string[]).includes(o.direction as string),'direction')
      question.direction=o.direction as Direction
    }
    return question
  })
}

export function parseBudget(x:unknown):Result<Budget>{
  return attempt(()=>{
    refuseVerdicts(x,'$')
    const o=record(x,'$')
    fields(o,['maxVisited','maxReturned'])
    refuse(Object.hasOwn(o,'maxVisited'),'$')
    const maxVisited=count(o.maxVisited,'maxVisited')
    if(!Object.hasOwn(o,'maxReturned'))return {maxVisited}
    return {maxVisited,maxReturned:count(o.maxReturned,'maxReturned')}
  })
}

// A requirement intent: what is wanted, from which of the three sources, and which existing
// behaviours it is about. An intent states no expectation, no decision and no approval. Those belong
// to the requirement record (the baseline): text that says what a result should be never sets it.
import {choice,exact,handle,list,record,refuseVerdicts,text,unique} from './values.ts'
import {refuse} from './values.ts'

export const SOURCES=['goal','failure','maintenance'] as const
export type IntentKind=typeof SOURCES[number]
export type Target={projectId:string,versionId:string|null}

type Asked={goal:string,target:Target,about:string[],excludes:string[]}
export type Intent=Asked&(
  |{source:'goal'}
  |{source:'failure',failure:{observed:string}}
  // Maintenance points at the delivered version it maintains, so its target is that version.
  |{source:'maintenance',maintenance:{versionId:string,feedback:string}})

const FIELDS={goal:'source goal target about excludes',failure:'source goal target about excludes failure',
  maintenance:'source goal target about excludes maintenance'} as const

export function parseIntent(x:unknown):Intent{
  refuseVerdicts(x,'intent')
  const o=record(x,'intent')
  const source=choice(o.source,SOURCES,'intent.source')
  const fields=exact(o,FIELDS[source],'intent')
  const target=targetOf(fields.target)
  const about=list(fields.about,64,'intent.about').map((id,at)=>handle(id,`intent.about[${at}]`))
  refuse(about.length>0,'intent.about')
  unique(about,'intent.about')
  const excludes=list(fields.excludes,32,'intent.excludes')
    .map((word,at)=>text(word,300,`intent.excludes[${at}]`))
  const asked:Asked={goal:text(fields.goal,300,'intent.goal'),target,about,excludes}
  if(source==='failure'){
    const failure=exact(fields.failure,'observed','intent.failure')
    return {source,...asked,failure:{observed:text(failure.observed,600,'intent.failure.observed')}}
  }
  if(source==='maintenance'){
    const maintenance=exact(fields.maintenance,'versionId feedback','intent.maintenance')
    refuse(target.versionId===handle(maintenance.versionId,'intent.maintenance.versionId'),'intent.target.versionId')
    return {source,...asked,maintenance:{versionId:target.versionId as string,
      feedback:text(maintenance.feedback,600,'intent.maintenance.feedback')}}
  }
  return {source,...asked}
}

function targetOf(x:unknown):Target{
  const o=exact(x,'projectId versionId','intent.target')
  return {projectId:handle(o.projectId,'intent.target.projectId'),
    versionId:o.versionId===null?null:handle(o.versionId,'intent.target.versionId')}
}

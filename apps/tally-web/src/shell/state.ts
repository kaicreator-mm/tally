// The state of the shell and how each happening changes it. One rule runs through it: whatever was
// read, allowed, armed or confirmed belongs to the scope and the session it was read under. Leaving
// either drops it, and an answer that comes back afterwards finds nothing to land on.
import type {Read} from '../../../../packages/tally-contracts/src/index.ts'
import type {ProjectRef,VersionRef} from '../client/catalog.ts'
import type {Failure} from '../client/http.ts'
import type {Selection} from '../client/keys.ts'
import type {SessionView} from '../client/session.ts'
import {entryOf} from '../client/session.ts'
import type {Route} from './route-port.ts'
import {sameRoute} from './route-port.ts'

export type SessionState=
  |{phase:'checking'}
  |{phase:'anonymous',entry:'setup'|'login'}
  |{phase:'signed-in',session:SessionView}
  |{phase:'offline'}
  |{phase:'unavailable',failure:Failure}
export type LoginState={pending:boolean,name:string,failure:Failure|null}
export type CatalogState={
  phase:'idle'|'loading'|'ready'|'failed'
  projects:ProjectRef[]
  // The versions of the selected project, by project, and which project that is.
  versions:Readonly<Record<string,readonly VersionRef[]>>
  versionsOf:string|null
  loading:boolean
  failure:Failure|null
}
export type ReadEntry={
  generation:number
  // The scope the read was asked under, as a key; an answer for another scope is not applied.
  scope:string
  phase:'loading'|'ready'|'failed'
  value?:Read<unknown>
  failure?:Failure
}
export type Confirmation={objectKey:string,action:string,scope:string}
export type ShellState={
  session:SessionState
  login:LoginState
  catalog:CatalogState
  selection:Selection
  reads:Readonly<Record<string,ReadEntry>>
  // What the host allowed, by scope: it counts for that scope alone.
  allowed:Readonly<Record<string,readonly string[]>>
  // Unsubmitted work, kept for its own object.
  drafts:Readonly<Record<string,unknown>>
  confirmation:Confirmation|null
  route:Route
  // The page to come back to after signing in again.
  returnTo:Route|null
}

export type Action=
  |{type:'SESSION_CHECKING'}
  |{type:'SESSION_OFFLINE'}
  |{type:'SESSION_UNAVAILABLE',failure:Failure}
  |{type:'SESSION_MISSING',entry:'setup'|'login'}
  |{type:'SESSION_OPENED',session:SessionView}
  |{type:'LOGIN_STARTED',name:string}
  |{type:'LOGIN_FAILED',failure:Failure}
  |{type:'LOGIN_INPUT',name:string}
  |{type:'SESSION_CLOSED'}
  |{type:'CATALOG_LOADING'}
  |{type:'CATALOG_LOADED',projects:ProjectRef[]}
  |{type:'CATALOG_FAILED',failure:Failure}
  |{type:'VERSIONS_LOADING',projectId:string}
  |{type:'VERSIONS_LOADED',projectId:string,versions:VersionRef[]}
  |{type:'VERSIONS_FAILED',projectId:string,failure:Failure}
  |{type:'SELECT_PROJECT',projectId:string|null}
  |{type:'SELECT_VERSION',versionId:string|null}
  |{type:'READ_STARTED',key:string,generation:number,scope:string}
  |{type:'READ_APPLIED',key:string,generation:number,scope:string,value:Read<unknown>}
  |{type:'READ_FAILED',key:string,generation:number,scope:string,failure:Failure}
  |{type:'DRAFT_SET',objectKey:string,value:unknown}
  |{type:'DRAFT_CLEARED',objectKey:string}
  |{type:'CONFIRM_ARMED',objectKey:string,action:string,scope:string}
  |{type:'CONFIRM_CLEARED'}
  |{type:'ROUTE_CHANGED',route:Route}

const signedOut=(entry:'setup'|'login',route:Route):ShellState=>({
  session:{phase:'anonymous',entry},
  login:{pending:false,name:'',failure:null},
  catalog:{phase:'idle',projects:[],versions:{},versionsOf:null,loading:false,failure:null},
  selection:{projectId:null,versionId:null},
  reads:{},
  allowed:{},
  drafts:{},
  confirmation:null,
  route,
  returnTo:null,
})

export function initial(route:Route):ShellState{
  return {...signedOut('login',route),session:{phase:'checking'}}
}

// Leaving a scope or a session: what was read, allowed or armed under it goes with it. A draft stays
// with its object until the session ends.
const leave=(state:ShellState,withDrafts=false):ShellState=>({
  ...state,
  reads:{},
  allowed:{},
  confirmation:null,
  ...(withDrafts?{drafts:{}}:{}),
})

export function reduce(state:ShellState,action:Action):ShellState{
  switch(action.type){
    // The session is asked for only while nothing else is held: the answer sets it and nothing more.
    case 'SESSION_CHECKING':
      return state.session.phase==='checking'?state:{...initial(state.route)}
    case 'SESSION_OFFLINE':
      return {...state,session:{phase:'offline'}}
    case 'SESSION_UNAVAILABLE':
      return {...state,session:{phase:'unavailable',failure:action.failure}}
    case 'SESSION_MISSING':{
      if(state.session.phase==='anonymous')
        return state.session.entry===action.entry?state:{...state,session:{phase:'anonymous',entry:action.entry}}
      // The page comes back after signing in; what was held belonged to the session that ended.
      const back=state.session.phase==='signed-in'?state.route:null
      return {...signedOut(action.entry,state.route),returnTo:back}
    }
    case 'SESSION_OPENED':
      return {...state,session:{phase:'signed-in',session:action.session},login:{pending:false,name:'',failure:null}}
    case 'LOGIN_STARTED':
      return {...state,login:{pending:true,name:action.name,failure:null}}
    case 'LOGIN_FAILED':
      return {...state,login:{pending:false,name:state.login.name,failure:action.failure},
        session:{phase:'anonymous',entry:entryOf(action.failure)??'login'}}
    case 'LOGIN_INPUT':
      return state.login.pending?state:{...state,login:{...state.login,name:action.name,failure:null}}
    case 'SESSION_CLOSED':
      return signedOut('login',state.route)

    case 'CATALOG_LOADING':
      return {...state,catalog:{...state.catalog,phase:'loading',loading:true,failure:null}}
    case 'CATALOG_LOADED':
      return {...state,catalog:{...state.catalog,phase:'ready',projects:action.projects,loading:false,failure:null}}
    case 'CATALOG_FAILED':
      return {...state,catalog:{...state.catalog,phase:'failed',projects:[],loading:false,failure:action.failure}}
    case 'VERSIONS_LOADING':
      return {...state,catalog:{...state.catalog,versionsOf:action.projectId,loading:true,failure:null}}
    case 'VERSIONS_LOADED':
      if(state.catalog.versionsOf!==action.projectId)return state
      return {...state,catalog:{...state.catalog,loading:false,failure:null,
        versions:{[action.projectId]:action.versions}}}
    case 'VERSIONS_FAILED':{
      if(state.catalog.versionsOf!==action.projectId)return state
      const {failure}=action
      // A project that cannot be read any more is not one the subject holds: it is left, now.
      if(failure.kind==='http'&&failure.status===404)
        return {...leave(state),selection:{projectId:null,versionId:null},
          catalog:{...state.catalog,loading:false,versions:{},versionsOf:null,failure}}
      return {...state,catalog:{...state.catalog,loading:false,failure}}
    }

    case 'SELECT_PROJECT':{
      if(action.projectId!==null&&!state.catalog.projects.some(project=>project.projectId===action.projectId))return state
      if(state.selection.projectId===action.projectId)return state
      return {...leave(state),selection:{projectId:action.projectId,versionId:null},
        catalog:{...state.catalog,versions:{},versionsOf:action.projectId,failure:null}}
    }
    case 'SELECT_VERSION':{
      const {projectId}=state.selection
      if(projectId===null)return state
      if(action.versionId===null)
        return state.selection.versionId===null?state:{...leave(state),selection:{projectId,versionId:null}}
      if(!(state.catalog.versions[projectId]??[]).some(version=>version.versionId===action.versionId))return state
      if(state.selection.versionId===action.versionId)return state
      return {...leave(state),selection:{projectId,versionId:action.versionId}}
    }

    case 'READ_STARTED':{
      // A refresh keeps what the same scope had, under the new generation, until it is answered.
      const current=state.reads[action.key]
      const kept=current!==undefined&&current.scope===action.scope&&current.value!==undefined?{value:current.value}:{}
      return {...state,reads:{...state.reads,[action.key]:{generation:action.generation,scope:action.scope,phase:'loading',...kept}}}
    }
    case 'READ_APPLIED':{
      const current=state.reads[action.key]
      // Superseded on the way, or asked under a scope that was left: it lands on nothing.
      if(current===undefined||current.generation!==action.generation||current.scope!==action.scope)return state
      const held=state.allowed[action.scope]??[]
      return {...state,
        reads:{...state.reads,[action.key]:{generation:action.generation,scope:action.scope,phase:'ready',value:action.value}},
        allowed:{...state.allowed,[action.scope]:[...new Set([...held,...action.value.allowedActions])]}}
    }
    case 'READ_FAILED':{
      const current=state.reads[action.key]
      if(current===undefined||current.generation!==action.generation||current.scope!==action.scope)return state
      // What the same scope had before a failed refresh is still what it had; the failure is named beside it.
      const kept=current.value!==undefined?{value:current.value}:{}
      return {...state,reads:{...state.reads,[action.key]:{generation:action.generation,scope:action.scope,phase:'failed',
        failure:action.failure,...kept}}}
    }

    case 'DRAFT_SET':
      return {...state,drafts:{...state.drafts,[action.objectKey]:action.value}}
    case 'DRAFT_CLEARED':
      return {...state,drafts:Object.fromEntries(Object.entries(state.drafts).filter(([key])=>key!==action.objectKey))}
    case 'CONFIRM_ARMED':
      return {...state,confirmation:{objectKey:action.objectKey,action:action.action,scope:action.scope}}
    case 'CONFIRM_CLEARED':
      return state.confirmation===null?state:{...state,confirmation:null}
    case 'ROUTE_CHANGED':
      return sameRoute(state.route,action.route)&&state.returnTo===null?state:{...state,route:action.route,returnTo:null}
  }
}

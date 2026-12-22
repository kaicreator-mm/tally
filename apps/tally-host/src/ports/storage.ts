// Storage ports for the session and project tables. H02 gives them SQLite behind migrations that
// each module registers; H01 only names them and injects. A method may return a value or a promise
// for it; the host awaits either way.
import type {Id,Receipt} from '../../../../packages/tally-contracts/src/index.ts'

export type Maybe<T>=T|Promise<T>
export type Access='read'|'write'

export type Account={accountId:Id,name:string,passwordHash:string,roles:readonly Id[],sessionEpoch:number,createdAt:string}
export type SessionRecord={sessionId:Id,token:string,accountId:Id,csrfToken:string,createdAt:string,expiresAt:string,epoch:number}
export type Binding={repoId:Id,rootRef:Id,executor:Id,environment:Id,revision:number,boundBy:Id,boundAt:string}
export type ProjectRecord={projectId:Id,name:string,binding:Binding|null,revision:number,createdBy:Id,createdAt:string}
export type VersionRecord={versionId:Id,projectId:Id,canonicalVersion:string,revision:number,createdBy:Id,createdAt:string}

export interface Accounts {
  empty():Maybe<boolean>
  find(accountId:Id):Maybe<Account|null>
  byName(name:string):Maybe<Account|null>
  // Creates the first account. True only when none existed, as one step.
  claimFirst(account:Account):Maybe<boolean>
}
export interface Sessions {
  find(token:string):Maybe<SessionRecord|null>
  save(session:SessionRecord):Maybe<void>
  // True when the token named a stored session.
  remove(token:string):Maybe<boolean>
}

// A source of project rows cannot be reached. It names the source and nothing about the cause.
export class SourceUnavailable extends Error {
  readonly sourceId:Id
  constructor(sourceId:Id){super('SOURCE_UNAVAILABLE');this.sourceId=sourceId}
}
// A normalized project name already exists: the unique index spoke.
export class DuplicateProject extends Error {}
// A version with this canonical name already exists in the project: the unique index spoke.
export class DuplicateVersion extends Error {}

// The view one write has while it runs. Every method sees the write's own uncommitted state.
export interface WriteTx {
  access(projectId:Id,accountId:Id):Maybe<Access|null>
  project(projectId:Id):Maybe<ProjectRecord|null>
  version(projectId:Id,canonicalVersion:string):Maybe<VersionRecord|null>
  command(actorId:Id,commandId:Id):Maybe<{digest:string,receipt:Receipt}|null>
  insertProject(project:ProjectRecord):Maybe<void>
  // Conditional update by revision. False leaves everything as it was.
  updateProject(projectId:Id,expectedRevision:number,change:(current:ProjectRecord)=>ProjectRecord):Maybe<boolean>
  grant(projectId:Id,accountId:Id,access:Access):Maybe<void>
  // Throws DuplicateVersion when (projectId, canonicalVersion) is taken.
  insertVersion(version:VersionRecord):Maybe<void>
  // The command row is written once per (actorId, commandId), in the transaction of its write.
  record(actorId:Id,commandId:Id,digest:string,receipt:Receipt):Maybe<void>
}
export type WriteOutcome={receipt:Receipt,replayed:boolean}
export type WriteUnit={actorId:Id,commandId:Id,run:(tx:WriteTx)=>Maybe<WriteOutcome>}
export interface Projects {
  // Every source that holds project rows.
  sources():Maybe<Id[]>
  listBySource(sourceId:Id):Maybe<ProjectRecord[]>
  find(projectId:Id):Maybe<ProjectRecord|null>
  versions(projectId:Id):Maybe<VersionRecord[]>
  // The access an account holds right now; null when it holds none.
  access(projectId:Id,accountId:Id):Maybe<Access|null>
  operation(actorId:Id,operationId:Id):Maybe<Receipt|null>
  // Runs one write under the actor and command identity. A throw rolls the whole write back.
  submit(unit:WriteUnit):Maybe<WriteOutcome>
}

export type Repository={repoId:Id,name:string}
export interface Repositories {find(repoId:Id):Maybe<Repository|null>}
export type ApprovedRoot={repoId:Id,rootRef:Id,label:string}
export interface ApprovedRoots {find(repoId:Id,rootRef:Id):Maybe<ApprovedRoot|null>}

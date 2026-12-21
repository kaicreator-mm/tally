// The policy module's reads of the host tables: the access a subject holds on a project now, and the
// project's policy row. The grants are H01's; they are read, never written, here.
import type {Access,Id} from '../ports/index.ts'
import type {Store} from '../storage/store.ts'
import {rowOf} from '../models/index.ts'
import type {PolicyRecord} from './decide.ts'

export const accessOf=(store:Store,projectId:Id,accountId:Id):Access|null=>{
  const row=rowOf(store,'SELECT access FROM grants WHERE project_id = ? AND account_id = ?',[projectId,accountId])
  return row===undefined?null:String(row.access) as Access
}
export const policyRow=(store:Store,projectId:Id):PolicyRecord|null=>{
  const row=rowOf(store,'SELECT record FROM model_policies WHERE project_id = ?',[projectId])
  return row===undefined?null:JSON.parse(String(row.record)) as PolicyRecord
}

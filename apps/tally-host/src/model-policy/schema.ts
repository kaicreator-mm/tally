// The one table of the policy module: a project's model policy, one row per project with a revision
// of its own. Registered by the module; no other module writes here.
import {migration} from '../storage/migrations.ts'
import type {Migration} from '../storage/migrations.ts'

export const MODEL_POLICY:readonly Migration[]=[migration('model-policy/1',tx=>{
  tx.run('CREATE TABLE model_policies(project_id TEXT NOT NULL PRIMARY KEY, revision INTEGER NOT NULL, record TEXT NOT NULL)',[])
})]

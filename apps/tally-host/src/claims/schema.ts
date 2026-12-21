// The tables of the claims module, registered by it. One row per resource that was ever claimed,
// keyed by its exclusivity key: a free resource keeps its row and its generation and has no holder.
// The branch a resource is on is kept beside the key, so that the leases of one branch are read by
// equality and never by a pattern over the keys. One row per claim, one attempt of one request: a
// request delivered again adds nothing. No other module writes here.
import {migration} from '../storage/migrations.ts'
import type {Migration} from '../storage/migrations.ts'

export const CLAIMS:readonly Migration[]=[migration('claims/1',tx=>{
  tx.run('CREATE TABLE claim_leases(resource_key TEXT NOT NULL PRIMARY KEY, branch TEXT NOT NULL, claim_id TEXT,'
    +' generation INTEGER NOT NULL)',[])
  tx.run('CREATE INDEX claim_leases_branch ON claim_leases(branch, resource_key)',[])
  tx.run('CREATE TABLE claims(claim_id TEXT NOT NULL PRIMARY KEY, request_id TEXT NOT NULL, attempt_no INTEGER NOT NULL,'
    +' subject TEXT NOT NULL, state TEXT NOT NULL, expires_at TEXT NOT NULL, record TEXT NOT NULL, UNIQUE(request_id, attempt_no))',[])
  tx.run('CREATE INDEX claims_live ON claims(state, expires_at)',[])
})]

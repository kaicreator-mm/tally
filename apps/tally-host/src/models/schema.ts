// The tables of the profiles module, registered by it: the local service bindings the host approved,
// the CLI models it approved with the trusted executable that serves each, the immutable revisions
// of the profile line, and the check receipts. No other module writes here.
import {migration} from '../storage/migrations.ts'
import type {Migration} from '../storage/migrations.ts'

export const MODELS:readonly Migration[]=[migration('models/1',tx=>{
  tx.run('CREATE TABLE model_bindings(host TEXT NOT NULL, port INTEGER NOT NULL, label TEXT NOT NULL, approved_by TEXT NOT NULL,'
    +' approved_at TEXT NOT NULL, PRIMARY KEY(host, port))',[])
  tx.run('CREATE TABLE model_cli_models(model TEXT NOT NULL PRIMARY KEY, executable TEXT NOT NULL, approved_by TEXT NOT NULL,'
    +' approved_at TEXT NOT NULL)',[])
  tx.run('CREATE TABLE model_profiles(profile_id TEXT NOT NULL, revision INTEGER NOT NULL, config_digest TEXT NOT NULL,'
    +' check_id TEXT, record TEXT NOT NULL, created_by TEXT NOT NULL, created_at TEXT NOT NULL, PRIMARY KEY(profile_id, revision))',[])
  tx.run('CREATE TABLE model_checks(check_id TEXT NOT NULL PRIMARY KEY, subject TEXT NOT NULL, config_digest TEXT NOT NULL,'
    +' passed INTEGER NOT NULL, checked_at TEXT NOT NULL, expires_at TEXT NOT NULL, record TEXT NOT NULL)',[])
  tx.run('CREATE INDEX model_checks_digest ON model_checks(config_digest, expires_at)',[])
})]

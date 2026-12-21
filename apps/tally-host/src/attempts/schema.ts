// The tables of the attempts module, registered by it. One row per run: its identity is the
// request and the attempt number, and its id; the record is the contract's Attempt as last stated.
// One row per resource of a run, in the namespace of its group: a log by stream and number, a
// commit by repository and commit, an artifact or a diagnostic by its ref, a context entry by its
// ref. The namespace is unique within a run, which is the deduplication; the position is the order
// of appending over every run. No other module writes here.
import {migration} from '../storage/migrations.ts'
import type {Migration} from '../storage/migrations.ts'

export const ATTEMPTS:readonly Migration[]=[migration('attempts/1',tx=>{
  tx.run('CREATE TABLE attempts(attempt_id TEXT NOT NULL PRIMARY KEY, request_id TEXT NOT NULL, attempt_no INTEGER NOT NULL,'
    +' subject TEXT NOT NULL, project_id TEXT NOT NULL, version_id TEXT NOT NULL, phase TEXT NOT NULL, task_id TEXT,'
    +' finished INTEGER NOT NULL, record TEXT NOT NULL, created_at TEXT NOT NULL, UNIQUE(request_id, attempt_no))',[])
  tx.run('CREATE INDEX attempts_task ON attempts(project_id, version_id, phase, task_id, attempt_no)',[])
  tx.run('CREATE TABLE attempt_resources(position INTEGER PRIMARY KEY, attempt_id TEXT NOT NULL, namespace TEXT NOT NULL,'
    +' kind TEXT NOT NULL, ref_id TEXT, ref TEXT, stream TEXT, seq INTEGER, extra TEXT NOT NULL, size INTEGER, created_at TEXT NOT NULL,'
    +' UNIQUE(attempt_id, namespace))',[])
  tx.run('CREATE INDEX attempt_resources_ref ON attempt_resources(ref_id)',[])
  tx.run('CREATE INDEX attempt_resources_logs ON attempt_resources(attempt_id, stream, seq)',[])
})]

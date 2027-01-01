# R11-A01 Mutation Matrix

All inputs are synthetic. Source identity: `bbeff878254031bd6aa69a58e6a95fdd046bafd2`.

| Field / condition | Expected | Actual |
|---|---|---|
| Equivalent object key order | Same SourceLock | PASS |
| Equivalent artifact/purpose/role/direction set order | Same normalized DTO and SourceLock | PASS |
| Project version | Changes SourceLock | PASS |
| Authorized purpose view | Changes SourceLock | PASS |
| Sample-family digest | Changes SourceLock | PASS |
| Artifact content SHA | Changes SourceLock | PASS |
| Task version | Changes RunLock | PASS |
| Tokenizer SHA | Changes RunLock | PASS |
| Base model SHA | Changes RunLock | PASS |
| Recipe digest | Changes RunLock | PASS |
| Seed | Changes RunLock | PASS |
| Optimization-step budget | Changes RunLock | PASS |
| Duplicate JSON key | Rejected before JSON.parse collapse | PASS |
| NaN / Infinity | Rejected; never serialized as null | PASS |
| Unknown schemaVersion | Rejected | PASS |
| Empty roles or blank artifact role | Rejected | PASS |
| Surplus attribute | Rejected | PASS |
| Cross-project/version ArtifactPin | Rejected | PASS |
| Checkpoint shard order | Preserved and bound into manifest | PASS |
| Compare sample order | Preserved, never normalized as a set | PASS |
| Same-lease device UUID substitution | CONFLICT | PASS |
| Declared role/purpose without ArtifactPin | Rejected | PASS |
| RunEvent effect not derived from TaskKey/graphRevision/attempt | Rejected | PASS |
| Progress after terminal or LOST without RESUMED | CONFLICT | PASS |
| Attempt zero | Rejected | PASS |
| Same RunLock for both comparison arms | Rejected | PASS |
| Unequal token budget with ranked arm | Rejected | PASS |
| Missing/zero/mismatched shard byte sizes | Rejected | PASS |
| INCOMPLETE without explicit reason | Rejected | PASS |
| Duplicate keys at any DTO JSON entry | Rejected | PASS |
| R10 legacy-plan digest | Bound into new RunSpec without old-plan writes | PASS |
| Terminal/step conflict across a sequence gap | CONFLICT before READ_REQUIRED | PASS |
| LOST terminal event without evidence | CONFLICT; evidenced terminal accepted | PASS |
| Previously locked v1 DTO | Readable byte-for-byte; wrong lock rejected | PASS |
| Same RunEvent content | IDEMPOTENT | PASS |
| Same sequence with different content | CONFLICT | PASS |
| Missing event sequence | READ_REQUIRED from next sequence | PASS |
| Next monotone event | ACCEPTED | PASS |
| Missing optimizer / empty shards | Rejected | PASS |
| Malformed or valid-hex substituted shard | Rejected by shape / manifest | PASS |
| DEV copied over RETENTION | Rejected | PASS |
| Zero failure denominator | Rejected | PASS |
| False overall winner | Rejected | PASS |
| Unequal budgets with ranked arm | Rejected | PASS |
| FULL_CPU_REPLAY without input | Rejected | PASS |
| Missing directions | Rejected | PASS |

Canonical snapshots: SourceLock `22d0d242ff045efd81b651822042757e5f0e81a878769b4fcfeadde10ae377e1`; RunLock `157c8441d41d7227d43333d3d4dafcbebd63c4034e1a3aa4598de7ecee936d02`. The pure TypeScript SHA-256 matched Node `createHash` over the same canonical JSON values.

# R11-C01 Review Checklist (remediation r2)

- [ ] Review exact source `832bfa7b93ed022c0dc13c439a229708fa082cd9`, tree `4cba02cdd5ed1a167196338a231388c321d21e1f`, not this evidence commit.
- [ ] Confirm all product writes stay inside the C01 write set and evidence is a separate commit; prior failures remain retained.
- [ ] P1-1: verify identity/cancel/tree/confirmExit use Host SQLite persisted identity only; disk tamper logs IDENTITY_DRIFT but never overwrites DB or redirects cancel; cancel kills only DB-bound OS-birth-verified controlled tree; victim in C01-08 survives.
- [ ] P1-2: verify domain-attempt/no-worker-row, worker-row/no-launch and exit-before-identity windows reconcile to failed, clear lease and advance nextAttempt; direct confirmWorkerFailure no-worker path works.
- [ ] P2: verify missing/mismatched outcome leaseEpoch rejected; real OS tree members/orphans/kill tree and confirmExit orphan block (C01-13); accepted running/waiting returned without unknown/409; File NOT_DIRECTORY 409; authorize hook; missing lease fail-closed; real RunSpec key/inputs/runLock/stepBudget binding.
- [ ] CI: confirm source-only `verify.mjs --ci` and clean Linux no-Host-SDK R11 source 37/37 pass; no CI workflow, script, manifest or lockfile change.
- [ ] Re-run C01 13/13, R11 full 37/37 + Web 184/184 + build, R10 36/36 + typechecks, A02 38/38, runtime gate on Node 24.
- [ ] Confirm no GPU/private corpus/sealed Test/production access and no V01/Z01/Release claim.
- [ ] Record independent review findings and exact-SHA Woodpecker result separately.

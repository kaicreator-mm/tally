# R11-C01 Review Checklist (remediation r3)

- [ ] Review exact source `cec5fa0c8fb65ecd7d41e90ee779b220ecb8a885`, tree `dcf881c5bcc7e7a7c836e9347cf5bbc845278d4d`, not this evidence commit.
- [ ] Confirm all product writes stay inside C01 write set; evidence is separate; prior failure commits remain retained.
- [ ] P1-1: identity/cancel/tree/confirmExit use Host SQLite persisted identity only; disk drift logged, never overwrites/redirects; cancel kills only DB-bound OS-birth-verified controlled tree.
- [ ] P1-2: domain/no-worker, submitted/no-launch, exit-before-identity reconcile only with real proof; launch receipt/launcher failure never marks failed or releases until resolveLaunch+treeOf confirms exit; unconfirmed stays unknown with lease.
- [ ] Incremental P1: C01-14 forces receipt write failure after spawn; worker identity remains discoverable, launch birth is real osBirthMs, lease held, domain unknown, second project on same device blocked, confirmExit false; C01-15 forces failed row with live tree and verifies observe/confirmExit do not short-circuit; C01-16 verifies launches only in r11-worker/2 and r11-worker/1 unchanged.
- [ ] P2: mandatory outcome leaseEpoch; real OS tree/orphans/kill tree; accepted waiting/running without unknown/409; File NOT_DIRECTORY 409; authorize hook with no inFlight leak; missing lease guard; real RunSpec key/inputs/runLock/stepBudget binding.
- [ ] CI: source-only Linux no-Host-SDK R11 source 40/40; no CI/scripts/manifest/lock change.
- [ ] Re-run C01 16/16, R11 full 40/40 + Web 184/184 + build, R10 36/36 + typechecks, A02 38/38, runtime gate on Node 24.
- [ ] Confirm no GPU/private corpus/sealed Test/production access and no V01/Z01/Release claim.
- [ ] Record independent review findings and exact-SHA Woodpecker result separately.

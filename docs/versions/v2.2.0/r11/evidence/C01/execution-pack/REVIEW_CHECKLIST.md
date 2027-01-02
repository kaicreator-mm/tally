# R11-C01 Review Checklist

- [ ] Review exact source `f934cf59b46602a96b743f012feb32a508dbda01`, tree `5f0c1f92200d2ea593307fd79a4425923ebe1911`, not this evidence commit.
- [ ] Confirm all product writes stay inside the C01 write set and evidence is a separate commit.
- [ ] Confirm `executeOnce`, `nextAttempt`, `checkpointBinding`, `cancelObserved` semantics are reused; preflight only runs before a new attempt row is inserted.
- [ ] Confirm physical-device exclusivity is not derived from project scope; active worker row/lease and unique device constraint block two projects on one device.
- [ ] Confirm Host restart observes the durable effect before submit and never allocates a new attempt; only one SUBMIT appears.
- [ ] Confirm expired lease logs reconciliation only, does not delete the lease/worker or permit preemption; external occupancy creates no identity and records EXTERNAL_OCCUPIED.
- [ ] Confirm identity checks reject wrong PID, birth, stale epoch and spoofed port identity; live OS birth is checked for cancel/tree; cancel waits for exit; stale token stop works.
- [ ] Confirm outcome leaseEpoch mismatch in `executeOnce` cannot write a terminal receipt; current epoch completes once.
- [ ] Confirm checkpoint resume requires confirmed exit, matching binding/runLock, validates committed file, starts at committed globalStep and consumes once; third attempt creates no identity.
- [ ] Confirm independent CPU devices use distinct processes and both complete.
- [ ] Re-run C01 7/7, R11 full 31/31 + Web 184/184 + build, R10 36/36 + typechecks, A02 38/38, runtime gate on Node 24.
- [ ] Confirm no lockfile or manifest change, no GPU/private corpus/sealed Test/production access, and no V01/Z01/Release claim.
- [ ] Record independent review findings and exact-SHA Woodpecker result separately.

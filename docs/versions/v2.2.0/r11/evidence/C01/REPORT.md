# R11-C01 Implementation Evidence (remediation r3)

- Issue/Claim: #790 / comment `8297580167`.
- Base: `796109fbe8d65eca8878c380c81cccf7c06eba9b` / tree `fa06378dcac8e41396494f5b4140bbe2fc0ef622`.
- Historical source/evidence (retained): `f934cf59...`/`727682c3...` and `832bfa7b...`/`32de72ed...`; original Woodpecker #1174 FAIL and both review FAILs are retained in `FAILURE_MATRIX.yaml`/`REVIEW_REMEDIATION.md`/`ci-1174-failure.txt`.
- Current source/test SHA: `cec5fa0c8fb65ecd7d41e90ee779b220ecb8a885` / tree `dcf881c5bcc7e7a7c836e9347cf5bbc845278d4d`.
- ADS: 4.18.0 `2c395c55569fe2edf3f4135f12d3d069e526d0b7`; F1 bounded implementation. Predecessor R11-A01 `c85825ecb01c5066484db2241b60354534ca3921` merged at base.

## Remediation summary (incremental round 2)

- Launch failure after spawn no longer marks failed/releases: launcher emits exit 10 pre-spawn / 12 spawned-but-receipt-failed; Host writes DISPATCH, resolves launch receipt or live OS-birth-verified worker identity, records real osBirthMs in launches, persists discoverable DB identity, and verifies the real OS process tree before any failed transition. Unconfirmed stays unknown with lease/device held; same-device second project is rejected (C01-14).
- Failed rows no longer short-circuit: observe and confirmExit verify the real process tree (DB identity, launch receipt, discoverable live identity) before terminal result; C01-15 proves confirmExit false/observe unknown while live and true/failed only after real exit.
- `r11_worker_launches` moved to additive migration `r11-worker/2`; published `r11-worker/1` unchanged (C01-16).
- In-flight launch guard is authorization-safe and leak-tested (C01-10); empty dead branch and tautological assertion removed; launch/kill tree scans optimized with final rescan verification.

## Validation

| Check | Exit | Discovered | Pass | Fail | Skip |
|---|---:|---:|---:|---:|---:|
| `node --experimental-strip-types --test "tests/v220/nodes/R11/C01/*.test.mjs"` | 0 | 16 | 16 | 0 | 0 |
| `node scripts/v220/verify.mjs --task R11` | 0 | 40 | 40 | 0 | 0 |
| Web suite inside R11 target | 0 | 184 | 184 | 0 | 0 |
| Production Web build | 0 | N/A | PASS | 0 | N/A |
| Linux clean copy without host node_modules: `node scripts/v220/verify.mjs --task R11 --source` | 0 | 40 | 40 | 0 | 0 |
| `node scripts/v220/verify.mjs --task R10` | 0 | 36 | 36 | 0 | 0 |
| `apps/tally-host` typecheck (`tsc --noEmit`) | 0 | N/A | PASS | 0 | N/A |
| `packages/tally-contracts` typecheck | 0 | N/A | PASS | 0 | N/A |
| `node scripts/v220/verify.mjs --task A02` | 0 | 38 | 38 | 0 | 0 |
| `node scripts/v220/runtime-gate.mjs` | 0 | N/A | `ok=true, findings=[]` | 0 | N/A |
| `git diff --check` | 0 | N/A | PASS | 0 | N/A |

Runtime: Node 24.21.0, npm 11.19.0, pnpm 10.34.5, Windows 10.0.26300 x64; Linux container Node 24.21.0 without Host SDK. No manifest/lock changes; generated pnpm lockfiles removed.

## Evidence

- `fault-timeline.json`, `lease-log.json`, `process-checks.json`: 15 scenario snapshots (16 tests; C01-16 is pure migration assertion), including `c01-14-launch-receipt-failure.json` and `c01-15-failed-row.json`.
- `ci-1174-failure.txt`, `REVIEW_REMEDIATION.md`: retained failures and remediation mapping.
- `execution-pack/`: JIT six-file pack.
- `results.json`; `SHA256SUMS`.

## Independent review and CI status

- Third-round independent review of source `cec5fa0c8fb65ecd7d41e90ee779b220ecb8a885` / tree `dcf881c5bcc7e7a7c836e9347cf5bbc845278d4d`: **PASS**, P0/P1/P2 = 0, P3 = 4 non-blocking (independent reviewer verdict; not self-signed by the builder).
- Woodpecker #1188 on head `6105e0eb38b8d1fa5c82eb2ae7a7dc0fce011d00`: **CANCELED** — recorded as non-PASS (https://ci.kaicreator.com/repos/12/pipeline/1188/1). Historical #1174 FAIL remains retained in `FAILURE_MATRIX.yaml`/`ci-1174-failure.txt`.
- This final evidence-only commit is pushed to trigger a fresh exact-SHA pipeline; pipeline cancellation is never reported as PASS.

| Review / CI item | Result | Notes |
|---|---|---|
| Independent review round 3 (`cec5fa0c`) | PASS | P0/P1/P2=0, P3=4 non-blocking; independent verdict, not self-signed |
| Woodpecker #1188 (`6105e0eb`) | CANCELED_NOT_PASS | canceled is not PASS; fresh pipeline triggered by this evidence commit |
| Woodpecker #1174 (`727682c3`) | FAIL_RETAINED | source-only CI missing Host SDK; fixed and retained in history |

## Scope and limitations

CPU fixture and temporary SQLite only; real OS process tree for Linux /proc and Windows CIM. Cross-host arbitration and GPU/training remain outside this task. This report does not self-sign the independent verdict or Release PASS; exact-SHA Woodpecker remains to be re-read on the fresh pipeline.

TASK_LEARNING: A launch receipt failure is not proof of process death—discover live OS-birth-verified identity and verify the real tree before releasing a device. Never short-circuit terminal rows without checking OS evidence; keep schema additive with new migration IDs; authorization must precede any in-flight observation window.

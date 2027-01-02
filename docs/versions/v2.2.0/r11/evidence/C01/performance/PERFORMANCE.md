# R11-C01 Windows Process-Tree Performance Optimization

- Task context: R11 total suite `verify.mjs --task R11 --source` 180s Windows timeout; C01 16 tests dominated by per-call PowerShell CIM scans in `process-tree.ts`.
- Integration base after rebase: `6537c1b7ad691792d62c624ec69b632a80be06c9` / tree `21756bbb0a527bfe1937cd85d8b5036ac5a593d4` (`origin/version/v2.2.0`, includes B01 tsc hotfix).
- Baseline source (pre-rebase perf worktree base): `aa7f520c732c053df4729938b01bc323e0d81b29` / tree `7b28773c523bdb5fbe8444f7f40d6319a5e3129e`.
- Optimized source commit: `2e992d73cd83df350cc24db5f747faf5cfdb937b` / tree `1aea96e122a79e1cf1b1a63582425b41e54a1593` (rebased).
- Environment: Node.js v24.21.0, Windows 10.0.26300 x64, Windows PowerShell 5.1 CIM. No test changes; all assertions and fault injections retained.

## Results

| Measurement | Baseline | Optimized | Delta |
|---|---:|---:|---:|
| C01 16 tests (`node --experimental-strip-types --test tests/v220/nodes/R11/C01/*.test.mjs`) | 83,985 ms | 41,454 ms | -42,531 ms (-50.6%) |
| R11 source suite (`node scripts/v220/verify.mjs --task R11 --source`) | 162,109 ms (16+208 tests, 224 total) | 111,295 ms (228/228 after rebase hotfix) | -50,814 ms (-31.3%) |
| CI source (`node scripts/v220/verify.mjs --ci`) | — | 139,804 ms, R11 228/228, `failed=[]`, `CI_SOURCE_CHECKS_PASSED` | PASS < 180s |
| R10 regression (`verify.mjs --task R10`) | 36/36 | 36/36 + host/contracts typecheck | PASS |
| Linux container without Host SDK C01 | — | 16/16 | PASS (fallback store) |

`verify.mjs --task R11 --source` is now 111.3s, leaving ~69s margin under the 180s timeout even on the slower reviewer host (independently measured ~38.6s C01). Per-test timings are in `results.json`.

## What changed

1. `process-tree.ts`:
   - Added `ProcessSnapshot` (`entries`, `byPid`, `capturedAt`) and `processSnapshot()`; concurrent callers in the same tick coalesce onto one in-flight real OS scan. A completed snapshot is only reused when a caller explicitly passes it within the same logical round.
   - `treeOf`, `osBirthMs` and `snapshotBirth` accept an optional snapshot/entry list so members/orphans/exit checks use the same real OS entries.
   - Windows now uses a bounded persistent PowerShell CIM reader (fixed encoded script, 15s timeout, one-shot fallback, `unref` + exit cleanup) instead of paying PowerShell startup on every scan. Each response is still a fresh `Win32_Process` list with real PID/ParentPID/CreationDate; no stale TTL cache is used.
   - `killControlledTree` accepts the already-verified cancel snapshot as round 0 and always rescans fresh until the controlled tree is empty; final rescan remains the post-kill exit verification.
2. `index.ts`:
   - `rowExitState` captures one snapshot for all candidate checks (stored DB identity, launch receipt, discoverable identity) instead of rescanning per candidate.
   - `cancel` passes its freshly verified snapshot into the first kill round; `tree`/`confirmExit` capture a snapshot for their check.
   - Added fail-closed guards: if a snapshot misses a PID that is alive, `exitStateOf` returns `unknown` and `confirmExit` returns false instead of treating it as exited.

## Safety preservation

- No test files changed; test strength and assertions are unchanged. C01 remains 16/16 including C01-04 (wrong PID/birth/fencing), C01-08 (disk identity cannot redirect cancel), C01-13 (real tree/orphans/kill tree), C01-14 (launch receipt failure same-device block), C01-15 (failed row does not short-circuit).
- Every scan still reads the real OS process table (Linux `/proc`, Windows `Win32_Process`); PID and `osBirthMs`/CreationDate birth checks are unchanged and fail closed on mismatch or alive-PID snapshot miss.
- The persistent helper is a fixed encoded script with no caller input interpolation, one-shot fallback on error, and is closed on process exit/EOF.
- `scripts/v220/verify.mjs --task R11 --source` and `--ci` both passed at the rebased source SHA; R11 full suite and R10 regression also passed.

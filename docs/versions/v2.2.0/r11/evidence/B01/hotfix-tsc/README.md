# B01 Host `tsc` Hotfix Evidence Bundle

- `tsc-results.json` — structured commands, exit codes and TAP summaries for RED/GREEN tsc, B01 glob, G01 and C01 suites, and private MR1/P1 runs.
- `red-host-tsc-mt.log.txt` — exact 3 TypeScript errors on the G01 (`171d0513`) + `version/v2.2.0` (`aa7f520c`) merge tree (`27b6b225`) before fix (`tsc -p apps/tally-host/tsconfig.json`, exit 2).
- `red-flags-tsc.log.txt` — same 3 errors via standalone `tsc` with `noUncheckedIndexedAccess` + `exactOptionalPropertyTypes` on `intake.ts`/`index.ts` before fix (exit 2).
- `private-mr1-windows.json` — MR1 real multi-role Windows driver receipt on hotfix source commit (`trainingAuthorized=true`, 4,378 training rows, re-import 0, 130,351 Jaccard comparisons).
- `private-mr1-node.json` — `private-measure.mjs` MR1 receipt (1/1 pass, run serially without C01 process-tree tests).
- `private-p1-node.json` — `private-measure.mjs` P1 receipt (1/1 pass).

Summary narrative: `../HOTFIX_TSC.md`.

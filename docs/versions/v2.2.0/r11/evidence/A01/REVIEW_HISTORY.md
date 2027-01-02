# R11-A01 Independent Review History

## Reviewed old HEAD — FAIL

- Reviewer: `zcode:tally-r11-a01-independent-reviewer-k32-r2`
- Session: `tally-r11-a01-independent-review-20270102-k32-r2`
- Exact subject: PR #801 former HEAD `0c629e22aa2d76a0223779d78017a8be7673b63a`
- Method: independent static review in a separate immutable worktree, Read-only; no command execution, no source edits and no GitHub write by the reviewer.
- Verdict: **FAIL**, unified P0/P1/P2/P3 = **0/7/2/1**. The reviewer superseded two earlier differently grouped drafts and explicitly established this unified count.
- Boundary: the reviewer did not independently run `git rev-parse`, diff or tests. The main session separately verified the immutable worktree HEAD and ran the reported test tuples. No independent test PASS is claimed.

Finding families retained: ordered sample/shard identity; SourceLock upstream and role/purpose closure; RunEvent effect/device/terminal authority; Result/Compare denominator, arm RunLock and budget identity; missing L2 fields and incomplete semantics; strict JSON/deterministic canonicalization and legacy/evidence gaps; and the R11 CI registration write-set contradiction.

## Author remediation

Commits `8213f6bca6dd07caf0cf2d02f2fd7ef1b053b4bf` and `8e05f0adac364d6825f76af264d5095e05e5e38b` add ordered shard/sample preservation, upstream/role closure, device/effect/terminal binding, distinct arm RunLocks and token budgets, shard byte sizes, incomplete reasons, all-DTO duplicate-key JSON entries, raw canonical comparator ordering and actual R10 legacy-plan coverage. Local tests increased to 23/23 with old A02 38/38 and R10 36/36.

The old FAIL is not moved to the repaired candidate. A fresh independent exact-SHA review is required. The CI registration `TASK_PACK_DEFECT` remains open because `scripts/v220/targets.json` is outside the authorized A01 write set; Woodpecker #1160, #1162 and #1163 remain FAIL.

## Repaired candidate review and P2 remediation

Independent reviewer `zcode:tally-r11-a01-final-reviewer-k32-r2`, session `tally-r11-a01-final-review-20270102-k32-r2`, statically reviewed `de0f4c2ff67869c7e2a52b9f41575bb7bb84778a` with Read only and returned **PASS**, P0/P1/P2/P3 = **0/0/2/3**. This was a DTO-only verdict, not CI or execution admission.

One P2 showed that a terminal/step conflict across a sequence gap was misclassified as `READ_REQUIRED`; another concerned the missing LOST terminal exit. Source `bbeff878254031bd6aa69a58e6a95fdd046bafd2` now checks local conflicts before gaps and permits LOST terminal events only with evidence. The related RED and final 24/24 run are retained in `execution-pack/FAILURE_MATRIX.yaml`. Final delta review of `cbb99b95399ccc9200f04cdeeccd703f4b4cdc87` returned **PASS**, P0/P1/P2/P3 = **0/0/0/2**, with the two P3 limitations above explicitly retained. The review receipt is PR #801 comment `8291044365`. This DTO PASS does not close the CI `TASK_PACK_DEFECT` or authorize merge.

## Owner-approved CI contract repair

The owner approved the minimal write-set revision (#788 comment `8297309315`). Commit `c85825ecb01c5066484db2241b60354534ca3921` adds only `scripts/v220/targets.json` to the A01 grant and registers public contracts/Web validation. The old #1160/#1162–#1165 failures remain historical; Woodpecker #1166 is PASS. Generic CI, full R11 24/24, Web 184/184, production build and runtime gate also passed locally. Independent reviewer `zcode:tally-r11-a01-target-reviewer-k32` returned PASS with zero new findings (PR #801 comment `8297482831`), confirming the amendment stayed within the approved scope. The two DTO P3 limitations remain open by design for downstream validation; final evidence readback precedes merge.

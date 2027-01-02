# R11-B01 JIT Execution Contract

- Task / Issue: `R11-B01` / [#789](https://github.com/kaicreator-mm/tally/issues/789); integration target `version/v2.2.0`.
- Claim: #789 comment `8297579748` (`operator_id: zcode:tally-r11-b01-builder-k3`, `dispatch_id: tally-v220-r11-b01-builder-20270102-k3`, `session_ref: tally-r11-b01-20270102-k3`, `expected_base_sha: 796109fbe8d65eca8878c380c81cccf7c06eba9b`).
- Integration base: `796109fbe8d65eca8878c380c81cccf7c06eba9b`, tree `fa06378dcac8e41396494f5b4140bbe2fc0ef622` (A01 merge commit from PR #801 into `version/v2.2.0`).
- Source/test commit (separate from evidence commit): `b20f493f41035a0b9e823bcb561dbf2841a75715`, tree `276de9bb0876ced4d270bf42a00667d58aee6630`. Both source and evidence commits carry `Refs: #789`.
- ADS 4.18.0 `2c395c55569fe2edf3f4135f12d3d069e526d0b7`; `F1_BOUNDED_IMPLEMENTATION`; `concern`, `independent-validator`, required gates `concern` / `review` / `woodpecker`.
- Native predecessor note: A01 code is merged on `origin/version/v2.2.0` (`796109fb` is `HEAD` base) and the builder dispatch Claim was issued on that basis; GitHub native `dependencies/blocked_by` still reported Issue #788 `state: open` at check time. Recorded as an upstream native-tracker observation for the independent validator, not silently rewritten.

## Allowed write set (exclusive)

- `packages/tally-data-business/src/r11/`
- `apps/tally-host/src/specialization/r11/intake/`
- `tests/v220/nodes/R11/B01/`
- `docs/versions/v2.2.0/r11/evidence/B01/` (evidence commit only; also holds this pack)

## Forbidden scope (from #789 contract and L1–L3)

- 写集外改动、改冻结合同或分母、覆盖旧成果、生产部署、抢占现有队列、明文凭据及私有语料、使用封存 Test。
- 不改 `package.json` / `package-lock.json` / `pnpm-lock.yaml` / `scripts/v220/targets.json` / A01 合同文件；不下载运行时入工作区；依赖安装只用 pnpm 且 `--lockfile=false`。
- 不读取任何封存 Test 正文（包括以哈希、行数复核或回读为名的打开）；Google Drive / LAN200 上标记为 Independent Test / sealed / protected eval-calibration 的池目录一律不列内部、不读取。
- 词典默认只作术语参考（`role: REFERENCE`, `purpose: TERMINOLOGY`），不进入中缅训练池；只有已验收且通过隔离与逐向 loader 复验的 FIT 视图可进入 `trainingRows`。
- 不合入 PR、不自签独立审核、不自行宣布 V01/Z01 或 Release PASS。

## Required behavior (AC1)

1. 相同清单重导不增行（内容寻址发布 + 幂等账本增量为 0）。
2. FIT / DEV / RETENTION / 封存集之间的族（`CROSS_ROLE_FAMILY`）、近重复（`CROSS_ROLE_NEAR_DUPLICATE`）、精确重叠与反向译对（`CROSS_ROLE_EXACT_DUPLICATE` / `REVERSE_PAIR_CONFLICT`）以及三语同源冲突（`TRILINGUAL_SOURCE_CONFLICT`）均阻断训练（`freezeBlocked=true`, `trainingAuthorized=false`, `trainingRows=[]`, `sourceLock=null`），冲突行可定位。
3. 漏 review（`MISSING_REVIEW`）、超长响应（`RESPONSE_TOO_LONG`）、未准入（`ROW_NOT_ADMITTED` / `SOURCE_HASH_MISMATCH`）逐行可定位（pool、物理行号 line、index、id、sourceSha256、reasons/loaderReasons），且 findings 不携带原文。
4. 只读解析已授权 MM-Dict、三语视图与一个已有微调项目（`file` 或 `dir` 模式、`projectDir` 根）；复用现有 loader 对每个方向复验（`quality.assess`、`batch.py` key/grams/MAX_PAIRS 规则、`publish_rows`、`_legacy_jsonl.read_rows`/`check_data`），保存过滤理由与原始计数，装载后由 Python 与 TS 双重回读，生成来源映射、按用途 `ArtifactPin` 和通过 A01 `parseSourceLock` 的 `SourceLock`。
5. 交付私有清单定位、计数对账、拒绝样本摘要与等价性表；私有实测与夹具测试分开，原始失败与未执行项可追溯。

## Rollback / failure handling

隔离未验收输出（不写回来源项目目录；发布仅写调用方 `outputDir` 的临时/内容寻址文件），回到原 R10 路径；不得回写旧锁或调整既有断言。任一跨池冲突或隔离扫描达到 `MAX_PAIRS` 截断即 fail-closed 阻断训练。

# R8.1 C12 累计验证与交付报告（实施方自测证据，非独立最终验收）

- 工作 Issue：`#780`；实施分支：`task/tally-v220-r81-continuity`。
- 最终源码提交（SOURCE_SHA）：`9974942630f7569a92a6703b6081de46f3a8b91f`
- 源码树（SOURCE_TREE）：`4d99bbcff26b7977cca2696a25b3237d8d2ee24d`
- 运行器记录树一致性：local-matrix sourceTree 与 SOURCE_TREE 相同 = `true`，run-all sourceTree 与 SOURCE_TREE 相同 = `true`。
- 父提交：`5fab443005712f9a8b38a06920bac9ddb491411a`
- 本证据提交自身的 EVIDENCE_SHA/TREE 不写入自身文件（由 GitHub push 后回读并在外部报告给出）。
- 环境：Windows 原生（win32 x64）、Node `v24.21.0`、真实 Chrome（`CHROMIUM_PATH`）、锁定 SDK `@kaicreator/domain-harness@0.11.11`（原包 SHA-256 `5ea2a438f891cd7302b5e0764afa6bb35f341444166907e63ca48a233334e4d3`）。
- 实际打包：未修改的 `node scripts/v220/package/stage.mjs <全新OUT>` 退出码 0，pin `790fb2b652db5de50eae91fc171470379ee4627df2757ac785f6e2f69057406a`，文件数 863；5 个生产依赖均为 REAL_DIRECTORY（非符号链接）。所有安装、浏览器、CLI/MCP 旅程均使用该真实 OUT，不使用受控 staging 替代。

## 1. 状态汇总（PASS / FAIL / NOT_RUN / ENV_BLOCKED 分列）

- 总条目：99；PASS=99，FAIL=0，NOT_RUN=0，ENV_BLOCKED=0。
- `J01–J15` 主编号（15 项）：PASS=15/15。
- NOT_RUN 列表：（无）。
- ENV_BLOCKED 列表：（无）。
- FAIL 列表（逐项保留原始状态，未删断言或改分母）：（无）。

### FAIL 项原因与归属


## 2. J01–J15 主矩阵逐项结果

|编号|状态|来源类别|通过/失败/跳过|观察摘要|
|---|---|---|---|---|
|J01|PASS|staged-http + real-local-git + real-browser (UI preview loopback simulated GitHub transport)|13/0/0|{"httpChecks":[{"name":"cancel_preview_never_creates_binding_or_revision","ok":true},{"name":"same_name_repositories_distinct_repo_scope_never_merged","ok":true},{"name":"explicit_binding_through_existing_service_unique_scope","ok":true}],"|
|J02|PASS|real-local-git (dirty temp worktree) + staged-http|2/0/0|{"0":{"name":"no_ads_dirty_preview_flags_uncommitted_paths_and_candidates_editable","ok":true},"1":{"name":"uncommitted_dirty_write_set_not_counted_as_verified_delivery_even_with_pass_receipt","ok":true}}|
|J03|PASS|模拟传输 (loopback HTTP fake GitHub) + staged Host HTTP + staged SQLite Store|3/0/0|{"0":{"name":"only_comment_change_updates_preview_digest_without_head_move","ok":true},"1":{"name":"rate_limit_429_incomplete_read_does_not_advance_watermark","ok":true},"2":{"name":"staged_loopback_transport_only_get_requests","ok":true}}|
|J04|PASS|模拟传输 (loopback HTTP fake GitHub) + staged Host HTTP + staged SQLite|3/0/0|{"0":{"name":"head_moves_between_preview_and_confirm_refused_409_old_snapshot_kept","ok":true},"1":{"name":"force_push_non_ff_freezes_mapping_and_preserves_baseline_and_ref_switch_reselectable","ok":true},"2":{"name":"branch_deletion_or_ren|
|J05|PASS|staged-http + staged Store + unit-domain (staged business reconcile)|3/0/0|{"0":{"name":"ambiguity_explicit_and_pending_decisions_in_domain_and_proposal","ok":true},"1":{"name":"manual_decisions_traceable_dedup_and_no_spoof_decidedBy","ok":true},"2":{"name":"cross_project_receipt_and_repository_scope_refused","ok"|
|J06|PASS|staged-http + staged Store (no special external client; real HTTP receipts)|5/0/0|{"checks":[{"name":"handoff_export_prompt_and_no_client_required_and_idempotent","ok":true},{"name":"handoff_readable_after_host_restart","ok":true},{"name":"ordinary_report_receipt_no_implicit_apply_no_execution","ok":true},{"name":"repeat|
|J07|PASS|staged-http + staged Store + loopback canary HTTP server (canary only)|3/0/0|{"0":{"name":"prompt_injection_report_never_executes_commands_or_fetches_urls_and_secret_never_leaks","ok":true},"1":{"name":"forged_structured_receipt_pass_never_upgrades_to_verified","ok":true},"2":{"name":"host_rejects_forged_body_actor_|
|J08|PASS|staged-http + real TCP socket drop + staged start.mjs CLI child processes + staged SQLite|5/0/0|{"0":{"name":"two_concurrent_sessions_compare_and_swap_exactly_one_commit","ok":true},"1":{"name":"same_key_replay_idempotent_and_different_body_conflict","ok":true},"2":{"name":"client_tcp_drop_after_commit_recovers_receipt_via_get_apply",|
|J09|PASS|real-local-git (真实提交与 git diff 路径) + staged-http|1/0/0|{"0":{"name":"real_local_git_unrelated_doc_commit_preserves_verified_related_code_commit_marks_stale","ok":true}}|
|J10|PASS|real-browser (Chrome 1280) + staged production Web build + staged Host HTTP|5/0/0|{"checks":[{"name":"workbench_next_cards_present_and_ordered","ok":true,"detail":{"count":4,"primary":"c07-4b0716e36f5f437e40eab771"}},{"name":"chat_next_matches_workbench_next","ok":true,"detail":{"matchCount":4}},{"name":"unselected_versi|
|J11|PASS|真实 staged start.mjs CLI 子进程 Host + 真实 cli.mjs 子进程 + 真实 mcp.mjs stdio 子进程（JSON-RPC over stdio, HTTP to Host）|6/0/0|{"subChecks":[{"name":"bare_start_mjs_child_bind_and_seed_initial_snapshot_via_receipt_apply","ok":true},{"name":"cli_subprocess_status_next_preview_handoff_parity_and_no_implicit_write","ok":true},{"name":"cli_negative_unknown_apply_creden|
|J12|PASS|staged-http (default next) + staged Store native sqlite & staged schedule/resources modules (real claims leases)|2/0/0|{"0":{"name":"default_staged_next_route_read_only_no_redispatch_no_store_execution_writes","ok":true},"1":{"name":"staged_store_and_schedule_coordination_leases_overlap_gpu_busy_cpu_continues","ok":true}}|
|J13|PASS|staged-http default registerRoutes feedback routes (real HTTP, session, CSRF) + staged SQLite|4/0/0|{"0":{"name":"five_outcomes_archived_over_real_http","ok":true},"1":{"name":"dedup_same_evidence_and_requestId_replay","ok":true},"2":{"name":"exportable_candidates_with_kinds_and_no_snapshot_upgrade","ok":true},"3":{"name":"snapshot_revisi|
|J14|PASS|real-browser (Chrome 390 & 1280) + staged production Web build from actual stage.mjs + staged Host start.mjs startInstalled + real Host restart on new port|9/0/0|{"httpBrowserChecks":[{"name":"real_production_build_1280_workbench_initialized","ok":true},{"name":"browser_reload_keeps_session_and_baseline","ok":true},{"name":"single_network_fault_error_box_retry_recovers","ok":true},{"name":"project_s|
|J15|PASS|cross-record comparison (A: real-github; B: real-local-git)|3/0/0|{"namespacesDisjoint":true,"subChecks":[{"name":"separate_namespaces_no_overlap","ok":true,"detail":{"aProjects":["d0ef0d69-89dd-4bbf-803d-528e3ac84a32","4a7d4ecc-3489-493c-afd9-bfc34e863b33","5f8f741c-06ad-401e-912c-893c1e5d94a3"],"bProjec|

### 补充审计条目（除 J01–J15 主编号外单列）

- `J01-SHELL-IMPORT-ROUTE` **PASS** — 来源：real-browser + staged-production；观察：{"hashAfterClick":"#/project-import","hasImportComponent":true,"linkDetail":{"hashAfterClick":"#/project-import","hasImportComponent":true,"bodyHasImportHeading":true},"routePagesNote":"实测项目列表链接进入 #/project-import 后的 DOM 渲染结果（hasImportComponent 为 section.continuity-import 是否存在）。"}
- `J13-DEFAULT-FEEDBACK-RESTART` **PASS** — 来源：staged-http default registerRoutes feedback routes + real staged Host restart；观察：{"totalBeforeRestart":6,"totalAfterRestart":6,"summaryStatusAfter":200,"wiringNote":"默认 registerRoutes 现已将同一 Store/sessions/projects 传入 continuityRoutes；totalBeforeRestart 与 totalAfterRestart 相等表示反馈跨重启保留，不等则 FAIL。"}
- `J13-STORE-WIRED-FEEDBACK` **PASS** — 来源：staged-store-wired feedback service (explicit Store port) on staged modules；观察：{"0":{"name":"store_wired_feedback_persists_across_cold_store_reopen","ok":true}}
- `C12-CROSS-USER-ISOLATION` **PASS** — 来源：staged-http real scrypt account sessions (alice/bob/eve) + project grants；观察：{"0":{"name":"unauthorized_user_cannot_read_or_write_other_project_scope","ok":true},"1":{"name":"read_only_member_can_read_but_cannot_apply","ok":true},"2":{"name":"cross_user_staged_preview_and_receipt_privacy","ok":true}}

## 3. 局部命令、类型检查、Web 测试/构建与旧节点回归

|检查 ID|状态|通过/失败/跳过|退出码|
|---|---|---|---|
|tsc-contracts|PASS|1/0/0|0|
|tsc-business|PASS|1/0/0|0|
|tsc-host|PASS|1/0/0|0|
|tsc-web|PASS|1/0/0|0|
|web-npm-test|PASS|171/0/0|0|
|web-npm-build|PASS|1/0/0|0|
|verify-W01|PASS|97/0/0|0,0,0,0|
|verify-W02|PASS|15/0/0|0,0,0,0|
|verify-W04|PASS|4/0/0|0,0,0,0|
|verify-W06|PASS|5/0/0|0,0,0,0|
|verify-W10|PASS|3/0/0|0,0,0,0|
|verify-R8-unregistered-contract|PASS|1/0/0|2|
|verify-C12-unregistered-contract|PASS|1/0/0|2|
|local-C01|PASS|35/0/0|0|
|local-C02|PASS|33/0/0|0|
|local-C03|PASS|35/0/0|0|
|local-C04|PASS|30/0/0|0|
|local-C05|PASS|25/0/0|0|
|local-C06|PASS|30/0/0|0|
|local-C07|PASS|19/0/0|0|
|local-C08|PASS|23/0/0|0|
|local-C09|PASS|20/0/0|0|
|local-C10|PASS|23/0/0|0|
|local-C11|PASS|29/0/0|0|
|local-C12|PASS|28/0/0|0|
|R8-node-tests|PASS|5/0/0|0|
|R8-W01-W02-W04-W06-W10-node-sum|PASS|129/0/0|0|
|reg-A02|PASS|38/0/0|0|
|reg-A01|PASS|39/0/0|0|
|reg-H04|PASS|68/0/0|0|
|reg-K03|PASS|12/0/0|0|
|reg-M01|PASS|15/0/0|0|
|reg-business-unit|PASS|196/0/0|0|
|cutover-smoke-real-stage|PASS|1/0/0|0|
|cutover-smoke-browser-real-stage|PASS|1/0/0|0|
|browser-W02-browser|PASS|1/0/0|0|
|browser-W02-project-create-browser|PASS|1/0/0|0|
|browser-W02-settings-preferences-browser|PASS|1/0/0|0|
|browser-W04-browser|PASS|1/0/0|0|
|browser-W06-browser|PASS|1/0/0|0|
|browser-W10-browser|PASS|1/0/0|0|
|browser-R8-browser|PASS|1/0/0|0|
|browser-R8-production|PASS|1/0/0|0|
|stage-mjs-final|PASS|1/0/0|0|
|J01-SHELL-IMPORT-ROUTE|PASS|1/0/0|0|
|J13-DEFAULT-FEEDBACK-RESTART|PASS|1/0/0|0|
|J13-STORE-WIRED-FEEDBACK|PASS|1/0/0|0|

- C01–C11 局部命令合计通过 302/302（35+33+35+30+25+30+19+23+20+23+29），C11 独立 29/29；C12 局部命令通过 28/28（C01–C12 合计 330/330，逐文件计数见上表及 results.json）。
- `verify.mjs` 仅用于 `targets.json` 已注册 ID（W01、W02、W04、W06、W10 及回归脚本内注册的 A 等）；`R8` 与 `C01–C12` 未注册，实测 `verify.mjs --task R8` 与 `--task C12` 均返回退出码 2、`reason: UNKNOWN_TASK`，不冒充旧任务 ID。
- R8 历史自测分母（Web 167/167、浏览器脚本 8/8、关联节点 128/129）原样保留，不改历史门槛；当前源码树上 W01/W02/W04/W06/W10 探针合计 124/124 + R8 节点 5/5 = 129/129（差异来自当前检出内原包 SHA 匹配使 W02 SDK 检查可执行通过），8/8 浏览器脚本在当前 Windows 原生 Chrome 全部通过。

## 4. 真实验收 A（真实 GitHub 只读传输 + 真实 UI）

- 输入：`kaicreator-mm/tally`、分支 `task/tally-i779-r8-web-element-adoption`、版本 `v2.2.0`、Issue `#779`；从空隔离 SQLite DB 初始化。
- 真实 GitHub 传输：`createFetchTransport` 直连 `https://api.github.com`（GET-only），共 338 次请求，非 GET 为 0，URL 不含凭证；请求日志见 `evidence/github-transport-request-log.json`。
- R7 基线 / R8 源码 / 追加证据区分：R7 `7bc3b9e3e0ce3c171c920d44a6c75d993663176e` -> R8 源码 `468e0ecafc231b1ffad8394626d525250949fdb8`（tree `aed4b5fd9d3db08c8a48b59ef537df94ce6efa91`）-> 追加证据 `eb927157f02a098b7281db537686a9ba7b5769fc`（tree `b8661bdbb08e9394187d4a6c3a4d0857c9b8d275`）；实时 compare 证实 `468e0eca...eb927157` 仅新增 `docs/validation/r8/R8-WEB.md`（纯证据文档），而 R7->R8 源码 compare 含 23 个 Web 源文件变更。分支现场头为 `eb927157f02a098b7281db537686a9ba7b5769fc`（branchMovedSinceEvidenceCommit=false）。
- W02 原包与独立复验：原包 SHA-256 先比对为 `5ea2a438...`，在新隔离 clone 检出精确 `468e0eca...`（tree `aed4b5fd...`）后放入原包再核对 SHA，执行未修改的 `node --test tests/v220/nodes/W02/settings.test.mjs`：3/3 通过、0 跳过（日志 `evidence/w02-isolated-settings.log`；协调者先前独立快照日志 SHA256 与副本亦归档于 `evidence/w02-coordinator-prior-settings.log`）。该回执作为新证据追加应用为新 Snapshot 修订，原 Snapshot 与原 apply 回执通过 `GET /continuity/apply?requestId` 原样可查，不从 W02 单项推断 R8 整体验收或重写 Web。
- W02 建议定位：授权最小修复 `apps/tally-host/src/continuity/next.ts` 后，`review-evidence` 类型任务建议卡直接指向任务路由（含 `taskId`），卡片标题与 nextSuggestion 标签含检查任务标识（数据来自 taskKey，不硬编码 SHA/项目名），保持只读、不可自动执行、不推断验收通过（回归 `tests/v220/nodes/R81/C12/acceptance-fixes.test.mjs` 先 RED 后 GREEN）。
- 重复同步与重启：相同输入重复同步新增有效任务 0、新增重复证据行 0、`attempts`/`dispatch_requests`/`claims` 增量均为 0；同 `requestId` 同文回放返回原快照、异文 409；Host 重启后 `state` 字节一致、建议卡一致、旧基线不丢失。
- 非 main 分支 UI 可见性：授权最小修复 `registry.ts` 与 `continuity/Resume.tsx`/`client.ts` 后，URL 中显式携带的 `repoId`/`ref`（含带 `/` 的分支名）透传至 `ContinuityResume` 的 `state`/`preview` 与非默认 ref 的 `next`，真实 Chrome 在 `#/projects` 与 `#/workbench` 上均显示该分支已确认基线 head/tree，慢切换 scope guard 回归通过（见 `A-UI-SHELL-REF-SCOPE` 与 `acceptance-fixes.test.mjs`）。
- 组件库与 14 候选：真实 Chrome 打开 `#/components` 的 ElementFinder 显示池分母 14 与“采用前核对契约/不安装不改锁”提示，检索结果数 ≤14；领域侧 `elementPoolInfo`/`retrieveElements`/`candidate` 均 `adopted:false`，`candidate()` 至多 5 条，不存在“14 候选 = 14 已采用”。
- 真实 A 状态：`PASS`（状态计数 {"PASS":21,"FAIL":0,"ENV_BLOCKED":0,"NOT_RUN":0}）；逐项见 `evidence/acceptance-a.json` 与 results.json `A-*` 条目。

## 5. 独立验收 B（无 ADS / 无 Issue / 无 Tally 标识临时 Git）

- 临时仓库路径与全部受跟踪文件内容均无 Tally 标识（路径检查通过、7 个初始受跟踪文件扫描命中 0）、无 `.dev-standard`、无 git remote / Issue 来源；先提交两个独立功能与一项未完成要求（基线 `a0e4b19167214e1681546a6661efc4e02dd6beed`）。
- 导出：通过真实 `POST /continuity/handoff` 导出 `FEATURE_GAMMA` 一项工作到第二隔离 `git clone` 目录（`delivery` 仅 `exported:true`，`sent/accepted/executed/dispatched` 全 false，含提示词与回交说明）；由确定性脚本实现部分/回归/完整要求并提交，全程不调用真实模型。

|步骤|提交（前 12 位）|FEATURE_GAMMA 进度|Snapshot revision|
|---|---|---|---|
|0-base|base|UNKNOWN|1|
|1-plain-text-claim|base|CLAIMED_ONLY|2|
|2-commit-partial-tests|2ab2972c4bcc|PARTIAL|3|
|3a-failure-evidence|1f373260fd05|IMPLEMENTED|4|
|3b-success-evidence|4cda4ec949d8|VERIFIED|5|

- 提交人纯文本“全部完成”形成声明级记录（结构化 CLAIM 为 `CLAIMED_ONLY` / `CLAIM_ONLY_NO_VERIFIER_RECEIPT`，原始纯文本无结构化声明记录为 `UNKNOWN`），不被当作验证通过；Commit+部分测试产生 `PARTIAL`（`PARTIAL_CURRENT_VERIFIER_PASS`）；回归提交真实 `node --test` 失败后失败验证回执覆盖（`RECEIPT_FAILURE_OVERRIDES`，非 `VERIFIED`）；修复提交全量测试真实通过后 `VERIFIED/CURRENT`（`ALL_CRITERIA_VERIFIED_CURRENT`）。两个独立功能各自以真实测试验证。
- 来源分列：真实临时 Git = 使用（base/部分/回归/修复提交全部真实 git 对象）；模拟传输 = 未使用（0 次调用）；真实 GitHub = B 内未使用（0 次调用，与 A 的真实 GitHub 分开记录）。Store 中 5 个快照修订全部保留且字节不变，裸 `start.mjs` 子进程重开库后读回同一 VERIFIED 快照与 apply 回执。
- 独立 B 状态：`PASS`（13 pass / 0 fail）；详情见 `evidence/acceptance-b.json` 与各次真实 TAP 原始日志 `evidence/acceptance-b-runs/`。

## 6. 失败、修复与复验历史（experience.jsonl 与原始日志）

- `experience.jsonl` 汇总 `experience/*.jsonl`（BROWSER_ENV.jsonl:1，C01.jsonl:11，C02.jsonl:6，C03.jsonl:6，C04.jsonl:6，C05.jsonl:5，C06.jsonl:10，C07.jsonl:10，C08.jsonl:10，C09.jsonl:4，C10.jsonl:5，C11.jsonl:8，C12.jsonl:14，ENV.jsonl:2，W02.jsonl:4），全部逐行 JSON 校验通过并脱敏。
- 关键失败与整改（原始日志归档于 `evidence/pre/`）：
  1. 初始真实 `stage.mjs` `RUNTIME_GATE` 退出码 1（`LEGACY_GO` + 元素目录元数据 `WEB_BUNDLE_HAS_SDK`）：先复现保留日志，再按用户许可最小修复 `inventory.ts`（argv 拼接保持输出合同）与 `runtime-gate.mjs`（仅豁免 package/skill/browser entry 元数据字面量，import/require/from/动态加载及其他字符串仍拒绝，正负测试齐全，未改 stage.mjs 安全检查），复验 `stage.mjs` PASS。
  2. C12 两项验收修复先写失败回归：RED 日志 4 fail / 1 pass（`evidence/pre/fix-red.log`），最小修改 `next.ts`、`registry.ts`、`client.ts`、`Resume.tsx` 后 GREEN 5/5（`evidence/pre/fix-green.log`），并跑 C06–C11、4 包 tsc、Web 测试/构建与真实 A。
  3. 环境类问题：`isolatedEnv` 剥离 Python user-site 导致 `smoke.mjs --browser` 缺 playwright（以 python.exe+python._pth 恢复既有 user-site 路径，不改脚本/不下载）；`.bin/esbuild` 在 Windows WinError 193（仅以 argv 适配器改写 esbuild 路径）；`spawnSync` 客户端打同进程内 Host 自死锁（改为异步 spawn 子进程客户端）。所有过程保留在 `experience.jsonl`。

## 7. 本轮授权验收修复记录与剩余边界

### 7.1 先 RED 后 GREEN 的授权验收修复（全部纳入 SOURCE 提交并复验）

1. 门禁两项修复：inventory.ts go argv 拼接 + runtime-gate.mjs 仅豁免 package/skill/browser entry 元数据（正负测试齐全），stage.mjs 安全检查未改。
2. next.ts 检查建议卡定位与 Shell repoId/ref 透传：先写失败回归（RED 日志 4 fail/1 pass），最小修复后 GREEN 5/5，并保持 C07 建议标签兼容与 C08 ref=main cardId 一致；真实 A 中 W02 首卡直达具体任务路由且非 main 分支 URL repoId/ref 在 #/projects 与 #/workbench 均显示已确认基线。
3. Shell/Host 导入正式接线：PAGES 注册 project-import、registry.ts 挂载 C01 ContinuityImport，新增只读 POST /api/v1/continuity/inventory（复用 C01 resolveImportScope + 有界 inventoryDirectory/previewInventory，仅允许 approvedRoots 与受信 workspacePath，不接收任意路径、不泄漏本地绝对路径、不改绑定/进度）；确认导入走既有 projects/:id/bindings bindProject 服务。先 RED（PAGES 缺失、路由 404）后 GREEN，真实 Chrome 在 #/project-import 实测预览盘点（含 README 与 ADS_NOT_PRESENT）、取消不绑定、确认经既有 bindProject 绑定、旧 #/project-new 可达。
4. 默认组合持久化与被动事实：routes/index.ts 将同一 Store/sessions/projects 传入 continuityRoutes，并把同一 Store/sessions/projects 传入 nextPorts（feedback 用 Store 短事务持久化、不新建第二 Store、不改 schema_migrations 序列）。先 RED（重启后 total=0、active 租约计数 0）后 GREEN（重启后计数保留、next 读取 Store 真实活跃租约）。

### 7.2 剩余边界与明确非目标

- 大仓库 GitHub 默认全量列表读取的规模边界：真实 kaicreator-mm/tally 全量 includeLists/includeDependencies 读取约 146s，因分页/依赖上限返回 coverage.partial（PAGINATION_INCOMPLETE / DEPENDENCY_SCOPE_TRUNCATED），canAdvanceWatermark=false（不完整读取不越过水位）。显式 sources 小范围只读（分支、#779、指定提交）coverage.complete。
- 本地盘点入口依赖登记工作区：裸 start.mjs CLI 子进程未挂 workspacePath 端口时，inventory 路由显式返回能力/工作区未登记原因（不扫描任意路径）；接入受信 workspacePath 与 approved_roots 的 Host 组合入口执行真实只读盘点（J01 已验证）。
- A/B 测试侧任务目录通过只读 plan_events/workflows 组合端口提供（产品代码未硬编码任务名或 SHA）；B 无 ADS 仓库不自动生成冻结节点，来源类别三分列（真实临时 Git / 模拟传输 / 真实 GitHub）。
- 本报告为实施方 C12 自测与证据归档，**不代签独立验收**、不关闭 Issue、不创建 PR、不合并、不发布、不部署，未调用付费模型/训练/自动发布。最终独立验收须由验收者从 GitHub 重新读取 SOURCE_SHA/SOURCE_TREE、EVIDENCE_SHA/EVIDENCE_TREE、父链与变更范围并独立抽查 J03/J06/J08/J10/J12/J15。

## 8. 证据完整性校验

- `SHA256SUMS` 覆盖 `docs/validation/r8.1/` 下除 `SHA256SUMS` 自身以外的全部文件（`REPORT.md`、`results.json`、`experience.jsonl` 和全部 `evidence/**`），不自引用。
- 复核方式（在 `docs/validation/r8.1/` 目录）：`sha256sum -c SHA256SUMS`。

# Tally v2.2.0 Architecture R1 · Windows 原生独立验收

日期：2026-12-23
验收分支：`task/tally-i724-native-r1-k3`
R1 提交：`e3af1a509862e9fb2db2e4d6cf71ea78b646c9ee`

## 结论

**PASS（受控原生范围）／不是无条件通过。**

R1 补丁、原生回归、安装与恢复、Windows 生命周期以及受控双人工程 Workflow 均已实际执行并通过。Playwright 整体脚本按用户约束未运行，使用 ZCode 内置浏览器完成等价首次使用和工程流程验收。真实供应商、真实外部 CI 和模型质量对比没有运行，不将受控夹具结果转述为线上验收。

未执行原 Task DAG 的 apply、resume 或上线切换，未连接既有 Tally 实例或真实项目数据库。

## 1. 源码一致性：PASS

| 项目 | 结果 |
| --- | --- |
| 基线提交 | `eb911038602ee023e32d1e014c76a2e514afeef5` |
| 基线完整树 | `52c29602241b34c23deeb0cd0afa83231dceaa67` |
| R1 提交 | `e3af1a509862e9fb2db2e4d6cf71ea78b646c9ee` |
| 目标完整树 | `5fc50f835b41452d3a20f8ef72fa4543826845eb` |
| 补丁 SHA-256 | `193328177dbb8a3f47f949ec985cc8de84c6a3918d5a0d1f29223f000afcfe41` |
| 变更 | 47 个文件，新增 1,116 行，删除 132 行 |
| 最终检查 | `diff --cached --check` 通过；补丁提交树与目标树完全一致；验收后无额外源码漂移 |

工作区规定要求工位由 `tools/task-new.sh` 创建，因此使用独立任务工位代替包内直接创建 detached worktree 的脚本；补丁应用和树校验步骤相同。

## 2. 原生环境

- OS：Windows x64（10.0.26300）
- Node：v24.21.0
- Git：2.52.0.windows.1
- PowerShell：5.1.26100.10248
- domain-harness：0.11.11
- SDK SHA-256：`5ea2a438f891cd7302b5e0764afa6bb35f341444166907e63ca48a233334e4d3`
- 依赖：按锁文件通过本机 pnpm 缓存离线恢复，未改锁文件；原生 SQLite 在 Windows/Node 24 下实际运行。

## 3. 原生回归：PASS

| 检查 | 通过 | 失败 | 跳过 | 备注 |
| --- | ---: | ---: | ---: | --- |
| Host / Business / Contracts / Web 类型检查 | 4 组 | 0 | 0 | 全部通过 |
| Business | 196 | 0 | 0 | 196/196 |
| Web | 167 | 0 | 0 | 167/167，使用完整递归模式 |
| 全部节点 | 1,070 | 0 | 0 | 1,070/1,070 |
| J01–J08 | 46 条 | 0 | 0 | 8 个 journey 均 PASS，`liveAcceptance=NOT_RUN` |
| 失败反馈/证据专项复跑 | 39 | 0 | 0 | I01、SIM、D01、H09、H10，与节点总数重叠 |
| Windows 路径与生命周期专项 | 6 | 0 | 0 | 包含云端三项跳过，与节点总数重叠 |

云端的三项 Windows 跳过在本地均实际执行通过，没有以云端跳过代替原生结果。

## 4. 安装、恢复与原生生命周期：PASS

| 检查 | 结果 |
| --- | --- |
| 安装恢复 | `restored=true` |
| 内容漂移 | `driftRefused=true` |
| 制品 | 823 文件 |
| 制品 pin | `f54d307467bc578f96ea8f6961f93999bcbaa0a6252eb540cd0ab0a783ed02b5` |
| 安装图书借阅探针 | `INSTALLED_LIBRARY_INTAKE_OK` |
| Windows 大小写路径别名 | 通过 |
| PowerShell 语法 | 通过 |
| 跨 cwd 生命周期 | 通过 |
| 原生 SQLite / 安装移位 | 通过 |

首次并行执行全量节点和打包时曾出现：

```text
Error: MISSING_FEATURE threads/
```

首个失败命令为 `node scripts/v220/package/stage.mjs <candidate>`。当时 M01 也在调用同一打包脚本，共享 `apps/tally-web/dist`；当前 bundle 中实际存在 `threads/`。在无并发构建的条件下原样复跑，打包及安装探针均通过。该现场属于验收调度竞争，未修改源码或门禁。

## 5. Workflow / Element / 独立双人链路：PASS（受控夹具）

使用 ZCode 内置浏览器连接唯一新建的临时 loopback 服务。模型由 `directFetch` 受控提供，验证器由 `verifyEngineering` 受控注入；没有外部 API 调用。

实际确认：

1. Owner 首次创建账户、LibraryLoans 项目和 v1.0.0。
2. 需求目标为“图书借阅与归还，禁止导出文件”，执行者为 `direct-llm`，未审核时保持阻断。
3. PRD、ARCH 通过 `EngineeringWorkflowElement` 实际执行，而不是 notes-only；SDK `runRecognitionHandling` 位于实际生成路径。
4. D1 形成候选，首次 IT 返回 `FAILED / VERIFICATION_FAILED`，失败项为 `unexpected export`。
5. 第二次 D1 输入包含旧候选、失败项、观察和复现步骤；输入摘要与执行账本一致。第二次 IT 为 `CHANGED`。
6. Q1、Q2、Q3 均为 `CHANGED`，验证器 run 分别为 `native-check-3`、`native-check-4`，没有复用。
7. Owner 自审 QA 返回 `QA_REQUIRED`，未放行。
8. 把 ACCEPT 放进结构化“目标”字段仍返回 `QA_REQUIRED`，因为实际指令为 JSON 而非逐字 ACCEPT。
9. 独立 reviewer 逐字提交 `ACCEPT 0c4e4eed8504f6952ef6c03d05c8ae052e093841bc0cd1852fcd72c50eefefe4`，QA 为 `CHANGED`，测试阶段 4/4 完成。

脱敏证据：`R1-BROWSER-EVIDENCE.json`。

### 失败候选证据

通用夹具最初的 ARCH 输出没有任务要求的完整字段，连续得到 `INVALID_PROPOSAL`；补齐不同备选、排除理由及每个判据的 `id` 后，并提供新的架构输入，ARCH 才变为 `CHANGED`。这些失败证明错误候选不会自动晋级，不把夹具修正描述为产品缺陷修复。

## 6. 剩余问题，交云端继续处理

### R1-ISSUE-01 · 非 D1 失败后的 NO_PROGRESS 解锁不足

`routes/project.ts` 对所有 agent 任务注入 `previousInput`，但失败反馈只为 D1 构造。PRD、ARCH、Q1 等任务在输入不变时再次失败/重试会命中 `EngineeringWorkflowElement` 的 `NO_PROGRESS`，缺少明确的用户侧解锁通道。此次通过提供新信息改变输入后继续，未绕过该限制。建议云端提供带新证据的通用反馈路径或明确的重试语义。

### R1-ISSUE-02 · QA 成功路径的 reason 标签错误

`routes/project.ts` 的 QA 成功路径调用 `result(task,current(),'STALE_CONTEXT',...)`。`current()` 为真时结果是 `CHANGED`，但成功原因仍写作 `STALE_CONTEXT`，影响日志和审计语义。建议将成功原因置空，仅在上下文确实过期时返回该代码。

### R1-ISSUE-03 · 验证 run 唯一性范围建议加强

Q2/Q3 会防止互相复用 run，但建议将可信验证器的 run 唯一性约束扩展到完整候选/阶段证据链，并保留全局去重记录，避免其他任务间重放。

## 7. NOT_RUN / BLOCKED

| 项目 | 状态 | 原因 |
| --- | --- | --- |
| 包内 Playwright 整体脚本 | BLOCKED（未执行） | 用户要求不使用 Playwright；没有安装或调用 Playwright，改用 ZCode 内置浏览器完成等价流程 |
| 真实供应商与独立外部 CI | NOT_RUN | 本轮只使用受控提供方和验证器，没有外部调用授权与外部回执 |
| `compare-generation` 模型质量实验 | NOT_RUN | 没有独立外部评测数据，不能声称质量提升百分比 |
| 生产部署、apply、resume、上线切换 | NOT_RUN | 包内明确禁止；未执行 |
| 既有 Tally 实例与真实数据库 | NOT_RUN | 只操作隔离工位和临时数据 |

因此，本报告不给出“真实模型质量提升”或“生产验收通过”的结论。

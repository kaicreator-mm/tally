# Tally v2.2.0 R10.7 · 数据工程领域包 Windows 本地验证

[机器摘要](evidence/data-local/validation-summary.json) · [证据完整性](evidence/data-local/SHA256SUMS) · Issue #783 / Draft PR #784

## 1. 身份、环境与边界

- 输入基线：`7dcb347f3f52239d8c731dbdf457772aaa974dce`，tree `5bd6646175af9ab89b18c10592a516877286a50d`。PR #784 回读的远端 HEAD 与基线一致，没有额外后续提交。
- 实际验证源码：`92a5964e5f50596cc00b16d8bdfd0ad8f3bd98cf`，tree `0c1b134d16c897ee416f4c1375bbd7ddd78c99ad`。源码、产品修复和回归测试先提交；本报告与脱敏证据为后续文档提交。
- Windows 原生 Node 24.21.0、npm 11.19.0、Python 3.14.7、Google Chrome 159.0.8154.113。沿用此前已安装的本地 SDK 与依赖，没有重新安装私有运行时。
- 所有安装、数据库、下载、检查点及输出均使用一次性中文/空格或任务隔离目录；真实用户数据库、常驻 `main`、模型权重和生产配置未修改。
- 未启动训练、未下载模型权重、未占用 GPU、未进入 R10.8，未合并或发布。本报告是本地候选验证，不是独立最终验收或 Release Qualification。
- 修复后开放产品发现：**P0=0，P1=0，P2=0**。环境阻塞与未运行项见第 7 节，不用本地 PASS 替代它们。

## 2. 最终源码门禁

| 命令或范围 | 实际结果 | 退出码 |
|---|---:|---:|
| `node scripts/v220/verify.mjs --task R10` | 17/17，fail/skip 0；Host、Contracts typecheck 通过 | 0 |
| R10、R91、H10、K03、E01、R81/C06 migrations 联合回归 | 79/79，fail/skip 0 | 0 |
| `npm --prefix apps/tally-web test` | 183/183，fail/skip 0 | 0 |
| Web TypeScript（直接运行仓库 tsconfig） | 无错误 | 0 |
| `npm --prefix apps/tally-web run build -- --manifest` | 174 modules；主包 697.99 kB，gzip 241.03 kB；保留既有体积提示 | 0 |
| `node scripts/v220/runtime-gate.mjs --web-dist apps/tally-web/dist` | `ok=true`，零发现 | 0 |
| `node tests/v220/cutover/smoke.mjs` | 952 文件；恢复成功、篡改拒绝；pin `ee4c150844132729d159dc2b03f14c92c76eb1ba07a2eab3f6de28efbf281c6f` | 0 |
| `CHROMIUM_PATH=<真实 Chrome> python tests/v220/nodes/R10/browser.py` | 390/1280 × 中英文；挂载、预览、确认、降级、重挂载、无横向溢出 | 0 |
| `CHROMIUM_PATH=<真实 Chrome> python tests/v220/nodes/R10/windows.py` | 32/32，完整安装与数据旅程 | 0 |

证据：[R10](evidence/data-local/r10-verify.log) · [联合回归](evidence/data-local/joint-regression.log) · [Web](evidence/data-local/web-tests.log) · [Web 类型](evidence/data-local/web-typecheck.log) · [构建](evidence/data-local/web-build.log) · [runtime gate](evidence/data-local/runtime-gate.log) · [安装烟测](evidence/data-local/cutover-smoke.log) · [Chrome 组件](evidence/data-local/browser.log) · [Windows](evidence/data-local/windows.log) · [Windows 回执](evidence/data-local/windows-receipt.json)。

## 3. 产品缺陷、反例与修复

### 3.1 P1 · 教师请求计费后才拒绝不可导出的批次

- 修复前反例：8 个种子、每个目标最大 4096 UTF-16 单元时，工厂实际调用 provider 8 次后才报 `BATCH_LIMIT`，并留下无法交付完整批次的 checkpoint。[初始失败](evidence/data-local/data-proof-regression-initial-failure.log)。
- 修复：在创建 `active`、预留 attempts 或发起请求之前，以来源、保护集、全部 seed、最大目标和预算 attempts 构造最坏批次；无法落入 32768/256 限制时直接 `BATCH_LIMIT`。
- 回归：同反例现在调用数为 0，`active` 与 checkpoint 均不创建。已有显式重试、增量追加、已完成行不重发合同不变。[修复后](evidence/data-local/data-proof-regression.log)。

### 3.2 P1 · 批次证明和 manifest 没有完整重验

- 修复前反例：篡改 `batchReportDigest`，即使审核 `proofDigest` 被同步重算，manifest 仍返回 200。[初始 manifest 反例](evidence/data-local/proof-manifest-initial-failure.log)。
- 修复：Data 0.2.0 dataset 在验收、引用与 manifest 路径统一核对 FIT 正文 SHA、原始批次 SHA、`batchReportDigest`、审核 SHA 与 proofDigest。
- 回归：篡改报告摘要、原始批次摘要或许可来源均为 409；合法成果修订后重新提交、旧引用与旧 manifest 保持可读。Data 0.1.0 不带新证明字段的历史 dataset 继续 produce/accept/manifest，其他历史 artifact 类型也不被要求新增 `review.sha`。
- 初次实现曾把 `review.sha` 过宽应用到所有历史 manifest，联合回归正确失败；收窄后相关隔离测试与 79/79 联合回归通过。[失败轮](evidence/data-local/joint-regression-initial-failure.log) · [兼容隔离](evidence/data-local/manifest-compatibility-isolated.log)。

### 3.3 P1 · 真实教师提示没有明确中缅目标语言

- 真实请求修复前使用 `Translate zh-my`，两个合成输入分别得到英文和马来语，Worker 以 `TARGET_SCRIPT_UNEXPECTED` 阻断冻结。[真实负例](evidence/data-local/teacher-real-wrong-language.log)。治理阻断是正确的，提示方向不明确是实现缺陷。
- 修复：`zh-my` / `my-zh` 在工厂和 Worker 中使用完全一致的显式 Chinese/Burmese/Myanmar 指令；提示摘要同步覆盖新文本。
- 修复后仅再调用 1 次，输出缅文并通过真实 Worker 筛查；语义翻译质量仍标 `NOT_EVALUATED`，不以脚本正确代替人工翻译验收。[修复后摘要](evidence/data-local/teacher-real-fixed-validation.json)。

### 3.4 P2 · HF 文件摘要依赖响应压缩实现

- 修复：HF GET 固定 `Accept-Encoding: identity`，非 identity `Content-Encoding` 明确拒绝；补跨域重定向、错误编码和 32769 字节负例，避免把 Node 自动解压后的字节误当原文件摘要。
- 真实固定 revision 下载无内容编码，独立下载与工厂摘要均匹配。[真实 HF 摘要](evidence/data-local/hf-real.json)。

## 4. 真实数据工厂与在线服务

### 4.1 本地 JSONL

两条个人合成、不同方向 FIT 行在隔离目录导入成功，批次 SHA-256 为 `e83e52a791f6d3d06d7cc337901171ad7076592308a13ba8b0a5693204a37682`。第一次因测试驱动未创建输出父目录而 `ENOENT`，未产生 run/batch；创建私有父目录后成功，没有把该 setup 错误算作产品通过。[初始失败](evidence/data-local/local-factory-initial-failure.log) · [成功](evidence/data-local/local-factory.log) · [摘要](evidence/data-local/local-factory.json)。

### 4.2 真实 Hugging Face

- 数据：`relaxed-constraints/bondi-jsonl-roundtrip-fixture/documents.jsonl`，公开非 gated、CC0-1.0、335 字节。
- 固定 revision：`728737fcabb7238a8fea75523899d7c4cb5ac54b`；独立真实下载 SHA-256：`6aacc2dea427c04006ff552d0969362b6d8e9b84319d088dc20ae48974758043`。
- 工厂真实下载与正确摘要校验通过，随后按合同以 `UNKNOWN_FIELD` 拒绝不兼容 schema；错误摘要为 `HF_INTEGRITY`，未加 `--online` 为 `HF_DISABLED_OR_UNPINNED`。[正确摘要后拒绝](evidence/data-local/hf-real-correct-digest-schema-refusal.log) · [错误摘要](evidence/data-local/hf-real-wrong-digest.log) · [离线拒绝](evidence/data-local/hf-real-offline.log)。
- **兼容 HF FIT 成功导入 = ENV_BLOCKED。** 实际公共 API、文件树和全文检索未找到同时满足明确许可、小体积、固定 revision、七字段 zh-my/my-zh、`origin=hf` 的现成数据。上述 CC0 fixture 只证明真实下载/摘要及 schema 拒绝，**不算成功 FIT 导入**，未上传新数据集规避该缺口。

### 4.3 真实 DeepSeek

- 只发送个人合成 FIT 源句与方向；未发送保护集、密钥、真实用户语料。模型固定 `deepseek-flash`，禁用 thinking，无自动重试。
- 修复前真实请求 2 次，`budget=2 / attempts=2`：生成、checkpoint 重放、增量追加、首行保持不变和预算耗尽停止均执行；重放及超预算新增请求均为 0。两条输出被语言脚本治理阻断。
- 修复后真实请求 1 次，`budget=1 / attempts=1 / pending=false`：缅文候选通过 Worker，离线重放逐字节一致且零新请求，checkpoint 不含 key。[调用](evidence/data-local/teacher-real-fixed-call.log) · [重放](evidence/data-local/teacher-real-fixed-replay.log) · [摘要](evidence/data-local/teacher-real.json)。
- **真实请求总计 3 次**。保护集重叠在 provider 请求前拒绝，零 checkpoint/active、零请求；超预算请求为零。[保护集](evidence/data-local/teacher-real-protected.log) · [预算](evidence/data-local/teacher-real-over-budget.log)。
- 未人为制造真实 UNKNOWN 请求，未使用 `--retry`，未读取供应商计费后台；因此真实异常计费和 provider 侧账单核对为 NOT_RUN，客户端 attempts 不冒充第三方账单。

## 5. 数据治理矩阵与完整用户旅程

真实 Worker、Host、安装版和 Chrome 共同覆盖：

| 范围 | 实际验证 |
|---|---|
| 正常 FIT、来源/许可、重复 ID、额外角色映射 | 合法本地/教师批次可筛查；缺许可、`unknown/none/n/a`、重复 ID、额外字段拒绝或阻断冻结 |
| 精确/近重复、同输入冲突目标、同族不同句 | 质量报告区分重复、冲突、待复核；保护族 NFKC 命中即使句子不同也隔离 |
| 跨集合与反向翻译泄漏 | 正向 source、反向 target、精确与三字符 Jaccard 命中只生成 report，不回传保护内容 |
| DEV_SELECTION / RETENTION / INDEPENDENT_EVAL | 非 FIT 角色混入 FIT 拒绝；保护池角色与 ID 分裂拒绝 |
| 扫描截断、未决复核、冲突 | `near_scan_truncated`、review/rejected/conflict 均 `freezeBlocked`，FIT rows 为空 |
| 批次与提示摘要篡改 | source、promptDigest、batch digest、batchReportDigest、proof/review 篡改拒绝 |
| 修订重交、重复提交、历史版本 | 非法 FIT 修复后可生成新标签；合法重复 label 409；旧成果/旧计划/manifest 与固定引用不漂移 |
| 撤权、未验收、错误类型、能力缺失 | 未验收/错 kind 409，撤权 source 与 consumer preview 均 403，缺 training 只预览且执行 409 |

Windows 真实安装版依次完成需求锁定、方案五步流、执行生成候选、验证独立验收、成果回读；随后创建独立 Model 项目并把指定 dataset 成果绑定到 recipe。32 项检查还覆盖中文/空格路径、只读安装目录、数据目录拒绝写入与恢复、双窗口 CAS、重启锁稳定、英文/中文、390/1280、卸载重挂载及权限撤销。[回执](evidence/data-local/windows-receipt.json) · [390 中文截图](evidence/data-local/windows-narrow-390.png)。

## 6. 驱动失败与归因记录

- 直接调用内部 `probe.mjs` 缺少专用 fd 3，产生 `EBADF`；改用公开 `node --test`，没有把它算作产品失败。[日志](evidence/data-local/probe-driver-failure.log)。
- Web 没有 `typecheck` npm script；按既有证据中的直接 `tsc -p apps/tally-web/tsconfig.json` 入口执行并通过。[日志](evidence/data-local/web-typecheck-driver-failure.log)。
- Windows 驱动仍对 data 0.2.0 调用旧 `report` 步骤，得到正确 422；改为合法 `screen-fit` 完整批次，并补方案/成果旅程。另加 Data 0.1.0 Host 回放，避免把驱动漂移误报为历史兼容故障。[初始 422](evidence/data-local/windows-initial-422.log)。
- 新增测试自身两次 `.mjs` 类型标记语法错误均在产品反例执行前暴露并修正；保留在合并失败日志中，不计产品缺陷，也不计通过数。

## 7. 阻塞、未运行与证据完整性

- **ENV_BLOCKED：** 兼容的公开 HF FIT 数据未找到；Windows 100%/125%/150% 实际系统缩放沿用同主机既有 `DISPLAY_SCALE_COMBOBOX_NOT_FOUND` 阻塞，本轮未改变系统设置，也未用 viewport/DPR 冒充。
- **NOT_RUN：** 真实 UNKNOWN 计费重试、供应商账单回读、模型权重、训练、GPU、R10.8、独立 exact-source 审核、Release Qualification、合并和发布。
- **CI = NOT_TRIGGERED：** 推送后远端 HEAD 已回读；GitHub statuses/check-runs 均为 0，Woodpecker 最近 100 条中 exact-SHA 流水线为 0。`.woodpecker/ci.yaml:3-5,46-47` 的 push/pull_request 与 manual 均只接受 `main`、`version/*`，当前 `planning/*` 被过滤；无失败流水线，Google Drive 错误日志为 NOT_REQUIRED。[回执](evidence/data-local/ci-after-push.json)。
- 生产构建继续有大 chunk 提示；不影响退出码，未为消提示改变打包范围。
- 证据只含合成账号/数据、公开元数据、摘要和脱敏日志/截图；不含密钥、保护集原文、私有 SDK、SQLite、锁、node_modules、原始 HF 下载或真实用户数据。
- 所有 JSON 已重新解析；本机路径与密钥模式扫描无实际残留。`SHA256SUMS` 覆盖证据目录全部文件（自身除外）。

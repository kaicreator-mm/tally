# Tally v2.2.0 R10.9 · 研究、翻译与跨领域协作 Windows 本地验证

[机器摘要](evidence/research-local/validation-summary.json) · [证据完整性](evidence/research-local/SHA256SUMS) · Issue #783 / Draft PR #784

## 1. 身份、环境与结论边界

- 输入基线：`ce70e8a34c08682703aaae137365db73de92e089`，tree `7e5c4b4ffd7ea8fb855f4ec7c7411e73a6135874`；与任务指定 BASE_HEAD/BASE_TREE 完全一致。原工位的 `56a5d78b` 是该基线的父提交，快进后无后续提交被丢弃。
- 实际验证源码：`2fd36c8c116cc6157f19c78bdc824f515cfe67c7`，tree `8694e77a39aba562a8c2c89d009eda6bd20719c0`。产品修复与测试驱动先提交，报告和脱敏证据为后续提交。
- ADS `4.18.0`（revision `2c395c55569fe2edf3f4135f12d3d069e526d0b7`）；Windows 11 `10.0.26300`、Node `24.21.0`、npm `11.19.0`、Python `3.14.7`、Chrome `159.0.8154.113`。复用既有 SDK、domain-harness、domain-elements 和本地依赖。
- 全部项目、SQLite、安装目录、训练输入、检查点和导出均使用一次性中文/空格或隔离临时目录。未修改常驻 main、真实用户数据库、生产配置或现有训练队列。
- 本报告是本地候选验证，不是独立最终验收、Release Qualification、合并或发布。修复后本范围内开放产品发现 **P0=0、P1=0、P2=1**；保留项仅为“单份模型成果不能脱离原始授权输入及环境独立重算”，见第 7 节。

## 2. 基线与最终门禁

基线为 R10 **28/28**、Windows 联合 **90/90**、Web **184/184**、安装 **956 文件**、现有 Windows **40 项**，全部通过。任务给出的联合 **91/91 是 Linux 基线**；Windows 基线和最终计数分别报告，未混用。

| 命令或范围 | 最终结果 | 退出码 |
|---|---:|---:|
| `node scripts/v220/verify.mjs --task R10` | **36/36**，fail/skip 0；Host、Contracts typecheck 通过 | 0 |
| R10、R91、H10、K03、E01、R81/C06 `migrations.test.mjs` 联合回归 | **98/98**，fail/skip 0 | 0 |
| `npm --prefix apps/tally-web test` | **184/184**，fail/skip 0 | 0 |
| Web TypeScript（仓库 tsconfig 直跑） | 无错误 | 0 |
| `npm --prefix apps/tally-web run build -- --manifest` | 176 modules；主包 705.93 kB，gzip 243.81 kB；保留大分块提示 | 0 |
| `node scripts/v220/runtime-gate.mjs --web-dist apps/tally-web/dist` | `ok=true`，零发现 | 0 |
| `node tests/v220/cutover/smoke.mjs` | **956 文件**；恢复成功、篡改拒绝；pin `d94ec09b979b6b591e5d83d9854f63f15d6c14b60e63fe76e3038bd227e763ac` | 0 |
| `CHROMIUM_PATH=<真实 Chrome> python tests/v220/nodes/R10/browser.py` | 390/1280 × 中英文；挂载、表单、错误反馈、卸载/重挂载 | 0 |
| `CHROMIUM_PATH=<真实 Chrome> python tests/v220/nodes/R10/windows.py` | **55 项检查**，真实安装版完整 Data → Model → Evaluate → Research 旅程 | 0 |

证据：[R10](evidence/research-local/r10-final.log) · [联合回归](evidence/research-local/joint-final.log) · [Web](evidence/research-local/web-final.log) · [Web 类型](evidence/research-local/web-typecheck-final.log) · [构建](evidence/research-local/web-build-final.log) · [runtime gate](evidence/research-local/runtime-gate-final.log) · [安装烟测](evidence/research-local/cutover-smoke-final.log) · [Chrome 组件](evidence/research-local/browser-final.log) · [Windows](evidence/research-local/windows-final.log) · [Windows 回执](evidence/research-local/windows-final-evidence/windows-receipt.json)。

## 3. 真实跨领域项目连续旅程

真实 staged 安装包、安装版 Host、Web、Chrome 和 Python worker 共同完成，不使用进程内 Host 或浏览器 mock 代替：

1. 创建数据工程项目，锁定 `data.dataset` 并实际附加 Translation；方向行数与样本族 coverage 进入数据证据。
2. 生成、验收合成中缅 FIT 数据集；未验收成果和错误用途绑定均返回 409。
3. 在成果页通过“基于成果创建项目”创建 Model 项目，确认 `recipe` 自动绑定原数据集项目、版本和成果 SHA。
4. 锁定 `model.finetune` 并附加 Translation，执行 8 步 CPU 小模型训练；训练证据记录 `zh-my`，真实前半程暂停、Host 重启、D2 恢复和连续训练对照通过。
5. 验收并导出模型适配器；导出字节与已验收成果一致，原始权重不进入归档。
6. 从模型成果创建 Score 项目，确认 `score-dev` 自动绑定正确模型；原 DEV 重载评分与 E1/E2 一致。
7. 使用原始授权 FIT、DEV、RETENTION 完成 `FULL_CPU_REPLAY`，验收评测报告。
8. 从回放报告创建 Research 项目，确认 `compare` 自动绑定正确报告；锁定 `research.study` 并附加 Translation。
9. 完成双向实验预注册、验收、配对记录、QUALIFIED 报告验收和浏览器导出；模型计划及成果数量不因研究结论改变。
10. 重启 Host，逐项目核对计划、引用、成果 SHA 和正文。
11. 撤销最上游数据项目 owner 授权：Data、Model、Score、Research 及下游 manifest 全部 403；无上游依赖的独立 Research 仍可读。
12. 恢复授权：全部历史项目重新可读，Research 引用和报告 SHA 保持准确。

同时建立无模型、无上游链接的独立 Research 项目，完成 NEGATIVE 和 STOPPED 报告验收；NEGATIVE 报告真实导出通过。

自动绑定与跨页导航：[数据集→模型](evidence/research-local/windows-final-evidence/windows-receipt.json) · [模型→评测](evidence/research-local/windows-final-evidence/windows-receipt.json) · [评测→研究](evidence/research-local/windows-final-evidence/windows-receipt.json)。55 项布尔检查及撤权/恢复回执均在该文件中。

## 4. Research 正反例矩阵

| 范围 | 结果 |
|---|---|
| 合法预注册、方案冻结、验收后方可提交 | PASS；未验收提交 Host 409，Web 禁用提交 |
| 重复样本 ID、缺少单向样本、非法方向 | PASS，注册拒绝 |
| 重复样本臂、未知样本/臂、缺失实验臂 | PASS；重复/未知拒绝，缺臂为 INCOMPLETE 且不排名 |
| 协议不一致、预算漂移、非法或空指标 | PASS，全部 fail-closed |
| 失败记录完整性、达到停止条件 | PASS；失败原文保留，达到阈值为 STOPPED，无配对排名 |
| STOPPED 后重复提交 | PASS，Host 409，已从可选注册中排除 |
| QUALIFIED / NEGATIVE / INCOMPLETE / STOPPED | 四状态均通过；NEGATIVE、STOPPED 可验收，NEGATIVE 可导出 |
| 不自动修改模型配方 | PASS；`automaticPromotion=false`，真实模型计划与成果数不变 |
| 错误版本、跨项目预注册引用 | PASS，均返回 409 |
| 已验收方案正文、原始 proof 摘要篡改 | 修复后 PASS，均返回 409 |

专项 12/12：[研究 Host 与矩阵](evidence/research-local/research-host-fixed.log)。修复前两个篡改反例均错误返回 200：[修复前](evidence/research-local/research-host-initial-failure.log)。

## 5. Translation 双向专项

- `zh-my`、`my-zh` 分别报告样本数、场景、质量差、退化样本、术语缺失和资源；Data coverage 另验证方向行数与样本族数。
- 单向样本缺失、必需术语缺失、候选低于质量下限均失去晋级资格，资源优势置为 `null`。
- 一向提升 20、另一向退化 1 的反例为 NEGATIVE；平均值提高但 `my-zh` 退化仍为 NEGATIVE，不能被均值掩盖。
- Unicode NFC 子串命中与缅文/中文术语缺失分别通过；合成术语使用 NFC/NFD 等价形式，未依赖固定缓存目录。真实安装路径含中文和空格。
- 真实主旅程两个方向均 QUALIFIED；独立负例保留方向级资源和质量原始测量，但不自动晋升配方。

证据：[双向矩阵](evidence/research-local/research-matrix-fixed.log) · [预注册英文 390](evidence/research-local/windows-final-evidence/research-preregistration-390-en.png) · [配对记录中文 390](evidence/research-local/windows-final-evidence/research-paired-runs-390-zh.png) · [方向级结果](evidence/research-local/windows-final-evidence/research-direction-results-390-zh.png)。

## 6. 兼容性、UX 与恢复

- R10.4、R10.6、R10.7、R10.8 历史锁随 R10/联合回归继续通过；显式解锁、恢复、旧项目合法步骤、旧 Data 0.1.0 回放及历史成果字节兼容通过。
- 真实 Chrome 验证中文、英文、390、1280 的研究表单、实验记录、方向级结果、负结果提示、停止状态和跨项目导航；窄屏无横向溢出。
- Host 重启后五类项目计划、链接和成果一致；安装目录只读启动、数据目录 ACL 拒绝与恢复、安装包篡改拒绝通过。
- **真实 Windows 100%/125%/150% 系统缩放 = ENV_BLOCKED。** 未提供 `R10_SCALE_DRIVER`，未改变系统设置；viewport 仅用于布局验证，未记为系统缩放 PASS。

## 7. R10.8 P2 受控回放复验

使用原始授权 FIT、DEV、RETENTION，在相同 CPU、Python、训练模块和输入锁下从零重跑：

- 胜出与未胜出两臂数值、RETENTION 损失、E2 和 recovery receipt 全部重算一致；真实安装版返回 `FULL_CPU_REPLAY`。
- D2 胜出、落败、保留集退化回退 SFT 均通过；本轮回放实态为 `ROLLBACK_TO_BASELINE`。
- 修改未胜出臂 loss、RETENTION loss、FIT/DEV/RETENTION 输入、配方、输入锁或候选摘要均拒绝。
- 撤销原始数据集权限后，Host 回放返回 403；恢复授权后的历史引用另经真实安装版验证。
- 回放成果不包含 RETENTION 原文；证据只保存摘要、decision 和数值结果。

专项 8/8：[模型回放与撤权](evidence/research-local/model-replay-hardening.log)。

**保留边界（P2=1）：** 单份模型成果只有胜出 adapter 和报告摘要，不能独立证明不同 candidate 的未胜出臂及 RETENTION 数值。受控回放必须提供原始授权 FIT、DEV、RETENTION，并复现 CPU、Python、训练模块、recipe、seed 和输入锁；本轮未把“受控输入下可重算”扩张成“单成果可独立重算”。

## 8. 缺陷修复与失败归因

### 产品修复

1. **P1 · 原始预注册 proof 可被篡改后继续实验。** 验收 Research 成果时保存 `review.proofDigest`，提交 compare 时核对封印。
2. **P1 · 修改方案正文并重挂 review SHA 可绕过冻结。** 在 proof 中保存注册正文 `output` 摘要，compare 同时核对正文 SHA、proofDigest、计划、来源和 review。

修复提交 `bafc5e51`；Chrome 驱动同步提交 `701dc608`；Data/Model Translation 覆盖提交 `2fd36c8c`。修复后 12/12 专项、R10 36/36 和联合 98/98 通过。

### 驱动失败，不计产品缺陷

- `probe.mjs` 直跑缺少 fd 3、NFC 反例误选无分解形式的缅文、原生 Host scope 形态不一致，均按实际入口/夹具修正。
- Windows 详情父级定位、重复点击已展开 summary、回放字段误写为 E1/E2、Python 循环变量覆盖 FIT 样本，分别修正；R5 持久 attempt 记录帮助确认最后是 fixture 数据缺失而非产品回归。
- Chrome Study 在 React 提交前填写上一张 Model 表单，导致 label 为空；改为等待 Study 挂载和保存调用。

逐项原因、修复与复用结论见 [driver-attempts.log](evidence/research-local/driver-attempts.log) 和 [EXPERIENCE.md](EXPERIENCE.md)。

## 9. 剩余项、CI 与证据安全

- **开放产品 P0/P1/P2：0/0/1。** 仅第 7 节单成果独立重算边界；本轮两项 P1 已修复并回归。
- **ENV_BLOCKED：** 真实 Windows 系统缩放；R10.7 兼容公开 HF FIT 全流程缺口不由本轮结果替代。
- **NOT_RUN：** GPU 训练、真实模型权重/真实翻译质量、付费 API、生产部署、持久 worker 异常终止自动恢复、独立最终验收、Release Qualification、合并和发布。
- **CI：** `.woodpecker/ci.yaml:3-5,46-47` 仅允许 main、version/*；planning 分支及本精确源码不作为通过流水线声明，状态为 **NOT_TRIGGERED**。推送后的 REMOTE_HEAD 和 exact-SHA 流水线另行回读；若无失败流水线，Google Drive 错误日志为 NOT_REQUIRED。
- 证据只含合成账号/数据、摘要、日志和截图；不含凭证、真实保护集、用户数据库、私有 SDK、模型权重或适配器正文。`SHA256SUMS` 覆盖证据目录全部归档文件（自身除外）。

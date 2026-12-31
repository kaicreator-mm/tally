# Tally v2.2.0 R10.8 · 模型工程领域包 Windows 本地验证

[机器摘要](evidence/model-local/validation-summary.json) · [证据完整性](evidence/model-local/SHA256SUMS) · Issue #783 / Draft PR #784

## 1. 身份、环境与结论边界

- 输入基线：`ade128267353ba836d38db222c6539d38972c5de`，tree `d53312cdb08df44611d38dd1d7d8a5726355fef2`；与任务指定 BASE_HEAD/BASE_TREE 完全一致。
- 实际验证源码：`44711c3bc243f64bcbdfb25677d835a9695267d0`，tree `e70fcf7b3428b9f04109a3f34e594762ca78e3ee`。产品修复与回归测试先提交；本报告、机器摘要和脱敏证据为后续文档提交。
- ADS `4.18.0`；Windows 原生 Node `24.21.0`、npm `11.19.0`、Python `3.14.7`、Chrome `159.0.8154.113`。沿用既有本地 SDK 和依赖。
- 所有安装目录、数据库、训练输入、检查点和导出文件均使用一次性中文/空格或隔离临时目录。未修改真实用户数据库、常驻 main、生产配置或已有训练队列。
- 本报告是本地候选验证和增量源码审核，不是独立最终验收、Release Qualification、合并或发布。修复后本范围内开放产品发现 **P0=0、P1=0、P2=1**；剩余 P2 是未随成果保存的非胜出臂权重及 RETENTION 原文导致的独立数值重算边界，见第 10 节。环境阻塞和未运行项不得据此视为通过。

## 2. 最终源码门禁

| 命令或范围 | 实际结果 | 退出码 |
|---|---:|---:|
| `node scripts/v220/verify.mjs --task R10` | **25/25**，fail/skip 0；Host、Contracts typecheck 通过 | 0 |
| R10、R91、H10、K03、E01、R81/C06 `migrations.test.mjs` 联合回归 | **87/87**，fail/skip 0 | 0 |
| `npm --prefix apps/tally-web test` | **183/183**，fail/skip 0 | 0 |
| Web TypeScript（直接运行仓库 tsconfig） | 无错误 | 0 |
| `npm --prefix apps/tally-web run build -- --manifest` | 175 modules；主包 700.93 kB，gzip 242.13 kB；保留大分块提示 | 0 |
| `node scripts/v220/runtime-gate.mjs --web-dist apps/tally-web/dist` | `ok=true`，零发现 | 0 |
| `node tests/v220/cutover/smoke.mjs` | 954 文件；恢复成功、篡改拒绝；pin `b93a1c9b17007b1c2536e83a8ce7e21277f9f08f51a9c4cb1890099f502be58e` | 0 |
| `CHROMIUM_PATH=<真实 Chrome> python tests/v220/nodes/R10/browser.py` | 390/1280 × 中英文；组件挂载、表单、错误反馈、卸载/重挂载 | 0 |
| `CHROMIUM_PATH=<真实 Chrome> python tests/v220/nodes/R10/windows.py` | **40 项检查**，真实安装版完整 Data → Model → Evaluate 旅程 | 0 |

证据：[R10](evidence/model-local/r10-verify.log) · [联合回归](evidence/model-local/joint-regression.log) · [Web](evidence/model-local/web-tests.log) · [Web 类型](evidence/model-local/web-typecheck.log) · [构建](evidence/model-local/web-build.log) · [runtime gate](evidence/model-local/runtime-gate.log) · [安装烟测](evidence/model-local/cutover-smoke.log) · [Chrome 组件](evidence/model-local/browser.log) · [Windows](evidence/model-local/windows.log) · [Windows 回执](evidence/model-local/windows-receipt.json)。

基线 Windows 联合回归在新增测试前为 84/84；R10.8 文档中的 Linux 历史基线为 85/85，属于不同工具链和历史源码。最终 Windows 87 项包含本轮新增的 3 个测试，不将不同基线数字混作同一计数。

## 3. R10.7 增量复核

- 对既有 `data-local/SHA256SUMS` 逐项复核 **39/39**；原始 Data 0.2.0 证据未被改写。[复核](evidence/model-local/r107-incremental-evidence-check.log)
- R10.7 教师输出 JSON 转义容量反例随本轮 R10 和联合回归再次执行：七个种子、每次最多 4096 个引号时，仅请求一次即停止，后续种子不再计费；checkpoint 已完成行数为零。
- 既有许可/预算、目标语言、HF identity 编码、批次证明、manifest 和撤权矩阵继续通过。兼容公开 HF FIT 导入仍是 R10.7 的环境缺口，不由本轮 CPU 结果替代。

## 4. 真实安装版 CPU 工程旅程

真实 staged 安装包、安装版 Host、Web、Chrome 和 Python worker 共同完成下列步骤；不是 `installed.test.mjs` 的进程内替代，也不是浏览器 mock。

1. 通过真实 Web 创建 Data 项目，预览并锁定 `data.dataset` / Data 0.2.0。
2. 使用合成中缅 FIT 数据执行 `screen-fit`，验收 dataset；未验收引用和错误用途均被 409 拒绝。
3. 创建独立 Model 项目并配置 `engineering,model`。
4. 将指定项目、版本和 dataset 成果绑定到 `recipe`。
5. 预览并锁定 `model.finetune` / Model 0.2.0。
6. 配置 `copy-prior-v1`、`unicode-char-v1`、CPU、seed 42、rank 2、steps 8、D2 recovery。
7. 提交合法 DEV_SELECTION JSONL。
8. 在 Chrome 启动真实 CPU 训练，勾选半程暂停。
9. 实际完成前 4 步计算并保存带 pin、代码/输入锁和权重摘要的检查点；暂停成果验收返回 409。
10. 停止并重启安装版 Host，再从该检查点恢复；`resumedAt=4`。
11. 以相同配置执行连续训练，恢复与连续训练的双臂 E1 完全一致；重复消费检查点返回 409。
12. 验证 D2 比较、E1 双臂报告、E2 选择和 `ComparisonReport`；本次单 FIT 两臂同分，按合同选择 SFT。
13. 验收模型适配器，通过浏览器下载导出正文，导出字节与已验收成果一致。
14. 创建独立 `model.evaluate` / Score 项目。
15. 将已验收模型绑定到 `score-dev`，输入原始 DEV JSON 数组。
16. 重新加载适配器并复算，loss 与对应 E1 臂相同、selection 与 E2 相同、tokens=9。
17. 再次重启 Host，模型计划、Score 计划和原始评分结果保持不变；撤销数据项目授权后，源项目、Model 预览、Model 成果、manifest 及 Score 成果均返回 403。

机器回执只保留检查点 pin/摘要、E1/E2、导出 SHA 和评分结果，**不保留权重正文**：[检查点](evidence/model-local/windows-receipt.json) · [390 英文训练表单](evidence/model-local/model-training-390-en.png) · [1280 英文训练表单](evidence/model-local/model-training-1280-en.png) · [390 中文训练表单](evidence/model-local/model-training-390-zh.png)。

### 暂停语义边界

本轮“暂停”是 MODEL.md 已声明的**预配置半程停止**：真实计算前半程后返回检查点，不是向长期运行的持久 worker 发送异步中断信号。Host 重启后的恢复为真实恢复；工作进程意外终止的自动恢复没有声明或验证。既有短 worker 持久进程观察限制仍保留，不能用本结果扩张为通用训练进程监管能力。

## 5. D2 / E1 / E2、保留集和重载矩阵

| 范围 | 实际结果 |
|---|---|
| D2 显式跳过 | `D2=SKIPPED`、`D2Reason=RECOVERY_DISABLED`，与已执行但缺证据可区分 |
| D2 胜出 / 落败 / 平局 | 固定 seed 1 的真实计算覆盖胜、负；选择器覆盖平局优先 SFT |
| 协议与预算 | 双臂缺协议、单臂缺协议、协议不一致、updates 不一致均拒绝 |
| 已执行 D2 缺评分 | `loss=None`、缺失一臂均拒绝，不产生胜者 |
| 候选摘要与标签 | 错 candidate、错 E2 label 均拒绝；特别覆盖 SFT/D2 适配器摘要完全相同但仍不得交换胜者标签 |
| 保留集回退 | D2 保留集损失退化时 `ROLLBACK_TO_BASELINE`；DEV/RETENTION 族重叠拒绝 |
| 恢复报告 | base/candidate、FIT/DEV/RETENTION 摘要、losses 摘要和 decision 篡改均拒绝 |
| 导出与重载 | 实际 JSON 序列化/反序列化后重算 NLL；adapter 权重、E2 candidate、导出 artifact/model/reload 摘要、训练代码锁篡改均拒绝 |
| 历史成果兼容 | 六类 artifact 原始字节、1000 条搜索上限和旧 manifest 保持；撤权复核只递归检查输入，不重新验收历史成果 |
| 数值验证边界 | 胜出 adapter 真实重算；相同 candidate 的 DEV/RETENTION loss 必须一致。不同 candidate 的非胜出臂数值及 RETENTION 原文不在 artifact 中，无法独立重算，保留为 P2 |

隔离加固回归 **8/8**，历史成果与撤权兼容隔离 **3/3**：[加固](evidence/model-local/model-hardening-fixed.log) · [兼容](evidence/model-local/artifact-compat-isolated.log)。

## 6. 重点负向验证

| 负向范围 | 验证位置与结果 |
|---|---|
| 未验收数据进入训练 | 真实安装版绑定返回 409 |
| FIT / INDEPENDENT_EVAL / RETENTION 冒充 DEV_SELECTION | 内联行、JSONL、带摘要视图三种形式均拒绝 |
| 三种 DEV 输入形式角色冲突 | 外层 view 角色不能改写内层原始角色；错误 digest 拒绝 |
| 同族、ID、精确/近似、反向和跨池泄漏 | Data 与 Model 隔离矩阵拒绝；扫描截断 fail-closed |
| FIT 内重复 ID | CPU worker 直接入口也拒绝，不能绕过 Data 筛选 |
| 修改基座或 tokenizer | 拒绝 |
| 修改 seed、rank、steps 后恢复 | pin 不一致，拒绝 |
| 修改 FIT 输入或 DEV 后恢复 | pin 不一致，拒绝 |
| 错 step、pin、权重或权重摘要 | 检查点拒绝；`pause+resume` 冲突拒绝 |
| 重复消费检查点 | Host、真实安装版及 resume ID 空白变体均返回 409 |
| 错误设备或资源预算 | CUDA、rank 0、steps 越界等拒绝 |
| 全未知 DEV target | 拒绝；合法重载保留 unknownTargets 计数语义 |
| 导出后权重或报告篡改 | `score-dev` 重载 fail-closed |
| 未授权跨项目引用 | 预览、成果、manifest、搜索和跨级 Score 读取均复核授权 |
| 历史锁与异常恢复 | Data 0.1.0 回放、计划解锁/恢复、Host 重启、ACL 拒绝后恢复、篡改包拒绝均通过 |

## 7. 缺陷修复与失败归因

### 7.1 产品修复

1. **P1 · 暂停检查点可被验收为最终成果。** 增加 `recipe/state=paused` 验收 409；真实安装版同步验证。
2. **P1 · 撤权后下游缓存成果仍可能读取。** 对成果输入链递归复核授权，覆盖 outputs、manifest、search/catalog 和 Score 的跨级依赖。首轮修复过宽地重新验收历史 artifact，联合回归出现 86/87；随后收窄为只复核输入来源，历史六类 artifact 与 1000 条搜索恢复通过。[兼容失败](evidence/model-local/joint-regression-compat-failure.log)
3. **P1 · 带空白字符的 resume ID 可绕过单次消费。** 对 checkpoint 查找、重复消费查询、worker 输入和 evidence 统一使用同一个规范化 ID；先空白变体恢复、再原始 ID 恢复的反例现在返回 409。
4. **P1 · 重评对选择标签、导出和恢复报告的约束不足。** 绑定实际重载分数、E1/E2 胜者、export、comparison 和 recovery；覆盖两臂同 candidate 的标签交换、未知标签、recovery decision 协调篡改、协议重算、comparison result digest 和 D2/D2Reason 篡改。另加不变量：相同 adapter 必须产生相同 DEV loss 和 RETENTION loss，禁止通过改写非胜出臂数值伪造胜负。
5. **P2 · D2 跳过没有机器可读原因。** 保留原 `D2=SKIPPED` 兼容字段，新增 `D2Reason=RECOVERY_DISABLED`。
6. **P2 · CPU worker 直接入口未拒绝 FIT 内重复 ID。** 增加唯一 ID 约束和反例。

修复前反例为 3/8 通过、5 个失败；修复后 8/8：[修复前](evidence/model-local/model-hardening-initial-failure.log) · [修复后](evidence/model-local/model-hardening-fixed.log)。增量源码复审另发现 resume 和协调报告篡改反例，修复前 5/8、修复后 8/8：[复审前](evidence/model-local/model-review-initial-failure.log) · [复审后](evidence/model-local/model-review-fixed.log)。

### 7.2 测试驱动失败，不计产品通过或缺陷

- 两次联合命令范围过宽：一次误跑 R81 全部 393 项（366/393），一次误跑 C06 全部 104 项（102/104）；随后按既有证据精确到 C06 `migrations.test.mjs`。这些失败不属于 R10.8 产品回归。
- 新增重载测试最初误用未定义 `dev`，修正为 `[row]`；没有把该驱动错误归因于产品。
- Windows 英文断言前未重载偏好、验收定位器命中多个候选，分别修正页面 reload 和详情作用域。[语言驱动失败](evidence/model-local/windows-ui-locale-driver-failure.log) · [定位器失败](evidence/model-local/windows-review-locator-driver-failure.log)
- 最终门禁一次 Chrome 路径空格未加引号，退出 127，浏览器产品测试未执行；修正调用后 browser/windows 均退出 0。
- 其余失败原因与修复摘要见 [driver-attempts.log](evidence/model-local/driver-attempts.log)。

## 8. Web、UX 与真实系统缩放

- 真实 Chrome 验证中文、英文、390、1280 的训练表单、启动按钮、错误反馈、暂停恢复、候选验收、成果导出和跨项目重评；窄屏无横向溢出。
- 浏览器组件继续覆盖 mount/unmount/remount、缺视图降级和错误反馈。
- **真实 Windows 100%/125%/150% 系统缩放 = ENV_BLOCKED。** 本轮未提供 `R10_SCALE_DRIVER`，没有改变系统设置；viewport 仅用于布局验证，没有记为系统缩放 PASS。

## 9. V100 只读核查与后端适配缺口

CC-LAN200 只读结果：Tesla V100-SXM2-16GB，driver `580.196.07`，已有进程占用 `14318 MiB`，可用 `1824 MiB`；既有训练环境 Python 为 `/home/cc/venvs/mt-r39-dense-r1/bin/python`，PyTorch `2.10.0+cu126`、Transformers `5.24.1`、PEFT `0.21.2`，CUDA available=true / CUDA 12.6。HF cache 约 5.7 GiB，含 faster-whisper、VoxCPM2、all-MiniLM-L6-v2 缓存。[原始只读回执](evidence/model-local/gpu-readonly.log)

未启动 GPU 训练、未中断既有队列、未下载模型，也未把 CPU_FIXTURE 记为 GPU PASS。接入真实后端仍需：

- **xModel-Ext 训练适配：** 设备/精度/显存探针、真实基座和 tokenizer 锁、模型文件 CAS、Transformers/PEFT 版本锁、异步进程观察与取消、checkpoint 格式和原子落盘、真实权重摘要及重载、资源租约和故障恢复。当前 `cpu-fit` 是纯 Python 字符模型，不提供这些接口的实现。
- **mt-pruning-platform 能力恢复适配：** 将真实难例排序、等预算 token 对齐、保留集评分和回退决定映射到 ComparisonReport / RecoveryReceipt；需要真实模型权重、可重放训练状态和实际保留集，不得只搬用 fixture 的 decision 字段。

## 10. 剩余项、CI 与证据安全

- **开放产品 P0/P1/P2：0/0/1。** 这是本轮修复范围内的本地结果，不代表其他版本、真实大模型或发布资格。
- **剩余 P2 · 非胜出臂及 RETENTION 数值不能独立重算。** 当前模型成果只保存胜出 adapter，且有意不保存 RETENTION 原文；因此不同 candidate 的非胜出 E1 loss 与 RETENTION loss 只能核对自洽摘要和决策关系，不能从成果单独重算。Host 仍校验成果字节 SHA、授权与验收引用，相同 candidate 的伪造胜负已阻断。若未来要求对协调篡改后的所有报告数值独立验证，需引入受控的非胜出评测证据和保留集授权输入，不能把本项写成 PASS。
- **ENV_BLOCKED：** 真实 Windows 系统缩放；R10.7 兼容公开 HF FIT 全流程仍未闭合。
- **NOT_RUN：** GPU 训练、真实大模型权重/真实翻译质量、生产部署、持久 worker 异常终止自动恢复、独立最终验收、Release Qualification、合并和发布。
- **CI：** planning 分支被 `.woodpecker/ci.yaml:3-5,46-47` 的 `main`、`version/*` 分支条件过滤。基线最近 100 条 Woodpecker 中 exact-SHA/本分支流水线为零，无失败流水线；Google Drive 错误日志为 NOT_REQUIRED。推送后的远端 HEAD 与 exact-SHA CI 另行回读，不以本地验证冒充 CI PASS。
- 证据只含合成账号/数据、公开环境元数据、摘要、日志和表单截图；不含凭证、真实保护集、原始模型权重、用户数据库、私有 SDK 或导出的适配器正文。所有 JSON 重新解析，`SHA256SUMS` 覆盖证据目录全部归档文件（自身除外）。

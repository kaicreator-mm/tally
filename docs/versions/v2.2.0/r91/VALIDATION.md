# Tally v2.2.0 R9.1 · 实现与验收交接

R9 基线 9cc9abe9850c708ba14d56245ddefd3afd6ec4db。实现树 2553c65f70ab073cceaa1c4d0f7ade9ce4b0b1e7，后续文档单列。A–I 已交付候选，A 的私有整包复验与 J 的设备、独立验收仍待完成。本文记录开发侧实测，不能替代独立签字。

## 使用与边界

1. 在五个入口进入「领域工作流」，选择项目与版本。在需求保存启用领域。Engineering 必选，原项目默认带 Software。Data、Model、Research 可同时开启，包在构建时注册。新增领域需在 packages 内增加同层业务包、注册能力和输入输出类型，补 Host 校验、Web 表单和安装回归。
2. 在方案中选择上游已验收成果并锁定，或让任务等待上游。依赖方向为消费者指向生产者。上游更新不漂移旧输入。版本成环应被拒绝。
3. 在执行中生成候选。在验证中核对内容、证据与来源，填写理由后交付。在成果中可下载或创建后续项目。数据集可在此结束。模型部署、软件运维有独立目标和验收。发起后续项目分多次请求，若中断先核对项目、版本、引用，再补缺项，以免重复创建。
4. 数据筛选仅覆盖翻译 FIT 小样本，检查报告保留重复和待复核信息。配方给出 11 阶段计划。模型引用要求应用域独立评估和模型摘要一致，仅校验提交的引用，未读取真实权重。未启动训练、Ollama 或部署，未迁移 xModel 历史项目。旧软件深链仍可读取。

## 上游与复现

| 来源 | 实际使用 |
|---|---|
| domain-harness 7775242a0f7fd9ddcd3a7f6b0b88f94b22b7ccd5 | R5 consumer-kit 沿用 0.11.11 R4 分发；分发 manifest 的实际 `sdkSourceHead` 为 5d2cb7d4452f3478b8db54f1bf434184e7c795a8。该 R4 源码、R5 consumer-kit 提交与固定核心包具有相同 `packages/domain-harness` 树；核心 1412226 字节，SHA-256 5ea2a438f891cd7302b5e0764afa6bb35f341444166907e63ca48a233334e4d3，匹配 Tally 固定值。 |
| domain-elements e5473932cad4d7082c91bf29d97b244652da021e | R8 Executor、File 和 rclone 源文件置于 apps/tally-host/src/elements/r8，rclone 包导入改为相对路径，port.mjs 由 Tally 绑定。上游 check 294/294，实际核心包 sdk-smoke 七项通过。 |
| xModel-Ext b6284cb2f256845c89157672deaf5297f89455cb | apps/tally-host/src/specialization/xmodel_ext 为选取的契约和数据模块，worker.py 使用隔离 Python 子进程。Windows 需 python，Linux 需 python3。 |

Linux Node 24.24.0、Python 3.12.16、Playwright、Chromium 131。先按仓库锁文件准备 Host、业务包和 Web 依赖，核心 tgz 置于锁文件指定的 vendor 位置。CHROMIUM_PATH 指向可用浏览器，RCLONE_BIN 指向 rclone 1.75.1。仓库根目录执行以下命令。

```sh
node scripts/v220/verify.mjs --task R91
python tests/v220/nodes/R91/installed.py
node scripts/v220/r91-replay.mjs
node scripts/v220/verify.mjs --ci
```

| 检查 | 开发环境结果 |
|---|---|
| R91 | 4/4，Host 和 Engineering 类型检查、Web 171/171 及生产构建通过。Web 单独类型检查通过。Vite 有大于 500 kB 的分块警告。 |
| 安装版 | 真实 Host、SQLite、浏览器、Python。筛选、确认交付、创建 Study、引用、生成配方及预览、重启回读通过。预览页 1024、1280、1440 宽度无整页横向溢出。 |
| R8 端口 | 本地检查、写入、哈希、错误摘要拒绝、隔离 rclone alias 往返通过。未使用外部存储或远程主机。 |
| 兼容回归 | 开发期间分组执行 H/I01/W/R8/R9-H01/R91 共 648/648，B/E/D/K/SIM 共 352/352。R81 分组复跑 125+175+10+91 全过。R82 T01–03、W01–03 初跑 65/67，修正工具版本后 T01 全组 17/17。各轮有重叠，不累计为一次全量验收。 |
| 生产路径 | R8、R9 production.py 使用模拟 HTTP，cutover smoke 普通及浏览器模式通过。--ci 本地源检查通过，私有目标按规则跳过，不代表远程流水线通过。 |

## 已遇问题与后续核验

- 旧安装测试漏装领域包，迁移期望漏掉交接和工程表。更新安装清单与顺序断言，保留旧链路回归。C03 指定独立 C03_TMP_BASE。浏览器不可用时以 CHROMIUM_PATH 指定已验证二进制。
- 离线 SDK smoke 缓存不完整，先补锁定依赖再离线复跑。系统 rclone 1.60.1-DEV 未通过版本检查，校验上游校验和后使用 1.75.1，保留原门禁。
- 本地取得 DomainHarness/0.11.11/distribution/dh-sdk-0.11.11-r4-exact.tar.gz，SHA-256 c3607b166123ffd32afa25377b418a3af0c77978e98b5f936760ec72a6bf0e81。依次运行 scripts/v220 下 sdk-extract.mjs、sdk-install.mjs，使用两个新目录。将安装输出的 TALLY_SDK_ARCHIVE、TALLY_SDK_INSTALL、TALLY_SDK_REINSTALL 设为绝对路径后执行 node scripts/v220/sdk-check.mjs。禁止替换固定摘要。
- DE_SSH_TARGET 只填已配置的测试别名，可设 DE_SSH_CONFIG，回放仅做 SSH check。Windows 验证真实 Codex/ZCode 发现和进程归属、受管任务取消与重启恢复，保护外部进程。记录系统、提交、命令、退出码、脱敏结果和失败复现，缺环境标记 BLOCKED。
- R9 其余未验收节点、R8.2 外部抽样仍按原任务跟踪。独立复核后再决定 V01/Z01，未合并或发布。

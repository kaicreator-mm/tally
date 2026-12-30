# Tally v2.2.0 R9.2.5 · Windows 原生定向验证

[R9.2.5 Host 范围](HOST.md) · [R9.2.4 Windows 验证](R924_LOCAL_VALIDATION.md) · [脱敏证据](evidence/r925/) · PR #785

本轮基线为 **`dd5bd4c87d2490a0d5e8a17a1352f26d27eb9b93`**，树 **`3c9c211d65482d37e990a6b95163c1fd513a8363`**，与任务指定的 PR #785 分支一致。既有实测源码为 **`1e99ccfd8ea759a3d339fbe354229555c8a3b30d`**，树 **`09578af0e23f3f31097ca14a8a6d880503ed7de5`**。domain-elements 固定 R10.8 **`256af868685c7f1c97ff86e5ba825b3fc678d448`**。最终提交与树由交付回执输出，避免在本文嵌入自引用哈希。

本文是 Windows 本地实现者定向验证，不是独立审核、远端 CI、版本封板或 Release PASS。PR #785 保持草稿，未合并、未转 Ready；PR #782 未修改。没有真实模型训练、生产部署、付费模型调用或真实用户业务数据，未修改 domain-elements 上游仓库。

## 环境与来源复用

| 项目 | 实际值 |
|---|---|
| OS | Windows 11，10.0.26300 x64，win32 原生进程 |
| Node / npm | 24.21.0 win32 x64 / 11.19.0 |
| Python / Playwright | 3.14.7 / 1.63.0 |
| Chrome | 159.0.8154.113，Windows 原生可执行文件 |
| Host SDK | 固定 0.11.11；tarball SHA-256 `5ea2a438f891cd7302b5e0764afa6bb35f341444166907e63ca48a233334e4d3`，锁文件 SHA-512 亦匹配 |
| 数据 | 全新隔离临时项目、账户和数据库；性能数据由受控已交付行构造，不含业务语料 |

复用 [HOST.md](HOST.md) 记录的同源 Linux Node 24.24.0 结果和 [R9.2.4](R924_LOCAL_VALIDATION.md) 的既有 Windows 结果；这些复用不记作本轮新的远端 CI PASS。本轮实际执行 Windows 安装、真实 Host/SQLite、Chrome、PowerShell 生命周期和下述定向回归。R9.2.4 的 DAG、IME、缩放、高对比度与讲述人场景没有在本轮无差别重跑。

## 自动化与最终回归

终轮命令均保留真实退出码。Node glob 由 shell 展开，确认没有静默 skip。完整状态见 [regression-summary.json](evidence/r925/regression-summary.json)，失败尝试见 [attempts.json](evidence/r925/attempts.json)。

| 范围 | 结果 |
|---|---|
| R10.8 重复导入 | PASS；从 bare 镜像读取固定提交，九个模块及 pin 与工作树一致，重复导入无差异 |
| 定向 Host / I01 | PASS，**10/10，0 fail，0 skip** |
| HOST.md 全部 R91 + I01 Node | PASS，**15/15，0 fail，0 skip** |
| Web 单元测试 | PASS，**183/183，0 fail，0 skip** |
| Host / Web TypeScript | PASS，均退出 0 |
| Web 生产构建 / runtime-gate | PASS；主包 689.13 kB，gzip 237.35 kB；`findings=[]`；保留体积警告 |
| R9.1 `installed.py` | 默认断言 5000 ms、动作 6000 ms，两次均 PASS；未设置 `R91_EXPECT_MS` 或 `R91_ACTION_MS`。[回执](evidence/r925/installed-receipt.json) |
| R9.2.5 `windows.py` | 两轮均 PASS；真实 staging、PowerShell 启停/重启、路径/ACL、Artifact/Search/Config 与性能矩阵。[回执](evidence/r925/windows-summary.json) |
| `task-check.sh` | 全绿；根包未定义 lint/typecheck/test，三项记录为跳过，实际检查以上列独立命令为准。[日志](evidence/r925/task-check.log) |

**产品发现分级：P0=0，P1=0，P2=0，未关闭项=0。** 本轮没有生产源码修复；新增的是回归测试、Windows 验证驱动和证据文档。既有 Vite 主包体积提示保留，不改写为产品缺陷或静默豁免。

## Windows 安装与组件集成

新增 [windows.py](../../../../tests/v220/nodes/R91/windows.py)，只在 Windows 原生运行，不纳入 Linux Node glob。安装根、数据根和临时根同时包含中文与空格，真实执行 `stage.mjs` 及安装目录内的 `start-local.ps1`、`status-local.ps1`、`restart-local.ps1`、`stop-local.ps1`。

- **全新安装与生命周期：PASS**。构建、staging、首次启动、状态检查、优雅停止、重开及 PowerShell restart 均成功；每次重开读取同一账户、项目、版本和偏好。
- **安装包模块：PASS**。九个 R10.8 Host 模块全部存在于 staged 安装目录；`node:sqlite` 可打开内存库，FTS5 trigram 虚拟表可创建并查询中文和缅文。
- **只读安装目录：PASS**。对安装根设置当前用户写入拒绝 ACE 后，启动、状态、检索、清单、重启和停止均通过；安装内容不需要运行时写入。
- **只读数据目录异常：PASS**。停止后对数据根设置写入拒绝，启动按预期失败且没有可见 ready 实例；恢复 ACL 后以 `open` 启动，账户、项目、偏好和检索结果仍在。测试在 `finally` 恢复 ACL。
- **已有数据保护：PASS**。对已有 DATA 再次使用 `-Init` 返回 `REFUSED_INIT_REQUIRES_BRAND_NEW_DATA`；没有清库、删锁或重新初始化绕过。
- **持久化搜索文件：PASS**。1000 项检索前后递归文件名集合完全一致，没有新增搜索/FTS SQLite 文件；索引仍是请求内 `:memory:`，结束后关闭。
- **安装版真实 Chrome：PASS**。原生导出、清单下载、搜索选择、输入来源定位、模型引用、软件 QA、FIT 与重启接续均通过。安装版临时目录与 Windows 路径矩阵是两套独立隔离环境。

## Record 与 Search

定向 Node、真实 HTTP 和 Chrome 三层共同覆盖：

- 中文短词、英文大小写、缅文、NFC 规范化、名称、类型和完整 SHA-256 检索通过；正文隐藏字段不进入搜索。
- 双引号 `"AND"`、百分号、方括号、斜杠、`C++` 按字面处理；无匹配返回空数组，换行查询拒绝。
- 50 项返回上限与 `more` 提示通过。路由级 1001 行用例证明只检索最近 1000 项，`limited=true`，最旧唯一条目不可越过范围被查询；恰好 1000 项时 `limited=false`。
- 未验收成果不出现在搜索、清单或正式依赖中；当前项目/版本排除，同项目另一版本和跨项目授权来源可以检索。
- 跨账户隔离、撤权后重新查询及撤权后的清单/依赖拒绝由真实 Host 测试覆盖；偏好账户隔离和冷重开由 I01 覆盖。
- 搜索 GET 前后依赖 profile revision 与 links 不变；未交付 ID 的正式 link 返回 409，已交付且授权的来源必须经显式 POST link 才建立依赖。
- 安装版 Chrome 中搜索 `FIT-A`，选择 `fit-a` 后来源 select 获得焦点且值绑定正确 package ID；清空后焦点回搜索框。

### 检索性能（终轮，真实 HTTP，ms）

每个规模在同一真实 staged Host 上连续查询 `common` 8 次，包含首轮，不剔除冷启动或负载离群。10/100/1000 分别返回 10/50/50 项；数值是单次请求墙钟，包含请求内索引构建和查询，不是 UI 渲染耗时，也不设跨机器硬阈值。

| 已交付目录项数 | 8 个原始样本 | 中位数 | 最小 | 最大 | 平均 |
|---:|---|---:|---:|---:|---:|
| 10 | 7.862, 8.457, 8.228, 4.160, 6.243, 5.982, 5.921, 5.519 | 6.113 | 4.160 | 8.457 | 6.546 |
| 100 | 52.035, 34.460, 28.841, 19.343, 36.980, 33.228, 31.517, 35.273 | 33.844 | 19.343 | 52.035 | 33.960 |
| 1000 | 286.978, 269.436, 233.225, 247.059, 208.547, 212.411, 166.848, 135.478 | 222.818 | 135.478 | 286.978 | 219.998 |

首轮 Windows 矩阵同样 PASS，中位数分别为 3.872 / 15.614 / 148.591 ms。终轮较慢，故以上采用终轮完整数据，不用首轮较低值替代，也不把两轮混合平均。原始数值随 [windows-summary.json](evidence/r925/windows-summary.json) 保存。

## Artifact

使用受控已交付行分别读取 **Dataset、研究报告、软件成果、模型引用、训练配方** 的清单，并额外覆盖现有 `milestone` 类型。该矩阵隔离验证 Artifact 导出，不宣称六类业务生产流程都在本轮重新生成；既有安装版旅程另行真实生成 Dataset、模型引用、软件和配方成果。

- 清单均为 `domain-artifact/v2`，`packageId`、`handoffId`、`projectId`、`versionId`、成果 ID、source kind/version 和文件 kind 与来源一致。
- 正文含中文、缅文、重音字符和字面 CRLF；独立按 UTF-8 字节计算 SHA-256 与字节数，逐项匹配 `files[0]`。Windows CRLF 没有被归一化为 LF，也没有改变导出字节口径。
- 同一成果重复读取的 manifest 与 `ref.sha256` 完全一致；安装版 Dataset 原始导出字节、清单 bytes/SHA、页面显示摘要及重复下载字节一致。
- 错误摘要、跨版本错误作用域、未交付成果、存储正文篡改和撤权访问均被拒绝。
- 模型引用清单只描述 `model.txt` 引用导出，`source.kind=document`，不包含权重文件、本地权重路径或“已验证模型权重”语义。既有业务测试继续要求 `REFERENCE_ONLY` 和匹配的应用证据，DEV 分数不能提升为验收。

## Config 与 Storage

- 默认值为 `language=null`、`background=system`、`agentConcurrency=3`；语言、主题、并发合法保存和刷新/重启读回通过。
- 旧调用方只省略 `agentConcurrency` 时保留已存值；语言与主题仍是必填字段。非法语言、主题、越界/非整数并发均返回 422。
- 双账户默认值、独立设置和冷重开隔离通过；真实安装版 undo、保存、reload 及 PowerShell restart 后持久化通过。
- 额外 `token` 字段不进入返回的偏好 patch 或后续 GET；Web 既有 secret-leak 测试继续通过。未把凭据、密码或密钥写入测试证据。

## 尝试、修复与复验

1. **环境：SDK 与依赖闭合**。新工位首次 Host 测试为 3 pass / 2 fail，Host tsc exit 2，原因是 Business 包自己的 SDK 依赖未安装。Host npm 安装还先后遇到失效 10808 代理和未运行的本地 npm 缓存。随后从 LAN 既有验证目录取得固定 tarball，SHA-256/SHA-512 精确匹配，使用项目指定 npmmirror 补齐公共依赖；聚焦 Host 8/8 和 tsc 复验通过。未改锁文件。
2. **测试夹具：第二版本 revision**。新增同项目 v2 时首次返回 `REVISION_CONFLICT`，原因是夹具未传 `expectedRevision=1`；只修正测试命令 envelope。
3. **测试夹具：HTTP 作用域键**。新增 manifest 路由用例首次返回 `INVALID_INPUT`，原因是误用 domain 内部 `project/version`；改为 HTTP `projectId/versionId` 后，扩展聚焦测试 10/10 通过。
4. **偏好契约探针**。只传语言、主题或并发会拒绝，确认当前公开契约要求语言和主题同时提供，只有并发可缺省；没有据此扩大 API 或虚报部分更新缺陷。
5. **GitHub API 与推送运输**。配置的 10808 代理拒绝连接，直接 gh 认证超时；本机两次 push/readback 连接重置，LAN 首次增量 fetch 也连接重置。随后把自包含的 20 MB Git bundle 传到 CC-LAN200 新建临时 bare 仓库，推送精确提交并以 `ls-remote` 回读到一致分支 tip；未改写提交，未对 PR 元数据或 #782 做任何写操作。

所有材料性失败及处置也记录在 [attempts.json](evidence/r925/attempts.json)。没有通过修改生产行为换取绿灯，没有调整安装版默认超时。

## 证据与经验

1. Host、Business 是独立 npm 包，安装一个包的 SDK 不会让另一个包的导入或 Host tsc 自动可解析；Windows 工位预检必须覆盖两个依赖闭合。
2. 私有 tarball 只有在固定 SHA-256 与锁文件 SHA-512 同时匹配后才进入工位；本机缓存不可用时不以其他 SDK 版本替代。
3. Windows 只读验证使用真实 ACL 拒绝并恢复，而不是 `attrib +R` 的形式标记；只读安装和只读数据是相反的期望，必须分开断言。
4. 性能矩阵在 Host 停止时离线构造受控数据，启动后只经真实 HTTP 测量；保留原始样本，避免并行重测试争用和平均数掩盖冷启动。
5. Artifact 测试必须独立计算 UTF-8 字节与 SHA，并用字面 CRLF 正文；仅比较数据库里已有 SHA 不能证明导出字节口径。
6. 新增 HTTP 夹具先核对实际 envelope 和 revision；本轮两处红轮都在测试边界，未误改产品权限或交付语义。

提交的脱敏证据位于 [`evidence/r925/`](evidence/r925/)，完整性见 [SHA256SUMS](evidence/r925/SHA256SUMS)。原始命令日志、ACL/PowerShell 输出和截图仅保存在本任务临时目录 `_tmp/tally-i785-zcode/r925/`，不作为长期 GitHub 证据；其中可能含本机路径，不直接提交。

## 剩余 NOT_RUN 与风险

1. **远端 Woodpecker、独立源码审核与 Release Qualification：NOT_RUN**；本记录不替代这些门禁，不授予合并、发布或部署资格。
2. **真实模型训练、付费模型调用、线上执行器和生产部署：NOT_RUN（本轮明确排除）**。
3. R9.2.4 的讲述人语音内容、朗读顺序和人工听感仍为 **NOT_RUN**；本轮没有重新声明这些 UX 结论。
4. 性能来自单台 Windows/Node/Chrome 环境的定向样本；1000 项每次请求重建内存索引，终轮存在明显负载/冷启动差异，不构成所有设备或更大数据量的性能保证。
5. 五类加 milestone 的清单矩阵使用受控已交付行隔离导出逻辑；不能据此推断所有业务生成链、外部模型权重或真实交付系统已获端到端验收。

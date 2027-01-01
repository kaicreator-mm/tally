# R10.1–R10.4 本地验证经验

## 可复用结论

1. **core tarball 不是完整 SDK 发行包。** 即使 core 的大小和 SHA-256 完全匹配，也只能支持当前源码测试；完整归档缺失时，原始归档验证和双目录安装仍是 BLOCKED，不能用内层包拼装或替代签名。
2. **Windows 的 Python 子进程文本管道必须显式 UTF-8。** `text=True` 会跟随 locale，中文 TSX 在到达 esbuild 前就可能损坏。本次失败发生在产品断言之前，修复输入编码比修改产品文案或放宽断言更正确。
3. **UI 锁定测试不能绕过同一页面的修订状态。** 在 UI pin 后用页面外 API unpin，会让后续预览被防陈旧逻辑拒绝。正确驱动应在同一 UI 完成写操作，或重新加载取得 Host 当前修订；这类失败不能归因于产品“预览不可用”。
4. **登录名不等于授权 accountId。** 首次注册账户的内部 ID 是 UUID。撤权演练必须从真实 session 读取 accountId，并回读 grants；按 `'owner'` 删除是无效 fixture。源项目 403 与消费者仍 200 时，应先检查 fixture 是否真的撤销了对应主体，再判断产品缺陷。
5. **HTTP 合同与内部 Host 测试参数不可混用。** 内部 `host.handle` 使用 `project/version`，实际 HTTP 使用 `projectId/versionId`。安装版驱动应统一在一个 wire 转换层处理，不在每个断言中手写两种作用域。
6. **HTML boolean attribute 要读属性状态，不用字符串真值。** `<details open>` 的 `get_attribute('open')` 可能返回空字符串；应读 `el.open`，否则会把已展开面板误关。
7. **真实旧包升级必须先满足代次身份。** 新 pin 直接打开旧数据出现 FENCED 是正确保护，不能删锁、清空 `generation_history` 或去掉迁移。应停止写者，使用受控 drain → switchGeneration → confirm，再把迁移后的数据库与旧包隔离。
8. **回退不等于把新库交给旧包。** `extensions/1` 已存在的库必须被 R9.2 拒绝；真正的旧版回退使用升级前 `DATA + DATA.continuity` 成对备份的新复制件。原始目录和备份都要做最终字节核对。
9. **权限与能力要分别验证。** 未验收/错误用途是 409，撤权是 403，缺训练能力是预览可见但执行 409。不要把它们合并为“操作失败”，否则无法发现授权绕过或错误放行。
10. **UNKNOWN 只观察，不制造成功。** 真实短 Worker 已跑通并取得成果，不等于具备持久进程观察。无法取得实际终态时保留限制；真实进程恢复由无害子进程测试举证，不能用重复派发补齐表面旅程。
11. **浏览器缓存和系统缩放是两个证据层级。** viewport、`deviceScaleFactor` 只能证明布局矩阵；Windows 系统缩放必须读真实 DPR 和设置来源。设置黑屏时签 BLOCKED，比用模拟 DPR 生成三张“通过”截图更有验证价值。
12. **证据需要可机读的反例。** 每轮保留真实退出码、测试发现/通过/失败/跳过数、失败原文和最终回执。驱动自身错误与产品缺陷分开记录，零测试、脚本不存在和跳过执行不得写成 PASS。

## 本轮未形成产品缺陷修复

R10.1–R10.4 生产源码未改动，P0/P1/P2=0。新增 Windows、迁移驱动及 UTF-8 修复都属于测试基础设施。完整 SDK 发行验证、真实系统缩放和独立发布资格仍未闭合，详见 [LOCAL_VALIDATION.md](LOCAL_VALIDATION.md)。

## R10.5–R10.6 增量经验

1. **迁移围栏必须覆盖每一个待执行迁移，不能只挂在某个已知迁移上。** R10.4 已应用 `verifier-runs/1`，旧守卫因此被跳过，后续 `extensions/2` 在 FENCED 之前提交。正确形态是在任何 pending migration 的 `apply` 内先核对 ACTIVE build pin，并保留后续身份复核。
2. **拒绝打开的负例必须断言数据库和连续性字节不变。** 进程 exit 1/FENCED 只证明服务没有启动，不证明没有副作用。本轮正是通过迁移列表、revision、`general_history`、SQLite 与 `.continuity` 的双重 SHA-256 对比发现了静默写入。
3. **通用工程锁定后，配置面板不再保证是第一个 `<details>`。** 定位器应按稳定语义（例如包含主类型 select 的 details）查找，不能依赖插入顺序；按中文 summary 定位又会在英文界面失效。测试修复要保持中英文断言一致。
4. **重开 Host 后必须重建所有会话夹具。** owner 换新 client 而 reviewer/outsider 仍使用旧 Host，会把已关闭 store 的 500 误当成权限缺陷。先确认每个 client 的 Host 生命周期，再归因 403/500。
5. **“未重复派发”要落到持久 TaskKey 计数。** 页面日志各打印一次不等于没有重复效果。两个 Software 旅程都直接断言八条记录、八个不同四元组、IT=`implementation`；通用工程则另外断言十二步记录不改变 `dispatch_requests` 计数。
6. **已失效候选与已交付快照是不同对象。** 上游变更应使未验收候选无法交付，但不能抹掉此前已验收成果及其审核记录。验证报告要同时覆盖 stale accept 409、旧成果 manifest 回读和跨项目固定版本引用。
7. **R10.4 与 R9.2 的升级证据不可互相替代。** R9.2 缺少 `verifier-runs/1`，会经过旧守卫；只有已经含 `extensions/1` 的 R10.4 副本才能暴露后续迁移绕过。每次新增迁移都应补一个“前一安装代次直开零写入”反例。

本轮详细身份、命令、退出码和反例见 [GENERAL_SOFTWARE_LOCAL_VALIDATION.md](GENERAL_SOFTWARE_LOCAL_VALIDATION.md)。

## R10.7 数据工程增量经验

1. **教师预算必须覆盖“无法导出”的尾部风险，不能只限制请求数。** 逐行成功并写 checkpoint 后再检查整批大小，会形成已计费但永远不能生成完整 batch 的状态。本轮反例实际发了 8 次才失败；最坏批次预检必须在 `active`、attempts 预留和 provider 请求之前完成，并断言零调用、零 checkpoint。
2. **方向代码不是可靠的自然语言教师提示。** mock 永远返回缅文时，`Translate zh-my` 看似可用；真实 DeepSeek 却分别输出英文和马来语。工厂与 Worker 必须共享逐字节一致的显式目标语言提示，真实输出还需经过目标脚本与人工语义两层判断，脚本正确仍不等于翻译正确。
3. **真实在线负例和成功例要分开计数。** 修复前两次请求证明了增量/预算并暴露提示缺陷，修复后一次请求才形成合法缅文候选；总真实请求是 3，不得只报告最后一个 `budget=1` 而隐去前两次。保护集、重放和超预算的零调用分别记录。
4. **HF 的真实下载、摘要、schema 导入是三个不同门禁。** 固定 revision 的公开 CC0 文件真实下载和 SHA-256 一致，只证明前两项；`UNKNOWN_FIELD` 后不能把该文件写成 FIT 导入 PASS。找不到兼容公开数据时保留 ENV_BLOCKED，不上传临时 fixture 凑绿。
5. **原文件摘要应固定 identity 编码。** Node fetch 自动解压会让“响应体 SHA”与“文件字节 SHA”分叉；HF 请求固定 `Accept-Encoding: identity`，并非 identity 编码 fail-closed，同时保留跨域重定向和流式体积负例。
6. **摘要字段生成后还必须成为所有读取路径的准入条件。** `batchReportDigest` 只写不验是死字段；验收、artifact 引用和 manifest 必须共同核对原始批次、FIT 正文、报告和审核证明。测试要模拟证明与 review 被同步改写，证明仅检查 review.proofDigest 不足。
7. **新增强校验先跑历史 artifact 矩阵。** Data 0.2.0 需要的 `review.sha/proofDigest` 不能强加给 Data 0.1.0 或历史 report/software/model/recipe/milestone。首轮过宽校验被联合回归发现后收窄；旧锁 produce/accept/manifest 回放是新增校验的必要反例，不是可选补充。
8. **受治理项目的“仍可操作”应走自己的计划步骤。** data 0.2.0 不再含通用 `report` produce 步骤，旧 Windows 驱动的 422 是 fixture 漂移。改为合法 `screen-fit`，并显式验证需求、方案、执行、验证、成果五阶段，不能用 API 直接跳到执行后声称完整 UI 旅程。
9. **CLI 文档命令也需要最小环境预检。** 输出文件必须不存在不等于输出父目录会自动创建；本地工厂首次 `ENOENT` 由缺失私有父目录引起。测试驱动先建私有父目录并保留失败日志，不能把 setup 修复包装成产品修复。
10. **门禁入口以实际导出和脚本为准。** 内部 `probe.mjs` 需要 fd 3，Web 也没有 `typecheck` npm script；分别使用公开 `node --test` 和 tsconfig 直跑 `tsc`。真实退出码、测试发现数与失败原文一并保留，不能为匹配旧文档计数而添算测试。

本轮身份、真实 HF/DeepSeek 结果、修复反例和阻塞项见 [DATA_LOCAL_VALIDATION.md](DATA_LOCAL_VALIDATION.md)。

## R10.8 模型工程增量经验

1. **进程内 Host 测试不等于安装版用户旅程。** `installed.test.mjs` 的真实 Python worker 可以证明训练和恢复逻辑，却不能证明 staged 包、Host 重启、Chrome 下载或跨项目页面操作。真实安装版驱动应复用 stage/start/Chrome，并把导出文件放临时目录，证据只留摘要。
2. **半程检查点不是最终模型成果。** 预声明 `pause` 可以真实完成前半程并支持重启恢复，但 paused recipe 必须拒绝验收；它也不能被描述为异步进程信号或异常崩溃自动恢复。
3. **外部 ID 必须先规范化，再用于所有锁路径。** 查找 checkpoint 时 `trim`、唯一性查询和 evidence 却使用原始字符串，会让空白变体绕过单次消费。resume ID 在查找、worker 输入和持久证据中必须只有一个规范值。
4. **相同 candidate 不代表可以交换标签。** SFT/D2 可能收敛到完全相同的 adapter；胜者校验既要看 candidate 和 score，也要看实际标签、平局顺序及 recovery decision。相同 adapter 必须产生相同 DEV/RETENTION loss，否则报告身份不成立。
5. **报告摘要自洽不等于独立重算。** `digest(E1)` 只能发现未同步修改，不能证明非胜出臂数值；RETENTION 原文有意不进入成果时，其 loss 也无法独立复算。要把这一边界保留为 P2，不能用“有摘要”宣称所有报告数值均防协调篡改。
6. **撤权复核应递归输入链，不应重新验收历史成果。** 对当前 artifact 重新套用最新 Data 证明规则会破坏旧六类 artifact 和 1000 条搜索。正确做法是在各 outputs/manifest/search 路径复核输入来源，同时保留当前成果原有历史兼容校验。
7. **D2 跳过和执行后缺证必须可区分。** 保留 `D2=SKIPPED` 兼容字段并新增机器可读 `D2Reason`，不要让缺协议、缺评分或预算漂移也落入“跳过”。
8. **联合回归入口必须精确到文件。** R81 全量与 R81/C06 migrations 不是同一范围，C06 全目录与 `migrations.test.mjs` 也不同；先按既有计数和文件清单审计 glob，避免把超范围环境失败误报为本轮产品回归。
9. **浏览器驱动要先重载偏好，再缩小定位器作用域。** 语言偏好 API 更新不会自动刷新已挂载页面；多个候选同时展开时，全 pane 的 `input[name=reason]` 会产生 strict mode 冲突。reload 和详情父容器定位比修改产品文案或放宽断言更正确。
10. **GPU 能力核查应读取实际训练进程的解释器。** 系统 Python 未安装 torch 不代表既有训练 venv 没有 CUDA 能力；只读 `/proc/<pid>/exe` 和包版本即可。已有任务占用显存时只记录，不启动 GPU 训练、不下载模型、不打断队列。
11. **导出证据不应包含模型权重。** Chrome 下载需要验证导出字节与已验收正文一致，但归档只保留 SHA-256、artifact digest 和重载评分；临时适配器文件随隔离目录清理。

本轮身份、修复矩阵、真实 CPU 旅程、剩余 P2 与阻塞项见 [MODEL_LOCAL_VALIDATION.md](MODEL_LOCAL_VALIDATION.md)。

## R10.9 研究、翻译与跨项目协作增量经验

1. **预注册冻结必须同时绑定正文、原始 proof 和验收 review。** 只检查 `hash(body)` 与 `review.sha`，会在 proof 被改写，或正文与 review 被同步重挂时放行实验。Research 验收应保存 proofDigest，proof 应保存正文 output 摘要，compare 再共同核对计划、来源和三者身份。
2. **受控回放与单成果自证是两种能力。** 重算未胜出臂和 RETENTION 必须提供原始授权 FIT/DEV/RETENTION、相同 CPU/Python/训练模块、recipe/seed 和输入锁；即使 FULL_CPU_REPLAY 全通过，也不能把只有胜出 adapter 的单份成果写成可独立重算。
3. **跨领域 UI 旅程要实际走“基于成果创建项目”。** 手工创建项目再 link 不能证明 recipe、score-dev、compare 的自动绑定。真实驱动应从三次成果页进入后续项目，并逐项核对来源项目、版本、成果 ID 和 SHA。
4. **Translation 不能只在 Research 末端挂名。** Data 锁应产出方向/样本族 coverage，Model 锁应记录训练方向，Research 再分别计算双向质量与资源资格；只验证最后的双向报告会漏掉前两层合同。
5. **Python 驱动要避免循环变量覆盖上游夹具。** 研究循环复用 `sample` 覆盖了 FIT 行，后续旧项目 worker 按预期失败。持久 domain_attempts 与最小原始字段对照比盲目改产品更快定位；不同数据域使用具名变量。
6. **React 组件测试既要等挂载，也要等业务同步点。** `root.render` 后立即 fill 可能写入上一张表单，点击后立即读保存值也存在竞态。等待领域字段出现，再等待 fixture 的实际保存调用；原生 `checkValidity()` 与 invalid 字段可帮助区分事件缺陷和驱动时序。
7. **回放合同按实际导出面写断言。** 训练成果是 E1/E2，完整回放是 arms/selection；凭相似概念猜字段会把成功回放误报为 KeyError。写驱动前读 worker 的真实返回结构。
8. **撤权测试还要验证恢复授权。** 最上游撤权时所有下游及 manifest 应 403，独立研究不受影响；恢复后必须重读历史链接、成果 SHA 和报告来源，不能只验证“又能打开页面”。

本轮身份、两项 P1 修复、四状态矩阵、双向质量、受控回放和 55 项真实安装版检查见 [RESEARCH_LOCAL_VALIDATION.md](RESEARCH_LOCAL_VALIDATION.md)。

## R10.10 最终集成验收经验

1. **公开根入口新增重导出会扩大旧测试的依赖闭包。** #1153 的 9 个失败都是 `engineering.ts` 的 SDK 模块加载失败，不能记成 9 个业务断言失败。先在同一入口保留仅 ajv 的原始复现，再提供固定 SDK 重跑；平台专用断言与依赖问题分开计数。
2. **core tarball、完整发行归档和 CI 供应是三件事。** core 摘要一致只证明公开核心包；完整 13 包归档仍需独立解包、两个新目录安装/重装、锁文件和公开入口校验。CI 从固定公开源码重建 core 也不能替代这份完整发行证据。
3. **CI 修复不能只验证本机已有工具。** `curl` 在本机存在而 Woodpecker `bash` 镜像不存在，#1154 因此在任何测试前 exit 127。修复脚本应尽量使用镜像已证明存在的 Node/npm，并把每次远端失败保留为独立回执。
4. **下载安全上限要由真实输入校准。** Node fetch 首次 64 MiB 上限被实际上游源码归档触发，写入前 fail closed；调整后必须重新走完整下载、构建和摘要核验，不能只删除大小检查。
5. **tarball 存在且摘要正确不等于依赖已安装。** #1155 已完成 core 重建和摘要校验，但旧步骤仍只复制 ajv，9 个入口继续模块加载失败。必须按 lock 执行 `npm ci`，再由原导入和业务断言证明 SDK 与 ajv 同时可用。
6. **改变 CI 供应链时必须同步迁移其合同测试。** #1156 的旧业务测试已过，A01 两条“不得读 manifest/只复制 ajv”旧断言失败。正确做法是把断言升级为“先校验 core、再按 lock 安装、最后运行原测试”，不是删除 A01 或恢复无 SDK 的假绿。
7. **Windows 设置档位不保证 Chrome DPR 等于档位。** 本机 100/125/150 档实际为 1.4/1.75/2.1，恒为 1.4 倍，可能来自当前显示/远程桌面组合。它证明真实档位切换，但不满足 R10 的精确 DPR 断言；应保留 ENV_BLOCKED、恢复初始设置，不能用模拟 DPR 或改断言凑绿。
8. **迁移驱动必须同时锁定旧源码和参数。** `migration.py`、`migration-r104.py` 分别需要 R9.2/R10.4 原锁定源码及 evidence 参数。缺参数的 usage 失败和把内部 `general-ui.py` 当独立入口都是驱动错误；准备真实旧包依赖后重跑，不能把第一次失败归因于产品。
9. **历史证据脚本要在其锁定提交运行。** R9.2 旧档在 `dbb394b6` 复核为 46 项可验、2 项原日志缺失，R9.2.6 增量 9/9；不能从当前工作树文件存在推断历史 Git 字节一致。
9. **真实进程、故障注入和账号能力分开签发。** 安装版 ZCode 的真实派发、取消、重启和外部进程保护通过；E03 的 Codex/ZCode 故障注入 24/24 是另一层证据。既有 Codex 模型目录不可访问仍是 BLOCKED，不从 ZCode 或测试 broker 转签。

候选、失败/整改/复验和最终分项裁决见 [R1010_LOCAL_ACCEPTANCE.md](R1010_LOCAL_ACCEPTANCE.md)。

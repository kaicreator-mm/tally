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

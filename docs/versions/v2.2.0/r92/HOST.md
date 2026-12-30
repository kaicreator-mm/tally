# R9.2.5 Host 组件接入与 R9.2.4 增量复核

PR #785 基线 ead14ec。实现 [1e99ccf](https://github.com/kaicreator-mm/tally/commit/1e99ccfd8ea759a3d339fbe354229555c8a3b30d)，源码树 09578af0e23f3f31097ca14a8a6d880503ed7de5。保持草稿。

## R9.2.4 增量结论

核对 [Windows 回执](R924_LOCAL_VALIDATION.md)、19 份文件摘要和 eaa3101 的实际修改，之后两个提交仅增加记录。Linux Chromium 重跑 W04、四类拓扑 × 四种规模共 16 组、C08 23/23。接受两项 P1 和一项 P2 的定向修复。

- 未确认的操作绑定旧状态对象。当前注册表从 Host 重新加载模型，空刷新不解锁。调用方需保留该语义，不能通过复制旧对象模拟新快照。
- 同名节点按项目、版本、阶段、任务完整匹配。切换接续范围或阶段重建画布，焦点和方向不再串用。
- 不将讲述人启动算作朗读内容验收。保留 Windows 对比主题下 forced-colors 为 false 的观察。没有上线或发布裁决。

## R9.2.5 交互和边界

Host 固定 [domain-elements R10.8](https://github.com/kaicreator-mm/domain-elements/commit/256af868685c7f1c97ff86e5ba825b3fc678d448)。导入九个上游模块，改写 Artifact 的两个包引用，校验复用的 R8 File 入口。Web 沿用 R10.7 的 104 项目录，已比对 R10.8 所用 UI 和目录源码无变化。

| 入口 | 操作与约束 |
|---|---|
| 方案 → 项目依赖 | 输入名称、类型或摘要，点击查找。选择命中项会定位到输入来源，建立依赖仍需明确提交。Host 先按账户项目权限和交付状态筛选，排除当前版本，再以 Record 和 Search 构建请求内 SQLite 索引。只读元数据，查询结束关闭。最多检索最近 1000 项，返回前 50 项，界面标明截断。 |
| 成果 → 下载校验清单 | 按项目、版本、成果 ID 和预期摘要重读已交付正文。校验通过后由 Artifact 生成 domain-artifact/v2 清单。下载原始导出文件并比对 files[0].sha256 和 bytes，再比对清单文件本身和页面显示的 SHA-256。模型仅覆盖引用文件。未对内容进行签名。 |
| 个人设置 | Config 和账户范围的 memoryStorage 校验语言、背景、并发数，缺省并发不覆盖旧值。沿用账户事务、版本检查和持久化，无数据库迁移。 |

Model、Dataset、Media 评估暂留原业务边界。结构化模型调用需要对接现有模型策略，通用 JSONL 导入仍需保留 FIT 数据隔离与谱系检查，当前交付流程没有媒体探测请求。本轮未新增训练、媒体工具调用或外部服务。

## 验证

在仓库根目录运行。导入命令需要包含固定提交的本地 domain-elements 仓库，安装检查需要 Python Playwright 与 CHROMIUM_PATH。

```sh
node scripts/v220/import-host-r108.mjs ../domain-elements
node --test 'tests/v220/nodes/R91/*.test.mjs' tests/v220/nodes/I01/cases.test.mjs
apps/tally-host/node_modules/.bin/tsc -p apps/tally-host
apps/tally-web/node_modules/.bin/tsc -p apps/tally-web
npm --prefix apps/tally-web test
python tests/v220/nodes/R91/installed.py
```

Linux Node 24.24.0，Host / Web 类型通过，Web 183/183，Host 与集成 13/13。覆盖短中文、大小写、Unicode 规范化、字面量、结果上限、未交付记录、跨版本、错误摘要、撤权、账户隔离和重启。重复导入无差异。

首次打包漏拷贝 R10.8 模块，已将其 mjs 文件加入安装清单。并发验证期间首次加载超过 5 秒，复验设置 R91_EXPECT_MS 和 R91_ACTION_MS 各 30000，默认等待值未变。安装版已比对下载的 FIT 正文和清单字节、清单摘要、跨项目查找和输入来源焦点。保留 Vite 体积提示。

安装版重复下载清单字节一致。模型引用后续项目、软件 QA 至运维项目、FIT 接续重启均通过。R9.2.5 Windows 安装、路径与 Host 定向验证见 [R9.2.5 Windows 本地验证](R925_LOCAL_VALIDATION.md)；原生 IME 等 UX 结论沿用 R9.2.4，不在本轮重跑。

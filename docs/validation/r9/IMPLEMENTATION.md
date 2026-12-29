# R9 实施候选记录

2026-12-29 · 分支 task/tally-v220-r9-ux · 规划基线 f54d070693191a53503fcad7bbe2157750156a18

## 覆盖范围

- Domain Elements R7 固定到 2eff2a152b984f6005b93f92201e65e3942938db。包含列表投影、消息序列、候选解析、图验证和实例表渲染。现有 React 页面经适配器渐进迁移。
- 保留工程一级导航，移除顶部项目和版本选择。工作台采用 REQUESTED 和 FAILED 待办范围，等待项不单独纳入。实现阶段提供任务交接入口。项目接续与交接材料分开。
- 共享服务沿用 Host 凭据与 Provider。旧项目私有配置保留隔离，不自动提升为共享密钥。GitHub 使用当前认证身份可见仓库。进程检测只观察原生程序，不接管进程。
- 接收方从完整提示词提取信息，核对仓库、基线和任务，支持疑问回贴、重新解析、确认复核及幂等回执。确认后关联原任务。提交与确认均不代替任务领取或执行。交出方保留原执行和审核提示词，追加经复核的模型澄清草稿。草稿仅在页面内保留，复制时包含澄清，原始上下文下载不变。

## 候选验证

Node 24.24.0。依据本地匹配的 Domain Harness 0.11.11 包构建。未修改依赖锁以绕过验证。

|检查|结果|
|---|---|
|node docs/versions/v2.2.0/r9/verify.mjs|22 节点，49 条边，8 层|
|node apps/tally-web/tools/check-r7.mjs ../de|13 个模块逐文件匹配，R7 上游离线用例 286 通过|
|Host 与 Web 各自 tsc --noEmit，Web npm test 和 npm run build|类型检查通过，171 项通过，构建成功，主包超 500 kB 警告|
|node scripts/v220/runtime-gate.mjs|无发现|
|node --test --test-concurrency=3 'tests/v220/nodes/{H*,I01,W*,R8,R9/H01}/*.test.mjs'|642 项通过。已同步 W01、W03 页面断言以及 H02 的 R8.2 存储导出与类型引用预期|
|tests/v220/nodes/R8/production.py 与 tests/v220/nodes/R9/production.py|Chromium 131，生产 Web 产物，合成 HTTP 响应，两组通过。实现列表 1024、1280、1440 视口无整页水平溢出。多轮接收、两个任务链接、Agent 列表均已渲染|

## 未验收范围

尚需真实 LLM、GitHub 和当前项目快照双向交接联调，确认单任务线程与交出方修订、实际 CI Provider、Windows Codex/ZCode 原生发现及多项目复用。未覆盖脚本包装进程。仍需逐页复查历史入口、共享配置迁移、键盘和双语布局，以及 R8.1/R8.2 全量验收。此记录不计作节点终验、独立审核或发布凭证。

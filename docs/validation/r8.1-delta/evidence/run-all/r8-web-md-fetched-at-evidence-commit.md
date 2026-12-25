# Tally v2.2.0 R8 · Web Usability & Element Adoption

2026-12-25 · [#779](https://github.com/kaicreator-mm/tally/issues/779) · [Claim](https://github.com/kaicreator-mm/tally/issues/779#issuecomment-8043499093)

状态为独立分支候选。Web 交互与生产构建通过。原生 SDK 实物检查受环境阻塞，未取得独立验收或发布资格。

|对象|固定值|
|---|---|
|工作分支|task/tally-i779-r8-web-element-adoption|
|R7 证据基线|7bc3b9e3e0ce3c171c920d44a6c75d993663176e|
|R8 源码|468e0ecafc231b1ffad8394626d525250949fdb8|
|R8 源码树|aed4b5fd9d3db08c8a48b59ef537df94ce6efa91|
|Domain Elements|kaicreator-mm/domain-elements@b0a047437a0cc9efb9d621861cffa2593d8a2e81|
|项目规范|.dev-standard/VERSION 4.18.0 @ 2c395c55569fe2edf3f4135f12d3d069e526d0b7|

## 采用与取舍

- A 固定 R3 未发布的两个公开 ESM 入口，保留在 src/elements/r3，避免运行时下载和构建依赖本地兄弟仓库。ui.mjs 和 core.mjs 逐字节核对。search.mjs 使用上游 registry 的搜索函数段，首行为本地静态目录适配。index.json 仅投影 14 项的公开检索字段。升级时按上游提交重新核对，不在快照中修改算法。
- B 项目、版本、历史会话复用 ui.list.page。项目按名称、仓库和当前运行值查找，版本按名称、目标和流程查找。会话先做身份和范围筛选再分页。每页 12 项，页面操作仍绑定原对象。版本筛选保留补填目标草稿和已选版本提示。超过 50000 行退回原列表。
- C 会话复用 ui.chat.page 搜索消息及摘要，保留检查点、表单和消息收据。Ctrl / ⌘ + Enter 发送，普通回车换行，输入法组合期间不发送。core.draft.sync 保留已有字段，超出契约的旧表单沿用原同步逻辑。
- D ui.dag.page 只计算依赖层次，同层保持来源顺序。超过 1000 节点或单节点超过 128 个前置时保留原拓扑算法。可切换图和列表，按任务、执行者、缺口或状态定位。筛选结果只显示列表，清空后恢复原视图，避免画出不完整的依赖图。执行、核对、暂停仍由 Host 状态、审核与缺口决定。
- E 组件库提供候选检索，和项目已有组件锁隔离。Agent、LLM 能力可查，未替换模型策略、自动安装、修改生成器或发起模型请求。保留原 React 组件和样式，未把项目路由、用户数据和业务权限移到共享库。

## 给编码 Agent

生成新页面前在 Tally 根目录运行 `node apps/tally-web/tools/find-elements.mjs "Task DAG页面"`，也可输入具体 ID。输出含来源提交、包、符号、输入输出契约及不适用边界。最多五条，adopted=false。先核对约束，在目标仓库测试后再记录采用，未命中则保留本地实现。不得依据候选自动修改项目锁。新增复用需求优先回流上游，尤其是分页后保留原行对象、超限数据分批和按已有 DOM 交互组合。回流只提交合成示例和复验步骤。

## 验证

Linux、Node 24.24.0、Chromium 143。使用 GitHub 固定提交的 Web、Contracts、构建脚本与测试文件。未做完整安装版或 Windows 原生重放。

|检查|结果|
|---|---|
|Web tsc --noEmit、npm run build|PASS，生产注册表构建|
|Web npm test|167/167 PASS|
|R8 Node|5/5 PASS，计入以下合计|
|W01、W02、W04、W06、W10、R8 Node|128/129，0 跳过，命令退出非零|
|Chromium|8/8 脚本 PASS。W02 三项、W04、W06、W10、R8 两项|
|R8 browser.py|1280 与 390 像素，真实 React 视图和样式，本地合成端口|
|R8 production.py|构建后的 /app/ 经过项目、会话、测试阶段、组件库四条路由，HTTP 使用浏览器内只读合成响应|
|上游快照校验|两个入口、搜索段与 14 项目录一致|

旧 W02 项目创建脚本仍在列表找表单。本次改为通过独立创建页与项目列表衔接，保留无仓库、重名、错误仓库、有效仓库四项断言。初始检索对中文组合词“模型路由”漏选，改用上游搜索段并增加回归。

唯一失败是 W02/settings.test.mjs 的 SDK 信息检查，缺少 apps/tally-host/dist/vendor/kaicreator-domain-harness-0.11.11.tgz（ENOENT）。Host 锁文件 SHA-256 与界面记录一致。只使用原包 SHA-256 5ea2a438f891cd7302b5e0764afa6bb35f341444166907e63ca48a233334e4d3，禁止替换预期摘要。具备实物后在同一源码提交执行 `node --test tests/v220/nodes/W02/settings.test.mjs`，记录平台、原包摘要、测试计数和退出状态到 #779。无需修改源码。

## 重放

从仓库根运行，浏览器检查需要 Python Playwright 和可用 Chromium。CHROMIUM_PATH 可指向本地二进制。DE_R3 指向上述提交的 Domain Elements 检出。

~~~sh
(cd apps/tally-web && npm ci --ignore-scripts --no-audit --no-fund && node_modules/.bin/tsc --noEmit && npm test && npm run build)
node apps/tally-web/tools/check-elements.mjs "$DE_R3"
node --test tests/v220/nodes/{W01,W02,W04,W06,W10,R8}/*.test.mjs
for script in W02/browser W02/project-create-browser W02/settings-preferences-browser W04/browser W06/browser W10/browser R8/browser R8/production
do
  python "tests/v220/nodes/$script.py" || exit 1
done
~~~

回退可切回 R7 基线。本轮未修改持久化格式、Host、SDK、题库、实验评分或历史证据。
